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
  | 'spotlight'
  | 'lockRemoved'
  | 'commentSort'
  | 'stickyArchiver'
  | 'reportsPrioritizer';

export const MODULE_LABELS: Record<ModuleId, string> = {
  core: 'Generale',
  discordFeeds: 'Notifiche Discord',
  adminTattler: 'Azioni Admin',
  manualActions: 'Azioni mod manuali',
  spotlight: 'Commenti in evidenza',
  lockRemoved: 'Contenuti rimossi',
  commentSort: 'Ordinamento commenti',
  stickyArchiver: 'Archiver megathread',
  reportsPrioritizer: 'Report prioritari',
};

/** Chiave settings della modalità per ciascun modulo. */
export const MODULE_MODE_SETTING: Record<ModuleId, string> = {
  core: 'coreMode',
  discordFeeds: 'discordFeedsMode',
  adminTattler: 'adminTattlerMode',
  manualActions: 'manualActionsMode',
  spotlight: 'spotlightMode',
  lockRemoved: 'lockRemovedMode',
  commentSort: 'commentSortMode',
  stickyArchiver: 'stickyArchiverMode',
  reportsPrioritizer: 'reportsPrioritizerMode',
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

/* ------------------------------------------------------- Contenuti rimossi */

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

/* ------------------------------------------------------------- Ordinamento commenti */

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

/* ---------------------------------------------------- Archiver megathread */

/**
 * I thread pinnati con flair o titolo corrispondente vengono bloccati
 * quando non sono più pinnati e sbloccati se tornano pinnati, se
 * l'opzione è attiva. L'età massima è disattivata di default.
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

  // Tornato pinnato: sblocca se era stato archiviato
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

/* ------------------------------------------------------------ Azioni Admin */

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
  author?: string;
  distinguished: boolean;
  removed: boolean;
  locked: boolean;
}

export interface MopOptions {
  /** Nomi moderatori minuscoli: i loro commenti vengono sempre ignorati. */
  moderatorNames?: ReadonlySet<string>;
  skipDistinguished: boolean;
  skipAlreadyActioned: boolean;
  maxComments: number;
}

