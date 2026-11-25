// Domain types. Quantities are always in the item's base unit (kg, L or pcs); money is SAR excluding VAT unless named.
export type Role = 'ceo' | 'cost_controller' | 'procurement' | 'warehouse' | 'branch_manager' | 'receiver' | 'driver' | 'kitchen' | 'admin';
export type T = { en: string; ar: string };

export interface Location { id: string; kind: 'warehouse' | 'kitchen' | 'branch'; name_en: string; name_ar: string; /** Brand of a branch (company → brand → branch); null = shared site (warehouse, kitchen). */ brand_id?: string | null }
export interface Brand { id: string; name_en: string; name_ar: string }
export interface User { id: string; name: string; role: Role; locations: string[] } // ['*'] = every location
export interface Supplier {
  id: string; name_en: string; name_ar: string; terms: 'credit' | 'cash'; lead_days: number; vat_registered: boolean; active: boolean; direct?: boolean;
  payment_days?: number | null; credit_limit?: number | null; contact_name?: string | null; phone?: string | null; email?: string | null;
  vat_number?: string | null; cr_number?: string | null; notes?: string | null; updated_by?: string | null; updated_at?: string | null;
}
export interface Item {
  id: string; name_en: string; name_ar: string; category: string; base_unit: 'kg' | 'L' | 'pcs'; kind: 'raw' | 'prep';
  status: 'active' | 'merged' | 'discontinued'; merged_into?: string | null; pack_size: number; moq: number; shelf_days?: number | null;
  default_supplier?: string | null; effective_to?: string | null; food: boolean;
}
export interface SupplierItem { id: string; supplier_id: string; item_id: string | null; source_desc: string; source_sku?: string | null; unit: string; factor: number; mapped_by?: string | null; mapped_at?: string | null }
export interface MergeProposal { id: string; keep_id: string; drop_id: string; score: number; evidence: string[]; status: 'open' | 'approved' | 'rejected' | 'reversed'; decided_by?: string | null; decided_at?: string | null }
export interface PricePoint { id: string; item_id: string; supplier_id: string; price_base: number; qty_base: number; effective: string; invoice_id?: string | null }
export interface MenuItem { id: string; name_en: string; name_ar: string; price: number; category: string }
export interface RecipeVersion { id: string; recipe_id: string; version: number; effective_from: string; effective_to?: string | null; yield_pct: number; output_qty: number; approved_by?: string | null; note?: string | null; lines: { item_id: string; qty_base: number }[] }
export interface Recipe { id: string; kind: 'menu' | 'prep' | 'event'; menu_item_id?: string | null; output_item_id?: string | null; name_en: string; versions: RecipeVersion[] }

export type MovementType = 'purchase_receipt' | 'transfer_dispatch' | 'transfer_receipt' | 'transfer_loss' | 'production_consumption'
  | 'production_output' | 'waste' | 'count_adjustment' | 'return_to_supplier' | 'reversal'
  // Carried forward from a period close: the closing positions become the next period's starting positions.
  | 'opening_balance' | 'opening_in_transit';
export interface Movement {
  id: string; type: MovementType; item_id: string; qty_base: number; from_loc?: string | null; to_loc?: string | null; unit_cost?: number | null;
  event_at: string; recorded_at: string; ref_type?: string | null; ref_id?: string | null; actor: string; approved_by?: string | null;
  idem_key: string; reverses?: string | null;
}

export type TransferStatus = 'submitted' | 'approved' | 'allocated' | 'dispatched' | 'partially_received' | 'received' | 'closed_short' | 'rejected' | 'cancelled';
export interface TransferLine { item_id: string; qty_requested: number; qty_allocated: number; qty_dispatched: number; qty_received: number; qty_damaged: number; note?: string | null }
export interface Transfer {
  id: string; code: string; from_loc: string; to_loc: string; status: TransferStatus; requested_by?: string | null; approved_by?: string | null;
  allocated_by?: string | null; dispatched_by?: string | null; received_by?: string | null; created_at: string; dispatched_at?: string | null;
  received_at?: string | null; sla_due?: string | null; urgent: boolean; version?: number; lines: TransferLine[];
}

