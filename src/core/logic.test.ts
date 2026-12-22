import assert from 'node:assert/strict';
import test from 'node:test';
import {
  abuseDecision,
  archiverDecision,
  archiverMatches,
  buildDiscordPayload,
  buildEmbed,
  addSpotlightEntry,
  buildRapidModNoteText,
  buildRapidRemovalMessage,
  buildRapidRemovalMessageParts,
  composeRapidRemovalMessage,
  buildSpotlightText,
  containsBlockedDomain,
  isCommentGone,
  buildRemovalText,
  expandRemovalTemplate,
  filterSavedResponses,
  parseSavedResponseTemplates,
  formatAuthorSummary,
  cooldownBucket,
  dedupeKey,
  effectiveMode,
  isAdminAction,
  isDiscordWebhookUrl,
  lockDecision,
  matchKeywords,
  mergeTechnicalValues,
  mopSelect,
  parseKeywords,
  parseMode,
  parseSuggestedSort,
  protectDecision,
  rapidRemovalBlockReason,
  resolveRapidRemoverDefaults,
  removeSpotlightEntry,
  spotlightRemovalKind,
  resolveRemovalReason,
  stripExistingHeaderFooter,
  sortDecision,
} from './logic.js';
import {
  DEFAULT_REMOVAL_EXISTING_FOOTER,
  DEFAULT_REMOVAL_FOOTER,
  DEFAULT_REMOVAL_HEADER,
  DEFAULT_REMOVAL_MULTI_FOOTER,
  DEFAULT_REMOVAL_MULTI_HEADER,
  flattenSettings,
  parseSettings,
} from './settings.js';

test('mode: parse ed effectiveMode con interruttore core', () => {
  assert.equal(parseMode('live'), 'live');
  assert.equal(parseMode(['shadow']), 'shadow');
  assert.equal(parseMode('boh'), 'off');
  assert.equal(parseMode(undefined), 'off');
  assert.equal(effectiveMode('off', 'live'), 'off');
  assert.equal(effectiveMode('shadow', 'live'), 'shadow');
  assert.equal(effectiveMode('live', 'shadow'), 'shadow');
  assert.equal(effectiveMode('live', 'live'), 'live');
  assert.equal(effectiveMode('live', 'off'), 'off');
});

test('settings: default tutti OFF, flatten gruppi, coercizioni', () => {
  const bot = parseSettings({});
  assert.equal(bot.coreMode, 'off');
  assert.equal(bot.discordFeedsMode, 'off');
  assert.equal(bot.manualActionsMode, 'off');
  assert.equal(bot.spotlightMode, 'off');
  assert.equal(bot.spotlightMaxComments, 10);
  assert.equal(bot.spotlightShowAuthor, true);
  assert.equal(bot.spotlightLockSticky, true);
  assert.equal(bot.spotlightBlockedDomains, 'vinted.');
  assert.equal(bot.lockRemovedPosts, true);
  assert.equal(bot.mopMaxComments, 200);
  // Allineamento settings reali 2026-12-16: Q&A di default, Rimozione con doppio motivo
  // lock ON + motivi nativi, archiver MegaThread senza età.
  assert.equal(bot.commentSortValue, 'QA');
  assert.equal(bot.rapidRemoverLockRemoved, false);
  assert.equal(bot.rapidRemoverLockRemovedComments, true);
  assert.equal(bot.rapidRemoverUseExistingRemovalReasons, true);
  assert.equal(bot.rapidRemoverRemovalReasonFallback, 'Nessuno');
  assert.equal(bot.rapidRemoverAddModNoteDefault, false);
  assert.equal(bot.stickyFlairText, 'MegaThread, Megathread, megathread, MEGATHREAD');
  assert.equal(bot.stickyTitleKeywords, '[MegaThread]');
  assert.equal(bot.stickyArchiveAllPinnedThreads, false);
  assert.equal(bot.stickyUnlockWhenPinned, true);
  assert.equal(bot.stickyMaxAgeDays, 0);
  assert.ok(bot.reportsKeywords.includes('truffe'));
  assert.ok(bot.reportsKeywords.includes('spam'));

  const nested = parseSettings({
    core: { coreMode: 'shadow' },
    contenuti: { commentSortMode: 'live', commentSortValue: 'QA' },
  });
  assert.equal(nested.coreMode, 'shadow');
  assert.equal(nested.commentSortMode, 'live');
  assert.equal(nested.commentSortValue, 'QA');
  assert.deepEqual(flattenSettings({ a: { b: 1 }, c: 2 }), { b: 1, c: 2 });
  assert.equal(parseSuggestedSort('INVALIDO'), 'QA');
});

test('keyword match: accenti, maiuscole, dedupe configurazione', () => {
  const keywords = parseKeywords('Truffe, spam, insulti, truffe, dati personali');
  assert.deepEqual(keywords, ['truffe', 'spam', 'insulti', 'dati personali']);
  assert.deepEqual(matchKeywords('Possibile TRUFFE e spam!', keywords), [
    'truffe',
    'spam',
  ]);
  assert.deepEqual(matchKeywords('Contenuto non adatto', keywords), []);
  assert.deepEqual(
    matchKeywords('Ha pubblicato dati personali altrui', keywords),
    ['dati personali']
  );
});

