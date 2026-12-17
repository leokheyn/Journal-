// Acceptance checks from the sync plan. Run against a local `wrangler dev` (default)
// or a deployed Worker: BASE=https://habit-tetris.<you>.workers.dev node test.mjs
const BASE = process.env.BASE || "http://localhost:8787";

const ny = d => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);
const shift = (n) => { const d = new Date(); d.setUTCDate(15); d.setUTCMonth(d.getUTCMonth() + n); return ny(d); };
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

// fill this minute's write budget, then one more must be refused
let last = 0;
for (let i = 0; i < 40 && last !== 429; i++) last = (await post("add", { month: THIS, habit: 6, id: `rl-${Date.now()}-${i}` })).status;
check(last === 429, "writes past 30 in a minute: 429");

console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