export interface Sale { location_id: string; sale_date: string; menu_item_id: string; qty: number; gross: number; discount: number; vat: number; net: number; flag: 'normal' | 'staff_meal' | 'comp' | 'refund' }
export interface Count { id: string; location_id: string; count_date: string; kind: 'opening' | 'closing' | 'spot'; status: 'approved' | 'submitted'; counted_by?: string | null; approved_by?: string | null; lines: Record<string, number> }
export interface Waste { id: string; location_id: string; item_id: string; qty_base: number; reason: 'spoilage' | 'preparation' | 'over_production' | 'returned' | 'other'; at: string; recorded_by: string }
export interface Batch { id: string; recipe_id: string; location_id: string; batch_date: string; planned_qty: number; output_qty: number; status: 'recorded'; recorded_by: string }

export interface InvoiceLine { line_no: number; source_desc: string | null; qty: number | null; unit: string | null; unit_price: number | null; line_total: number | null; item_id: string | null; factor: number | null; confidence: number; match_score: number | null; flags: string[] }
export interface Invoice {
  id: string; document_id?: string | null; supplier_id: string | null; supplier_raw: string | null; invoice_no: string | null; invoice_date: string | null;
  location_id: string; subtotal: number | null; vat: number | null; total: number | null; status: 'review' | 'approved' | 'rejected';
  confidence: number; flags: string[]; adapter?: string | null; created_by: string; created_at: string; approved_by?: string | null; approved_at?: string | null;
  lines: InvoiceLine[]; doc_hash?: string | null; version?: number; po_id?: string | null;
}

export type PoStatus = 'draft' | 'approved' | 'sent' | 'confirmed' | 'declined' | 'partially_received' | 'received' | 'closed' | 'rejected' | 'cancelled';
export interface PoLine { item_id: string; qty_base: number; unit_cost: number; qty_confirmed?: number | null; qty_received?: number }
export interface PurchaseOrder {
  id: string; supplier_id: string; location_id: string; status: PoStatus; total: number; created_by: string; created_at: string;
  approved_by?: string | null; approved_at?: string | null; expected_date?: string | null; sent_at?: string | null; sent_by?: string | null;
  confirmed_at?: string | null; supplier_note?: string | null; closed_at?: string | null; closed_by?: string | null; close_reason?: string | null;
  version?: number; lines: PoLine[];
}
export interface GoodsReceipt { id: string; po_id: string; location_id: string; received_by: string; received_at: string; note?: string | null; lines: { item_id: string; qty_received: number; qty_damaged: number }[] }
export interface SupplierPayment { id: string; supplier_id: string; amount: number; paid_on: string; method: string; reference?: string | null; recorded_by: string; recorded_at: string }
export interface SupplierReturn {
  id: string; supplier_id: string; location_id: string; status: 'draft' | 'approved' | 'credited' | 'cancelled'; reason: string; invoice_id?: string | null;
  total: number; created_by: string; created_at: string; approved_by?: string | null; approved_at?: string | null;
  credit_note_no?: string | null; credit?: number | null; credited_by?: string | null; credited_at?: string | null; version?: number;
  lines: { item_id: string; qty_base: number; unit_cost: number }[];
}

