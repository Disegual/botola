import {
  parseKeywords,
  parseMode,
  parseSuggestedSort,
  type Mode,
  type SuggestedSort,
} from './logic.js';

/**
 * Settings tipizzate con default sicuri: TUTTI i moduli partono OFF.
 * I nomi devono corrispondere 1:1 a devvit.json (verificato da
 * `npm run check:config`).
 */
export interface BotSettings {
  // Generale
  coreMode: Mode;
  shadowLogMaxEntries: number;
  contentCacheTtlDays: number;
  removedCacheTtlDays: number;
  // Notifiche Discord
  discordFeedsMode: Mode;
  webhookPublicNewPosts: string;
  webhookRemovals: string;
  webhookReports: string;
  webhookEdits: string;
  webhookModLog: string;
  webhookModActivity: string;
  webhookAbuse: string;
  webhookModmail: string;
  modmailIncludeOutgoing: boolean;
  modmailIgnoreAuthors: string[];
  discordPingText: string;
  discordIncludeBody: boolean;
  discordBodyMaxChars: number;
  // Azioni Admin
  adminTattlerMode: Mode;
  adminTattlerModmail: boolean;
  adminTattlerDiscord: boolean;
  webhookAdminTattler: string;
  adminTattlerAddModNote: boolean;
  adminTattlerProtectModRemovals: boolean;
  adminTattlerProtectWindowDays: number;
  // Azioni mod manuali
  manualActionsMode: Mode;
  mopDefaultRemove: boolean;
  mopDefaultLock: boolean;
  mopMaxComments: number;
  voiceDefaultPin: boolean;
  voiceDefaultLock: boolean;
  voiceDefaultDistinguish: boolean;
  rapidRemoverHeader: string;
  rapidRemoverFooter: string;
  rapidRemoverStickyComment: boolean;
  rapidRemoverLockRemoved: boolean;
  rapidRemoverLockRemovedComments: boolean;
  rapidRemoverUseExistingRemovalReasons: boolean;
  rapidRemoverRemovalReasonFallback: string;
  rapidRemoverMultiHeader: string;
  rapidRemoverMultiFooter: string;
  rapidRemoverExistingHeader: string;
  rapidRemoverExistingFooter: string;
  rapidRemoverRepeatRemovalsThreshold: number;
  rapidRemoverRepeatBansThreshold: number;
  rapidRemoverRepeatMutesThreshold: number;
  rapidRemoverFlaggedSocialDomains: string;
  rapidRemoverAddModNoteDefault: boolean;
  // Commenti in evidenza
  spotlightMode: Mode;
  spotlightMaxComments: number;
  spotlightShowAuthor: boolean;
  spotlightLockSticky: boolean;
  spotlightHeader: string;
  spotlightFooter: string;
  spotlightBlockedDomains: string;
  // Contenuti
  lockRemovedMode: Mode;
  lockRemovedReadLogs: boolean;
  lockRemovedPosts: boolean;
  lockDeletedPosts: boolean;
  unlockApprovedPosts: boolean;
  lockRemovedComments: boolean;
  commentSortMode: Mode;
  commentSortValue: SuggestedSort;
  commentSortFlairFilter: string;
  stickyArchiverMode: Mode;
  stickyFlairText: string;
  stickyTitleKeywords: string;
  stickyArchiveAllPinnedThreads: boolean;
  stickyUnlockWhenPinned: boolean;
  stickyMaxAgeDays: number;
  stickyLockOnArchive: boolean;
  stickyUnstickyOnArchive: boolean;
  // Report prioritari
  reportsPrioritizerMode: Mode;
  reportsKeywords: string[];
  reportsNotifyModmail: boolean;
  reportsNotifyDiscord: boolean;
  reportsCooldownMinutes: number;
}

export const DEFAULT_REPORT_KEYWORDS =
  'truffa, truffe, scam, spam, insulti, offese, vietati, phishing, doxxing, dati personali, minacce, molestie, link sospetto, fuori piattaforma, account rubato';

// Testi predefiniti del messaggio di rimozione.
export const DEFAULT_REMOVAL_HEADER =
  'Ciao {{author}}, grazie per aver partecipato a r/{{subreddit}}. Il tuo {{kind}} è stato rimosso per questo motivo:';
