import { reddit } from '@devvit/web/server';
import type { FormField, MenuItemRequest, T1, T3, UiResponse } from '@devvit/web/shared';
import {
  expandRemovalTemplate,
  filterSavedResponses,
  parseSavedResponseTemplates,
  redditPermalink,
  truncate,
  type RemovalReasonOption,
} from '../core/logic.js';
import type { BotSettings } from '../core/settings.js';
import { saveFormState, withFormStateFallback } from './formState.js';
import {
  appSlug,
  hasModeratorPermission,
  moduleMode,
  recordError,
  recordShadow,
  subredditName,
} from './state.js';

type FormValues = Record<string, unknown>;
type Delivery = 'comment' | 'message';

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
function disabledField(name: string, label: string, value: string): FormField {
  return { type: 'string', name, label, defaultValue: value, disabled: true };
}
function confirmField(label: string): FormField {
  return {
    type: 'boolean',
    name: 'confirm',
    label: `Confermo: ${label}`,
    helpText: 'Senza conferma non viene eseguita nessuna azione.',
    defaultValue: false,
  };
}

interface TargetInfo {
  targetId: string;
  isPost: boolean;
  author: string;
  permalink: string;
  preview: string;
}

async function fetchTarget(targetId: string): Promise<TargetInfo> {
  if (targetId.startsWith('t3_')) {
    const post = await reddit.getPostById(targetId as T3);
    return {
      targetId,
      isPost: true,
      author: post.authorName,
      permalink: redditPermalink(post.permalink),
      preview: post.title,
    };
  }
  const comment = await reddit.getCommentById(targetId as T1);
  return {
    targetId,
    isPost: false,
    author: comment.authorName,
    permalink: redditPermalink(comment.permalink),
    preview: comment.body,
  };
}

const TEMPLATES_WIKI_PAGE = 'botola/risposte-salvate';

const TEMPLATES_WIKI_HEADER = [
  '^Template risposte salvate di BoToLa: blocchi separati da una riga ---, prima riga titolo, resto testo. Le righe che iniziano con ^ sono istruzioni e vengono ignorate.',
  '^{author} = nome utente autore del contenuto',
  '^{subreddit} = nome della community',
  '^{kind} = post oppure commento, in base a dove usi il template',
  '^{link} = link al contenuto, meglio usarlo così: [apri]({link})',
  '^{wiki:dac7} = link cliccabile alla pagina wiki dac7, verificata dal bot',
  '^{wiki-links:dac7} = elenco dei link contenuti nella pagina wiki dac7',
  '^Modifica questa pagina e i template si aggiornano da soli.',
  '',
  '---',
  '',
].join('\n');

async function readTemplatesWiki(): Promise<string | undefined> {
  const page = await reddit
    .getWikiPage(subredditName(), TEMPLATES_WIKI_PAGE, { wikiVersion: 'v2' })
    .catch(() => reddit.getWikiPage(subredditName(), TEMPLATES_WIKI_PAGE))
    .catch(() => undefined);
  const content = page?.content?.trim();
  return content ? content : undefined;
}

async function currentTemplatesText(bot: BotSettings): Promise<string> {
  // La wiki è la fonte: se modifichi la pagina, i template si aggiornano.
  return (await readTemplatesWiki()) ?? bot.savedResponseTemplates;
}

async function writeTemplatesWiki(rawContent: string): Promise<void> {
  const body = rawContent
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('^'))
    .join('\n')
    .replace(/^\s*---\s*\n/, '')
    .trim();
  const content = TEMPLATES_WIKI_HEADER + body;
  const existing = await readTemplatesWiki();
  if (existing === undefined) {
    await reddit
      .createWikiPage({
        subredditName: subredditName(),
        page: TEMPLATES_WIKI_PAGE,
        content,
        reason: 'Template risposte salvate BoToLa',
        wikiVersion: 'v2',
      })
      .catch(() =>
        reddit.createWikiPage({
          subredditName: subredditName(),
          page: TEMPLATES_WIKI_PAGE,
          content,
          reason: 'Template risposte salvate BoToLa',
        })
      );
  } else {
    await reddit
      .updateWikiPage({
        subredditName: subredditName(),
        page: TEMPLATES_WIKI_PAGE,
        content,
        reason: 'Aggiornamento template risposte salvate BoToLa',
        wikiVersion: 'v2',
      })
      .catch(() =>
        reddit.updateWikiPage({
          subredditName: subredditName(),
          page: TEMPLATES_WIKI_PAGE,
          content,
          reason: 'Aggiornamento template risposte salvate BoToLa',
        })
      );
  }
}

