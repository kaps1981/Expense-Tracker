// Split with friends: the numbers. Pure functions, amounts in whole paise or cents.
// An expense: { kind: 'expense', amount, paid_by, shared_with: [memberId, ...] }
// A payment:  { kind: 'payment', amount, paid_by (who paid), to_member (who received) }

// Split a whole number of cents by weights. The leftover cents go to the largest remainders, ties by position,
// so every phone gets the same result and the parts always add up to the total.
export function allocate(total, weights) {
  const W = weights.reduce((a, b) => a + b, 0);
  if (!(W > 0) || !total) return weights.map(() => 0);
  const sign = total < 0 ? -1 : 1, T = Math.abs(total);
  const raw = weights.map(w => (T * w) / W);
  const out = raw.map(r => Math.floor(r + 1e-9));
  let rem = T - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rem > 0; k = (k + 1) % order.length, rem--) out[order[k][1]]++;
  return out.map(v => v * sign);
}

// Equal shares of an expense, in the order of shared_with (the app stores it sorted).
export function sharesOf(x) {
  const ids = [...new Set(x.shared_with || [])];
  const a = allocate(x.amount, ids.map(() => 1));
  return Object.fromEntries(ids.map((id, i) => [id, a[i]]));
}

// What each member gets back (positive) or owes (negative).
export function balances(items, memberIds = []) {
  const net = Object.fromEntries(memberIds.map(id => [id, 0]));
  const add = (id, v) => { net[id] = (net[id] || 0) + v; };
  for (const x of items) {
    if (x.kind === 'payment') { add(x.paid_by, x.amount); add(x.to_member, -x.amount); continue; }
    add(x.paid_by, x.amount);
    for (const [id, s] of Object.entries(sharesOf(x))) add(id, -s);
  }
  return net;
}

// The fewest payments that settle everyone: biggest debtor pays biggest creditor, repeat.
export function simplify(net) {
  const cr = [], db = [];
  for (const [id, v] of Object.entries(net)) { if (v > 0) cr.push([id, v]); else if (v < 0) db.push([id, -v]); }
  const out = [];
  const by = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
  while (cr.length && db.length) {
    cr.sort(by); db.sort(by);
    const p = Math.min(cr[0][1], db[0][1]);
    out.push({ from: db[0][0], to: cr[0][0], amount: p });
    cr[0][1] -= p; db[0][1] -= p;
    if (!cr[0][1]) cr.shift();
    if (!db[0][1]) db.shift();
  }
  return out;
}

// Without simplifying: everyone pays back exactly the people who paid for them, netted per pair.
export function pairwise(items) {
  const P = {};
  const add = (a, b, v) => { if (a === b || !v) return; const k = a < b ? a + '|' + b : b + '|' + a; P[k] = (P[k] || 0) + (a < b ? v : -v); };
  for (const x of items) {
    if (x.kind === 'payment') { add(x.to_member, x.paid_by, x.amount); continue; }
    for (const [id, s] of Object.entries(sharesOf(x))) add(id, x.paid_by, s);
  }
  const out = [];
  for (const [k, v] of Object.entries(P)) {
    const [a, b] = k.split('|');
    if (v > 0) out.push({ from: a, to: b, amount: v }); else if (v < 0) out.push({ from: b, to: a, amount: -v });
  }
  return out.sort((x, y) => y.amount - x.amount);
}

export const toCents = v => { const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) ? Math.round(n * 100) : 0; };
export const fromCents = c => { const n = c / 100; return Number.isInteger(n) ? String(n) : n.toFixed(2); };
