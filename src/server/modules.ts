import { redis, reddit } from '@devvit/web/server';
import {
  EventSource,
  type OnAutomoderatorFilterCommentRequest,
  type OnAutomoderatorFilterPostRequest,
  type OnCommentCreateRequest,
  type OnCommentDeleteRequest,
  type OnCommentReportRequest,
  type OnCommentUpdateRequest,
  type OnModActionRequest,
  type OnModMailRequest,
  type OnPostCreateRequest,
  type OnPostDeleteRequest,
  type OnPostReportRequest,
  type OnPostUpdateRequest,
  type T1,
  type T3,
} from '@devvit/web/shared';
import {
  abuseDecision,
  archiverDecision,
  archiverMatches,
  cooldownBucket,
  dedupeKey,
  isAdminAction,
  lockDecision,
  matchKeywords,
  normalizeText,
  protectDecision,
  redditPermalink,
  sortDecision,
  truncate,
  type ArchiverTrackedState,
  type DiscordFeed,
  type LockEventKind,
} from '../core/logic.js';
import type { BotSettings } from '../core/settings.js';
import { flushDiscordQueue, notifyDiscord, notifyModmail } from './notify.js';
import {
  syncSpotlightCommentRemoved,
  syncSpotlightCommentUpdate,
} from './spotlight.js';
import {
  act,
  appSlug,
  cacheContent,
  claimOnce,
  moduleMode,
  moderatorNames,
  purgeCachedContent,
  readCachedContent,
  recordError,
  recordHealth,
  subredditName,
} from './state.js';

/**
 * Dispatcher unico per trigger. Ordine moduli definito:
 * cache contenuti -> automazioni contenuto (lock/sort) -> azioni Admin ->
 * notifiche Discord. Ogni modulo rispetta mode off/shadow/live e
 * idempotenza Redis; un errore in un modulo non blocca gli altri.
 */

const DAY = 86_400;

async function safely(scope: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    await recordError(scope, error);
  }
}

/** Notifica Discord una volta sola (in live); in shadow registra sempre. */
async function notifyOnce(
  bot: BotSettings,
  feed: DiscordFeed,
  key: string,
  ttlSeconds: number,
  notification: Parameters<typeof notifyDiscord>[1]
): Promise<void> {
  if (moduleMode(bot, 'discordFeeds') === 'live') {
    if (!(await claimOnce(key, ttlSeconds))) return;
  }
  await notifyDiscord(bot, { ...notification, feed, dedupeKey: key });
}

function bodyPreview(bot: BotSettings, body: string | undefined): string | undefined {
  if (!bot.discordIncludeBody || !body) return undefined;
  return truncate(body, bot.discordBodyMaxChars);
}

/* ------------------------------------------------------------------- post */

export async function onPostCreate(
  bot: BotSettings,
  event: OnPostCreateRequest
): Promise<void> {
  const post = event.post;
  if (!post) return;
  const author = event.author?.name ?? '';
  await safely('cache-post', () =>
    cacheContent(bot, {
      id: post.id,
      kind: 'post',
      author,
      title: post.title,
      body: post.selftext ?? '',
      permalink: redditPermalink(post.permalink),
      createdAtMs: post.createdAt,
    })
  );

  await safely('comment-sort', async () => {
    if (
      !sortDecision({
        flairText: post.linkFlair?.text,
        flairFilter: bot.commentSortFlairFilter,
        alreadyApplied: false,
      })
    ) {
      return;
    }
    await act(
      bot,
      'commentSort',
      'set-suggested-sort',
      post.id,
      `Imposterei ordinamento commenti ${bot.commentSortValue} su "${post.title}"`,
      async () => {
        const fresh = await reddit.getPostById(post.id as T3);
        await fresh.setSuggestedCommentSort(bot.commentSortValue);
      },
      { key: dedupeKey('commentSort', post.id, bot.commentSortValue), ttlSeconds: 30 * DAY }
    );
  });

  await safely('discord-new-post', () =>
    notifyOnce(bot, 'publicNewPosts', dedupeKey('discordFeeds', post.id, 'new-post'), 7 * DAY, {
      feed: 'publicNewPosts',
      title: `Nuovo post: ${post.title}`,
      description: bodyPreview(bot, post.selftext),
      url: redditPermalink(post.permalink),
      fields: [
        { name: 'Autore', value: author ? `u/${author}` : '—', inline: true },
        ...(post.linkFlair?.text
          ? [{ name: 'Flair', value: post.linkFlair.text, inline: true }]
          : []),
      ],
    })
  );
}

