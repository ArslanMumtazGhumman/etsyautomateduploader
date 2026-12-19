// Minimal Etsy Open API v3 client with retries and automatic token refresh.
import fs from "node:fs";
import path from "node:path";
import { API_BASE, apiKeyHeader } from "./config.mjs";
import { getValidTokens, refresh } from "./auth.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".pdf": "application/pdf", ".zip": "application/zip", ".mp4": "video/mp4", ".mov": "video/quicktime" };

export class EtsyClient {
  constructor(cfg) {
    this.cfg = cfg;
    this.tokens = null;
  }

  async request(method, apiPath, { json, form, auth = true } = {}) {
    if (auth && !this.tokens) this.tokens = await getValidTokens(this.cfg);
    let refreshed = false;

    for (let attempt = 1; ; attempt++) {
      if (auth && Date.now() >= this.tokens.expires_at) this.tokens = await refresh(this.cfg, this.tokens);
      const headers = { "x-api-key": apiKeyHeader(this.cfg) };
      if (auth) headers.Authorization = `Bearer ${this.tokens.access_token}`;
      let body;
      if (json) { headers["Content-Type"] = "application/json"; body = JSON.stringify(json); }
      if (form) body = form; // FormData: fetch sets the multipart boundary

      const res = await fetch(`${API_BASE}${apiPath}`, { method, headers, body });
      const text = await res.text();

      if (res.ok) return text ? JSON.parse(text) : null;

      if (res.status === 401 && auth && !refreshed) {
        this.tokens = await refresh(this.cfg, this.tokens);
        refreshed = true;
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        const wait = Number(res.headers.get("retry-after")) * 1000 || 1000 * 2 ** attempt;
        console.log(`   …Etsy said ${res.status}, retrying in ${Math.round(wait / 1000)}s`);
        await sleep(wait);
        continue;
      }
      let msg = text;
      try { msg = JSON.parse(text).error || text; } catch {}
      const err = new Error(`${method} ${apiPath} → ${res.status}: ${msg}`);
      err.status = res.status;
      throw err;
    }
  }

  async fileForm(field, filePath, extra = {}) {
    const form = new FormData();
    const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    const blob = await fs.openAsBlob(filePath, { type });
    form.append(field, blob, path.basename(filePath));
    for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null) form.append(k, String(v));
    return form;
  }

  // --- endpoints ---
  me() { return this.request("GET", "/v3/application/users/me"); }
  shop(shopId) { return this.request("GET", `/v3/application/shops/${shopId}`); }
  shippingProfiles(shopId) { return this.request("GET", `/v3/application/shops/${shopId}/shipping-profiles`); }
  returnPolicies(shopId) { return this.request("GET", `/v3/application/shops/${shopId}/policies/return`); }
  readinessStates(shopId) { return this.request("GET", `/v3/application/shops/${shopId}/readiness-state-definitions`); }
  taxonomy() { return this.request("GET", "/v3/application/seller-taxonomy/nodes", { auth: false }); }
  taxonomyProperties(taxonomyId) {
    return this.request("GET", `/v3/application/seller-taxonomy/nodes/${taxonomyId}/properties`, { auth: false });
  }
  shopSections(shopId) { return this.request("GET", `/v3/application/shops/${shopId}/sections`); }
  createShopSection(shopId, title) {
    return this.request("POST", `/v3/application/shops/${shopId}/sections`, { json: { title } });
  }

  createDraftListing(shopId, data) {
    return this.request("POST", `/v3/application/shops/${shopId}/listings`, { json: data });
  }
  async uploadImage(shopId, listingId, filePath, rank, altText) {
    const form = await this.fileForm("image", filePath, { rank, alt_text: altText });
    return this.request("POST", `/v3/application/shops/${shopId}/listings/${listingId}/images`, { form });
  }
  async uploadFile(shopId, listingId, filePath, rank) {
    const form = await this.fileForm("file", filePath, { name: path.basename(filePath), rank });
    return this.request("POST", `/v3/application/shops/${shopId}/listings/${listingId}/files`, { form });
  }
  async uploadVideo(shopId, listingId, filePath) {
    const form = await this.fileForm("video", filePath, { name: path.basename(filePath) });
    return this.request("POST", `/v3/application/shops/${shopId}/listings/${listingId}/videos`, { form });
  }
  updateListingProperty(shopId, listingId, propertyId, data) {
    return this.request("PUT", `/v3/application/shops/${shopId}/listings/${listingId}/properties/${propertyId}`, { json: data });
  }
  updateListing(shopId, listingId, data) {
    return this.request("PATCH", `/v3/application/shops/${shopId}/listings/${listingId}`, { json: data });
  }
}
