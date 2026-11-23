// Access, MFA, plans and business templates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAccess } from '../src/access.ts';
import { hasMfa, mfaProblem, mfaRoles } from '../src/sso.ts';
import { overLimit, PLANS, planOf, usageCsv } from '../src/plans.ts';
import { applyTemplate, BUSINESS_TYPES } from '../src/templates.ts';
import { data } from './helpers.ts';

test('MFA: privileged roles need a second factor from the identity provider; others do not', () => {
  assert.deepEqual(mfaRoles({}), ['ceo', 'cost_controller', 'procurement', 'admin']);
  assert.deepEqual(mfaRoles({ REQUIRE_MFA_ROLES: '' }), []);
  assert.equal(hasMfa({ amr: ['pwd', 'mfa'] }), true);
  assert.equal(hasMfa({ amr: ['pwd'] }), false);
  assert.equal(hasMfa({ acr: 'urn:okta:loa:2fa:any' }), false, 'an unknown acr is not trusted');
  assert.equal(hasMfa({ acr: 'possessionorinherence aal2' }), true);
  assert.match(mfaProblem({}, 'cost_controller', { amr: ['pwd'] })!, /multi-factor/);
  assert.equal(mfaProblem({}, 'receiver', { amr: ['pwd'] }), null);
});

test('Access decisions: removal wins; role and locations replace what the identity provider said', () => {
  const u = { id: 'SSO-1', name: 'A', role: 'receiver' as const, locations: ['B1'] };
  assert.equal(applyAccess(u, null), u);
  assert.equal(applyAccess(u, { active: false } as any), null);
  assert.deepEqual(applyAccess(u, { active: true, role: 'branch_manager', locations: ['B1', 'B2'] } as any), { ...u, role: 'branch_manager', locations: ['B1', 'B2'] });
  assert.deepEqual(applyAccess(u, { active: true, role: null, locations: null } as any), u);
});

test('Plans: the deployment sets the plan; limits stop only the metered action and say why', () => {
  assert.equal(planOf({ TENANT_PLAN: 'enterprise' }).id, 'enterprise');
  assert.equal(planOf({ APP_ENV: 'production' }).id, 'standard');
  assert.equal(planOf({}).id, 'pilot');
  const use = { month: '2026-11', locations: 6, users: 40, invoices: 1999, ai_usd: 0, docs_gb: 1 };
  assert.equal(overLimit(PLANS.pilot, use, 'invoices'), null);
  assert.match(overLimit(PLANS.pilot, { ...use, invoices: 2000 }, 'invoices')!, /2,000 invoices a month/);
  assert.equal(overLimit(PLANS.enterprise, { ...use, invoices: 1e9 }, 'invoices'), null);
  assert.match(usageCsv('T1', PLANS.pilot, use), /^company,month,plan,metric,used,limit\nT1,2026-11,pilot,locations,6,6/);
});

test('Templates: twelve business types; applying one sets targets for every branch, rules and modules, and keeps set targets', () => {
  assert.equal(BUSINESS_TYPES.length, 12);
  assert.equal(new Set(BUSINESS_TYPES.map((t) => t.id)).size, 12);
  const d = data(), cafe = applyTemplate(d, { ...d.policy, targets: {} }, 'cafe')!;
  assert.equal(cafe.business_type, 'cafe');
  for (const b of d.locations.filter((l) => l.kind === 'branch')) assert.equal(cafe.targets[b.id], 24);
  assert.equal(cafe.modules!.central_kitchen, false);
  const chain = applyTemplate(d, d.policy, 'chain')!;
  assert.deepEqual(chain.targets, Object.fromEntries(Object.entries(d.policy.targets).filter(([k]) => d.locations.some((l) => l.id === k && l.kind === 'branch'))), 'existing targets kept');
  assert.equal(applyTemplate(d, d.policy, 'nope'), null);
});
