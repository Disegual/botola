import { reddit, redis, scheduler } from '@devvit/web/server';
import type { FormField, MenuItemRequest, T1, T3, UiResponse } from '@devvit/web/shared';
import {
  buildRemovalText,
  formatShadowEntry,
  mopSelect,
  redditPermalink,
  resolveRemovalReason,
  type RemovalReasonOption,
  truncate,
  type MopCandidate,
} from '../core/logic.js';
import type { BotSettings } from '../core/settings.js';
import { notifyModmail } from './notify.js';
import {
  healthSummary,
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

export async function hasModeratorPermission(): Promise<boolean> {
  const [user, subreddit] = await Promise.all([
    reddit.getCurrentUser(),
    reddit.getCurrentSubreddit(),
  ]);
  if (!user) return false;
  const permissions = await user.getModPermissionsForSubreddit(subreddit.name);
  return permissions.includes('all') || permissions.includes('posts');
}

function toast(text: string, appearance: 'neutral' | 'success' = 'neutral'): UiResponse {
  return { showToast: { text: truncate(text, 1000), appearance } };
}

const OFF_TOAST =
  'Modulo azioni manuali disattivato (mode OFF nelle settings del bot). Nessuna azione eseguita.';

function targetField(targetId: string): FormField {
  return {
    type: 'string',
    name: 'targetId',
    label: 'Contenuto (ID, non modificare)',
    defaultValue: targetId,
    required: true,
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
  return {
    showForm: {
      name: 'mopForm',
      form: {
        title: 'Comment Mop — rimozione/lock in massa',
        description:
          request.location === 'post'
            ? 'Agisce su tutti i commenti di questo post.'
            : 'Agisce sui commenti sotto questo commento.',
        acceptLabel: 'Esegui Mop',
        cancelLabel: 'Annulla',
        fields: [
          targetField(request.targetId),
          { type: 'boolean', name: 'remove', label: 'Rimuovi commenti', defaultValue: bot.mopDefaultRemove },
          { type: 'boolean', name: 'lock', label: 'Lock commenti', defaultValue: bot.mopDefaultLock },
          { type: 'boolean', name: 'skipDistinguished', label: 'Salta commenti distinguished (mod)', defaultValue: bot.mopSkipDistinguished },
          { type: 'boolean', name: 'skipAlreadyActioned', label: 'Salta già rimossi e lockati', defaultValue: bot.mopSkipAlreadyActioned },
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
  return {
    showForm: {
      name: 'voiceForm',
      form: {
        title: 'Voce dei mod / risposta ufficiale',
        description:
          'Commento ufficiale del team (account del bot), senza rimuovere il contenuto. Unifica Voice of mods e Reason without Removal.',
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
    // API Devvit presente in @devvit/web 0.15.8:
    // Subreddit.getRemovalReasons() -> {id, title, message}[].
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

export async function menuRapidRemover(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  const isPost = request.targetId.startsWith('t3_');
  const nativeReasons = await fetchNativeRemovalReasons(bot);
  return {
    showForm: {
      name: 'rapidRemoverForm',
      form: {
        title: 'Rapid Remover — rimuovi con motivo',
        description:
          'Rimuove il contenuto e lascia un commento sticky bloccato con header/footer delle settings. Come l\'app attuale usa i motivi nativi del subreddit (fallback "Nessuno").',
        acceptLabel: 'Rimuovi',
        cancelLabel: 'Annulla',
        fields: [
          targetField(request.targetId),
          ...(nativeReasons.length > 0
            ? [
                {
                  type: 'select' as const,
                  name: 'removalReasonId',
                  label: 'Motivo nativo del subreddit',
                  helpText:
                    'Saved removal reasons nativi (useExistingRemovalReasons). Il testo libero sotto, se compilato, ha precedenza.',
                  options: [
                    {
                      label: `${bot.rapidRemoverRemovalReasonFallback} (nessun motivo nativo)`,
                      value: '',
                    },
                    ...nativeReasons.map((reason) => ({
                      label: truncate(reason.title, 100),
                      value: reason.id,
                    })),
                  ],
                  defaultValue: [''],
                },
              ]
            : []),
          {
            type: 'paragraph',
            name: 'reason',
            label: 'Motivo della rimozione (testo libero, opzionale)',
            helpText:
              'Se vuoto: messaggio del motivo nativo selezionato, altrimenti fallback. Placeholder {{author}} {{subreddit}} {{kind}} supportati.',
            required: false,
          },
          { type: 'boolean', name: 'asSpam', label: 'Rimuovi come spam', defaultValue: false },
          {
            type: 'boolean',
            name: 'lockTarget',
            label: isPost
              ? 'Lock del post rimosso (lockRemoved)'
              : 'Lock del commento rimosso (lockRemovedComments)',
            defaultValue: isPost
              ? bot.rapidRemoverLockRemoved
              : bot.rapidRemoverLockRemovedComments,
          },
          {
            type: 'boolean',
            name: 'stickyComment',
            label: 'Commento sticky bloccato col motivo',
            defaultValue: bot.rapidRemoverStickyComment,
          },
          {
            type: 'boolean',
            name: 'sendMessage',
            label: 'Invia anche messaggio all’autore (modmail come subreddit)',
            defaultValue: bot.rapidRemoverPmDefault,
          },
          confirmField('voglio rimuovere questo contenuto'),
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

export async function formMop(bot: BotSettings, values: FormValues): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) return toast('Conferma mancante: nessuna azione.');
  const targetId = stringValue(values, 'targetId');
  if (!/^t[13]_/.test(targetId)) return toast('ID contenuto non valido.');
  const options = {
    remove: boolValue(values, 'remove', bot.mopDefaultRemove),
    lock: boolValue(values, 'lock', bot.mopDefaultLock),
    skipDistinguished: boolValue(values, 'skipDistinguished', bot.mopSkipDistinguished),
    skipAlreadyActioned: boolValue(values, 'skipAlreadyActioned', bot.mopSkipAlreadyActioned),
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

export async function formVoice(bot: BotSettings, values: FormValues): Promise<UiResponse> {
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

/* ------------------------------------------------------------ Rapid Remover */

export async function formRapidRemover(
  bot: BotSettings,
  values: FormValues
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) return toast('Conferma mancante: nessuna azione.');
  const targetId = stringValue(values, 'targetId');
  const freeTextReason = stringValue(values, 'reason');
  if (!/^t[13]_/.test(targetId)) return toast('Contenuto mancante.');
  const selectedReasonRaw = values['removalReasonId'];
  const selectedReasonId = Array.isArray(selectedReasonRaw)
    ? String(selectedReasonRaw[0] ?? '')
    : typeof selectedReasonRaw === 'string'
      ? selectedReasonRaw
      : '';
  const nativeReasons = await fetchNativeRemovalReasons(bot);
  const resolved = resolveRemovalReason({
    freeText: freeTextReason,
    selectedReasonId,
    nativeReasons,
    fallback: bot.rapidRemoverRemovalReasonFallback,
  });
  const reason = resolved.reason;
  const asSpam = boolValue(values, 'asSpam', false);
  const isPost = targetId.startsWith('t3_');
  const lockTarget = boolValue(
    values,
    'lockTarget',
    isPost ? bot.rapidRemoverLockRemoved : bot.rapidRemoverLockRemovedComments
  );
  const stickyComment = boolValue(values, 'stickyComment', bot.rapidRemoverStickyComment);
  const sendMessage = boolValue(values, 'sendMessage', bot.rapidRemoverPmDefault);

  // Recupera autore/permalink/post prima della rimozione.
  let author: string;
  let permalink: string;
  let postId: T3;
  try {
    if (targetId.startsWith('t3_')) {
      const post = await reddit.getPostById(targetId as T3);
      author = post.authorName;
      permalink = redditPermalink(post.permalink);
      postId = post.id;
    } else {
      const comment = await reddit.getCommentById(targetId as T1);
      author = comment.authorName;
      permalink = redditPermalink(comment.permalink);
      postId = comment.postId;
    }
  } catch (error) {
    await recordError('rapid-remover-fetch', error);
    return toast('Contenuto non recuperabile: nessuna azione.');
  }

  const message = buildRemovalText({
    header: bot.rapidRemoverHeader,
    reason,
    footer: bot.rapidRemoverFooter,
    subreddit: subredditName(),
    username: author || 'utente',
    permalink,
    kind: isPost ? 'post' : 'commento',
  });

  if (mode === 'shadow') {
    const detail = `Avrei rimosso ${targetId} di u/${author} (motivo=${resolved.source}${resolved.title ? ` "${resolved.title}"` : ''}, spam=${asSpam}, lock=${lockTarget}, sticky=${stickyComment}, messaggio=${sendMessage}): ${truncate(message, 300)}`;
    await recordShadow(bot, { module: 'manualActions', action: 'rapid-remover', targetId, detail });
    return toast(`[Shadow] ${detail}`);
  }

  try {
    if (isPost) {
      const post = await reddit.getPostById(targetId as T3);
      await post.remove(asSpam);
      if (lockTarget && !post.locked) await post.lock();
    } else {
      const comment = await reddit.getCommentById(targetId as T1);
      await comment.remove(asSpam);
      if (lockTarget && !comment.locked) await comment.lock();
    }
    if (stickyComment && postId) {
      const comment = await reddit.submitComment({ id: postId, text: message });
      await comment.distinguish(true);
      await comment.lock();
    }
    if (sendMessage && author) {
      await reddit.modMail.createConversation({
        subredditName: subredditName(),
        subject: truncate(`Contenuto rimosso su r/${subredditName()}`, 100),
        body: message,
        to: `u/${author}`,
        isAuthorHidden: true,
      });
    }
    return toast(`Contenuto rimosso${stickyComment ? ' con commento sticky' : ''}${sendMessage ? ' e messaggio inviato' : ''}.`, 'success');
  } catch (error) {
    await recordError('rapid-remover', error);
    return toast('Rimozione fallita o parziale: vedi log del bot / health check.');
  }
}
