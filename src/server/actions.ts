import { reddit, redis, scheduler } from '@devvit/web/server';
import type { FormField, MenuItemRequest, T1, T3, UiResponse } from '@devvit/web/shared';
import {
  buildRapidModNoteText,
  buildRapidRemovalMessageParts,
  composeRapidRemovalMessage,
  formatAuthorSummary,
  formatShadowEntry,
  mopSelect,
  parseExactList,
  rapidRemovalBlockReason,
  redditPermalink,
  resolveRapidRemoverDefaults,
  socialDomainOf,
  type AuthorSummaryData,
  type RapidRemoverPreferences,
  type RemovalReasonOption,
  truncate,
  type MopCandidate,
} from '../core/logic.js';
import type { BotSettings } from '../core/settings.js';
import { saveFormState, withFormStateFallback } from './formState.js';
import { notifyModmail } from './notify.js';
import {
  hasModeratorPermission,
  healthSummary,
  moderatorNames,
  moduleMode,
  readShadowLog,
  recordError,
  recordShadow,
  subredditName,
} from './state.js';

/**
 * Azioni mod manuali via menu (solo moderatori, riverificato server-side)
 * + form con conferma esplicita. Modalità manualActions:
 * off = toast "modulo disattivato"; shadow = registra soltanto;
 * live = esegue.
 */

function toast(text: string, appearance: 'neutral' | 'success' = 'neutral'): UiResponse {
  return { showToast: { text: truncate(text, 1000), appearance } };
}

const OFF_TOAST =
  'Modulo azioni manuali disattivato (mode OFF nelle settings del bot). Nessuna azione eseguita.';

function targetField(targetId: string): FormField {
  return {
    type: 'string',
    name: 'targetId',
    label: 'Contenuto (ID)',
    defaultValue: targetId,
    // Non modificabile: se il valore non arriva al submit, fallback Redis.
    disabled: true,
  };
}

function confirmField(actionLabel: string): FormField {
  return {
    type: 'boolean',
    name: 'confirm',
    label: `Confermo: ${actionLabel}`,
    helpText: 'Senza conferma non viene eseguita nessuna azione.',
    defaultValue: false,
  };
}

type FormValues = Record<string, unknown>;

function boolValue(values: FormValues, name: string, fallback: boolean): boolean {
  const value = values[name];
  return typeof value === 'boolean' ? value : fallback;
}

function stringValue(values: FormValues, name: string): string {
  const value = values[name];
  return typeof value === 'string' ? value.trim() : '';
}

function numberValue(values: FormValues, name: string, fallback: number): number {
  const value = Number(values[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/* --------------------------------------------------------------- menu entry */

export async function menuMop(bot: BotSettings, request: MenuItemRequest): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  await saveFormState('mopForm', { targetId: request.targetId });
  return {
    showForm: {
      name: 'mopForm',
      form: {
        title: 'Comment Mop — rimozione/lock in massa',
        description:
          (request.location === 'post'
            ? 'Agisce su tutti i commenti di questo post. '
            : 'Agisce sui commenti sotto questo commento. ') +
          'Salta sempre i commenti distinguished e quelli già rimossi e lockati.',
        acceptLabel: 'Esegui Mop',
        cancelLabel: 'Annulla',
        fields: [
          targetField(request.targetId),
          { type: 'boolean', name: 'remove', label: 'Rimuovi commenti', defaultValue: bot.mopDefaultRemove },
          { type: 'boolean', name: 'lock', label: 'Lock commenti', defaultValue: bot.mopDefaultLock },
          {
            type: 'number',
            name: 'maxComments',
            label: 'Limite commenti per lotto',
            helpText: 'Oltre il limite il lavoro continua a lotti via scheduler, con report finale in modmail.',
            defaultValue: bot.mopMaxComments,
          },
          confirmField('voglio eseguire il Mop su questo contenuto'),
        ],
      },
    },
  };
}

export async function menuVoice(bot: BotSettings, request: MenuItemRequest): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  await saveFormState('voiceForm', { targetId: request.targetId });
  return {
    showForm: {
      name: 'voiceForm',
      form: {
        title: 'Voce dei mod / risposta ufficiale',
        description:
          'Commento ufficiale del team, senza rimuovere il contenuto.',
        acceptLabel: 'Pubblica commento ufficiale',
        cancelLabel: 'Annulla',
        fields: [
          targetField(request.targetId),
          {
            type: 'paragraph',
            name: 'text',
            label: 'Testo del commento ufficiale',
            required: true,
          },
          { type: 'boolean', name: 'pin', label: 'Pin (sticky, solo commento top-level su post)', defaultValue: bot.voiceDefaultPin },
          { type: 'boolean', name: 'lock', label: 'Lock del commento ufficiale', defaultValue: bot.voiceDefaultLock },
          { type: 'boolean', name: 'distinguish', label: 'Distinguish come moderatore', defaultValue: bot.voiceDefaultDistinguish },
          confirmField('voglio pubblicare questo commento ufficiale'),
        ],
      },
    },
  };
}

/** Motivi di rimozione nativi del subreddit (saved removal reasons). */
async function fetchNativeRemovalReasons(
  bot: BotSettings
): Promise<RemovalReasonOption[]> {
  if (!bot.rapidRemoverUseExistingRemovalReasons) return [];
  try {
    const subreddit = await reddit.getCurrentSubreddit();
    const reasons = await subreddit.getRemovalReasons();
    return reasons.map((reason) => ({
      id: reason.id,
      title: reason.title,
      message: reason.message,
    }));
  } catch (error) {
    await recordError('rapid-remover-reasons', error);
    return [];
  }
}

/* ------------------------------------------- Rimozione con doppio motivo: preferenze mod */

const rapidPrefsKey = (username: string): string =>
  `manualActions:rapidPrefs:${username.toLocaleLowerCase('en-US')}`;

async function currentUsername(): Promise<string> {
  const user = await reddit.getCurrentUser().catch(() => undefined);
  return user?.username ?? '';
}

async function loadRapidPreferences(
  username: string
): Promise<RapidRemoverPreferences> {
  if (!username) return {};
  try {
    const raw = await redis.get(rapidPrefsKey(username));
    return raw ? (JSON.parse(raw) as RapidRemoverPreferences) : {};
  } catch {
    return {};
  }
}

function rapidSettings(bot: BotSettings): {
  lockRemovedPost: boolean;
  lockRemovedComment: boolean;
  lockReasonComment: boolean;
  addModNoteDefault: boolean;
} {
  return {
    lockRemovedPost: bot.rapidRemoverLockRemoved,
    lockRemovedComment: bot.rapidRemoverLockRemovedComments,
    lockReasonComment: bot.rapidRemoverStickyComment,
    addModNoteDefault: bot.rapidRemoverAddModNoteDefault,
  };
}

const RAPID_BLOCKED_TOAST =
  'Contenuto di un moderatore: la rimozione con doppio motivo non agisce ' +
  'su contenuti propri o di altri moderatori. Nessuna azione eseguita; ' +
  'usa gli strumenti nativi se serve rimuoverlo.';

async function rapidRemovalBlocked(
  author: string,
  username: string
): Promise<boolean> {
  const mods = await moderatorNames().catch(() => new Set<string>());
  return (
    rapidRemovalBlockReason({
      author,
      currentUsername: username,
      moderatorNames: mods,
    }) !== undefined
  );
}

/**
 * Rifiuto al submit su contenuto proprio/di moderatore. Il form si apre
 * comunque dal menu (layout e riepilogo autore verificabili anche in
 * shadow); qui non viene eseguita nessuna rimozione o altra azione.
 * In shadow il rifiuto viene anche registrato nello shadow log.
 */
async function rapidBlockedSubmitResponse(
  bot: BotSettings,
  mode: ReturnType<typeof moduleMode>,
  targetId: string,
  author: string,
  action: 'rapid-remover-blocked' | 'rapid-remover-edit-blocked'
): Promise<UiResponse> {
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'manualActions',
      action,
      targetId,
      detail:
        `Rifiuto al submit: ${targetId} è di u/${author} ` +
        '(contenuto proprio o di un moderatore); nessuna azione.',
    });
  }
  return toast(RAPID_BLOCKED_TOAST);
}

