// Restaurant business templates (assessment SaaS-2): one core application, configured per operating model. A template
// sets starting targets and rules and turns modules on or off; the company can change every value afterwards in
// Settings. Targets are starting points from common practice, not benchmarks for this client: confirm them.
import type { Data, Policy } from './types.ts';

export type Module = 'central_kitchen' | 'transfers' | 'events' | 'portion_checks' | 'menu_engineering' | 'production' | 'franchise_reporting';
export interface BusinessType {
  id: string; en: string; ar: string; food_cost_target: number; event_food_cost_pct: number; transfer_sla_hours: number; price_alert_pct: number; variance_alert_pts: number;
  review_days: number; modules: Module[]; kpis: string[]; note: string;
}
export const BUSINESS_TYPES: BusinessType[] = [
  { id: 'independent', en: 'Independent restaurant', ar: 'مطعم مستقل', food_cost_target: 30, event_food_cost_pct: 30, transfer_sla_hours: 24, price_alert_pct: 5, variance_alert_pts: 2, review_days: 7, modules: ['menu_engineering', 'portion_checks'], kpis: ['food_cost_pct', 'waste_value', 'gross_profit'], note: 'One site, no transfers; the store room is the branch.' },
  { id: 'cafe', en: 'Café / specialty coffee', ar: 'مقهى / قهوة مختصة', food_cost_target: 24, event_food_cost_pct: 25, transfer_sla_hours: 24, price_alert_pct: 4, variance_alert_pts: 1.5, review_days: 7, modules: ['menu_engineering', 'transfers'], kpis: ['beverage_cost_pct', 'milk_and_bean_variance', 'waste_value'], note: 'Milk, beans and syrups drive the variance; daily counts of a few items work better than monthly full counts.' },
  { id: 'qsr', en: 'Fast food / quick service', ar: 'وجبات سريعة', food_cost_target: 30, event_food_cost_pct: 30, transfer_sla_hours: 12, price_alert_pct: 4, variance_alert_pts: 1.5, review_days: 3, modules: ['transfers', 'menu_engineering', 'portion_checks'], kpis: ['food_cost_pct', 'theoretical_vs_actual', 'waste_value', 'portion_compliance'], note: 'Standard recipes and high volume: small portion drifts add up fast.' },
  { id: 'casual', en: 'Casual dining', ar: 'مطعم عائلي', food_cost_target: 30, event_food_cost_pct: 32, transfer_sla_hours: 24, price_alert_pct: 5, variance_alert_pts: 2, review_days: 7, modules: ['transfers', 'menu_engineering', 'events', 'portion_checks'], kpis: ['food_cost_pct', 'waste_value', 'menu_mix'], note: 'Broad menus: menu engineering finds the dishes to re-price or retire.' },
  { id: 'fine', en: 'Fine dining', ar: 'مطعم فاخر', food_cost_target: 33, event_food_cost_pct: 35, transfer_sla_hours: 24, price_alert_pct: 6, variance_alert_pts: 3, review_days: 7, modules: ['menu_engineering', 'events', 'production'], kpis: ['food_cost_pct', 'premium_item_variance', 'waste_value'], note: 'Few covers, expensive items: track premium proteins item by item.' },
  { id: 'chain', en: 'Restaurant chain', ar: 'سلسلة مطاعم', food_cost_target: 30, event_food_cost_pct: 30, transfer_sla_hours: 12, price_alert_pct: 4, variance_alert_pts: 2, review_days: 3, modules: ['central_kitchen', 'transfers', 'production', 'menu_engineering', 'portion_checks', 'events'], kpis: ['food_cost_pct_by_branch', 'transfer_confirmation_time', 'waste_value', 'kitchen_yield'], note: 'The case-study model: warehouse, central kitchen and branches.' },
  { id: 'central_kitchen', en: 'Central kitchen (commissary)', ar: 'مطبخ مركزي', food_cost_target: 28, event_food_cost_pct: 30, transfer_sla_hours: 12, price_alert_pct: 4, variance_alert_pts: 1.5, review_days: 3, modules: ['central_kitchen', 'production', 'transfers'], kpis: ['kitchen_yield', 'production_cost', 'transfer_confirmation_time'], note: 'Costs production batches and what each branch receives.' },
  { id: 'cloud', en: 'Cloud kitchen', ar: 'مطبخ سحابي', food_cost_target: 28, event_food_cost_pct: 30, transfer_sla_hours: 12, price_alert_pct: 4, variance_alert_pts: 1.5, review_days: 3, modules: ['menu_engineering', 'portion_checks', 'transfers'], kpis: ['food_cost_pct', 'packaging_cost_pct', 'aggregator_commission_pct'], note: 'Several virtual brands share one kitchen: use brands for each and include packaging in food cost.' },
  { id: 'bakery', en: 'Bakery / pastry', ar: 'مخبز / حلويات', food_cost_target: 25, event_food_cost_pct: 28, transfer_sla_hours: 12, price_alert_pct: 5, variance_alert_pts: 2, review_days: 3, modules: ['production', 'transfers', 'events'], kpis: ['yield', 'unsold_waste', 'flour_butter_variance'], note: 'Production yields and end-of-day unsold items are the main levers.' },
  { id: 'catering', en: 'Catering / events', ar: 'تموين / مناسبات', food_cost_target: 32, event_food_cost_pct: 32, transfer_sla_hours: 24, price_alert_pct: 5, variance_alert_pts: 2.5, review_days: 7, modules: ['events', 'production', 'central_kitchen'], kpis: ['event_margin', 'quote_vs_actual', 'waste_value'], note: 'Every event is costed from its menu and compared after the event.' },
  { id: 'franchise', en: 'Franchise organisation', ar: 'منظومة امتياز تجاري', food_cost_target: 30, event_food_cost_pct: 30, transfer_sla_hours: 24, price_alert_pct: 4, variance_alert_pts: 2, review_days: 3, modules: ['transfers', 'menu_engineering', 'franchise_reporting', 'portion_checks'], kpis: ['food_cost_pct_by_franchisee', 'recipe_compliance', 'supply_compliance'], note: 'Franchisees see their own branches; the franchisor sees compliance across all.' },
  { id: 'multi_brand', en: 'Multi-brand group', ar: 'مجموعة متعددة العلامات', food_cost_target: 30, event_food_cost_pct: 30, transfer_sla_hours: 12, price_alert_pct: 4, variance_alert_pts: 2, review_days: 3, modules: ['central_kitchen', 'transfers', 'production', 'menu_engineering', 'events', 'portion_checks'], kpis: ['food_cost_pct_by_brand', 'shared_kitchen_cost', 'waste_value'], note: 'Brands roll up to the group; the shared kitchen and warehouse stay at group level.' },
];

/** The policy after applying a template: targets for every branch, rules, and the module switches. */
export function applyTemplate(d: Pick<Data, 'locations'>, policy: Policy, typeId: string): Policy | null {
  const t = BUSINESS_TYPES.find((x) => x.id === typeId); if (!t) return null;
  const next: Policy = structuredClone(policy);
  next.business_type = t.id;
  next.modules = Object.fromEntries((['central_kitchen', 'transfers', 'events', 'portion_checks', 'menu_engineering', 'production', 'franchise_reporting'] as Module[]).map((m) => [m, t.modules.includes(m)]));
  next.targets = Object.fromEntries(d.locations.filter((l) => l.kind === 'branch').map((l) => [l.id, policy.targets?.[l.id] ?? t.food_cost_target]));
  Object.assign(next, { event_food_cost_pct: t.event_food_cost_pct, transfer_sla_hours: t.transfer_sla_hours, price_alert_pct: t.price_alert_pct, variance_alert_pts: t.variance_alert_pts, review_days: t.review_days });
  return next;
}