export function mopSelect(
  candidates: readonly MopCandidate[],
  options: MopOptions
): { toLock: string[]; skipped: number; truncated: boolean } {

  const toLock: string[] = [];
  let skipped = 0;
  let truncated = false;
  const cap = Math.max(0, Math.floor(options.maxComments));
  for (const candidate of candidates) {
    if (
      candidate.author &&
      options.moderatorNames?.has(candidate.author.toLocaleLowerCase('en-US'))
    ) {
      skipped++;
      continue;
    }
    if (options.skipDistinguished && candidate.distinguished) {
      skipped++;
      continue;
    }
    if (options.skipAlreadyActioned && candidate.removed && candidate.locked) {
      skipped++;
      continue;
    }
    const wantsLock = !candidate.locked;
    if (!wantsLock) {
      skipped++;
      continue;
    }
    if (toLock.length >= cap && cap > 0) {
      truncated = true;
      break;
    }
    toLock.push(candidate.id);
  }
  return { toLock, skipped, truncated };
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
 * Risolve il motivo Rimozione con doppio motivo: testo libero del mod, poi messaggio
 * del motivo salvato selezionato, infine motivo di riserva.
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


export interface RapidRemoverPreferences {
  lockRemovedPost?: boolean | undefined;
  lockRemovedComment?: boolean | undefined;
  lockReasonComment?: boolean | undefined;
  stickyReasonComment?: boolean | undefined;
  distinguishReasonComment?: boolean | undefined;
  addModNote?: boolean | undefined;
  editBeforeAdding?: boolean | undefined;
  asSpam?: boolean | undefined;
}

export interface RapidRemoverDefaults {
  lockTarget: boolean;
  lockReasonComment: boolean;
  stickyReasonComment: boolean;
  distinguishReasonComment: boolean;
  addModNote: boolean;
  editBeforeAdding: boolean;
  asSpam: boolean;
}

function firstBoolean(
  ...candidates: readonly (boolean | undefined)[]
): boolean {
  for (const candidate of candidates) {
    if (typeof candidate === 'boolean') return candidate;
  }
  return false;
}

/**
 * Priorità dei default Rimozione con doppio motivo: override del form di modifica,
 * poi preferenze personali del moderatore, poi impostazioni subreddit.
 */
export function resolveRapidRemoverDefaults(input: {
  isPost: boolean;
  settings: {
    lockRemovedPost: boolean;
    lockRemovedComment: boolean;
    lockReasonComment: boolean;
    addModNoteDefault?: boolean | undefined;
  };
  preferences?: RapidRemoverPreferences | undefined;
  editOverrides?:
    | {
        lockTarget?: boolean | undefined;
        lockReasonComment?: boolean | undefined;
        stickyReasonComment?: boolean | undefined;
        distinguishReasonComment?: boolean | undefined;
        addModNote?: boolean | undefined;
        asSpam?: boolean | undefined;
      }
    | undefined;
}): RapidRemoverDefaults {
  const prefs = input.preferences ?? {};
  return {
    lockTarget: firstBoolean(
      input.editOverrides?.lockTarget,
      input.isPost ? prefs.lockRemovedPost : prefs.lockRemovedComment,
      input.isPost
        ? input.settings.lockRemovedPost
        : input.settings.lockRemovedComment
    ),
    lockReasonComment: firstBoolean(
      input.editOverrides?.lockReasonComment,
      prefs.lockReasonComment,
      input.settings.lockReasonComment
    ),
    // Sticky/distinguish del commento motivo: default ON, come finora.
    stickyReasonComment: firstBoolean(
      input.editOverrides?.stickyReasonComment,
      prefs.stickyReasonComment,
      true
    ),
    distinguishReasonComment: firstBoolean(
      input.editOverrides?.distinguishReasonComment,
      prefs.distinguishReasonComment,
      true
    ),
    addModNote: firstBoolean(
      input.editOverrides?.addModNote,
      prefs.addModNote,
      input.settings.addModNoteDefault,
      false
    ),
    editBeforeAdding: firstBoolean(prefs.editBeforeAdding, false),
    asSpam: firstBoolean(input.editOverrides?.asSpam, prefs.asSpam, false),
  };
}

/**
 * Guardia contenuto proprio/di moderatore: la rimozione con doppio
 * motivo non agisce su contenuti di moderatori (incluso chi la sta
 * usando). Il form si apre comunque dal menu; il chiamante applica
 * questa guardia solo al submit, mostrando un toast chiaro e senza
 * eseguire nessuna azione (in shadow registra il rifiuto).
 */
export function rapidRemovalBlockReason(input: {
  author: string;
  currentUsername: string;
  moderatorNames: ReadonlySet<string>;
}): 'own' | 'moderator' | undefined {
  const author = input.author.trim().toLocaleLowerCase('en-US');
  if (!author || author === '[deleted]') return undefined;
  if (
    input.currentUsername &&
    author === input.currentUsername.trim().toLocaleLowerCase('en-US')
  ) {
    return 'own';
  }
  if (input.moderatorNames.has(author)) return 'moderator';
  return undefined;
}

/** Testo della mod note nativa (max 250 caratteri lato Reddit). */
export function buildRapidModNoteText(input: {
  titles: readonly string[];
  kind: string;
  permalink: string;
}): string {
  const titles = input.titles.map((t) => t.trim()).filter(Boolean);
  const base =
    `Rimozione con doppio motivo (${input.kind}): ` +
    (titles.length > 0 ? titles.join('; ') : 'nessun motivo selezionato');
  return truncate(
    input.permalink ? `${base} — ${input.permalink}` : base,
    250
  );
}

export interface RemovalTemplateValues {
  subreddit: string;
  username: string;
  permalink: string;
  kind: string;
}

function removalTemplateMap(
  values: RemovalTemplateValues,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    subreddit: values.subreddit,
    username: values.username,
    author: values.username,
    kind: values.kind,
    permalink: values.permalink,
    link: values.permalink,
    url: values.permalink,
    ...extra,
  };
}

