var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/packer.js
var PIECES = [
  { key: "I", cells: [[0, 0], [0, 1], [0, 2], [0, 3]] },
  { key: "S", cells: [[0, 0], [0, 1], [1, 1], [1, 2]] },
  { key: "Z", cells: [[1, 0], [1, 1], [0, 1], [0, 2]] },
  { key: "T", cells: [[0, 0], [0, 1], [0, 2], [1, 1]] },
  { key: "J", cells: [[1, 0], [1, 1], [1, 2], [0, 2]] },
  { key: "L", cells: [[0, 0], [0, 1], [0, 2], [1, 2]] },
  { key: "O", cells: [[0, 0], [1, 0], [0, 1], [1, 1]] }
];
var norm = /* @__PURE__ */ __name((cells) => {
  const mx = Math.min(...cells.map((c) => c[0])), my = Math.min(...cells.map((c) => c[1]));
  return cells.map(([x, y]) => [x - mx, y - my]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}, "norm");
var prep = /* @__PURE__ */ __name((cells) => {
  const w = Math.max(...cells.map((c) => c[0])) + 1;
  const bot = Array(w).fill(99), top = Array(w).fill(-1);
  for (const [x, y] of cells) {
    bot[x] = Math.min(bot[x], y);
    top[x] = Math.max(top[x], y);
  }
  return { cells, w, bot, top, h: Math.max(...cells.map((c) => c[1])) + 1 };
}, "prep");
var ROTS = PIECES.map((p) => {
  let cur = norm(p.cells.map(([x, y]) => [x, -y]));
  const out = [], seen = /* @__PURE__ */ new Set();
  for (let r = 0; r < 4; r++) {
    const k = JSON.stringify(cur);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(prep(cur));
    }
    cur = norm(cur.map(([x, y]) => [y, -x]));
  }
  return out;
});
var mulberry32 = /* @__PURE__ */ __name((a) => () => {
  a |= 0;
  a = a + 1831565813 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}, "mulberry32");
