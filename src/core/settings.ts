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
  // Core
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
  discordPingText: string;
  discordIncludeBody: boolean;
  discordBodyMaxChars: number;
  // Admin Tattler (gruppo notifiche)
  adminTattlerMode: Mode;
  adminTattlerModmail: boolean;
  adminTattlerDiscord: boolean;
  webhookAdminTattler: string;
  adminTattlerAddModNote: boolean;
  adminTattlerProtectModRemovals: boolean;
  adminTattlerProtectWindowDays: number;
  adminTattlerReadLogs: boolean;
  // Azioni mod manuali
  manualActionsMode: Mode;
  mopDefaultRemove: boolean;
  mopDefaultLock: boolean;
  mopSkipDistinguished: boolean;
  mopSkipAlreadyActioned: boolean;
  mopMaxComments: number;
  voiceDefaultPin: boolean;
  voiceDefaultLock: boolean;
  voiceDefaultDistinguish: boolean;
  rapidRemoverHeader: string;
  rapidRemoverFooter: string;
  rapidRemoverStickyComment: boolean;
  rapidRemoverPmDefault: boolean;
  rapidRemoverLockRemoved: boolean;
  rapidRemoverLockRemovedComments: boolean;
  rapidRemoverUseExistingRemovalReasons: boolean;
  rapidRemoverRemovalReasonFallback: string;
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
  // Modqueue / modmail
  reportsPrioritizerMode: Mode;
  reportsKeywords: string[];
  reportsNotifyModmail: boolean;
  reportsNotifyDiscord: boolean;
  reportsCooldownMinutes: number;
  modqueueMode: Mode;
  prunerRemoveShadowbanned: boolean;
  prunerRemoveSuspended: boolean;
  prunerRemoveDeleted: boolean;
  prunerLock: boolean;
  modmailMode: Mode;
  modmailYaml: string;
  modmailIncludeOutgoing: boolean;
  modmailIgnoreAuthors: string[];
  // Anti-bot (v2 predisposto)
  antibotMode: Mode;
  evasionBanMessage: string;
  hiveSubreddits: string;
  // Community (v3 predisposto)
  communityMode: Mode;
  subscriberGoalTarget: number;
  statsWikiPage: string;
}

export const DEFAULT_REPORT_KEYWORDS =
  'truffa, truffe, scam, spam, insulti, offese, vietati, phishing, doxxing, dati personali, minacce, molestie, link sospetto, fuori piattaforma, account rubato';

// Testi esatti recuperati dalle settings di Rapid Remover il 2026-12-16.
// Il FooterExisting attuale ha un "^" finale in più (probabile typo):
// NON replicato.
export const DEFAULT_REMOVAL_HEADER =
  'Ciao {{author}}, grazie per aver partecipato a r/{{subreddit}}. Il tuo {{kind}} è stato rimosso per questo motivo:';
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
  adminTattlerReadLogs: false,
  manualActionsMode: 'off',
  mopDefaultRemove: true,
  mopDefaultLock: true,
  mopSkipDistinguished: true,
  mopSkipAlreadyActioned: true,
  mopMaxComments: 200,
  voiceDefaultPin: true,
  voiceDefaultLock: true,
  voiceDefaultDistinguish: true,
  rapidRemoverHeader: DEFAULT_REMOVAL_HEADER,
  rapidRemoverFooter: DEFAULT_REMOVAL_FOOTER,
  rapidRemoverStickyComment: true,
  rapidRemoverPmDefault: false,
  rapidRemoverLockRemoved: true,
  rapidRemoverLockRemovedComments: true,
  rapidRemoverUseExistingRemovalReasons: true,
  rapidRemoverRemovalReasonFallback: 'Nessuno',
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
  modqueueMode: 'off',
  prunerRemoveShadowbanned: true,
  prunerRemoveSuspended: true,
  prunerRemoveDeleted: true,
  prunerLock: false,
  modmailMode: 'off',
  modmailYaml: '',
  modmailIncludeOutgoing: true,
  modmailIgnoreAuthors: 'AutoModerator, modmail-userinfo',
  antibotMode: 'off',
  evasionBanMessage: '',
  hiveSubreddits: '',
  communityMode: 'off',
  subscriberGoalTarget: 0,
  statsWikiPage: 'sub-stats-bot',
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
    adminTattlerReadLogs: bool(raw, 'adminTattlerReadLogs'),
    manualActionsMode: mode(raw, 'manualActionsMode'),
    mopDefaultRemove: bool(raw, 'mopDefaultRemove'),
    mopDefaultLock: bool(raw, 'mopDefaultLock'),
    mopSkipDistinguished: bool(raw, 'mopSkipDistinguished'),
    mopSkipAlreadyActioned: bool(raw, 'mopSkipAlreadyActioned'),
    mopMaxComments: Math.min(1000, Math.max(1, num(raw, 'mopMaxComments'))),
    voiceDefaultPin: bool(raw, 'voiceDefaultPin'),
    voiceDefaultLock: bool(raw, 'voiceDefaultLock'),
    voiceDefaultDistinguish: bool(raw, 'voiceDefaultDistinguish'),
    rapidRemoverHeader: str(raw, 'rapidRemoverHeader'),
    rapidRemoverFooter: str(raw, 'rapidRemoverFooter'),
    rapidRemoverStickyComment: bool(raw, 'rapidRemoverStickyComment'),
    rapidRemoverPmDefault: bool(raw, 'rapidRemoverPmDefault'),
    rapidRemoverLockRemoved: bool(raw, 'rapidRemoverLockRemoved'),
    rapidRemoverLockRemovedComments: bool(raw, 'rapidRemoverLockRemovedComments'),
    rapidRemoverUseExistingRemovalReasons: bool(raw, 'rapidRemoverUseExistingRemovalReasons'),
    rapidRemoverRemovalReasonFallback: str(raw, 'rapidRemoverRemovalReasonFallback'),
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
    modqueueMode: mode(raw, 'modqueueMode'),
    prunerRemoveShadowbanned: bool(raw, 'prunerRemoveShadowbanned'),
    prunerRemoveSuspended: bool(raw, 'prunerRemoveSuspended'),
    prunerRemoveDeleted: bool(raw, 'prunerRemoveDeleted'),
    prunerLock: bool(raw, 'prunerLock'),
    modmailMode: mode(raw, 'modmailMode'),
    modmailYaml: str(raw, 'modmailYaml'),
    modmailIncludeOutgoing: bool(raw, 'modmailIncludeOutgoing'),
    modmailIgnoreAuthors: parseKeywords(str(raw, 'modmailIgnoreAuthors')),
    antibotMode: mode(raw, 'antibotMode'),
    evasionBanMessage: str(raw, 'evasionBanMessage'),
    hiveSubreddits: str(raw, 'hiveSubreddits'),
    communityMode: mode(raw, 'communityMode'),
    subscriberGoalTarget: Math.max(0, num(raw, 'subscriberGoalTarget')),
    statsWikiPage: str(raw, 'statsWikiPage'),
  };
}
