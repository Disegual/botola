import { context, reddit, redis, settings } from '@devvit/web/server';
import {
  effectiveMode,
  MODULE_LABELS,
  MODULE_MODE_SETTING,
  type Mode,
  type ModuleId,
  type ShadowEntry,
} from '../core/logic.js';
import { parseSettings, type BotSettings } from '../core/settings.js';

export async function loadSettings(): Promise<BotSettings> {
  try {
    return parseSettings(await settings.getAll());
  } catch (error) {
    console.error('[botolabot] settings.getAll failed, uso i default OFF', error);
    return parseSettings({});
  }
}

/** Modalità effettiva di un modulo (core = interruttore generale). */
export function moduleMode(bot: BotSettings, module: ModuleId): Mode {
  const key = MODULE_MODE_SETTING[module] as keyof BotSettings;
  const own = bot[key] as Mode;
  if (module === 'core') return own;
  return effectiveMode(bot.coreMode, own);
}

export function subredditName(): string {
  return context.subredditName;
}

export function appSlug(): string {
  return context.appSlug;
}

/** Riverifica server-side: l'utente corrente è moderatore con permessi post? */
export async function hasModeratorPermission(): Promise<boolean> {
  const [user, subreddit] = await Promise.all([
    reddit.getCurrentUser(),
    reddit.getCurrentSubreddit(),
  ]);
  if (!user) return false;
  const permissions = await user.getModPermissionsForSubreddit(subreddit.name);
  return permissions.includes('all') || permissions.includes('posts');
}

/* ------------------------------------------------------------ idempotenza */

/**
 * Prenota un'azione in modo atomico (SET NX con scadenza).
 * Ritorna true solo la prima volta: i trigger duplicati vengono ignorati.
 */
export async function claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
  const result = await redis.set(key, new Date().toISOString(), {
    nx: true,
    expiration: new Date(Date.now() + ttlSeconds * 1000),
  });
  return result === 'OK';
}

export async function releaseClaim(key: string): Promise<void> {
  await redis.del(key);
}

/* ------------------------------------------------------------- shadow log */

const SHADOW_KEY = 'core:shadowlog';
const HEALTH_KEY = 'core:health';

export interface HealthState {
  lastTrigger?: string;
  lastTriggerAt?: string;
  lastError?: string;
  lastErrorAt?: string;
  lastSchedulerAt?: string;
}

export async function recordShadow(
  bot: BotSettings,
  entry: Omit<ShadowEntry, 'at'>
): Promise<void> {
  const full: ShadowEntry = { at: new Date().toISOString(), ...entry };
  console.log(
    `[botolabot][shadow][${entry.module}] ${entry.action} ${entry.targetId ?? ''} — ${entry.detail}`
  );
  try {
    const raw = await redis.get(SHADOW_KEY);
    const entries: ShadowEntry[] = raw ? (JSON.parse(raw) as ShadowEntry[]) : [];
    entries.unshift(full);
    await redis.set(
      SHADOW_KEY,
      JSON.stringify(entries.slice(0, bot.shadowLogMaxEntries))
    );
  } catch (error) {
    console.error('[botolabot] shadow log write failed', error);
  }
}

export async function readShadowLog(limit = 20): Promise<ShadowEntry[]> {
  try {
    const raw = await redis.get(SHADOW_KEY);
    const entries: ShadowEntry[] = raw ? (JSON.parse(raw) as ShadowEntry[]) : [];
    return entries.slice(0, limit);
  } catch {
    return [];
  }
}

export async function recordHealth(patch: Partial<HealthState>): Promise<void> {
  try {
    const raw = await redis.get(HEALTH_KEY);
    const current: HealthState = raw ? (JSON.parse(raw) as HealthState) : {};
    await redis.set(HEALTH_KEY, JSON.stringify({ ...current, ...patch }));
  } catch (error) {
    console.error('[botolabot] health write failed', error);
  }
}