function evalMove(h, rot, x, W) {
  let land = 0;
  for (let i = 0; i < rot.w; i++) land = Math.max(land, h[x + i] - rot.bot[i]);
  let holes = 0;
  const nh = h.slice();
  for (let i = 0; i < rot.w; i++) {
    holes += land + rot.bot[i] - h[x + i];
    nh[x + i] = land + rot.top[i] + 1;
  }
  let bump = 0, maxH = 0, minH = 1e9, wells = 0;
  for (let i = 0; i < W; i++) {
    if (i) bump += Math.abs(nh[i] - nh[i - 1]);
    maxH = Math.max(maxH, nh[i]);
    minH = Math.min(minH, nh[i]);
    const d = Math.min(i ? nh[i - 1] : 1e9, i < W - 1 ? nh[i + 1] : 1e9) - nh[i];
    if (d >= 3) wells += d - 2;
  }
  const score = -holes * 10 - bump - land * 0.8 - (maxH - minH) * 0.4 - wells * 1.5;
  return { score, land, holes, nh, maxH };
}
__name(evalMove, "evalMove");
function sameTouches(own, W, cells, x, land, t) {
  let n = 0;
  for (const [dx, dy] of cells) {
    const cx = x + dx, cy = land + dy;
    if (cx > 0 && own[cy * W + cx - 1] === t) n++;
    if (cx < W - 1 && own[cy * W + cx + 1] === t) n++;
    if (cy > 0 && own[(cy - 1) * W + cx] === t) n++;
    if (own[(cy + 1) * W + cx] === t) n++;
  }
  return n;
}
__name(sameTouches, "sameTouches");
function fillBlank(heights, W, limit, rng) {
  const placed = [];
  let bag = [];
  for (let guard = 0; guard < 400; guard++) {
    if (bag.length < 7) bag = bag.concat([0, 1, 2, 3, 4, 5, 6].sort(() => rng() - 0.5));
    let best = null;
    for (let k = 0; k < bag.length && !best; k++) {
      const t = bag[k];
      let bestS = -Infinity;
      for (const rot of ROTS[t]) for (let x = 0; x <= W - rot.w; x++) {
        const r = evalMove(heights, rot, x, W);
        if (r.maxH > limit) continue;
        const s = r.score + rng();
        if (s > bestS) {
          bestS = s;
          best = { t, rot, x, r };
        }
      }
      if (best) bag.splice(k, 1);
    }
    if (!best) break;
    heights = best.r.nh;
    placed.push({ habit: -1, cells: best.rot.cells.map(([dx, dy]) => [best.x + dx, best.r.land + dy]) });
  }
  return placed;
}
__name(fillBlank, "fillBlank");
function boardOf(pieces, W, rows) {
  const heights = Array(W).fill(0), own = new Int8Array(W * (rows + 8)).fill(-1);
  for (const p of pieces) for (const [x, y] of p.cells) {
    heights[x] = Math.max(heights[x], y + 1);
    if (y < rows + 8) own[y * W + x] = p.h;
  }
  return { heights, own };
}
__name(boardOf, "boardOf");
function dropPiece(pieces, W, rows, t) {
  const { heights, own } = boardOf(pieces, W, Math.max(rows, ...heights0(pieces)) + 8);
  let best = null, bestS = -Infinity;
  for (const rot of ROTS[t]) for (let x = 0; x <= W - rot.w; x++) {
    const r = evalMove(heights, rot, x, W);
    const s = r.score - 2.5 * sameTouches(own, W, rot.cells, x, r.land, t);
    if (s > bestS) {
      bestS = s;
      best = { rot, x, r };
    }
  }
  return best.rot.cells.map(([dx, dy]) => [best.x + dx, best.r.land + dy]);
}
__name(dropPiece, "dropPiece");
var heights0 = /* @__PURE__ */ __name((pieces) => pieces.map((p) => Math.max(...p.cells.map((c) => c[1] + 1))), "heights0");
function assignIds(pieces, order) {
  const used = new Set(pieces.filter((p) => p.id).map((p) => p.id)), free = {};
  for (const p of order) if (!used.has(p.id)) (free[p.h] = free[p.h] || []).push(p.id);
  return pieces.filter((p) => p.h >= 0).map((p) => p.id ? p : { h: p.h, id: (free[p.h] || []).shift(), cells: p.cells });
}
__name(assignIds, "assignIds");
function syncLayout(layout, order) {
  const W = layout.cols, minRows = layout.minRows || layout.rows || 30;
  const ids = new Set(order.map((p) => p.id));
  const pieces = assignIds(layout.pieces || [], order).filter((p) => p.id && ids.has(p.id));
  const have = new Set(pieces.map((p) => p.id));
  for (const p of order) {
    if (have.has(p.id)) continue;
    pieces.push({ h: p.h, id: p.id, cells: dropPiece(pieces, W, minRows, p.h) });
  }
  const rows = Math.max(minRows, 0, ...heights0(pieces));
  let fillers = [];
  if (layout.blank) {
    const { heights } = boardOf(pieces, W, rows);
    fillers = fillBlank(heights, W, rows, mulberry32((layout.seed || 1) * 31 + 7)).map((f) => ({ h: -1, cells: f.cells }));
  }
  return { cols: W, minRows, rows, seed: layout.seed || 1, blank: !!layout.blank, pieces: pieces.concat(fillers) };
}
__name(syncLayout, "syncLayout");

