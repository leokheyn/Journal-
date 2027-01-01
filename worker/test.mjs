// Acceptance checks from the sync plan. Run against a local `wrangler dev` (default)
// or a deployed Worker: BASE=https://habit-tetris.<you>.workers.dev node test.mjs
const BASE = process.env.BASE || "http://localhost:8787";

const ny = d => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);
// months counted from today in New York, like the service does
const shift = n => { const [y, m] = ny(new Date()).split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 15)).toISOString().slice(0, 7); };
const THIS = shift(0), NEXT = shift(1), FAR = shift(2);

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failed++; };
const get = async m => { const r = await fetch(`${BASE}/v1/board?month=${m}`); return { status: r.status, body: await r.json() }; };
const post = async (path, body) => {
  const r = await fetch(`${BASE}/v1/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

let r = await get(NEXT);
check(r.status === 200 && r.body.counts.join() === "0,0,0,0,0,0,0" && r.body.layout === null, `GET ${NEXT} before any data: 200 with seven zeros`);

r = await post("add", { month: NEXT, habit: 2, id: "t-same" });
r = await post("add", { month: NEXT, habit: 2, id: "t-same" });
check(r.body.counts[2] === 1 && r.body.order.length === 1, "two adds with the same id add one piece");

r = await post("remove", { month: NEXT, habit: 5 });
check(r.status === 200 && r.body.counts[5] === 0, "remove at count 0 stays at 0");

r = await post("seed", { month: NEXT, counts: [1, 0, 0, 0, 0, 0, 0] });
const after = await get(NEXT);
check(r.status === 409 && after.body.counts.join() === "0,0,1,0,0,0,0", "seed on a month with pieces: 409, nothing changed");

r = await post("add", { month: FAR, habit: 0, id: "far" });
check(r.status === 400, `month ${FAR} (two months away): 400`);
r = await post("add", { month: NEXT, habit: 7, id: "h7" });
check(r.status === 400, "habit 7: 400");

r = await post("batch", { month: NEXT, ops: [{ op: "add", habit: 3, id: "b1" }, { op: "add", habit: 3, id: "b2" }, { op: "remove", habit: 2 }] });
check(r.body.counts.join() === "0,0,0,2,0,0,0", "batch applies its ops in order");

r = await post("layout", { month: NEXT, counts: [0, 0, 0, 5, 0, 0, 0], cols: 16, minRows: 30, seed: 1, pieces: [] });
check(r.status === 409, "layout with stale counts: 409");
const colored = l => l.pieces.filter(p => p.h >= 0);
r = await get(NEXT);
check(r.body.layout && colored(r.body.layout).length === 2, "every change keeps a layout with one piece per logged piece");
const pieces = [{ h: 3, cells: [[0, 0], [1, 0], [2, 0], [1, 1]] }, { h: 3, cells: [[3, 0], [4, 0], [5, 0], [4, 1]] }];
r = await post("layout", { month: NEXT, counts: [0, 0, 0, 2, 0, 0, 0], cols: 16, minRows: 30, seed: 7, blank: false, pieces });
r = await get(NEXT);
check(r.body.layout.seed === 7 && JSON.stringify(colored(r.body.layout).map(p => p.cells)) === JSON.stringify(pieces.map(p => p.cells)), "a posted layout (Shuffle) is stored as given, with its seed");
r = await post("add", { month: NEXT, habit: 6, id: "drop-1" });
const kept = JSON.stringify(colored(r.body.layout).slice(0, 2).map(p => p.cells)) === JSON.stringify(pieces.map(p => p.cells));
const o = colored(r.body.layout).find(p => p.id === "drop-1");
check(kept && o && r.body.layout.counts.join() === r.body.counts.join(), "an add with the page closed drops one piece and leaves the rest in place");
r = await post("layout", { month: NEXT, counts: r.body.counts, cols: 16, minRows: 30, seed: 1, blank: true, pieces: colored(r.body.layout) });
check(r.body.layout.pieces.some(p => p.h === -1), "blank filler pieces are added when blank is on");

// past months: readable, seedable once while empty, never editable
const PAST = `${+THIS.slice(0, 4) - 1}-0${1 + (Date.now() % 9)}`, PY = PAST.slice(0, 4);
r = await get(PAST);
check(r.status === 200, `GET ${PAST} (long past): 200`);
if (r.body.order.length === 0) {
  r = await post("seed", { month: PAST, counts: [4, 20, 20, 28, 18, 11, 7] });
  check(r.status === 200 && r.body.counts.join() === "4,20,20,28,18,11,7" && r.body.layout === null, "an empty past month can be seeded, without a board");
}
r = await post("seed", { month: PAST, counts: [1, 1, 1, 1, 1, 1, 1] });
check(r.status === 409, "seeding it again: 409");
r = await post("add", { month: PAST, habit: 0, id: "old" });
check(r.status === 400, "adding to a past month: 400");
const year = async y => { const x = await fetch(`${BASE}/v1/year?year=${y}`); return { status: x.status, body: await x.json() }; };
r = await year(PY);
const pm = r.body.months && r.body.months.find(m => m.month === PAST);
check(r.status === 200 && pm && pm.counts.join() === "4,20,20,28,18,11,7" && pm.log.length === 108, "the year reply has that month's totals and log");
await post("add", { month: NEXT, habit: 0, id: "yr-1" });
await post("note", { month: NEXT, id: "yr-1", note: "A book", day: `${NEXT}-03` });
r = await year(NEXT.slice(0, 4));
check(r.body.months.find(m => m.month === NEXT).log.some(p => p.n === "A book" && p.d === `${NEXT}-03`), "the year reply carries days and notes");
for (const bad of ["1999", "20x7", "", "9999"]) { r = await year(bad); check(r.status === 400, `year "${bad}": 400`); }
for (const bad of ["2024-12", "2026-13"]) { r = await get(bad); check(r.status === 400, `GET month ${bad}: 400`); }

// fill this minute's write budget, then one more must be refused
let last = 0;
for (let i = 0; i < 40 && last !== 429; i++) last = (await post("add", { month: THIS, habit: 6, id: `rl-${Date.now()}-${i}` })).status;
check(last === 429, "writes past 30 in a minute: 429");

console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