test('idempotenza: chiavi con prefisso modulo e bucket cooldown', () => {
  assert.equal(
    dedupeKey('lockRemoved', 't3_abc', 'lock-removed'),
    'done:lockRemoved:t3_abc:lock-removed'
  );
  assert.equal(
    dedupeKey('reportsPrioritizer', 't1_x', 'spam', 42),
    'done:reportsPrioritizer:t1_x:spam:42'
  );
  assert.equal(cooldownBucket(0, 60), 0);
  assert.equal(cooldownBucket(3_600_000, 60), 1);
  assert.equal(cooldownBucket(3_599_999, 60), 0);
});

test('lock removed: decisioni post/commento', () => {
  const options = {
    lockRemovedPosts: true,
    lockDeletedPosts: true,
    unlockApprovedPosts: true,
    lockRemovedComments: true,
  };
  assert.equal(lockDecision('post', 'removed', options), 'lock');
  assert.equal(lockDecision('post', 'spam', options), 'lock');
  assert.equal(lockDecision('post', 'deleted', options), 'lock');
  assert.equal(lockDecision('post', 'approved', options), 'unlock');
  assert.equal(lockDecision('comment', 'removed', options), 'lock');
  assert.equal(lockDecision('comment', 'deleted', options), 'none');
  assert.equal(lockDecision('comment', 'approved', options), 'unlock');
  assert.equal(
    lockDecision('post', 'removed', { ...options, lockRemovedPosts: false }),
    'none'
  );
});

test('comment sort: filtro flair e già applicato', () => {
  assert.equal(sortDecision({ flairFilter: '', alreadyApplied: false }), true);
  assert.equal(
    sortDecision({ flairText: 'Megathread Sfogo', flairFilter: 'megathread', alreadyApplied: false }),
    true
  );
  assert.equal(
    sortDecision({ flairText: 'Aiuto', flairFilter: 'megathread', alreadyApplied: false }),
    false
  );
  assert.equal(sortDecision({ flairFilter: '', alreadyApplied: true }), false);
});

test('sticky archiver: match flair esatto/titolo, niente età di default', () => {
  const flairTextList = 'MegaThread, Megathread, megathread, MEGATHREAD';
  const titleKeywords = '[MegaThread]';
  const match = (title: string, flairText?: string, archiveAll = false) =>
    archiverMatches({
      title,
      flairText,
      flairTextList,
      titleKeywords,
      archiveAllPinnedThreads: archiveAll,
    }).matches;
  assert.equal(match('Sfogo settimanale', 'MegaThread'), true);
  assert.equal(match('Sfogo settimanale', 'megathread'), true);
  assert.equal(match('Sfogo settimanale', 'MEGATHREAD'), true);
  // Match flair esatto: varianti non elencate non matchano.
  assert.equal(match('Sfogo settimanale', 'MegaThread Sfogo'), false);
  assert.equal(match('Sfogo settimanale', 'MeGaThReAd'), false);
  assert.equal(match('[MegaThread] - Sfogo del mercoledì'), true);
  assert.equal(match('Post normale', 'Aiuto'), false);
  assert.equal(match('Post normale', 'Aiuto', true), true);
});

test('sticky archiver: lock a unpin, unlock a re-pin, mai a freddo', () => {
  const now = 100 * 86_400_000;
  const base = {
    matches: true,
    unlockWhenPinned: true,
    createdAtMs: now - 30 * 86_400_000,
    nowMs: now,
    maxAgeDays: 0,
  };
  // Ancora pinnato: niente, anche se vecchio (niente età di default).
  assert.equal(
    archiverDecision({ ...base, currentlyPinned: true, trackedState: 'pinned', locked: false }).action,
    'none'
  );
  // Non più pinnato dopo essere stato visto pinnato: archivia.
  assert.equal(
    archiverDecision({ ...base, currentlyPinned: false, trackedState: 'pinned', locked: false }).action,
    'archive'
  );
  // Mai visto pinnato: niente lock a freddo su vecchi megathread.
  assert.equal(
    archiverDecision({ ...base, currentlyPinned: false, trackedState: undefined, locked: false }).action,
    'none'
  );
  // Già bloccato: niente.
  assert.equal(
    archiverDecision({ ...base, currentlyPinned: false, trackedState: 'pinned', locked: true }).action,
    'none'
  );
  // Tornato pinnato dopo archiviazione: sblocca.
  assert.equal(
    archiverDecision({ ...base, currentlyPinned: true, trackedState: 'archived', locked: true }).action,
    'unlock'
  );
  // unlockWhenPinned OFF: resta bloccato.
  assert.equal(
    archiverDecision({ ...base, currentlyPinned: true, trackedState: 'archived', locked: true, unlockWhenPinned: false }).action,
    'none'
  );
  // Non corrispondente: niente lock a unpin.
  assert.equal(
    archiverDecision({ ...base, matches: false, currentlyPinned: false, trackedState: 'pinned', locked: false }).action,
    'none'
  );
  // Opzione età aggiuntiva (solo se attivata): archivia anche da pinnato.
  assert.equal(
    archiverDecision({ ...base, currentlyPinned: true, trackedState: 'pinned', locked: false, maxAgeDays: 7 }).action,
    'archive'
  );
});

