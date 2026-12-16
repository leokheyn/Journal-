// Habit Tetris counts service: one JSON document per month in KV, shared by the
// habit-tetris.html page and the iPhone widget. No auth by design (the widget can't
// hold a secret); the damage limit is +1/-1 writes only, a month window and a rate limit.

const HABITS = 7;
const MONTH_RE = /^\d{4}-\d{2}$/;
const PER_MINUTE = 30;
const PER_DAY = 500;
const MAX_BATCH = 100;
const LAYOUTS_PER_DAY = 200;
const MAX_LAYOUT_BYTES = 50 * 1024;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (request.method === "GET" && url.pathname === "/v1/board") {
        const month = checkMonth(url.searchParams.get("month"));
        return json(await withLayout(env, await readBoard(env, month)), 200, cors);
      }
      if (request.method === "POST" && url.pathname.startsWith("/v1/")) {
        const op = url.pathname.slice(4);
        if (!["add", "remove", "batch", "seed", "layout", "note"].includes(op)) return json({ error: "not found" }, 404, cors);
        const body = await readJson(request);
        const month = checkMonth(body.month);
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
          return await saveLayout(env, board, body, cors);
        }
        board.counts = countsOf(board.order);
        board.updated = new Date().toISOString();
        await env.BOARD.put(`board:${month}`, JSON.stringify(board));
        return json(await withLayout(env, board), 200, cors);
      }
      return json({ error: "not found" }, 404, cors);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, cors);
      return json({ error: "server error" }, 500, cors);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

async function readJson(request) {
  try { return await request.json(); } catch (e) { throw new HttpError(400, "body must be JSON"); }
}

// Month in America/New_York, as "YYYY-MM", shifted by `delta` months.
function nyMonth(delta = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const y = +parts.find(p => p.type === "year").value, m = +parts.find(p => p.type === "month").value - 1 + delta;
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function checkMonth(month) {
  if (typeof month !== "string" || !MONTH_RE.test(month)) throw new HttpError(400, "month must look like 2026-12");
  if (![nyMonth(-1), nyMonth(0), nyMonth(1)].includes(month)) throw new HttpError(400, "month must be within one month of now");
  return month;
}

function checkHabit(h) {
  if (!Number.isInteger(h) || h < 0 || h >= HABITS) throw new HttpError(400, "habit must be an integer 0-6");
  return h;
}

function checkCounts(c) {
  if (!Array.isArray(c) || c.length !== HABITS || c.some(n => !Number.isInteger(n) || n < 0 || n > 200)) throw new HttpError(400, "counts must be 7 whole numbers");
  return c;
}

async function readBoard(env, month) {
  const stored = await env.BOARD.get(`board:${month}`, "json");
  if (stored) return stored;
  return { month, counts: Array(HABITS).fill(0), order: [], updated: null };
}

function countsOf(order) {
  const c = Array(HABITS).fill(0);
  for (const p of order) c[p.h]++;
  return c;
}

// Validate every op first so a bad batch changes nothing.
function applyOps(board, ops) {
  const clean = ops.map(o => {
    if (!o || (o.op !== "add" && o.op !== "remove")) throw new HttpError(400, "op must be add or remove");
    const habit = checkHabit(o.habit);
    if (o.op === "add" && (typeof o.id !== "string" || !o.id || o.id.length > 64)) throw new HttpError(400, "add needs an id (1-64 characters)");
    return { op: o.op, habit, id: o.id, day: o.op === "add" ? pieceDay(board.month, o.day) : null };
  });
  for (const o of clean) {
    if (o.op === "add") {
      if (!board.order.some(p => p.id === o.id)) board.order.push({ h: o.habit, id: o.id, d: o.day });
    } else {
      for (let i = board.order.length - 1; i >= 0; i--) {
        if (board.order[i].h === o.habit) { board.order.splice(i, 1); break; }
      }
    }
  }
}

// The day a piece was logged, "YYYY-MM-DD": the one given if it's inside the month,
// else today in New York when today is in the month, else none.
function pieceDay(month, day) {
  if (day !== undefined && day !== null) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.slice(0, 7) !== month) throw new HttpError(400, "day must be a date in that month, like 2026-12-16");
    return day;
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  return today.slice(0, 7) === month ? today : null;
}

