import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, sharesOf, balances, simplify, pairwise, toCents, fromCents } from '../src/splitMath.js';

const sum = o => Object.values(o).reduce((a, b) => a + b, 0);

test('allocate always adds up and is deterministic', () => {
  assert.deepEqual(allocate(10000, [1, 1, 1]), [3334, 3333, 3333]);
  assert.deepEqual(allocate(1, [1, 1, 1]), [1, 0, 0]);
  assert.deepEqual(allocate(0, [1, 1]), [0, 0]);
  for (let t = 1; t < 2000; t += 37) for (let n = 1; n < 9; n++) {
    const a = allocate(t, Array(n).fill(1));
    assert.equal(a.reduce((x, y) => x + y, 0), t);
    assert.ok(Math.max(...a) - Math.min(...a) <= 1);
  }
});

test('equal shares of an expense', () => {
  const s = sharesOf({ amount: 10000, shared_with: ['a', 'b', 'c'] });
  assert.deepEqual(s, { a: 3334, b: 3333, c: 3333 });
  assert.deepEqual(sharesOf({ amount: 500, shared_with: ['a', 'a'] }), { a: 500 });
});

test('balances: payer gets back what others used; payments move money', () => {
  const items = [
    { kind: 'expense', amount: 300000, paid_by: 'a', shared_with: ['a', 'b', 'c'] },
    { kind: 'expense', amount: 60000, paid_by: 'b', shared_with: ['b', 'c'] },
  ];
  let net = balances(items, ['a', 'b', 'c', 'd']);
  assert.deepEqual(net, { a: 200000, b: -70000, c: -130000, d: 0 });
  assert.equal(sum(net), 0);
  net = balances([...items, { kind: 'payment', amount: 70000, paid_by: 'b', to_member: 'a' }], ['a', 'b', 'c']);
  assert.deepEqual(net, { a: 130000, b: 0, c: -130000 });
});

test('payer who is not in the split', () => {
  const net = balances([{ kind: 'expense', amount: 1000, paid_by: 'a', shared_with: ['b', 'c'] }]);
  assert.deepEqual(net, { a: 1000, b: -500, c: -500 });
});

test('simplify settles everyone with at most n-1 payments', () => {
  const net = { a: 5000, b: -2000, c: -2000, d: -1000, e: 0 };
  const p = simplify(net);
  assert.ok(p.length <= 3);
  const after = { ...net };
  for (const t of p) { after[t.from] += t.amount; after[t.to] -= t.amount; }
  assert.ok(Object.values(after).every(v => v === 0));
  // random check
  for (let r = 0; r < 200; r++) {
    const ids = 'abcdefg'.split('').slice(0, 2 + (r % 6));
    const items = Array.from({ length: 12 }, (_, i) => ({ kind: 'expense', amount: 1 + ((r * 7919 + i * 104729) % 50000), paid_by: ids[(r + i) % ids.length], shared_with: ids.filter((_, j) => (r + i + j) % 3) .concat(ids[0]) }));
    const n = balances(items, ids); const s = simplify(n);
    assert.ok(s.length <= ids.length - 1);
    for (const t of s) { n[t.from] += t.amount; n[t.to] -= t.amount; assert.ok(t.amount > 0); }
    assert.ok(Object.values(n).every(v => v === 0));
  }
});

test('pairwise nets each pair and agrees with balances', () => {
  const items = [
    { kind: 'expense', amount: 9000, paid_by: 'a', shared_with: ['a', 'b', 'c'] },
    { kind: 'expense', amount: 3000, paid_by: 'b', shared_with: ['a', 'b'] },
    { kind: 'payment', amount: 1000, paid_by: 'c', to_member: 'a' },
  ];
  const p = pairwise(items);
  assert.deepEqual(p, [{ from: 'c', to: 'a', amount: 2000 }, { from: 'b', to: 'a', amount: 1500 }]);
  const net = balances(items, ['a', 'b', 'c']);
  const fromP = { a: 0, b: 0, c: 0 };
  for (const t of p) { fromP[t.from] -= t.amount; fromP[t.to] += t.amount; }
  assert.deepEqual(fromP, net);
});

test('cents conversion', () => {
  assert.equal(toCents('12.345'), 1235);
  assert.equal(toCents('1,200'), 120000);
  assert.equal(toCents(''), 0);
  assert.equal(fromCents(120000), '1200');
  assert.equal(fromCents(1235), '12.35');
});