async function fetchSavedResponses(bot: BotSettings): Promise<RemovalReasonOption[]> {
  // Solo template BoToLa: i motivi di rimozione nativi sono esclusi
  // da questa funzione per scelta dei moderatori.
  return filterSavedResponses(
    parseSavedResponseTemplates(await currentTemplatesText(bot)),
    bot.savedResponseTitleKeywords
  );
}

export async function menuEditTemplates(
  bot: BotSettings
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  const current = await currentTemplatesText(bot);
  return {
    showForm: {
      name: 'editTemplatesForm',
      form: {
        title: 'Modifica template risposte salvate',
        description:
          'Blocchi separati da una riga ---, prima riga titolo, resto testo. ' +
          'Segnaposto: {author}, {subreddit}, {kind}, {link}, {wiki:pagina}, {wiki-links:pagina}. ' +
          'Salvati nella pagina wiki botola/risposte-salvate: se modifichi la wiki, i template si aggiornano da soli.',
        acceptLabel: 'Salva template',
        cancelLabel: 'Annulla',
        fields: [
          {
            type: 'paragraph',
            name: 'templates',
            label: 'Template',
            defaultValue: current,
          },
          {
            type: 'boolean',
            name: 'resetToSettings',
            label: 'Ripristina template dalle impostazioni Devvit',
            helpText: 'Ignora il testo sopra e torna al campo impostazioni.',
            defaultValue: false,
          },
          confirmField('voglio salvare i template risposte salvate'),
        ],
      },
    },
  };
}

export async function formEditTemplates(
  bot: BotSettings,
  values: FormValues
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) {
    return toast('Conferma mancante: nessuna azione.');
  }
  const reset = boolValue(values, 'resetToSettings', false);
  const text = typeof values.templates === 'string' ? values.templates : '';
  const parsed = parseSavedResponseTemplates(reset ? bot.savedResponseTemplates : text);
  if (mode === 'shadow') {
    const detail = reset
      ? 'Avrei ripristinato i template dalle impostazioni Devvit.'
      : `Avrei salvato ${parsed.length} template risposte salvate.`;
    await recordShadow(bot, { module: 'manualActions', action: 'edit-templates', detail });
    return toast(`[Shadow] ${detail}`);
  }
  try {
    await writeTemplatesWiki(reset ? bot.savedResponseTemplates : text);
  } catch (error) {
    await recordError('edit-templates', error);
    return toast('Salvataggio template fallito: vedi log/health check.');
  }
  return toast(
    reset
      ? 'Template ripristinati dalle impostazioni Devvit.'
      : `Template salvati (${parsed.length}).`,
    'success'
  );
}

const WIKI_PLACEHOLDER = /\{wiki(-links)?:([a-zA-Z0-9_/-]+)\}/g;

function wikiUrl(page: string): string {
  return `https://www.reddit.com/r/${subredditName()}/wiki/${page}/`;
}

function extractMarkdownLinks(content: string): string[] {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const match of content.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const url = match[2] ?? '';
    if (!url || seen.has(url)) continue;
    seen.add(url);
    links.push(`- [${(match[1] ?? url).trim()}](${url})`);
    if (links.length >= 20) break;
  }
  return links;
}

/**
 * Segnaposto wiki nei template:
 * {wiki:dac7} -> link markdown alla pagina (verificata via API),
 * {wiki-links:dac7} -> elenco puntato dei link contenuti nella pagina.
 * Pagina inesistente o errore API: resta il segnaposto scritto.
 */
