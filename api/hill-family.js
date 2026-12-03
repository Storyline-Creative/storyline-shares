// Comments and layout changes for the Hill family book review
// (share.storylinecreative.co/hill-family/<key>/). The photos, comments and layout changes
// live in Vercel Blob, never in this public repository. Every call needs the review key from
// the link, which is only in the HILL_REVIEW_KEY env var. Every saved layout is kept, so an
// earlier version of a spread can always be brought back.
import { del, list, put } from "@vercel/blob";
import { randomBytes, timingSafeEqual } from "node:crypto";

const PFX = "hill-family-2026/";
const KEY = process.env.HILL_REVIEW_KEY || "";
let book = null;
let bookAt = 0;
const seen = new Map(); // comment blob url -> comment

const reply = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-robots-tag": "noindex" },
  });

const keyOk = (k) => {
  if (!KEY || typeof k !== "string" || k.length !== KEY.length) return false;
  return timingSafeEqual(Buffer.from(k), Buffer.from(KEY));
};

async function listAll(prefix) {
  const out = [];
  let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    out.push(...r.blobs);
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}

async function getBook() {
  if (book && Date.now() - bookAt < 120000) return book;
  const blobs = await listAll(PFX + "book/");
  blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
  if (!blobs.length) throw new Error("no book");
  book = await (await fetch(blobs[0].url, { cache: "no-store" })).json();
  bookAt = Date.now();
  return book;
}

async function getComments() {
  const blobs = await listAll(PFX + "comments/");
  const items = await Promise.all(
    blobs.map(async (b) => {
      if (!seen.has(b.url)) {
        try {
          seen.set(b.url, await (await fetch(b.url)).json());
        } catch {
          return null;
        }
      }
      return seen.get(b.url);
    }),
  );
  return items.filter(Boolean).sort((a, b) => (a.at < b.at ? -1 : 1));
}

// The newest saved layout of each spread: edits/<spread>/<time>-<id>.json
async function getEdits() {
  const blobs = await listAll(PFX + "edits/");
  const latest = new Map();
  for (const b of blobs) {
    const m = b.pathname.match(/edits\/(\d+)\/(\d+)-/);
    if (!m) continue;
    const cur = latest.get(m[1]);
    if (!cur || Number(m[2]) > cur.t) latest.set(m[1], { t: Number(m[2]), url: b.url });
  }
  const out = {};
  await Promise.all(
    [...latest].map(async ([n, { url }]) => {
      if (!seen.has(url)) {
        try {
          seen.set(url, await (await fetch(url)).json());
        } catch {
          return;
        }
      }
      out[n] = seen.get(url);
    }),
  );
  return out;
}

const SLOT = /^(left|right|spread):(head|title|text)$/;
// Which photos a spread holds. Saved with each layout change, so a change is only used on
// the spread it was made for, even after spreads are added or taken out of the book.
const sigOf = (sp) => [...new Set(sp.ph.map((p) => p.id))].sort().join("|");
const str = (v, max) => (v == null ? undefined : typeof v === "string" ? v.slice(0, max) : null);

// A layout change may only rearrange, resize and reword what is already on the spread.
function checkEdit(data, sp) {
  if (data === null) return null;
  if (typeof data !== "object" || Array.isArray(data)) return "data";
  const pages = data.pages || {};
  const text = data.text || {};
  if (typeof pages !== "object" || typeof text !== "object") return "data";
  const onSpread = new Set(sp.ph.map((p) => p.id));
  const out = { pages: {}, text: {} };
  const moved = [];
  for (const [side, pg] of Object.entries(pages)) {
    if (side !== "left" && side !== "right") return "side";
    if (!sp.pages?.[side] || !["grid", "feature"].includes(sp.pages[side].kind)) return "page";
    if (!Array.isArray(pg.ids) || pg.ids.length < 1 || pg.ids.length > 14) return "ids";
    if (!pg.ids.every((id) => typeof id === "string" && onSpread.has(id))) return "photo";
    if (!Array.isArray(pg.cells) || pg.cells.length !== pg.ids.length) return "cells";
    const cells = [];
    for (const c of pg.cells) {
      if (!c || !pg.ids.includes(c.id) || !Array.isArray(c.r) || c.r.length !== 4) return "cell";
      if (!c.r.every((v) => Number.isFinite(v) && v > -100 && v < 7400)) return "cell";
      cells.push({ id: c.id, r: c.r.map((v) => Math.round(v * 10) / 10) });
    }
    const w = pg.w == null ? null : pg.w;
    if (w !== null && (!Array.isArray(w) || w.length !== pg.ids.length || !w.every((v) => Number.isFinite(v) && v > 0 && v < 100))) return "w";
    moved.push(...pg.ids);
    out.pages[side] = { ids: pg.ids, w, key: str(pg.key, 60) ?? null, cells };
  }
  // every photo that was on a changed page is still on one of them, exactly once
  const before = Object.keys(out.pages).flatMap((side) => sp.pages[side].ids);
  if (moved.length !== new Set(moved).size || [...before].sort().join("|") !== [...moved].sort().join("|")) return "moved";
  for (const [slot, v] of Object.entries(text)) {
    if (!SLOT.test(slot)) return "slot";
    if (v === null) { out.text[slot] = null; continue; }
    if (typeof v !== "object") return "text";
    const t = {};
    for (const k of ["text", "kicker", "title", "sub"]) {
      const s = str(v[k], k === "title" ? 300 : 200);
      if (s === null) return "text";
      if (s !== undefined) t[k] = s;
    }
    out.text[slot] = t;
  }
  return out;
}

