// Kulfa demo API (Cloudflare Worker + D1). Every route resolves the visitor's sandbox and demo persona, checks the
// role and location on the server, and writes an audit event with every change.
import { readInvoice } from '../invoice.ts';
import { planCheck } from './saas.ts';
import { poCandidates } from '../procurement.ts';
import { aiAllowed } from '../aiusage.ts';
import { semanticMatch } from '../matching.ts';
import { can, require, sees, separate } from '../auth.ts';
import { blocking, buildInvoice, manualExtraction, postingFor, sampleExtraction, SAMPLES, validate } from '../invoice.ts';
import { sampleSvg } from '../samples.ts';
import { audit, putAlert, putInvoice, putMovement, putOutbox, putPrice, putSupplierItem, uid } from '../store.ts';
import { purchaseDoc } from '../posconnector.ts';
import type { Invoice } from '../types.ts';
import { drainOutbox } from '../integrations.ts';
import { json, r2, sha256, uploadMime, scanUpload, body } from '../shared.ts';
import type { Ctx } from './ctx.ts';


export async function invoicesRoutes(c: Ctx): Promise<Response | null> {
  const { req, env, url, p, M, d, user, db, S, at, ok, bad, loc, name, headers, waitUntil } = c;
  // --- Invoices ---------------------------------------------------------------------------------------------------------
  if (p === '/api/invoices' && M === 'GET') {
    const list = d.invoices.filter((i) => sees(user, i.location_id) || can(user, 'invoice_approve')).filter((i) => i.adapter !== 'history' || url.searchParams.get('all'))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100);
    return ok({ invoices: list.map((i) => ({ ...i, checks: i.status === 'review' ? validate(d, i) : [] })), samples: SAMPLES, history: d.invoices.filter((i) => i.adapter === 'history').length });
  }
  if (p === '/api/invoices/upload' && M === 'POST') {
    const b = await body(req);
    const location = b.location || (b.sample && SAMPLES[b.sample]?.location) || user.locations[0];
    require(user, 'invoice_upload', location === '*' ? null : location);
    const limit = await planCheck(c, 'invoices'); if (limit) return json({ error: limit, code: 'plan_limit' }, 429, headers);
    if (!loc(location)) return bad('Choose a location for this invoice');
    let readAttempts: import('../invoice.ts').ReadAttempt[] = [];
    let ex: import('../invoice.ts').Extraction | null = null, hash: string | null = null, docId = uid('DOC'), stmts: D1PreparedStatement[] = [];
    if (b.sample) {
      if (!SAMPLES[b.sample]) return bad('Unknown sample');
      ex = sampleExtraction(d, b.sample); hash = `sample:${b.sample}`;
      stmts.push(db.prepare('INSERT INTO documents (sb, id, hash, name, mime, size, data, sample, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, docId, hash, `${b.sample}.png`, 'image/png', 0, null, b.sample, user.id, at));
    } else {
      const mime = String(b.mime || ''), data = String(b.data || '');
      if (!['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(mime)) return bad('Upload a photo (PNG, JPEG or WebP) or a PDF.');
      if (data.length > 5_600_000) return bad('The file is larger than 4 MB.');
      let bytes: Uint8Array; try { bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); } catch { return bad('The uploaded file is not valid base64.'); }
      if (!bytes.length || bytes.length > 4_194_304) return bad('The file is empty or larger than 4 MB.');
      const detected = uploadMime(bytes); if (!detected || detected !== mime) return bad('The file contents do not match its declared type.');
      const raw = Uint8Array.from(bytes).buffer;
      hash = await sha256(raw);
      const scanProblem = await scanUpload(env, raw, hash); if (scanProblem) return bad(scanProblem, scanProblem.includes('failed') ? 422 : 503);
      // Documents go to R2 when a bucket is bound (production), otherwise into D1 (demo / small pilot).
      if (env.DOCS) await env.DOCS.put(`${S}/${docId}`, bytes, { httpMetadata: { contentType: mime }, customMetadata: { sha256: hash!, by: user.id } });
      stmts.push(db.prepare('INSERT INTO documents (sb, id, hash, name, mime, size, data, sample, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(S, docId, hash, String(b.name || 'upload').slice(0, 100), mime, bytes.length, env.DOCS ? `r2:${S}/${docId}` : data, null, user.id, at));
      if (mime !== 'application/pdf' && (await aiAllowed(db, env, S, d.policy))) {
        const read = await readInvoice(env as any, mime, data);
        ex = read.ex; readAttempts = read.attempts;
      }
      ex ||= manualExtraction();
      if (mime === 'application/pdf') ex.note = 'PDF reading needs a document-AI service (paid tier). In the free demo, enter the fields by hand or upload a photo.';
    }
    const inv = buildInvoice(d, ex!, { id: uid('INV'), location, by: user.id, at, document_id: docId, doc_hash: hash });
    (inv as any).extraction = readAttempts.length ? { ...ex, attempts: readAttempts } : ex;
    // Idea 5: lines the word rules could not map confidently get an embedding suggestion (still to be confirmed).
    const weak = inv.lines.filter((l) => l.source_desc && (!l.item_id || (l.match_score ?? 1) < 0.6));
    if (weak.length && (await aiAllowed(db, env, S, d.policy))) for (const l of weak.slice(0, 6)) {
      const sm = await semanticMatch(env, d, l.source_desc!).catch(() => null);
      if (sm && sm.best.score >= 0.75 && sm.margin >= 0.03 && sm.best.score > (l.match_score ?? 0)) { l.item_id = sm.best.item_id; l.match_score = sm.best.score; l.factor ||= null; l.flags = [...new Set([...l.flags, 'suggested_mapping', 'semantic'])]; }
    }
    d.invoices.push(inv);
    const checks = validate(d, inv);
    inv.flags = checks.map((c) => c.code);
    await db.batch([...stmts, ...putInvoice(db, S, inv), audit(db, S, user, 'invoice_uploaded', 'invoice', inv.id, { adapter: inv.adapter, confidence: inv.confidence, checks: inv.flags })]);
    return ok({ invoice: inv, checks, note: ex!.note || null });
  }
  const invM = p.match(/^\/api\/invoices\/(INV-[A-Z0-9]+)(?:\/(edit|approve|reject))?$/);
  if (invM) {
    const inv = d.invoices.find((i) => i.id === invM[1]);
    if (!inv) return bad('No such invoice', 404);
    if (!sees(user, inv.location_id) && !can(user, 'invoice_approve')) return bad('This invoice is outside your access.', 403);
    if (!invM[2]) {
      const doc = inv.document_id ? await db.prepare('SELECT id, name, mime, size, sample, uploaded_by, uploaded_at, hash FROM documents WHERE sb = ? AND id = ?').bind(S, inv.document_id).first() : null;
      const items = d.items.filter((i) => i.status === 'active' && i.kind === 'raw').map((i) => ({ id: i.id, name_en: i.name_en, name_ar: i.name_ar, unit: i.base_unit }));
      const actions = (await db.prepare('SELECT * FROM review_actions WHERE sb = ? AND invoice_id = ? ORDER BY at').bind(S, inv.id).all()).results;
      return ok({ invoice: inv, checks: inv.status === 'review' ? validate(d, inv) : [], document: doc, items, suppliers: d.suppliers, actions, extraction: (inv as any).extraction || null, po_candidates: inv.status === 'review' ? poCandidates(d, inv) : [] });
    }
    if (inv.status !== 'review') return bad(`This invoice is ${inv.status}; it can't be changed.`, 409);
    const b = await body(req);
    if (b.version != null && Number(b.version) !== Number(inv.version || 0)) return bad('This invoice changed in another session. Reload it before continuing.', 409);
    if (invM[2] === 'edit') {
      require(user, 'invoice_review');
      const before = structuredClone(inv), acts: D1PreparedStatement[] = [];
      const log = (field: string, a: unknown, z: unknown) => acts.push(db.prepare('INSERT INTO review_actions (sb, id, invoice_id, actor, action, field, before, after, at) VALUES (?,?,?,?,?,?,?,?,?)').bind(S, uid('RA'), inv.id, user.id, 'edit', field, JSON.stringify(a ?? null), JSON.stringify(z ?? null), at));
      if (b.field) {
        const allowed = ['supplier_id', 'invoice_no', 'invoice_date', 'subtotal', 'vat', 'total', 'location_id', 'po_id'];
        if (!allowed.includes(b.field)) return bad('That field cannot be edited');
        let v = b.value === '' ? null : b.value;
        if (['subtotal', 'vat', 'total'].includes(b.field) && v != null) { v = Number(v); if (!isFinite(v)) return bad('Enter a number'); }
        if (b.field === 'invoice_date' && v != null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad('Use the format YYYY-MM-DD');
        if (b.field === 'supplier_id' && v != null && !d.suppliers.some((s) => s.id === v)) return bad('Unknown supplier');
        if (b.field === 'location_id' && (!loc(v) || !sees(user, v))) return bad('Choose one of your locations');
        if (b.field === 'po_id' && v != null && !d.orders.some((o) => o.id === v && o.supplier_id === inv.supplier_id)) return bad('Choose an order from this supplier');
        log(b.field, (inv as any)[b.field], v); (inv as any)[b.field] = v;
      }
      if (b.line_no) {
        const l = inv.lines.find((x) => x.line_no === Number(b.line_no));
        if (!l) return bad('No such line');
        if (b.exclude !== undefined) { log(`line${l.line_no}.excluded`, l.flags.includes('excluded'), !!b.exclude); l.flags = b.exclude ? [...new Set([...l.flags, 'excluded'])] : l.flags.filter((f) => f !== 'excluded'); }
        if (b.set) for (const k of ['qty', 'unit_price', 'line_total', 'unit', 'source_desc'] as const) if (k in b.set) {
          let v = b.set[k] === '' ? null : b.set[k];
          if (['qty', 'unit_price', 'line_total'].includes(k) && v != null) { v = Number(v); if (!isFinite(v) || v < 0) return bad('Enter a positive number'); }
          log(`line${l.line_no}.${k}`, (l as any)[k], v); (l as any)[k] = v;
        }
        if (b.map) {
          const it = d.items.find((i) => i.id === b.map.item_id && i.status === 'active');
          const factor = Number(b.map.factor);
          if (!it) return bad('Choose an active item');
          if (!(factor > 0)) return bad('Enter how many base units are in one invoice unit');
          log(`line${l.line_no}.map`, { item: l.item_id, factor: l.factor }, { item: it.id, factor });
          l.item_id = it.id; l.factor = factor; l.flags = l.flags.filter((f) => f !== 'suggested_mapping'); l.match_score = 1;
          // Remember this supplier's description, so the next invoice maps itself (a reviewed, attributed mapping).
          if (b.map.remember && inv.supplier_id && l.source_desc && can(user, 'mapping_edit')) {
            const si = { id: uid('SI'), supplier_id: inv.supplier_id, item_id: it.id, source_desc: l.source_desc, unit: l.unit || it.base_unit, factor, mapped_by: user.id, mapped_at: at };
            acts.push(putSupplierItem(db, S, si), audit(db, S, user, 'supplier_mapping_added', 'supplier_item', si.id, si));
          }
        }
      }
      const checks = validate(d, inv); inv.flags = checks.map((c) => c.code);
      await db.batch([...putInvoice(db, S, inv), ...acts, audit(db, S, user, 'invoice_edited', 'invoice', inv.id, { before: { flags: before.flags }, after: { flags: inv.flags } })]);
      return ok({ invoice: inv, checks });
    }
    if (invM[2] === 'reject') {
      require(user, 'invoice_approve');
      inv.status = 'rejected'; inv.approved_by = user.id; inv.approved_at = at;
      await db.batch([...putInvoice(db, S, inv), audit(db, S, user, 'invoice_rejected', 'invoice', inv.id, { reason: String(b.reason || '').slice(0, 300) })]);
      return ok({ invoice: inv });
    }
    // approve
    require(user, 'invoice_approve');
    const sod = separate(user.id, inv.created_by); if (sod) return bad(sod, 403);
    const checks = validate(d, inv), block = blocking(checks);
    if (block.length) return json({ error: 'Resolve the blocking checks first.', checks }, 409, headers);
    const post = postingFor(d, inv, user.id, at);
    const known = new Set(d.movements.map((m) => m.idem_key));
    if (post.movements.some((m) => known.has(m.idem_key))) return bad('This invoice was already posted.', 409);
    inv.status = 'approved'; inv.approved_by = user.id; inv.approved_at = at;
    const approvedEvent = { invoice_id: inv.id, supplier_id: inv.supplier_id, location_id: inv.location_id, total: inv.total, approved_by: user.id, summary: `Invoice ${inv.invoice_no || inv.id} approved`, summary_ar: `اعتُمدت الفاتورة ${inv.invoice_no || inv.id}` };
    await db.batch([...putInvoice(db, S, inv), ...post.movements.map((m) => putMovement(db, S, m)), ...post.prices.map((x) => putPrice(db, S, x)),
      ...post.alerts.map((a) => putAlert(db, S, { kind: a.kind, item_id: a.item_id, location_id: inv.location_id, severity: a.severity, detail: a.detail })),
      putOutbox(db, S, 'invoice.approved', approvedEvent), putOutbox(db, S, 'pos.purchase', purchaseDoc(d, inv)), ...post.alerts.map((a) => putOutbox(db, S, 'alert.created', { kind: a.kind, item_id: a.item_id, location_id: inv.location_id, severity: a.severity, detail: a.detail, summary: `Price alert: ${a.item_id}`, summary_ar: `تنبيه سعر: ${a.item_id}` })),
      audit(db, S, user, 'invoice_approved', 'invoice', inv.id, { movements: post.movements.map((m) => m.id), total: inv.total, alerts: post.alerts.length })]);
    waitUntil(drainOutbox(db, env));
    return ok({ invoice: inv, posted: post.movements.length, alerts: post.alerts });
  }
  const docM = p.match(/^\/api\/documents\/(DOC-[A-Z0-9]+)$/);
  if (docM) {
    const doc = await db.prepare('SELECT * FROM documents WHERE sb = ? AND id = ?').bind(S, docM[1]).first<any>();
    if (!doc) return bad('No such document', 404);
    const inv = d.invoices.find((i) => i.document_id === doc.id);
    if (inv && !sees(user, inv.location_id) && !can(user, 'invoice_approve')) return bad('This document is outside your access.', 403);
    if (doc.sample) { const svg = sampleSvg(d, doc.sample); return svg ? new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'cache-control': 'no-store' } }) : bad('No such sample', 404); }
    if (String(doc.data || '').startsWith('r2:')) {
      const obj = env.DOCS ? await env.DOCS.get(doc.data.slice(3)) : null;
      if (!obj) return bad('The stored file is not available.', 404);
      return new Response(obj.body, { headers: { 'content-type': doc.mime, 'cache-control': 'private, max-age=3600', 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' } });
    }
    // Structured documents (e-invoice XML, JSON) download as text; only images and PDFs display inline.
    if (!/^image\/(png|jpeg|webp)$|^application\/pdf$/.test(doc.mime)) return new Response(Uint8Array.from(atob(doc.data), (c) => c.charCodeAt(0)), { headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `attachment; filename="${String(doc.name).replace(/[^\w.-]/g, '_')}"`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
    return new Response(Uint8Array.from(atob(doc.data), (c) => c.charCodeAt(0)), { headers: { 'content-type': doc.mime, 'cache-control': 'private, max-age=3600', 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' } });
  }

  const sampM = p.match(/^\/api\/samples\/(\w+)\.svg$/);
  if (sampM) { const svg = sampleSvg(d, sampM[1]); return svg ? new Response(svg, { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } }) : bad('No such sample', 404); }

  return null;
}
