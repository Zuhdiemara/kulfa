import { envWith } from '../llm.ts';
// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { aiAllowed } from '../aiusage.ts';
import { answer } from '../assistant.ts';
import { require } from '../auth.ts';
import { audit, now, uid } from '../store.ts';
import { body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function assistantRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Assistant ----------------------------------------------------------------------------------------------------
  if (p === '/api/assistant' && M === 'POST') {
    require(user, 'assistant');
    const b = await body(req), q = String(b.question || '').trim().slice(0, 500);
    if (!q) return bad('Ask a question');
    const t0 = Date.now();
    const allowed = await aiAllowed(db, env, S, d.policy);
    const a = await answer(envWith(env, { AI_OFF: !allowed || b.rules_only }), d, user, q, b.lang === 'ar' ? 'ar' : 'en');
    await db.batch([db.prepare('INSERT INTO agent_runs (sb, id, actor, question, tools, model, ms, at) VALUES (?,?,?,?,?,?,?,?)').bind(S, uid('AR'), user.id, q, JSON.stringify(a.tools), a.summary_by, Date.now() - t0, at), audit(db, S, user, 'assistant_asked', 'agent_run', null, { intent: a.intent, tools: a.tools.map((x) => x.name) })]);
    return ok(a);
  }

  return null;
}