export async function menuRapidPreferences(
  bot: BotSettings
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const username = await currentUsername();
  const prefs = await loadRapidPreferences(username);
  const postDefaults = resolveRapidRemoverDefaults({
    isPost: true,
    settings: rapidSettings(bot),
    preferences: prefs,
  });
  const commentDefaults = resolveRapidRemoverDefaults({
    isPost: false,
    settings: rapidSettings(bot),
    preferences: prefs,
  });
  return {
    showForm: {
      name: 'rapidRemoverPreferencesForm',
      form: {
        title: 'Preferenze rimozione con doppio motivo',
        description:
          'Preferenze personali per "Rimuovi con doppio motivo": valgono solo per te e ' +
          'hanno priorità sulle impostazioni del subreddit.',
        acceptLabel: 'Salva preferenze',
        cancelLabel: 'Annulla',
        fields: [
          {
            type: 'boolean',
            name: 'lockRemovedPost',
            label: 'Lock post rimosso',
            defaultValue: postDefaults.lockTarget,
          },
          {
            type: 'boolean',
            name: 'lockRemovedComment',
            label: 'Lock commento rimosso',
            defaultValue: commentDefaults.lockTarget,
          },
          {
            type: 'boolean',
            name: 'lockReasonComment',
            label: 'Lock commento col motivo',
            defaultValue: postDefaults.lockReasonComment,
          },
          {
            type: 'boolean',
            name: 'stickyReasonComment',
            label: 'Sticky commento col motivo (predefinito)',
            defaultValue: postDefaults.stickyReasonComment,
          },
          {
            type: 'boolean',
            name: 'distinguishReasonComment',
            label: 'Distinguish commento col motivo (predefinito)',
            defaultValue: postDefaults.distinguishReasonComment,
          },
          {
            type: 'boolean',
            name: 'addModNote',
            label: "Aggiungi nota mod all'utente (predefinito)",
            defaultValue: postDefaults.addModNote,
          },
          {
            type: 'boolean',
            name: 'editBeforeAdding',
            label: 'Modifica prima di inviare (predefinito)',
            defaultValue: postDefaults.editBeforeAdding,
          },
          {
            type: 'boolean',
            name: 'asSpam',
            label: 'Rimuovi come spam (predefinito)',
            defaultValue: postDefaults.asSpam,
          },
          {
            type: 'boolean',
            name: 'clearAuthorCache',
            label: 'Azzera cache riepiloghi autore',
            helpText: 'Solo se i riepiloghi autore mostrano dati vecchi.',
            defaultValue: false,
          },
        ],
      },
    },
  };
}

const AUTHOR_CACHE_VERSION_KEY = 'manualActions:authorCacheVersion';