export const DEFAULT_REMOVAL_MULTI_HEADER =
  'Grazie per il tuo contributo su /r/{subreddit}!\n\nIl tuo contenuto è stato rimosso a causa di **{count}** violazione/i delle regole della community:';
export const DEFAULT_REMOVAL_MULTI_FOOTER =
  '*Ti invitiamo a leggere le nostre [Regole](/r/{subreddit}/about/rules) prima di partecipare.* ^([Come contestare una rimozione?](https://www.reddit.com/r/{subreddit}/wiki/index/modmail#wiki_come_contestare_una_rimozione.3F).)';
export const DEFAULT_REMOVAL_EXISTING_FOOTER = `${DEFAULT_REMOVAL_MULTI_FOOTER}^`;
export const DEFAULT_REMOVAL_FOOTER =
  'Ti consigliamo di **leggere le [regole](https://www.reddit.com/r/VintedItalia/wiki/rules/)** per evitare violazioni future. Se hai dubbi o ritieni che la rimozione sia avvenuta per errore, **contattaci via [modmail](https://www.reddit.com/message/compose?to=r/VintedItalia)**. ^(Questo messaggio è stato generato automaticamente da un bot)';

export const SETTING_DEFAULTS: Record<string, unknown> = {
  coreMode: 'off',
  shadowLogMaxEntries: 100,
  contentCacheTtlDays: 30,
  removedCacheTtlDays: 7,
  discordFeedsMode: 'off',
  webhookPublicNewPosts: '',
  webhookRemovals: '',
  webhookReports: '',
  webhookEdits: '',
  webhookModLog: '',
  webhookModActivity: '',
  webhookAbuse: '',
  webhookModmail: '',
  modmailIncludeOutgoing: true,
  modmailIgnoreAuthors: 'AutoModerator, modmail-userinfo',
  discordPingText: '',
  discordIncludeBody: true,
  discordBodyMaxChars: 500,
  adminTattlerMode: 'off',
  adminTattlerModmail: true,
  adminTattlerDiscord: true,
  webhookAdminTattler: '',
  adminTattlerAddModNote: true,
  adminTattlerProtectModRemovals: true,
  adminTattlerProtectWindowDays: 30,
  manualActionsMode: 'off',
  mopDefaultRemove: true,
  mopDefaultLock: true,
  mopMaxComments: 200,
  voiceDefaultPin: true,
  voiceDefaultLock: true,
  voiceDefaultDistinguish: true,
  rapidRemoverHeader: DEFAULT_REMOVAL_HEADER,
  rapidRemoverFooter: DEFAULT_REMOVAL_FOOTER,
  rapidRemoverStickyComment: true,
  rapidRemoverLockRemoved: false,
  rapidRemoverLockRemovedComments: true,
  rapidRemoverUseExistingRemovalReasons: true,
  rapidRemoverRemovalReasonFallback: 'Nessuno',
  rapidRemoverMultiHeader: DEFAULT_REMOVAL_MULTI_HEADER,
  rapidRemoverMultiFooter: DEFAULT_REMOVAL_MULTI_FOOTER,
  rapidRemoverExistingHeader: '',
  rapidRemoverExistingFooter: DEFAULT_REMOVAL_EXISTING_FOOTER,
  rapidRemoverRepeatRemovalsThreshold: 1,
  rapidRemoverRepeatBansThreshold: 1,
  rapidRemoverRepeatMutesThreshold: 0,
  rapidRemoverFlaggedSocialDomains: '',
  rapidRemoverAddModNoteDefault: false,
  spotlightMode: 'off',
  spotlightMaxComments: 10,
  spotlightShowAuthor: true,
  spotlightLockSticky: true,
  spotlightHeader: '',
  spotlightFooter: '',
  spotlightBlockedDomains: 'vinted.',
  lockRemovedMode: 'off',
  lockRemovedReadLogs: true,
  lockRemovedPosts: true,
  lockDeletedPosts: true,
  unlockApprovedPosts: true,
  lockRemovedComments: true,
  commentSortMode: 'off',
  commentSortValue: 'QA',
  commentSortFlairFilter: '',
  stickyArchiverMode: 'off',
  stickyFlairText: 'MegaThread, Megathread, megathread, MEGATHREAD',
  stickyTitleKeywords: '[MegaThread]',
  stickyArchiveAllPinnedThreads: false,
  stickyUnlockWhenPinned: true,
  stickyMaxAgeDays: 0,
  stickyLockOnArchive: true,
  stickyUnstickyOnArchive: false,
  reportsPrioritizerMode: 'off',
  reportsKeywords: DEFAULT_REPORT_KEYWORDS,
  reportsNotifyModmail: true,
  reportsNotifyDiscord: true,
  reportsCooldownMinutes: 60,
};

