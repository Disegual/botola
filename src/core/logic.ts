/**
 * Logica pura del bot unico r/VintedItalia.
 * Nessuna dipendenza da Devvit/Redis/Reddit: tutto qui è unit-testabile.
 */

export type Mode = 'off' | 'shadow' | 'live';

export const MODES: readonly Mode[] = ['off', 'shadow', 'live'];

const MODE_RANK: Record<Mode, number> = { off: 0, shadow: 1, live: 2 };

export function parseMode(value: unknown, fallback: Mode = 'off'): Mode {
  if (value === 'off' || value === 'shadow' || value === 'live') return value;
  // I select Devvit possono arrivare come array in alcuni percorsi.
  if (Array.isArray(value) && value.length > 0) return parseMode(value[0], fallback);
  return fallback;
}

/**
 * Modalità effettiva di un modulo: il core fa da interruttore generale.
 * core=off -> tutto fermo; core=shadow -> nessun modulo può agire davvero;
 * core=live -> vale la modalità del singolo modulo.
 */
export function effectiveMode(core: Mode, module: Mode): Mode {
  return MODE_RANK[core] <= MODE_RANK[module] ? core : module;
}

export type ModuleId =
  | 'core'
  | 'discordFeeds'
  | 'adminTattler'
  | 'manualActions'
  | 'lockRemoved'
  | 'commentSort'
  | 'stickyArchiver'
  | 'reportsPrioritizer'
  | 'modqueue'
  | 'modmail'
  | 'antibot'
  | 'community';

export const MODULE_LABELS: Record<ModuleId, string> = {
  core: 'Core (interruttore generale)',
  discordFeeds: 'Feed Discord',
  adminTattler: 'Admin Tattler',
  manualActions: 'Azioni mod manuali (Mop / Voce dei mod / Rapid Remover)',
  lockRemoved: 'Lock Removed Posts',
  commentSort: 'Comment Sort',
  stickyArchiver: 'Pinned Thread Archiver',
  reportsPrioritizer: 'Reports Prioritizer',
  modqueue: 'Modqueue (v2, predisposto)',
  modmail: 'Modmail (v2, predisposto)',
  antibot: 'Anti-bot Evasion/Hive (v2, predisposto)',
  community: 'Community/statistiche (v3, predisposto)',
};

/** Chiave settings della modalità per ciascun modulo. */
export const MODULE_MODE_SETTING: Record<ModuleId, string> = {
  core: 'coreMode',
  discordFeeds: 'discordFeedsMode',
  adminTattler: 'adminTattlerMode',
  manualActions: 'manualActionsMode',
  lockRemoved: 'lockRemovedMode',
  commentSort: 'commentSortMode',
  stickyArchiver: 'stickyArchiverMode',
  reportsPrioritizer: 'reportsPrioritizerMode',
  modqueue: 'modqueueMode',
  modmail: 'modmailMode',
  antibot: 'antibotMode',
  community: 'communityMode',
};

/* ------------------------------------------------------------------ testo */

export function normalizeText(text: string): string {
  return text
    .toLocaleLowerCase('it-IT')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseKeywords(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n;]+/)) {
    const keyword = normalizeText(part);
    if (keyword && !seen.has(keyword)) {
      seen.add(keyword);
      out.push(keyword);
    }
  }
  return out;
}

/** Keyword (già normalizzate) presenti nel testo, in ordine di configurazione. */
export function matchKeywords(text: string, keywords: readonly string[]): string[] {
  const haystack = ` ${normalizeText(text)} `;
  return keywords.filter((keyword) => keyword.length > 0 && haystack.includes(keyword));
}

export function truncate(text: string, max: number): string {
  if (max <= 0) return '';
  if (text.length <= max) return text;
  if (max <= 1) return '…'.slice(0, max);
  return `${text.slice(0, max - 1)}…`;
}

export function fillTemplate(
  template: string,
  values: Record<string, string>
): string {
  // Supporta sia {{author}} (formato app attuali) sia {author}.
  return template.replace(
    /\{\{(\w+)\}\}|\{(\w+)\}/g,
    (whole, doubleKey: string | undefined, singleKey: string | undefined) => {
      const key = doubleKey ?? singleKey ?? '';
      return Object.prototype.hasOwnProperty.call(values, key)
        ? (values[key] ?? '')
        : whole;
    }
  );
}

/* ------------------------------------------------------------ idempotenza */

