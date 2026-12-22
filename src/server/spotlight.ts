import { reddit, redis } from '@devvit/web/server';
import type { FormField, MenuItemRequest, T1, T3, UiResponse } from '@devvit/web/shared';
import {
  addSpotlightEntry,
  buildSpotlightText,
  redditPermalink,
  removeSpotlightEntry,
  truncate,
  type SpotlightEntry,
} from '../core/logic.js';
import type { BotSettings } from '../core/settings.js';
import { saveFormState, withFormStateFallback } from './formState.js';
import {
  hasModeratorPermission,
  moduleMode,
  recordError,
  recordShadow,
  subredditName,
} from './state.js';

/**
 * Commenti in evidenza: SOLO moderatori, dal menu del commento.
 * Più commenti di più persone nello stesso post, raccolti in un unico
 * commento sticky distinguished del bot, aggiornato a ogni aggiunta,
 * rimozione, modifica o cancellazione di un commento citato.
 * Nessun flair, nessun trusted user/OP, nessun webhook.
 */

const OFF_TOAST =
  'Modulo commenti in evidenza disattivato (mode OFF nelle settings del bot). Nessuna azione eseguita.';

interface SpotlightState {
  stickyCommentId?: string | undefined;
  entries: SpotlightEntry[];
}

const stateKey = (postId: string): string => `spotlight:post:${postId}`;
const commentIndexKey = (commentId: string): string =>
  `spotlight:comment:${commentId}`;