export async function formRapidPreferences(
  bot: BotSettings,
  values: FormValues
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const username = await currentUsername();
  if (!username) return toast('Utente non identificato: preferenze non salvate.');
  const prefs: RapidRemoverPreferences = {
    lockRemovedPost: boolValue(values, 'lockRemovedPost', bot.rapidRemoverLockRemoved),
    lockRemovedComment: boolValue(
      values,
      'lockRemovedComment',
      bot.rapidRemoverLockRemovedComments
    ),
    lockReasonComment: boolValue(values, 'lockReasonComment', bot.rapidRemoverStickyComment),
    stickyReasonComment: boolValue(values, 'stickyReasonComment', true),
    distinguishReasonComment: boolValue(values, 'distinguishReasonComment', true),
    addModNote: boolValue(values, 'addModNote', bot.rapidRemoverAddModNoteDefault),
    editBeforeAdding: boolValue(values, 'editBeforeAdding', false),
    asSpam: boolValue(values, 'asSpam', false),
  };
  await redis.set(rapidPrefsKey(username), JSON.stringify(prefs));
  if (boolValue(values, 'clearAuthorCache', false)) {
    // Bump di versione: invalida tutte le cache autore esistenti.
    const current = Number((await redis.get(AUTHOR_CACHE_VERSION_KEY)) ?? '0');
    await redis.set(
      AUTHOR_CACHE_VERSION_KEY,
      String((Number.isFinite(current) ? current : 0) + 1)
    );
  }
  return toast('Preferenze rimozione con doppio motivo salvate.', 'success');
}

/* ---------------------------------------------- Rimozione con doppio motivo: riepilogo autore */

const AUTHOR_CACHE_TTL_SECONDS = 6 * 3600;
const MODLOG_SCAN_LIMIT = 1000;

async function fetchAuthorSummaryData(
  username: string
): Promise<AuthorSummaryData> {
  const version = (await redis.get(AUTHOR_CACHE_VERSION_KEY).catch(() => null)) ?? '0';
  const cacheKey =
    `manualActions:authorSummary:v${version}:` +
    `${subredditName().toLocaleLowerCase('en-US')}:` +
    username.toLocaleLowerCase('en-US');
  try {
    const cached = await redis.get(cacheKey);
    if (cached) return JSON.parse(cached) as AuthorSummaryData;
  } catch {
    // prosegui con fetch
  }

  const data: AuthorSummaryData = {
    username,
    removals: 0,
    bans: 0,
    mutes: 0,
    socialDomains: [],
    modNotes: [],
  };
  const [userResult, modlogResult, notesResult] = await Promise.allSettled([
    reddit.getUserByUsername(username),
    reddit
      .getModerationLog({
        subredditName: subredditName(),
        limit: MODLOG_SCAN_LIMIT,
        pageSize: 100,
      })
      .all(),
    reddit
      .getModNotes({ subreddit: subredditName(), user: username, limit: 100 })
      .all(),
  ]);

  if (userResult.status === 'fulfilled' && userResult.value) {
    const user = userResult.value;
    data.createdAtMs = user.createdAt.getTime();
    data.linkKarma = user.linkKarma;
    data.commentKarma = user.commentKarma;
    const links = await user.getSocialLinks().catch(() => []);
    data.socialDomains = links
      .map((link) => socialDomainOf(link.outboundUrl))
      .filter(Boolean);
  }
  if (modlogResult.status === 'fulfilled') {
    const target = username.toLocaleLowerCase('en-US');
    for (const action of modlogResult.value) {
      if ((action.target?.author ?? '').toLocaleLowerCase('en-US') !== target) {
        continue;
      }
      if (
        action.type === 'removelink' ||
        action.type === 'removecomment' ||
        action.type === 'spamlink' ||
        action.type === 'spamcomment'
      ) {
        data.removals++;
      } else if (action.type === 'banuser') {
        data.bans++;
      } else if (action.type === 'muteuser') {
        data.mutes++;
      }
    }
  }
  if (notesResult.status === 'fulfilled') {
    data.modNotes = [...notesResult.value]
      .filter((note) => note.type === 'NOTE' && note.userNote?.note)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((note) => note.userNote?.note ?? '')
      .filter(Boolean)
      .slice(0, 2);
  }

  await redis
    .set(cacheKey, JSON.stringify(data), {
      expiration: new Date(Date.now() + AUTHOR_CACHE_TTL_SECONDS * 1000),
    })
    .catch(() => undefined);
  return data;
}

async function authorSummaryText(
  bot: BotSettings,
  username: string
): Promise<string> {
  if (!username || username === '[deleted]') return 'Autore non disponibile.';
  try {
    const data = await fetchAuthorSummaryData(username);
    return formatAuthorSummary(
      data,
      {
        removals: bot.rapidRemoverRepeatRemovalsThreshold,
        bans: bot.rapidRemoverRepeatBansThreshold,
        mutes: bot.rapidRemoverRepeatMutesThreshold,
      },
      parseExactList(bot.rapidRemoverFlaggedSocialDomains),
      Date.now()
    );
  } catch (error) {
    await recordError('rapid-remover-author-summary', error);
    return `u/${username} (riepilogo non disponibile)`;
  }
}

/* ------------------------------------------------- Rimozione con doppio motivo: menu/form */

interface RapidTarget {
  targetId: string;
  isPost: boolean;
  author: string;
  permalink: string;
  postId: T3;
  preview: string;
}