async function expandWikiPlaceholders(text: string): Promise<string> {
  const matches = [...text.matchAll(WIKI_PLACEHOLDER)];
  if (matches.length === 0) return text;
  let result = text;
  for (const match of matches) {
    const page = (match[2] ?? '').replace(/^\/+|\/+$/g, '');
    if (!page) continue;
    try {
      const pages = await reddit
        .getWikiPages(subredditName(), { wikiVersion: 'v2' })
        .catch(() => reddit.getWikiPages(subredditName()));
      const found = pages.find(
        (name) => name.toLocaleLowerCase('en-US') === page.toLocaleLowerCase('en-US')
      );
      if (!found) continue;
      if (match[1]) {
        const wikiPage = await reddit
          .getWikiPage(subredditName(), found, { wikiVersion: 'v2' })
          .catch(() => reddit.getWikiPage(subredditName(), found));
        const links = extractMarkdownLinks(wikiPage.content);
        result = result.replace(
          match[0],
          links.length > 0 ? links.join('\n') : `[pagina wiki ${found}](${wikiUrl(found)})`
        );
      } else {
        result = result.replace(match[0], `[pagina wiki ${found}](${wikiUrl(found)})`);
      }
    } catch (error) {
      await recordError('saved-response-wiki', error);
    }
  }
  return result;
}

function expandText(
  text: string,
  target: TargetInfo,
  count = 1
): string {
  return expandRemovalTemplate(
    text,
    {
      subreddit: subredditName(),
      username: target.author,
      permalink: target.permalink,
      kind: target.isPost ? 'post' : 'commento',
    },
    { count: String(count) }
  );
}

async function menuSavedResponse(
  bot: BotSettings,
  request: MenuItemRequest,
  delivery: Delivery
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  let reasons: RemovalReasonOption[];
  let target: TargetInfo;
  try {
    [reasons, target] = await Promise.all([
      fetchSavedResponses(bot),
      fetchTarget(request.targetId),
    ]);
  } catch (error) {
    await recordError('saved-response-menu', error);
    return toast('Impossibile leggere risposte salvate o contenuto: vedi log/health check.');
  }
  reasons = await Promise.all(
    reasons.map(async (r) => ({ ...r, message: await expandWikiPlaceholders(r.message) }))
  );
  if (reasons.length === 0) {
    return toast('Nessun template salvato: aggiungine nelle impostazioni BoToLa (Risposta salvata · template extra).');
  }
  await saveFormState('savedResponseForm', {
    targetId: target.targetId,
    delivery,
    author: target.author,
    permalink: target.permalink,
  });
  const isComment = delivery === 'comment';
  return {
    showForm: {
      name: 'savedResponseForm',
      form: {
        title: isComment ? 'Commenta risposta salvata' : 'Messaggia risposta salvata',
        description:
          `${target.isPost ? 'Post' : 'Commento'} di u/${target.author}: ${truncate(target.preview, 300)}\n\n` +
          (isComment
            ? 'La risposta viene pubblicata come commento ufficiale, senza rimuovere il contenuto.'
            : 'La risposta viene inviata all’autore, senza rimuovere il contenuto.') +
          '\n\nAnteprima template:\n' +
          reasons
            .map((r) => `• ${r.title}: ${truncate(expandText(r.message, target), 160)}`)
            .join('\n'),
        acceptLabel: isComment ? 'Commenta' : 'Invia messaggio',
        cancelLabel: 'Annulla',
        fields: [
          {
            type: 'group',
            label: 'Template',
            fields: reasons.map((r) => ({
              type: 'boolean' as const,
              name: `template_${r.id}`,
              label: truncate(r.title, 100),
              defaultValue: false,
            })),
          },
          {
            type: 'boolean',
            name: 'editBeforeSending',
            label: 'Modifica prima di inviare',
            defaultValue: bot.savedResponseDefaultEdit,
          },
          {
            type: 'boolean',
            name: 'lockOriginal',
            label: 'Lock contenuto originale',
            defaultValue: bot.savedResponseDefaultLockOriginal,
          },
          ...(isComment
            ? [
                {
                  type: 'boolean' as const,
                  name: 'pin',
                  label: 'Pin commento (sticky, solo su post)',
                  defaultValue: bot.savedResponseDefaultPin,
                },
                {
                  type: 'boolean' as const,
                  name: 'lock',
                  label: 'Lock commento',
                  defaultValue: bot.savedResponseDefaultLock,
                },
              ]
            : []),
          {
            type: 'group',
            label: 'Dettagli',
            fields: [
              disabledField('targetId', 'Contenuto (ID)', target.targetId),
              disabledField('delivery', 'Consegna', delivery),
              disabledField('author', 'Autore', target.author),
              disabledField('permalink', 'Link contenuto', target.permalink),
            ],
          },
        ],
      },
    },
  };
}