test('admin tattler: rilevamento admin vs mod/bot/automod', () => {
  const mods = new Set(['mod1', 'altromod']);
  const base = { moderatorNames: mods, appSlug: 'botolabot' };
  assert.equal(
    isAdminAction({ ...base, action: 'removelink', moderatorName: 'adminreddit' }).isAdmin,
    true
  );
  assert.equal(
    isAdminAction({ ...base, action: 'removelink', moderatorName: 'mod1' }).isAdmin,
    false
  );
  assert.equal(
    isAdminAction({ ...base, action: 'removelink', moderatorName: 'AutoModerator' }).isAdmin,
    false
  );
  assert.equal(
    isAdminAction({ ...base, action: 'removelink', moderatorName: 'botolabot' }).isAdmin,
    false
  );
  assert.equal(
    isAdminAction({ ...base, action: 'editsettings', moderatorName: 'adminreddit' }).isAdmin,
    false
  );
  // Senza lista mod: niente falsi positivi.
  assert.equal(
    isAdminAction({ action: 'removelink', moderatorName: 'chiunque', moderatorNames: new Set(), appSlug: 'botolabot' }).isAdmin,
    false
  );
});

test('protect mod removals: finestra temporale', () => {
  const now = 50 * 86_400_000;
  assert.equal(
    protectDecision({ modRemovedAtMs: now - 86_400_000, nowMs: now, windowDays: 30, protectEnabled: true }),
    true
  );
  assert.equal(
    protectDecision({ modRemovedAtMs: now - 31 * 86_400_000, nowMs: now, windowDays: 30, protectEnabled: true }),
    false
  );
  assert.equal(
    protectDecision({ modRemovedAtMs: undefined, nowMs: now, windowDays: 30, protectEnabled: true }),
    false
  );
  assert.equal(
    protectDecision({ modRemovedAtMs: now, nowMs: now, windowDays: 30, protectEnabled: false }),
    false
  );
});

test('abuse: mod che agisce sul proprio contenuto', () => {
  assert.equal(
    abuseDecision({ action: 'approvelink', moderatorName: 'mod1', targetAuthorName: 'mod1' }),
    true
  );
  assert.equal(
    abuseDecision({ action: 'approvelink', moderatorName: 'mod1', targetAuthorName: 'altro' }),
    false
  );
});

test('comment mop: selezione con skip e limite lotto', () => {
  const candidates = [
    { id: 't1_1', distinguished: false, removed: false, locked: false },
    { id: 't1_2', distinguished: true, removed: false, locked: false },
    { id: 't1_3', distinguished: false, removed: true, locked: true },
    { id: 't1_4', distinguished: false, removed: true, locked: false },
    { id: 't1_5', author: 'ModUno', distinguished: false, removed: false, locked: false },
  ];
  const selection = mopSelect(candidates, {
    moderatorNames: new Set(['moduno']),
    skipDistinguished: true,
    skipAlreadyActioned: true,
    maxComments: 200,
  });
  assert.deepEqual(selection.toLock, ['t1_1', 't1_4']);
  assert.equal(selection.skipped, 3);
  assert.equal(selection.truncated, false);

  const limited = mopSelect(candidates, {
    skipDistinguished: false,
    skipAlreadyActioned: false,
    maxComments: 1,
  });
  assert.deepEqual(limited.toLock, ['t1_1']);
  assert.equal(limited.truncated, true);
});

test('testo rimozione: header/footer esatti recuperati, placeholder {{}}', () => {
  const text = buildRemovalText({
    header: DEFAULT_REMOVAL_HEADER,
    reason: 'Spam / autopromozione.',
    footer: DEFAULT_REMOVAL_FOOTER,
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink: 'https://www.reddit.com/r/VintedItalia/comments/x',
    kind: 'post',
  });
  assert.equal(
    text,
    [
      'Ciao mario, grazie per aver partecipato a r/VintedItalia. Il tuo post è stato rimosso per questo motivo:',
      'Spam / autopromozione.',
      '*Ti invitiamo a leggere le nostre [Regole](/r/VintedItalia/about/rules) prima di partecipare.* ^([Come trovare le regole del sub](https://www.reddit.com/r/LearnToReddit/s/a1LUpFMHWM).)',
    ].join('\n\n')
  );
  // Niente typo "^" finale del FooterExisting.
  assert.equal(text.endsWith('^'), false);
  // kind commento + placeholder singoli legacy ancora supportati.
  const commentText = buildRemovalText({
    header: DEFAULT_REMOVAL_HEADER,
    reason: 'Motivo {permalink}',
    footer: '',
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink: 'https://example.test/p',
    kind: 'commento',
  });
  assert.ok(commentText.includes('Il tuo commento è stato rimosso'));
  assert.ok(commentText.includes('Motivo https://example.test/p'));
});

test('rimozione con doppio motivo: motivi nativi, testo libero, fallback Nessuno', () => {
  const native = [
    { id: 'r1', title: 'Spam', message: 'Niente spam, {{author}}.' },
    { id: 'r2', title: 'Off-topic', message: 'Fuori tema.' },
  ];
  assert.deepEqual(
    resolveRemovalReason({ freeText: '', selectedReasonId: 'r1', nativeReasons: native, fallback: 'Nessuno' }),
    { reason: 'Niente spam, {{author}}.', source: 'native', title: 'Spam' }
  );
  assert.equal(
    resolveRemovalReason({ freeText: 'Motivo mio', selectedReasonId: 'r1', nativeReasons: native, fallback: 'Nessuno' }).source,
    'free-text'
  );
  assert.deepEqual(
    resolveRemovalReason({ freeText: '  ', selectedReasonId: '', nativeReasons: native, fallback: 'Nessuno' }),
    { reason: 'Nessuno', source: 'fallback' }
  );
  assert.equal(
    resolveRemovalReason({ freeText: '', selectedReasonId: 'inesistente', nativeReasons: native, fallback: 'Nessuno' }).reason,
    'Nessuno'
  );
});

