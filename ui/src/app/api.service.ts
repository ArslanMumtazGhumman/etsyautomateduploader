import { Injectable, signal } from '@angular/core';

export type ListingType = 'download' | 'physical' | 'both';

export interface Listing {
  title?: string;
  description?: string;
  price?: number | null;
  quantity?: number | null;
  type?: ListingType;
  taxonomy_id?: number | null;
  tags?: string[];
  materials?: string[];
  who_made?: string;
  when_made?: string;
  image_alt_texts?: string[];
  section?: string;
  properties?: Record<string, string | string[]>;
  shipping_profile_id?: number | null;
  return_policy_id?: number | null;
  readiness_state_id?: number | null;
  [key: string]: unknown;
}

export interface UploadState {
  listing_id: number | null;
  published: boolean;
  images_done: string[];
  files_done: string[];
  video_done: string | null;
  properties_done: boolean;
}

export interface ListingSummary {
  name: string;
  listing: Listing;
  effective: Listing;
  images: string[];
  files: { name: string; size: number }[];
  videos: { name: string; size: number }[];
  errors: string[];
  warnings: string[];
  upload: UploadState | null;
  modified: number;
}

export interface Status {
  configured: boolean;
  keystring: string;
  hasSecret: boolean;
  redirect_port: number;
  shop_id: number | null;
  defaults: Record<string, unknown>;
  loggedIn: boolean;
  userId: string | null;
  login: { pending: boolean; error: string | null; url: string | null };
  uploading: boolean;
}

type Maybe<T> = T[] | { error: string };
export interface ShopInfo {
  shop_id: number;
  shop_name: string;
  url: string;
  currency: string;
  shipping: Maybe<{ shipping_profile_id: number; title: string }>;
  returns: Maybe<{ return_policy_id: number; accepts_returns: boolean; return_deadline: number }>;
  readiness: Maybe<{
    readiness_state_id: number;
    readiness_state: string;
    min_processing_time: number;
    max_processing_time: number;
    processing_time_unit: string;
  }>;
  sections: Maybe<{ shop_section_id: number; title: string }>;
}

export interface CategoryProperty { property_id: number; name: string; display_name: string; values: string[]; multi: boolean; }
export type AssetKind = 'images' | 'files' | 'video';

export interface TaxNode { id: number; path: string; leaf: boolean; }

export type UploadEvent =
  | { type: 'start'; listing: string; title?: string }
  | { type: 'log'; listing: string; msg: string }
  | { type: 'result'; listing: string; status: string; listing_id?: number | null; error?: string }
  | { type: 'done'; tally: Record<string, number> }
  | { type: 'fatal'; error: string };

export interface Toast { id: number; kind: 'ok' | 'error' | 'info'; text: string; }

export const SERVER_DOWN =
  'Can’t reach the uploader. Is the “Start Uploader” window still open? Start it again, then refresh this page.';

/** fetch() that turns "Failed to fetch" (server not running) into a clear message. */
async function serverFetch(url: string, init?: RequestInit): Promise<Response> {
  if (location.protocol === 'file:') throw new Error('Open the app at http://localhost:4310 (double-click Start Uploader.bat), not the HTML file directly.');
  try { return await fetch(url, init); }
  catch { throw new Error(SERVER_DOWN); }
}

@Injectable({ providedIn: 'root' })
export class Api {
  readonly status = signal<Status | null>(null);
  readonly listings = signal<ListingSummary[]>([]);
  readonly shop = signal<ShopInfo | null>(null);
  readonly toasts = signal<Toast[]>([]);
  private toastId = 0;

