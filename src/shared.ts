// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { permissions } from './auth.ts';
import { versionOn } from './cost.ts';
import { type VisionEnv } from './llm.ts';
import { now } from './store.ts';
import type { Data } from './types.ts';
import { appEnv, type PlatformEnv } from './platform.ts';

export interface Env extends VisionEnv, PlatformEnv { DB: D1Database; ASSETS: Fetcher; AI_DAILY_CAP?: string; DEMO_RETENTION_HOURS?: string; TODAY?: string }
export const VERSION = '1.0';
export const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
export const cookie = (req: Request, k: string) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(`${k}=`))?.slice(k.length + 1) || null;
export const setCookie = (k: string, v: string) => `${k}=${v}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=172800`;
// Security headers on every response. The page loads fonts from Google Fonts only; no inline scripts.
export function secure(r: Response) {
  const h = new Headers(r.headers);
  h.set('x-content-type-options', 'nosniff'); h.set('referrer-policy', 'strict-origin-when-cross-origin'); h.set('x-frame-options', 'DENY');
  // Voice logging and mobile document capture are first-party features; embedded/cross-origin content gets neither.
  h.set('permissions-policy', 'camera=(self), microphone=(self), geolocation=()');
  if (!h.has('content-security-policy')) h.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
export const withCookies = (r: Response, cookies: string[]) => { for (const c of cookies) r.headers.append('set-cookie', c); return r; };
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const todayKsa = (env: Env) => env.TODAY || new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
export async function sha256(b: ArrayBuffer) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join(''); }
export function uploadMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => bytes[i] === x)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  if (bytes.length >= 5 && new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-') return 'application/pdf';
  return null;
}
export async function scanUpload(env: Env, bytes: ArrayBuffer, hash: string) {
  if (!env.MALWARE_SCAN_URL) return appEnv(env) === 'demo' ? null : 'Document scanning is not configured; uploads are disabled outside the demo.';
  const res = await (env.FETCH || fetch)(env.MALWARE_SCAN_URL, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-content-sha256': hash, ...(env.MALWARE_SCAN_SECRET ? { authorization: `Bearer ${env.MALWARE_SCAN_SECRET}` } : {}) }, body: bytes }).catch(() => null);
  if (!res?.ok) return 'The document scanner is unavailable. Nothing was stored.';
  const verdict: any = await res.json().catch(() => null);
  return verdict?.clean === true ? null : 'The document failed the security scan and was not stored.';
}
export const d0 = (who: unknown) => (typeof who === 'string' && /^U-[A-Z0-9]+$/.test(who) ? who : 'U-CC');
export async function body(req: Request) { try { return (await req.json()) as any; } catch { return {}; } }



export function recipeCoverage(d: Data) {
  let covered = 0, total = 0; const missing = new Map<string, number>();
  for (const s of d.sales) {
    if (s.sale_date < d.period_from || s.sale_date > d.period_to || s.flag !== 'normal') continue;
    total += s.net;
    const r = d.recipes.find((x) => x.menu_item_id === s.menu_item_id && x.kind !== 'prep');
    if (r && versionOn(r, s.sale_date)) covered += s.net; else missing.set(s.menu_item_id, (missing.get(s.menu_item_id) || 0) + s.net);
  }
  return { pct: total ? r2(covered / total * 100) : null, missing: [...missing.entries()].map(([id, net]) => ({ menu_item_id: id, name_en: d.menu.find((m) => m.id === id)?.name_en, net: r2(net) })) };
}