/**
 * Chiave Redis di idempotenza per un'azione: prefisso modulo, poi target e
 * azione. `bucket` (opzionale) rende l'azione ripetibile a finestre, es.
 * cooldown dei report prioritari.
 */
export function dedupeKey(
  module: string,
  thingId: string,
  action: string,
  bucket?: number
): string {
  const base = `done:${module}:${thingId}:${action}`;
  return bucket === undefined ? base : `${base}:${bucket}`;
}

export function cooldownBucket(nowMs: number, cooldownMinutes: number): number {
  const windowMs = Math.max(1, cooldownMinutes) * 60_000;
  return Math.floor(nowMs / windowMs);
}

/* ------------------------------------------------------- Lock Removed Posts */

export type LockEventKind = 'removed' | 'spam' | 'deleted' | 'approved';
export type LockDecision = 'lock' | 'unlock' | 'none';

export interface LockRemovedOptions {
  lockRemovedPosts: boolean;
  lockDeletedPosts: boolean;
  unlockApprovedPosts: boolean;
  lockRemovedComments: boolean;
}

export function lockDecision(
  target: 'post' | 'comment',
  kind: LockEventKind,
  options: LockRemovedOptions
): LockDecision {
  if (target === 'post') {
    if (kind === 'approved') return options.unlockApprovedPosts ? 'unlock' : 'none';
    if (kind === 'deleted') return options.lockDeletedPosts ? 'lock' : 'none';
    return options.lockRemovedPosts ? 'lock' : 'none';
  }
  // Commenti: si lockano quelli rimossi/spam; approvazione = unlock.
  if (kind === 'approved') return options.unlockApprovedPosts ? 'unlock' : 'none';
  if (kind === 'deleted') return 'none';
  return options.lockRemovedComments ? 'lock' : 'none';
}

/* ------------------------------------------------------------- Comment Sort */

export const SUGGESTED_SORTS = [
  'BLANK',
  'CONFIDENCE',
  'NEW',
  'TOP',
  'QA',
  'CONTROVERSIAL',
  'OLD',
  'RANDOM',
  'LIVE',
] as const;
export type SuggestedSort = (typeof SUGGESTED_SORTS)[number];

export function parseSuggestedSort(value: unknown): SuggestedSort {
  const raw = Array.isArray(value) ? value[0] : value;
  return (SUGGESTED_SORTS as readonly string[]).includes(String(raw))
    ? (raw as SuggestedSort)
    : 'QA';
}

export function sortDecision(input: {
  flairText?: string | undefined;
  flairFilter: string;
  alreadyApplied: boolean;
}): boolean {
  if (input.alreadyApplied) return false;
  const filter = normalizeText(input.flairFilter);
  if (!filter) return true;
  return normalizeText(input.flairText ?? '').includes(filter);
}

/* ---------------------------------------------------- Pinned Thread Archiver */

/**
 * Semantica reale dell'app attuale (settings recuperate 2026-12-16):
 * NON è a età. I thread pinnati che matchano flairText esatto
 * ("MegaThread, Megathread, megathread, MEGATHREAD") o titleKeywords
 * ("[MegaThread]") vengono bloccati quando non sono più pinnati e
 * sbloccati se tornano pinnati (unlockWhenPinned ON,
 * archiveAllPinnedThreads OFF). L'età massima resta solo un'opzione
 * aggiuntiva nostra, OFF di default (maxAgeDays = 0).
 */