async function fetchRapidTarget(targetId: string): Promise<RapidTarget> {
  if (targetId.startsWith('t3_')) {
    const post = await reddit.getPostById(targetId as T3);
    return {
      targetId,
      isPost: true,
      author: post.authorName,
      permalink: redditPermalink(post.permalink),
      postId: post.id,
      preview: post.title,
    };
  }
  const comment = await reddit.getCommentById(targetId as T1);
  return {
    targetId,
    isPost: false,
    author: comment.authorName,
    permalink: redditPermalink(comment.permalink),
    postId: comment.postId,
    preview: comment.body,
  };
}

function hiddenField(name: string, label: string, value: string): FormField {
  return { type: 'string', name, label, defaultValue: value, disabled: true };
}

export async function menuRapidRemover(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!/^t[13]_/.test(request.targetId)) return toast('Contenuto non valido.');

  let target: RapidTarget;
  try {
    target = await fetchRapidTarget(request.targetId);
  } catch (error) {
    await recordError('rapid-remover-fetch', error);
    return toast('Contenuto non recuperabile: nessuna azione.');
  }

  const [nativeReasons, username, summary] = await Promise.all([
    fetchNativeRemovalReasons(bot),
    currentUsername(),
    authorSummaryText(bot, target.author),
  ]);
  const prefs = await loadRapidPreferences(username);
  const defaults = resolveRapidRemoverDefaults({
    isPost: target.isPost,
    settings: rapidSettings(bot),
    preferences: prefs,
  });

  // Il form si apre anche su contenuti propri/di moderatori, riepilogo
  // autore incluso: la guardia rifiuta solo al submit, senza azioni.
  // NIENTE rimozione all'apertura del form: il contenuto viene rimosso
  // solo al submit confermato (Live). Annullare lascia tutto intatto.

  await saveFormState('rapidRemoverForm', {
    targetId: target.targetId,
    postId: target.postId,
    author: target.author || 'utente',
    permalink: target.permalink,
    reasonIds: JSON.stringify(nativeReasons.map((reason) => reason.id)),
  });
  return {
    showForm: {
      name: 'rapidRemoverForm',
      form: {
        title: target.isPost
          ? 'Rimuovi post con motivo/i'
          : 'Rimuovi commento con motivo/i',
        description:
          `${truncate(target.preview.replace(/\s+/g, ' ').trim(), 180)}\n` +
          `${summary}\n\n` +
          (mode === 'live'
            ? 'Il contenuto verrà rimosso solo quando invii. Scegli uno ' +
              'o più motivi: il commento col motivo è l’unica consegna ' +
              '(niente DM). Senza motivi selezionati e senza motivo ' +
              'personalizzato, il contenuto viene rimosso senza commento ' +
              'motivo. Annullando non succede niente.'
            : '[Shadow] Nessuna rimozione reale: verrà registrato soltanto ' +
              'cosa sarebbe successo. Senza motivi, in live il contenuto ' +
              'verrebbe rimosso senza commento motivo.'),
        acceptLabel: 'Aggiungi motivi selezionati',
        cancelLabel: 'Annulla',
        fields: [
          {
            type: 'group',
            label: 'Motivi di rimozione',
            fields: [
              ...nativeReasons.map((reason, index) => ({
                type: 'boolean' as const,
                name: `reason_${index}`,
                label: truncate(reason.title, 100),
                defaultValue: false,
              })),
              {
                type: 'paragraph' as const,
                name: 'customReason',
                label: 'Motivo personalizzato',
                placeholder: 'Aggiungi un motivo personalizzato…',
                required: false,
              },
            ],
          },
          {
            type: 'boolean',
            name: 'editBeforeAdding',
            label: 'Modifica prima di inviare',
            helpText: 'Apre un secondo form per modificare il messaggio.',
            defaultValue: defaults.editBeforeAdding,
          },
          {
            type: 'boolean',
            name: 'addModNote',
            label: "Aggiungi nota mod all'utente",
            helpText: 'Mod note nativa sull’autore con i motivi selezionati.',
            defaultValue: defaults.addModNote,
          },
          {
            type: 'group',
            label: 'Dettagli',
            fields: [
              targetField(target.targetId),
              hiddenField('postId', 'Post (ID)', target.postId),
              hiddenField('author', 'Autore', target.author || 'utente'),
              hiddenField('permalink', 'Link contenuto', target.permalink),
              hiddenField(
                'reasonIds',
                'Motivi disponibili',
                JSON.stringify(nativeReasons.map((reason) => reason.id))
              ),
            ],
          },
        ],
      },
    },
  };
}

export async function menuHealth(bot: BotSettings): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  return toast(await healthSummary(bot));
}

export async function menuShadowLog(bot: BotSettings): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const entries = await readShadowLog(8);
  if (entries.length === 0) {
    return toast(
      `Shadow log vuoto. Core: ${bot.coreMode}. Le azioni in shadow verranno registrate qui.`
    );
  }
  return toast(entries.map(formatShadowEntry).join('\n'));
}

/* ------------------------------------------------------------------- Mop */

interface MopJobState {
  targetId: string;
  options: {
    remove: boolean;
    lock: boolean;
    skipDistinguished: boolean;
    skipAlreadyActioned: boolean;
    maxComments: number;
  };
  iteration: number;
  totals: { removed: number; locked: number; skipped: number; errors: number };
  requestedBy: string;
}

