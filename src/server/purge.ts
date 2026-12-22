import { reddit, redis, scheduler } from '@devvit/web/server';
import type { MenuItemRequest, T1, T3, UiResponse } from '@devvit/web/shared';
import { truncate } from '../core/logic.js';
import type { BotSettings } from '../core/settings.js';
import { saveFormState, withFormStateFallback } from './formState.js';
import { notifyModmail } from './notify.js';
import {
  hasModeratorPermission,
  moderatorNames,
  moduleMode,
  recordError,
  recordShadow,
  subredditName,
} from './state.js';

type FormValues = Record<string, unknown>;

const OFF_TOAST =
  'Modulo azioni manuali disattivato (mode OFF nelle settings del bot). Nessuna azione eseguita.';

function toast(text: string, appearance: 'neutral' | 'success' = 'neutral'): UiResponse {
  return { showToast: { text: truncate(text, 1000), appearance } };
}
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
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

async function targetAuthor(targetId: string): Promise<string> {
  if (targetId.startsWith('t3_')) {
    return (await reddit.getPostById(targetId as T3)).authorName;
  }
  return (await reddit.getCommentById(targetId as T1)).authorName;
}

export async function menuPurge(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  let author: string;
  try {
    author = await targetAuthor(request.targetId);
  } catch (error) {
    await recordError('purge-menu', error);
    return toast('Impossibile leggere il contenuto: vedi log/health check.');
  }
  await saveFormState('purgeForm', { targetId: request.targetId, author });
  return {
    showForm: {
      name: 'purgeForm',
      form: {
        title: `Purge utente u/${author}`,
        description:
          `Rimuove post e/o commenti di u/${author} in r/${subredditName()}, a lotti. ` +
          'Non tocca contenuti in altre community. Azione distruttiva: conferma scrivendo il nome utente.',
        acceptLabel: 'Esegui purge',
        cancelLabel: 'Annulla',
        fields: [
          { type: 'boolean', name: 'includePosts', label: 'Rimuovi post', defaultValue: true },
          { type: 'boolean', name: 'includeComments', label: 'Rimuovi commenti', defaultValue: true },
          { type: 'boolean', name: 'asSpam', label: 'Rimuovi come spam', defaultValue: false },
          { type: 'boolean', name: 'ban', label: 'Banna utente', helpText: '(in arrivo)', defaultValue: false, disabled: true },
          {
            type: 'number',
            name: 'banDays',
            label: 'Durata ban (giorni, 0 = permanente)',
            helpText: '(in arrivo)',
            defaultValue: 0,
            disabled: true,
          },
          {
            type: 'string',
            name: 'banReason',
            label: 'Motivo ban (nota mod)',
            helpText: '(in arrivo)',
            defaultValue: 'Purge contenuti',
            disabled: true,
          },
          {
            type: 'number',
            name: 'maxItems',
            label: 'Limite contenuti per lotto',
            helpText: 'Oltre il limite continua a lotti via scheduler, con report finale in modmail.',
            defaultValue: bot.purgeMaxItems,
          },
          {
            type: 'string',
            name: 'confirmUsername',
            label: `Conferma: scrivi ${author}`,
            required: true,
          },
          {
            type: 'group',
            label: 'Dettagli',
            fields: [
              { type: 'string', name: 'targetId', label: 'Contenuto (ID)', defaultValue: request.targetId, disabled: true },
              { type: 'string', name: 'author', label: 'Autore', defaultValue: author, disabled: true },
            ],
          },
        ],
      },
    },
  };
}

interface PurgeJobState {
  username: string;
  includePosts: boolean;
  includeComments: boolean;
  asSpam: boolean;
  maxItems: number;
  iteration: number;
  totals: { posts: number; comments: number; errors: number };
  requestedBy: string;
}

const PURGE_JOB_KEY = (jobId: string): string => `manualActions:purgeJob:${jobId}`;

async function runPurgeBatchOnce(
  state: PurgeJobState
): Promise<{ done: boolean; summary: string }> {
  const sub = subredditName().toLocaleLowerCase('en-US');
  const jobs: (() => Promise<void>)[] = [];
  let found = 0;
  if (state.includePosts) {
    const posts = await reddit
      .getPostsByUser({ username: state.username, sort: 'new', limit: 1000, pageSize: 100 })
      .all()
      .catch(() => []);
    for (const post of posts) {
      if (post.subredditName.toLocaleLowerCase('en-US') !== sub || post.removed) continue;
      found++;
      if (jobs.length < state.maxItems) {
        jobs.push(async () => { await post.remove(state.asSpam); state.totals.posts++; });
      }
    }
  }
  if (state.includeComments) {
    const comments = await reddit
      .getCommentsByUser({ username: state.username, sort: 'new', limit: 1000, pageSize: 100 })
      .all()
      .catch(() => []);
    for (const comment of comments) {
      if (comment.subredditName.toLocaleLowerCase('en-US') !== sub || comment.removed) continue;
      found++;
      if (jobs.length < state.maxItems) {
        jobs.push(async () => { await comment.remove(state.asSpam); state.totals.comments++; });
      }
    }
  }
  for (let i = 0; i < jobs.length; i += 5) {
    const results = await Promise.allSettled(jobs.slice(i, i + 5).map((job) => job()));
    state.totals.errors += results.filter((r) => r.status === 'rejected').length;
  }
  const done = found <= jobs.length;
  const summary =
    `Purge u/${state.username}: rimossi ${state.totals.posts} post e ` +
    `${state.totals.comments} commenti, errori ${state.totals.errors}` +
    (done ? '.' : ' — continua a lotti via scheduler.');
  return { done, summary };
}

