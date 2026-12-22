import { reddit, redis } from '@devvit/web/server';
import type { FormField, MenuItemRequest, T1, T3, UiResponse } from '@devvit/web/shared';
import {
  addSpotlightEntry,
  buildSpotlightText,
  containsBlockedDomain,
  isCommentGone,
  redditPermalink,
  removeSpotlightEntry,
  spotlightRemovalKind,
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

interface BlockedEntry {
  commentId: string;
  author: string;
}

/**
 * Rinfresca le voci dai commenti reali: aggiorna testo/autore/link e
 * scarta commenti rimossi, spam o non più recuperabili. Le voci il cui
 * testo attuale contiene un dominio bloccato vengono scartate e
 * restituite: il chiamante rimuove anche il commento originale, dopo
 * aver aggiornato/salvato lo sticky e tolto gli indici (così il trigger
 * di rimozione che ne deriva trova la voce già sparita e non fa loop).
 */
async function refreshEntries(
  bot: BotSettings,
  state: SpotlightState
): Promise<BlockedEntry[]> {
  const kept: SpotlightEntry[] = [];
  const blocked: BlockedEntry[] = [];
  for (const entry of state.entries) {
    try {
      const comment = await reddit.getCommentById(entry.commentId as T1);
      if (comment.removed || comment.spam) continue;
      if (containsBlockedDomain(comment.body, bot.spotlightBlockedDomains)) {
        blocked.push({ commentId: entry.commentId, author: comment.authorName });
        continue;
      }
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
  return blocked;
}

/**
 * Rimuove il commento originale (rimozione normale, non spam) perché
 * contiene un dominio bloccato. Da chiamare solo dopo che blocco e
 * indici sono già stati tolti: il trigger removecomment risultante
 * non trova più la voce e resta un no-op.
 */
async function removeBlockedOriginal(blocked: BlockedEntry): Promise<void> {
  try {
    const comment = await reddit.getCommentById(blocked.commentId as T1);
    if (comment.removed || comment.spam) return;
    await comment.remove(false);
    console.log(
      `[botolabot][live][spotlight] spotlight-blocked-domain-remove ` +
        `${blocked.commentId} — rimosso commento di u/${blocked.author} ` +
        `con dominio bloccato dai commenti in evidenza`
    );
  } catch (error) {
    await recordError('spotlight-blocked-domain-remove', error);
  }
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
  const blocked = await refreshEntries(bot, state);
  if (blocked.length > 0) {
    await clearIndexes(blocked.map((entry) => entry.commentId));
  }
  if (state.entries.length === 0) {
    if (state.stickyCommentId) {
      const stickyId = state.stickyCommentId;
      // Cancella lo sticky PRIMA di azzerare stato/indici e verifica
      // che sia sparito: se la cancellazione fallisce o lo sticky è
      // ancora presente, conserva uno stato di ripulitura
      // ({stickyCommentId, entries: []}) così la prossima operazione
      // (menu rimozione, sync) riprova invece di lasciare un orfano.
      let gone = false;
      try {
        const sticky = await reddit.getCommentById(stickyId as T1);
        if (isCommentGone(sticky)) {
          gone = true;
        } else {
          await sticky.delete();
          try {
            const after = await reddit.getCommentById(stickyId as T1);
            gone = isCommentGone(after);
          } catch {
            gone = true; // Non più recuperabile dopo il delete: sparito.
          }
        }
      } catch (error) {
        await recordError('spotlight-sticky-delete', error);
      }
      if (gone) {
        state.stickyCommentId = undefined;
        await clearIndexes([stickyId]);
      } else {
        await recordError(
          'spotlight-sticky-delete',
          new Error(
            `Sticky ${stickyId} ancora presente dopo la cancellazione: ` +
              'stato di ripulitura conservato per riprovare'
          )
        );
        await saveState(postId, state);
        await setIndexes(postId, state);
        for (const entry of blocked) await removeBlockedOriginal(entry);
        return;
      }
    }
    await saveState(postId, state);
    for (const entry of blocked) await removeBlockedOriginal(entry);
    return;
  }

  const text = buildSpotlightText({
    entries: state.entries,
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
  for (const entry of blocked) await removeBlockedOriginal(entry);
}

/**
 * Post di un commento: prima indice Redis, altrimenti fetch del
 * commento. Serve quando l'indice è già stato tolto ma lo stato (o uno
 * sticky orfano da ripulire) esiste ancora.
 */
async function resolvePostId(commentId: string): Promise<string | undefined> {
  const indexed = await redis
    .get(commentIndexKey(commentId))
    .catch(() => null);
  if (indexed) return indexed;
  try {
    const comment = await reddit.getCommentById(commentId as T1);
    return comment.postId;
  } catch {
    return undefined;
  }
}

const BLOCKED_TOAST =
  'Commento non messo in evidenza: contiene un dominio bloccato ' +
  '(impostazione "Commenti in evidenza · domini bloccati"). ' +
  'Il commento originale non è stato toccato.';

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
  if (containsBlockedDomain(comment.body, bot.spotlightBlockedDomains)) {
    if (moduleMode(bot, 'spotlight') === 'shadow') {
      await recordShadow(bot, {
        module: 'spotlight',
        action: 'spotlight-add-blocked',
        targetId: comment.id,
        detail:
          `Rifiuterei l'aggiunta in evidenza del commento di ` +
          `u/${comment.authorName} (${comment.id}): contiene un dominio bloccato`,
      });
      return toast(`[Shadow] ${BLOCKED_TOAST}`);
    }
    return toast(BLOCKED_TOAST);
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
  const postId = await resolvePostId(request.targetId);
  if (!postId) return toast('Commento non in evidenza in questo post.');
  const state = await loadState(postId);
  const entry = state.entries.find((item) => item.commentId === request.targetId);
  const kind = spotlightRemovalKind(
    state.entries,
    state.stickyCommentId,
    request.targetId
  );
  if (kind === 'none') return toast('Commento non in evidenza in questo post.');
  await saveFormState('spotlightRemoveForm', { targetId: request.targetId });
  return {
    showForm: {
      name: 'spotlightRemoveForm',
      form: {
        title: 'Rimuovi dall’evidenza',
        description:
          kind === 'orphan-sticky'
            ? 'Nessun commento è più in evidenza in questo post, ma il ' +
              'commento in evidenza del bot è ancora presente: verrà ' +
              'cancellato per ripulire.'
            : `Il commento di u/${entry?.author} verrà tolto dai commenti in ` +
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
  if (containsBlockedDomain(comment.body, bot.spotlightBlockedDomains)) {
    if (mode === 'shadow') {
      await recordShadow(bot, {
        module: 'spotlight',
        action: 'spotlight-add-blocked',
        targetId: comment.id,
        detail:
          `Rifiuterei l'aggiunta in evidenza del commento di ` +
          `u/${comment.authorName} (${comment.id}): contiene un dominio bloccato`,
      });
      return toast(`[Shadow] ${BLOCKED_TOAST}`);
    }
    return toast(BLOCKED_TOAST);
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
  const postId = await resolvePostId(targetId);
  if (!postId) return toast('Commento non in evidenza in questo post.');
  const state = await loadState(postId);
  const kind = spotlightRemovalKind(state.entries, state.stickyCommentId, targetId);
  if (kind === 'none') return toast('Commento non in evidenza in questo post.');
  const result = removeSpotlightEntry(state.entries, targetId);
  const detail =
    kind === 'orphan-sticky'
      ? `Ripulirei il commento in evidenza orfano di ${postId} ` +
        `(nessun blocco rimasto, sticky ${state.stickyCommentId})`
      : `Toglierei il commento ${targetId} dai commenti in evidenza di ` +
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
  // Prima applica (edit/delete sticky + salvataggio stato), poi togli
  // l'indice del commento rimosso: se l'applicazione fallisce, indice
  // e stato restano coerenti e si può riprovare.
  await applyState(bot, postId as T3, state);
  if (targetId !== state.stickyCommentId) await clearIndexes([targetId]);
  if (state.entries.length === 0 && state.stickyCommentId) {
    return toast(
      'Blocco tolto, ma il commento in evidenza del bot non è stato ' +
        'cancellato: riprova "Rimuovi dall’evidenza" per ripulirlo.'
    );
  }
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
  if (!entry) {
    // Sticky orfano da una cancellazione fallita: ripulisci ora.
    if (state.entries.length === 0 && state.stickyCommentId) {
      if (mode === 'shadow') {
        await recordShadow(bot, {
          module: 'spotlight',
          action: 'spotlight-orphan-cleanup',
          targetId: state.stickyCommentId,
          detail: `Ripulirei il commento in evidenza orfano di ${postId}`,
        });
        return;
      }
      await applyState(bot, postId as T3, state);
    }
    return;
  }
  const blocked = containsBlockedDomain(
    input.body,
    bot.spotlightBlockedDomains
  );
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'spotlight',
      action: blocked ? 'spotlight-blocked-domain-remove' : 'spotlight-sync-update',
      targetId: input.commentId,
      detail: blocked
        ? `Il commento in evidenza di u/${entry.author} (${input.commentId}) ` +
          `è stato modificato e contiene un dominio bloccato: toglierei il ` +
          `blocco dai commenti in evidenza di ${postId} e rimuoverei il ` +
          `commento originale`
        : `Aggiornerei il blocco di u/${entry.author} nei commenti in evidenza di ${postId}`,
    });
    return;
  }
  if (blocked) {
    // Togli blocco e indice prima di rimuovere l'originale: il trigger
    // removecomment risultante non trova più la voce (niente loop).
    const result = removeSpotlightEntry(state.entries, input.commentId);
    state.entries = result.entries;
    await clearIndexes([input.commentId]);
    await applyState(bot, postId as T3, state);
    await removeBlockedOriginal({
      commentId: input.commentId,
      author: input.author || entry.author,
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
  if (!result.removed) {
    // Sticky orfano da una cancellazione fallita: ripulisci ora.
    if (state.entries.length === 0 && state.stickyCommentId) {
      if (mode === 'shadow') {
        await recordShadow(bot, {
          module: 'spotlight',
          action: 'spotlight-orphan-cleanup',
          targetId: state.stickyCommentId,
          detail: `Ripulirei il commento in evidenza orfano di ${postId}`,
        });
        return;
      }
      try {
        await applyState(bot, postId as T3, state);
      } catch (error) {
        await recordError('spotlight-orphan-cleanup', error);
      }
    }
    return;
  }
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

/* ------------------------------------------- Cancella commento in evidenza */

export async function menuSpotlightDeleteSticky(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'spotlight') === 'off') return toast(OFF_TOAST);
  if (!request.targetId.startsWith('t1_')) {
    return toast('Il commento in evidenza è un commento.');
  }
  const postId = await resolvePostId(request.targetId);
  if (!postId) return toast('Questo non è il commento in evidenza del bot.');
  const state = await loadState(postId);
  if (state.stickyCommentId !== request.targetId) {
    return toast('Questo non è il commento in evidenza del bot.');
  }
  await saveFormState('spotlightDeleteStickyForm', { targetId: request.targetId });
  return {
    showForm: {
      name: 'spotlightDeleteStickyForm',
      form: {
        title: 'Cancella commento in evidenza',
        description:
          `Cancella davvero il commento in evidenza del bot e svuota ` +
          `l'evidenza di questo post (${state.entries.length} commenti citati). ` +
          'I commenti originali non vengono toccati.',
        acceptLabel: 'Cancella commento in evidenza',
        cancelLabel: 'Annulla',
        fields: [
          targetField(request.targetId),
          confirmField('voglio cancellare il commento in evidenza del bot'),
        ],
      },
    },
  };
}

export async function formSpotlightDeleteSticky(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('spotlightDeleteStickyForm', valuesInput, [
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
  const postId = await resolvePostId(targetId);
  if (!postId) return toast('Questo non è il commento in evidenza del bot.');
  const state = await loadState(postId);
  if (state.stickyCommentId !== targetId) {
    return toast('Questo non è il commento in evidenza del bot.');
  }
  const detail =
    `Cancellerei il commento in evidenza ${targetId} di ${postId} ` +
    `e svuoterei l'evidenza (${state.entries.length} commenti citati)`;
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'spotlight',
      action: 'spotlight-delete-sticky',
      targetId,
      detail,
    });
    return toast(`[Shadow] ${detail}`);
  }
  try {
    const sticky = await reddit.getCommentById(targetId as T1);
    await sticky.delete();
  } catch (error) {
    await recordError('spotlight-delete-sticky', error);
    return toast('Cancellazione fallita: vedi log/health check. Stato conservato, puoi riprovare.');
  }
  await clearIndexes([targetId, ...state.entries.map((entry) => entry.commentId)]);
  await redis.del(stateKey(postId)).catch(() => undefined);
  return toast('Commento in evidenza cancellato ed evidenza svuotata.', 'success');
}
