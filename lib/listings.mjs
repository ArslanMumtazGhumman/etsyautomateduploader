// Reads listing folders, validates them against Etsy's rules, builds API payloads,
// and tracks upload progress per folder so a re-run resumes instead of duplicating.
import fs from "node:fs";
import path from "node:path";

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".gif"]);
const STATE_FILE = ".etsy-upload.json";
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const WHO_MADE = new Set(["i_did", "someone_else", "collective"]);
const TYPES = new Set(["physical", "download", "both"]);

// Fields passed straight through to createDraftListing if present.
const PASSTHROUGH = [
  "quantity", "title", "description", "price", "who_made", "when_made", "taxonomy_id",
  "shipping_profile_id", "return_policy_id", "readiness_state_id", "materials", "tags",
  "styles", "shop_section_id", "processing_min", "processing_max", "item_weight",
  "item_length", "item_width", "item_height", "item_weight_unit", "item_dimensions_unit",
  "is_personalizable", "personalization_is_required", "personalization_char_count_max",
  "personalization_instructions", "is_supply", "is_customizable", "should_auto_renew",
  "is_taxable", "type", "production_partner_ids",
];

const sortedFiles = (dir, filter = () => true) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir)
        .filter((f) => !f.startsWith(".") && fs.statSync(path.join(dir, f)).isFile() && filter(f))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .map((f) => path.join(dir, f))
    : [];

export function findListingFolders(root) {
  if (fs.existsSync(path.join(root, "listing.json"))) return [root];
  if (!fs.existsSync(root)) throw new Error(`Folder not found: ${root}`);
  return fs.readdirSync(root)
    .map((f) => path.join(root, f))
    .filter((p) => fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, "listing.json")))
    .sort();
}

export function loadListing(folder, defaults = {}) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(folder, "listing.json"), "utf8"));
  } catch (e) {
    return { folder, name: path.basename(folder), errors: [`listing.json is not valid JSON: ${e.message}`], warnings: [] };
  }
  const data = { type: "download", who_made: "i_did", when_made: "made_to_order", quantity: 999, is_supply: false, ...defaults, ...raw };
  const images = sortedFiles(path.join(folder, "images"), (f) => IMAGE_EXT.has(path.extname(f).toLowerCase()));
  const files = sortedFiles(path.join(folder, "files"));
  const listing = { folder, name: path.basename(folder), data, images, files };
  const { errors, warnings } = validate(listing);
  return { ...listing, errors, warnings };
}

function validate({ data, images, files }) {
  const errors = [], warnings = [];
  const isInt = (v) => Number.isInteger(Number(v)) && v !== null && v !== "";

  if (!data.title?.trim()) errors.push("title is required");
  else if (data.title.length > 140) errors.push(`title is ${data.title.length} chars (max 140)`);
  if (!data.description?.trim()) errors.push("description is required");
  if (!(Number(data.price) > 0)) errors.push("price must be a number above 0");
  if (!isInt(data.quantity) || data.quantity < 1 || data.quantity > 999) errors.push("quantity must be a whole number 1–999");
  if (!isInt(data.taxonomy_id)) errors.push("category is missing (taxonomy_id): pick one under Category, or run  node etsy.mjs taxonomy <keywords>");
  if (!TYPES.has(data.type)) errors.push(`type must be one of: ${[...TYPES].join(", ")}`);
  if (!WHO_MADE.has(data.who_made)) errors.push(`who_made must be one of: ${[...WHO_MADE].join(", ")}`);
  if (!data.when_made) errors.push("when_made is required (e.g. \"made_to_order\")");

  const tags = data.tags ?? [];
  if (!Array.isArray(tags)) errors.push("tags must be a list");
  else {
    if (tags.length > 13) errors.push(`${tags.length} tags (max 13)`);
    if (tags.length < 13) warnings.push(`only ${tags.length}/13 tags used`);
    for (const t of tags) {
      if (String(t).length > 20) errors.push(`tag "${t}" is over 20 chars`);
      if (!/^[\p{L}\p{N}\s\-'™©®]+$/u.test(String(t))) errors.push(`tag "${t}" has characters Etsy doesn't allow`);
    }
  }
  if (data.materials && (!Array.isArray(data.materials) || data.materials.length > 13)) errors.push("materials must be a list of at most 13");

  if (images.length === 0) errors.push("add at least 1 photo (.jpg/.png/.gif, up to 10) to images/");
  if (images.length > 10) errors.push(`${images.length} images (max 10)`);

  if (data.type === "download" || data.type === "both") {
    if (files.length === 0) errors.push("digital listing needs a download file in files/");
    if (files.length > 5) errors.push(`${files.length} digital files (max 5)`);
    for (const f of files) if (fs.statSync(f).size > MAX_FILE_BYTES) errors.push(`${path.basename(f)} is over 20 MB`);
  }
  if (data.type === "physical" || data.type === "both") {
    if (!data.shipping_profile_id) errors.push("physical listing needs shipping_profile_id (see: node etsy.mjs info)");
    if (!data.return_policy_id) errors.push("physical listing needs return_policy_id (see: node etsy.mjs info)");
    if (!data.readiness_state_id) warnings.push("no readiness_state_id (processing profile) — Etsy may require one for physical items");
  }
  return { errors, warnings };
}

export function buildPayload(data) {
  const out = {};
  for (const k of PASSTHROUGH) if (data[k] !== undefined && data[k] !== null) out[k] = data[k];
  out.price = Number(out.price);
  out.quantity = Number(out.quantity);
  out.taxonomy_id = Number(out.taxonomy_id);
  return out;
}

export function loadState(folder) {
  const p = path.join(folder, STATE_FILE);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { images_done: [], files_done: [] };
}

export function saveState(folder, state) {
  fs.writeFileSync(path.join(folder, STATE_FILE), JSON.stringify(state, null, 2));
}