  toast(text: string, kind: Toast['kind'] = 'ok') {
    const id = ++this.toastId;
    this.toasts.update((t) => [...t, { id, kind, text }]);
    setTimeout(() => this.toasts.update((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 3500);
  }

  async req<T>(method: string, url: string, body?: unknown): Promise<T> {
    const res = await serverFetch('/api/' + url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
    if (!res.ok) throw new Error(data?.error ?? `${res.status} ${res.statusText}`);
    return data as T;
  }

  // ---- status / settings ----
  async refreshStatus() {
    const s = await this.req<Status>('GET', 'status');
    this.status.set(s);
    return s;
  }
  saveConfig(cfg: Partial<{ keystring: string; shared_secret: string; redirect_port: number; shop_id: number | null; defaults: Record<string, unknown> }>) {
    return this.req<{ ok: true }>('PUT', 'config', cfg);
  }
  login() { return this.req<{ url: string }>('POST', 'login'); }
  logout() { return this.req('POST', 'logout'); }
  async loadShop() {
    const s = await this.req<ShopInfo>('GET', 'shop');
    this.shop.set(s);
    return s;
  }
  taxonomy(q: string) { return this.req<TaxNode[]>('GET', 'taxonomy?q=' + encodeURIComponent(q)); }
  taxonomyById(id: number) { return this.req<TaxNode | null>('GET', 'taxonomy?id=' + id); }
  categoryProperties(id: number) { return this.req<CategoryProperty[]>('GET', 'taxonomy?properties=' + id); }

  // ---- listings ----
  async refreshListings() {
    const l = await this.req<ListingSummary[]>('GET', 'listings');
    this.listings.set(l);
    return l;
  }
  private replace(s: ListingSummary) {
    this.listings.update((all) => {
      const i = all.findIndex((x) => x.name === s.name);
      return i < 0 ? [s, ...all] : all.map((x) => (x.name === s.name ? s : x));
    });
    return s;
  }
  private path(name: string) { return 'listings/' + encodeURIComponent(name); }

  async createListing(init: { title?: string; listing?: Listing }) {
    return this.replace(await this.req<ListingSummary>('POST', 'listings', init));
  }
  async saveListing(name: string, listing: Listing) {
    return this.replace(await this.req<ListingSummary>('PUT', this.path(name), listing));
  }
  async deleteListing(name: string) {
    await this.req('DELETE', this.path(name));
    this.listings.update((all) => all.filter((x) => x.name !== name));
  }
  async duplicate(name: string) {
    return this.replace(await this.req<ListingSummary>('POST', this.path(name) + '/duplicate'));
  }
  async resetUpload(name: string) {
    return this.replace(await this.req<ListingSummary>('POST', this.path(name) + '/reset-upload'));
  }
  async uploadAsset(name: string, kind: AssetKind, file: File) {
    const res = await serverFetch(`/api/${this.path(name)}/${kind}?filename=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error ?? res.statusText);
    return this.replace(data as ListingSummary);
  }
  async deleteAsset(name: string, kind: AssetKind, file: string) {
    return this.replace(await this.req<ListingSummary>('DELETE', `${this.path(name)}/${kind}/${encodeURIComponent(file)}`));
  }
  async reorderImages(name: string, order: string[]) {
    return this.replace(await this.req<ListingSummary>('PUT', `${this.path(name)}/images/order`, { order }));
  }
  imageUrl(name: string, file: string, v = 0) { return this.assetUrl(name, 'images', file, v); }
  assetUrl(name: string, kind: AssetKind, file: string, v = 0) {
    return `/api/${this.path(name)}/${kind}/${encodeURIComponent(file)}?v=${v}`;
  }

  // ---- upload (streams progress as NDJSON) ----
  async upload(names: string[], publish: boolean, onEvent: (e: UploadEvent) => void) {
    const res = await serverFetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names, publish }),
    });
    if (!res.ok || !res.body) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error ?? res.statusText);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) onEvent(JSON.parse(line));
      }
    }
  }
}

export function listingBadge(l: ListingSummary): { label: string; cls: string } {
  if (l.upload?.published) return { label: 'Live on Etsy', cls: 'live' };
  if (l.upload?.listing_id) return { label: 'Draft on Etsy', cls: 'draft' };
  if (l.errors.length) return { label: `${l.errors.length} to fix`, cls: 'bad' };
  return { label: 'Ready', cls: 'ready' };
}