test('discord: validazione webhook, embed clamp, niente ping default', () => {
  assert.equal(
    isDiscordWebhookUrl('https://discord.com/api/webhooks/123456/abc-DEF_123'),
    true
  );
  assert.equal(
    isDiscordWebhookUrl('https://discordapp.com/api/webhooks/123456/abc'),
    false
  );
  assert.equal(isDiscordWebhookUrl('https://example.com/api/webhooks/1/x'), false);
  assert.equal(isDiscordWebhookUrl('non un url'), false);

  const embed = buildEmbed({
    title: 'x'.repeat(300),
    description: 'y'.repeat(5000),
    url: 'https://www.reddit.com/r/VintedItalia',
    color: 0xff0000,
    fields: [{ name: 'Campo', value: 'z'.repeat(2000) }],
    now: new Date('2026-12-16T20:00:00Z'),
  });
  assert.equal(embed.title.length, 256);
  assert.equal(embed.description?.length, 4096);
  assert.equal(embed.fields?.[0]?.value.length, 1024);
  assert.equal(embed.timestamp, '2026-12-16T20:00:00.000Z');

  const noPing = buildDiscordPayload({ embed, pingText: '' });
  assert.deepEqual(noPing['allowed_mentions'], { parse: [] });
  assert.equal('content' in noPing, false);
  const ping = buildDiscordPayload({ embed, pingText: '<@&123>' });
  assert.equal(ping['content'], '<@&123>');
  assert.deepEqual(ping['allowed_mentions'], { parse: ['users', 'roles'] });
});

test('rimozione con doppio motivo multi: composizione, {reasons}/{count}, pluralizzazione', () => {
  const base = {
    header: 'Header {{author}}',
    footer: 'Footer',
    multiHeader: 'Rimosso per {count} reason(s), {author}:',
    multiFooter: 'Fine {subreddit} {link}',
    existingHeader: '',
    existingFooter: '',
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink: 'https://www.reddit.com/r/VintedItalia/comments/x',
    kind: 'post',
  };
  assert.equal(buildRapidRemovalMessage({ ...base, reasons: [] }), '');
  assert.equal(
    buildRapidRemovalMessage({ ...base, reasons: ['Spam.'] }),
    'Header mario\n\n---\n\nSpam.\n\n---\n\nFooter\n\n---\n\n' +
      '[Post Link](https://www.reddit.com/r/VintedItalia/comments/x)'
  );
  // Senza {reasons} in header/footer: motivi numerati con separatori.
  assert.equal(
    buildRapidRemovalMessage({ ...base, reasons: ['Spam.', 'Off-topic.'] }),
    'Rimosso per 2 reasons, mario:\n\n---\n\n**1**: Spam.\n\n---\n\n' +
      '**2**: Off-topic.\n\n---\n\n' +
      'Fine VintedItalia https://www.reddit.com/r/VintedItalia/comments/x' +
      '\n\n---\n\n[Post Link](https://www.reddit.com/r/VintedItalia/comments/x)'
  );
  // Con {reasons} nel footer: niente elenco duplicato.
  const withPlaceholder = buildRapidRemovalMessage({
    ...base,
    multiHeader: 'Motivi:',
    multiFooter: '{reasons}\n\nFine',
    reasons: ['A', 'B', 'C'],
  });
  assert.equal(
    withPlaceholder,
    'Motivi:\n\n---\n\n**1**: A\n\n---\n\n**2**: B\n\n---\n\n**3**: C\n\nFine' +
      '\n\n---\n\n[Post Link](https://www.reddit.com/r/VintedItalia/comments/x)'
  );
  // Pluralizzazione singolare e segnaposto {url}/{kind}.
  const values = {
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink: 'https://example.test/p',
    kind: 'commento',
  };
  assert.equal(
    expandRemovalTemplate('{count} reason(s) per {kind}: {url}', values, { count: '1' }),
    '1 reason per commento: https://example.test/p'
  );
  assert.equal(
    expandRemovalTemplate('{count} reason(s)', values, { count: '3' }),
    '3 reasons'
  );
});