export function menuSavedResponseComment(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  return menuSavedResponse(bot, request, 'comment');
}
export function menuSavedResponseMessage(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  return menuSavedResponse(bot, request, 'message');
}

interface SendOptions {
  pin: boolean;
  lock: boolean;
  lockOriginal: boolean;
}

async function lockOriginalContent(target: TargetInfo): Promise<void> {
  if (target.isPost) {
    const post = await reddit.getPostById(target.targetId as T3);
    if (!post.locked) await post.lock();
  } else {
    const comment = await reddit.getCommentById(target.targetId as T1);
    if (!comment.locked) await comment.lock();
  }
}

async function deliverSavedResponse(
  bot: BotSettings,
  target: TargetInfo,
  text: string,
  delivery: Delivery,
  options: SendOptions
): Promise<UiResponse> {
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'shadow') {
    const detail =
      delivery === 'comment'
        ? `Avrei commentato risposta salvata su ${target.targetId} (pin=${options.pin}, lock=${options.lock}, lockOriginale=${options.lockOriginal}): ${truncate(text, 200)}`
        : `Avrei inviato risposta salvata a u/${target.author} via modmail dal subreddit (lockOriginale=${options.lockOriginal}): ${truncate(text, 200)}`;
    await recordShadow(bot, {
      module: 'manualActions',
      action: `saved-response-${delivery}`,
      targetId: target.targetId,
      detail,
    });
    return toast(`[Shadow] ${detail}`);
  }
  try {
    if (delivery === 'comment') {
      const comment = await reddit.submitComment({
        id: target.targetId as T1 | T3,
        text,
      });
      await comment.distinguish(options.pin && target.isPost);
      if (options.lock) await comment.lock();
      if (options.lockOriginal) await lockOriginalContent(target);
      return {
        showToast: { text: 'Risposta salvata commentata.', appearance: 'success' },
        navigateTo: redditPermalink(comment.permalink),
      };
    }
    const subject =
      expandText(bot.savedResponseMessageSubject, target).trim() ||
      `Messaggio dai moderatori di r/${subredditName()}`;
    // Solo modmail dal subreddit: mai DM dall'account bot.
    await reddit.sendPrivateMessageAsSubreddit({
      fromSubredditName: subredditName(),
      to: target.author,
      subject: truncate(subject, 100),
      text,
    });
    if (options.lockOriginal) await lockOriginalContent(target);
    return toast(`Risposta salvata inviata a u/${target.author}.`, 'success');
  } catch (error) {
    await recordError(`saved-response-${delivery}`, error);
    return toast('Invio risposta salvata fallito: vedi log/health check.');
  }
}