/** Espande i segnaposto Rimozione con doppio motivo, inclusa la pluralizzazione inglese. */
export function expandRemovalTemplate(
  template: string,
  values: RemovalTemplateValues,
  extra: Record<string, string> = {}
): string {
  const count = Number(extra['count'] ?? '0');
  const pluralized = template.replace(
    /\{count\}\s+reason\(s\)/g,
    `${Number.isFinite(count) ? count : 0} ${count === 1 ? 'reason' : 'reasons'}`
  );
  return fillTemplate(pluralized, removalTemplateMap(values, extra));
}

const KNOWN_REMOVAL_FOOTERS = [
  // Footer attuale osservato nei commenti motivo.
  '*Ti invitiamo a leggere le nostre [Regole](/r/{subreddit}/about/rules) prima di partecipare.* ^([Come trovare le regole del sub](https://www.reddit.com/r/LearnToReddit/s/a1LUpFMHWM).)',
  // Footer precedente: i motivi nativi possono ancora contenerlo.
  '*Ti invitiamo a leggere le nostre [Regole](/r/{subreddit}/about/rules) prima di partecipare.* ^([Come contestare una rimozione?](https://www.reddit.com/r/{subreddit}/wiki/index/modmail#wiki_come_contestare_una_rimozione.3F).)',
] as const;

/**
 * Toglie da un singolo motivo intestazione/piè di pagina già presenti.
 * Confronto letterale e con segnaposto espansi, case-sensitive.
 * Oltre al footer configurato riconosce footer noto attuale e
 * precedente, con o senza ^ finale, ed eventuale link finale
 * [Post Link]/[Comment Link] già appeso al motivo nativo.
 */
export function stripExistingHeaderFooter(
  reason: string,
  existingHeader: string,
  existingFooter: string,
  values: RemovalTemplateValues
): string {
  let out = reason.trim();
  const variants = (template: string): string[] => {
    const raw = template.trim();
    if (!raw) return [];
    const expanded = expandRemovalTemplate(raw, values).trim();
    return [...new Set([raw, expanded])].sort((a, b) => b.length - a.length);
  };
  for (const header of variants(existingHeader)) {
    if (out.startsWith(header)) {
      out = out.slice(header.length).trim();
      break;
    }
  }
  // Link finale già presente nel motivo nativo: viene tolto, sarà
  // riaggiunto una sola volta in fondo al messaggio composto.
  out = out
    .replace(
      /\n+---\n+\[(?:Post|Comment) Link\]\([^)]*\)\s*$/,
      ''
    )
    .trim();
  const footerCandidates = [
    ...variants(existingFooter),
    ...KNOWN_REMOVAL_FOOTERS.flatMap((footer) => variants(footer)),
  ]
    .flatMap((footer) => [footer, `${footer}^`])
    .filter((footer, index, all) => all.indexOf(footer) === index)
    .sort((a, b) => b.length - a.length);
  for (const footer of footerCandidates) {
    if (out.endsWith(footer)) {
      out = out.slice(0, -footer.length).trim();
      // Separatore rimasto appeso dopo la rimozione del footer.
      out = out.replace(/\n+---\s*$/, '').trim();
      break;
    }
  }
  return out;
}

/**
 * Compone il messaggio Rimozione con doppio motivo in titolo + corpo
 * (per il form "Modifica prima di inviare" con campi separati):
 * titolo = intestazione composta (singola o multipla), corpo =
 * separatore, motivi (numerati **N**: se più di uno, separati da
 * ---), separatore, piè di pagina, separatore, link finale
 * [Post Link]/[Comment Link] al contenuto rimosso. 0 motivi =
 * titolo/corpo/messaggio vuoti, nessun commento. {reasons} espande
 * la lista numerata con separatori tra i motivi.
 */
