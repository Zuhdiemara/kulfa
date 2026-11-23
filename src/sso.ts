// Sign-in modes, chosen by AUTH_MODE:
//   demo       (default) visitors pick a fictional persona; each gets a private sandbox. For demos only.
//   oidc       the client's identity provider (Microsoft Entra ID, Okta, Google Workspace, Keycloak…) via OpenID Connect
//              authorization code + PKCE. The id_token is verified against the provider's published keys.
//   cf-access  Cloudflare Access in front of the app (it can itself federate to Entra ID/Okta); the app verifies the
//              Access JWT on every request.
// In both real modes, the user's role and locations come from their identity-provider groups through ROLE_MAP, so access is
// managed where the client already manages people. Sessions are short-lived signed cookies; nothing is stored server-side.
import type { Role, User } from './types.ts';

export interface AuthEnv {
  AUTH_MODE?: string; SESSION_SECRET?: string; SESSION_HOURS?: string;
  OIDC_ISSUER?: string; OIDC_CLIENT_ID?: string; OIDC_CLIENT_SECRET?: string; OIDC_REDIRECT_URI?: string; OIDC_SCOPES?: string; OIDC_ROLE_CLAIM?: string;
  CF_ACCESS_TEAM_DOMAIN?: string; CF_ACCESS_AUD?: string;
  /** JSON: { "<group or email>": { "role": "branch_manager", "locations": ["B1"] } } — first match wins, in the order of the user's groups. */
  ROLE_MAP?: string;
  /** Roles that need multi-factor sign-in (comma list); empty string turns the rule off. */
  REQUIRE_MFA_ROLES?: string;
  FETCH?: typeof fetch;
}
export type AuthMode = 'demo' | 'oidc' | 'cf-access';
export const authMode = (env: AuthEnv): AuthMode => (env.AUTH_MODE === 'oidc' || env.AUTH_MODE === 'cf-access' ? env.AUTH_MODE : 'demo');
const ROLES: Role[] = ['ceo', 'cost_controller', 'procurement', 'warehouse', 'branch_manager', 'receiver', 'driver', 'kitchen', 'admin'];

/** Configuration problems for the chosen mode (empty = ready). Never includes secret values. */
export function authProblems(env: AuthEnv): string[] {
  const m = authMode(env), out: string[] = [];
  if (m === 'demo') return out;
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) out.push('SESSION_SECRET must be set (32+ characters)');
  if (m === 'oidc') for (const k of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'] as const) if (!env[k]) out.push(`${k} is not set`);
  if (m === 'cf-access') for (const k of ['CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD'] as const) if (!env[k]) out.push(`${k} is not set`);
  try { const map = roleMap(env); if (!Object.keys(map).length) out.push('ROLE_MAP is empty: nobody would get a role'); } catch { out.push('ROLE_MAP is not valid JSON'); }
  return out;
}

