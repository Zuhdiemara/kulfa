// Shared helpers for the HTTP suites: one cookie jar per suite, role switching, and step reporting.
export function client(BASE) {
  const jar = {};
  const cookies = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  async function raw(path, body, headers = {}, method) {
    const res = await fetch(BASE + path, { method: method || (body !== undefined ? 'POST' : 'GET'), headers: { cookie: cookies(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const text = await res.text(); let j; try { j = JSON.parse(text); } catch { j = text; }
    return { status: res.status, json: j, headers: res.headers };
  }
  async function call(path, body, expect = 200, headers = {}) {
    const r = await raw(path, body, headers);
    if (r.status !== expect) throw new Error(`${path} → ${r.status} (expected ${expect}): ${JSON.stringify(r.json).slice(0, 300)}`);
    return r.json;
  }
  const as = (u) => call('/api/session', { user: u });
  return { raw, call, as, jar };
}
export function runner() {
  let n = 0, failed = 0;
  return {
    async step(name, fn) { n++; try { await fn(); console.log(`✔ ${name}`); } catch (e) { failed++; console.log(`✖ ${name}\n   ${e.message}`); } },
    done() { console.log(`\n${n - failed}/${n} passed`); process.exit(failed ? 1 : 0); },
  };
}
export const ok = (c, m) => { if (!c) throw new Error(m); };