async function fetchMopCandidates(
  targetId: string,
  limit: number
): Promise<{ candidates: MopCandidate[]; byId: Map<string, { remove: () => Promise<void>; lock: () => Promise<void> }> }> {
  let postId: T3;
  let commentId: T1 | undefined;
  if (targetId.startsWith('t3_')) {
    postId = targetId as T3;
  } else {
    const root = await reddit.getCommentById(targetId as T1);
    postId = root.postId;
    commentId = root.id;
  }
  const comments = await reddit
    .getComments({ postId, commentId, limit, pageSize: 100, sort: 'new' })
    .all();
  const byId = new Map<string, { remove: () => Promise<void>; lock: () => Promise<void> }>();
  const candidates = comments
    .filter((comment) => comment.id !== commentId)
    .map((comment) => {
      byId.set(comment.id, {
        remove: () => comment.remove(),
        lock: () => comment.lock(),
      });
      return {
        id: comment.id,
        distinguished: comment.distinguishedBy !== undefined,
        removed: comment.removed,
        locked: comment.locked,
      };
    });
  return { candidates, byId };
}

async function runMopBatchOnce(
  state: MopJobState
): Promise<{ done: boolean; summary: string }> {
  const fetchLimit = Math.min(1000, state.options.maxComments * 2 + 50);
  const { candidates, byId } = await fetchMopCandidates(state.targetId, fetchLimit);
  const selection = mopSelect(candidates, state.options);
  const jobs: (() => Promise<void>)[] = [];
  for (const id of selection.toRemove) {
    const entry = byId.get(id);
    if (entry) jobs.push(async () => { await entry.remove(); state.totals.removed++; });
  }
  for (const id of selection.toLock) {
    const entry = byId.get(id);
    if (entry) jobs.push(async () => { await entry.lock(); state.totals.locked++; });
  }
  state.totals.skipped += selection.skipped;
  // Concorrenza limitata per non saturare le API.
  for (let i = 0; i < jobs.length; i += 5) {
    const results = await Promise.allSettled(jobs.slice(i, i + 5).map((job) => job()));
    state.totals.errors += results.filter((r) => r.status === 'rejected').length;
  }
  const done = !selection.truncated;
  const summary =
    `Mop ${state.targetId}: rimossi ${state.totals.removed}, lockati ${state.totals.locked}, ` +
    `saltati ${state.totals.skipped}, errori ${state.totals.errors}` +
    (done ? '.' : ' — continua a lotti via scheduler.');
  return { done, summary };
}

const MOP_JOB_KEY = (jobId: string): string => `manualActions:mopJob:${jobId}`;

async function scheduleMopContinuation(state: MopJobState): Promise<void> {
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await redis.set(MOP_JOB_KEY(jobId), JSON.stringify(state), {
    expiration: new Date(Date.now() + 86_400_000),
  });
  await scheduler.runJob({
    name: 'mopBatch',
    data: { jobId },
    runAt: new Date(Date.now() + 60_000),
  });
}

/** Continuazione Mop via scheduler (lotti successivi). */
export async function runMopBatchJob(bot: BotSettings, jobId: string): Promise<void> {
  const raw = await redis.get(MOP_JOB_KEY(jobId));
  if (!raw) return;
  await redis.del(MOP_JOB_KEY(jobId));
  if (moduleMode(bot, 'manualActions') !== 'live') {
    await recordShadow(bot, {
      module: 'manualActions',
      action: 'mop-batch-cancelled',
      targetId: jobId,
      detail: 'Continuazione Mop annullata: modulo non più live.',
    });
    return;
  }
  const state = JSON.parse(raw) as MopJobState;
  state.iteration++;
  try {
    const { done, summary } = await runMopBatchOnce(state);
    if (!done && state.iteration < 20) {
      await scheduleMopContinuation(state);
    } else {
      await notifyModmail(
        'Comment Mop completato',
        `${summary}\n\nRichiesto da u/${state.requestedBy} su r/${subredditName()}.`
      ).catch((error: unknown) => recordError('mop-report', error));
    }
  } catch (error) {
    await recordError('mop-batch', error);
  }
}

export async function formMop(bot: BotSettings, valuesInput: FormValues): Promise<UiResponse> {
  const values = await withFormStateFallback('mopForm', valuesInput, ['targetId']);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) return toast('Conferma mancante: nessuna azione.');
  const targetId = stringValue(values, 'targetId');
  if (!/^t[13]_/.test(targetId)) return toast('ID contenuto non valido.');
  const options = {
    remove: boolValue(values, 'remove', bot.mopDefaultRemove),
    lock: boolValue(values, 'lock', bot.mopDefaultLock),
    // Comportamento fisso: non disattivabile da impostazioni o form.
    skipDistinguished: true,
    skipAlreadyActioned: true,
    maxComments: Math.min(1000, numberValue(values, 'maxComments', bot.mopMaxComments)),
  };
  if (!options.remove && !options.lock) return toast('Seleziona almeno rimozione o lock.');

  if (mode === 'shadow') {
    const { candidates } = await fetchMopCandidates(
      targetId,
      Math.min(1000, options.maxComments * 2 + 50)
    ).catch(() => ({ candidates: [] as MopCandidate[] }));
    const selection = mopSelect(candidates, options);
    const detail =
      `Avrei rimosso ${selection.toRemove.length} e lockato ${selection.toLock.length} commenti ` +
      `(saltati ${selection.skipped}${selection.truncated ? ', oltre il limite di lotto' : ''}) su ${targetId}.`;
    await recordShadow(bot, { module: 'manualActions', action: 'comment-mop', targetId, detail });
    return toast(`[Shadow] ${detail}`);
  }

  const user = await reddit.getCurrentUser();
  const state: MopJobState = {
    targetId,
    options,
    iteration: 0,
    totals: { removed: 0, locked: 0, skipped: 0, errors: 0 },
    requestedBy: user?.username ?? 'moderatore',
  };
  try {
    const { done, summary } = await runMopBatchOnce(state);
    if (!done) await scheduleMopContinuation(state);
    return toast(summary, state.totals.errors === 0 ? 'success' : 'neutral');
  } catch (error) {
    await recordError('comment-mop', error);
    return toast('Mop fallito: vedi log del bot / health check.');
  }
}

