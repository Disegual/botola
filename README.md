# BoToLa — moderation bot for r/VintedItalia

BoToLa is a Devvit moderation app for the r/VintedItalia community. It brings Discord notifications, Admin action alerts, manual moderator actions, and content automations into one app. Every module is **off by default**, and moderators configure the app in its subreddit settings.

## Features

### Discord notifications

One notification queue sends moderation events to moderator-configured Discord webhooks, with a separate webhook for each feed:

- new public posts
- removals
- reports
- edits
- mod log actions
- moderator activity
- possible moderator abuse
- modmail

Embeds do not ping anyone by default; a ping is included only when moderators configure ping text. Failed deliveries are retried with backoff, duplicate events are deduplicated, and an empty webhook disables its feed.

### Admin action alerts

BoToLa can alert moderators by modmail and/or Discord when a Reddit Admin acts on content in the subreddit. Alerts can include the original text from a short-lived content cache and a running count of Admin actions per user. Moderators can also enable a moderator note and a safeguard that re-removes content when an Admin re-approves a moderator removal within a configurable window.

### Content automations

- **Lock removed content** — locks removed, spam-filtered, or deleted posts; unlocks posts approved again; locks removed comments.
- **Suggested comment sort** — applies a suggested comment sort to new posts, Q&A / Live by default, with an optional flair filter.
- **Pinned megathread archiver** — locks matching pinned megathreads after they are unpinned and can unlock them if pinned again.
- **Priority reports** — matches configurable keywords in report reasons and alerts moderators by modmail and/or Discord, with deduplication and cooldown.

### Manual moderator actions

Moderator-only menu actions use confirmation forms:

- **Comment Mop** — bulk-locks comments only (no removal, ban, or user purge) under a post or comment, in batches, with a final modmail report. Distinguished comments and comments that are already removed and locked are always skipped; this cannot be disabled.
- **Saved response without removal** — moderator menu actions **Commenta risposta salvata…** and **Messaggia risposta salvata…** on posts/comments reply with one of the saved response templates defined in the bot settings (`savedResponseTemplates`) without removing the content; native removal reasons are deliberately excluded from this feature. The text can be edited before sending (placeholders `{author}`, `{subreddit}`, `{kind}`, `{link}`/`{url}`, `{count}` and `{{macro}}` forms are expanded); comments are distinguished with optional pin (posts) and lock, messages go to the author only as subreddit modmail, never as a bot-account DM. A case-sensitive title-keyword filter can limit which saved responses are offered. **Crea post team mod…** (subreddit menu) publishes a distinguished text post from the bot account with optional pin/lock. **Cancella contenuto bot…** (post/comment moderator menu) truly deletes bot-authored content after confirmation; it refuses content not authored by the bot account.
- **Purge user** — moderator menu on a post/comment removes the author's posts and/or comments in this subreddit only, in scheduler batches with a final modmail report; optional spam removal and optional ban (duration in days, 0 = permanent, with reason). Requires typing the username to confirm and refuses moderators.
- **Official moderator reply** — publishes an official moderator comment without removing the content, with optional pin, lock, and distinguish.
- **Remove with multiple reasons** — the moderator picks one or more saved subreddit removal reasons and/or writes a custom reason; the post or comment is removed **only when the form is confirmed** (opening or cancelling the form leaves the content untouched, including cancelling the edit step). The reason is delivered only as a comment (never a DM or modmail), sticky and distinguished by default, optionally locked, with per-removal sticky/distinguish/lock choices. A single reason uses the single header/footer; multiple reasons use the multi header/footer with `{count}`, `{reasons}`, `{author}`, `{subreddit}`, `{kind}`, and `{link}`/`{url}` placeholders. The composed comment follows a fixed layout: header, `---`, the reasons numbered `**1**: …`, `**2**: …` separated by `---` (a single reason is not numbered), `---`, footer, `---`, and a final `[Post Link]`/`[Comment Link]` to the removed content (not duplicated if the footer already contains it); `{reasons}` expands to that numbered, separator-joined list. Pre-existing header/footer text can be stripped from individual reasons before they are combined, including both the current and the previous known footer (with or without a trailing `^`) and an already-appended final link. An optional edit step lets the moderator adjust the message title and body separately, plus the lock/sticky/distinguish choices, before anything is removed or published. An optional native moderator note with the selected reasons can be added to the author (subreddit default plus per-moderator preference). The form shows a compact author summary (account age, karma, recent removals/bans/mutes from the mod log, linked social domains, and the latest native mod note, with ⚠️ flags over configurable thresholds). The form also opens on content written by moderators (including the moderator using the action), author summary included; submitting there is refused with a clear toast and no action, instead of failing silently.