export function buildRapidRemovalMessageParts(input: {
  reasons: readonly string[];
  header: string;
  footer: string;
  multiHeader: string;
  multiFooter: string;
  existingHeader: string;
  existingFooter: string;
  subreddit: string;
  username: string;
  permalink: string;
  kind: string;
}): { title: string; body: string; message: string } {
  const values: RemovalTemplateValues = {
    subreddit: input.subreddit,
    username: input.username,
    permalink: input.permalink,
    kind: input.kind,
  };
  const reasons = input.reasons
    .map((reason) =>
      stripExistingHeaderFooter(
        reason,
        input.existingHeader,
        input.existingFooter,
        values
      )
    )
    .map((reason) => expandRemovalTemplate(reason, values).trim())
    .filter((reason) => reason.length > 0);
  if (reasons.length === 0) return { title: '', body: '', message: '' };

  const reasonsBlock =
    reasons.length === 1
      ? (reasons[0] ?? '')
      : reasons
          .map((reason, index) => `**${index + 1}**: ${reason}`)
          .join('\n\n---\n\n');
  const extra = { count: String(reasons.length), reasons: reasonsBlock };
  const headerTemplate = reasons.length === 1 ? input.header : input.multiHeader;
  const footerTemplate = reasons.length === 1 ? input.footer : input.multiFooter;
  const title = expandRemovalTemplate(headerTemplate, values, extra).trim();
  const footer = expandRemovalTemplate(footerTemplate, values, extra).trim();
  const hasReasonsPlaceholder =
    /\{\{?reasons\}?\}/.test(headerTemplate) ||
    /\{\{?reasons\}?\}/.test(footerTemplate);
  const finalLink = input.permalink
    ? `[${input.kind === 'post' ? 'Post' : 'Comment'} Link](${input.permalink})`
    : '';
  const segments = [
    hasReasonsPlaceholder ? '' : reasonsBlock,
    footer,
    finalLink && !footer.includes(finalLink) ? finalLink : '',
  ].filter((part) => part.length > 0);
  const body =
    segments.length > 0 ? `---\n\n${segments.join('\n\n---\n\n')}` : '';
  return { title, body, message: composeRapidRemovalMessage(title, body) };
}

/** Ricompone titolo + corpo modificati nel messaggio finale. */
export function composeRapidRemovalMessage(title: string, body: string): string {
  return [title.trim(), body.trim()]
    .filter((part) => part.length > 0)
    .join('\n\n');
}

export function buildRapidRemovalMessage(input: {
  reasons: readonly string[];
  header: string;
  footer: string;
  multiHeader: string;
  multiFooter: string;
  existingHeader: string;
  existingFooter: string;
  subreddit: string;
  username: string;
  permalink: string;
  kind: string;
}): string {
  return buildRapidRemovalMessageParts(input).message;
}

/* --------------------------------------------------------- riepilogo autore */

export interface AuthorSummaryData {
  username: string;
  createdAtMs?: number | undefined;
  linkKarma?: number | undefined;
  commentKarma?: number | undefined;
  removals: number;
  bans: number;
  mutes: number;
  socialDomains: readonly string[];
  modNotes: readonly string[];
}

export function socialDomainOf(url: string): string {
  try {
    return new URL(url).hostname.toLocaleLowerCase('en-US').replace(/^www\./, '');
  } catch {
    return '';
  }
}