export async function onCommentCreate(
  bot: BotSettings,
  event: OnCommentCreateRequest
): Promise<void> {
  const comment = event.comment;
  if (!comment) return;
  await safely('cache-comment', () =>
    cacheContent(bot, {
      id: comment.id,
      kind: 'comment',
      author: comment.author,
      body: comment.body,
      permalink: redditPermalink(comment.permalink),
      createdAtMs: comment.createdAt,
    })
  );
}

/* ------------------------------------------------------------------- edits */

export async function onPostUpdate(
  bot: BotSettings,
  event: OnPostUpdateRequest
): Promise<void> {
  const post = event.post;
  if (!post) return;
  const previous = await readCachedContent(post.id);
  await safely('discord-edit-post', () =>
    notifyOnce(
      bot,
      'edits',
      dedupeKey('discordFeeds', post.id, `edit-${post.updatedAt}`),
      7 * DAY,
      {
        feed: 'edits',
        title: `Post modificato: ${post.title}`,
        description: bodyPreview(
          bot,
          previous && previous.body !== post.selftext
            ? `Prima: ${truncate(previous.body, 400)}\n\nDopo: ${truncate(post.selftext ?? '', 400)}`
            : post.selftext
        ),
        url: redditPermalink(post.permalink),
        fields: [
          { name: 'Autore', value: event.author?.name ? `u/${event.author.name}` : '—', inline: true },
        ],
      }
    )
  );
  await safely('cache-post-update', () =>
    cacheContent(bot, {
      id: post.id,
      kind: 'post',
      author: event.author?.name ?? previous?.author ?? '',
      title: post.title,
      body: post.selftext ?? '',
      permalink: redditPermalink(post.permalink),
      createdAtMs: post.createdAt,
    })
  );
}

export async function onCommentUpdate(
  bot: BotSettings,
  event: OnCommentUpdateRequest
): Promise<void> {
  const comment = event.comment;
  if (!comment) return;
  const previous = await readCachedContent(comment.id);
  await safely('discord-edit-comment', () =>
    notifyOnce(
      bot,
      'edits',
      dedupeKey('discordFeeds', comment.id, `edit-${comment.lastModifiedAt}`),
      7 * DAY,
      {
        feed: 'edits',
        title: `Commento modificato di u/${comment.author}`,
        description: bodyPreview(
          bot,
          previous && previous.body !== comment.body
            ? `Prima: ${truncate(previous.body, 400)}\n\nDopo: ${truncate(comment.body, 400)}`
            : comment.body
        ),
        url: redditPermalink(comment.permalink),
      }
    )
  );
  await safely('spotlight-sync-update', () =>
    syncSpotlightCommentUpdate(bot, {
      commentId: comment.id,
      postId: comment.postId,
      author: comment.author,
      body: comment.body,
      permalink: comment.permalink,
    })
  );
  await safely('cache-comment-update', () =>
    cacheContent(bot, {
      id: comment.id,
      kind: 'comment',
      author: comment.author,
      body: comment.body,
      permalink: redditPermalink(comment.permalink),
      createdAtMs: comment.createdAt,
    })
  );
}

/* ------------------------------------------------------------------ delete */

async function lockTarget(
  bot: BotSettings,
  target: 'post' | 'comment',
  id: string,
  kind: LockEventKind,
  detail: string
): Promise<void> {
  const decision = lockDecision(target, kind, bot);
  if (decision === 'none') return;
  await act(
    bot,
    'lockRemoved',
    `${decision}-${target}`,
    id,
    detail,
    async () => {
      if (target === 'post') {
        const post = await reddit.getPostById(id as T3);
        if (decision === 'lock' && !post.locked) await post.lock();
        if (decision === 'unlock' && post.locked) await post.unlock();
      } else {
        const comment = await reddit.getCommentById(id as T1);
        if (decision === 'lock' && !comment.locked) await comment.lock();
        if (decision === 'unlock' && comment.locked) await comment.unlock();
      }
    },
    {
      key: dedupeKey('lockRemoved', id, `${decision}-${kind}`),
      ttlSeconds: 30 * DAY,
    }
  );
}