function toast(text: string, appearance: 'neutral' | 'success' = 'neutral'): UiResponse {
  return { showToast: { text: truncate(text, 1000), appearance } };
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

function targetField(targetId: string): FormField {
  return {
    type: 'string',
    name: 'targetId',
    label: 'Commento (ID)',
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

async function loadState(postId: string): Promise<SpotlightState> {
  try {
    const raw = await redis.get(stateKey(postId));
    if (!raw) return { entries: [] };
    const parsed = JSON.parse(raw) as SpotlightState;
    return {
      stickyCommentId: parsed.stickyCommentId,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return { entries: [] };
  }
}

async function saveState(postId: string, state: SpotlightState): Promise<void> {
  if (state.entries.length === 0 && !state.stickyCommentId) {
    await redis.del(stateKey(postId));
    return;
  }
  await redis.set(stateKey(postId), JSON.stringify(state));
}

async function setIndexes(postId: string, state: SpotlightState): Promise<void> {
  for (const entry of state.entries) {
    await redis.set(commentIndexKey(entry.commentId), postId);
  }
  if (state.stickyCommentId) {
    await redis.set(commentIndexKey(state.stickyCommentId), postId);
  }
}

async function clearIndexes(commentIds: readonly string[]): Promise<void> {
  for (const commentId of commentIds) {
    await redis.del(commentIndexKey(commentId)).catch(() => undefined);
  }
}

async function currentUsername(): Promise<string> {
  const user = await reddit.getCurrentUser().catch(() => undefined);
  return user?.username ?? '';
}

/**
 * Rinfresca le voci dai commenti reali: aggiorna testo/autore/link e
 * scarta commenti rimossi, spam o non più recuperabili.
 */
async function refreshEntries(state: SpotlightState): Promise<void> {
  const kept: SpotlightEntry[] = [];
  for (const entry of state.entries) {
    try {
      const comment = await reddit.getCommentById(entry.commentId as T1);
      if (comment.removed || comment.spam) continue;
      kept.push({
        ...entry,
        author: comment.authorName,
        body: comment.body.slice(0, 4000),
        permalink: redditPermalink(comment.permalink),
      });
    } catch {
      // Commento cancellato o non recuperabile: fuori dall'evidenza.
    }
  }
  state.entries = kept;
}

/**
 * Applica lo stato al post (solo live): crea/aggiorna lo sticky con tutti
 * i blocchi, oppure lo cancella se non resta nessun commento in evidenza.
 */
async function applyState(
  bot: BotSettings,
  postId: T3,
  state: SpotlightState
): Promise<void> {
  await refreshEntries(state);
  if (state.entries.length === 0) {
    if (state.stickyCommentId) {
      const stickyId = state.stickyCommentId;
      state.stickyCommentId = undefined;
      await clearIndexes([stickyId]);
      try {
        const sticky = await reddit.getCommentById(stickyId as T1);
        await sticky.delete();
      } catch {
        // Già cancellato o non recuperabile: niente da fare.
      }
    }
    await saveState(postId, state);
    return;
  }

  const text = buildSpotlightText({
    entries: state.entries,
    header: bot.spotlightHeader,
    footer: bot.spotlightFooter,
    subreddit: subredditName(),
    showAuthor: bot.spotlightShowAuthor,
  });

  let sticky: Awaited<ReturnType<typeof reddit.getCommentById>> | undefined;
  if (state.stickyCommentId) {
    try {
      sticky = await reddit.getCommentById(state.stickyCommentId as T1);
      if (sticky.removed || sticky.spam) sticky = undefined;
    } catch {
      sticky = undefined;
    }
  }
  if (sticky) {
    await sticky.edit({ text });
  } else {
    if (state.stickyCommentId) await clearIndexes([state.stickyCommentId]);
    sticky = await reddit.submitComment({ id: postId, text });
    state.stickyCommentId = sticky.id;
  }
  await sticky.distinguish(true);
  if (bot.spotlightLockSticky && !sticky.locked) await sticky.lock();
  if (!bot.spotlightLockSticky && sticky.locked) await sticky.unlock();
  await saveState(postId, state);
  await setIndexes(postId, state);
}

/* ------------------------------------------------------------------- menu */

export async function menuSpotlightAdd(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'spotlight') === 'off') return toast(OFF_TOAST);
  if (!request.targetId.startsWith('t1_')) {
    return toast('Si possono mettere in evidenza solo commenti.');
  }
  let comment: Awaited<ReturnType<typeof reddit.getCommentById>>;
  try {
    comment = await reddit.getCommentById(request.targetId as T1);
  } catch {
    return toast('Commento non recuperabile: nessuna azione.');
  }
  if (comment.removed || comment.spam) {
    return toast('Commento rimosso o spam: non può andare in evidenza.');
  }
  const state = await loadState(comment.postId);
  if (state.stickyCommentId === comment.id) {
    return toast('Questo è già il commento in evidenza del bot.');
  }
  if (state.entries.some((entry) => entry.commentId === comment.id)) {
    return toast('Commento già in evidenza in questo post.');
  }
  if (state.entries.length >= bot.spotlightMaxComments) {
    return toast(
      `Limite raggiunto: massimo ${bot.spotlightMaxComments} commenti in evidenza per post.`
    );
  }
  await saveFormState('spotlightAddForm', { targetId: request.targetId });
  return {
    showForm: {
      name: 'spotlightAddForm',
      form: {
        title: 'Metti in evidenza',
        description:
          `Il commento di u/${comment.authorName} verrà aggiunto ai ` +
          `commenti in evidenza del post (${state.entries.length} già presenti). ` +
          'Si possono aggiungere più commenti di più persone.',
        acceptLabel: 'Metti in evidenza',
        cancelLabel: 'Annulla',
        fields: [
          targetField(request.targetId),
          {
            type: 'paragraph',
            name: 'note',
            label: 'Nota dei moderatori (opzionale)',
            helpText: 'Mostrata sopra la citazione nel commento in evidenza.',
            required: false,
          },
          confirmField('voglio mettere in evidenza questo commento'),
        ],
      },
    },
  };
}

export async function menuSpotlightRemove(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'spotlight') === 'off') return toast(OFF_TOAST);
  if (!request.targetId.startsWith('t1_')) {
    return toast('Si possono togliere dall’evidenza solo commenti.');
  }
  const postId = await redis.get(commentIndexKey(request.targetId)).catch(() => null);
  if (!postId) return toast('Commento non in evidenza in questo post.');
  const state = await loadState(postId);
  const entry = state.entries.find((item) => item.commentId === request.targetId);
  if (!entry) return toast('Commento non in evidenza in questo post.');
  await saveFormState('spotlightRemoveForm', { targetId: request.targetId });
  return {
    showForm: {
      name: 'spotlightRemoveForm',
      form: {
        title: 'Rimuovi dall’evidenza',
        description:
          `Il commento di u/${entry.author} verrà tolto dai commenti in ` +
          'evidenza. Se era l’ultimo, il commento in evidenza del bot ' +
          'viene cancellato.',
        acceptLabel: 'Rimuovi dall’evidenza',
        cancelLabel: 'Annulla',
        fields: [
          targetField(request.targetId),
          confirmField('voglio togliere questo commento dall’evidenza'),
        ],
      },
    },
  };
}

/* ------------------------------------------------------------------- form */

export async function formSpotlightAdd(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('spotlightAddForm', valuesInput, [
    'targetId',
  ]);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'spotlight');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) {
    return toast('Conferma mancante: nessuna azione.');
  }
  const targetId = stringValue(values, 'targetId');
  if (!targetId.startsWith('t1_')) return toast('Commento mancante.');
  let comment: Awaited<ReturnType<typeof reddit.getCommentById>>;
  try {
    comment = await reddit.getCommentById(targetId as T1);
  } catch {
    return toast('Commento non recuperabile: nessuna azione.');
  }
  if (comment.removed || comment.spam) {
    return toast('Commento rimosso o spam: non può andare in evidenza.');
  }
  const postId = comment.postId;
  const state = await loadState(postId);
  if (state.stickyCommentId === comment.id) {
    return toast('Questo è già il commento in evidenza del bot.');
  }
  const note = stringValue(values, 'note');
  const result = addSpotlightEntry(
    state.entries,
    {
      commentId: comment.id,
      author: comment.authorName,
      body: comment.body.slice(0, 4000),
      permalink: redditPermalink(comment.permalink),
      ...(note ? { note } : {}),
      addedBy: await currentUsername(),
      addedAt: new Date().toISOString(),
    },
    bot.spotlightMaxComments
  );
  if (result.status === 'duplicate') {
    return toast('Commento già in evidenza in questo post.');
  }
  if (result.status === 'max') {
    return toast(
      `Limite raggiunto: massimo ${bot.spotlightMaxComments} commenti in evidenza per post.`
    );
  }
  const detail =
    `Aggiungerei il commento di u/${comment.authorName} (${comment.id}) ` +
    `ai commenti in evidenza di ${postId} (${result.entries.length} totali)`;
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'spotlight',
      action: 'spotlight-add',
      targetId: comment.id,
      detail,
    });
    return toast(`[Shadow] ${detail}`);
  }
  state.entries = result.entries;
  await applyState(bot, postId, state);
  return toast(
    `Commento in evidenza (${state.entries.length} in questo post).`,
    'success'
  );
}