function formatAccountAge(createdAtMs: number, nowMs: number): string {
  const days = Math.max(0, Math.floor((nowMs - createdAtMs) / 86_400_000));
  if (days < 1) return 'oggi';
  if (days < 30) return `${days} ${days === 1 ? 'giorno' : 'giorni'}`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    return `${months} ${months === 1 ? 'mese' : 'mesi'}`;
  }
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'anno' : 'anni'}`;
}

/**
 * Riepilogo autore compatto per il form. Scelta interpretativa sulle
 * soglie: ⚠️ quando il conteggio è OLTRE la soglia (soglia 1 = da 2 in
 * su, soglia 0 = da 1 in su), come "repeat" dell'app originale.
 */
export function formatAuthorSummary(
  data: AuthorSummaryData,
  thresholds: { removals: number; bans: number; mutes: number },
  flaggedSocialDomains: readonly string[],
  nowMs: number
): string {
  const warn = (count: number, threshold: number): string =>
    count > Math.max(0, threshold) ? ' ⚠️' : '';
  const parts: string[] = [`u/${data.username}`];
  if (data.createdAtMs !== undefined) {
    const isNew = nowMs - data.createdAtMs < 30 * 86_400_000;
    parts.push(
      `account: ${formatAccountAge(data.createdAtMs, nowMs)}${isNew ? ' ⚠️' : ''}`
    );
  }
  if (data.linkKarma !== undefined || data.commentKarma !== undefined) {
    const link = data.linkKarma ?? 0;
    const comment = data.commentKarma ?? 0;
    parts.push(
      `karma post ${link} · commenti ${comment}${link < 0 || comment < 0 ? ' ⚠️' : ''}`
    );
  }
  parts.push(
    `rimozioni recenti ${data.removals}${warn(data.removals, thresholds.removals)} · ` +
      `ban ${data.bans}${warn(data.bans, thresholds.bans)} · ` +
      `mute ${data.mutes}${warn(data.mutes, thresholds.mutes)}`
  );
  const flagged = new Set(
    flaggedSocialDomains.map((domain) =>
      domain.trim().toLocaleLowerCase('en-US').replace(/^www\./, '')
    )
  );
  const domains = [...new Set(data.socialDomains.filter(Boolean))];
  if (domains.length > 0) {
    const shown = domains.map((domain) => {
      const isFlagged = [...flagged].some(
        (entry) => entry && (domain === entry || domain.endsWith(`.${entry}`))
      );
      return `${domain}${isFlagged ? ' ⚠️' : ''}`;
    });
    parts.push(`social: ${shown.join(', ')}`);
  }
  let summary = parts.join(' · ');
  const notes = data.modNotes
    .map((note) => note.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (notes.length > 0) {
    summary += `\nUltima mod note: ${truncate(notes[0] ?? '', 160)}`;
    if (notes.length > 1) summary += ` | precedente: ${truncate(notes[1] ?? '', 120)}`;
  }
  return summary;
}

/* ------------------------------------------------------- commenti in evidenza */

export interface SpotlightEntry {
  commentId: string;
  author: string;
  body: string;
  permalink: string;
  note?: string | undefined;
  addedBy: string;
  addedAt: string;
}

export type SpotlightAddStatus = 'added' | 'duplicate' | 'max';

/**
 * Domini bloccati nei commenti in evidenza.
 *
 * Regola di match (case-insensitive, su host estratti da URL nudi,
 * markdown link, con o senza schema/www):
 * - frammento con dominio completo ("vinted.it", "onlyfans.com"):
 *   colpisce quell'host e i suoi sottodomini (www.vinted.it,
 *   sub.vinted.it), non host che lo contengono come sottostringa
 *   (notvinted.it, vinted.it.evil.com);
 * - frammento "nome." o "nome" senza TLD ("vinted."): colpisce il
 *   dominio registrabile con quel nome e qualsiasi TLD (vinted.it,
 *   vinted.com, vinted.co.uk) e i suoi sottodomini, ma NON
 *   notvinted.it, vinted-fake.com o vinted.evil.com (lì "vinted" è
 *   solo un sottodominio di evil.com);
 * - la parola nuda senza dominio ("vinted" nel testo) non colpisce.
 */
const MULTI_PART_SUFFIXES = new Set([
  'ac.uk', 'co.uk', 'gov.uk', 'org.uk',
  'com.au', 'net.au', 'org.au',
  'co.nz', 'com.br', 'co.jp', 'com.mx', 'co.in', 'com.tr', 'co.za',
  'com.ar', 'com.co', 'com.pe', 'com.ve', 'co.kr', 'com.tw', 'com.hk',
  'com.sg', 'com.my', 'co.id', 'com.ph', 'com.vn', 'co.th',
]);

function extractHosts(text: string): string[] {
  const hosts: string[] = [];
  const pattern =
    /(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>()[\]{}"']*)?/gi;
  for (const match of text.matchAll(pattern)) {
    const host = match[0]
      .toLocaleLowerCase('en-US')
      .split('/')[0]!
      .split(':')[0]!
      .replace(/\.$/, '');
    if (host.includes('.')) hosts.push(host);
  }
  return hosts;
}

function hostMatchesFragment(host: string, fragment: string): boolean {
  const frag = fragment
    .trim()
    .toLocaleLowerCase('en-US')
    .replace(/^https?:\/\//, '')
    .split('/')[0]!
    .replace(/^www\./, '');
  if (!frag) return false;
  const labels = host.split('.');
  if (!frag.includes('.') || frag.endsWith('.')) {
    // "vinted." / "vinted": nome registrabile, qualsiasi TLD.
    const base = frag.replace(/\.$/, '');
    if (!base || base.includes('.')) return false;
    // Indice dell'etichetta registrabile: penultima, o terzultima con
    // suffisso multi-parte (co.uk ecc.).
    const suffix2 = labels.slice(-2).join('.');
    const registrableIndex = MULTI_PART_SUFFIXES.has(suffix2)
      ? labels.length - 3
      : labels.length - 2;
    return registrableIndex >= 0 && labels[registrableIndex] === base;
  }
  return host === frag || host.endsWith(`.${frag}`);
}

export function containsBlockedDomain(
  text: string,
  list: string | readonly string[]
): boolean {
  const fragments = (typeof list === 'string' ? list.split(',') : [...list])
    .map((fragment) => fragment.trim())
    .filter(Boolean);
  if (fragments.length === 0 || !text) return false;
  const hosts = extractHosts(text);
  return hosts.some((host) =>
    fragments.some((fragment) => hostMatchesFragment(host, fragment))
  );
}


/** Aggiunge un commento in evidenza: niente duplicati, limite per post. */
export function addSpotlightEntry(
  entries: readonly SpotlightEntry[],
  entry: SpotlightEntry,
  maxComments: number
): { entries: SpotlightEntry[]; status: SpotlightAddStatus } {
  if (entries.some((existing) => existing.commentId === entry.commentId)) {
    return { entries: [...entries], status: 'duplicate' };
  }
  if (entries.length >= Math.max(1, maxComments)) {
    return { entries: [...entries], status: 'max' };
  }
  return { entries: [...entries, entry], status: 'added' };
}

export type SpotlightRemovalKind = 'entry' | 'orphan-sticky' | 'none';

/**
 * Cosa deve fare "Rimuovi dall'evidenza" per un commento:
 * - 'entry': è in lista, togli il blocco;
 * - 'orphan-sticky': non è in lista ma resta uno sticky del bot con
 *   lista vuota (cancellazione sticky fallita/in ritardo): ripulisci
 *   lo sticky invece di rispondere "non in evidenza";
 * - 'none': niente da fare.
 */
export function spotlightRemovalKind(
  entries: readonly SpotlightEntry[],
  stickyCommentId: string | undefined,
  targetId: string
): SpotlightRemovalKind {
  if (entries.some((entry) => entry.commentId === targetId)) return 'entry';
  if (stickyCommentId && entries.length === 0) return 'orphan-sticky';
  return 'none';
}

/** Il commento non esiste più lato utente: rimosso, spam o cancellato. */
export function isCommentGone(comment: {
  removed?: boolean | undefined;
  spam?: boolean | undefined;
  authorName?: string | undefined;
  body?: string | undefined;
}): boolean {
  if (comment.removed || comment.spam) return true;
  if (comment.authorName === '[deleted]') return true;
  const body = comment.body?.trim();
  return body === '[deleted]' || body === '[removed]';
}

export function removeSpotlightEntry(
  entries: readonly SpotlightEntry[],
  commentId: string
): { entries: SpotlightEntry[]; removed: boolean } {
  const next = entries.filter((entry) => entry.commentId !== commentId);
  return { entries: next, removed: next.length !== entries.length };
}

function quoteMarkdown(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n');
}

/**
 * Compone il commento sticky con tutti i commenti in evidenza, in ordine
 * di aggiunta: più commenti di più persone, blocchi separati, nota del
 * moderatore sopra il blocco. Formato blocco: "I moderatori hanno
 * pinnato un [commento](permalink) di [u/autore](/user/autore/):"
 * + citazione; niente titolo/separatori di default. Header/footer
 * opzionali supportano {count} e {subreddit}.
 */
export function buildSpotlightText(input: {
  entries: readonly SpotlightEntry[];
  subreddit: string;
  showAuthor: boolean;
}): string {
  const blocks = input.entries.map((entry) => {
    const lines: string[] = [];
    const note = entry.note?.trim();
    if (note) lines.push(`*Nota dei moderatori: ${note}*`, '');
    const link = entry.permalink
      ? `[commento](${entry.permalink})`
      : 'commento';
    lines.push(
      input.showAuthor && entry.author
        ? `I moderatori hanno pinnato un ${link} di [u/${entry.author}](/user/${entry.author}/):`
        : `I moderatori hanno pinnato un ${link}:`
    );
    lines.push('', quoteMarkdown(truncate(entry.body, 2000)));
    return lines.join('\n');
  });
  const parts = [blocks.join('\n\n')].filter((part) => part.length > 0);
  return parts.join('\n\n');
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

/* ------------------------------------------------------- stato tecnico form */

/**
 * Completa i valori tecnici di un form (campi disabled: ID, autore,
 * permalink, motivi) con lo stato salvato server-side quando il form è
 * stato mostrato. I valori presenti e non vuoti nel payload vincono;
 * solo quelli mancanti/vuoti vengono recuperati dallo stato salvato.
 */
export function mergeTechnicalValues(
  values: Record<string, unknown>,
  stored: Record<string, unknown>,
  technicalKeys: readonly string[]
): Record<string, unknown> {
  const out = { ...values };
  for (const key of technicalKeys) {
    const current = out[key];
    if (typeof current === 'string' && current.trim() !== '') continue;
    const fallback = stored[key];
    if (typeof fallback === 'string' && fallback.trim() !== '') {
      out[key] = fallback;
    }
  }
  return out;
}

/** Filtro risposte salvate: parole chiave case-sensitive nel titolo. */
export function filterSavedResponses(
  reasons: readonly RemovalReasonOption[],
  keywordsText: string
): RemovalReasonOption[] {
  const keywords = keywordsText.split(',').map((k) => k.trim()).filter(Boolean);
  if (keywords.length === 0) return [...reasons];
  return reasons.filter((r) => keywords.some((k) => r.title.includes(k)));
}

/**
 * Template risposte salvate definiti nelle impostazioni BoToLa.
 * Formato: blocchi separati da una riga con solo ---; prima riga del
 * blocco = titolo, resto = testo (markdown, segnaposto supportati).
 */
export function parseSavedResponseTemplates(text: string): RemovalReasonOption[] {
  const cleaned = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('^'))
    .join('\n');
  return cleaned
    .split(/^\s*---\s*$/m)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, index) => {
      const lines = block.split('\n');
      const title = (lines[0] ?? '').trim();
      const message = lines.slice(1).join('\n').trim();
      return { id: `template-${index + 1}`, title, message };
    })
    .filter((t) => t.title.length > 0 && t.message.length > 0);
}