test('rimozione con doppio motivo: formato esatto 3 motivi, singolo, link finale', () => {
  const permalink = 'https://www.reddit.com/r/VintedItalia/comments/abc/titolo/';
  const base = {
    header: DEFAULT_REMOVAL_HEADER,
    footer: DEFAULT_REMOVAL_FOOTER,
    multiHeader: DEFAULT_REMOVAL_MULTI_HEADER,
    multiFooter: DEFAULT_REMOVAL_MULTI_FOOTER,
    existingHeader: '',
    existingFooter: DEFAULT_REMOVAL_EXISTING_FOOTER,
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink,
    kind: 'post',
  };
  assert.equal(
    buildRapidRemovalMessage({
      ...base,
      reasons: ['MESSAGGIO MOTIVO 1', 'MESSAGGIO MOTIVO 2', 'MESSAGGIO MOTIVO 3'],
    }),
    [
      'Grazie per il tuo contributo su /r/VintedItalia!',
      '',
      'Il tuo contenuto è stato rimosso a causa di **3** violazione/i delle regole della community:',
      '',
      '---',
      '',
      '**1**: MESSAGGIO MOTIVO 1',
      '',
      '---',
      '',
      '**2**: MESSAGGIO MOTIVO 2',
      '',
      '---',
      '',
      '**3**: MESSAGGIO MOTIVO 3',
      '',
      '---',
      '',
      '*Ti invitiamo a leggere le nostre [Regole](/r/VintedItalia/about/rules) prima di partecipare.* ^([Come trovare le regole del sub](https://www.reddit.com/r/LearnToReddit/s/a1LUpFMHWM).)',
      '',
      '---',
      '',
      `[Post Link](${permalink})`,
    ].join('\n')
  );
  // Singolo motivo su commento: stesso schema senza numerazione,
  // link finale Comment Link.
  const single = buildRapidRemovalMessage({
    ...base,
    kind: 'commento',
    reasons: ['MESSAGGIO MOTIVO 1'],
  });
  assert.ok(single.includes('\n\n---\n\nMESSAGGIO MOTIVO 1\n\n---\n\n'));
  assert.ok(!single.includes('**1**:'));
  assert.ok(single.endsWith(`---\n\n[Comment Link](${permalink})`));
  // Link finale già nel footer: non duplicato.
  const withLink = buildRapidRemovalMessage({
    ...base,
    multiFooter: `Fine\n\n[Post Link](${permalink})`,
    reasons: ['A', 'B'],
  });
  assert.equal(withLink.split('[Post Link]').length - 1, 1);
  // Footer noto attuale e precedente, con ^ finale, tolti dai motivi.
  const values = {
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink,
    kind: 'post',
  };
  const newFooter =
    '*Ti invitiamo a leggere le nostre [Regole](/r/VintedItalia/about/rules) prima di partecipare.* ^([Come trovare le regole del sub](https://www.reddit.com/r/LearnToReddit/s/a1LUpFMHWM).)^';
  const oldFooter =
    '*Ti invitiamo a leggere le nostre [Regole](/r/VintedItalia/about/rules) prima di partecipare.* ^([Come contestare una rimozione?](https://www.reddit.com/r/VintedItalia/wiki/index/modmail#wiki_come_contestare_una_rimozione.3F).)^';
  assert.equal(
    stripExistingHeaderFooter(`Spam.\n\n---\n\n${newFooter}`, '', '', values),
    'Spam.'
  );
  assert.equal(
    stripExistingHeaderFooter(
      `Spam.\n\n${oldFooter}\n\n---\n\n[Post Link](${permalink})`,
      '',
      '',
      values
    ),
    'Spam.'
  );
});

test('rimozione con doppio motivo multi: filtro header/footer esistenti dai motivi', () => {
  const values = {
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink: 'https://example.test/p',
    kind: 'post',
  };
  const existingFooter = 'Leggi le regole di r/{subreddit}.^';
  assert.equal(
    stripExistingHeaderFooter(
      'Niente spam.\n\nLeggi le regole di r/VintedItalia.^',
      '',
      existingFooter,
      values
    ),
    'Niente spam.'
  );
  // Confronto letterale (segnaposto non espanso nel motivo).
  assert.equal(
    stripExistingHeaderFooter(
      'Niente spam. Leggi le regole di r/{subreddit}.^',
      '',
      existingFooter,
      values
    ),
    'Niente spam.'
  );
  // Case-sensitive: variante diversa non viene toccata.
  assert.equal(
    stripExistingHeaderFooter(
      'Niente spam. leggi le regole di r/VintedItalia.^',
      '',
      existingFooter,
      values
    ),
    'Niente spam. leggi le regole di r/VintedItalia.^'
  );
  assert.equal(
    stripExistingHeaderFooter('Ciao mario!\n\nSpam.', 'Ciao {author}!', '', values),
    'Spam.'
  );
  // Il filtro si applica anche nella composizione multi-motivo.
  const composed = buildRapidRemovalMessage({
    reasons: ['Spam.\n\nLeggi le regole di r/VintedItalia.^', 'Off-topic.'],
    header: 'H',
    footer: 'F',
    multiHeader: 'Multi {count}:',
    multiFooter: 'Fine',
    existingHeader: '',
    existingFooter,
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink: 'https://example.test/p',
    kind: 'post',
  });
  assert.equal(
    composed,
    'Multi 2:\n\n---\n\n**1**: Spam.\n\n---\n\n**2**: Off-topic.' +
      '\n\n---\n\nFine\n\n---\n\n[Post Link](https://example.test/p)'
  );
});

