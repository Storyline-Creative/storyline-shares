// Comments for the Hill family book review (share.storylinecreative.co/hill-family/<key>/).
// The photos and comments live in Vercel Blob, never in this public repository. Every call
// needs the review key from the link, which is only in the HILL_REVIEW_KEY env var.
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

const clean = (s, max) => (typeof s === "string" ? s.replace(/\s+$/g, "").replace(/^\s+/g, "").slice(0, max) : "");

export async function GET(request) {
  const u = new URL(request.url);
  if (!keyOk(u.searchParams.get("k"))) return reply({ error: "key" }, 403);
  try {
    if (u.searchParams.get("only") === "comments") return reply({ comments: await getComments() });
    const [b, comments] = await Promise.all([getBook(), getComments()]);
    return reply({ book: b, comments });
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