export async function formSavedResponse(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('savedResponseForm', valuesInput, [
    'targetId',
    'delivery',
    'author',
    'permalink',
  ]);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  const targetId = stringValue(values, 'targetId');
  const delivery: Delivery = stringValue(values, 'delivery') === 'message' ? 'message' : 'comment';
  if (!/^t[13]_/.test(targetId)) return toast('Contenuto mancante.');
  let target: TargetInfo;
  let selected: RemovalReasonOption[];
  try {
    target = await fetchTarget(targetId);
    selected = (await fetchSavedResponses(bot)).filter(
      (r) => values[`template_${r.id}`] === true
    );
  } catch (error) {
    await recordError('saved-response-form', error);
    return toast('Impossibile leggere template o contenuto: vedi log/health check.');
  }
  if (selected.length === 0) return toast('Seleziona almeno un template.');
  const options: SendOptions = {
    pin: boolValue(values, 'pin', bot.savedResponseDefaultPin),
    lock: boolValue(values, 'lock', bot.savedResponseDefaultLock),
    lockOriginal: boolValue(values, 'lockOriginal', bot.savedResponseDefaultLockOriginal),
  };
  const expanded = await Promise.all(
    selected.map(async (r) => expandText(await expandWikiPlaceholders(r.message), target, selected.length).trim())
  );
  const text = expanded.filter(Boolean).join('\n\n---\n\n');
  if (!boolValue(values, 'editBeforeSending', bot.savedResponseDefaultEdit)) {
    return deliverSavedResponse(bot, target, text, delivery, options);
  }
  await saveFormState('savedResponseEditForm', {
    targetId,
    delivery,
    author: target.author,
    permalink: target.permalink,
  });
  return {
    showForm: {
      name: 'savedResponseEditForm',
      form: {
        title: delivery === 'comment' ? 'Modifica risposta da commentare' : 'Modifica risposta da inviare',
        description: `Template: ${selected.map((r) => r.title).join(', ')}`,
        acceptLabel: delivery === 'comment' ? 'Commenta' : 'Invia messaggio',
        cancelLabel: 'Annulla',
        fields: [
          { type: 'paragraph', name: 'text', label: 'Testo risposta', required: true, defaultValue: text },
          { type: 'boolean', name: 'lockOriginal', label: 'Lock contenuto originale', defaultValue: options.lockOriginal },
          ...(delivery === 'comment'
            ? [
                { type: 'boolean' as const, name: 'pin', label: 'Pin commento (sticky, solo su post)', defaultValue: options.pin },
                { type: 'boolean' as const, name: 'lock', label: 'Lock commento', defaultValue: options.lock },
              ]
            : []),
          {
            type: 'group',
            label: 'Dettagli',
            fields: [
              disabledField('targetId', 'Contenuto (ID)', targetId),
              disabledField('delivery', 'Consegna', delivery),
              disabledField('author', 'Autore', target.author),
              disabledField('permalink', 'Link contenuto', target.permalink),
            ],
          },
        ],
      },
    },
  };
}

export async function formSavedResponseEdit(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('savedResponseEditForm', valuesInput, [
    'targetId',
    'delivery',
    'author',
    'permalink',
  ]);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  const targetId = stringValue(values, 'targetId');
  const text = stringValue(values, 'text');
  if (!/^t[13]_/.test(targetId) || !text) return toast('Testo o contenuto mancante.');
  const delivery: Delivery = stringValue(values, 'delivery') === 'message' ? 'message' : 'comment';
  const target = await fetchTarget(targetId).catch(() => ({
    targetId,
    isPost: targetId.startsWith('t3_'),
    author: stringValue(values, 'author'),
    permalink: stringValue(values, 'permalink'),
    preview: '',
  }));
  return deliverSavedResponse(bot, target, text, delivery, {
    pin: boolValue(values, 'pin', bot.savedResponseDefaultPin),
    lock: boolValue(values, 'lock', bot.savedResponseDefaultLock),
    lockOriginal: boolValue(values, 'lockOriginal', bot.savedResponseDefaultLockOriginal),
  });
}

/* ---------------------------------------------------------- Post team mod */

export async function menuModTeamPost(bot: BotSettings): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  return {
    showForm: {
      name: 'modTeamPostForm',
      form: {
        title: 'Crea post team mod',
        description: 'Post testuale distinto dall’account bot, a nome del team moderatori.',
        acceptLabel: 'Pubblica post',
        cancelLabel: 'Annulla',
        fields: [
          { type: 'string', name: 'title', label: 'Titolo', required: true },
          { type: 'paragraph', name: 'body', label: 'Testo', required: true },
          { type: 'boolean', name: 'pin', label: 'Pin post', defaultValue: false },
          { type: 'boolean', name: 'lock', label: 'Lock post', defaultValue: false },
          confirmField('voglio pubblicare questo post team mod'),
        ],
      },
    },
  };
}