export interface Policy {
  valuation: 'weighted_average' | 'latest_price';
  /** Input VAT on supplier invoices. null = not confirmed by the client: invoices validate arithmetic only and say so. */
  vat_rate: number | null; vat_confirmed: boolean;
  staff_meals: 'consumption_only' | 'excluded';
  refunds: 'consumption_kept' | 'consumption_reversed';
  packaging_in_food_cost: boolean;
  price_alert_pct: number; variance_alert_pts: number; transfer_sla_hours: number;
  cash_cap_daily: number; review_days: number; service_z: number;
  auto_accept_confidence: number; targets: Record<string, number>;
  fixed_costs: Record<string, number | null>; // monthly, per branch; null = not provided
  other_variable_pct: Record<string, number | null>; // non-food variable costs as % of net sales; null = not provided
  /** POS pattern alerts stay off until the client confirms an HR policy for them. */
  pos_patterns_enabled: boolean;
  /** Target food cost % used to price event quotes and judge menu margins. */
  event_food_cost_pct: number;
  /** Autopilot switches per task kind; a missing key means on. */
  autopilot?: Record<string, boolean>;
  /** Provider order per AI capability chosen on the Platform screen (overrides the deployment default). */
  providers?: Partial<Record<'llm' | 'vision' | 'speech' | 'embed', string>>;
  /** General-ledger codes for the accounting journal export. */
  gl?: Partial<Record<'inventory' | 'cogs_food' | 'waste' | 'variance' | 'transit_loss', string>>;
  /** This company's AI limits (default from the deployment: AI_TENANT_DAILY_CAP, AI_TENANT_MONTHLY_USD). */
  ai_limits?: { daily_calls?: number; monthly_usd?: number | null };
  /** Restaurant business template applied at onboarding (src/templates.ts) and the module switches it set. */
  business_type?: string; modules?: Record<string, boolean>;
  /** Monthly food cost per branch before Kulfa (the client's last 3–6 months of target vs actual): the diagnostic's baseline. */
  history?: { month: string; location_id: string; target_pct: number; actual_pct: number }[];
}

export interface PeriodClose { id: string; period_from: string; period_to: string; status: 'closed' | 'reopened'; closed_by: string; closed_at: string; note?: string | null; warnings?: string[]; reopened_by?: string | null; reopened_at?: string | null; reopen_reason?: string | null; version?: number }
export interface Data {
  today: string; period_from: string; period_to: string;
  /** Period closes (newest first) and the last locked date; data on or before it is final. */
  closes?: PeriodClose[]; locked_through?: string | null;
  /** First day of the transaction history held in memory (older data is summarised in the database). */
  history_from?: string;
  receipts?: GoodsReceipt[]; payments?: SupplierPayment[]; returns?: SupplierReturn[];
  locations: Location[]; brands?: Brand[]; users: User[]; suppliers: Supplier[]; items: Item[]; supplierItems: SupplierItem[]; merges: MergeProposal[];
  prices: PricePoint[]; menu: MenuItem[]; recipes: Recipe[]; movements: Movement[]; transfers: Transfer[]; sales: Sale[];
  counts: Count[]; waste: Waste[]; batches: Batch[]; invoices: Invoice[]; orders: PurchaseOrder[]; policy: Policy;
  /** Supplier price quotes (not purchases): used for benchmarking, never for valuation. */
  quotes: PricePoint[];
  /** POS adjustments by shift and pseudonymous cashier code (voids, refunds, comps). */
  posEvents: PosEvent[];
  /** Planned events (party menus) that add to expected demand. */
  plannedEvents: PlannedEvent[];
  portionChecks: PortionCheck[];
}
export interface PosEvent { location_id: string; date: string; shift: 'day' | 'evening'; cashier: string; kind: 'void' | 'refund' | 'comp'; qty: number; value: number }
export interface PlannedEvent { id: string; location_id: string; date: string; guests: number; title: string; lines: { item_id: string; qty_base: number }[]; menu: { menu_item_id: string; portions: number }[]; cost: number; quote: number; status: 'planned' | 'cancelled'; created_by: string }
export interface PortionCheck { id: string; location_id: string; menu_item_id: string; item_id: string; standard_g: number; measured_g: number; method: 'scale' | 'photo'; confidence: number; at: string; by: string; note?: string | null }
