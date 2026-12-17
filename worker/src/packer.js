// Habit Tetris packing, shared word for word by the Worker and habit-tetris.html.
// Edit it here, then run `node worker/sync-packer.mjs` to copy it into the page.
  // <packer> generated from worker/src/packer.js by worker/sync-packer.mjs: edit it there
  // Legend shapes as drawn in the journal (x right, y down). Order = habit order.
  const PIECES = [
    { key: "I", cells: [[0,0],[0,1],[0,2],[0,3]] },
    { key: "S", cells: [[0,0],[0,1],[1,1],[1,2]] },
    { key: "Z", cells: [[1,0],[1,1],[0,1],[0,2]] },
    { key: "T", cells: [[0,0],[0,1],[0,2],[1,1]] },
    { key: "J", cells: [[1,0],[1,1],[1,2],[0,2]] },
    { key: "L", cells: [[0,0],[0,1],[0,2],[1,2]] },
    { key: "O", cells: [[0,0],[1,0],[0,1],[1,1]] },
  ];

  // ---------- geometry ----------
  const norm = cells => {
    const mx = Math.min(...cells.map(c => c[0])), my = Math.min(...cells.map(c => c[1]));
    return cells.map(([x, y]) => [x - mx, y - my]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  };
  const prep = cells => {
    const w = Math.max(...cells.map(c => c[0])) + 1;
    const bot = Array(w).fill(99), top = Array(w).fill(-1);
    for (const [x, y] of cells) { bot[x] = Math.min(bot[x], y); top[x] = Math.max(top[x], y); }
    return { cells, w, bot, top, h: Math.max(...cells.map(c => c[1])) + 1 };
  };
  // Packing works with y pointing up; flipping the legend's y keeps each piece's handedness when drawn back.
  const ROTS = PIECES.map(p => {
    let cur = norm(p.cells.map(([x, y]) => [x, -y]));
    const out = [], seen = new Set();
    for (let r = 0; r < 4; r++) {
      const k = JSON.stringify(cur);
      if (!seen.has(k)) { seen.add(k); out.push(prep(cur)); }
      cur = norm(cur.map(([x, y]) => [y, -x]));
    }
    return out;
  });

  const mulberry32 = a => () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // ---------- packing ----------
  function evalMove(h, rot, x, W) {
    let land = 0;
    for (let i = 0; i < rot.w; i++) land = Math.max(land, h[x + i] - rot.bot[i]);
    let holes = 0;
    const nh = h.slice();
    for (let i = 0; i < rot.w; i++) { holes += land + rot.bot[i] - h[x + i]; nh[x + i] = land + rot.top[i] + 1; }
    let bump = 0, maxH = 0, minH = 1e9, wells = 0;
    for (let i = 0; i < W; i++) {
      if (i) bump += Math.abs(nh[i] - nh[i - 1]);
      maxH = Math.max(maxH, nh[i]); minH = Math.min(minH, nh[i]);
      const d = Math.min(i ? nh[i - 1] : 1e9, i < W - 1 ? nh[i + 1] : 1e9) - nh[i];
      if (d >= 3) wells += d - 2;
    }
    const score = -holes * 10 - bump - land * 0.8 - (maxH - minH) * 0.4 - wells * 1.5;
    return { score, land, holes, nh, maxH };
  }

  // Edges the piece would share with pieces of the same habit; used to spread colors apart.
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

  function packOnce(counts, W, rng, noise) {
    const rem = counts.slice();
    let left = rem.reduce((a, b) => a + b, 0);
    let heights = Array(W).fill(0), holes = 0;
    const own = new Int8Array(W * (Math.ceil(left * 4 / W) + 60)).fill(-1);
    const placed = [], used = Array(7).fill(0), N = left;
    let last = -1;
    while (left > 0) {
      const i = N - left;
      let best = null, bestS = -Infinity;
      for (let t = 0; t < 7; t++) {
        if (!rem[t]) continue;
        // keep every habit on pace through the stack so rare pieces (books, movies) spread out,
        // and avoid runs of one color
        const lag = counts[t] * (i + 0.5) / N - used[t];
        const ahead = used[t] + 1 - counts[t] * (i + 1) / N; // how far placing it now would run ahead
        const bal = 2.2 * Math.max(-1.5, Math.min(1.5, lag)) - 14 * Math.max(0, ahead - 0.5) - (t === last ? 1.2 : 0);
        for (const rot of ROTS[t]) for (let x = 0; x <= W - rot.w; x++) {
          const r = evalMove(heights, rot, x, W);
          const s = r.score + bal - 2.5 * sameTouches(own, W, rot.cells, x, r.land, t) + rng() * noise;
          if (s > bestS) { bestS = s; best = { t, rot, x, r }; }
        }
      }
      heights = best.r.nh; holes += best.r.holes;
      for (const [dx, dy] of best.rot.cells) own[(best.r.land + dy) * W + best.x + dx] = best.t;
      placed.push({ habit: best.t, cells: best.rot.cells.map(([dx, dy]) => [best.x + dx, best.r.land + dy]) });
      rem[best.t]--; used[best.t]++; left--; last = best.t;
    }
    return { placed, heights, holes };
  }

  function fillBlank(heights, W, limit, rng) {
    const placed = [];
    let bag = [];
    for (let guard = 0; guard < 400; guard++) {
      // Deal shapes from a shuffled bag of all seven, like real Tetris, so the blank area looks varied.
      if (bag.length < 7) bag = bag.concat([0, 1, 2, 3, 4, 5, 6].sort(() => rng() - 0.5));
      let best = null;
      for (let k = 0; k < bag.length && !best; k++) {
        const t = bag[k];
        let bestS = -Infinity;
        for (const rot of ROTS[t]) for (let x = 0; x <= W - rot.w; x++) {
          const r = evalMove(heights, rot, x, W);
          if (r.maxH > limit) continue;
          const s = r.score + rng();
          if (s > bestS) { bestS = s; best = { t, rot, x, r }; }
        }
        if (best) bag.splice(k, 1);
      }
      if (!best) break;
      heights = best.r.nh;
      placed.push({ habit: -1, cells: best.rot.cells.map(([dx, dy]) => [best.x + dx, best.r.land + dy]) });
    }
    return placed;
  }

  function pack(counts, W, seed) {
    let best = null;
    const tries = 60;
    for (let a = 0; a < tries; a++) {
      const rng = mulberry32(seed * 7919 + a);
      const res = packOnce(counts, W, rng, a === 0 && seed === 1 ? 0.3 : 1.6);
      const top = Math.max(0, ...res.heights);
      let bump = 0;
      for (let i = 1; i < W; i++) bump += Math.abs(res.heights[i] - res.heights[i - 1]);
      res.rank = res.holes * 1000 + top * 10 + bump;
      res.top = top;
      if (!best || res.rank < best.rank) best = res;
    }
    return best;
  }

  // ---------- one piece at a time (the service and the page share this) ----------
  // A stored layout: { cols, minRows, rows, seed, blank, pieces: [{ h, id, cells }] }, cells as
  // [x, y] with y = 0 the bottom row. h = -1 marks a blank filler piece (no id).

  // Column heights and which habit owns each square, from a layout's colored pieces.
  function boardOf(pieces, W, rows) {
    const heights = Array(W).fill(0), own = new Int8Array(W * (rows + 8)).fill(-1);
    for (const p of pieces) for (const [x, y] of p.cells) {
      heights[x] = Math.max(heights[x], y + 1);
      if (y < rows + 8) own[y * W + x] = p.h;
    }
    return { heights, own };
  }

  // Where a new piece of habit t lands: the packer's own scoring, everything else stays put.
  function dropPiece(pieces, W, rows, t) {
    const { heights, own } = boardOf(pieces, W, Math.max(rows, ...heights0(pieces)) + 8);
    let best = null, bestS = -Infinity;
    for (const rot of ROTS[t]) for (let x = 0; x <= W - rot.w; x++) {
      const r = evalMove(heights, rot, x, W);
      const s = r.score - 2.5 * sameTouches(own, W, rot.cells, x, r.land, t);
      if (s > bestS) { bestS = s; best = { rot, x, r }; }
    }
    return best.rot.cells.map(([dx, dy]) => [best.x + dx, best.r.land + dy]);
  }
  const heights0 = pieces => pieces.map(p => Math.max(...p.cells.map(c => c[1] + 1)));

  // Give id-less colored pieces (from a full repack) the ids of logged pieces of the same habit.
  function assignIds(pieces, order) {
    const used = new Set(pieces.filter(p => p.id).map(p => p.id)), free = {};
    for (const p of order) if (!used.has(p.id)) (free[p.h] = free[p.h] || []).push(p.id);
    return pieces.filter(p => p.h >= 0).map(p => p.id ? p : { h: p.h, id: (free[p.h] || []).shift(), cells: p.cells });
  }

  // Bring a layout in line with the logged pieces: pieces no longer logged come out (leaving a
  // gap), new ones drop in on top in the order they were logged, then blank fillers are redone.
  function syncLayout(layout, order) {
    const W = layout.cols, minRows = layout.minRows || layout.rows || 30;
    const ids = new Set(order.map(p => p.id));
    const pieces = assignIds(layout.pieces || [], order).filter(p => p.id && ids.has(p.id));
    const have = new Set(pieces.map(p => p.id));
    for (const p of order) {
      if (have.has(p.id)) continue;
      pieces.push({ h: p.h, id: p.id, cells: dropPiece(pieces, W, minRows, p.h) });
    }
    const rows = Math.max(minRows, 0, ...heights0(pieces));
    let fillers = [];
    if (layout.blank) {
      const { heights } = boardOf(pieces, W, rows);
      fillers = fillBlank(heights, W, rows, mulberry32((layout.seed || 1) * 31 + 7)).map(f => ({ h: -1, cells: f.cells }));
    }
    return { cols: W, minRows, rows, seed: layout.seed || 1, blank: !!layout.blank, pieces: pieces.concat(fillers) };
  }

  // </packer>

export { PIECES, ROTS, mulberry32, evalMove, sameTouches, packOnce, fillBlank, pack, boardOf, dropPiece, assignIds, syncLayout };