/* ------------------------------------------------------------------ Voice */

export async function formVoice(bot: BotSettings, valuesInput: FormValues): Promise<UiResponse> {
  const values = await withFormStateFallback('voiceForm', valuesInput, ['targetId']);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) return toast('Conferma mancante: nessuna azione.');
  const targetId = stringValue(values, 'targetId');
  const text = stringValue(values, 'text');
  if (!/^t[13]_/.test(targetId) || !text) return toast('Testo o contenuto mancante.');
  const pin = boolValue(values, 'pin', bot.voiceDefaultPin);
  const lock = boolValue(values, 'lock', bot.voiceDefaultLock);
  const distinguish = boolValue(values, 'distinguish', bot.voiceDefaultDistinguish);

  if (mode === 'shadow') {
    const detail = `Avrei pubblicato commento ufficiale su ${targetId} (pin=${pin}, lock=${lock}, distinguish=${distinguish}): ${truncate(text, 200)}`;
    await recordShadow(bot, { module: 'manualActions', action: 'voice-of-mods', targetId, detail });
    return toast(`[Shadow] ${detail}`);
  }
  try {
    const comment = await reddit.submitComment({ id: targetId as T1 | T3, text });
    const isTopLevelOnPost = targetId.startsWith('t3_');
    if (distinguish || (pin && isTopLevelOnPost)) {
      await comment.distinguish(pin && isTopLevelOnPost);
    }
    if (lock) await comment.lock();
    return {
      showToast: { text: 'Commento ufficiale pubblicato.', appearance: 'success' },
      navigateTo: redditPermalink(comment.permalink),
    };
  } catch (error) {
    await recordError('voice-of-mods', error);
    return toast('Pubblicazione fallita: vedi log del bot / health check.');
  }
}

/* ------------------------------------------------------------ Rimozione con doppio motivo */

async function publishReasonComment(input: {
  postId: T3;
  message: string;
  lockReasonComment: boolean;
  stickyReasonComment: boolean;
  distinguishReasonComment: boolean;
}): Promise<void> {
  const comment = await reddit.submitComment({
    id: input.postId,
    text: input.message,
  });
  // Sticky implica distinguish; senza sticky si può comunque
  // distinguere come moderatore. Consegna sempre solo commento.
  if (input.stickyReasonComment || input.distinguishReasonComment) {
    await comment.distinguish(input.stickyReasonComment);
  }
  if (input.lockReasonComment) await comment.lock();
}

/** Rimozione effettiva al submit + eventuale lock del contenuto. */
async function applyRapidRemoval(input: {
  targetId: string;
  isPost: boolean;
  asSpam: boolean;
  lockTarget: boolean;
}): Promise<void> {
  if (input.isPost) {
    const post = await reddit.getPostById(input.targetId as T3);
    await post.remove(input.asSpam);
    if (input.lockTarget && !post.locked) await post.lock();
  } else {
    const comment = await reddit.getCommentById(input.targetId as T1);
    await comment.remove(input.asSpam);
    if (input.lockTarget && !comment.locked) await comment.lock();
  }
}

/**
 * Mod note nativa sull'autore (API reddit.addModNote, max 250
 * caratteri). Un fallimento non annulla la rimozione: viene registrato
 * e segnalato nel toast dal chiamante.
 */
async function addRapidModNote(input: {
  author: string;
  targetId: string;
  titles: readonly string[];
  kind: string;
  permalink: string;
}): Promise<boolean> {
  if (!input.author || input.author === '[deleted]' || input.author === 'utente') {
    return false;
  }
  try {
    await reddit.addModNote({
      subreddit: subredditName(),
      user: input.author,
      note: buildRapidModNoteText({
        titles: input.titles,
        kind: input.kind,
        permalink: input.permalink,
      }),
      redditId: input.targetId as T1 | T3,
    });
    return true;
  } catch (error) {
    await recordError('rapid-remover-mod-note', error);
    return false;
  }
}

interface RapidSubmitOptions {
  asSpam: boolean;
  lockTarget: boolean;
  lockReasonComment: boolean;
  stickyReasonComment: boolean;
  distinguishReasonComment: boolean;
  addModNote: boolean;
}