// src/index.js
var HABITS = 7;
var MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
var FIRST_MONTH = "2025-01";
var PER_MINUTE = 30;
var PER_DAY = 500;
var MAX_BATCH = 100;
var LAYOUTS_PER_DAY = 200;
var index_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (request.method === "GET" && url.pathname === "/v1/board") {
        const month = checkPastMonth(url.searchParams.get("month"));
        return json(publicBoard(await readBoard(env, month)), 200, cors);
      }
      if (request.method === "GET" && url.pathname === "/v1/year") {
        const year = url.searchParams.get("year") || "";
        if (!/^\d{4}$/.test(year) || year < FIRST_MONTH.slice(0, 4) || year > nyMonth(1).slice(0, 4)) throw new HttpError(400, "year must look like 2027");
        return json({ year, months: await readYear(env, year) }, 200, cors);
      }
      if (request.method === "POST" && url.pathname.startsWith("/v1/")) {
        const op = url.pathname.slice(4);
        if (!["add", "remove", "batch", "seed", "layout", "note"].includes(op)) return json({ error: "not found" }, 404, cors);
        const body = await readJson(request);
        const month = op === "seed" ? checkPastMonth(body.month) : checkMonth(body.month);
        const board = await readBoard(env, month);
        const limited = rateLimit(board, op === "layout");
        if (limited) return json({ error: limited }, 429, cors);
        if (op === "add") applyOps(board, [{ op: "add", habit: body.habit, id: body.id, day: body.day }]);
        else if (op === "remove") applyOps(board, [{ op: "remove", habit: body.habit }]);
        else if (op === "batch") {
          if (!Array.isArray(body.ops) || body.ops.length > MAX_BATCH) throw new HttpError(400, `ops must be a list of at most ${MAX_BATCH}`);
          applyOps(board, body.ops);
        } else if (op === "seed") {
          const counts = checkCounts(body.counts);
          if (board.order.length) return json({ error: "month already has pieces" }, 409, cors);
          board.order = spreadOrder(counts);
        } else if (op === "note") {
          editPiece(board, body);
        } else if (op === "layout") {
          const err = setLayout(board, body);
          if (err) return json({ error: err }, 409, cors);
        }
        board.counts = countsOf(board.order);
        if (op !== "note" && op !== "layout" && inWindow(month)) board.layout = syncLayout(board.layout || DEFAULT_LAYOUT, board.order);
        if (board.layout) board.layout.counts = board.counts;
        board.updated = (/* @__PURE__ */ new Date()).toISOString();
        await saveBoard(env, month, board);
        return json(publicBoard(board), 200, cors);
      }
      return json({ error: "not found" }, 404, cors);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, cors);
      return json({ error: "server error" }, 500, cors);
    }
  }
};
var HttpError = class extends Error {
  static {
    __name(this, "HttpError");
  }
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}
__name(json, "json");
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
__name(corsHeaders, "corsHeaders");
async function readJson(request) {
  try {
    return await request.json();
  } catch (e) {
    throw new HttpError(400, "body must be JSON");
  }
}
__name(readJson, "readJson");
function nyMonth(delta = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).formatToParts(/* @__PURE__ */ new Date());
  const y = +parts.find((p) => p.type === "year").value, m = +parts.find((p) => p.type === "month").value - 1 + delta;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