export async function onPostDelete(
  bot: BotSettings,
  event: OnPostDeleteRequest
): Promise<void> {
  const cached = await readCachedContent(event.postId);
  const byUser = event.source === EventSource.USER;
  await safely('lock-removed-post-delete', () =>
    lockTarget(
      bot,
      'post',
      event.postId,
      byUser ? 'deleted' : 'removed',
      byUser
        ? 'Lock post cancellato dall’autore'
        : 'Lock post rimosso da mod/admin'
    )
  );
  if (!byUser) {
    await safely('discord-removal-post', () =>
      notifyOnce(bot, 'removals', dedupeKey('discordFeeds', event.postId, 'removal'), DAY, {
        feed: 'removals',
        title: `Post rimosso: ${cached?.title ?? event.postId}`,
        description: bodyPreview(bot, cached?.body),
        url: cached?.permalink,
        fields: [
          { name: 'Autore', value: cached?.author ? `u/${cached.author}` : '—', inline: true },
          {
            name: 'Da',
            value: event.source === EventSource.ADMIN ? 'Admin Reddit' : 'Moderatori',
            inline: true,
          },
        ],
      })
    );
  }
  // Pulizia cache: cancellazione autore = purge immediata; rimozione
  // mod/admin = snapshot marcato, TTL breve, solo per notifiche ai mod.
  await safely('cache-post-delete', async () => {
    if (byUser || !cached) {
      await purgeCachedContent(event.postId);
    } else {
      await cacheContent(bot, { ...cached, removed: true });
    }
  });
}

export async function onCommentDelete(
  bot: BotSettings,
  event: OnCommentDeleteRequest
): Promise<void> {
  const cached = await readCachedContent(event.commentId);
  const byUser = event.source === EventSource.USER;
  await safely('spotlight-sync-delete', () =>
    syncSpotlightCommentRemoved(bot, event.commentId)
  );
  await safely('lock-removed-comment-delete', () =>
    lockTarget(
      bot,
      'comment',
      event.commentId,
      byUser ? 'deleted' : 'removed',
      'Lock commento rimosso da mod/admin'
    )
  );
  if (!byUser) {
    await safely('discord-removal-comment', () =>
      notifyOnce(bot, 'removals', dedupeKey('discordFeeds', event.commentId, 'removal'), DAY, {
        feed: 'removals',
        title: `Commento rimosso di u/${cached?.author ?? '—'}`,
        description: bodyPreview(bot, cached?.body),
        url: cached?.permalink,
        fields: [
          {
            name: 'Da',
            value: event.source === EventSource.ADMIN ? 'Admin Reddit' : 'Moderatori',
            inline: true,
          },
        ],
      })
    );
  }
  await safely('cache-comment-delete', async () => {
    if (byUser || !cached) {
      await purgeCachedContent(event.commentId);
    } else {
      await cacheContent(bot, { ...cached, removed: true });
    }
  });
}

/* ------------------------------------------------------------------ report */

async function handleReport(
  bot: BotSettings,
  input: {
    kind: 'post' | 'comment';
    id: string;
    reason: string;
    title: string;
    permalink: string;
    author: string;
  }
): Promise<void> {
  const bucket = cooldownBucket(Date.now(), 15);
  await safely('discord-report', () =>
    notifyOnce(
      bot,
      'reports',
      dedupeKey('discordFeeds', input.id, `report-${normalizeText(input.reason)}`, bucket),
      DAY,
      {
        feed: 'reports',
        title: `Report ${input.kind === 'post' ? 'post' : 'commento'}: ${input.title}`,
        url: input.permalink,
        fields: [
          { name: 'Motivo', value: input.reason || '—' },
          { name: 'Autore contenuto', value: input.author ? `u/${input.author}` : '—', inline: true },
        ],
      }
    )
  );

  const matched = matchKeywords(input.reason, bot.reportsKeywords);
  if (matched.length === 0) return;
  const cooldown = cooldownBucket(Date.now(), bot.reportsCooldownMinutes);
  await safely('reports-prioritizer', () =>
    act(
      bot,
      'reportsPrioritizer',
      'priority-report',
      input.id,
      `Report prioritario (${matched.join(', ')}): ${input.reason} — ${input.permalink}`,
      async () => {
        if (bot.reportsNotifyModmail) {
          await notifyModmail(
            `🚨 Report prioritario: ${matched.join(', ')}`,
            [
              `Un ${input.kind === 'post' ? 'post' : 'commento'} è stato segnalato con motivo prioritario.`,
              '',
              `**Motivo:** ${input.reason}`,
              `**Keyword:** ${matched.join(', ')}`,
              `**Autore contenuto:** u/${input.author || '—'}`,
              `**Link:** ${input.permalink}`,
            ].join('\n')
          );
        }
        if (bot.reportsNotifyDiscord) {
          await notifyDiscord(bot, {
            feed: 'reports',
            title: `🚨 Report prioritario (${matched.join(', ')})`,
            url: input.permalink,
            fields: [
              { name: 'Motivo', value: input.reason || '—' },
              { name: 'Autore contenuto', value: input.author ? `u/${input.author}` : '—', inline: true },
            ],
          });
        }
      },
      {
        key: dedupeKey('reportsPrioritizer', input.id, matched.join('+'), cooldown),
        ttlSeconds: Math.max(DAY, bot.reportsCooldownMinutes * 120),
      }
    ).then(() => undefined)
  );
}

