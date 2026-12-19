#!/usr/bin/env node
// Etsy listing uploader — command line entry point.
// Usage: node etsy.mjs <login|info|taxonomy|validate|upload> [...]
import fs from "node:fs";
import path from "node:path";
import { ROOT, loadConfig } from "./lib/config.mjs";
import { login } from "./lib/auth.mjs";
import { EtsyClient } from "./lib/etsy.mjs";
import { findListingFolders, loadListing, loadState } from "./lib/listings.mjs";
import { getShopId, uploadOne, flattenTaxonomy, searchTaxonomy } from "./lib/uploader.mjs";

const HELP = `
Etsy listing uploader

  node etsy.mjs login                      Connect to your Etsy shop (opens browser, once)
  node etsy.mjs info                       Show your shop, shipping profiles, return policies
  node etsy.mjs taxonomy <keywords>        Find a category (taxonomy_id), e.g. "wall art"
  node etsy.mjs validate [folder]          Check listings for problems (no upload)
  node etsy.mjs upload [folder] [options]  Upload listings as drafts

Upload options:
  --publish        Make listings active (live) after upload instead of leaving drafts.
                   Each published listing costs Etsy's $0.20 listing fee.
  --dry-run        Validate and show what would be uploaded, without calling Etsy
  --only <name>    Upload only the listing folder with this name

[folder] defaults to ./listings
`;

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--only") args.flags.only = argv[++i];
    else if (a.startsWith("--")) args.flags[a.slice(2)] = true;
    else args._.push(a);
  }
  return args;
}

function logResult(row) {
  const file = path.join(ROOT, "upload-log.csv");
  if (!fs.existsSync(file)) fs.writeFileSync(file, "time,folder,listing_id,status,detail\n");
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  fs.appendFileSync(file, [new Date().toISOString(), row.folder, row.listing_id, row.status, row.detail].map(esc).join(",") + "\n");
}

function printIssues(l) {
  for (const e of l.errors) console.log(`   ✖ ${e}`);
  for (const w of l.warnings) console.log(`   ⚠ ${w}`);
}

async function cmdInfo(cfg) {
  const client = new EtsyClient(cfg);
  const shopId = await getShopId(client, cfg);
  const shop = await client.shop(shopId);
  console.log(`Shop: ${shop.shop_name}  (shop_id ${shopId})  ${shop.url ?? ""}\n`);

  const show = async (label, fn, idKey, nameFn) => {
    try {
      const r = await fn();
      console.log(`${label}:`);
      for (const x of r.results ?? []) console.log(`   ${x[idKey]}   ${nameFn(x)}`);
      if (!r.results?.length) console.log("   (none)");
    } catch (e) { console.log(`${label}: could not load (${e.message})`); }
    console.log();
  };
  await show("Shipping profiles (shipping_profile_id)", () => client.shippingProfiles(shopId), "shipping_profile_id", (x) => x.title);
  await show("Return policies (return_policy_id)", () => client.returnPolicies(shopId), "return_policy_id",
    (x) => x.accepts_returns ? `returns within ${x.return_deadline} days` : "no returns");
  await show("Processing profiles (readiness_state_id)", () => client.readinessStates(shopId), "readiness_state_id",
    (x) => `${x.readiness_state ?? ""} ${x.min_processing_time ?? ""}-${x.max_processing_time ?? ""} ${x.processing_time_unit ?? ""}`.trim());
  console.log("Put the IDs you use most in config.json → \"defaults\" so every listing gets them.");
}

async function cmdTaxonomy(cfg, words) {
  if (!words.length) throw new Error('Give keywords, e.g.:  node etsy.mjs taxonomy "wall art"');
  const client = new EtsyClient(cfg);
  const { results } = await client.taxonomy();
  const flat = flattenTaxonomy(results);
  const hits = searchTaxonomy(flat, words.join(" "), 1e9);
  for (const h of hits.slice(0, 40)) console.log(`   ${String(h.id).padEnd(7)} ${h.path}`);
  if (hits.length > 40) console.log(`   …and ${hits.length - 40} more. Add words to narrow it down.`);
  console.log("\nUse the most specific match as \"taxonomy_id\" in listing.json.");
}

