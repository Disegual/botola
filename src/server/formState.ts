import { reddit, redis } from '@devvit/web/server';
import { mergeTechnicalValues } from '../core/logic.js';

/**
 * Stato tecnico dei form (ID contenuto/post, autore, permalink, motivi).
 * I campi tecnici sono disabled: non modificabili dai mod. Se al submit
 * i valori disabled non arrivano nel payload, vengono recuperati da
 * Redis, dove sono salvati quando il form viene mostrato (TTL 30 minuti,
 * chiave per username mod + nome form). Se i valori arrivano, vincono loro.
 */

const FORM_STATE_TTL_SECONDS = 30 * 60;

const formStateKey = (formName: string, username: string): string =>
  `formState:${formName}:${username.toLocaleLowerCase('en-US')}`;

export async function currentModUsername(): Promise<string> {
  const user = await reddit.getCurrentUser().catch(() => undefined);
  return user?.username ?? '';
}

/** Salva lo stato tecnico quando un form viene mostrato. Best-effort. */
export async function saveFormState(
  formName: string,
  data: Record<string, string>
): Promise<void> {
  const username = await currentModUsername();
  if (!username) return;
  await redis
    .set(formStateKey(formName, username), JSON.stringify(data), {
      expiration: new Date(Date.now() + FORM_STATE_TTL_SECONDS * 1000),
    })
    .catch(() => undefined);
}

/**
 * Al submit: completa i valori tecnici mancanti/vuoti con lo stato
 * salvato in Redis per questo mod e questo form.
 */
export async function withFormStateFallback(
  formName: string,
  values: Record<string, unknown>,
  technicalKeys: readonly string[]
): Promise<Record<string, unknown>> {
  const missing = technicalKeys.some((key) => {
    const value = values[key];
    return typeof value !== 'string' || value.trim() === '';
  });
  if (!missing) return values;
  const username = await currentModUsername();
  if (!username) return values;
  try {
    const raw = await redis.get(formStateKey(formName, username));
    if (!raw) return values;
    const stored = JSON.parse(raw) as Record<string, unknown>;
    return mergeTechnicalValues(values, stored, technicalKeys);
  } catch {
    return values;
  }
}