export async function onPostReport(
  bot: BotSettings,
  event: OnPostReportRequest
): Promise<void> {
  if (!event.post) return;
  const cached = await readCachedContent(event.post.id);
  await handleReport(bot, {
    kind: 'post',
    id: event.post.id,
    reason: event.reason,
    title: event.post.title,
    permalink: redditPermalink(event.post.permalink),
    author: cached?.author ?? '',
  });
}

export async function onCommentReport(
  bot: BotSettings,
  event: OnCommentReportRequest
): Promise<void> {
  if (!event.comment) return;
  await handleReport(bot, {
    kind: 'comment',
    id: event.comment.id,
    reason: event.reason,
    title: truncate(event.comment.body, 80),
    permalink: redditPermalink(event.comment.permalink),
    author: event.comment.author,
  });
}

/* ------------------------------------------------------- automod filter */

export async function onAutomodFilterPost(
  bot: BotSettings,
  event: OnAutomoderatorFilterPostRequest
): Promise<void> {
  if (!event.post) return;
  await safely('discord-automod-filter', () =>
    notifyOnce(bot, 'removals', dedupeKey('discordFeeds', event.post!.id, 'automod-filter'), DAY, {
      feed: 'removals',
      title: `Post filtrato da AutoModerator: ${event.post!.title}`,
      description: bodyPreview(bot, event.post!.selftext),
      url: redditPermalink(event.post!.permalink),
      fields: [{ name: 'Motivo', value: event.reason || '—' }],
    })
  );
}

export async function onAutomodFilterComment(
  bot: BotSettings,
  event: OnAutomoderatorFilterCommentRequest
): Promise<void> {
  if (!event.comment) return;
  await safely('discord-automod-filter', () =>
    notifyOnce(bot, 'removals', dedupeKey('discordFeeds', event.comment!.id, 'automod-filter'), DAY, {
      feed: 'removals',
      title: `Commento filtrato da AutoModerator di u/${event.comment!.author}`,
      description: bodyPreview(bot, event.comment!.body),
      url: redditPermalink(event.comment!.permalink),
      fields: [{ name: 'Motivo', value: event.reason || '—' }],
    })
  );
}

/* ---------------------------------------------------------------- mod action */

const MOD_REMOVAL_KEY = (id: string): string => `adminTattler:modRemoval:${id}`;
const STICKY_TRACKED_KEY = 'stickyArchiver:tracked';

const LOCK_ACTIONS: Record<string, { target: 'post' | 'comment'; kind: LockEventKind }> = {
  removelink: { target: 'post', kind: 'removed' },
  spamlink: { target: 'post', kind: 'spam' },
  approvelink: { target: 'post', kind: 'approved' },
  removecomment: { target: 'comment', kind: 'removed' },
  spamcomment: { target: 'comment', kind: 'spam' },
  approvecomment: { target: 'comment', kind: 'approved' },
};

