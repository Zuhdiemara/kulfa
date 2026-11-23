// Phase 1 integrity rules that do not need a database: sign-in return paths and receipt codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeReturn } from '../src/sso.ts';
import { receiptCode } from '../src/transfers.ts';

test('Sign-in only returns to same-origin paths (open-redirect guard)', () => {
  for (const ok of ['/', '/#inbox', '/?view=cost&loc=B1']) assert.equal(safeReturn(ok), ok);
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '', null, undefined, '/ x'])
    assert.equal(safeReturn(bad as any), '/', String(bad));
});

test('Receipt codes: K + 6 unambiguous characters, never an existing code', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) { const c = receiptCode([]); assert.match(c, /^K[ACDEFGHJKMNPQRTUVWXY34679]{6}$/); seen.add(c); }
  assert.ok(seen.size > 1990, 'practically no repeats in 2,000 draws');
  // A generator that keeps hitting a used code moves on; one that only ever repeats gives up instead of looping.
  let n = 0; const seq = () => [0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5][n++ % 12];
  assert.equal(receiptCode([{ code: 'KAAAAAA' }], seq), 'KTTTTTT');
  assert.throws(() => receiptCode([{ code: 'KAAAAAA' }], () => 0));
});