test('rimozione con doppio motivo: priorità default lock edit > preferenze > settings', () => {
  const settings = {
    lockRemovedPost: false,
    lockRemovedComment: true,
    lockReasonComment: true,
  };
  // Solo settings: post OFF, commento ON, commento motivo ON.
  assert.deepEqual(
    resolveRapidRemoverDefaults({ isPost: true, settings }),
    { lockTarget: false, lockReasonComment: true, stickyReasonComment: true, distinguishReasonComment: true, addModNote: false, editBeforeAdding: false, asSpam: false }
  );
  assert.equal(
    resolveRapidRemoverDefaults({ isPost: false, settings }).lockTarget,
    true
  );
  // Preferenze personali sopra le settings.
  const prefs = {
    lockRemovedPost: true,
    lockRemovedComment: false,
    lockReasonComment: false,
    editBeforeAdding: true,
  };
  assert.deepEqual(
    resolveRapidRemoverDefaults({ isPost: true, settings, preferences: prefs }),
    { lockTarget: true, lockReasonComment: false, stickyReasonComment: true, distinguishReasonComment: true, addModNote: false, editBeforeAdding: true, asSpam: false }
  );
  assert.equal(
    resolveRapidRemoverDefaults({ isPost: false, settings, preferences: prefs })
      .lockTarget,
    false
  );
  // Override form di modifica sopra tutto.
  assert.deepEqual(
    resolveRapidRemoverDefaults({
      isPost: true,
      settings,
      preferences: prefs,
      editOverrides: { lockTarget: false, lockReasonComment: true },
    }),
    { lockTarget: false, lockReasonComment: true, stickyReasonComment: true, distinguishReasonComment: true, addModNote: false, editBeforeAdding: true, asSpam: false }
  );
});

test('riepilogo autore: soglie oltre, account nuovo, karma, social', () => {
  const now = 1_000 * 86_400_000;
  const summary = formatAuthorSummary(
    {
      username: 'mario',
      createdAtMs: now - 10 * 86_400_000,
      linkKarma: -5,
      commentKarma: 100,
      removals: 2,
      bans: 1,
      mutes: 1,
      socialDomains: ['onlyfans.com', 'instagram.com'],
      modNotes: ['Già avvisato'],
    },
    { removals: 1, bans: 1, mutes: 0 },
    ['onlyfans.com'],
    now
  );
  assert.ok(summary.includes('u/mario'));
  assert.ok(summary.includes('account: 10 giorni ⚠️'));
  assert.ok(summary.includes('karma post -5 · commenti 100 ⚠️'));
  // Oltre la soglia: rimozioni 2>1 ⚠️, ban 1 non >1, mute 1>0 ⚠️.
  assert.ok(summary.includes('rimozioni recenti 2 ⚠️ · ban 1 · mute 1 ⚠️'));
  assert.ok(summary.includes('onlyfans.com ⚠️'));
  assert.ok(summary.includes('instagram.com'));
  assert.ok(summary.includes('Ultima mod note: Già avvisato'));
});

test('rimozione con doppio motivo: titolo/corpo separati, nuovi default, guardia mod, nota mod', () => {
  const base = {
    header: 'Header {{author}}',
    footer: 'Footer',
    multiHeader: 'Rimosso per {count} motivi, {author}:',
    multiFooter: 'Fine {subreddit}',
    existingHeader: '',
    existingFooter: '',
    subreddit: 'VintedItalia',
    username: 'mario',
    permalink: 'https://www.reddit.com/r/VintedItalia/comments/x',
    kind: 'commento',
  };
  const single = buildRapidRemovalMessageParts({ ...base, reasons: ['Spam.'] });
  assert.deepEqual(single, {
    title: 'Header mario',
    body:
      '---\n\nSpam.\n\n---\n\nFooter\n\n---\n\n' +
      '[Comment Link](https://www.reddit.com/r/VintedItalia/comments/x)',
    message:
      'Header mario\n\n---\n\nSpam.\n\n---\n\nFooter\n\n---\n\n' +
      '[Comment Link](https://www.reddit.com/r/VintedItalia/comments/x)',
  });
  const multi = buildRapidRemovalMessageParts({
    ...base,
    reasons: ['Spam.', 'Off-topic.'],
  });
  assert.equal(multi.title, 'Rimosso per 2 motivi, mario:');
  assert.equal(
    multi.body,
    '---\n\n**1**: Spam.\n\n---\n\n**2**: Off-topic.\n\n---\n\n' +
      'Fine VintedItalia\n\n---\n\n' +
      '[Comment Link](https://www.reddit.com/r/VintedItalia/comments/x)'
  );
  assert.equal(multi.message, composeRapidRemovalMessage(multi.title, multi.body));
  assert.deepEqual(buildRapidRemovalMessageParts({ ...base, reasons: [] }), {
    title: '',
    body: '',
    message: '',
  });
  // Titolo vuoto modificato dal mod: resta solo il corpo.
  assert.equal(composeRapidRemovalMessage('', 'Solo corpo'), 'Solo corpo');
  assert.equal(composeRapidRemovalMessage('Solo titolo', ''), 'Solo titolo');

  const settings = {
    lockRemovedPost: false,
    lockRemovedComment: true,
    lockReasonComment: true,
    addModNoteDefault: true,
  };
  // Default sub per la nota mod, sticky/distinguish ON di default.
  const fromSettings = resolveRapidRemoverDefaults({ isPost: false, settings });
  assert.equal(fromSettings.addModNote, true);
  assert.equal(fromSettings.stickyReasonComment, true);
  assert.equal(fromSettings.distinguishReasonComment, true);
  // Preferenze personali sopra settings, override edit sopra tutto.
  const resolved = resolveRapidRemoverDefaults({
    isPost: false,
    settings,
    preferences: {
      stickyReasonComment: false,
      distinguishReasonComment: false,
      addModNote: false,
    },
    editOverrides: { stickyReasonComment: true, addModNote: true },
  });
  assert.equal(resolved.stickyReasonComment, true);
  assert.equal(resolved.distinguishReasonComment, false);
  assert.equal(resolved.addModNote, true);

  // Guardia applicata solo al submit: il form si apre anche su
  // contenuti propri/di moderatori, poi il submit viene rifiutato.
  const mods = new Set(['mod1', 'disegual']);
  assert.equal(
    rapidRemovalBlockReason({ author: 'Disegual', currentUsername: 'disegual', moderatorNames: mods }),
    'own'
  );
  assert.equal(
    rapidRemovalBlockReason({ author: 'mod1', currentUsername: 'disegual', moderatorNames: mods }),
    'moderator'
  );
  assert.equal(
    rapidRemovalBlockReason({ author: 'mario', currentUsername: 'disegual', moderatorNames: mods }),
    undefined
  );
  assert.equal(
    rapidRemovalBlockReason({ author: '[deleted]', currentUsername: 'disegual', moderatorNames: mods }),
    undefined
  );

  const note = buildRapidModNoteText({
    titles: ['Spam', 'Off-topic'],
    kind: 'commento',
    permalink: 'https://www.reddit.com/r/VintedItalia/comments/x',
  });
  assert.ok(note.includes('Spam; Off-topic'));
  assert.ok(note.length <= 250);
});

