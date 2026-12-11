// Before/after comparison of the scripted walkthroughs. Interactions = clicks + inputs + keys (a decision is a
// property of a click or input, not an extra action). No journey is excluded.
//   node scripts/ux/compare.mjs docs/ux/baseline-measurements.json docs/ux/final-measurements.json
import { readFileSync } from 'node:fs';
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')).results);
const I = (c) => c.click + c.input + c.key;
const rows = a.map((x) => ({ x, y: b.find((r) => r.id === x.id) }));
const pct = (p, q) => (p ? `${Math.round(((p - q) / p) * 100)}%` : '—');
const sum = (list, f) => list.reduce((n, r) => n + f(r), 0);
console.log('| Journey | Interactions before → after | Dialogs before → after | Screens before → after | Completed |');
console.log('| --- | --- | --- | --- | --- |');
for (const { x, y } of rows) console.log(`| ${x.id}. ${x.name} | ${I(x.c)} → ${I(y.c)} | ${x.c.dialog} → ${y.c.dialog} | ${x.c.screen} → ${y.c.screen} | ${x.ok ? 'yes' : 'no'} → ${y.ok ? 'yes' : 'no'} |`);
const A = { i: sum(a, (r) => I(r.c)), d: sum(a, (r) => r.c.dialog), s: sum(a, (r) => r.c.screen), cl: sum(a, (r) => r.c.click), in: sum(a, (r) => r.c.input), k: sum(a, (r) => r.c.key), dec: sum(a, (r) => r.c.decision) };
const B = { i: sum(b, (r) => I(r.c)), d: sum(b, (r) => r.c.dialog), s: sum(b, (r) => r.c.screen), cl: sum(b, (r) => r.c.click), in: sum(b, (r) => r.c.input), k: sum(b, (r) => r.c.key), dec: sum(b, (r) => r.c.decision) };
console.log(`| **All 20** | **${A.i} → ${B.i} (−${pct(A.i, B.i)})** | **${A.d} → ${B.d} (−${pct(A.d, B.d)})** | **${A.s} → ${B.s} (−${pct(A.s, B.s)})** | |`);
console.log(`\nClicks ${A.cl} → ${B.cl}; inputs ${A.in} → ${B.in}; keys ${A.k} → ${B.k}; decisions ${A.dec} → ${B.dec}.`);