// Change a logged piece's description (up to 80 characters) or day.
function editPiece(board, body) {
  const piece = board.order.find(p => p.id === body.id);
  if (!piece) throw new HttpError(404, "no piece with that id");
  if (body.note !== undefined) {
    if (typeof body.note !== "string") throw new HttpError(400, "note must be text");
    const note = body.note.trim().slice(0, 80);
    if (note) piece.n = note; else delete piece.n;
  }
  if (body.day !== undefined) piece.d = pieceDay(board.month, body.day);
}

// Seeded pieces interleaved so every habit keeps pace through the month.
function spreadOrder(counts) {
  const total = counts.reduce((a, b) => a + b, 0), used = Array(HABITS).fill(0), order = [];
  for (let k = 0; k < total; k++) {
    let best = -1, bestLag = -Infinity;
    for (let h = 0; h < HABITS; h++) {
      if (used[h] >= counts[h]) continue;
      const lag = counts[h] * (k + 0.5) / total - used[h];
      if (lag > bestLag) { bestLag = lag; best = h; }
    }
    used[best]++;
    order.push({ h: best, id: `seed-${k}` });
  }
  return order;
}

// What clients see: the board without the rate-limit bookkeeping, plus the page's layout.
async function withLayout(env, board, layout) {
  if (layout === undefined) layout = await env.BOARD.get(`layout:${board.month}`, "json");
  const { rl, ...pub } = board;
  return { ...pub, layout: layout || null };
}

async function saveLayout(env, board, body, cors) {
  const counts = checkCounts(body.counts);
  if (counts.some((n, i) => n !== board.counts[i])) return json({ error: "layout counts don't match the stored counts" }, 409, cors);
  const { cols, rows, seed } = body;
  if (!Number.isInteger(cols) || cols < 4 || cols > 40 || !Number.isInteger(rows) || rows < 4 || rows > 120) throw new HttpError(400, "cols and rows must be whole numbers");
  if (!Array.isArray(body.pieces)) throw new HttpError(400, "pieces must be a list");
  const pieces = body.pieces.map(p => {
    if (!p || !Number.isInteger(p.h) || p.h < -1 || p.h >= HABITS || !Array.isArray(p.cells) || p.cells.length !== 4) throw new HttpError(400, "each piece needs h and 4 cells");
    const cells = p.cells.map(c => {
      if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isInteger) || c[0] < 0 || c[0] >= cols || c[1] < 0 || c[1] >= rows) throw new HttpError(400, "cells must be [x, y] inside the board");
      return [c[0], c[1]];
    });
    return { h: p.h, cells };
  });
  const layout = { month: board.month, counts, cols, rows, seed: Number.isFinite(seed) ? seed : null, pieces, updated: new Date().toISOString() };
  const text = JSON.stringify(layout);
  if (text.length > MAX_LAYOUT_BYTES) throw new HttpError(400, "layout is too big");
  await Promise.all([env.BOARD.put(`layout:${board.month}`, text), env.BOARD.put(`board:${board.month}`, JSON.stringify(board))]);
  return json(await withLayout(env, board, layout), 200, cors);
}

// Writes per minute and per day, counted inside the month's own document so a write
// costs one KV put (the free tier allows 1,000 puts a day).
function rateLimit(board, isLayout) {
  const now = new Date().toISOString(), minute = now.slice(0, 16), day = now.slice(0, 10);
  const rl = board.rl || {};
  if (rl.m !== minute) { rl.m = minute; rl.mc = 0; }
  if (rl.d !== day) { rl.d = day; rl.dc = 0; rl.lc = 0; }
  if (rl.mc >= PER_MINUTE) return "too many changes this minute, try again shortly";
  if (rl.dc >= PER_DAY) return "too many changes today";
  if (isLayout && rl.lc >= LAYOUTS_PER_DAY) return "too many layout updates today";
  rl.mc++; rl.dc++;
  if (isLayout) rl.lc++;
  board.rl = rl;
  return null;
}