/** Appiattisce settings annidate per gruppo in una mappa nome -> valore. */
export function flattenSettings(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        walk(entry);
      } else if (!(key in out)) {
        out[key] = entry;
      }
    }
  };
  walk(raw);
  return out;
}

function str(raw: Record<string, unknown>, key: string): string {
  const value = raw[key] ?? SETTING_DEFAULTS[key];
  return typeof value === 'string' ? value : String(value ?? '');
}

function bool(raw: Record<string, unknown>, key: string): boolean {
  const value = raw[key] ?? SETTING_DEFAULTS[key];
  return value === true || value === 'true';
}

function num(raw: Record<string, unknown>, key: string): number {
  const value = Number(raw[key] ?? SETTING_DEFAULTS[key]);
  return Number.isFinite(value) ? value : Number(SETTING_DEFAULTS[key] ?? 0);
}

function mode(raw: Record<string, unknown>, key: string): Mode {
  return parseMode(raw[key] ?? SETTING_DEFAULTS[key], 'off');
}

export function parseSettings(rawInput: unknown): BotSettings {
  const raw = flattenSettings(rawInput);
  return {
    coreMode: mode(raw, 'coreMode'),
    shadowLogMaxEntries: Math.min(500, Math.max(10, num(raw, 'shadowLogMaxEntries'))),
    contentCacheTtlDays: Math.max(1, num(raw, 'contentCacheTtlDays')),
    removedCacheTtlDays: Math.max(1, num(raw, 'removedCacheTtlDays')),
    discordFeedsMode: mode(raw, 'discordFeedsMode'),
    webhookPublicNewPosts: str(raw, 'webhookPublicNewPosts').trim(),
    webhookRemovals: str(raw, 'webhookRemovals').trim(),
    webhookReports: str(raw, 'webhookReports').trim(),
    webhookEdits: str(raw, 'webhookEdits').trim(),
    webhookModLog: str(raw, 'webhookModLog').trim(),
    webhookModActivity: str(raw, 'webhookModActivity').trim(),
    webhookAbuse: str(raw, 'webhookAbuse').trim(),
    webhookModmail: str(raw, 'webhookModmail').trim(),
    modmailIncludeOutgoing: bool(raw, 'modmailIncludeOutgoing'),
    modmailIgnoreAuthors: parseKeywords(str(raw, 'modmailIgnoreAuthors')),
    discordPingText: str(raw, 'discordPingText'),
    discordIncludeBody: bool(raw, 'discordIncludeBody'),
    discordBodyMaxChars: Math.min(2000, Math.max(0, num(raw, 'discordBodyMaxChars'))),
    adminTattlerMode: mode(raw, 'adminTattlerMode'),
    adminTattlerModmail: bool(raw, 'adminTattlerModmail'),
    adminTattlerDiscord: bool(raw, 'adminTattlerDiscord'),
    webhookAdminTattler: str(raw, 'webhookAdminTattler').trim(),
    adminTattlerAddModNote: bool(raw, 'adminTattlerAddModNote'),
    adminTattlerProtectModRemovals: bool(raw, 'adminTattlerProtectModRemovals'),
    adminTattlerProtectWindowDays: Math.max(0, num(raw, 'adminTattlerProtectWindowDays')),
    manualActionsMode: mode(raw, 'manualActionsMode'),
    mopDefaultRemove: bool(raw, 'mopDefaultRemove'),
    mopDefaultLock: bool(raw, 'mopDefaultLock'),
    mopMaxComments: Math.min(1000, Math.max(1, num(raw, 'mopMaxComments'))),
    voiceDefaultPin: bool(raw, 'voiceDefaultPin'),
    voiceDefaultLock: bool(raw, 'voiceDefaultLock'),
    voiceDefaultDistinguish: bool(raw, 'voiceDefaultDistinguish'),
    rapidRemoverHeader: str(raw, 'rapidRemoverHeader'),
    rapidRemoverFooter: str(raw, 'rapidRemoverFooter'),
    rapidRemoverStickyComment: bool(raw, 'rapidRemoverStickyComment'),
    rapidRemoverLockRemoved: bool(raw, 'rapidRemoverLockRemoved'),
    rapidRemoverLockRemovedComments: bool(raw, 'rapidRemoverLockRemovedComments'),
    rapidRemoverUseExistingRemovalReasons: bool(raw, 'rapidRemoverUseExistingRemovalReasons'),
    rapidRemoverRemovalReasonFallback: str(raw, 'rapidRemoverRemovalReasonFallback'),
    rapidRemoverMultiHeader: str(raw, 'rapidRemoverMultiHeader'),
    rapidRemoverMultiFooter: str(raw, 'rapidRemoverMultiFooter'),
    rapidRemoverExistingHeader: str(raw, 'rapidRemoverExistingHeader'),
    rapidRemoverExistingFooter: str(raw, 'rapidRemoverExistingFooter'),
    rapidRemoverRepeatRemovalsThreshold: Math.max(0, num(raw, 'rapidRemoverRepeatRemovalsThreshold')),
    rapidRemoverRepeatBansThreshold: Math.max(0, num(raw, 'rapidRemoverRepeatBansThreshold')),
    rapidRemoverRepeatMutesThreshold: Math.max(0, num(raw, 'rapidRemoverRepeatMutesThreshold')),
    rapidRemoverFlaggedSocialDomains: str(raw, 'rapidRemoverFlaggedSocialDomains'),
    rapidRemoverAddModNoteDefault: bool(raw, 'rapidRemoverAddModNoteDefault'),
    spotlightMode: mode(raw, 'spotlightMode'),
    spotlightMaxComments: Math.min(50, Math.max(1, num(raw, 'spotlightMaxComments'))),
    spotlightShowAuthor: bool(raw, 'spotlightShowAuthor'),
    spotlightLockSticky: bool(raw, 'spotlightLockSticky'),
    spotlightHeader: str(raw, 'spotlightHeader'),
    spotlightFooter: str(raw, 'spotlightFooter'),
    spotlightBlockedDomains: str(raw, 'spotlightBlockedDomains'),
    lockRemovedMode: mode(raw, 'lockRemovedMode'),
    lockRemovedReadLogs: bool(raw, 'lockRemovedReadLogs'),
    lockRemovedPosts: bool(raw, 'lockRemovedPosts'),
    lockDeletedPosts: bool(raw, 'lockDeletedPosts'),
    unlockApprovedPosts: bool(raw, 'unlockApprovedPosts'),
    lockRemovedComments: bool(raw, 'lockRemovedComments'),
    commentSortMode: mode(raw, 'commentSortMode'),
    commentSortValue: parseSuggestedSort(raw['commentSortValue'] ?? SETTING_DEFAULTS['commentSortValue']),
    commentSortFlairFilter: str(raw, 'commentSortFlairFilter'),
    stickyArchiverMode: mode(raw, 'stickyArchiverMode'),
    stickyFlairText: str(raw, 'stickyFlairText'),
    stickyTitleKeywords: str(raw, 'stickyTitleKeywords'),
    stickyArchiveAllPinnedThreads: bool(raw, 'stickyArchiveAllPinnedThreads'),
    stickyUnlockWhenPinned: bool(raw, 'stickyUnlockWhenPinned'),
    stickyMaxAgeDays: Math.max(0, num(raw, 'stickyMaxAgeDays')),
    stickyLockOnArchive: bool(raw, 'stickyLockOnArchive'),
    stickyUnstickyOnArchive: bool(raw, 'stickyUnstickyOnArchive'),
    reportsPrioritizerMode: mode(raw, 'reportsPrioritizerMode'),
    reportsKeywords: parseKeywords(str(raw, 'reportsKeywords')),
    reportsNotifyModmail: bool(raw, 'reportsNotifyModmail'),
    reportsNotifyDiscord: bool(raw, 'reportsNotifyDiscord'),
    reportsCooldownMinutes: Math.max(1, num(raw, 'reportsCooldownMinutes')),
  };
}