export async function formRapidRemover(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('rapidRemoverForm', valuesInput, [
    'targetId',
    'postId',
    'author',
    'permalink',
    'reasonIds',
  ]);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  const targetId = stringValue(values, 'targetId');
  if (!/^t[13]_/.test(targetId)) return toast('Contenuto mancante.');
  const isPost = targetId.startsWith('t3_');
  const postId = stringValue(values, 'postId') as T3;
  const author = stringValue(values, 'author') || 'utente';
  const permalink = stringValue(values, 'permalink');
  const username = await currentUsername();
  if (await rapidRemovalBlocked(author, username)) {
    return rapidBlockedSubmitResponse(
      bot,
      mode,
      targetId,
      author,
      'rapid-remover-blocked'
    );
  }
  const prefs = await loadRapidPreferences(username);
  const defaults = resolveRapidRemoverDefaults({
    isPost,
    settings: rapidSettings(bot),
    preferences: prefs,
  });
  // Lock/spam/sticky/distinguish non sono nel form principale:
  // valgono preferenze personali e impostazioni (override nel form
  // di modifica). Solo nota mod resta come interruttore essenziale.
  const options: RapidSubmitOptions = {
    asSpam: defaults.asSpam,
    lockTarget: defaults.lockTarget,
    lockReasonComment: defaults.lockReasonComment,
    stickyReasonComment: defaults.stickyReasonComment,
    distinguishReasonComment: defaults.distinguishReasonComment,
    addModNote: boolValue(values, 'addModNote', defaults.addModNote),
  };
  const editBeforeAdding = boolValue(values, 'editBeforeAdding', false);

  let reasonIds: string[] = [];
  try {
    const parsed: unknown = JSON.parse(stringValue(values, 'reasonIds') || '[]');
    if (Array.isArray(parsed)) {
      reasonIds = parsed.filter((id): id is string => typeof id === 'string');
    }
  } catch {
    reasonIds = [];
  }
  const nativeReasons = await fetchNativeRemovalReasons(bot);
  const byId = new Map(nativeReasons.map((reason) => [reason.id, reason]));
  const selectedTitles: string[] = [];
  const reasons: string[] = [];
  reasonIds.forEach((id, index) => {
    if (!boolValue(values, `reason_${index}`, false)) return;
    const reason = byId.get(id);
    if (reason && reason.message.trim()) {
      reasons.push(reason.message.trim());
      selectedTitles.push(reason.title);
    }
  });
  const customReason = stringValue(values, 'customReason');
  if (customReason) {
    reasons.push(customReason);
    selectedTitles.push('personalizzato');
  }

  const parts = buildRapidRemovalMessageParts({
    reasons,
    header: bot.rapidRemoverHeader,
    footer: bot.rapidRemoverFooter,
    multiHeader: bot.rapidRemoverMultiHeader,
    multiFooter: bot.rapidRemoverMultiFooter,
    existingHeader: bot.rapidRemoverExistingHeader,
    existingFooter: bot.rapidRemoverExistingFooter,
    subreddit: subredditName(),
    username: author,
    permalink,
    kind: isPost ? 'post' : 'commento',
  });
  const message = parts.message;

  if (mode === 'shadow') {
    const detail =
      `Avrei rimosso ${targetId} di u/${author} al submit e aggiunto ` +
      `${reasons.length} motivi (${selectedTitles.join(', ') || 'nessuno'}, ` +
      `spam=${options.asSpam}, lock=${options.lockTarget}, ` +
      `lockMotivo=${options.lockReasonComment}, ` +
      `sticky=${options.stickyReasonComment}, ` +
      `distinguish=${options.distinguishReasonComment}, ` +
      `notaMod=${options.addModNote}, edit=${editBeforeAdding})` +
      (message ? `: ${truncate(message, 300)}` : ' senza commento motivo.');
    await recordShadow(bot, {
      module: 'manualActions',
      action: 'rapid-remover',
      targetId,
      detail,
    });
    return toast(`[Shadow] ${detail}`);
  }

  // Con modifica prima di inviare, la rimozione avviene solo alla
  // conferma del secondo form: annullare lì lascia il contenuto intatto.
  if (editBeforeAdding && message) {
    await saveFormState('rapidRemoverEditForm', {
      targetId,
      postId,
      author,
      permalink,
      titles: JSON.stringify(selectedTitles),
      addModNote: String(options.addModNote),
    });
    return {
      showForm: {
        name: 'rapidRemoverEditForm',
        form: {
          title: 'Modifica messaggio di rimozione',
          description:
            'Modifica titolo e corpo prima di rimuovere e pubblicare il ' +
            'commento motivo (unica consegna, niente DM). Annullando, il ' +
            'contenuto resta intatto.',
          acceptLabel: 'Rimuovi e pubblica',
          cancelLabel: 'Annulla',
          fields: [
            {
              type: 'paragraph',
              name: 'title',
              label: 'Titolo messaggio',
              defaultValue: parts.title,
              required: false,
            },
            {
              type: 'paragraph',
              name: 'body',
              label: 'Corpo messaggio (markdown)',
              defaultValue: parts.body,
              required: false,
            },
            {
              type: 'boolean',
              name: 'lockTarget',
              label: isPost ? 'Lock del post rimosso' : 'Lock del commento rimosso',
              defaultValue: options.lockTarget,
            },
            {
              type: 'boolean',
              name: 'stickyReasonComment',
              label: 'Sticky commento col motivo',
              defaultValue: options.stickyReasonComment,
            },
            {
              type: 'boolean',
              name: 'distinguishReasonComment',
              label: 'Distinguish commento col motivo',
              defaultValue: options.distinguishReasonComment,
            },
            {
              type: 'boolean',
              name: 'lockReasonComment',
              label: 'Lock commento col motivo',
              defaultValue: options.lockReasonComment,
            },
            {
              type: 'boolean',
              name: 'asSpam',
              label: 'Rimuovi come spam',
              defaultValue: options.asSpam,
            },
            {
              type: 'group',
              label: 'Dettagli',
              fields: [
                targetField(targetId),
                hiddenField('postId', 'Post (ID)', postId),
                hiddenField('author', 'Autore', author),
                hiddenField('permalink', 'Link contenuto', permalink),
                hiddenField(
                  'titles',
                  'Motivi selezionati',
                  JSON.stringify(selectedTitles)
                ),
                hiddenField('addModNote', 'Nota mod', String(options.addModNote)),
              ],
            },
          ],
        },
      },
    };
  }

  try {
    await applyRapidRemoval({ targetId, isPost, ...options });
  } catch (error) {
    await recordError('rapid-remover', error);
    return toast('Rimozione fallita: vedi log del bot / health check.');
  }

  let noteOk = true;
  if (options.addModNote) {
    noteOk = await addRapidModNote({
      author,
      targetId,
      titles: selectedTitles,
      kind: isPost ? 'post' : 'commento',
      permalink,
    });
  }
  const noteSuffix = options.addModNote
    ? noteOk
      ? ' Nota mod aggiunta.'
      : ' Nota mod NON aggiunta (errore registrato).'
    : '';

  if (!message) {
    return toast(`Contenuto rimosso, nessun motivo aggiunto.${noteSuffix}`, 'success');
  }
  try {
    await publishReasonComment({ postId, message, ...options });
    return toast(
      `Contenuto rimosso con commento col motivo.${noteSuffix}`,
      'success'
    );
  } catch (error) {
    await recordError('rapid-remover', error);
    return toast(
      `Contenuto rimosso, ma commento motivo fallito: vedi log del bot.${noteSuffix}`
    );
  }
}

