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

- **Comment Mop** — bulk-removes and/or locks comments under a post or comment, in batches, with a final modmail report. Distinguished comments and comments that are already removed and locked are always skipped; this cannot be disabled.
- **Official moderator reply** — publishes an official moderator comment without removing the content, with optional pin, lock, and distinguish.
- **Remove with reason** — removes a post or comment using a saved subreddit removal reason or free text, with optional locking and a locked sticky comment containing the reason. It does not send a DM to the author.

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
| Rimuovi con motivo… | Post or comment | Remove content with a reason and an optional locked sticky comment. |
| Bot health check | Subreddit | Show module modes, last trigger, and last error. |
| Shadow log | Subreddit | Show recent actions recorded in shadow mode. |

Menu actions are moderator-only and moderator permission is checked again on the server.

## Settings

Settings are organized into six groups with 61 fields. Setting keys are listed so moderators and maintainers can match this document to the app configuration exactly. All module modes default to `off`, and all webhook fields default to empty.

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
| `manualActionsMode` | Mode for Comment Mop, official moderator reply, and Remove with reason. | `off` |
| `mopDefaultRemove` | Default Remove choice in the Comment Mop form. | `true` |
| `mopDefaultLock` | Default Lock choice in the Comment Mop form. | `true` |
| `mopMaxComments` | Maximum comments processed per Comment Mop batch. | `200` |
| `voiceDefaultPin` | Default Pin choice for an official moderator reply. | `true` |
| `voiceDefaultLock` | Default Lock choice for an official moderator reply. | `true` |
| `voiceDefaultDistinguish` | Default Distinguish choice for an official moderator reply. | `true` |
| `rapidRemoverHeader` | Opening text of the removal message; supports `{{author}}`, `{{subreddit}}`, and `{{kind}}`. | `Ciao {{author}}, grazie per aver partecipato a r/{{subreddit}}. Il tuo {{kind}} è stato rimosso per questo motivo:` |
| `rapidRemoverFooter` | Closing text of the removal message. | `Ti consigliamo di **leggere le [regole](https://www.reddit.com/r/VintedItalia/wiki/rules/)** per evitare violazioni future. Se hai dubbi o ritieni che la rimozione sia avvenuta per errore, **contattaci via [modmail](https://www.reddit.com/message/compose?to=r/VintedItalia)**. ^(Questo messaggio è stato generato automaticamente da un bot)` |
| `rapidRemoverStickyComment` | Leave a locked sticky comment containing the removal reason. | `true` |
| `rapidRemoverLockRemoved` | Lock a removed post by default. | `true` |
| `rapidRemoverLockRemovedComments` | Lock a removed comment by default. | `true` |
| `rapidRemoverUseExistingRemovalReasons` | Offer the subreddit's saved removal reasons in the form. | `true` |
| `rapidRemoverRemovalReasonFallback` | Reason used when the moderator selects or writes none. | `Nessuno` |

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

BoToLa stores operational state in the app’s Redis storage on Reddit: a short-lived snapshot of public posts and comments (author, title, truncated body, and permalink) for edit notifications and Admin action alerts, idempotency keys, the shadow log, health state, pinned-thread tracking, Comment Mop batch state, and the Discord notification queue. Content deleted by its author is purged from the cache immediately. Content removed by moderators or Admins is kept only briefly for moderator notifications and then expires.

See [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).

## Development

```bash
npm install
npm test        # typecheck + lint + unit tests + config check + build
```

Built with Devvit Web (`@devvit/web` 0.15.8), Vite, and ESLint. Unit tests cover the pure logic in `src/core/`. The config check verifies that settings, defaults, and endpoints declared in `devvit.json` match the code and that every module defaults to off.

## Changelog

### v0.0.3 — 2026-12-22

- Settings reorganized into six groups (61 fields), with simpler labels and shorter help text. Placeholder settings for features that are not implemented were removed.
- Comment Mop now always skips distinguished comments and comments that are already removed and locked.
- Remove with reason no longer sends DMs to the author.

### v0.0.2 — 2026-12-18

- Initial release: Discord notification feeds, Admin action alerts with optional re-removal safeguard, lock removed content, suggested comment sort (default Q&A), pinned megathread archiver, priority reports, manual moderator actions (Comment Mop, official reply, and remove with reason), health check and shadow log, and off/shadow/live modes for every module.