__name(nyMonth, "nyMonth");
function checkMonth(month) {
  if (typeof month !== "string" || !MONTH_RE.test(month)) throw new HttpError(400, "month must look like 2026-12");
  if (!inWindow(month)) throw new HttpError(400, "month must be within one month of now");
  return month;
}
__name(checkMonth, "checkMonth");
function inWindow(month) {
  return [nyMonth(-1), nyMonth(0), nyMonth(1)].includes(month);
}
__name(inWindow, "inWindow");
function checkPastMonth(month) {
  if (typeof month !== "string" || !MONTH_RE.test(month)) throw new HttpError(400, "month must look like 2026-12");
  if (month < FIRST_MONTH || month > nyMonth(1)) throw new HttpError(400, `month must be from ${FIRST_MONTH} to next month`);
  return month;
}
__name(checkPastMonth, "checkPastMonth");
function checkHabit(h) {
  if (!Number.isInteger(h) || h < 0 || h >= HABITS) throw new HttpError(400, "habit must be an integer 0-6");
  return h;
}
__name(checkHabit, "checkHabit");
function checkCounts(c) {
  if (!Array.isArray(c) || c.length !== HABITS || c.some((n) => !Number.isInteger(n) || n < 0 || n > 200)) throw new HttpError(400, "counts must be 7 whole numbers");
  return c;
}
__name(checkCounts, "checkCounts");
var tableReady = false;
async function db(env) {
  if (!env.DB) return null;
  if (!tableReady) {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS boards (month TEXT PRIMARY KEY, doc TEXT NOT NULL)").run();
    tableReady = true;
  }
  return env.DB;
}
__name(db, "db");
async function readBoard(env, month) {
  const d1 = await db(env);
  if (d1) {
    const row = await d1.prepare("SELECT doc FROM boards WHERE month = ?").bind(month).first();
    if (row) return JSON.parse(row.doc);
  }
  const stored = env.BOARD ? await env.BOARD.get(`board:${month}`, "json") : null;
  if (stored && !stored.layout) {
    const old = await env.BOARD.get(`layout:${month}`, "json");
    if (old) stored.layout = { cols: old.cols, minRows: old.rows, seed: old.seed || 1, blank: old.pieces.some((p) => p.h < 0), pieces: old.pieces };
  }
  if (stored) return stored;
  return { month, counts: Array(HABITS).fill(0), order: [], updated: null };
}
__name(readBoard, "readBoard");
async function readYear(env, year) {
  const d1 = await db(env);
  let boards;
  if (d1) {
    const { results } = await d1.prepare("SELECT month, json_extract(doc, '$.order') AS ord FROM boards WHERE month BETWEEN ? AND ? ORDER BY month").bind(`${year}-01`, `${year}-12`).all();
    boards = results.map((r) => ({ month: r.month, order: JSON.parse(r.ord || "[]") }));
  } else {
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    boards = await Promise.all(months.map(async (month) => ({ month, order: (await readBoard(env, month)).order })));
  }
  return boards.filter((b) => b.order.length).map((b) => ({ month: b.month, counts: countsOf(b.order), log: b.order.map(({ h, d, n }) => ({ h, d: d || void 0, n })) }));
}
__name(readYear, "readYear");
async function saveBoard(env, month, board) {
  const d1 = await db(env);
  if (d1) await d1.prepare("INSERT INTO boards (month, doc) VALUES (?, ?) ON CONFLICT(month) DO UPDATE SET doc = excluded.doc").bind(month, JSON.stringify(board)).run();
  else await env.BOARD.put(`board:${month}`, JSON.stringify(board));
}
__name(saveBoard, "saveBoard");
function countsOf(order) {
  const c = Array(HABITS).fill(0);
  for (const p of order) c[p.h]++;
  return c;
}
__name(countsOf, "countsOf");
function applyOps(board, ops) {
  const clean = ops.map((o) => {
    if (!o || o.op !== "add" && o.op !== "remove") throw new HttpError(400, "op must be add or remove");
    const habit = checkHabit(o.habit);
    if (o.op === "add" && (typeof o.id !== "string" || !o.id || o.id.length > 64)) throw new HttpError(400, "add needs an id (1-64 characters)");
    return { op: o.op, habit, id: o.id, day: o.op === "add" ? pieceDay(board.month, o.day) : null };
  });
  for (const o of clean) {
    if (o.op === "add") {
      if (!board.order.some((p) => p.id === o.id)) board.order.push({ h: o.habit, id: o.id, d: o.day });
    } else {
      for (let i = board.order.length - 1; i >= 0; i--) {
        if (board.order[i].h === o.habit) {
          board.order.splice(i, 1);
          break;
        }
      }
    }
  }
}
__name(applyOps, "applyOps");
function pieceDay(month, day) {
  if (day !== void 0 && day !== null) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.slice(0, 7) !== month) throw new HttpError(400, "day must be a date in that month, like 2026-12-16");
    return day;
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(/* @__PURE__ */ new Date());
  return today.slice(0, 7) === month ? today : null;
}
__name(pieceDay, "pieceDay");
function editPiece(board, body) {
  const piece = board.order.find((p) => p.id === body.id);
  if (!piece) throw new HttpError(404, "no piece with that id");
  if (body.note !== void 0) {
    if (typeof body.note !== "string") throw new HttpError(400, "note must be text");
    const note = body.note.trim().slice(0, 80);
    if (note) piece.n = note;
    else delete piece.n;
  }
  if (body.day !== void 0) piece.d = pieceDay(board.month, body.day);
}
__name(editPiece, "editPiece");
function spreadOrder(counts) {
  const total = counts.reduce((a, b) => a + b, 0), used = Array(HABITS).fill(0), order = [];
  for (let k = 0; k < total; k++) {
    let best = -1, bestLag = -Infinity;
    for (let h = 0; h < HABITS; h++) {
      if (used[h] >= counts[h]) continue;
      const lag = counts[h] * (k + 0.5) / total - used[h];
      if (lag > bestLag) {
        bestLag = lag;
        best = h;
      }
    }
    used[best]++;
    order.push({ h: best, id: `seed-${k}` });
  }
  return order;
}
__name(spreadOrder, "spreadOrder");
var DEFAULT_LAYOUT = { cols: 16, minRows: 30, seed: 1, blank: false, pieces: [] };
function publicBoard(board) {
  const { rl, ...pub } = board;
  if (!pub.layout && pub.order.length && inWindow(pub.month)) pub.layout = { ...syncLayout(DEFAULT_LAYOUT, pub.order), counts: pub.counts };
  return { ...pub, layout: pub.layout || null };
}
__name(publicBoard, "publicBoard");
function setLayout(board, body) {
  const counts = checkCounts(body.counts);
  if (counts.some((n, i) => n !== countsOf(board.order)[i])) return "layout counts don't match the stored counts";
  const { cols, seed } = body, minRows = body.minRows ?? body.rows;
  if (!Number.isInteger(cols) || cols < 4 || cols > 40 || !Number.isInteger(minRows) || minRows < 4 || minRows > 120) throw new HttpError(400, "cols and rows must be whole numbers");
  if (!Array.isArray(body.pieces) || body.pieces.length > 400) throw new HttpError(400, "pieces must be a list");
  const pieces = body.pieces.filter((p) => p && p.h !== -1).map((p) => {
    if (!Number.isInteger(p.h) || p.h < 0 || p.h >= HABITS || !Array.isArray(p.cells) || p.cells.length !== 4) throw new HttpError(400, "each piece needs h and 4 cells");
    const cells = p.cells.map((c) => {
      if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isInteger) || c[0] < 0 || c[0] >= cols || c[1] < 0 || c[1] >= 200) throw new HttpError(400, "cells must be [x, y] inside the board");
      return [c[0], c[1]];
    });
    return { h: p.h, cells };
  });
  board.layout = syncLayout({ cols, minRows, seed: Number.isInteger(seed) ? seed : 1, blank: !!body.blank, pieces: assignIds(pieces, board.order) }, board.order);
  return null;
}
__name(setLayout, "setLayout");
function rateLimit(board, isLayout) {
  const now = (/* @__PURE__ */ new Date()).toISOString(), minute = now.slice(0, 16), day = now.slice(0, 10);
  const rl = board.rl || {};
  if (rl.m !== minute) {
    rl.m = minute;
    rl.mc = 0;
  }
  if (rl.d !== day) {
    rl.d = day;
    rl.dc = 0;
    rl.lc = 0;
  }
  if (rl.mc >= PER_MINUTE) return "too many changes this minute, try again shortly";
  if (rl.dc >= PER_DAY) return "too many changes today";
  if (isLayout && rl.lc >= LAYOUTS_PER_DAY) return "too many layout updates today";
  rl.mc++;
  rl.dc++;
  if (isLayout) rl.lc++;
  board.rl = rl;
  return null;
}
__name(rateLimit, "rateLimit");
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
