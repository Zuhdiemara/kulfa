import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromHalalas, fromMicros, halalas, micros, roundMoney } from '../src/money.ts';

test('Money totals persist as integer halalas', () => {
  assert.equal(halalas(0.1 + 0.2), 30);
  assert.equal(fromHalalas(12345), 123.45);
  assert.equal(roundMoney(10.005), 10.01);
  assert.equal(halalas(null), null);
});

test('Unit costs preserve six decimal places as integer micro-riyals', () => {
  assert.equal(micros(1 / 3), 333333);
  assert.equal(fromMicros(333333), 0.333333);
});