function loadAll(cfg, folder, only) {
  let folders = findListingFolders(folder);
  if (only) folders = folders.filter((f) => path.basename(f) === only);
  if (!folders.length) throw new Error(`No listing folders (with listing.json) found in ${folder}`);
  return folders.map((f) => loadListing(f, cfg.defaults));
}

function cmdValidate(cfg, folder, only) {
  const listings = loadAll(cfg, folder, only);
  let bad = 0;
  for (const l of listings) {
    console.log(`${l.errors.length ? "✖" : "✔"} ${l.name}  (${l.images?.length ?? 0} images, ${l.files?.length ?? 0} files)`);
    printIssues(l);
    if (l.errors.length) bad++;
  }
  console.log(`\n${listings.length - bad} ready, ${bad} with problems.`);
  return bad;
}

async function cmdUpload(cfg, folder, flags) {
  const listings = loadAll(cfg, folder, flags.only);
  const ready = listings.filter((l) => !l.errors.length);
  const broken = listings.filter((l) => l.errors.length);

  for (const l of broken) { console.log(`✖ ${l.name} — skipped, fix these first:`); printIssues(l); }
  if (!ready.length) { console.log("\nNothing to upload."); return 1; }

  console.log(`\n${ready.length} listing(s) to upload as ${flags.publish ? "LIVE (published)" : "drafts"}.\n`);
  if (flags["dry-run"]) {
    for (const l of ready) {
      console.log(`• ${l.name}: "${l.data.title}"  $${l.data.price}  ${l.images.length} images, ${l.files.length} files`);
      for (const w of l.warnings) console.log(`   ⚠ ${w}`);
    }
    console.log("\nDry run — nothing was sent to Etsy.");
    return 0;
  }

  const client = new EtsyClient(cfg);
  const shopId = await getShopId(client, cfg);
  const tally = { draft: 0, published: 0, skipped: 0, failed: 0 };

  for (const l of ready) {
    console.log(`→ ${l.name}: "${l.data.title}"`);
    for (const w of l.warnings) console.log(`   ⚠ ${w}`);
    try {
      const r = await uploadOne(client, shopId, l, flags.publish, (m) => console.log(`   ${m}`));
      tally[r.status]++;
      logResult({ folder: l.name, ...r, detail: l.data.title });
    } catch (e) {
      tally.failed++;
      const st = loadState(l.folder);
      console.log(`   ✖ failed: ${e.message}`);
      if (st.listing_id) console.log(`     (draft ${st.listing_id} exists — re-run upload to resume)`);
      logResult({ folder: l.name, listing_id: st.listing_id, status: "failed", detail: e.message });
    }
  }
  console.log(`\nDone: ${tally.draft} drafts, ${tally.published} published, ${tally.skipped} skipped, ${tally.failed} failed, ${broken.length} invalid.`);
  console.log(`Log: ${path.join(ROOT, "upload-log.csv")}`);
  return tally.failed || broken.length ? 1 : 0;
}

async function main() {
  const { _: [cmd, ...rest], flags } = parseArgs(process.argv.slice(2));
  if (!cmd || cmd === "help" || flags.help) return console.log(HELP);
  const folder = path.resolve(rest[0] ?? path.join(ROOT, "listings"));

  // validate and dry-run work without Etsy keys
  if (cmd === "validate") { process.exitCode = cmdValidate({ defaults: tryDefaults() }, folder, flags.only) ? 1 : 0; return; }
  if (cmd === "upload" && flags["dry-run"]) { process.exitCode = await cmdUpload({ defaults: tryDefaults() }, folder, flags); return; }

  const cfg = loadConfig();
  if (cmd === "login") {
    const t = await login(cfg);
    console.log(`Logged in (Etsy user ${t.user_id}). Token saved to tokens.json — keep that file private.`);
  } else if (cmd === "info") await cmdInfo(cfg);
  else if (cmd === "taxonomy") await cmdTaxonomy(cfg, rest);
  else if (cmd === "upload") process.exitCode = await cmdUpload(cfg, folder, flags);
  else console.log(`Unknown command "${cmd}".\n${HELP}`);
}

function tryDefaults() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8")).defaults ?? {}; } catch { return {}; }
}

main().catch((e) => { console.error(`\nError: ${e.message}`); process.exitCode = 1; });
