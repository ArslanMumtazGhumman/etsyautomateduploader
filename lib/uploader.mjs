// Shared upload logic used by both the command line (etsy.mjs) and the web UI (server.mjs).
import path from "node:path";
import { buildPayload, loadState, saveState } from "./listings.mjs";

export async function getShopId(client, cfg) {
  if (cfg.shop_id) return cfg.shop_id;
  const me = await client.me();
  if (!me.shop_id) throw new Error("This Etsy account has no shop.");
  return me.shop_id;
}

// Uploads one listing folder. Resumes from .etsy-upload.json if a previous run stopped partway.
// log(message) receives progress lines. Returns { status: "draft"|"published"|"skipped", listing_id }.
export async function uploadOne(client, shopId, l, publish, log = console.log) {
  const state = loadState(l.folder);
  if (state.published) { log("already published — skipping"); return { status: "skipped", listing_id: state.listing_id }; }

  if (!state.listing_id) {
    const created = await client.createDraftListing(shopId, buildPayload(l.data));
    state.listing_id = created.listing_id;
    saveState(l.folder, state);
    log(`draft created: listing ${state.listing_id}`);
  } else {
    log(`resuming draft ${state.listing_id}`);
  }

  const alts = l.data.image_alt_texts ?? [];
  for (const [i, img] of l.images.entries()) {
    const name = path.basename(img);
    if (state.images_done.includes(name)) continue;
    await client.uploadImage(shopId, state.listing_id, img, i + 1, alts[i]);
    state.images_done.push(name);
    saveState(l.folder, state);
    log(`image ${i + 1}/${l.images.length}: ${name}`);
  }

  if (l.data.type !== "physical") {
    for (const [i, f] of l.files.entries()) {
      const name = path.basename(f);
      if (state.files_done.includes(name)) continue;
      await client.uploadFile(shopId, state.listing_id, f, i + 1);
      state.files_done.push(name);
      saveState(l.folder, state);
      log(`file ${i + 1}/${l.files.length}: ${name}`);
    }
  }

  if (publish) {
    await client.updateListing(shopId, state.listing_id, { state: "active" });
    state.published = true;
    saveState(l.folder, state);
    log(`✔ published: https://www.etsy.com/listing/${state.listing_id}`);
    return { status: "published", listing_id: state.listing_id };
  }
  log("✔ saved as draft (Shop Manager → Listings → Drafts)");
  return { status: "draft", listing_id: state.listing_id };
}

// Flattens Etsy's category tree into { id, path, leaf } rows.
export function flattenTaxonomy(results) {
  const flat = [];
  const walk = (nodes, trail) => nodes.forEach((n) => {
    const p = [...trail, n.name];
    flat.push({ id: n.id, path: p.join(" › "), leaf: !n.children?.length });
    if (n.children?.length) walk(n.children, p);
  });
  walk(results, []);
  return flat;
}

export function searchTaxonomy(flat, query, limit = 40) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return flat
    .filter((n) => terms.every((t) => n.path.toLowerCase().includes(t)))
    .sort((a, b) => Number(b.leaf) - Number(a.leaf) || a.path.length - b.path.length)
    .slice(0, limit);
}