const clean = (s, max) => (typeof s === "string" ? s.replace(/\s+$/g, "").replace(/^\s+/g, "").slice(0, max) : "");

export async function GET(request) {
  const u = new URL(request.url);
  if (!keyOk(u.searchParams.get("k"))) return reply({ error: "key" }, 403);
  try {
    if (u.searchParams.get("only") === "comments") {
      const [comments, edits] = await Promise.all([getComments(), getEdits()]);
      return reply({ comments, edits });
    }
    const [b, comments, edits] = await Promise.all([getBook(), getComments(), getEdits()]);
    return reply({ book: b, comments, edits });
  } catch (e) {
    console.error(e);
    return reply({ error: "server" }, 500);
  }
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return reply({ error: "body" }, 400);
  }
  if (!keyOk(body.k)) return reply({ error: "key" }, 403);
  const by = clean(body.by, 40);
  if (!by) return reply({ error: "by" }, 400);
  try {
    if (body.op === "delete") {
      const id = clean(body.id, 40);
      const blob = (await listAll(PFX + "comments/")).find((b) => b.pathname.endsWith(`-${id}.json`));
      if (!blob) return reply({ ok: true });
      const c = seen.get(blob.url) || (await (await fetch(blob.url)).json());
      if (c.by !== by) return reply({ error: "not yours" }, 403);
      await del(blob.url);
      seen.delete(blob.url);
      return reply({ ok: true });
    }
    const b = await getBook();
    if (body.op === "edit") {
      const n = Number(body.spread);
      const sp = b.spreads[n - 1];
      if (!Number.isInteger(n) || !sp) return reply({ error: "spread" }, 400);
      if (JSON.stringify(body.data ?? null).length > 40000) return reply({ error: "big" }, 400);
      const data = body.data === null ? null : checkEdit(body.data, sp);
      if (typeof data === "string") return reply({ error: data }, 400);
      const name = clean(body.name, 60);
      if (!name) return reply({ error: "name" }, 400);
      const latest = (await getEdits())[String(n)];
      if ((latest?.v ?? null) !== (body.base ?? null)) return reply({ error: "changed", edit: latest ?? null }, 409);
      const v = randomBytes(9).toString("base64url");
      const edit = { v, spread: n, sig: sigOf(sp), by, name, at: new Date().toISOString(), data };
      const r = await put(`${PFX}edits/${n}/${Date.now()}-${v}.json`, JSON.stringify(edit), {
        access: "public",
        addRandomSuffix: false,
        contentType: "application/json",
      });
      seen.set(r.url, edit);
      return reply({ edit });
    }
    const spread = Number(body.spread);
    const text = clean(body.text, 2000);
    const name = clean(body.name, 60);
    const photo = body.photo == null ? null : clean(String(body.photo), 80);
    if (!text || !name) return reply({ error: "empty" }, 400);
    if (!Number.isInteger(spread) || spread < 0 || spread > b.spreads.length) return reply({ error: "spread" }, 400);
    if (photo && !b.spreads[spread - 1]?.ph.some((p) => p.id === photo)) return reply({ error: "photo" }, 400);
    const id = randomBytes(9).toString("base64url");
    const c = { id, spread, photo, text, name, by, at: new Date().toISOString() };
    const r = await put(`${PFX}comments/${Date.now()}-${id}.json`, JSON.stringify(c), {
      access: "public",
      addRandomSuffix: false,
      contentType: "application/json",
    });
    seen.set(r.url, c);
    return reply({ comment: c });
  } catch (e) {
    console.error(e);
    return reply({ error: "server" }, 500);
  }
}
