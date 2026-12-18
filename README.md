# BoToLa — moderation bot for r/VintedItalia

BoToLa is a Devvit moderation app for the r/VintedItalia community. It
gives moderators one place for Discord notifications, manual moderation
actions, and a set of content automations. Every module is **off by
default** and is configured by the subreddit moderators in the app
settings.

## What it does

### Discord notifications

A single notification queue sends moderation events to Discord webhooks
configured by the moderators, with a separate webhook per feed:

- new public posts
- removals
- reports
- edits
- mod log actions
- moderator activity
- possible moderator abuse
- modmail

Embeds are clean and do not ping anyone by default (a role ping is sent
only if moderators configure one). Failed webhook deliveries are retried
with backoff, and duplicate events are deduplicated.

### Admin action alerts

BoToLa watches moderation actions and alerts moderators, by modmail
and/or Discord, when a Reddit Admin acts on content in the subreddit.
Alerts can include the original text from a short-lived content cache and
a running count of Admin actions per user. An optional safeguard can
re-remove content that an Admin re-approves after a moderator removal,
within a configurable time window. An optional moderator note can be
added.

### Content automations

- **Lock removed content**: locks removed, spam-filtered, or deleted
  posts, unlocks them if approved again, and locks removed comments.
- **Suggested comment sort**: sets the suggested comment sort on new
  posts (default: Q&A / Live), with an optional flair filter.
- **Pinned thread archiver**: locks pinned megathreads (matching
  configurable flair text or title keywords) once they are unpinned, and
  unlocks them if they are pinned again.
- **Report prioritizer**: when a post or comment is reported, matches
  configurable keywords in the report reason and alerts moderators by
  modmail and/or Discord, with deduplication and cooldown.

### Manual moderator actions

Moderator-only menu actions on posts and comments, each with a
confirmation form:

- **Comment mop**: bulk-remove and optionally lock comments under a post
  or comment, skipping distinguished and already-actioned content, in
  batches with a final modmail report.
- **Official moderator reply**: post an official moderator comment, with
  optional pin, lock, and distinguish, without removing the content.
- **Remove with reason**: remove a post or comment with a reason chosen
  from the subreddit's saved removal reasons or written by the moderator,
  leaving a locked sticky comment with a configurable header and footer,
  and an optional message to the author.

### Health check and shadow log

Moderator-only subreddit menu actions show the state of every module
(off, shadow, or live), the last trigger received, and the last error,
plus a log of what shadow mode would have done.

## Off, shadow, and live modes

Every module has its own mode in the settings:

- **off** (the default for everything): the module does nothing;
- **shadow**: the module only records what it *would* have done, with no
  visible external action;
- **live**: the module acts.

A core switch sits above all modules: core off stops everything, core
shadow prevents any module from acting, and core live lets each module's
own mode apply. Actions are idempotent, so duplicate trigger deliveries
do not cause duplicate actions.

## Settings

Settings are grouped by area: core, Discord notifications, manual
moderator actions, content automations, modqueue and modmail, anti-bot,
and community. All modules start off, and webhook fields start empty.

Discord webhook URLs entered in subreddit settings are visible to anyone
who can access the app settings page, so access to that page should be
limited to trusted moderators. Webhooks must use the
`https://discord.com/api/webhooks/…` form.

## Fetch Domains

- `discord.com` — the only external domain contacted, used solely to
  deliver notifications to Discord webhooks configured by the moderators.
  If no webhook is configured, or the relevant module is off or in shadow
  mode, no external request is made. No other external domain is
  contacted, and no credentials, API keys, or cookies are sent.

Notification payloads can include the subreddit name, post or comment
author, title, a truncated text preview, permalink, report reasons, and
moderation action details, sent only to the moderators' own Discord
channels.

## Data handling

BoToLa stores operational state in the app's Redis storage on Reddit: a
short-lived snapshot of public posts and comments (author, title,
truncated body, permalink) used for edit notifications and Admin action
alerts, idempotency keys, the shadow log, health state, and the Discord
notification queue. Content deleted by its author is purged from the
cache immediately; content removed by moderators or Admins is kept only
briefly, for moderator notifications, and then expires. See
[PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).

## Development

```bash
npm install
npm test        # typecheck + lint + unit tests + config check + build
```

Built with Devvit Web (`@devvit/web` 0.15.8), Vite, and ESLint. Unit
tests cover the pure logic in `src/core/`, and a config check verifies
that the settings, defaults, and endpoints declared in `devvit.json`
match the code and that every module defaults to off.

## Changelog

### Unreleased

- Initial release: Discord notification feeds, Admin action alerts with
  optional re-removal safeguard, lock removed content, suggested comment
  sort (default Q&A), pinned thread archiver, report prioritizer, manual
  moderator actions (comment mop, official reply, remove with reason),
  health check and shadow log, off/shadow/live modes for every module.
