// Layout for the Hill family book review page. A copy of the collage rules in the book's
// renderer (tools/book.py: justified, feature_cells, crop_for), plus a weighted layout for
// photos someone has resized. Coordinates are trim pixels at 300 dpi: x 0..7200, y 0..3600.
(function (root) {
  const DPI = 300, GUT = 30, SAFE = 150, HEAD_GAP = 90, TRIM = 3600;
  const HEAD_PT = 34, HEAD_K_PT = 9.5;
  const px = (pt) => Math.round((pt * DPI) / 72);

  function pageRects(side) {
    return side === "left"
      ? { bleed: [-38, -38, TRIM, TRIM + 38], trim: [0, 0, TRIM, TRIM] }
      : { bleed: [TRIM, -38, 2 * TRIM + 38, TRIM + 38], trim: [TRIM, 0, 2 * TRIM, TRIM] };
  }

  // Same order as itertools.product([0, 1], repeat=n - 1) in the renderer.
  function compositions(n) {
    const out = [], k = n - 1;
    for (let i = 0; i < 1 << k; i++) {
      const sizes = [];
      let run = 1;
      for (let j = 0; j < k; j++) {
        if ((i >> (k - 1 - j)) & 1) { sizes.push(run); run = 1; } else run++;
      }
      sizes.push(run);
      out.push(sizes);
    }
    return out;
  }

  const sum = (a) => a.reduce((s, v) => s + v, 0);

  // Python's justified(): the best rows-or-columns layout. Returns {cost, key, cells:[{j, r}]}
  // in photo order. Exact ties are decided by the last digit of a logarithm, which differs
  // between Python and JavaScript, so a near-tie goes to `prefer` (the page's current
  // arrangement) when it is one of them, otherwise to the first, as in Python.
  function justified(box, aspects, o = {}) {
    const gutter = o.gutter ?? GUT, fit = !!o.fit, scorer = o.scorer, mode = o.mode || "auto", rows = o.rows;
    const [X0, Y0, X1, Y1] = box;
    const cands = [];
    const tries = mode === "auto" ? [false, true] : [mode === "cols"];
    for (const transposed of tries) {
      const asp = aspects.map((a) => (transposed ? 1 / a : a));
      const w = transposed ? Y1 - Y0 : X1 - X0, h = transposed ? X1 - X0 : Y1 - Y0;
      for (const split of rows ? [rows] : compositions(aspects.length)) {
        const groups = [];
        let idx = 0;
        for (const k of split) { const g = []; for (let q = 0; q < k; q++) g.push(idx++); groups.push(g); }
        const nat = groups.map((g) => (w - gutter * (g.length - 1)) / sum(g.map((j) => asp[j])));
        const avail = h - gutter * (groups.length - 1);
        const s = avail / sum(nat);
        const crowd = 0.6 * sum(groups.map((g) => Math.max(0, g.length - 3)));
        const cells = [];
        let cost;
        if (fit) {
          const k = Math.min(1.0, avail / sum(nat));
          const rowsH = nat.map((rh) => rh * k);
          const usedH = sum(rowsH) + gutter * (groups.length - 1);
          let y = (h - usedH) / 2;
          groups.forEach((g, gi) => {
            const rh = rowsH[gi];
            const rowW = rh * sum(g.map((j) => asp[j])) + gutter * (g.length - 1);
            let x = (w - rowW) / 2;
            for (const j of g) { cells.push([j, x, y, rh * asp[j], rh]); x += rh * asp[j] + gutter; }
            y += rh + gutter;
          });
          const areas = cells.map((c) => c[3] * c[4]);
          const used = sum(areas) / (w * h);
          cost = scorer ? scorer(cells, { used, crowd, asp }) : 2.5 * (1 - used) + 0.7 * Math.log(Math.max(...areas) / Math.min(...areas)) + crowd;
        } else {
          let y = 0.0;
          groups.forEach((g, gi) => {
            const rh = nat[gi];
            let x = 0.0;
            for (const j of g) { const cw = rh * asp[j]; cells.push([j, x, y, cw, rh * s]); x += cw + gutter; }
            y += rh * s + gutter;
          });
          if (scorer) cost = scorer(cells, { used: 1, crowd, asp });
          else {
            const areas = cells.map((c) => c[3] * c[4]);
            cost = 3 * Math.abs(Math.log(s));
            cost += 0.7 * Math.log(Math.max(...areas) / Math.min(...areas));
            cost += crowd;
            if (Math.min(...areas) < (w * h) / 14) cost += 1.5;
            for (const c of cells) { const ca = c[3] / c[4]; if (ca > 2.6 || ca < 0.38) cost += 2; }
          }
        }
        cands.push({ cost, key: (transposed ? "c" : "r") + split.join("."), transposed, cells });
      }
    }
    const out = (c) => ({
      cost: c.cost,
      key: c.key,
      cells: c.cells.map(([j, x, y, cw, ch]) => {
        if (c.transposed) [x, y, cw, ch] = [y, x, ch, cw];
        return { j, r: [X0 + x, Y0 + y, X0 + x + cw, Y0 + y + ch] };
      }),
    });
    if (o.all) return cands.map(out);
    let best = cands[0];
    for (const c of cands) if (c.cost < best.cost) best = c;
    const near = cands.filter((c) => c.cost - best.cost < 1e-7);
    return out(near.find((c) => c.key === o.prefer) || near[0]);
  }

  // The arrangement a page has now, from where its photos sit.
  function keyOf(box, aspects, rects, o = {}) {
    let best = null, bestOff = Infinity;
    for (const c of justified(box, aspects, { ...o, all: true })) {
      let off = 0;
      c.cells.forEach((cell, i) => { for (let q = 0; q < 4; q++) off = Math.max(off, Math.abs(cell.r[q] - rects[i][q])); });
      if (off < bestOff) { bestOff = off; best = c.key; }
    }
    return bestOff <= 2 ? best : null;
  }

  // Python's feature_cells(): the first photo is the hero.
  function featureCells(box, aspects, hero, share = 0.6, mode = "auto", rows = null) {
    const [X0, Y0, X1, Y1] = box;
    const W = X1 - X0, H = Y1 - Y0;
    const where = hero || (aspects[0] < 1.1 ? "left" : "top");
    let hb, rb;
    if (where === "left" || where === "right") {
      const hw = W * share;
      hb = where === "left" ? [X0, Y0, X0 + hw, Y1] : [X1 - hw, Y0, X1, Y1];
      rb = where === "left" ? [X0 + hw + GUT, Y0, X1, Y1] : [X0, Y0, X1 - hw - GUT, Y1];
    } else {
      const hh = H * share;
      hb = where === "top" ? [X0, Y0, X1, Y0 + hh] : [X0, Y1 - hh, X1, Y1];
      rb = where === "top" ? [X0, Y0 + hh + GUT, X1, Y1] : [X0, Y0, X1, Y1 - hh - GUT];
    }
    const rest = justified(rb, aspects.slice(1), { mode, rows }).cells.map((c) => ({ j: c.j + 1, r: c.r }));
    return [{ j: 0, r: hb }, ...rest];
  }

  // Weighted layout, for a page where someone made a photo bigger or smaller. A photo's
  // weight is its share of the page, so its area follows the weight exactly: row heights
  // follow each row's total weight, and widths in a row follow each photo's weight. Of all
  // the ways to split the photos into rows or columns, it keeps the one that crops least.
  // When one photo is clearly the biggest it can also sit beside, above or below the rest.
  // Every way is returned with its cost; smartFill picks.
  function weightedRows(box, aspects, weights, gutter) {
    const n = aspects.length, [X0, Y0, X1, Y1] = box;
    const tw = sum(weights);
    const out = [];
    for (const transposed of [false, true]) {
      const asp = aspects.map((a) => (transposed ? 1 / a : a));
      const w = transposed ? Y1 - Y0 : X1 - X0, h = transposed ? X1 - X0 : Y1 - Y0;
      for (const split of compositions(n)) {
        const cells = [];
        let idx = 0, y = 0, crowd = 0;
        const availH = h - gutter * (split.length - 1);
        // a row's height is its weight over its width without the gaps, so every photo's
        // area follows its weight even when rows hold different numbers of photos
        const depth = (k, g) => sum(g.map((j) => weights[j])) / (w - gutter * (k - 1));
        let total = 0, q0 = 0;
        for (const k of split) { const g = []; for (let q = 0; q < k; q++) g.push(q0++); total += depth(k, g); }
        for (const k of split) {
          const g = [];
          for (let q = 0; q < k; q++) g.push(idx++);
          const wg = sum(g.map((j) => weights[j]));
          const rh = (availH * depth(k, g)) / total, availW = w - gutter * (k - 1);
          let x = 0;
          for (const j of g) { const cw = (availW * weights[j]) / wg; cells.push([j, x, y, cw, rh]); x += cw + gutter; }
          y += rh + gutter;
          crowd += 0.6 * Math.max(0, k - 3);
        }
        let crop = 0, slivers = 0;
        for (const c of cells) {
          const ca = c[3] / c[4];
          crop += Math.abs(Math.log(ca / asp[c[0]]));
          if (ca > 2.6 || ca < 0.38) slivers += 2;
        }
        const cost = (3 * crop) / n + slivers + crowd;
        out.push({
          cost,
          key: (transposed ? "c" : "r") + split.join("."),
          cells: cells.map(([j, x, y, cw, ch]) => {
            if (transposed) [x, y, cw, ch] = [y, x, ch, cw];
            return { j, r: [X0 + x, Y0 + y, X0 + x + cw, Y0 + y + ch] };
          }),
        });
      }
    }
    return out;
  }

  // Keep the page's current arrangement unless another is clearly better, so a page doesn't
  // jump around while someone resizes a photo.
  const STICK_FIT = 0.06, STICK_FILL = 0.25;
  // `base` is the best score the current arrangement has had during this edit: a page that
  // started in an arrangement that scores poorly stays in it until it gets clearly worse.
  function pick(cands, prefer, margin, base) {
    let best = cands[0];
    for (const c of cands) if (c.cost < best.cost - 1e-9) best = c;
    const cur = prefer ? cands.find((c) => c.key === prefer) : null;
    if (!cur) return { ...best, base: best.cost };
    const floor = Math.min(base ?? cur.cost, cur.cost);
    if (cur.cost - best.cost < margin || cur.cost - floor < margin) return { ...cur, base: floor };
    return { ...best, base: best.cost };
  }

  // The arrangement a page has now, among the weighted ones, from where its photos sit.
  function smartKeyOf(box, aspects, weights, gutter, rects, fit) {
    const cands = fit ? smartFit(box, aspects, weights, gutter, null, true) : smartFill(box, aspects, weights, gutter, null, true);
    let best = null, bestOff = Infinity;
    for (const c of cands) {
      let off = 0;
      for (const cell of c.cells) for (let q = 0; q < 4; q++) off = Math.max(off, Math.abs(cell.r[q] - rects[cell.j][q]));
      if (off < bestOff) { bestOff = off; best = c.key; }
    }
    return bestOff <= 30 ? best : null;
  }

  // A page set uncropped on white keeps every photo whole: it shrinks to fit its space and
  // sits in the middle of it.
  function contain(cells, aspects) {
    return cells.map((c) => {
      const [x0, y0, x1, y1] = c.r, w = x1 - x0, h = y1 - y0, a = aspects[c.j];
      const cw = Math.min(w, h * a), ch = cw / a;
      const x = x0 + (w - cw) / 2, y = y0 + (h - ch) / 2;
      return { j: c.j, r: [x, y, x + cw, y + ch] };
    });
  }

  // Returns {key, cells}: the arrangement's name (kept with the page so the next change starts
  // from it) and the photos' boxes in photo order.
  function smart(box, aspects, weights, gutter = GUT, fit = false, prefer = null, base = null) {
    const c = fit ? smartFit(box, aspects, weights, gutter, prefer, false, base) : smartFill(box, aspects, weights, gutter, prefer, false, base);
    return { key: c.key, base: c.base, cells: c.cells.slice().sort((a, b) => a.j - b.j) };
  }

  // Weighted layout for a page of whole photos on white. Each photo keeps its shape and its
  // area follows its weight exactly, so a bigger weight always means a bigger photo. Photos
  // sit in rows (or columns), each row centered, the whole block as large as the page allows.
  // Of all the ways to split the photos into rows or columns it keeps the one that fills the
  // page best.
  function smartFit(box, aspects, weights, gutter = GUT, prefer = null, all = false, base = null) {
    const [X0, Y0, X1, Y1] = box;
    const tw = sum(weights);
    const cands = [];
    for (const transposed of [false, true]) {
      const asp = aspects.map((a) => (transposed ? 1 / a : a));
      const w = transposed ? Y1 - Y0 : X1 - X0, h = transposed ? X1 - X0 : Y1 - Y0;
      const u = weights.map((v, j) => Math.sqrt((v / tw) * asp[j]));
      const t = weights.map((v, j) => Math.sqrt(v / tw / asp[j]));
      for (const split of compositions(aspects.length)) {
        const groups = [];
        let idx = 0;
        for (const k of split) { const g = []; for (let q = 0; q < k; q++) g.push(idx++); groups.push(g); }
        const rowW = groups.map((g) => sum(g.map((j) => u[j])));
        const rowH = groups.map((g) => Math.max(...g.map((j) => t[j])));
        let s = (h - gutter * (groups.length - 1)) / sum(rowH);
        groups.forEach((g, gi) => { s = Math.min(s, (w - gutter * (g.length - 1)) / rowW[gi]); });
        const used = (s * s) / (w * h);
        const crowd = 0.6 * sum(groups.map((g) => Math.max(0, g.length - 3)));
        const cost = 2.5 * (1 - used) + crowd;
        const usedH = s * sum(rowH) + gutter * (groups.length - 1);
        let y = (h - usedH) / 2;
        const cells = [];
        groups.forEach((g, gi) => {
          const rh = s * rowH[gi];
          let x = (w - (s * rowW[gi] + gutter * (g.length - 1))) / 2;
          for (const j of g) {
            let cx = x, cy = y + (rh - s * t[j]) / 2, cw = s * u[j], ch = s * t[j];
            if (transposed) [cx, cy, cw, ch] = [cy, cx, ch, cw];
            cells.push({ j, r: [X0 + cx, Y0 + cy, X0 + cx + cw, Y0 + cy + ch] });
            x += s * u[j] + gutter;
          }
          y += rh + gutter;
        });
        cands.push({ cost, key: (transposed ? "c" : "r") + split.join("."), cells });
      }
    }
    return all ? cands : pick(cands, prefer, STICK_FIT, base);
  }

  // Weighted layout for a page whose photos fill their boxes (cropped as needed): rows or
  // columns, or the biggest photo beside, above or below the rest.
  function smartFill(box, aspects, weights, gutter = GUT, prefer = null, all = false, base = null) {
    const n = aspects.length;
    const cands = weightedRows(box, aspects, weights, gutter);
    if (n >= 3) {
      const h = weights.indexOf(Math.max(...weights));
      const next = Math.max(...weights.filter((_, i) => i !== h));
      const weak = weights[h] < 1.5 * next ? 0.3 : 0;
      const restIdx = aspects.map((_, i) => i).filter((i) => i !== h);
      const restAsp = restIdx.map((i) => aspects[i]), restW = restIdx.map((i) => weights[i]);
      const [X0, Y0, X1, Y1] = box;
      const W = X1 - X0, H = Y1 - Y0;
      const share = weights[h] / sum(weights);
      for (const where of ["left", "top", "right", "bottom"]) {
        // first in the order reads best on the left or on top, last on the right or bottom
        const odd = (h === 0 && (where === "right" || where === "bottom")) || (h === n - 1 && (where === "left" || where === "top")) ? 0.05 : 0;
        let hb, rb;
        if (where === "left" || where === "right") {
          const hw = (W - gutter) * share;
          hb = where === "left" ? [X0, Y0, X0 + hw, Y1] : [X1 - hw, Y0, X1, Y1];
          rb = where === "left" ? [X0 + hw + gutter, Y0, X1, Y1] : [X0, Y0, X1 - hw - gutter, Y1];
        } else {
          const hh = (H - gutter) * share;
          hb = where === "top" ? [X0, Y0, X1, Y0 + hh] : [X0, Y1 - hh, X1, Y1];
          rb = where === "top" ? [X0, Y0 + hh + gutter, X1, Y1] : [X0, Y0, X1, Y1 - hh - gutter];
        }
        const ca = (hb[2] - hb[0]) / (hb[3] - hb[1]);
        const heroCost = 3 * Math.abs(Math.log(ca / aspects[h])) + (ca > 2.6 || ca < 0.38 ? 2 : 0);
        for (const rest of weightedRows(rb, restAsp, restW, gutter)) {
          // rest.cost is the rest's average crop (times 3) plus penalties; weigh it by count
          const cost = (heroCost + rest.cost * (n - 1)) / n + 0.1 + weak + odd;
          cands.push({ cost, key: `h${h}${where[0]}.${rest.key}`, cells: [{ j: h, r: hb }, ...rest.cells.map((c) => ({ j: restIdx[c.j], r: c.r }))] });
        }
      }
    }
    return all ? cands : pick(cands, prefer, STICK_FILL, base);
  }

  // Python's place() and crop_for(): which part of the photo fills a cell.
  function place(lo0, hi0, win, biasLo) {
    const lo = Math.max(0, lo0), hi = Math.min(1, hi0);
    let start;
    if (hi - lo <= win) {
      start = biasLo ? lo - Math.min(0.08, (win - (hi - lo)) * 0.35) : (lo + hi) / 2 - win / 2;
      start = Math.min(start, lo);
      start = Math.max(start, hi - win);
    } else start = biasLo ? lo - 0.02 : (lo + hi) / 2 - win / 2;
    return Math.min(Math.max(start, 0), 1 - win);
  }

  function cropWindow(imgAspect, cellAspect, fb, zoom = 1, focus = null) {
    let ww, wh;
    if (imgAspect > cellAspect) { wh = 1 / zoom; ww = cellAspect / imgAspect / zoom; } else { ww = 1 / zoom; wh = imgAspect / cellAspect / zoom; }
    if (focus) {
      const left = Math.min(Math.max(focus[0] - ww / 2, 0), 1 - ww);
      const top = Math.min(Math.max(focus[1] - wh / 2, 0), 1 - wh);
      return { left, top, ww, wh };
    }
    const left = place(fb[0], fb[2], ww, false);
    const top = place(fb[1], fb[3], wh, !!fb[4]);
    return { left, top, ww, wh };
  }

  // The box a collage fills, from the page's settings (render_page_body in the renderer).
  function gridBox(page, side, headH) {
    const { bleed, trim } = pageRects(side);
    if (page.bleed) {
      let [x0, y0, x1, y1] = bleed;
      if (headH != null) y0 = trim[1] + Math.round(page.band * DPI);
      return side === "left" ? [x0, y0, x1 - GUT / 2, y1] : [x0 + GUT / 2, y0, x1, y1];
    }
    const m = Math.round(page.margin * DPI);
    const box = [trim[0] + m, trim[1] + m, trim[2] - m, trim[3] - m];
    if (headH != null) box[1] += headH + HEAD_GAP;
    return box;
  }

  root.BookLayout = { DPI, GUT, SAFE, HEAD_GAP, TRIM, HEAD_PT, HEAD_K_PT, px, pageRects, compositions, justified, keyOf, contain, featureCells, smart, smartFit, smartFill, smartKeyOf, cropWindow, gridBox };
})(typeof window !== "undefined" ? window : globalThis);