### Highlighted comments

Moderator-only comment menu actions (**Metti in evidenza…** / **Rimuovi dall'evidenza…**) collect multiple comments from multiple people in the same post into one distinguished sticky comment maintained by the bot. Each block reads "I moderatori hanno pinnato un [commento](permalink) di [u/author](/user/author/):" followed by the quoted text (author part omitted when `spotlightShowAuthor` is off), with an optional moderator note above the block, in the order comments were added; blocks are separated by a blank line, with no title or separators by default. Duplicates are rejected and a configurable per-post maximum applies. Removing the last highlighted comment deletes the sticky. If a highlighted comment is edited, its block is updated; if it is deleted, removed, or marked as spam, its block is removed. The sticky can be locked. No post flair is applied. A blocked-domains guard (`spotlightBlockedDomains`, default `vinted.` = the registrable Vinted domain on any TLD, subdomains included; lookalikes such as `notvinted.it` or `vinted.evil.com` do not match) protects the sticky: a comment containing a blocked domain cannot be highlighted (the original is left untouched, the moderator decides), and if a highlighted comment is edited to add a blocked domain, its block is removed from the sticky (deleting the sticky if it was the last block) and the original comment is removed (normal removal, not spam). The same applies when entries are refreshed before applying the sticky. In shadow mode the guard only records what it would do.

### Health check and shadow log

Moderator-only subreddit menu actions show each module mode, the last trigger, and the last error, plus a log of actions that shadow mode would have taken.

## Off, shadow, and live modes

Each module has its own mode:

- **Off** — the module does nothing. This is the default for every module.
- **Shadow** — the module records what it would have done, without visible external action.
- **Live** — the module acts.

A master switch sits above all modules: **Off** stops everything, **Shadow** prevents every module from acting, and **Live** lets each module mode apply. Actions are idempotent, so duplicate trigger deliveries do not cause duplicate actions.

## Moderator menu

| Menu item | Location | Purpose |
| --- | --- | --- |
| Mop commenti… | Post or comment | Bulk-remove and/or lock comments below the selected content. |
| Voce dei mod / risposta ufficiale… | Post or comment | Publish an official moderator comment. |
| Rimuovi con doppio motivo… | Post or comment | Remove content on confirmation and add one or more reasons as a comment (sticky/distinguished by default). |
| Preferenze rimozione con doppio motivo… | Subreddit | Per-moderator lock/sticky/distinguish/mod-note/edit defaults for remove-with-multiple-reasons, plus author-summary cache reset. |
| Metti in evidenza… | Comment | Add this comment to the post's highlighted comments (moderators only). |
| Rimuovi dall'evidenza… | Comment | Remove this comment from the post's highlighted comments (moderators only). |
| Bot health check | Subreddit | Show module modes, last trigger, and last error. |
| Shadow log | Subreddit | Show recent actions recorded in shadow mode. |

Menu actions are moderator-only and moderator permission is checked again on the server.

## Settings

Settings are organized into seven groups with 81 fields. Setting keys are listed so moderators and maintainers can match this document to the app configuration exactly. All module modes default to `off`, and all webhook fields default to empty.

> Discord webhook URLs entered in subreddit settings are visible to anyone who can access the app settings page. Limit access to trusted moderators. Webhooks must use the `https://discord.com/api/webhooks/…` form.

### General

| Setting | Purpose | Default |
| --- | --- | --- |
| `coreMode` | Master switch for every module. | `off` |
| `shadowLogMaxEntries` | Maximum entries kept in the shadow log. | `100` |
| `contentCacheTtlDays` | Days to keep cached public content. | `30` |
| `removedCacheTtlDays` | Days to keep cached removed content for moderator notifications. | `7` |

### Discord notifications

| Setting | Purpose | Default |
| --- | --- | --- |
| `discordFeedsMode` | Mode for all Discord notification feeds. | `off` |
| `webhookPublicNewPosts` | Discord webhook for new public posts. | _(empty)_ |
| `webhookRemovals` | Discord webhook for removals. | _(empty)_ |
| `webhookReports` | Discord webhook for reports. | _(empty)_ |
| `webhookEdits` | Discord webhook for edits. | _(empty)_ |
| `webhookModLog` | Discord webhook for mod log actions. | _(empty)_ |
| `webhookModActivity` | Discord webhook for moderator activity. | _(empty)_ |
| `webhookAbuse` | Discord webhook for possible moderator abuse. | _(empty)_ |
| `webhookModmail` | Discord webhook for modmail. | _(empty)_ |
| `modmailIncludeOutgoing` | Include outgoing moderator modmail messages in the Discord feed. | `true` |
| `modmailIgnoreAuthors` | Comma-separated modmail authors to ignore. | `AutoModerator, modmail-userinfo` |
| `discordPingText` | Optional Discord ping text, for example a role mention. | _(empty)_ |
| `discordIncludeBody` | Include a text preview in Discord embeds. | `true` |
| `discordBodyMaxChars` | Maximum characters in the Discord text preview. | `500` |

### Admin actions

| Setting | Purpose | Default |
| --- | --- | --- |
| `adminTattlerMode` | Mode for Admin action alerts. | `off` |
| `adminTattlerModmail` | Send Admin action alerts by modmail. | `true` |
| `adminTattlerDiscord` | Send Admin action alerts to Discord. | `true` |
| `webhookAdminTattler` | Optional dedicated Discord webhook; empty falls back to the mod log webhook, then the abuse webhook. | _(empty)_ |
| `adminTattlerAddModNote` | Add a moderator note to the affected user. | `true` |
| `adminTattlerProtectModRemovals` | Re-remove content if an Admin re-approves a moderator removal. | `true` |
| `adminTattlerProtectWindowDays` | Protection window in days. | `30` |

### Manual moderator actions

| Setting | Purpose | Default |
| --- | --- | --- |
| `manualActionsMode` | Mode for Comment Mop, official moderator reply, and Remove with multiple reasons. | `off` |
| `purgeMaxItems` | Maximum contents processed per Purge user batch. | `200` |
| `mopMaxComments` | Maximum comments processed per Comment Mop batch. | `200` |
| `voiceDefaultPin` | Default Pin choice for an official moderator reply. | `true` |
| `voiceDefaultLock` | Default Lock choice for an official moderator reply. | `true` |
| `voiceDefaultDistinguish` | Default Distinguish choice for an official moderator reply. | `true` |
| `savedResponseDefaultEdit` | Default Edit-before-sending choice for saved responses. | `true` |
| `savedResponseDefaultPin` | Default Pin choice for saved-response comments. | `true` |
| `savedResponseDefaultLock` | Default Lock choice for saved-response comments. | `true` |
| `savedResponseTitleKeywords` | Comma-separated case-sensitive keywords that must appear in a saved response title for it to be offered; empty shows all. | _(empty)_ |
| `savedResponseTemplates` | Extra saved-response templates defined in settings: blocks separated by a `---` line, first line title, rest message; the only responses offered by the saved-response actions (native removal reasons excluded), subject to the title-keyword filter. | _(empty)_ |
| `savedResponseMessageSubject` | Fixed subject for saved-response messages (not editable in the form); supports `{subreddit}`, `{author}`, `{kind}`, `{link}`. | `Messaggio dai moderatori di r/{subreddit}` |
| `savedResponseDefaultLockOriginal` | Default Lock-original-content choice for saved responses. | `false` |
| `rapidRemoverHeader` | Opening text of the removal message; supports `{{author}}`, `{{subreddit}}`, and `{{kind}}`. | `Ciao {{author}}, grazie per aver partecipato a r/{{subreddit}}. Il tuo {{kind}} è stato rimosso per questo motivo:` |
| `rapidRemoverFooter` | Closing text of the removal message. | `*Ti invitiamo a leggere le nostre [Regole](/r/{subreddit}/about/rules) prima di partecipare.* ^([Come trovare le regole del sub](https://www.reddit.com/r/LearnToReddit/s/a1LUpFMHWM).)` |
| `rapidRemoverStickyComment` | Lock the sticky reason comment by default. | `true` |
| `rapidRemoverLockRemoved` | Lock a removed post by default. | `false` |
| `rapidRemoverLockRemovedComments` | Lock a removed comment by default. | `true` |
| `rapidRemoverUseExistingRemovalReasons` | Offer the subreddit's saved removal reasons in the form. | `true` |
| `rapidRemoverRemovalReasonFallback` | Legacy fallback text; with no reasons selected, no reason comment is published. | `Nessuno` |
| `rapidRemoverMultiHeader` | Opening text when multiple reasons are selected; supports `{count}`, `{reasons}`, `{author}`, `{subreddit}`, `{kind}`, `{link}`, `{url}`, and `{count} reason(s)` pluralization. | `Grazie per il tuo contributo su /r/{subreddit}!\n\nIl tuo contenuto è stato rimosso a causa di **{count}** violazione/i delle regole della community:` |
| `rapidRemoverMultiFooter` | Closing text when multiple reasons are selected. | `*Ti invitiamo a leggere le nostre [Regole](/r/{subreddit}/about/rules) prima di partecipare.* ^([Come trovare le regole del sub](https://www.reddit.com/r/LearnToReddit/s/a1LUpFMHWM).)` |
| `rapidRemoverExistingHeader` | Existing header text stripped from individual reasons before combining multiple reasons. | _(empty)_ |
| `rapidRemoverExistingFooter` | Existing footer text stripped from individual reasons before combining multiple reasons. | `*Ti invitiamo a leggere le nostre [Regole](/r/{subreddit}/about/rules) prima di partecipare.* ^([Come trovare le regole del sub](https://www.reddit.com/r/LearnToReddit/s/a1LUpFMHWM).)^` |
| `rapidRemoverRepeatRemovalsThreshold` | Author summary flags ⚠️ when recent removals exceed this. | `1` |
| `rapidRemoverRepeatBansThreshold` | Author summary flags ⚠️ when recent bans exceed this. | `1` |
| `rapidRemoverRepeatMutesThreshold` | Author summary flags ⚠️ when recent mutes exceed this. | `0` |
| `rapidRemoverFlaggedSocialDomains` | Comma-separated linked social domains flagged ⚠️ in the author summary. | _(empty)_ |
| `rapidRemoverAddModNoteDefault` | Default for adding a native moderator note to the author after a removal with reasons; per-moderator preferences and the form toggle override it. | `false` |

### Highlighted comments

| Setting | Purpose | Default |
| --- | --- | --- |
| `spotlightMode` | Mode for highlighted comments (moderator menu only). | `off` |
| `spotlightMaxComments` | Maximum highlighted comments per post. | `10` |
| `spotlightShowAuthor` | Show the author of each quoted comment. | `true` |
| `spotlightLockSticky` | Lock the highlighted-comments sticky. | `true` |
| `spotlightBlockedDomains` | Comma-separated blocked domains for highlighted comments; `vinted.` matches the registrable Vinted domain on any TLD. Empty disables the guard. | `vinted.` |

### Content

| Setting | Purpose | Default |
| --- | --- | --- |
| `lockRemovedMode` | Mode for locking removed, spam-filtered, and deleted content. | `off` |
| `lockRemovedReadLogs` | Also react to relevant mod log actions. | `true` |
| `lockRemovedPosts` | Lock removed or spam-filtered posts. | `true` |
| `lockDeletedPosts` | Lock deleted posts. | `true` |
| `unlockApprovedPosts` | Unlock a post if it is approved again. | `true` |
| `lockRemovedComments` | Lock removed comments. | `true` |
| `commentSortMode` | Mode for suggested comment sort on new posts. | `off` |
| `commentSortValue` | Suggested comment sort applied to new posts. | `QA` |
| `commentSortFlairFilter` | Only apply the sort when the flair contains this text; empty means all new posts. | _(empty)_ |
| `stickyArchiverMode` | Mode for the pinned megathread archiver. | `off` |
| `stickyFlairText` | Comma-separated exact flair texts that identify a megathread. | `MegaThread, Megathread, megathread, MEGATHREAD` |
| `stickyTitleKeywords` | Comma-separated title keywords that identify a megathread. | `[MegaThread]` |
| `stickyArchiveAllPinnedThreads` | Archive every pinned thread, regardless of flair or title. | `false` |
| `stickyUnlockWhenPinned` | Unlock an archived megathread if it is pinned again. | `true` |
| `stickyMaxAgeDays` | Optional maximum pinned age in days; `0` disables age-based archiving. | `0` |
| `stickyLockOnArchive` | Lock the thread when archiving it. | `true` |
| `stickyUnstickyOnArchive` | Remove the pin/highlight when archiving it. | `false` |

### Priority reports

| Setting | Purpose | Default |
| --- | --- | --- |
| `reportsPrioritizerMode` | Mode for priority report alerts. | `off` |
| `reportsKeywords` | Comma-separated keywords matched against report reasons. | `truffa, truffe, scam, spam, insulti, offese, vietati, phishing, doxxing, dati personali, minacce, molestie, link sospetto, fuori piattaforma, account rubato` |
| `reportsNotifyModmail` | Send priority report alerts by modmail. | `true` |
| `reportsNotifyDiscord` | Send priority report alerts to the Discord reports feed. | `true` |
| `reportsCooldownMinutes` | Cooldown in minutes to suppress duplicate priority alerts. | `60` |

## Fetch Domains

- `discord.com` — the only external domain contacted, used solely to deliver notifications to Discord webhooks configured by the moderators. If no webhook is configured, or the relevant module is off or in shadow mode, no external request is made. No other external domain is contacted, and no credentials, API keys, or cookies are sent.

Notification payloads can include the subreddit name, post or comment author, title, a truncated text preview, permalink, report reasons, and moderation action details. They are sent only to the moderators’ own Discord channels.

## Data handling

BoToLa stores operational state in the app’s Redis storage on Reddit: a short-lived snapshot of public posts and comments (author, title, truncated body, and permalink) for edit notifications and Admin action alerts, idempotency keys, the shadow log, health state, pinned-thread tracking, Comment Mop batch state, per-moderator remove-with-multiple-reasons preferences, highlighted-comment state per post, a short-lived author-summary cache, and the Discord notification queue. Content deleted by its author is purged from the cache immediately. Content removed by moderators or Admins is kept only briefly for moderator notifications and then expires.

See [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).

## Development

```bash
npm install
npm test        # typecheck + lint + unit tests + config check + build
```

Built with Devvit Web (`@devvit/web` 0.15.8), Vite, and ESLint. Unit tests cover the pure logic in `src/core/`. The config check verifies that settings, defaults, and endpoints declared in `devvit.json` match the code and that every module defaults to off.

## Changelog

### Unreleased — after v0.1.5 (2026-12-22, GitHub only, not published on Devvit)

- Saved-response templates now support wiki placeholders: `{wiki:page}` expands to a verified clickable link to that wiki page and `{wiki-links:page}` to a bullet list of links contained in the page (max 20, deduplicated); unknown pages leave the placeholder visible. Templates live on the wiki page `botola/risposte-salvate`: the bot reads them from there on every use, so editing the wiki updates templates automatically, with the Devvit settings field as fallback before the page exists. New subreddit moderator menu **Modifica template risposte…** edits templates from the phone and writes them back to that wiki page, which is created with small grey `^` instruction lines explaining `{author}`, `{subreddit}`, `{kind}`, `{link}`, `{wiki:page}` and `{wiki-links:page}` (instruction lines are ignored by the parser). Default templates include three PROVA test templates and a DAC7 wiki template using `{wiki:dac7}`; `{link}` in the test template is wrapped as `[apri]({link})` for mobile readability.

### v0.1.5 — 2026-12-22

- Saved responses without removal: comment/message moderator menu actions using only the saved response templates defined in the bot settings (native removal reasons excluded), edit-before-sending with placeholder expansion, pin/lock for comments, subreddit-modmail-only delivery for messages (never a bot DM), and a case-sensitive title-keyword filter (settings 77 → 81 fields). Added distinguished mod-team post creation and a moderator-menu delete action for bot-authored content (confirmation required, refuses non-bot content), replacing any reply-command deletion. Highlighted-comment header/footer settings (`spotlightHeader`/`spotlightFooter`) removed; sticky format unchanged.

### v0.1.3 — 2026-12-22

- Removal reason comment aligned to the observed layout: numbered reasons (`**1**: …`) separated by `---` after the header, before the footer, and before an automatic final `[Post Link]`/`[Comment Link]` (single reason: same schema without numbering; final link not duplicated if already in the footer). `{reasons}` expands to the numbered list with separators. Default single and multi footer updated to the rules text with the "Come trovare le regole del sub" link; stripping of pre-existing footers from native reasons recognizes both the new and the previous footer, with or without trailing `^`, plus an already-appended final link.

### v0.1.2 — 2026-12-22

- Remove-with-multiple-reasons guard moved from the menu to submit: the form now opens on own/moderator content too (when the module is not off), author summary included, so the layout can be checked in shadow mode. Submitting in live or shadow is refused with a clear toast and no removal or other action; in shadow the refusal is recorded in the shadow log. The same submit guard covers the edit-before-publishing form.

### v0.1.1 — 2026-12-22

- Remove-with-multiple-reasons form layout aligned to the many-reasons layout: title is "Rimuovi post con motivo/i" or "Rimuovi commento con motivo/i"; the description starts with the truncated post title or comment text, then the author summary line (counts, ⚠️ thresholds, latest mod note). Reason toggles and the custom-reason field (placeholder "Aggiungi un motivo personalizzato…") sit in a "Motivi di rimozione" field group; below it only the essential toggles remain (edit before publishing, add mod note). Lock, spam, sticky, and distinguish moved out of the main form: they come from per-moderator preferences and settings, with per-removal overrides in the edit form (spam is now also a preference and an edit-form toggle). Disabled technical fields moved to a "Dettagli" group at the bottom. Submit label is "Aggiungi motivi selezionati" and there is no separate confirmation toggle: submitting with no selected or custom reason removes the content without a reason comment, as documented in the form description. Delivery remains a comment only, never a DM/modmail.

### v0.1.0 — 2026-12-22

- Remove with multiple reasons aligned to the observed live behaviour, without DMs: content is no longer removed when the form opens, only on confirmed submit (cancelling either form leaves it untouched; shadow mode records at submit). New optional native moderator note on the author with the selected reasons (form toggle, per-moderator preference, and new `rapidRemoverAddModNoteDefault` setting, default `false`; settings 76 → 77 fields). Edit-before-publishing now has separate editable title (composed header) and body fields, plus per-removal sticky (default on), distinguish (default on), and lock choices for the reason comment; delivery is always a comment, never a DM/modmail, and sticky/distinguish are honoured in the non-edit path too, with per-moderator preference defaults. The author summary now shows the latest native mod note explicitly. Content by moderators (including the acting moderator) is refused with a clear toast and no action instead of a silent no-op.

### v0.0.9 — 2026-12-22

- Blocked-domains guard for highlighted comments: new `spotlightBlockedDomains` setting (default `vinted.`, settings 75 → 76 fields). Highlighting a comment that contains a blocked domain is refused with a toast and the original comment is left untouched; if a highlighted comment is edited to add a blocked domain, its block is removed from the sticky (sticky deleted if empty) and the original comment is removed (not spam), including on entry refresh. Shadow mode only records. Matching is on the registrable domain, so `vinted.co.uk` and subdomains match while `notvinted.it`, `vinted-fake.com`, and `vinted.evil.com` do not. Sticky removal is also hardened: the sticky is deleted and verified gone before state/indexes are cleared; if deletion fails or lags, a cleanup state is kept and the next removal/sync operation retries deleting the orphan sticky instead of reporting "not highlighted".

### v0.0.8 — 2026-12-22

- Highlighted-comment sticky format simplified: each block is "I moderatori hanno pinnato un [commento](permalink) di [u/author](/user/author/):" plus the quoted text, blocks separated by a blank line, no title/bold/separators; `spotlightHeader` now defaults to empty (header/footer remain configurable).

### v0.0.7 — 2026-12-22

- Renamed the removal action to "Rimuovi con doppio motivo" (remove with multiple reasons) across moderator menus, forms, toasts, preferences, and settings labels ("Rimozione con doppio motivo · …"); setting keys are unchanged.

### v0.0.6 — 2026-12-22

- Technical form fields (content/post IDs, author, permalink, available removal reasons) are now disabled in every moderator form, with clean labels. Because disabled fields may not be returned on submit, the technical state is also saved server-side in Redis when a form is shown (per moderator and form, 30-minute TTL) and used as a fallback if the submitted values are missing or empty; submitted values take precedence when present.

### v0.0.5 — 2026-12-22

- Highlighted comments: moderators can highlight multiple comments from multiple people in the same post from the comment menu; blocks are collected in one distinguished sticky comment with optional moderator notes, author display, original-comment links, configurable header/footer (`{count}`, `{subreddit}`), per-post maximum, and optional sticky lock. The sticky stays in sync when a highlighted comment is edited, deleted, removed, or marked as spam, and is deleted when the last highlighted comment is removed. No post flair is applied.
- Settings labels for remove-with-multiple-reasons are now in Italian ("Rimozione con doppio motivo · …"); setting keys are unchanged.
- Settings grew from 69 to 75 fields (seven groups).

### v0.0.4 — 2026-12-22

- Remove with multiple reasons now removes content immediately when the form opens, supports multiple saved reasons plus a custom reason, multi-reason header/footer placeholders, stripping of pre-existing header/footer text from individual reasons, and an optional edit-before-publishing step.
- Per-moderator preferences for lock/edit defaults, and a compact author summary with configurable ⚠️ thresholds in the removal form.
- Default lock for removed posts is now off (removed comments and the reason comment still lock by default). Reasons are still delivered only as a sticky comment, never by DM.
- Settings grew from 61 to 69 fields.

### v0.0.3 — 2026-12-22

- Settings reorganized into six groups (61 fields), with simpler labels and shorter help text. Placeholder settings for features that are not implemented were removed.
- Comment Mop now always skips distinguished comments and comments that are already removed and locked.
- Remove with multiple reasons no longer sends DMs to the author.

### v0.0.2 — 2026-12-18

- Initial release: Discord notification feeds, Admin action alerts with optional re-removal safeguard, lock removed content, suggested comment sort (default Q&A), pinned megathread archiver, priority reports, manual moderator actions (Comment Mop, official reply, and remove with multiple reasons), health check and shadow log, and off/shadow/live modes for every module.
