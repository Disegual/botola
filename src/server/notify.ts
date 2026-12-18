import { context, reddit, redis } from '@devvit/web/server';
import {
  buildDiscordPayload,
  buildEmbed,
  DISCORD_FEED_LABELS,
  DISCORD_FEED_WEBHOOK_SETTING,
  isDiscordWebhookUrl,
  truncate,
  type DiscordFeed,
} from '../core/logic.js';
import type { BotSettings } from '../core/settings.js';
import { moduleMode, recordError, recordShadow } from './state.js';

/**
 * Coda/notifiche Discord unica: tutti i moduli passano da qui.
 * - modalità feed off/shadow/live (con interruttore core);
 * - webhook per feed dalle settings, vuoto = feed spento;
 * - invio immediato, su errore accodamento in Redis con retry dallo
 *   scheduler "maintenance" (max 5 tentativi, backoff crescente);
 * - niente ping di default (allowed_mentions vuoto).
 */

export interface DiscordNotification {
  feed: DiscordFeed;
  title: string;
  description?: string | undefined;
  url?: string | undefined;
  color?: number;
  fields?: { name: string; value: string; inline?: boolean }[] | undefined;
  /** Webhook alternativo (es. Admin Tattler dedicato). */
  webhookOverride?: string | undefined;
  /** Chiave idempotenza già prenotata dal chiamante, se presente. */
  dedupeKey?: string | undefined;
}

const QUEUE_KEY = 'notify:discord:queue';
const MAX_ATTEMPTS = 5;

interface QueuedNotification {
  id: string;
  webhook: string;
  payload: Record<string, unknown>;
  attempts: number;
  nextAttemptAtMs: number;
  feed: DiscordFeed;
}

const FEED_COLORS: Record<DiscordFeed, number> = {
  publicNewPosts: 0x2ecc71,
  removals: 0xe74c3c,
  reports: 0xf39c12,
  edits: 0x3498db,
  modLog: 0x9b59b6,
  modActivity: 0x1abc9c,
  abuse: 0xc0392b,
  modmail: 0xe67e22,
};

function webhookFor(bot: BotSettings, notification: DiscordNotification): string {
  const override = notification.webhookOverride?.trim();
  if (override) return override;
  const key = DISCORD_FEED_WEBHOOK_SETTING[notification.feed] as keyof BotSettings;
  return String(bot[key] ?? '').trim();
}

async function postWebhook(
  webhook: string,
  payload: Record<string, unknown>
): Promise<void> {
  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`Discord webhook HTTP ${response.status}`);
  }
}

async function enqueue(item: QueuedNotification): Promise<void> {
  const raw = await redis.get(QUEUE_KEY);
  const queue: QueuedNotification[] = raw
    ? (JSON.parse(raw) as QueuedNotification[])
    : [];
  queue.push(item);
  await redis.set(QUEUE_KEY, JSON.stringify(queue.slice(-200)));
}

/**
 * Invia (o registra in shadow) una notifica Discord.
 * Ritorna cosa è successo; non lancia per errori webhook (accoda).
 */
export async function notifyDiscord(
  bot: BotSettings,
  notification: DiscordNotification
): Promise<'off' | 'shadow' | 'sent' | 'queued' | 'no-webhook' | 'invalid-webhook'> {
  const mode = moduleMode(bot, 'discordFeeds');
  const label = DISCORD_FEED_LABELS[notification.feed];
  if (mode === 'off') return 'off';
  if (mode === 'shadow') {
    await recordShadow(bot, {
      module: 'discordFeeds',
      action: `discord:${notification.feed}`,
      targetId: notification.dedupeKey,
      detail: `[${label}] ${notification.title}`,
    });
    return 'shadow';
  }
  const webhook = webhookFor(bot, notification);
  if (!webhook) return 'no-webhook';
  if (!isDiscordWebhookUrl(webhook)) {
    await recordError(
      'discord',
      new Error(
        `Webhook feed ${notification.feed} non valido (serve https://discord.com/api/webhooks/…)`
      )
    );
    return 'invalid-webhook';
  }
  const payload = buildDiscordPayload({
    embed: buildEmbed({
      title: notification.title,
      description: notification.description,
      url: notification.url,
      color: notification.color ?? FEED_COLORS[notification.feed],
      fields: notification.fields,
    }),
    pingText: bot.discordPingText,
  });
  try {
    await postWebhook(webhook, payload);
    return 'sent';
  } catch (error) {
    console.error('[botolabot][discord] invio fallito, accodo', error);
    await enqueue({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      webhook,
      payload,
      attempts: 1,
      nextAttemptAtMs: Date.now() + 60_000,
      feed: notification.feed,
    }).catch((queueError: unknown) => recordError('discord-queue', queueError));
    return 'queued';
  }
}

/** Retry coda Discord, chiamato dallo scheduler maintenance. */
export async function flushDiscordQueue(): Promise<{ sent: number; dropped: number; pending: number }> {
  const raw = await redis.get(QUEUE_KEY);
  const queue: QueuedNotification[] = raw
    ? (JSON.parse(raw) as QueuedNotification[])
    : [];
  if (queue.length === 0) return { sent: 0, dropped: 0, pending: 0 };
  const now = Date.now();
  const remaining: QueuedNotification[] = [];
  let sent = 0;
  let dropped = 0;
  for (const item of queue) {
    if (item.nextAttemptAtMs > now) {
      remaining.push(item);
      continue;
    }
    try {
      await postWebhook(item.webhook, item.payload);
      sent++;
    } catch {
      if (item.attempts >= MAX_ATTEMPTS) {
        dropped++;
        await recordError(
          'discord',
          new Error(`Notifica feed ${item.feed} abbandonata dopo ${MAX_ATTEMPTS} tentativi`)
        );
      } else {
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
          nextAttemptAtMs: now + item.attempts * 5 * 60_000,
        });
      }
    }
  }
  await redis.set(QUEUE_KEY, JSON.stringify(remaining));
  return { sent, dropped, pending: remaining.length };
}

/** Notifica interna ai mod via modmail (folder Notifications). */
export async function notifyModmail(subject: string, bodyMarkdown: string): Promise<void> {
  await reddit.modMail.createModNotification({
    subject: truncate(subject, 100),
    bodyMarkdown,
    subredditId: context.subredditId,
  });
}