export async function onModAction(
  bot: BotSettings,
  event: OnModActionRequest
): Promise<void> {
  const action = (event.action ?? '').toLocaleLowerCase('en-US');
  const actor = event.moderator?.name ?? '';
  const targetPost = event.targetPost;
  const targetComment = event.targetComment;
  const targetId = targetPost?.id ?? targetComment?.id ?? event.targetUser?.id ?? '';
  const targetAuthor =
    event.targetUser?.name ??
    targetComment?.author ??
    (targetPost ? (await readCachedContent(targetPost.id))?.author : undefined) ??
    '';
  const permalink = redditPermalink(targetPost?.permalink ?? targetComment?.permalink);
  const mods = await moderatorNames();
  const actorIsMod = mods.has(actor.toLocaleLowerCase('en-US'));

  // 1) Tracking rimozioni mod (Protect Mod Removals) e sticky (Archiver).
  await safely('track-mod-action', async () => {
    if (actorIsMod && targetId && ['removelink', 'removecomment', 'spamlink', 'spamcomment'].includes(action)) {
      await redis.set(
        MOD_REMOVAL_KEY(targetId),
        JSON.stringify({ by: actor, atMs: Date.now() }),
        { expiration: new Date(Date.now() + Math.max(1, bot.adminTattlerProtectWindowDays) * DAY * 1000) }
      );
    }
    if (targetPost && action === 'sticky') {
      // Visto pinnato: l'archiver lo bloccherà quando non sarà più pinnato
      // (se flair/titolo corrispondono) e lo sbloccherà se torna pinnato.
      await redis.hSet(STICKY_TRACKED_KEY, {
        [targetPost.id]: JSON.stringify({
          state: 'pinned',
          sinceMs: Date.now(),
          by: actor,
        } satisfies StickyTracked),
      });
    }
    if (targetPost && action === 'unsticky') {
      // Non rimuovere dal tracking: stato resta "pinned" (visto pinnato),
      // lo scheduler decide lock in base a flair/titolo.
      const existing = await parseStickyTracked(targetPost.id);
      await redis.hSet(STICKY_TRACKED_KEY, {
        [targetPost.id]: JSON.stringify({
          state: existing?.state ?? 'pinned',
          sinceMs: existing?.sinceMs ?? targetPost.createdAt,
          by: actor,
          unpinnedAtMs: Date.now(),
        } satisfies StickyTracked),
      });
    }
  });

  // 1b) Commenti in evidenza: commento citato rimosso/spam esce dallo sticky.
  if (
    targetComment &&
    ['removecomment', 'spamcomment'].includes(action)
  ) {
    await safely('spotlight-sync-modaction', () =>
      syncSpotlightCommentRemoved(bot, targetComment.id, targetComment.postId)
    );
  }

  // 2) Contenuti rimossi via modlog.
  if (bot.lockRemovedReadLogs && LOCK_ACTIONS[action] && targetId) {
    const mapping = LOCK_ACTIONS[action]!;
    await safely('lock-removed-modaction', () =>
      lockTarget(bot, mapping.target, targetId, mapping.kind, `Modlog ${action} di u/${actor}`)
    );
  }

  // 3) Azioni Admin + protezione rimozioni mod.
  const admin = isAdminAction({
    action,
    moderatorName: actor,
    moderatorNames: mods,
    appSlug: appSlug(),
  });
  if (admin.isAdmin && targetId) {
    const cached = await readCachedContent(targetId);
    await safely('admin-tattler', () =>
      act(
        bot,
        'adminTattler',
        `admin-${action}`,
        targetId,
        `${admin.reason} su ${permalink || targetId}`,
        async () => {
          let repeatCount = 0;
          if (targetAuthor) {
            repeatCount = await redis.incrBy(`adminTattler:count:${normalizeText(targetAuthor)}`, 1);
          }
          const lines = [
            `Un Admin Reddit (u/${actor}) ha eseguito **${action}** su r/${subredditName()}.`,
            '',
            `**Contenuto:** ${permalink || targetId}`,
            `**Autore:** u/${targetAuthor || cached?.author || '—'}`,
          ];
          if (repeatCount > 1) {
            lines.push(`**Azioni admin su questo utente finora:** ${repeatCount}`);
          }
          if (cached) {
            lines.push('', '**Testo originale (cache bot):**', truncate(cached.body, 1500));
          }
          if (bot.adminTattlerModmail) {
            await notifyModmail(`Admin Reddit: ${action} su r/${subredditName()}`, lines.join('\n'));
          }
          if (bot.adminTattlerDiscord) {
            await notifyDiscord(bot, {
              feed: 'modLog',
              webhookOverride: bot.webhookAdminTattler || undefined,
              title: `Admin Reddit: ${action}`,
              description: bodyPreview(bot, cached?.body),
              url: permalink || undefined,
              fields: [
                { name: 'Admin Reddit', value: `u/${actor}`, inline: true },
                { name: 'Azione', value: action, inline: true },
                { name: 'Autore contenuto', value: targetAuthor ? `u/${targetAuthor}` : '—', inline: true },
              ],
            });
          }
          if (bot.adminTattlerAddModNote && (targetAuthor || cached?.author)) {
            await reddit.addModNote({
              subreddit: subredditName(),
              user: targetAuthor || cached!.author,
              note: truncate(`Admin Reddit u/${actor}: ${action} (${permalink || targetId})`, 250),
              ...(targetId.startsWith('t1_') || targetId.startsWith('t3_')
                ? { redditId: targetId as T1 | T3 }
                : {}),
            });
          }
        },
        {
          key: dedupeKey('adminTattler', targetId, `${action}-${event.id ?? event.actionedAt ?? ''}`),
          ttlSeconds: 7 * DAY,
        }
      ).then(() => undefined)
    );

    if (['approvelink', 'approvecomment'].includes(action)) {
      await safely('admin-tattler-protect', async () => {
        const raw = await redis.get(MOD_REMOVAL_KEY(targetId));
        const removal = raw ? (JSON.parse(raw) as { by: string; atMs: number }) : undefined;
        if (
          !protectDecision({
            modRemovedAtMs: removal?.atMs,
            nowMs: Date.now(),
            windowDays: bot.adminTattlerProtectWindowDays,
            protectEnabled: bot.adminTattlerProtectModRemovals,
          })
        ) {
          return;
        }
        await act(
          bot,
          'adminTattler',
          'protect-mod-removal',
          targetId,
          `Rimozione nuovamente: approvato da Admin u/${actor} dopo rimozione mod di u/${removal?.by}`,
          async () => {
            if (targetId.startsWith('t3_')) {
              await (await reddit.getPostById(targetId as T3)).remove();
            } else if (targetId.startsWith('t1_')) {
              await (await reddit.getCommentById(targetId as T1)).remove();
            }
            if (bot.adminTattlerModmail) {
              await notifyModmail(
                'Protezione rimozioni mod: contenuto rimosso nuovamente',
                `Un Admin Reddit (u/${actor}) aveva riapprovato ${permalink || targetId}, rimosso in precedenza dal moderatore u/${removal?.by}. Il bot lo ha rimosso nuovamente per proteggere la rimozione dei moderatori.`
              );
            }
          },
          {
            key: dedupeKey('adminTattler', targetId, `protect-${event.id ?? event.actionedAt ?? ''}`),
            ttlSeconds: 7 * DAY,
          }
        );
      });
    }
  }

  // 4) Feed Discord: ModLog, Attività mod, Rimozioni, Abusi.
  const actionKey = event.id ?? `${action}-${event.actionedAt ?? ''}-${targetId}`;
  await safely('discord-modlog', () =>
    notifyOnce(bot, 'modLog', dedupeKey('discordFeeds', targetId || actionKey, `modlog-${actionKey}`), 7 * DAY, {
      feed: 'modLog',
      title: `ModLog: ${action}`,
      url: permalink || undefined,
      fields: [
        { name: 'Da', value: actor ? `u/${actor}` : '—', inline: true },
        { name: 'Target', value: targetAuthor ? `u/${targetAuthor}` : targetId || '—', inline: true },
      ],
    })
  );
  if (actorIsMod) {
    await safely('discord-mod-activity', () =>
      notifyOnce(bot, 'modActivity', dedupeKey('discordFeeds', targetId || actionKey, `modactivity-${actionKey}`), 7 * DAY, {
        feed: 'modActivity',
        title: `Attività mod: u/${actor} · ${action}`,
        url: permalink || undefined,
        fields: [
          { name: 'Target', value: targetAuthor ? `u/${targetAuthor}` : targetId || '—', inline: true },
        ],
      })
    );
  }
  if (['removelink', 'removecomment', 'spamlink', 'spamcomment'].includes(action) && targetId) {
    const cached = await readCachedContent(targetId);
    await safely('discord-removal-modaction', () =>
      notifyOnce(bot, 'removals', dedupeKey('discordFeeds', targetId, 'removal'), DAY, {
        feed: 'removals',
        title: `${targetPost ? 'Post' : 'Commento'} rimosso${cached?.title ? `: ${cached.title}` : ''}`,
        description: bodyPreview(bot, cached?.body),
        url: permalink || cached?.permalink,
        fields: [
          { name: 'Autore', value: targetAuthor ? `u/${targetAuthor}` : '—', inline: true },
          { name: 'Rimosso da', value: actor ? `u/${actor}` : '—', inline: true },
        ],
      })
    );
  }
  if (abuseDecision({ action, moderatorName: actor, targetAuthorName: targetAuthor })) {
    await safely('discord-abuse', () =>
      notifyOnce(bot, 'abuse', dedupeKey('discordFeeds', targetId || actionKey, `abuse-${actionKey}`), 7 * DAY, {
        feed: 'abuse',
        title: `Possibile abuso mod: u/${actor} · ${action} sul proprio contenuto`,
        url: permalink || undefined,
      })
    );
  }
}