export async function formRapidRemoverEdit(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('rapidRemoverEditForm', valuesInput, [
    'targetId',
    'postId',
    'author',
    'permalink',
    'titles',
    'addModNote',
  ]);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  const targetId = stringValue(values, 'targetId');
  const postId = stringValue(values, 'postId') as T3;
  const author = stringValue(values, 'author') || 'utente';
  const permalink = stringValue(values, 'permalink');
  // Titolo/corpo separati; fallback al vecchio campo unico "message".
  const message =
    composeRapidRemovalMessage(
      stringValue(values, 'title'),
      stringValue(values, 'body')
    ) || stringValue(values, 'message');
  if (!/^t[13]_/.test(targetId) || !postId || !message) {
    return toast('Messaggio o contenuto mancante: nessuna azione.');
  }
  const username = await currentUsername();
  if (await rapidRemovalBlocked(author, username)) {
    return rapidBlockedSubmitResponse(
      bot,
      mode,
      targetId,
      author,
      'rapid-remover-edit-blocked'
    );
  }
  const isPost = targetId.startsWith('t3_');
  // Override del form di modifica: priorità massima su preferenze/settings.
  const prefs = await loadRapidPreferences(username);
  const boolOverride = (name: string): boolean | undefined =>
    typeof values[name] === 'boolean' ? (values[name] as boolean) : undefined;
  const resolved = resolveRapidRemoverDefaults({
    isPost,
    settings: rapidSettings(bot),
    preferences: prefs,
    editOverrides: {
      lockTarget: boolOverride('lockTarget'),
      lockReasonComment: boolOverride('lockReasonComment'),
      stickyReasonComment: boolOverride('stickyReasonComment'),
      distinguishReasonComment: boolOverride('distinguishReasonComment'),
      asSpam: boolOverride('asSpam'),
      addModNote:
        stringValue(values, 'addModNote') === 'true'
          ? true
          : stringValue(values, 'addModNote') === 'false'
            ? false
            : undefined,
    },
  });
  const asSpam = resolved.asSpam;
  let titles: string[] = [];
  try {
    const parsed: unknown = JSON.parse(stringValue(values, 'titles') || '[]');
    if (Array.isArray(parsed)) {
      titles = parsed.filter((t): t is string => typeof t === 'string');
    }
  } catch {
    titles = [];
  }

  if (mode === 'shadow') {
    const detail =
      `Avrei rimosso ${targetId} e pubblicato il messaggio modificato su ${postId} ` +
      `(spam=${asSpam}, lock=${resolved.lockTarget}, ` +
      `lockMotivo=${resolved.lockReasonComment}, ` +
      `sticky=${resolved.stickyReasonComment}, ` +
      `distinguish=${resolved.distinguishReasonComment}, ` +
      `notaMod=${resolved.addModNote}): ` +
      truncate(message, 300);
    await recordShadow(bot, {
      module: 'manualActions',
      action: 'rapid-remover-edit',
      targetId,
      detail,
    });
    return toast(`[Shadow] ${detail}`);
  }

  try {
    await applyRapidRemoval({
      targetId,
      isPost,
      asSpam,
      lockTarget: resolved.lockTarget,
    });
  } catch (error) {
    await recordError('rapid-remover-edit', error);
    return toast('Rimozione fallita: vedi log del bot / health check.');
  }
  let noteOk = true;
  if (resolved.addModNote) {
    noteOk = await addRapidModNote({
      author,
      targetId,
      titles,
      kind: isPost ? 'post' : 'commento',
      permalink,
    });
  }
  const noteSuffix = resolved.addModNote
    ? noteOk
      ? ' Nota mod aggiunta.'
      : ' Nota mod NON aggiunta (errore registrato).'
    : '';
  try {
    await publishReasonComment({
      postId,
      message,
      lockReasonComment: resolved.lockReasonComment,
      stickyReasonComment: resolved.stickyReasonComment,
      distinguishReasonComment: resolved.distinguishReasonComment,
    });
    return toast(`Contenuto rimosso, commento col motivo pubblicato.${noteSuffix}`, 'success');
  } catch (error) {
    await recordError('rapid-remover-edit', error);
    return toast(
      `Contenuto rimosso, ma commento motivo fallito: vedi log del bot.${noteSuffix}`
    );
  }
}
