# Privacy Policy — BoToLa

Last updated: 2026-12-18.

BoToLa is a Devvit moderation app for r/VintedItalia. This policy
describes what data it processes and why.

## Data processed

- **Public community content**: posts and comments (author, title,
  truncated text, permalink, dates) received from Devvit triggers and
  stored in a temporary snapshot in Redis (the app's storage on Reddit)
  for edit notifications and moderator alerts about Reddit Admin actions.
  Default retention is 30 days; content removed by moderators or Admins
  is kept for a maximum of 7 days and only for moderator notifications;
  **deletion by the author means immediate removal from the cache**.
- **Moderation events**: reports (reason), mod log actions, and modmail
  events (subject and preview), used for moderator notifications.
- **Operational state**: idempotency keys, the shadow log of actions the
  bot would have taken, health state, the Discord notification queue,
  aggregate counts (for example, Admin actions per user), and a cached
  moderator list. All stored in the app's Redis, with expiry where
  applicable.
- **Moderator configuration**: app settings, including Discord webhooks
  entered by the moderators. Devvit subreddit settings are not secret:
  they are visible to anyone who can access the app settings page.

## Sharing

The only external delivery is to **discord.com**: moderation
notifications to Discord webhooks configured by the moderators (they may
include the author, title, a text preview, and a Reddit link). No data
is sold, used for advertising, or sent to other services. There is no
tracking of users outside the community.

## Retention and deletion

Snapshots expire automatically (TTLs are configurable by the moderators).
Deletion of content by its author immediately removes the corresponding
snapshot. When the app is uninstalled, the installation's Redis data is
no longer accessible to the bot.

## Contact

For questions about this policy or about moderation actions, contact the
r/VintedItalia moderators via modmail.