async function schedulePurgeContinuation(state: PurgeJobState): Promise<void> {
  state.iteration++;
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await redis.set(PURGE_JOB_KEY(jobId), JSON.stringify(state), {
    expiration: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  await scheduler.runJob({
    name: 'purgeBatch',
    data: { jobId },
    runAt: new Date(Date.now() + 60 * 1000),
  });
}

export async function runPurgeBatchJob(bot: BotSettings, jobId: string): Promise<void> {
  const raw = await redis.get(PURGE_JOB_KEY(jobId));
  if (!raw) return;
  await redis.del(PURGE_JOB_KEY(jobId));
  if (moduleMode(bot, 'manualActions') !== 'live') {
    await recordShadow(bot, {
      module: 'manualActions',
      action: 'purge-batch-cancelled',
      detail: 'Continuazione purge annullata: modulo non più live.',
    });
    return;
  }
  const state = JSON.parse(raw) as PurgeJobState;
  try {
    const { done, summary } = await runPurgeBatchOnce(state);
    if (!done) await schedulePurgeContinuation(state);
    else {
      await notifyModmail('Purge utente completato', summary).catch((error: unknown) =>
        recordError('purge-report', error)
      );
    }
  } catch (error) {
    await recordError('purge-batch', error);
  }
}

export async function formPurge(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('purgeForm', valuesInput, ['targetId', 'author']);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  const author = stringValue(values, 'author');
  const targetId = stringValue(values, 'targetId');
  if (!author || author === '[deleted]') return toast('Autore non valido.');
  if (stringValue(values, 'confirmUsername') !== author) {
    return toast('Conferma nome utente non corrispondente: nessuna azione.');
  }
  const mods = await moderatorNames().catch(() => new Set<string>());
  if (mods.has(author.toLocaleLowerCase('en-US'))) {
    return toast('Utente moderatore: purge non eseguito.');
  }
  const includePosts = boolValue(values, 'includePosts', true);
  const includeComments = boolValue(values, 'includeComments', true);
  if (!includePosts && !includeComments) return toast('Seleziona post e/o commenti.');
  const asSpam = boolValue(values, 'asSpam', false);
  const ban = false; // Ban in arrivo: visibile nel form ma disattivato, mai eseguito.
  const banDays = Math.floor(numberValue(values, 'banDays', 0));
  const banReason = stringValue(values, 'banReason') || 'Purge contenuti';
  const maxItems = Math.min(1000, Math.max(1, Math.floor(numberValue(values, 'maxItems', bot.purgeMaxItems))));

  if (mode === 'shadow') {
    const detail =
      `Avrei fatto purge di u/${author} (post=${includePosts}, commenti=${includeComments}, ` +
      `spam=${asSpam}, ban=${ban}${ban ? ` ${banDays === 0 ? 'permanente' : `${banDays} giorni`}` : ''}) su ${targetId}.`;
    await recordShadow(bot, { module: 'manualActions', action: 'purge-user', targetId, detail });
    return toast(`[Shadow] ${detail}`);
  }

  const user = await reddit.getCurrentUser().catch(() => undefined);
  const state: PurgeJobState = {
    username: author,
    includePosts,
    includeComments,
    asSpam,
    maxItems,
    iteration: 0,
    totals: { posts: 0, comments: 0, errors: 0 },
    requestedBy: user?.username ?? 'moderatore',
  };
  try {
    if (ban) {
      await reddit.banUser({
        username: author,
        subredditName: subredditName(),
        ...(banDays > 0 ? { duration: banDays } : {}),
        reason: truncate(banReason, 100),
        note: truncate(banReason, 300),
        context: targetId,
      });
    }
    const { done, summary } = await runPurgeBatchOnce(state);
    if (!done) await schedulePurgeContinuation(state);
    return toast(
      `${summary}${ban ? ` Utente bannato${banDays > 0 ? ` per ${banDays} giorni` : ' permanentemente'}.` : ''}`,
      state.totals.errors === 0 ? 'success' : 'neutral'
    );
  } catch (error) {
    await recordError('purge-user', error);
    return toast('Purge fallito: vedi log del bot / health check.');
  }
}