/* ------------------------------------------------------------------ modmail */

export async function onModMail(
  bot: BotSettings,
  event: OnModMailRequest
): Promise<void> {
  const author = event.messageAuthor?.name ?? '';
  if (bot.modmailIgnoreAuthors.includes(normalizeText(author))) return;
  const outgoing = event.messageAuthorType === 'moderator';
  if (outgoing && !bot.modmailIncludeOutgoing) return;

  let subject = 'Modmail';
  let body: string | undefined;
  try {
    const response = await reddit.modMail.getConversation({
      conversationId: event.conversationId,
    });
    subject = response.conversation?.subject ?? subject;
    body =
      response.conversation?.messages[event.messageId]?.bodyMarkdown ??
      response.conversation?.messages[event.messageId]?.body;
  } catch (error) {
    await recordError('modmail-fetch', error);
  }

  await safely('discord-modmail', () =>
    notifyOnce(
      bot,
      'modmail',
      dedupeKey('discordFeeds', event.conversationId, `modmail-${event.messageId}`),
      7 * DAY,
      {
        feed: 'modmail',
        title: `${outgoing ? 'Modmail in uscita' : 'Nuova modmail'}: ${subject}`,
        description: bodyPreview(bot, body),
        url: `https://mod.reddit.com/mail/all/${event.conversationId}`,
        fields: [
          { name: 'Autore', value: author ? `u/${author}` : '—', inline: true },
          { name: 'Tipo', value: event.conversationType, inline: true },
        ],
      }
    )
  );
  // Il feed modmail segue la modalità Notifiche Discord: notifyOnce/
  // notifyDiscord registrano già l'eventuale azione shadow.
}