export async function formModTeamPost(
  bot: BotSettings,
  values: FormValues
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) return toast('Conferma mancante: nessuna azione.');
  const title = stringValue(values, 'title');
  const body = stringValue(values, 'body');
  if (!title || !body) return toast('Titolo o testo mancante.');
  const pin = boolValue(values, 'pin', false);
  const lock = boolValue(values, 'lock', false);
  if (mode === 'shadow') {
    const detail = `Avrei pubblicato post team mod "${truncate(title, 120)}" (pin=${pin}, lock=${lock}).`;
    await recordShadow(bot, { module: 'manualActions', action: 'mod-team-post', detail });
    return toast(`[Shadow] ${detail}`);
  }
  try {
    const post = await reddit.submitPost({
      subredditName: subredditName(),
      title: truncate(title, 300),
      text: body,
    });
    await post.distinguish();
    if (pin) await post.sticky();
    if (lock) await post.lock();
    return {
      showToast: { text: 'Post team mod pubblicato.', appearance: 'success' },
      navigateTo: redditPermalink(post.permalink),
    };
  } catch (error) {
    await recordError('mod-team-post', error);
    return toast('Pubblicazione post fallita: vedi log/health check.');
  }
}

/* ------------------------------------------- Cancella contenuto bot (menu) */

export async function menuDeleteBotContent(
  bot: BotSettings,
  request: MenuItemRequest
): Promise<UiResponse> {
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  if (moduleMode(bot, 'manualActions') === 'off') return toast(OFF_TOAST);
  let target: TargetInfo;
  try {
    target = await fetchTarget(request.targetId);
  } catch (error) {
    await recordError('delete-bot-content-menu', error);
    return toast('Impossibile leggere il contenuto: vedi log/health check.');
  }
  if (target.author.toLocaleLowerCase('en-US') !== appSlug().toLocaleLowerCase('en-US')) {
    return toast('Questo contenuto non è dell’account bot: cancellazione non disponibile.');
  }
  await saveFormState('deleteBotContentForm', {
    targetId: target.targetId,
    author: target.author,
    permalink: target.permalink,
  });
  return {
    showForm: {
      name: 'deleteBotContentForm',
      form: {
        title: 'Cancella contenuto bot',
        description:
          `Cancella davvero questo ${target.isPost ? 'post' : 'commento'} dell’account bot, ` +
          `non è una semplice rimozione.\n\n${truncate(target.preview, 300)}`,
        acceptLabel: 'Cancella',
        cancelLabel: 'Annulla',
        fields: [
          confirmField('voglio cancellare definitivamente questo contenuto bot'),
          {
            type: 'group',
            label: 'Dettagli',
            fields: [
              disabledField('targetId', 'Contenuto (ID)', target.targetId),
              disabledField('author', 'Autore', target.author),
              disabledField('permalink', 'Link contenuto', target.permalink),
            ],
          },
        ],
      },
    },
  };
}

export async function formDeleteBotContent(
  bot: BotSettings,
  valuesInput: FormValues
): Promise<UiResponse> {
  const values = await withFormStateFallback('deleteBotContentForm', valuesInput, [
    'targetId',
    'author',
    'permalink',
  ]);
  if (!(await hasModeratorPermission())) return toast('Servono permessi moderatore.');
  const mode = moduleMode(bot, 'manualActions');
  if (mode === 'off') return toast(OFF_TOAST);
  if (!boolValue(values, 'confirm', false)) return toast('Conferma mancante: nessuna azione.');
  const targetId = stringValue(values, 'targetId');
  if (!/^t[13]_/.test(targetId)) return toast('Contenuto mancante.');
  let target: TargetInfo;
  try {
    target = await fetchTarget(targetId);
  } catch (error) {
    await recordError('delete-bot-content-form', error);
    return toast('Impossibile leggere il contenuto: vedi log/health check.');
  }
  if (target.author.toLocaleLowerCase('en-US') !== appSlug().toLocaleLowerCase('en-US')) {
    return toast('Questo contenuto non è dell’account bot: nessuna cancellazione.');
  }
  if (mode === 'shadow') {
    const detail = `Avrei cancellato contenuto bot ${targetId}.`;
    await recordShadow(bot, {
      module: 'manualActions',
      action: 'delete-bot-content',
      targetId,
      detail,
    });
    return toast(`[Shadow] ${detail}`);
  }
  try {
    if (target.isPost) {
      const post = await reddit.getPostById(targetId as T3);
      await post.delete();
    } else {
      const comment = await reddit.getCommentById(targetId as T1);
      await comment.delete();
    }
    return toast('Contenuto bot cancellato.', 'success');
  } catch (error) {
    await recordError('delete-bot-content', error);
    return toast('Cancellazione fallita: vedi log/health check.');
  }
}