// --- base64url, HMAC sessions -------------------------------------------------------------------------------------------
const enc = new TextEncoder();
export const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const hmacKey = (secret: string) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
export async function sign(secret: string, payload: object): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64u(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body)))}`;
}
export async function unsign<T = any>(secret: string, token: string | null | undefined): Promise<T | null> {
  if (!token || !secret) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), unb64u(sig), enc.encode(body)).catch(() => false);
  if (!ok) return null;
  try { const p = JSON.parse(new TextDecoder().decode(unb64u(body))); return p.exp && p.exp < Date.now() / 1000 ? null : p; } catch { return null; }
}

// --- JWT verification against a JWKS (RS256 / ES256) --------------------------------------------------------------------
const jwksCache = new Map<string, { at: number; keys: any[] }>();
async function jwks(url: string, f: typeof fetch) {
  const hit = jwksCache.get(url);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.keys;
  const res = await f(url); if (!res.ok) throw new Error(`JWKS ${res.status}`);
  const keys = ((await res.json()) as any).keys || [];
  jwksCache.set(url, { at: Date.now(), keys }); return keys;
}
export async function verifyJwt(token: string, jwksUrl: string, opts: { iss: string; aud: string; nonce?: string; f?: typeof fetch; now?: number }): Promise<any> {
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) throw new Error('Malformed token');
  const header = JSON.parse(new TextDecoder().decode(unb64u(h))), claims = JSON.parse(new TextDecoder().decode(unb64u(p)));
  const keys = await jwks(jwksUrl, opts.f || fetch), jwk = keys.find((k: any) => k.kid === header.kid) || (keys.length === 1 ? keys[0] : null);
  if (!jwk) throw new Error('Unknown signing key');
  const alg = header.alg === 'ES256' ? { name: 'ECDSA', namedCurve: 'P-256' } : header.alg === 'RS256' ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } : null;
  if (!alg) throw new Error(`Unsupported alg ${header.alg}`);
  const key = await crypto.subtle.importKey('jwk', jwk, alg as any, false, ['verify']);
  const ok = await crypto.subtle.verify(header.alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : alg as any, key, unb64u(s), enc.encode(`${h}.${p}`));
  if (!ok) throw new Error('Bad signature');
  const now = opts.now ?? Date.now() / 1000;
  if (claims.iss !== opts.iss) throw new Error('Wrong issuer');
  if (!(Array.isArray(claims.aud) ? claims.aud.includes(opts.aud) : claims.aud === opts.aud)) throw new Error('Wrong audience');
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new Error('Expired');
  if (claims.nbf && claims.nbf > now + 60) throw new Error('Not yet valid');
  if (opts.nonce !== undefined && claims.nonce !== opts.nonce) throw new Error('Wrong nonce');
  return claims;
}

// --- Claims → Kulfa user -------------------------------------------------------------------------------------------------
export function roleMap(env: AuthEnv): Record<string, { role: Role; locations?: string[] }> {
  const m = env.ROLE_MAP ? JSON.parse(env.ROLE_MAP) : {};
  for (const [k, v] of Object.entries<any>(m)) if (!ROLES.includes(v?.role)) throw new Error(`ROLE_MAP ${k}: unknown role`);
  return m;
}
/** Maps identity-provider claims to a user. Groups are matched first, then the email. Null = no role: access denied. */
/** The stable Kulfa id of a company account (from the token's subject). */
export const ssoId = (claims: any) => `SSO-${String(claims.sub || claims.email || claims.preferred_username || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24).toUpperCase()}`;
export const emailOf = (claims: any) => String(claims.email || claims.preferred_username || '').toLowerCase() || null;
export function userFromClaims(env: AuthEnv, claims: any): User | null {
  const map = roleMap(env), claim = env.OIDC_ROLE_CLAIM || 'groups';
  const groups: string[] = [...(Array.isArray(claims[claim]) ? claims[claim] : claims[claim] ? [claims[claim]] : []), ...(Array.isArray(claims.roles) ? claims.roles : [])];
  const email = String(claims.email || claims.preferred_username || '').toLowerCase();
  const hit = [...groups, email].map((g) => map[g]).find(Boolean);
  if (!hit) return null;
  return { id: ssoId(claims), name: String(claims.name || email || claims.sub || ''), role: hit.role, locations: hit.locations?.length ? hit.locations : ['*'] };
}

// --- Multi-factor sign-in for privileged roles (S-4) -------------------------------------------------------------------
/** Roles that must sign in with a second factor (REQUIRE_MFA_ROLES; default: everyone who approves money or changes settings). */
export const mfaRoles = (env: { REQUIRE_MFA_ROLES?: string }) => (env.REQUIRE_MFA_ROLES ?? 'ceo,cost_controller,procurement,admin').split(',').map((x) => x.trim()).filter(Boolean);
/** True when the identity provider says a second factor was used (OIDC amr / acr; Entra, Okta, Google and Keycloak all set one). */
export function hasMfa(claims: any): boolean {
  const amr: string[] = Array.isArray(claims?.amr) ? claims.amr.map(String) : [];
  if (amr.some((m) => ['mfa', 'otp', 'hwk', 'swk', 'fido', 'sms', 'tel', 'face', 'fpt', 'iris', 'pop', 'wia+mfa'].includes(m.toLowerCase()))) return true;
  return /mfa|multi|aal2|aal3|loa-?[34]/i.test(String(claims?.acr || ''));
}
/** Null when the sign-in may continue; otherwise the reason it is refused. */
export function mfaProblem(env: { REQUIRE_MFA_ROLES?: string }, role: string, claims: any): string | null {
  return mfaRoles(env).includes(role) && !hasMfa(claims) ? `The ${role.replace('_', ' ')} role needs multi-factor sign-in. Turn on MFA for your account (or ask IT for a conditional-access rule), then sign in again.` : null;
}

// --- OIDC authorization code + PKCE ---------------------------------------------------------------------------------------
const discovery = new Map<string, any>();
export async function oidcConfig(env: AuthEnv) {
  const iss = env.OIDC_ISSUER!.replace(/\/$/, '');
  if (!discovery.has(iss)) {
    const res = await (env.FETCH || fetch)(`${iss}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`OIDC discovery ${res.status}`);
    discovery.set(iss, await res.json());
  }
  return discovery.get(iss);
}
const rand = (n = 32) => b64u(crypto.getRandomValues(new Uint8Array(n)));
/** Only same-origin paths: '/x' is allowed, '//host', '/\\host' and absolute URLs are not (open-redirect guard). */
export const safeReturn = (r: string | null | undefined) => (typeof r === 'string' && /^\/(?![\/\\])[^\s]*$/.test(r) ? r : '/');
/** Starts sign-in: returns the provider URL to redirect to and a signed, short-lived state cookie value. */
export async function oidcStart(env: AuthEnv, origin: string, returnTo = '/') {
  const cfg = await oidcConfig(env), verifier = rand(48), state = rand(), nonce = rand();
  const challenge = b64u(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const redirect = env.OIDC_REDIRECT_URI || `${origin}/api/auth/callback`;
  const url = new URL(cfg.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: env.OIDC_CLIENT_ID!, redirect_uri: redirect, scope: env.OIDC_SCOPES || 'openid profile email', state, nonce, code_challenge: challenge, code_challenge_method: 'S256' })) url.searchParams.set(k, v);
  const cookie = await sign(env.SESSION_SECRET!, { state, nonce, verifier, returnTo: safeReturn(returnTo), exp: Math.floor(Date.now() / 1000) + 600 });
  return { url: url.toString(), cookie };
}
/** Finishes sign-in: checks state, exchanges the code, verifies the id_token, maps the user. */
export async function oidcFinish(env: AuthEnv, origin: string, params: URLSearchParams, stateCookie: string | null) {
  const st = await unsign<{ state: string; nonce: string; verifier: string; returnTo: string }>(env.SESSION_SECRET!, stateCookie);
  if (!st || st.state !== params.get('state')) throw new Error('Sign-in expired or state mismatch. Start again.');
  if (params.get('error')) throw new Error(`The identity provider said: ${params.get('error_description') || params.get('error')}`);
  const cfg = await oidcConfig(env), f = env.FETCH || fetch;
  const res = await f(cfg.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({
    grant_type: 'authorization_code', code: params.get('code') || '', redirect_uri: env.OIDC_REDIRECT_URI || `${origin}/api/auth/callback`,
    client_id: env.OIDC_CLIENT_ID!, client_secret: env.OIDC_CLIENT_SECRET!, code_verifier: st.verifier }) });
  if (!res.ok) throw new Error(`Token exchange failed (${res.status})`);
  const tok: any = await res.json();
  const claims = await verifyJwt(tok.id_token, cfg.jwks_uri, { iss: cfg.issuer, aud: env.OIDC_CLIENT_ID!, nonce: st.nonce, f });
  return { claims, returnTo: st.returnTo };
}

/** Cloudflare Access: verifies the Access JWT the edge adds to every request. */
export async function accessClaims(env: AuthEnv, req: Request) {
  const tok = req.headers.get('cf-access-jwt-assertion');
  if (!tok) return null;
  const team = `https://${env.CF_ACCESS_TEAM_DOMAIN!.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  return verifyJwt(tok, `${team}/cdn-cgi/access/certs`, { iss: team, aud: env.CF_ACCESS_AUD!, f: env.FETCH }).catch(() => null);
}

/** A signed session for a mapped user (8 hours by default). */
export const sessionFor = (env: AuthEnv, u: User & { email?: string; mfa?: boolean }) => sign(env.SESSION_SECRET!, { u, exp: Math.floor(Date.now() / 1000) + 3600 * Number(env.SESSION_HOURS || 8) });
export const sessionUser = async (env: AuthEnv, token: string | null) => (await unsign<{ u: User & { email?: string; mfa?: boolean } }>(env.SESSION_SECRET!, token))?.u ?? null;
