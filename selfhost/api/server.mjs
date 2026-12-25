/**
 * The API (apps/api) outside Cloudflare: accounts, sync, friends and rooms for
 * online matches, on workerd, with everything kept under DATA.
 *
 *   ORIGIN               the site's address, https://darts.example.org
 *   OIDC_ISSUER          who signs people in, as its tokens name it
 *   OIDC_CLIENT_ID, OIDC_CLIENT_SECRET
 *   DATA                 where it is kept (/data)
 *   HOST, PORT           0.0.0.0, 8787
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { ORIGIN, OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, DATA = '/data', HOST = '0.0.0.0', PORT = '8787' } = process.env;
for (const [name, value] of Object.entries({ ORIGIN, OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET })) {
  if (!value) throw new Error(`${name} is not set`);
}

// workerd will not start without certificates to trust, and slim images have none: Node's own, then.
if (!process.env.SSL_CERT_FILE && !existsSync('/etc/ssl/certs/ca-certificates.crt')) {
  process.env.SSL_CERT_FILE = join(tmpdir(), 'node-certificates.pem');
  writeFileSync(process.env.SSL_CERT_FILE, rootCertificates.join('\n'));
}

const runtime = new Miniflare(convertV4MiniflareOptions({
  name: 'treblewise-api',
  modules: true,
  scriptPath: here('worker.mjs'),
  compatibilityDate: '2026-05-01',
  host: HOST,
  port: Number(PORT),
  // As in apps/api/wrangler.jsonc.
  d1Databases: { DB: 'treblewise-api' },
  durableObjects: { ROOMS: { className: 'Room', useSQLite: true }, PRESENCE: { className: 'Presence', useSQLite: true } },
  ratelimits: {
    CALLS: { namespace_id: '3302', simple: { limit: 30, period: 60 } },
    SYNC: { namespace_id: '3303', simple: { limit: 600, period: 60 } },
  },
  // LOCAL: outside Cloudflare there are no jurisdictions to ask for.
  bindings: { LOCAL: '1', ORIGIN: ORIGIN.replace(/\/$/, ''), OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET },
  resourcePersistencePath: DATA,
  cf: false,
  enableDevRegistry: false,
  telemetry: { enabled: false },
  logRequests: false,
}));

async function stop() {
  await runtime.dispose();
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

await runtime.ready;
const db = await runtime.getD1Database('DB');
await db.prepare('CREATE TABLE IF NOT EXISTS migrated (file TEXT PRIMARY KEY)').run();
const done = new Set((await db.prepare('SELECT file FROM migrated').all()).results.map(({ file }) => file));
for (const file of readdirSync(here('migrations')).sort()) {
  if (done.has(file)) continue;
  // Each file at once with the note that it ran, so a crash cannot leave half of one behind.
  const statements = readFileSync(here(`migrations/${file}`), 'utf8')
    .replace(/--.*$/gm, '')
    .split(';')
    .map((one) => one.trim())
    .filter(Boolean);
  await db.batch([...statements.map((one) => db.prepare(one)), db.prepare('INSERT INTO migrated VALUES (?1)').bind(file)]);
  console.log(`migrated: ${file}`);
}
console.log(`treblewise API for ${ORIGIN}, on ${HOST}:${PORT}`);
