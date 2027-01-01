// Habit Tetris counts service: one JSON document per month in D1, shared by the
// habit-tetris.html page and the iPhone widget. No auth by design (the widget can't
// hold a secret); the damage limit is +1/-1 writes only, a month window for changes and a
// rate limit. Any past month can be read; an empty past month can be seeded once.

import { syncLayout, assignIds } from "./packer.js";

const HABITS = 7;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const FIRST_MONTH = "2025-01";
const PER_MINUTE = 30;
const PER_DAY = 500;
const MAX_BATCH = 100;
const LAYOUTS_PER_DAY = 200;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (request.method === "GET" && url.pathname === "/v1/board") {
        const month = checkPastMonth(url.searchParams.get("month"));
        return json(publicBoard(await readBoard(env, month)), 200, cors);
      }
      // A whole year's totals and logs in one reply, for the page's Past months and its spreadsheet.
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
        // new pieces drop onto the stored board; removed ones come out
        // (a past month is only kept for its totals and log, so it gets no board)
        if (op !== "note" && op !== "layout" && inWindow(month)) board.layout = syncLayout(board.layout || DEFAULT_LAYOUT, board.order);
        if (board.layout) board.layout.counts = board.counts;
        board.updated = new Date().toISOString();
        await saveBoard(env, month, board);
        return json(publicBoard(board), 200, cors);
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
  if (!inWindow(month)) throw new HttpError(400, "month must be within one month of now");
  return month;
}

// Months that can be changed: last, this and next.
function inWindow(month) { return [nyMonth(-1), nyMonth(0), nyMonth(1)].includes(month); }

// Months that can be read, or seeded while empty: anything from FIRST_MONTH to next month.
function checkPastMonth(month) {
  if (typeof month !== "string" || !MONTH_RE.test(month)) throw new HttpError(400, "month must look like 2026-12");
  if (month < FIRST_MONTH || month > nyMonth(1)) throw new HttpError(400, `month must be from ${FIRST_MONTH} to next month`);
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

// Months are stored in D1 when the Worker has a DB binding: unlike KV, a read there always
// sees the last write, so taps and edits made seconds apart can't overwrite each other.
// Months only in KV (from before D1) are read from KV once and then saved to D1.
let tableReady = false;
async function db(env) {
  if (!env.DB) return null;
  if (!tableReady) { await env.DB.prepare("CREATE TABLE IF NOT EXISTS boards (month TEXT PRIMARY KEY, doc TEXT NOT NULL)").run(); tableReady = true; }
  return env.DB;
}

async function readBoard(env, month) {
  const d1 = await db(env);
  if (d1) {
    const row = await d1.prepare("SELECT doc FROM boards WHERE month = ?").bind(month).first();
    if (row) return JSON.parse(row.doc);
  }
  const stored = env.BOARD ? await env.BOARD.get(`board:${month}`, "json") : null;
  if (stored && !stored.layout) {
    const old = await env.BOARD.get(`layout:${month}`, "json");
    if (old) stored.layout = { cols: old.cols, minRows: old.rows, seed: old.seed || 1, blank: old.pieces.some(p => p.h < 0), pieces: old.pieces };
  }
  if (stored) return stored;
  return { month, counts: Array(HABITS).fill(0), order: [], updated: null };
}

// The year's months that have pieces: counts, and the log as {h, d, n}.
async function readYear(env, year) {
  const d1 = await db(env);
  let boards;
  if (d1) {
    const { results } = await d1.prepare("SELECT month, json_extract(doc, '$.order') AS ord FROM boards WHERE month BETWEEN ? AND ? ORDER BY month").bind(`${year}-01`, `${year}-12`).all();
    boards = results.map(r => ({ month: r.month, order: JSON.parse(r.ord || "[]") }));
  } else {
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    boards = await Promise.all(months.map(async month => ({ month, order: (await readBoard(env, month)).order })));
  }
  return boards.filter(b => b.order.length).map(b => ({ month: b.month, counts: countsOf(b.order), log: b.order.map(({ h, d, n }) => ({ h, d: d || undefined, n })) }));
}

async function saveBoard(env, month, board) {
  const d1 = await db(env);
  if (d1) await d1.prepare("INSERT INTO boards (month, doc) VALUES (?, ?) ON CONFLICT(month) DO UPDATE SET doc = excluded.doc").bind(month, JSON.stringify(board)).run();
  else await env.BOARD.put(`board:${month}`, JSON.stringify(board));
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

const DEFAULT_LAYOUT = { cols: 16, minRows: 30, seed: 1, blank: false, pieces: [] };

// What clients see: the month without the rate-limit bookkeeping. layout is always current.
function publicBoard(board) {
  const { rl, ...pub } = board;
  if (!pub.layout && pub.order.length && inWindow(pub.month)) pub.layout = { ...syncLayout(DEFAULT_LAYOUT, pub.order), counts: pub.counts };
  return { ...pub, layout: pub.layout || null };
}

// A full board from the page (Shuffle layout, or a change of columns, rows or blank pieces).
function setLayout(board, body) {
  const counts = checkCounts(body.counts);
  if (counts.some((n, i) => n !== countsOf(board.order)[i])) return "layout counts don't match the stored counts";
  const { cols, seed } = body, minRows = body.minRows ?? body.rows;
  if (!Number.isInteger(cols) || cols < 4 || cols > 40 || !Number.isInteger(minRows) || minRows < 4 || minRows > 120) throw new HttpError(400, "cols and rows must be whole numbers");
  if (!Array.isArray(body.pieces) || body.pieces.length > 400) throw new HttpError(400, "pieces must be a list");
  const pieces = body.pieces.filter(p => p && p.h !== -1).map(p => {
    if (!Number.isInteger(p.h) || p.h < 0 || p.h >= HABITS || !Array.isArray(p.cells) || p.cells.length !== 4) throw new HttpError(400, "each piece needs h and 4 cells");
    const cells = p.cells.map(c => {
      if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isInteger) || c[0] < 0 || c[0] >= cols || c[1] < 0 || c[1] >= 200) throw new HttpError(400, "cells must be [x, y] inside the board");
      return [c[0], c[1]];
    });
    return { h: p.h, cells };
  });
  board.layout = syncLayout({ cols, minRows, seed: Number.isInteger(seed) ? seed : 1, blank: !!body.blank, pieces: assignIds(pieces, board.order) }, board.order);
  return null;
}

// Writes per minute and per day, counted inside the month's own document so a write
// costs one database write.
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
