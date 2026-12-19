#!/usr/bin/env node
// Local web server for the Etsy uploader UI.
//   node server.mjs            → http://localhost:4310 (opens your browser)
// Serves the built Angular app from ui/dist and a JSON API under /api.
// Only listens on 127.0.0.1, so nothing on your network can reach it.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { exec } from "node:child_process";
import { ROOT, loadConfig, readRawConfig, saveConfig, loadTokens, TOKENS_FILE } from "./lib/config.mjs";
import { login } from "./lib/auth.mjs";
import { EtsyClient } from "./lib/etsy.mjs";
import { findListingFolders, loadListing, loadState, VIDEO_EXT } from "./lib/listings.mjs";
import { getShopId, uploadOne, flattenTaxonomy, searchTaxonomy, simplifyProperties } from "./lib/uploader.mjs";

const PORT = Number(process.env.PORT || 4310);
const LISTINGS = path.join(ROOT, "listings");
const UI_DIR = path.join(ROOT, "ui", "dist", "ui", "browser");
const STATE_FILE = ".etsy-upload.json";
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".gif"]);
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".woff2": "font/woff2", ".pdf": "application/pdf", ".txt": "text/plain",
  ".mp4": "video/mp4", ".mov": "video/quicktime",
};

fs.mkdirSync(LISTINGS, { recursive: true });

// ---------- helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

async function readBody(req, limit = 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, "Request too large"); chunks.push(c); }
  return Buffer.concat(chunks);
}
// Streams an uploaded file straight to disk (videos can be ~100 MB).
function saveUpload(req, dest, limit) {
  return new Promise((resolve, reject) => {
    let size = 0, failed = false;
    const out = fs.createWriteStream(dest);
    const fail = (err) => { if (failed) return; failed = true; req.unpipe(out); out.destroy(); fs.rm(dest, { force: true }, () => {}); req.resume(); reject(err); };
    req.on("data", (c) => { size += c.length; if (size > limit) fail(new HttpError(413, `File is over ${Math.round(limit / 1048576)} MB`)); });
    req.on("error", fail);
    out.on("error", fail);
    out.on("finish", () => { if (!failed) resolve(); });
    req.pipe(out);
  });
}
const readJson = async (req) => { const b = await readBody(req); try { return b.length ? JSON.parse(b) : {}; } catch { throw new HttpError(400, "Invalid JSON"); } };

const safeName = (n) => {
  n = decodeURIComponent(n ?? "").trim();
  if (!/^[\w][\w\-. ]{0,100}$/.test(n) || n.includes("..")) throw new HttpError(400, `Invalid name: ${n}`);
  return n;
};
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "listing";
const cleanFileName = (n) => path.basename(String(n)).replace(/[^\w\-. ]+/g, "_").replace(/^\.+/, "").slice(0, 120) || "file";

function listingDir(name, mustExist = true) {
  const dir = path.join(LISTINGS, safeName(name));
  if (mustExist && !fs.existsSync(path.join(dir, "listing.json"))) throw new HttpError(404, `Listing not found: ${name}`);
  return dir;
}

function defaults() { return readRawConfig()?.defaults ?? {}; }

function summarize(folder) {
  const l = loadListing(folder, defaults());
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(path.join(folder, "listing.json"), "utf8")); } catch {}
  const state = fs.existsSync(path.join(folder, STATE_FILE)) ? loadState(folder) : null;
  return {
    name: l.name,
    listing: raw,
    effective: l.data ?? raw,
    images: (l.images ?? []).map((p) => path.basename(p)),
    files: (l.files ?? []).map((p) => ({ name: path.basename(p), size: fs.statSync(p).size })),
    videos: (l.videos ?? []).map((p) => ({ name: path.basename(p), size: fs.statSync(p).size })),
    errors: l.errors, warnings: l.warnings,
    upload: state ? { listing_id: state.listing_id ?? null, published: !!state.published,
      images_done: state.images_done ?? [], files_done: state.files_done ?? [],
      video_done: state.video_done ?? null, properties_done: !!state.properties_done } : null,
    modified: fs.statSync(path.join(folder, "listing.json")).mtimeMs,
  };
}

let taxonomyCache = null;
async function taxonomy() {
  if (!taxonomyCache) taxonomyCache = flattenTaxonomy((await new EtsyClient(loadConfig()).taxonomy()).results);
  return taxonomyCache;
}

