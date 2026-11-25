// POS connector (the client's wish 5, "link invoices with the POS", and challenge 3, counts re-keyed into the POS).
// The client's cloud POS stays their system of record for stock. Every approved invoice becomes a purchase (stock-in)
// document and every approved closing or spot count a stock-count document, queued in the transactional outbox and
// delivered to the POS:
//   - POS_SYNC_URL set: posted as signed JSON to the client's POS API or a middleware (Make, n8n, a small relay that
//     speaks the POS's own API, e.g. Foodics inventory endpoints), retried with backoff until delivered;
//   - not set (the demo): delivered to a simulated POS, so the flow can be seen end to end.
// Inbound, branches' orders keep being entered in the POS: POST /api/hooks/pos/orders turns them into transfer requests,
// with the client's 9 AM cut-off (journey step 1).
import type { Count, Data, Invoice, Transfer } from './types.ts';
import { addDays } from './dates.ts';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The stock-in document for an approved invoice: quantities in base units at the approved unit cost. */
export function purchaseDoc(d: Pick<Data, 'items' | 'suppliers' | 'locations'>, inv: Invoice) {
  return {
    document: 'purchase', ref: inv.id, invoice_no: inv.invoice_no, invoice_date: inv.invoice_date,
    supplier: { id: inv.supplier_id, name: d.suppliers.find((s) => s.id === inv.supplier_id)?.name_en ?? inv.supplier_raw },
    location: inv.location_id,
    lines: inv.lines.filter((l) => l.item_id && l.qty != null).map((l) => {
      const factor = l.factor || 1, it = d.items.find((i) => i.id === l.item_id);
      return { item_code: l.item_id, name: it?.name_en ?? l.source_desc, qty: r3((l.qty || 0) * factor), unit: it?.base_unit ?? l.unit, unit_cost: l.unit_price != null ? r3(l.unit_price / factor) : null };
    }),
    subtotal: inv.subtotal, vat: inv.vat, total: inv.total,
    summary: `Purchase ${inv.invoice_no || inv.id} to the POS`, summary_ar: `مشتريات ${inv.invoice_no || inv.id} إلى نظام نقاط البيع`,
  };
}

/** The stock-count document for an approved count. */
export function countDoc(d: Pick<Data, 'items'>, c: Pick<Count, 'id' | 'location_id' | 'count_date' | 'kind'>, lines: { item_id: string; qty_base: number }[]) {
  return {
    document: 'stock_count', ref: c.id, kind: c.kind, location: c.location_id, count_date: c.count_date,
    lines: lines.map((l) => ({ item_code: l.item_id, name: d.items.find((i) => i.id === l.item_id)?.name_en ?? l.item_id, qty: r3(l.qty_base), unit: d.items.find((i) => i.id === l.item_id)?.base_unit ?? '' })),
    summary: `Count ${c.location_id} ${c.count_date} to the POS`, summary_ar: `جرد ${c.location_id} ${c.count_date} إلى نظام نقاط البيع`,
  };
}

/** Branch orders from the POS: the client's rule is that orders must arrive before 9 AM to be worked that day. */
export const ORDER_CUTOFF = '09:00';
export interface PosOrder { external_id: string; location_id: string; ordered_at: string; urgent?: boolean; lines: { item_id: string; qty: number }[] }
export function validatePosOrders(d: Pick<Data, 'locations' | 'items' | 'transfers'>, orders: unknown, cutoff = ORDER_CUTOFF) {
  const errors: string[] = [], ok: (PosOrder & { for_date: string; late: boolean })[] = [];
  if (!Array.isArray(orders) || !orders.length) return { ok, errors: ['orders must be a non-empty list'] };
  orders.slice(0, 200).forEach((o: any, k) => {
    const where = `order ${k + 1}`;
    if (!o || typeof o.external_id !== 'string' || !o.external_id.trim()) return errors.push(`${where}: external_id is required`);
    const loc = d.locations.find((l) => l.id === o.location_id);
    if (!loc || (loc.kind !== 'branch' && loc.kind !== 'kitchen')) return errors.push(`${where}: unknown branch or kitchen ${o.location_id}`);
    if (typeof o.ordered_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(o.ordered_at)) return errors.push(`${where}: ordered_at must be YYYY-MM-DDTHH:MM (KSA time)`);
    const lines = Array.isArray(o.lines) ? o.lines : [];
    const bad = lines.find((l: any) => !d.items.some((i) => i.id === l?.item_id && i.status === 'active') || !(Number(l?.qty) > 0));
    if (!lines.length || bad) return errors.push(`${where}: every line needs an active item_id and a quantity`);
    // The client's rule: orders come in overnight and must arrive before 09:00 to be worked that morning. An order before
    // the cut-off is for that day; after it, for the next day. A daytime order (09:00–16:00) missed today's cut-off: late.
    const day = o.ordered_at.slice(0, 10), time = o.ordered_at.slice(11, 16), after = time >= cutoff, late = after && time < '16:00';
    ok.push({ external_id: o.external_id.trim().slice(0, 80), location_id: loc.id, ordered_at: o.ordered_at.slice(0, 16), urgent: !!o.urgent, lines: lines.map((l: any) => ({ item_id: l.item_id, qty: Number(l.qty) })),
            for_date: after && !o.urgent ? addDays(day, 1) : day, late });
  });
  return { ok, errors };
}
export const isOpenRequest = (t: Transfer) => ['submitted', 'approved', 'allocated'].includes(t.status);