test('commenti in evidenza: più autori, duplicati, limite, rimozione', () => {
  const entry = (id: string, author: string, note?: string) => ({
    commentId: id,
    author,
    body: `Testo di ${author}\nseconda riga`,
    permalink: `https://www.reddit.com/r/VintedItalia/comments/p/x/${id}/`,
    ...(note ? { note } : {}),
    addedBy: 'mod1',
    addedAt: '2026-12-22T14:00:00.000Z',
  });
  let result = addSpotlightEntry([], entry('t1_a', 'mario', 'Da leggere'), 2);
  assert.equal(result.status, 'added');
  result = addSpotlightEntry(result.entries, entry('t1_b', 'luisa'), 2);
  assert.equal(result.status, 'added');
  assert.equal(result.entries.length, 2);
  // Duplicato: niente doppioni, anche di un altro mod.
  const dup = addSpotlightEntry(result.entries, entry('t1_a', 'mario'), 2);
  assert.equal(dup.status, 'duplicate');
  assert.equal(dup.entries.length, 2);
  // Limite per post.
  const over = addSpotlightEntry(result.entries, entry('t1_c', 'paolo'), 2);
  assert.equal(over.status, 'max');
  assert.equal(over.entries.length, 2);

  // Formato esatto: niente titolo, niente separatori, blocchi
  // separati da riga vuota.
  const text = buildSpotlightText({
    entries: result.entries,
    subreddit: 'VintedItalia',
    showAuthor: true,
  });
  assert.equal(
    text,
    '*Nota dei moderatori: Da leggere*\n' +
      '\n' +
      'I moderatori hanno pinnato un [commento](https://www.reddit.com/r/VintedItalia/comments/p/x/t1_a/) di [u/mario](/user/mario/):\n' +
      '\n' +
      '> Testo di mario\n' +
      '> seconda riga\n' +
      '\n' +
      'I moderatori hanno pinnato un [commento](https://www.reddit.com/r/VintedItalia/comments/p/x/t1_b/) di [u/luisa](/user/luisa/):\n' +
      '\n' +
      '> Testo di luisa\n' +
      '> seconda riga'
  );
  assert.ok(!text.includes('---'));
  assert.ok(!text.includes('**'));

  // Header/footer configurati restano in cima/fondo con placeholder.
  const hidden = buildSpotlightText({
    entries: result.entries,
    subreddit: 'VintedItalia',
    showAuthor: false,
  });
  assert.ok(!hidden.includes('u/mario'));
  assert.ok(
    hidden.startsWith(
      '*Nota dei moderatori: Da leggere*\n\nI moderatori hanno pinnato un [commento](https://www.reddit.com/r/VintedItalia/comments/p/x/t1_a/):\n\n> Testo di mario'
    )
  );

  const removed = removeSpotlightEntry(result.entries, 't1_a');
  assert.equal(removed.removed, true);
  assert.deepEqual(
    removed.entries.map((item) => item.commentId),
    ['t1_b']
  );
  assert.equal(removeSpotlightEntry(removed.entries, 't1_zzz').removed, false);
  // Ultimo blocco rimosso = lista vuota (lo sticky viene cancellato).
  assert.equal(removeSpotlightEntry(removed.entries, 't1_b').entries.length, 0);
});

