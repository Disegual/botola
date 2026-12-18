# Terms of Use — BoToLa

Last updated: 2026-12-18.

BoToLa is a Devvit moderation app for r/VintedItalia, installed and
configured by the community moderators. By using the community, you
accept that the app may, according to the configuration chosen by the
moderators:

- record moderation events (posts, comments, reports, mod log actions,
  modmail) and send notifications to the moderators, including to
  Discord channels configured by them;
- perform moderation actions configured by the moderators, such as
  locking removed content, setting the suggested comment sort, archiving
  expired pinned threads, and manual actions started by the moderators;
- temporarily store limited snapshots of public content in Redis (the
  app's storage on Reddit) for moderation purposes, with automatic
  expiry and removal when the author deletes the content.

The app makes outgoing HTTP requests **only to discord.com**, to deliver
notifications to Discord webhooks configured by the moderators. No other
external service is contacted.

The app is provided "as is", without warranties. Moderation decisions
remain those of the r/VintedItalia moderators: for appeals and questions,
use the community modmail.

Use of the app is subject to Reddit's rules and the Devvit Rules.