/* ---------------------------------------------------------------- scheduler */

interface StickyTracked {
  state: ArchiverTrackedState;
  sinceMs: number;
  by?: string | undefined;
  unpinnedAtMs?: number | undefined;
}

async function parseStickyTracked(
  postId: string
): Promise<StickyTracked | undefined> {
  try {
    const raw = await redis.hGet(STICKY_TRACKED_KEY, postId);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<StickyTracked>;
    return {
      // Tracking legacy senza state = visto pinnato.
      state: parsed.state === 'archived' ? 'archived' : 'pinned',
      sinceMs: typeof parsed.sinceMs === 'number' ? parsed.sinceMs : Date.now(),
      by: parsed.by,
      unpinnedAtMs: parsed.unpinnedAtMs,
    };
  } catch {
    return undefined;
  }
}

async function setStickyTracked(
  postId: string,
  tracked: StickyTracked
): Promise<void> {
  await redis.hSet(STICKY_TRACKED_KEY, { [postId]: JSON.stringify(tracked) });
}

/**
 * Archiver megathread: i thread pinnati
 * con flair esatto MegaThread* o titolo "[MegaThread]" vengono bloccati
 * quando non sono più pinnati e sbloccati se tornano pinnati
 * se l'opzione è attiva. L'età massima è disattivata di default.
 * Il tracking arriva dalle azioni mod e dagli
 * highlight correnti; un thread mai visto pinnato non viene mai lockato
 * a freddo.
 */