export async function formSpotlightRemove(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('spotlightRemoveForm', valuesInput, [
    'targetId',
  ]);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'spotlight');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) {
    return toast('Conferma mancante: nessuna azione.');
  }
  const targetId = stringValue(values, 'targetId');
  if (!targetId.startsWith('t1_')) return toast('Commento mancante.');
  const postId = await redis.get(commentIndexKey(targetId)).catch(() => null);
  if (!postId) return toast('Commento non in evidenza in questo post.');
  const state = await loadState(postId);
  const result = removeSpotlightEntry(state.entries, targetId);
  if (!result.removed) return toast('Commento non in evidenza in questo post.');
  const detail =
    `Toglierei il commento ${targetId} dai commenti in evidenza di ` +
    `${postId} (${result.entries.length} restanti)`;
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'spotlight',
      action: 'spotlight-remove',
      targetId,
      detail,
    });
    return toast(`[Shadow] ${detail}`);
  }
  state.entries = result.entries;
  await clearIndexes([targetId]);
  await applyState(bot, postId as T3, state);
  return toast(
    state.entries.length === 0
      ? 'Commento tolto dall’evidenza: commento in evidenza cancellato.'
      : `Commento tolto dall’evidenza (${state.entries.length} restanti).`,
    'success'
  );
}

/* ------------------------------------------------------------------- sync */

/** Commento citato modificato: aggiorna il blocco nello sticky. */
export async function syncSpotlightCommentUpdate(
  bot: BotSettings,
  input: {
    commentId: string;
    postId?: string | undefined;
    author: string;
    body: string;
    permalink: string;
  }
): Promise<void> {
  const mode = moduleMode(bot, 'spotlight');
  if (mode === 'off') return;
  const postId =
    input.postId ??
    (await redis.get(commentIndexKey(input.commentId)).catch(() => null)) ??
    undefined;
  if (!postId) return;
  const state = await loadState(postId);
  const entry = state.entries.find((item) => item.commentId === input.commentId);
  if (!entry) return;
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'spotlight',
      action: 'spotlight-sync-update',
      targetId: input.commentId,
      detail: `Aggiornerei il blocco di u/${entry.author} nei commenti in evidenza di ${postId}`,
    });
    return;
  }
  entry.author = input.author || entry.author;
  entry.body = input.body.slice(0, 4000);
  entry.permalink = redditPermalink(input.permalink) || entry.permalink;
  await applyState(bot, postId as T3, state);
}

/**
 * Commento citato cancellato/rimosso/spam: toglie il blocco. Se è lo
 * sticky del bot a sparire, dimentica il suo id senza ricrearlo subito:
 * verrà ricreato alla prossima aggiunta/rimozione.
 */
export async function syncSpotlightCommentRemoved(
  bot: BotSettings,
  commentId: string,
  postIdHint?: string | undefined
): Promise<void> {
  const mode = moduleMode(bot, 'spotlight');
  if (mode === 'off') return;
  const postId =
    postIdHint ??
    (await redis.get(commentIndexKey(commentId)).catch(() => null)) ??
    undefined;
  if (!postId) return;
  const state = await loadState(postId);
  if (state.stickyCommentId === commentId) {
    if (mode === 'shadow') {
      await recordShadow(bot, {
        module: 'spotlight',
        action: 'spotlight-sticky-gone',
        targetId: commentId,
        detail: `Il commento in evidenza di ${postId} è sparito: dimenticherei il suo id`,
      });
      return;
    }
    state.stickyCommentId = undefined;
    await clearIndexes([commentId]);
    await saveState(postId, state);
    return;
  }
  const result = removeSpotlightEntry(state.entries, commentId);
  if (!result.removed) return;
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'spotlight',
      action: 'spotlight-sync-remove',
      targetId: commentId,
      detail:
        `Toglierei il commento ${commentId} dai commenti in evidenza di ` +
        `${postId} (${result.entries.length} restanti)`,
    });
    return;
  }
  state.entries = result.entries;
  await clearIndexes([commentId]);
  try {
    await applyState(bot, postId as T3, state);
  } catch (error) {
    await recordError('spotlight-sync-remove', error);
  }
}