const propertyCache = new Map();
async function categoryProperties(id) {
  if (!propertyCache.has(id)) propertyCache.set(id, simplifyProperties((await new EtsyClient(loadConfig()).taxonomyProperties(id)).results));
  return propertyCache.get(id);
}

let loginState = { pending: false, error: null, url: null };
let uploading = false;

// ---------- API ----------
async function api(req, res, parts, url) {
  const [resource, name, sub, file] = parts;
  const M = req.method;

  if (resource === "status" && M === "GET") {
    const raw = readRawConfig();
    const tokens = loadTokens();
    return json(res, 200, {
      configured: !!(raw?.keystring && !raw.keystring.startsWith("YOUR_") && raw?.shared_secret && !raw.shared_secret.startsWith("YOUR_")),
      keystring: raw?.keystring?.startsWith("YOUR_") ? "" : raw?.keystring ?? "",
      hasSecret: !!(raw?.shared_secret && !raw.shared_secret.startsWith("YOUR_")),
      redirect_port: raw?.redirect_port ?? 3003,
      shop_id: raw?.shop_id ?? null,
      defaults: raw?.defaults ?? {},
      loggedIn: !!tokens, userId: tokens?.user_id ?? null,
      login: loginState, uploading,
    });
  }

  if (resource === "config" && M === "PUT") {
    const body = await readJson(req);
    const cfg = readRawConfig() ?? { redirect_port: 3003, defaults: {} };
    if (typeof body.keystring === "string") cfg.keystring = body.keystring.trim();
    if (typeof body.shared_secret === "string" && body.shared_secret.trim()) cfg.shared_secret = body.shared_secret.trim();
    if (body.redirect_port) cfg.redirect_port = Number(body.redirect_port);
    if ("shop_id" in body) cfg.shop_id = body.shop_id || null;
    if (body.defaults && typeof body.defaults === "object") {
      cfg.defaults = { ...cfg.defaults, ...body.defaults };
      for (const [k, v] of Object.entries(cfg.defaults)) if (v === null || v === "") delete cfg.defaults[k];
    }
    saveConfig(cfg);
    taxonomyCache = null;
    return json(res, 200, { ok: true });
  }

  if (resource === "login" && M === "POST") {
    const cfg = loadConfig();
    if (loginState.pending && loginState.url) return json(res, 200, { url: loginState.url });
    loginState = { pending: true, error: null, url: null };
    const url = await new Promise((resolve, reject) => {
      login(cfg, { openBrowser: false, onUrl: (u) => { loginState.url = u; resolve(u); } })
        .then(() => { loginState = { pending: false, error: null, url: null }; })
        .catch((e) => { loginState = { pending: false, error: e.message, url: null }; reject(e); });
    });
    return json(res, 200, { url });
  }

  if (resource === "logout" && M === "POST") {
    if (fs.existsSync(TOKENS_FILE)) fs.unlinkSync(TOKENS_FILE);
    return json(res, 200, { ok: true });
  }

  if (resource === "shop" && M === "GET") {
    const cfg = loadConfig();
    const client = new EtsyClient(cfg);
    const shopId = await getShopId(client, cfg);
    const shop = await client.shop(shopId);
    const safe = async (fn) => { try { return (await fn()).results ?? []; } catch (e) { return { error: e.message }; } };
    return json(res, 200, {
      shop_id: shopId, shop_name: shop.shop_name, url: shop.url, currency: shop.currency_code,
      shipping: await safe(() => client.shippingProfiles(shopId)),
      returns: await safe(() => client.returnPolicies(shopId)),
      readiness: await safe(() => client.readinessStates(shopId)),
      sections: await safe(() => client.shopSections(shopId)),
    });
  }

  if (resource === "taxonomy" && M === "GET") {
    const flat = await taxonomy();
    const propsFor = url.searchParams.get("properties");
    if (propsFor) {
      if (!/^\d+$/.test(propsFor)) throw new HttpError(400, "Invalid category id");
      return json(res, 200, await categoryProperties(propsFor));
    }
    const id = url.searchParams.get("id");
    if (id) return json(res, 200, flat.find((n) => String(n.id) === id) ?? null);
    return json(res, 200, searchTaxonomy(flat, url.searchParams.get("q") ?? "", 50));
  }

  if (resource === "listings") {
    if (!name && M === "GET") {
      return json(res, 200, findListingFolders(LISTINGS).map(summarize).sort((a, b) => b.modified - a.modified));
    }
    if (!name && M === "POST") {
      const body = await readJson(req);
      const base = slugify(body.name || body.title || "new-listing");
      let n = base, i = 2;
      while (fs.existsSync(path.join(LISTINGS, n))) n = `${base}-${i++}`;
      const dir = path.join(LISTINGS, n);
      fs.mkdirSync(path.join(dir, "images"), { recursive: true });
      fs.mkdirSync(path.join(dir, "files"), { recursive: true });
      const listing = body.listing ?? {
        title: body.title ?? "", description: "", price: null, quantity: 999,
        type: defaults().type ?? "download", taxonomy_id: null, tags: [], materials: [],
      };
      fs.writeFileSync(path.join(dir, "listing.json"), JSON.stringify(listing, null, 2));
      return json(res, 201, summarize(dir));
    }

    const dir = listingDir(name);

    if (!sub && M === "GET") return json(res, 200, summarize(dir));
    if (!sub && M === "PUT") {
      const body = await readJson(req);
      fs.writeFileSync(path.join(dir, "listing.json"), JSON.stringify(body, null, 2));
      return json(res, 200, summarize(dir));
    }
    if (!sub && M === "DELETE") {
      // Moved, not erased: listings/.deleted/<name>-<time>
      const trash = path.join(LISTINGS, ".deleted");
      fs.mkdirSync(trash, { recursive: true });
      fs.renameSync(dir, path.join(trash, `${path.basename(dir)}-${Date.now()}`));
      return json(res, 200, { ok: true });
    }
    if (sub === "duplicate" && M === "POST") {
      const base = `${path.basename(dir)}-copy`;
      let n = base, i = 2;
      while (fs.existsSync(path.join(LISTINGS, n))) n = `${base}-${i++}`;
      const dest = path.join(LISTINGS, n);
      fs.cpSync(dir, dest, { recursive: true, filter: (src) => path.basename(src) !== STATE_FILE });
      return json(res, 201, summarize(dest));
    }
    if (sub === "reset-upload" && M === "POST") {
      const p = path.join(dir, STATE_FILE);
      if (fs.existsSync(p)) fs.unlinkSync(p);
      return json(res, 200, summarize(dir));
    }

    if (sub === "images" || sub === "files" || sub === "video") {
      const subdir = path.join(dir, sub);
      fs.mkdirSync(subdir, { recursive: true });

      if (file === "order" && M === "PUT") {
        const { order } = await readJson(req);
        const current = fs.readdirSync(subdir).filter((f) => !f.startsWith("."));
        if (!Array.isArray(order) || order.length !== current.length || !order.every((o) => current.includes(o)))
          throw new HttpError(400, "Order must list every current image exactly once");
        const strip = (f) => f.replace(/^\d+[-_ ]?/, "") || f;
        const renames = order.map((f, i) => [f, `${String(i + 1).padStart(2, "0")}-${strip(f)}`]);
        const tmp = renames.map(([f], i) => { const t = `.tmp-${i}-${Date.now()}`; fs.renameSync(path.join(subdir, f), path.join(subdir, t)); return t; });
        tmp.forEach((t, i) => fs.renameSync(path.join(subdir, t), path.join(subdir, renames[i][1])));
        // keep resume-state names in step, so a half-uploaded draft doesn't re-upload images
        const sp = path.join(dir, STATE_FILE);
        if (fs.existsSync(sp)) {
          const st = loadState(dir); const map = Object.fromEntries(renames);
          st.images_done = (st.images_done ?? []).map((n) => map[n] ?? n);
          fs.writeFileSync(sp, JSON.stringify(st, null, 2));
        }
        return json(res, 200, summarize(dir));
      }

      if (!file && M === "POST") {
        let fname = cleanFileName(url.searchParams.get("filename") ?? "upload");
        if (sub === "images" && !IMAGE_EXT.has(path.extname(fname).toLowerCase()))
          throw new HttpError(400, "Images must be .jpg, .png or .gif");
        if (sub === "video") {
          if (!VIDEO_EXT.has(path.extname(fname).toLowerCase())) throw new HttpError(400, "Video must be .mp4 or .mov");
          if (fs.readdirSync(subdir).some((f) => VIDEO_EXT.has(path.extname(f).toLowerCase())))
            throw new HttpError(400, "This listing already has a video. Remove it first (Etsy allows 1).");
        }
        if (sub === "images" && !/^\d+[-_ ]/.test(fname)) {
          const count = fs.readdirSync(subdir).filter((f) => !f.startsWith(".")).length;
          fname = `${String(count + 1).padStart(2, "0")}-${fname}`;
        }
        let dest = path.join(subdir, fname), i = 2;
        while (fs.existsSync(dest)) { const e = path.extname(fname); dest = path.join(subdir, `${path.basename(fname, e)}-${i++}${e}`); }
        await saveUpload(req, dest, (sub === "video" ? 100 : 20) * 1024 * 1024);
        return json(res, 201, summarize(dir));
      }

      if (file) {
        const p = path.join(subdir, safeName(file));
        if (!fs.existsSync(p)) throw new HttpError(404, "File not found");
        if (M === "GET") {
          res.writeHead(200, { "Content-Type": MIME[path.extname(p).toLowerCase()] ?? "application/octet-stream", "Cache-Control": "no-cache" });
          return fs.createReadStream(p).pipe(res);
        }
        if (M === "DELETE") { fs.unlinkSync(p); return json(res, 200, summarize(dir)); }
      }
    }
  }

  if (resource === "upload" && M === "POST") {
    const { names = [], publish = false } = await readJson(req);
    if (uploading) throw new HttpError(409, "An upload is already running");
    const cfg = loadConfig();
    uploading = true;
    res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" });
    const send = (ev) => res.write(JSON.stringify(ev) + "\n");
    const tally = { draft: 0, published: 0, skipped: 0, failed: 0 };
    try {
      const client = new EtsyClient(cfg);
      const shopId = await getShopId(client, cfg);
      for (const n of names) {
        const l = loadListing(listingDir(n), cfg.defaults);
        send({ type: "start", listing: n, title: l.data?.title });
        if (l.errors.length) {
          tally.failed++;
          send({ type: "result", listing: n, status: "invalid", error: l.errors.join("; ") });
          continue;
        }
        try {
          const r = await uploadOne(client, shopId, l, publish, (msg) => send({ type: "log", listing: n, msg }));
          tally[r.status]++;
          send({ type: "result", listing: n, ...r });
        } catch (e) {
          tally.failed++;
          send({ type: "result", listing: n, status: "failed", error: e.message, listing_id: loadState(l.folder).listing_id ?? null });
        }
      }
      send({ type: "done", tally });
    } catch (e) {
      send({ type: "fatal", error: e.message });
    } finally {
      uploading = false;
      res.end();
    }
    return;
  }

  throw new HttpError(404, "Unknown API route");
}

