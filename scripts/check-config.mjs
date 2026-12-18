// Verifica coerenza devvit.json <-> codice: nomi/default settings, endpoint.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(root, 'devvit.json'), 'utf8'));
const settingsTs = readFileSync(join(root, 'src/core/settings.ts'), 'utf8');
const indexTs = readFileSync(join(root, 'src/index.ts'), 'utf8');

const errors = [];

// Settings dichiarate in devvit.json (gruppi appiattiti)
const declared = new Map();
for (const group of Object.values(config.settings?.subreddit ?? {})) {
  for (const [name, field] of Object.entries(group.fields ?? {})) {
    if (declared.has(name)) errors.push(`setting duplicata: ${name}`);
    declared.set(name, field);
  }
}

// Default nel codice
const defaultsBlock = settingsTs.match(
  /SETTING_DEFAULTS[^=]*=\s*\{([\s\S]*?)\n\};/
)?.[1];
if (!defaultsBlock) errors.push('SETTING_DEFAULTS non trovato');
const coded = new Set(
  [...(defaultsBlock ?? '').matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1])
);

for (const name of declared.keys()) {
  if (!coded.has(name)) errors.push(`setting in devvit.json senza default nel codice: ${name}`);
}
for (const name of coded) {
  if (!declared.has(name)) errors.push(`default nel codice senza setting in devvit.json: ${name}`);
}
for (const [name, field] of declared) {
  if (name.endsWith('Mode') && field.defaultValue !== 'off') {
    errors.push(`modalità ${name} deve partire OFF, trovato ${field.defaultValue}`);
  }
}

// Endpoint dichiarati devono esistere nel routing
const endpoints = [
  ...Object.values(config.triggers ?? {}),
  ...(config.menu?.items ?? []).map((item) => item.endpoint),
  ...Object.values(config.forms ?? {}),
  ...Object.values(config.scheduler?.tasks ?? {}).map((task) => task.endpoint),
];
for (const endpoint of endpoints) {
  if (!indexTs.includes(`'${endpoint}'`)) {
    errors.push(`endpoint dichiarato ma non instradato in src/index.ts: ${endpoint}`);
  }
}

if (config.name.length > 20) errors.push('nome app oltre 20 caratteri');
const domains = config.permissions?.http?.domains ?? [];
if (JSON.stringify(domains) !== JSON.stringify(['discord.com'])) {
  errors.push(`domini fetch attesi [discord.com], trovati ${JSON.stringify(domains)}`);
}

if (errors.length > 0) {
  console.error('check-config FALLITO:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log(
  `check-config OK: ${declared.size} settings, ${endpoints.length} endpoint, tutti i moduli OFF di default`
);
