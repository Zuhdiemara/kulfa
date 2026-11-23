// People and access, brands, plan and usage, onboarding templates (assessment S-4, C-3h, SaaS-1, SaaS-2).
// Usage: node eval/admin.mjs [base-url]
import { client, ok, runner } from './lib.mjs';
const BASE = process.argv[2] || 'http://127.0.0.1:8812';
const main = client(BASE), { raw, call, as } = main, { step, done } = runner();
await call('/api/sandbox/new', { user: 'U-ADM' });

await step('U-1. The administrator sees everyone, changes locations and removes access; it applies on the next request', async () => {
  await as('U-ADM');
  const list = await call('/api/users');
  ok(list.people.some((x) => x.user_id === 'U-BM2') && list.roles.includes('branch_manager') && list.mfa_roles.includes('admin'), 'people, roles, MFA roles');
  await as('U-BM2'); ok((await raw('/api/brief?loc=B1')).status === 403, 'B2 manager cannot see B1 yet');
  await as('U-ADM'); await call('/api/users', { user_id: 'U-BM2', locations: ['B1', 'B2'] });
  await as('U-BM2'); ok((await raw('/api/brief?loc=B1')).status === 200, 'B1 visible after the change');
  // A second browser, signed in as the receiver, in the same company.
  const rcv = client(BASE); rcv.jar.kulfa_sb = main.jar.kulfa_sb; await rcv.as('U-RCV1');
  await as('U-ADM'); await call('/api/users', { user_id: 'U-RCV1', active: false });
  ok((await rcv.raw('/api/session')).status === 403, 'the removed person is refused on the next request');
  ok((await raw('/api/session', { user: 'U-RCV1' })).status === 403, 'and cannot be chosen');
  await call('/api/users', { user_id: 'U-RCV1', active: true });
  ok((await rcv.raw('/api/session')).status === 200, 'restored');
});
await step('U-2. Nobody changes their own access; invitations need a role and a valid email; only the administrator manages people', async () => {
  await as('U-ADM');
  ok((await raw('/api/users', { user_id: 'U-ADM', role: 'ceo' })).status === 403, 'not self');
  ok((await raw('/api/users', { email: 'new.person@example.com' })).status === 400, 'invite needs a role');
  ok((await raw('/api/users', { email: 'not-an-email', role: 'receiver' })).status === 400, 'valid email');
  await call('/api/users', { email: 'new.person@example.com', role: 'receiver', locations: ['B1'] });
  ok((await call('/api/users')).people.some((x) => x.user_id === 'INVITE:new.person@example.com' && x.role === 'receiver'), 'invited');
  ok((await raw('/api/users', { user_id: 'U-BM1', role: 'wizard' })).status === 400, 'unknown role');
  await as('U-CC'); ok((await raw('/api/users')).status === 403, 'cost controller cannot manage people');
  const audit = (await (async () => { await as('U-ADM'); return call('/api/audit'); })()).events;
  ok(audit.some((e) => e.action === 'access_removed') && audit.some((e) => e.action === 'person_invited'), 'audited');
});
await step('B-1. Company → brand → branch: the overview adds up each brand and can be filtered by brand', async () => {
  await as('U-CEO');
  const o = await call('/api/overview');
  ok(Array.isArray(o.brands) && o.brands.length >= 1 && o.brands[0].branches >= 1, 'brand roll-up');
  ok(o.branches.every((b) => 'brand_id' in b), 'branches carry their brand');
  const f = await call(`/api/overview?brand=${o.brands[0].id}`);
  ok(f.brand === o.brands[0].id && f.branches.every((b) => b.brand_id === o.brands[0].id), 'filtered');
  ok((await raw('/api/overview?brand=NOPE')).status === 400, 'unknown brand refused');
});
await step('S-1. Plan and usage: limits and this month’s use; a usage statement for billing', async () => {
  await as('U-CC');
  const pl = await call('/api/platform/plan');
  ok(pl.plan.id && pl.metrics.invoices && typeof pl.usage.locations === 'number', 'plan and metrics');
  const csv = await raw('/api/platform/usage.csv');
  ok(csv.status === 200 && String(csv.json).startsWith('company,month,plan,metric,used,limit'), 'CSV statement');
  await as('U-DRV'); ok((await raw('/api/platform/plan')).status === 403, 'a driver cannot see the plan');
});
await step('S-2. Onboarding: the checklist, and a business template that sets targets, rules and modules', async () => {
  await as('U-CC');
  const ob = await call('/api/onboarding');
  ok(ob.business_types.length === 12 && ob.steps.length >= 10, `12 templates, ${ob.steps.length} steps`);
  ok((await raw('/api/onboarding/business-type', { id: 'nope' })).status === 400, 'unknown template');
  const r = await call('/api/onboarding/business-type', { id: 'qsr' });
  ok(r.policy.business_type === 'qsr' && r.policy.modules.transfers === true && r.policy.modules.central_kitchen === false, 'applied');
  ok((await call('/api/onboarding')).steps.find((s) => s.id === 'type').done, 'step done');
  await as('U-BM1'); ok((await raw('/api/onboarding/business-type', { id: 'cafe' })).status === 403, 'a branch manager cannot');
});
done();
