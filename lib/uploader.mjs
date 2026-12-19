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
    const payload = buildPayload(l.data);
    if (l.data.section && !payload.shop_section_id) {
      const sid = await resolveSection(client, shopId, l.data.section, log);
      if (sid) payload.shop_section_id = sid;
    }
    const created = await client.createDraftListing(shopId, payload);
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

  const video = l.videos?.[0];
  if (video && state.video_done !== path.basename(video)) {
    log(`video: ${path.basename(video)} (uploading…)`);
    await client.uploadVideo(shopId, state.listing_id, video);
    state.video_done = path.basename(video);
    saveState(l.folder, state);
    log("video uploaded");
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

  if (l.data.properties && Object.keys(l.data.properties).length && !state.properties_done) {
    await applyProperties(client, shopId, state.listing_id, l.data.taxonomy_id, l.data.properties, log);
    state.properties_done = true;
    saveState(l.folder, state);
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

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Finds a shop section by name (case-insensitive) or creates it. Returns its shop_section_id.
export async function resolveSection(client, shopId, title, log = () => {}) {
  title = title.trim();
  client._sections ??= (await client.shopSections(shopId)).results ?? [];
  let sec = client._sections.find((x) => norm(x.title) === norm(title));
  if (!sec) {
    try {
      sec = await client.createShopSection(shopId, title);
    } catch (e) {
      log(`⚠ couldn't create shop section "${title}" (${e.message}) — uploading without a section. Reconnect in Settings to allow creating sections.`);
      return undefined;
    }
    client._sections.push(sec);
    log(`created shop section "${title}"`);
  }
  return sec.shop_section_id;
}

// Sets Etsy listing properties (holiday, occasion, colors, …) from { "Holiday": "Christmas", ... }.
// Names and values are matched case-insensitively against what Etsy offers for the category.
// Anything that doesn't match is skipped with a warning instead of failing the upload.
export async function applyProperties(client, shopId, listingId, taxonomyId, props, log = () => {}) {
  const defs = (await client.taxonomyProperties(taxonomyId)).results ?? [];
  for (const [key, raw] of Object.entries(props)) {
    const wanted = (Array.isArray(raw) ? raw : [raw]).filter((v) => v !== null && v !== "");
    if (!wanted.length) continue;
    const def = defs.find((d) => norm(d.name) === norm(key) || norm(d.display_name) === norm(key));
    if (!def) { log(`⚠ "${key}" isn't an option for this category — set it in Shop Manager if needed`); continue; }
    const options = def.possible_values ?? [];
    const matches = wanted.map((v) => options.find((o) => norm(o.name) === norm(v))).filter(Boolean);
    const missed = wanted.filter((v) => !options.some((o) => norm(o.name) === norm(v)));
    if (missed.length) log(`⚠ ${def.display_name ?? def.name}: "${missed.join('", "')}" isn't one of Etsy's choices — skipped`);
    if (!matches.length) continue;
    try {
      await client.updateListingProperty(shopId, listingId, def.property_id, {
        value_ids: matches.map((m) => m.value_id),
        values: matches.map((m) => m.name),
      });
      log(`${def.display_name ?? def.name}: ${matches.map((m) => m.name).join(", ")}`);
    } catch (e) {
      log(`⚠ couldn't set ${def.display_name ?? def.name}: ${e.message}`);
    }
  }
}

// Simplified property list for the app: [{ property_id, name, display_name, values: [names], multi }]
export function simplifyProperties(results = []) {
  return results
    .filter((p) => (p.possible_values ?? []).length)
    .map((p) => ({
      property_id: p.property_id, name: p.name, display_name: p.display_name ?? p.name,
      values: p.possible_values.map((v) => v.name), multi: !!p.is_multivalued,
    }));
}