/** Lista separata da virgola, valori esatti (niente normalizzazione). */
export function parseExactList(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function archiverMatches(input: {
  title: string;
  flairText?: string | undefined;
  /** Setting grezza, es. "MegaThread, Megathread, megathread, MEGATHREAD". */
  flairTextList: string;
  /** Setting grezza, es. "[MegaThread]". */
  titleKeywords: string;
  archiveAllPinnedThreads: boolean;
}): { matches: boolean; reason: string } {
  if (input.archiveAllPinnedThreads) {
    return { matches: true, reason: 'archiveAllPinnedThreads ON' };
  }
  const flair = (input.flairText ?? '').trim();
  if (flair && parseExactList(input.flairTextList).includes(flair)) {
    return { matches: true, reason: `flair "${flair}"` };
  }
  const keyword = parseExactList(input.titleKeywords).find((word) =>
    input.title.includes(word)
  );
  if (keyword) {
    return { matches: true, reason: `titolo contiene "${keyword}"` };
  }
  return { matches: false, reason: 'flair/titolo non corrispondono' };
}

export type ArchiverTrackedState = 'pinned' | 'archived';

export interface ArchiverInput {
  /** Il thread corrisponde a flair/titolo (o archiveAllPinnedThreads). */
  matches: boolean;
  currentlyPinned: boolean;
  /** Stato tracciato dal bot: visto pinnato, o già archiviato da noi. */
  trackedState?: ArchiverTrackedState | undefined;
  locked: boolean;
  unlockWhenPinned: boolean;
  createdAtMs: number;
  nowMs: number;
  /** Opzione aggiuntiva nostra: 0 = disattivata (default, come l'app attuale). */
  maxAgeDays: number;
  highlightedUntilMs?: number | undefined;
}

export function archiverDecision(input: ArchiverInput): {
  action: 'archive' | 'unlock' | 'none';
  archive: boolean;
  reason: string;
} {
  const none = (reason: string) => ({ action: 'none' as const, archive: false, reason });

  // Tornato pinnato: sblocca (unlockWhenPinned), se era stato archiviato
  // da noi o è un thread che matchiamo.
  if (input.currentlyPinned && input.locked && input.unlockWhenPinned) {
    if (input.trackedState === 'archived' || input.matches) {
      return { action: 'unlock', archive: false, reason: 'tornato pinnato' };
    }
  }

  if (!input.matches) return none('flair/titolo non corrispondono');

  // Non più pinnato dopo essere stato visto pinnato: archivia (lock).
  if (!input.currentlyPinned) {
    if (input.trackedState !== 'pinned') {
      return none('mai visto pinnato dal bot: niente lock a freddo');
    }
    if (input.locked) return none('già bloccato');
    return { action: 'archive', archive: true, reason: 'non più pinnato' };
  }

  // Ancora pinnato: solo le opzioni aggiuntive nostre possono archiviare.
  if (
    input.highlightedUntilMs !== undefined &&
    input.highlightedUntilMs <= input.nowMs &&
    !input.locked
  ) {
    return { action: 'archive', archive: true, reason: 'highlight scaduto' };
  }
  const maxAgeMs = Math.max(0, input.maxAgeDays) * 86_400_000;
  if (maxAgeMs > 0 && input.nowMs - input.createdAtMs >= maxAgeMs && !input.locked) {
    return {
      action: 'archive',
      archive: true,
      reason: `età oltre ${input.maxAgeDays} giorni (opzione aggiuntiva)`,
    };
  }
  return none('ancora pinnato');
}

/* ------------------------------------------------------------ Admin Tattler */

/** Azioni modlog che, se fatte da un non-moderatore, indicano un Admin Reddit. */
export const ADMIN_RELEVANT_ACTIONS = new Set([
  'removelink',
  'removecomment',
  'spamlink',
  'spamcomment',
  'approvelink',
  'approvecomment',
  'banuser',
  'unbanuser',
  'lock',
  'unlock',
  'sticky',
  'unsticky',
]);

const NEVER_ADMIN = new Set(['automoderator', '[deleted]', 'reddit', '']);

export function isAdminAction(input: {
  action: string | undefined;
  moderatorName: string | undefined;
  /** Nomi moderatori del sub, minuscoli. Vuoto = lista non disponibile. */
  moderatorNames: ReadonlySet<string>;
  appSlug: string;
}): { isAdmin: boolean; reason: string } {
  const action = (input.action ?? '').toLocaleLowerCase('en-US');
  if (!ADMIN_RELEVANT_ACTIONS.has(action)) {
    return { isAdmin: false, reason: 'azione non rilevante' };
  }
  const actor = (input.moderatorName ?? '').trim().toLocaleLowerCase('en-US');
  if (actor === input.appSlug.toLocaleLowerCase('en-US')) {
    return { isAdmin: false, reason: 'azione del bot stesso' };
  }
  if (NEVER_ADMIN.has(actor)) {
    return { isAdmin: false, reason: 'attore di sistema/AutoModerator' };
  }
  if (input.moderatorNames.size === 0) {
    // Senza lista mod non si può distinguere un mod da un admin: niente
    // falsi positivi, si segnala solo in shadow/log dal chiamante.
    return { isAdmin: false, reason: 'lista moderatori non disponibile' };
  }
  if (input.moderatorNames.has(actor)) {
    return { isAdmin: false, reason: 'moderatore del sub' };
  }
  return {
    isAdmin: true,
    reason: `azione ${action} di u/${input.moderatorName} che non è moderatore`,
  };
}

/**
 * Protect Mod Removals: un contenuto rimosso dai mod e poi approvato da un
 * Admin va ri-rimosso, se la rimozione mod è abbastanza recente.
 */
export function protectDecision(input: {
  modRemovedAtMs: number | undefined;
  nowMs: number;
  windowDays: number;
  protectEnabled: boolean;
}): boolean {
  if (!input.protectEnabled || input.modRemovedAtMs === undefined) return false;
  const windowMs = Math.max(0, input.windowDays) * 86_400_000;
  return windowMs > 0 && input.nowMs - input.modRemovedAtMs <= windowMs;
}

/* ------------------------------------------------------------------- Abuse */

/** Possibile abuso mod: un moderatore che agisce sul proprio contenuto. */
export function abuseDecision(input: {
  action: string | undefined;
  moderatorName: string | undefined;
  targetAuthorName: string | undefined;
}): boolean {
  const action = (input.action ?? '').toLocaleLowerCase('en-US');
  if (!ADMIN_RELEVANT_ACTIONS.has(action)) return false;
  const mod = normalizeText(input.moderatorName ?? '');
  const author = normalizeText(input.targetAuthorName ?? '');
  return mod.length > 0 && mod === author;
}

/* -------------------------------------------------------------- Comment Mop */

export interface MopCandidate {
  id: string;
  distinguished: boolean;
  removed: boolean;
  locked: boolean;
}

export interface MopOptions {
  remove: boolean;
  lock: boolean;
  skipDistinguished: boolean;
  skipAlreadyActioned: boolean;
  maxComments: number;
}

export function mopSelect(
  candidates: readonly MopCandidate[],
  options: MopOptions
): { toRemove: string[]; toLock: string[]; skipped: number; truncated: boolean } {
  const toRemove: string[] = [];
  const toLock: string[] = [];
  let skipped = 0;
  let truncated = false;
  const cap = Math.max(0, Math.floor(options.maxComments));
  for (const candidate of candidates) {
    if (options.skipDistinguished && candidate.distinguished) {
      skipped++;
      continue;
    }
    if (options.skipAlreadyActioned && candidate.removed && candidate.locked) {
      skipped++;
      continue;
    }
    const wantsRemove = options.remove && !candidate.removed;
    const wantsLock = options.lock && !candidate.locked;
    if (!wantsRemove && !wantsLock) {
      skipped++;
      continue;
    }
    if (toRemove.length + toLock.length >= cap && cap > 0) {
      truncated = true;
      break;
    }
    if (wantsRemove) toRemove.push(candidate.id);
    if (wantsLock) toLock.push(candidate.id);
  }
  return { toRemove, toLock, skipped, truncated };
}

/* ------------------------------------------------------- testi rimozione/voce */

export function buildRemovalText(input: {
  header: string;
  reason: string;
  footer: string;
  subreddit: string;
  username: string;
  permalink: string;
  /** "post" | "commento" per il placeholder {{kind}} dell'app attuale. */
  kind?: string | undefined;
}): string {
  const values = {
    subreddit: input.subreddit,
    username: input.username,
    author: input.username,
    kind: input.kind ?? 'contenuto',
    permalink: input.permalink,
  };
  const parts = [input.header, input.reason, input.footer]
    .map((part) => fillTemplate(part.trim(), values))
    .filter((part) => part.length > 0);
  return parts.join('\n\n');
}

export interface RemovalReasonOption {
  id: string;
  title: string;
  message: string;
}

/**
 * Risolve il motivo Rapid Remover come l'app attuale
 * (useExistingRemovalReasons ON, motivi app vuoti, fallback "Nessuno"):
 * testo libero del mod > messaggio del motivo nativo selezionato >
 * fallback. Il messaggio nativo può contenere placeholder {{author}} ecc.:
 * vengono risolti da buildRemovalText.
 */
export function resolveRemovalReason(input: {
  freeText: string;
  selectedReasonId?: string | undefined;
  nativeReasons: readonly RemovalReasonOption[];
  fallback: string;
}): { reason: string; source: 'free-text' | 'native' | 'fallback'; title?: string } {
  const freeText = input.freeText.trim();
  if (freeText) return { reason: freeText, source: 'free-text' };
  const selected = input.nativeReasons.find(
    (reason) => reason.id === input.selectedReasonId
  );
  if (selected && selected.message.trim()) {
    return { reason: selected.message.trim(), source: 'native', title: selected.title };
  }
  return { reason: input.fallback.trim() || 'Nessuno', source: 'fallback' };
}

/* ------------------------------------------------------------------ Discord */

export type DiscordFeed =
  | 'publicNewPosts'
  | 'removals'
  | 'reports'
  | 'edits'
  | 'modLog'
  | 'modActivity'
  | 'abuse'
  | 'modmail';

export const DISCORD_FEEDS: readonly DiscordFeed[] = [
  'publicNewPosts',
  'removals',
  'reports',
  'edits',
  'modLog',
  'modActivity',
  'abuse',
  'modmail',
];

export const DISCORD_FEED_LABELS: Record<DiscordFeed, string> = {
  publicNewPosts: 'Nuovi post pubblici',
  removals: 'Rimozioni',
  reports: 'Report',
  edits: 'Modifiche',
  modLog: 'ModLog',
  modActivity: 'Attività mod',
  abuse: 'Possibili abusi mod',
  modmail: 'Modmail',
};

/** Settings key del webhook per ciascun feed. */
export const DISCORD_FEED_WEBHOOK_SETTING: Record<DiscordFeed, string> = {
  publicNewPosts: 'webhookPublicNewPosts',
  removals: 'webhookRemovals',
  reports: 'webhookReports',
  edits: 'webhookEdits',
  modLog: 'webhookModLog',
  modActivity: 'webhookModActivity',
  abuse: 'webhookAbuse',
  modmail: 'webhookModmail',
};

/**
 * Solo webhook discord.com: è l'unico dominio dichiarato in devvit.json.
 * Un vecchio webhook discordapp.com va riscritto con host discord.com
 * (stessi id/token) prima di incollarlo nelle settings.
 */
export function isDiscordWebhookUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'discord.com' &&
      /^\/api\/webhooks\/\d+\/[\w-]+$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export interface DiscordEmbed {
  title: string;
  description?: string;
  url?: string;
  color: number;
  timestamp: string;
  footer: { text: string };
  fields?: { name: string; value: string; inline?: boolean }[];
}

export function buildEmbed(input: {
  title: string;
  description?: string | undefined;
  url?: string | undefined;
  color: number;
  fields?: { name: string; value: string; inline?: boolean }[] | undefined;
  now?: Date;
}): DiscordEmbed {
  const embed: DiscordEmbed = {
    title: truncate(input.title, 256),
    color: input.color,
    timestamp: (input.now ?? new Date()).toISOString(),
    footer: { text: 'r/VintedItalia · bot unico' },
  };
  if (input.description) embed.description = truncate(input.description, 4096);
  if (input.url && /^https:\/\//.test(input.url)) embed.url = input.url;
  const fields = (input.fields ?? [])
    .filter((field) => field.name && field.value)
    .slice(0, 25)
    .map((field) => ({
      name: truncate(field.name, 256),
      value: truncate(field.value, 1024),
      ...(field.inline ? { inline: true } : {}),
    }));
  if (fields.length > 0) embed.fields = fields;
  return embed;
}

export function buildDiscordPayload(input: {
  embed: DiscordEmbed;
  pingText: string;
}): Record<string, unknown> {
  const ping = input.pingText.trim();
  return {
    ...(ping ? { content: truncate(ping, 500) } : {}),
    embeds: [input.embed],
    // Niente ping di default: le menzioni nel testo non notificano nessuno,
    // salvo ping esplicito configurato dai mod.
    allowed_mentions: ping
      ? { parse: ['users', 'roles'] }
      : { parse: [] },
  };
}

/* -------------------------------------------------------------- shadow/health */

export interface ShadowEntry {
  at: string;
  module: string;
  action: string;
  targetId?: string | undefined;
  detail: string;
}

export function formatShadowEntry(entry: ShadowEntry): string {
  const target = entry.targetId ? ` · ${entry.targetId}` : '';
  return `${entry.at} · [${entry.module}] ${entry.action}${target} — ${entry.detail}`;
}

export function redditPermalink(permalink: string | undefined): string {
  if (!permalink) return '';
  return permalink.startsWith('https://')
    ? permalink
    : `https://www.reddit.com${permalink.startsWith('/') ? '' : '/'}${permalink}`;
}