export async function runStickyArchiver(bot: BotSettings): Promise<void> {
  if (moduleMode(bot, 'stickyArchiver') === 'off') return;
  const subreddit = await reddit.getCurrentSubreddit();
  const highlights = await subreddit.getHighlightedPosts().catch(() => []);
  const highlightById = new Map(highlights.map((h) => [h.postId, h]));
  const trackedAll = await redis.hGetAll(STICKY_TRACKED_KEY).catch(() => ({}));
  const candidateIds = new Set<string>([
    ...highlightById.keys(),
    ...Object.keys(trackedAll),
  ]);

  for (const postId of candidateIds) {
    await safely('sticky-archiver', async () => {
      const post = await reddit.getPostById(postId as T3);
      const highlight = highlightById.get(postId as T3);
      const highlightActive =
        highlight !== undefined &&
        (highlight.highlightedUntil === undefined ||
          highlight.highlightedUntil.getTime() > Date.now());
      const currentlyPinned = post.stickied || highlightActive;
      const tracked = await parseStickyTracked(postId);
      const match = archiverMatches({
        title: post.title,
        flairText: post.flair?.text,
        flairTextList: bot.stickyFlairText,
        titleKeywords: bot.stickyTitleKeywords,
        archiveAllPinnedThreads: bot.stickyArchiveAllPinnedThreads,
      });
      const decision = archiverDecision({
        matches: match.matches,
        currentlyPinned,
        trackedState: tracked?.state,
        locked: post.locked,
        unlockWhenPinned: bot.stickyUnlockWhenPinned,
        createdAtMs: post.createdAt.getTime(),
        nowMs: Date.now(),
        maxAgeDays: bot.stickyMaxAgeDays,
        highlightedUntilMs: highlight?.highlightedUntil?.getTime(),
      });

      if (decision.action === 'none') {
        if (currentlyPinned && match.matches && tracked?.state !== 'archived') {
          // Semina/aggiorna il tracking dei pinnati corrispondenti.
          await setStickyTracked(postId, {
            state: 'pinned',
            sinceMs: tracked?.sinceMs ?? Date.now(),
            by: tracked?.by,
          });
        } else if (
          !currentlyPinned &&
          match.matches &&
          tracked?.state === 'pinned' &&
          post.locked
        ) {
          // Già bloccato da altri: consideralo archiviato, così un
          // eventuale re-pin lo sblocca (unlockWhenPinned).
          await setStickyTracked(postId, { ...tracked, state: 'archived' });
        } else if (!currentlyPinned && !match.matches && tracked?.state === 'pinned') {
          // Non è un nostro thread: smetti di tracciarlo.
          await redis.hDel(STICKY_TRACKED_KEY, [postId]);
        }
        return;
      }

      const sinceMs = tracked?.sinceMs ?? post.createdAt.getTime();
      await act(
        bot,
        'stickyArchiver',
        decision.action === 'archive' ? 'archive-sticky' : 'unlock-sticky',
        postId,
        decision.action === 'archive'
          ? `Lock thread non più pinnato "${post.title}" (${match.reason}; ${decision.reason})`
          : `Unlock thread tornato pinnato "${post.title}" (${match.reason})`,
        async () => {
          if (decision.action === 'archive') {
            if (bot.stickyUnstickyOnArchive && currentlyPinned) {
              if (highlight) await post.unhighlight().catch(() => undefined);
              if (post.stickied) await post.unsticky().catch(() => undefined);
            }
            if (bot.stickyLockOnArchive && !post.locked) await post.lock();
            await setStickyTracked(postId, {
              state: 'archived',
              sinceMs,
              by: tracked?.by,
              unpinnedAtMs: tracked?.unpinnedAtMs,
            });
          } else {
            if (post.locked) await post.unlock();
            await setStickyTracked(postId, {
              state: 'pinned',
              sinceMs: Date.now(),
              by: tracked?.by,
            });
          }
        },
        {
          key: dedupeKey('stickyArchiver', postId, `${decision.action}-${sinceMs}`),
          ttlSeconds: 90 * DAY,
        }
      );
    });
  }
}

export async function runMaintenance(bot: BotSettings): Promise<void> {
  await recordHealth({ lastSchedulerAt: new Date().toISOString() });
  if (moduleMode(bot, 'discordFeeds') === 'live') {
    const result = await flushDiscordQueue();
    if (result.sent > 0 || result.dropped > 0) {
      console.log(
        `[botolabot] coda Discord: inviati ${result.sent}, abbandonati ${result.dropped}, pendenti ${result.pending}`
      );
    }
  }
}
