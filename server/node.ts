// Kulfa in a container (assessment INF-1, INF-2): the same Worker code served by Node with PostgreSQL and an object
// store, for hosting in a Saudi region (OCI Riyadh, Google Cloud Dammam) or any Kubernetes / container service.
//   DATABASE_URL=postgres://… PORT=8080 node server/node.ts
// Optional: DOCS_DIR (mounted volume) or S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY (object store);
// TRUST_PROXY=true behind a load balancer that sets X-Forwarded-Proto/Host; MIGRATE=false to skip migrations at start.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import worker from '../src/worker.ts';
import { PgD1, primaryKeys } from '../src/db/pg.ts';
import { migrate, migrationFiles } from '../src/db/pgmigrate.ts';
import { FsBucket, S3Bucket } from '../src/db/bucket.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = join(root, 'public'), MIGRATIONS = join(root, 'migrations');
const E = process.env;
if (!E.DATABASE_URL) { console.error('DATABASE_URL is required'); process.exit(1); }

const pool = new pg.Pool({ connectionString: E.DATABASE_URL, max: Number(E.DB_POOL || 10), ssl: E.DB_SSL === 'require' ? { rejectUnauthorized: E.DB_SSL_VERIFY !== 'false' } : undefined });
if (E.MIGRATE !== 'false') { const done = await migrate(pool, MIGRATIONS); if (done.length) console.log(JSON.stringify({ at: 'migrate', applied: done })); }
const DB = new PgD1(pool, primaryKeys(migrationFiles(MIGRATIONS)));
const DOCS = E.S3_ENDPOINT ? new S3Bucket({ endpoint: E.S3_ENDPOINT, bucket: E.S3_BUCKET!, region: E.S3_REGION || 'me-riyadh-1', accessKey: E.S3_ACCESS_KEY!, secretKey: E.S3_SECRET_KEY! })
  : E.DOCS_DIR ? new FsBucket(E.DOCS_DIR) : undefined;

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const ASSETS = {
  async fetch(req: Request): Promise<Response> {
    let path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/' || path === '') path = '/index.html';
    const file = normalize(join(PUBLIC, path));
    if (!file.startsWith(PUBLIC) || path.startsWith('/_')) return new Response('Not found', { status: 404 });
    try {
      if (!(await stat(file)).isFile()) throw new Error();
      return new Response(new Uint8Array(await readFile(file)), { headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': path === '/index.html' || path === '/sw.js' ? 'no-cache' : 'public, max-age=300' } });
    } catch { return new Response('Not found', { status: 404 }); }
  },
};
// Configuration comes from the environment, exactly as Worker vars and secrets do.
const env: any = { ...E, DB, ASSETS, ...(DOCS ? { DOCS } : {}) };
const pending = new Set<Promise<unknown>>();
const ctx = { waitUntil: (p: Promise<unknown>) => { pending.add(p); p.finally(() => pending.delete(p)); }, passThroughOnException() {} };

async function toRequest(req: IncomingMessage): Promise<Request> {
  const proto = E.TRUST_PROXY === 'true' ? String(req.headers['x-forwarded-proto'] || 'http').split(',')[0] : 'http';
  const host = (E.TRUST_PROXY === 'true' && req.headers['x-forwarded-host']) || req.headers.host || 'localhost';
  const chunks: Buffer[] = []; let size = 0;
  if (req.method !== 'GET' && req.method !== 'HEAD') for await (const c of req) { size += c.length; if (size > 7_000_000) throw Object.assign(new Error('too large'), { status: 413 }); chunks.push(c); }
  const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  return new Request(`${proto}://${host}${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
}
async function send(res: ServerResponse, r: Response) {
  const h: Record<string, string | string[]> = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
  const cookies = r.headers.getSetCookie?.() || []; if (cookies.length) h['set-cookie'] = cookies;
  res.writeHead(r.status, h);
  res.end(r.body ? Buffer.from(await r.arrayBuffer()) : undefined);
}
const server = createServer(async (req, res) => {
  try { await send(res, await worker.fetch(await toRequest(req), env, ctx as any)); }
  catch (e: any) { res.writeHead(e?.status || 500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: e?.status === 413 ? 'Request body is too large.' : 'Something went wrong.' })); }
});

// Scheduled work, as the Worker's cron triggers do: every 5 minutes (outbox), and daily at 03:17 UTC (retention).
const tick = (cron: string) => worker.scheduled({ cron, scheduledTime: Date.now(), noRetry() {} } as any, env).catch((e: any) => console.error(JSON.stringify({ at: 'cron', cron, error: String(e?.message || e) })));
const every5 = setInterval(() => tick('*/5 * * * *'), 5 * 60_000);
const daily = setInterval(() => { const n = new Date(); if (n.getUTCHours() === 3 && n.getUTCMinutes() === 17) tick('17 3 * * *'); }, 60_000);

const port = Number(E.PORT || 8080);
server.listen(port, () => console.log(JSON.stringify({ at: 'listening', port, db: 'postgresql', docs: DOCS ? (E.S3_ENDPOINT ? 's3' : 'fs') : 'database' })));
const stop = async () => { clearInterval(every5); clearInterval(daily); server.close(); await Promise.allSettled([...pending]); await pool.end(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
