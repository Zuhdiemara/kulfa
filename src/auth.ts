// Roles, permissions and location scoping. Every API route and every assistant tool checks these on the server.
import type { Role, User } from './types.ts';

export type Action =
  | 'view_group' | 'invoice_upload' | 'invoice_review' | 'invoice_approve' | 'mapping_edit' | 'merge_decide'
  | 'transfer_request' | 'transfer_approve' | 'transfer_allocate' | 'transfer_dispatch' | 'transfer_receive' | 'transfer_close'
  | 'waste_log' | 'production_record' | 'recommend_view' | 'recommend_approve' | 'policy_edit' | 'audit_view' | 'assistant' | 'movement_reverse' | 'period_close'
  | 'po_create' | 'po_receive' | 'supplier_edit' | 'payment_record' | 'return_create' | 'return_approve' | 'user_admin';

const P: Record<Role, Action[]> = {
  ceo: ['view_group', 'recommend_view', 'audit_view', 'assistant'],
  cost_controller: ['view_group', 'invoice_upload', 'invoice_review', 'invoice_approve', 'mapping_edit', 'merge_decide', 'recommend_view', 'policy_edit', 'audit_view', 'assistant', 'movement_reverse', 'period_close', 'po_create', 'supplier_edit', 'payment_record', 'return_approve'],
  procurement: ['view_group', 'invoice_upload', 'invoice_review', 'invoice_approve', 'mapping_edit', 'recommend_view', 'recommend_approve', 'assistant', 'po_create', 'supplier_edit', 'return_approve'],
  warehouse: ['invoice_upload', 'invoice_review', 'transfer_approve', 'transfer_allocate', 'transfer_close', 'transfer_request', 'waste_log', 'assistant', 'po_create', 'po_receive', 'return_create'],
  branch_manager: ['invoice_upload', 'transfer_request', 'transfer_receive', 'waste_log', 'assistant', 'po_receive', 'return_create'],
  receiver: ['invoice_upload', 'transfer_receive', 'po_receive'],
  driver: ['transfer_dispatch'],
  kitchen: ['transfer_request', 'transfer_receive', 'production_record', 'waste_log', 'assistant'],
  admin: ['view_group', 'policy_edit', 'audit_view', 'supplier_edit', 'user_admin'],
};

export const can = (u: User, a: Action) => P[u.role].includes(a);
export const sees = (u: User, loc: string | null | undefined) => !loc || u.locations.includes('*') || u.locations.includes(loc);
export const visibleLocations = (u: User, all: string[]) => (u.locations.includes('*') ? all : all.filter((l) => u.locations.includes(l)));
export const permissions = (role: Role) => [...P[role]];

/** Separation of duties: the person who created a record may not approve it. */
export function separate(actor: string, creator: string | null | undefined): string | null {
  return creator && creator === actor ? 'The person who created this record cannot approve it (separation of duties).' : null;
}

export class Denied extends Error { constructor(msg: string) { super(msg); } }
export function require(u: User, a: Action, loc?: string | null) {
  if (!can(u, a)) throw new Denied(`Your role (${u.role}) cannot do this (${a}).`);
  if (loc && !sees(u, loc)) throw new Denied('This location is outside your access.');
}
