import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  context,
  createServer,
  getServerPort,
  runWithContext,
  type TaskRequest,
  type TaskResponse,
} from '@devvit/web/server';
import type {
  MenuItemRequest,
  OnAppInstallRequest,
  OnAppUpgradeRequest,
  TriggerRequest,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared';
import {
  formMop,
  formRapidPreferences,
  formRapidRemover,
  formRapidRemoverEdit,
  formVoice,
  menuHealth,
  menuMop,
  menuRapidPreferences,
  menuRapidRemover,
  menuShadowLog,
  menuVoice,
  runMopBatchJob,
} from './server/actions.js';
import {
  onAutomodFilterComment,
  onAutomodFilterPost,
  onCommentCreate,
  onCommentDelete,
  onCommentReport,
  onCommentUpdate,
  onModAction,
  onModMail,
  onPostCreate,
  onPostDelete,
  onPostReport,
  onPostUpdate,
  runMaintenance,
  runStickyArchiver,
} from './server/modules.js';
import {
  formDeleteBotContent,
  formEditTemplates,
  formModTeamPost,
  formSavedResponse,
  formSavedResponseEdit,
  menuDeleteBotContent,
  menuEditTemplates,
  menuModTeamPost,
  menuSavedResponseComment,
  menuSavedResponseMessage,
} from './server/savedResponse.js';
import { formPurge, menuPurge, runPurgeBatchJob } from './server/purge.js';
import {
  formSpotlightAdd,
  formSpotlightDeleteSticky,
  formSpotlightRemove,
  menuSpotlightAdd,
  menuSpotlightDeleteSticky,
  menuSpotlightRemove,
} from './server/spotlight.js';
import {
  loadSettings,
  recordError,
  recordHealth,
} from './server/state.js';

async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const body = Buffer.concat(chunks).toString('utf8');
  return (body ? JSON.parse(body) : {}) as T;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

type Respond = (status: number, body: unknown) => Promise<void>;

const TRIGGER_ROUTES: Record<string, string> = {
  '/internal/triggers/on-post-create': 'PostCreate',
  '/internal/triggers/on-post-update': 'PostUpdate',
  '/internal/triggers/on-post-delete': 'PostDelete',
  '/internal/triggers/on-post-report': 'PostReport',
  '/internal/triggers/on-comment-create': 'CommentCreate',
  '/internal/triggers/on-comment-update': 'CommentUpdate',
  '/internal/triggers/on-comment-delete': 'CommentDelete',
  '/internal/triggers/on-comment-report': 'CommentReport',
  '/internal/triggers/on-mod-action': 'ModAction',
  '/internal/triggers/on-mod-mail': 'ModMail',
  '/internal/triggers/on-automod-filter-post': 'AutomoderatorFilterPost',
  '/internal/triggers/on-automod-filter-comment': 'AutomoderatorFilterComment',
};

async function handleTrigger(pathname: string, event: TriggerRequest): Promise<void> {
  const bot = await loadSettings();
  await recordHealth({
    lastTrigger: TRIGGER_ROUTES[pathname] ?? pathname,
    lastTriggerAt: new Date().toISOString(),
  });
  switch (pathname) {
    case '/internal/triggers/on-post-create':
      if (event.type === 'PostCreate') await onPostCreate(bot, event);
      return;
    case '/internal/triggers/on-post-update':
      if (event.type === 'PostUpdate') await onPostUpdate(bot, event);
      return;
    case '/internal/triggers/on-post-delete':
      if (event.type === 'PostDelete') await onPostDelete(bot, event);
      return;
    case '/internal/triggers/on-post-report':
      if (event.type === 'PostReport') await onPostReport(bot, event);
      return;
    case '/internal/triggers/on-comment-create':
      if (event.type === 'CommentCreate') await onCommentCreate(bot, event);
      return;
    case '/internal/triggers/on-comment-update':
      if (event.type === 'CommentUpdate') await onCommentUpdate(bot, event);
      return;
    case '/internal/triggers/on-comment-delete':
      if (event.type === 'CommentDelete') await onCommentDelete(bot, event);
      return;
    case '/internal/triggers/on-comment-report':
      if (event.type === 'CommentReport') await onCommentReport(bot, event);
      return;
    case '/internal/triggers/on-mod-action':
      if (event.type === 'ModAction') await onModAction(bot, event);
      return;
    case '/internal/triggers/on-mod-mail':
      if (event.type === 'ModMail') await onModMail(bot, event);
      return;
    case '/internal/triggers/on-automod-filter-post':
      if (event.type === 'AutomoderatorFilterPost') {
        await onAutomodFilterPost(bot, event);
      }
      return;
    case '/internal/triggers/on-automod-filter-comment':
      if (event.type === 'AutomoderatorFilterComment') {
        await onAutomodFilterComment(bot, event);
      }
      return;
    default:
      return;
  }
}

const server = createServer(async (req, res) => {
  // Il contesto Devvit può perdersi durante la lettura del body (visto in
  // playtest con curvestatusbot): catturalo prima e ripristinalo.
  let requestContext: typeof context | undefined;
  try {
    requestContext = { ...context };
  } catch (error) {
    console.error('[botolabot] No Devvit context at request start', error);
  }
  const respond: Respond = async (status, body) => {
    if (requestContext) {
      await runWithContext(requestContext, async () => {
        sendJson(res, status, body);
      });
    } else {
      sendJson(res, status, body);
    }
  };
  const withContext = async (run: () => Promise<void>): Promise<void> => {
    if (requestContext) {
      await runWithContext(requestContext, run);
    } else {
      await run();
    }
  };

  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method !== 'POST') {
      await respond(405, { error: 'Method not allowed' });
      return;
    }
    const pathname = url.pathname;

    if (pathname === '/internal/triggers/on-app-install') {
      const input = await readJson<OnAppInstallRequest>(req);
      console.log(
        `[botolabot] Installato in r/${input.subreddit?.name ?? 'unknown'} — tutti i moduli OFF di default`
      );
      await respond(200, {} satisfies TriggerResponse);
      return;
    }
    if (pathname === '/internal/triggers/on-app-upgrade') {
      const input = await readJson<OnAppUpgradeRequest>(req);
      console.log(
        `[botolabot] Aggiornato in r/${input.subreddit?.name ?? 'unknown'}`
      );
      await respond(200, {} satisfies TriggerResponse);
      return;
    }

    if (pathname in TRIGGER_ROUTES) {
      const event = await readJson<TriggerRequest>(req);
      await withContext(async () => {
        try {
          await handleTrigger(pathname, event);
        } catch (error) {
          // Successo verso Devvit per evitare tempeste di retry: l'errore
          // resta in log e nell'health check.
          await recordError(`trigger:${pathname}`, error);
        }
      });
      await respond(200, {} satisfies TriggerResponse);
      return;
    }

    switch (pathname) {
      case '/internal/scheduler/sticky-archiver': {
        await readJson<TaskRequest>(req);
        await withContext(async () => {
          const bot = await loadSettings();
          await recordHealth({ lastSchedulerAt: new Date().toISOString() });
          await runStickyArchiver(bot).catch((error: unknown) =>
            recordError('sticky-archiver-scheduler', error)
          );
        });
        await respond(200, {} satisfies TaskResponse);
        return;
      }
      case '/internal/scheduler/maintenance': {
        await readJson<TaskRequest>(req);
        await withContext(async () => {
          const bot = await loadSettings();
          await runMaintenance(bot).catch((error: unknown) =>
            recordError('maintenance', error)
          );
        });
        await respond(200, {} satisfies TaskResponse);
        return;
      }
      case '/internal/scheduler/purge-batch': {
        const input = await readJson<TaskRequest<{ jobId?: string }>>(req);
        await withContext(async () => {
          const bot = await loadSettings();
          if (input.data?.jobId) {
            await runPurgeBatchJob(bot, input.data.jobId);
          }
        });
        await respond(200, {} satisfies TaskResponse);
        return;
      }
      case '/internal/scheduler/mop-batch': {
        const input = await readJson<TaskRequest<{ jobId?: string }>>(req);
        await withContext(async () => {
          const bot = await loadSettings();
          if (input.data?.jobId) {
            await runMopBatchJob(bot, input.data.jobId);
          }
        });
        await respond(200, {} satisfies TaskResponse);
        return;
      }
      case '/internal/menu/mop':
      case '/internal/menu/purge':
      case '/internal/menu/voice':
      case '/internal/menu/saved-response-comment':
      case '/internal/menu/saved-response-message':
      case '/internal/menu/mod-team-post':
      case '/internal/menu/edit-templates':
      case '/internal/menu/delete-bot-content':
      case '/internal/menu/rapid-remover':
      case '/internal/menu/rapid-remover-preferences':
      case '/internal/menu/spotlight-add':
      case '/internal/menu/spotlight-remove':
      case '/internal/menu/spotlight-delete-sticky':
      case '/internal/menu/health':
      case '/internal/menu/shadow-log': {
        const request = await readJson<MenuItemRequest>(req);
        await withContext(async () => {
          const bot = await loadSettings();
          let response: UiResponse;
          try {
            if (pathname === '/internal/menu/mop') response = await menuMop(bot, request);
            else if (pathname === '/internal/menu/purge') response = await menuPurge(bot, request);
            else if (pathname === '/internal/menu/voice') response = await menuVoice(bot, request);
            else if (pathname === '/internal/menu/saved-response-comment') {
              response = await menuSavedResponseComment(bot, request);
            } else if (pathname === '/internal/menu/saved-response-message') {
              response = await menuSavedResponseMessage(bot, request);
            } else if (pathname === '/internal/menu/mod-team-post') {
              response = await menuModTeamPost(bot);
            } else if (pathname === '/internal/menu/edit-templates') {
              response = await menuEditTemplates(bot);
            } else if (pathname === '/internal/menu/delete-bot-content') {
              response = await menuDeleteBotContent(bot, request);
            }
            else if (pathname === '/internal/menu/rapid-remover') {
              response = await menuRapidRemover(bot, request);
            } else if (pathname === '/internal/menu/rapid-remover-preferences') {
              response = await menuRapidPreferences(bot);
            } else if (pathname === '/internal/menu/spotlight-add') {
              response = await menuSpotlightAdd(bot, request);
            } else if (pathname === '/internal/menu/spotlight-remove') {
              response = await menuSpotlightRemove(bot, request);
            } else if (pathname === '/internal/menu/spotlight-delete-sticky') {
              response = await menuSpotlightDeleteSticky(bot, request);
            } else if (pathname === '/internal/menu/health') response = await menuHealth(bot);
            else response = await menuShadowLog(bot);
          } catch (error) {
            await recordError(`menu:${pathname}`, error);
            response = {
              showToast: { text: 'Errore del bot: vedi log/health check.', appearance: 'neutral' },
            };
          }
          await respond(200, response);
        });
        return;
      }
      case '/internal/forms/mop':
      case '/internal/forms/purge':
      case '/internal/forms/voice':
      case '/internal/forms/saved-response':
      case '/internal/forms/saved-response-edit':
      case '/internal/forms/mod-team-post':
      case '/internal/forms/edit-templates':
      case '/internal/forms/delete-bot-content':
      case '/internal/forms/rapid-remover':
      case '/internal/forms/rapid-remover-edit':
      case '/internal/forms/rapid-remover-preferences':
      case '/internal/forms/spotlight-add':
      case '/internal/forms/spotlight-remove':
      case '/internal/forms/spotlight-delete-sticky': {
        const values = await readJson<Record<string, unknown>>(req);
        await withContext(async () => {
          const bot = await loadSettings();
          let response: UiResponse;
          try {
            if (pathname === '/internal/forms/mop') response = await formMop(bot, values);
            else if (pathname === '/internal/forms/purge') response = await formPurge(bot, values);
            else if (pathname === '/internal/forms/voice') response = await formVoice(bot, values);
            else if (pathname === '/internal/forms/saved-response') {
              response = await formSavedResponse(bot, values);
            } else if (pathname === '/internal/forms/saved-response-edit') {
              response = await formSavedResponseEdit(bot, values);
            } else if (pathname === '/internal/forms/mod-team-post') {
              response = await formModTeamPost(bot, values);
            } else if (pathname === '/internal/forms/edit-templates') {
              response = await formEditTemplates(bot, values);
            } else if (pathname === '/internal/forms/delete-bot-content') {
              response = await formDeleteBotContent(bot, values);
            }
            else if (pathname === '/internal/forms/rapid-remover-edit') {
              response = await formRapidRemoverEdit(bot, values);
            } else if (pathname === '/internal/forms/rapid-remover-preferences') {
              response = await formRapidPreferences(bot, values);
            } else if (pathname === '/internal/forms/spotlight-add') {
              response = await formSpotlightAdd(bot, values);
            } else if (pathname === '/internal/forms/spotlight-remove') {
              response = await formSpotlightRemove(bot, values);
            } else if (pathname === '/internal/forms/spotlight-delete-sticky') {
              response = await formSpotlightDeleteSticky(bot, values);
            } else response = await formRapidRemover(bot, values);
          } catch (error) {
            await recordError(`form:${pathname}`, error);
            response = {
              showToast: { text: 'Errore del bot: vedi log/health check.', appearance: 'neutral' },
            };
          }
          await respond(200, response);
        });
        return;
      }
      default:
        await respond(404, { error: 'Not found' });
    }
  } catch (error) {
    console.error('[botolabot] Request failed', error);
    if (!res.headersSent) {
      await respond(500, { error: 'Internal server error' });
    } else {
      res.end();
    }
  }
});

server.listen(getServerPort());