// ---------- static UI ----------
function serveStatic(req, res, pathname) {
  if (!fs.existsSync(UI_DIR)) {
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end("<h2>UI not built yet</h2><p>Run <code>npm run build:ui</code> in the etsy-uploader folder, then refresh.</p>");
  }
  let p = path.normalize(path.join(UI_DIR, decodeURIComponent(pathname)));
  if (!p.startsWith(UI_DIR) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(UI_DIR, "index.html");
  res.writeHead(200, { "Content-Type": MIME[path.extname(p)] ?? "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
}

const server = http.createServer(async (req, res) => {
  // Block requests from other websites pretending to be localhost (DNS rebinding).
  const host = (req.headers.host ?? "").split(":")[0];
  if (!["localhost", "127.0.0.1"].includes(host)) { res.writeHead(403).end("Forbidden"); return; }
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (!url.pathname.startsWith("/api/")) return serveStatic(req, res, url.pathname);
  // State-changing requests must come from this app itself.
  const origin = req.headers.origin;
  if (req.method !== "GET" && origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { res.writeHead(403).end("Forbidden"); return; }
  try {
    await api(req, res, url.pathname.slice(5).split("/").filter(Boolean), url);
  } catch (e) {
    if (res.headersSent) { res.end(); return; }
    json(res, e.status ?? 500, { error: e.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const link = `http://localhost:${PORT}`;
  console.log(`Etsy uploader UI running at ${link}  (Ctrl+C to stop)`);
  if (!process.argv.includes("--no-open") && !process.env.ETSY_NO_BROWSER) {
    exec(process.platform === "win32" ? `start "" "${link}"` : process.platform === "darwin" ? `open ${link}` : `xdg-open ${link}`);
  }
});