test('commenti in evidenza: domini bloccati', () => {
  const list = 'vinted.';
  // Colpisce il dominio registrabile Vinted con qualsiasi TLD.
  assert.equal(containsBlockedDomain('vedi vinted.it/items/1', list), true);
  assert.equal(containsBlockedDomain('https://www.vinted.com/items/1', list), true);
  assert.equal(containsBlockedDomain('HTTPS://WWW.VINTED.COM/Items/1', list), true);
  assert.equal(containsBlockedDomain('vinted.co.uk/items/1', list), true);
  assert.equal(containsBlockedDomain('sub.vinted.it/x', list), true);
  assert.equal(
    containsBlockedDomain('[articolo](https://vinted.fr/items/1)', list),
    true
  );
  assert.equal(containsBlockedDomain('vai su Vinted.IT. Grazie', list), true);
  // Non colpisce parola nuda né domini simili.
  assert.equal(containsBlockedDomain('lo vendo su vinted, scrivimi', list), false);
  assert.equal(containsBlockedDomain('notvinted.it/items/1', list), false);
  assert.equal(containsBlockedDomain('vinted-fake.com/items/1', list), false);
  assert.equal(containsBlockedDomain('vinted.evil.com/items/1', list), false);
  assert.equal(containsBlockedDomain('vinted.it.evil.com/items/1', list), false);
  assert.equal(containsBlockedDomain('nessun link qui', list), false);
  // Lista vuota = nessun blocco.
  assert.equal(containsBlockedDomain('vinted.it/items/1', ''), false);
  assert.equal(containsBlockedDomain('vinted.it/items/1', ' , '), false);
  // Domini multipli e dominio completo con sottodomini.
  assert.equal(
    containsBlockedDomain('link onlyfans.com/x', 'vinted., onlyfans.com'),
    true
  );
  assert.equal(
    containsBlockedDomain('link www.onlyfans.com/x', 'onlyfans.com'),
    true
  );
  assert.equal(
    containsBlockedDomain('link notonlyfans.com/x', 'onlyfans.com'),
    false
  );
  assert.equal(
    containsBlockedDomain('link example.org/x', ['vinted.', 'example.org']),
    true
  );
});

test('commenti in evidenza: rimozione e sticky orfano', () => {
  const entry = {
    commentId: 't1_a',
    author: 'mario',
    body: 'Testo',
    permalink: 'https://www.reddit.com/r/x/comments/p/y/t1_a/',
    addedBy: 'mod1',
    addedAt: '2026-12-22T14:00:00.000Z',
  };
  // In lista: rimozione normale del blocco.
  assert.equal(spotlightRemovalKind([entry], 't1_sticky', 't1_a'), 'entry');
  // Non in lista, altri blocchi presenti: niente da fare per lui.
  assert.equal(spotlightRemovalKind([entry], 't1_sticky', 't1_b'), 'none');
  // Lista vuota ma sticky rimasto (delete fallito/in ritardo):
  // la rimozione deve ripulire lo sticky, anche dal commento ex-blocco
  // o dallo sticky stesso.
  assert.equal(spotlightRemovalKind([], 't1_sticky', 't1_a'), 'orphan-sticky');
  assert.equal(
    spotlightRemovalKind([], 't1_sticky', 't1_sticky'),
    'orphan-sticky'
  );
  // Lista vuota e nessuno sticky: davvero niente in evidenza.
  assert.equal(spotlightRemovalKind([], undefined, 't1_a'), 'none');

  assert.equal(isCommentGone({ removed: true }), true);
  assert.equal(isCommentGone({ spam: true }), true);
  assert.equal(isCommentGone({ authorName: '[deleted]', body: 'x' }), true);
  assert.equal(isCommentGone({ authorName: 'bot', body: '[deleted]' }), true);
  assert.equal(isCommentGone({ authorName: 'bot', body: '[removed]' }), true);
  assert.equal(
    isCommentGone({ authorName: 'bot', body: 'I moderatori hanno pinnato…' }),
    false
  );
});

test('form: fallback valori tecnici disabled da stato salvato', () => {
  const stored = {
    targetId: 't1_abc',
    postId: 't3_xyz',
    author: 'mario',
    reasonIds: '["r1"]',
  };
  const keys = ['targetId', 'postId', 'author', 'permalink', 'reasonIds'];
  // Payload senza campi disabled: tutto recuperato dallo stato salvato.
  const merged = mergeTechnicalValues({ confirm: true }, stored, keys);
  assert.equal(merged['targetId'], 't1_abc');
  assert.equal(merged['postId'], 't3_xyz');
  assert.equal(merged['author'], 'mario');
  assert.equal(merged['reasonIds'], '["r1"]');
  assert.equal(merged['confirm'], true);
  // Valori presenti nel payload vincono sullo stato salvato.
  const present = mergeTechnicalValues(
    { targetId: 't1_altro', author: '  ' },
    stored,
    keys
  );
  assert.equal(present['targetId'], 't1_altro');
  // Vuoto/spazi = mancante: recuperato.
  assert.equal(present['author'], 'mario');
  // Chiave assente anche nello stato: resta assente.
  assert.equal(merged['permalink'], undefined);
});

test('filterSavedResponses: vuoto = tutte, filtro case-sensitive sul titolo', () => {
  const reasons = [
    { id: '1', title: 'App ritardi', message: 'a' },
    { id: '2', title: 'app altro', message: 'b' },
    { id: '3', title: 'Spam', message: 'c' },
  ];
  assert.equal(filterSavedResponses(reasons, '').length, 3);
  assert.deepEqual(filterSavedResponses(reasons, 'App').map((r) => r.id), ['1']);
  assert.deepEqual(filterSavedResponses(reasons, 'Spam, App').map((r) => r.id), ['1', '3']);
});

test('parseSavedResponseTemplates: blocchi titolo/testo separati da ---', () => {
  const parsed = parseSavedResponseTemplates(
    'Ritardi spedizioni\nCiao {author}, controlla il tracking.\n---\nSolo titolo\n---\nTruffe\nRiga 1\nRiga 2'
  );
  assert.deepEqual(parsed.map((t) => t.title), ['Ritardi spedizioni', 'Truffe']);
  assert.equal(parsed[1]?.message, 'Riga 1\nRiga 2');
  assert.deepEqual(parseSavedResponseTemplates(''), []);
});