export async function readHealth(): Promise<HealthState> {
  try {
    const raw = await redis.get(HEALTH_KEY);
    return raw ? (JSON.parse(raw) as HealthState) : {};
  } catch {
    return {};
  }
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function recordError(scope: string, error: unknown): Promise<void> {
  console.error(`[botolabot][${scope}]`, error);
  await recordHealth({
    lastError: `${scope}: ${errorText(error)}`.slice(0, 500),
    lastErrorAt: new Date().toISOString(),
  });
}

/**
 * Esegue un'azione secondo la modalità del modulo:
 * off = niente; shadow = registra soltanto; live = esegue (una volta sola
 * se è fornita una chiave di idempotenza).
 */
export async function act(
  bot: BotSettings,
  module: ModuleId,
  action: string,
  targetId: string | undefined,
  detail: string,
  run: () => Promise<void>,
  idempotency?: { key: string; ttlSeconds: number }
): Promise<'off' | 'shadow' | 'live' | 'duplicate'> {
  const mode = moduleMode(bot, module);
  if (mode === 'off') return 'off';
  if (mode === 'shadow') {
    await recordShadow(bot, { module, action, targetId, detail });
    return 'shadow';
  }
  if (idempotency && !(await claimOnce(idempotency.key, idempotency.ttlSeconds))) {
    return 'duplicate';
  }
  try {
    await run();
    return 'live';
  } catch (error) {
    // Libera la prenotazione: un trigger successivo potrà riprovare.
    if (idempotency) await releaseClaim(idempotency.key).catch(() => undefined);
    throw error;
  }
}

/* ----------------------------------------------------------- cache contenuti */

export interface CachedContent {
  id: string;
  kind: 'post' | 'comment';
  author: string;
  title?: string;
  body: string;
  permalink: string;
  createdAtMs: number;
  updatedAtMs: number;
  removed?: boolean;
}

const cacheKey = (id: string): string => `cache:content:${id}`;

export async function cacheContent(
  bot: BotSettings,
  content: Omit<CachedContent, 'updatedAtMs'>
): Promise<void> {
  const ttlDays = content.removed
    ? bot.removedCacheTtlDays
    : bot.contentCacheTtlDays;
  await redis.set(
    cacheKey(content.id),
    JSON.stringify({ ...content, body: content.body.slice(0, 4000), updatedAtMs: Date.now() }),
    { expiration: new Date(Date.now() + ttlDays * 86_400_000) }
  );
}

export async function readCachedContent(
  id: string
): Promise<CachedContent | undefined> {
  try {
    const raw = await redis.get(cacheKey(id));
    return raw ? (JSON.parse(raw) as CachedContent) : undefined;
  } catch {
    return undefined;
  }
}

export async function purgeCachedContent(id: string): Promise<void> {
  await redis.del(cacheKey(id));
}

/* ------------------------------------------------------------- lista moderatori */

const MODLIST_KEY = 'core:modlist';
const MODLIST_TTL_SECONDS = 3600;

/** Nomi moderatori (minuscoli), cachati 1h. Set vuoto se non recuperabili. */
export async function moderatorNames(): Promise<Set<string>> {
  try {
    const raw = await redis.get(MODLIST_KEY);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch {
    // prosegui con fetch
  }
  try {
    const subreddit = await reddit.getCurrentSubreddit();
    const mods = await subreddit.getModerators({ limit: 100 }).all();
    const names = mods.map((mod) => mod.username.toLocaleLowerCase('en-US'));
    await redis.set(MODLIST_KEY, JSON.stringify(names), {
      expiration: new Date(Date.now() + MODLIST_TTL_SECONDS * 1000),
    });
    return new Set(names);
  } catch (error) {
    console.error('[botolabot] moderator list fetch failed', error);
    return new Set();
  }
}

/* ------------------------------------------------------------------ health */

export async function healthSummary(bot: BotSettings): Promise<string> {
  const health = await readHealth();
  const lines: string[] = [
    `Core: ${bot.coreMode.toUpperCase()} · r/${subredditName()}`,
  ];
  (Object.keys(MODULE_LABELS) as ModuleId[])
    .filter((module) => module !== 'core')
    .forEach((module) => {
      lines.push(`${MODULE_LABELS[module]}: ${moduleMode(bot, module)}`);
    });
  lines.push(
    `Ultimo trigger: ${health.lastTrigger ?? '—'} ${health.lastTriggerAt ?? ''}`.trim()
  );
  lines.push(
    `Ultimo errore: ${health.lastError ?? 'nessuno'} ${health.lastErrorAt ?? ''}`.trim()
  );
  return lines.join('\n');
}
