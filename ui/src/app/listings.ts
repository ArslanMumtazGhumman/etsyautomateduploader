import { Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, AssetKind, CategoryProperty, Listing, ListingSummary, TaxNode, listingBadge } from './api.service';

const normKey = (s: string) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Shown first in the "Attributes" list, because shoppers filter on them.
const KEY_PROPS = ['holiday', 'occasion', 'primarycolor', 'secondarycolor'];
import { TagInput } from './tag-input';

const normalize = (l: Listing) => JSON.stringify(l, Object.keys(l).sort());

@Component({
  selector: 'app-listings',
  imports: [FormsModule, TagInput],
  template: `
    <div class="listings-layout">
      <!-- ===== list ===== -->
      <aside class="list-panel">
        <div class="panel-head">
          <h1>Listings</h1>
          <button class="btn primary sm" (click)="openNew()">+ New</button>
        </div>
        <input class="search" type="search" placeholder="Search listings" [(ngModel)]="query" />
        <div class="list-scroll">
          @for (l of filtered(); track l.name) {
            <button class="list-item" [class.active]="l.name === selected()" (click)="select(l.name)">
              @if (l.images.length) {
                <img [src]="api.imageUrl(l.name, l.images[0], l.modified)" alt="" loading="lazy" />
              } @else {
                <div class="thumb-empty">No image</div>
              }
              <div class="li-body">
                <div class="li-title">{{ l.listing.title || 'Untitled listing' }}</div>
                <div class="li-meta">
                  <span class="badge {{ badge(l).cls }}">{{ badge(l).label }}</span>
                  @if (l.listing.price) { <span>{{ l.listing.price }}</span> }
                </div>
              </div>
            </button>
          } @empty {
            <div class="empty-small">
              @if (query) { No listings match "{{ query }}". } @else { No listings yet. Click <b>+ New</b> to add one. }
            </div>
          }
        </div>
      </aside>

      <!-- ===== editor ===== -->
      <section class="editor">
        @if (current(); as cur) {
          <header class="editor-head">
            <div class="row gap">
              <span class="badge {{ badge(cur).cls }}">{{ badge(cur).label }}</span>
              <span class="muted small mono folder-name" title="Folder name">{{ cur.name }}</span>
              <span class="spacer"></span>
              <button class="btn ghost sm" (click)="duplicate()">Duplicate</button>
              <button class="btn ghost sm danger-text" (click)="remove()">Delete</button>
              <button class="btn primary" (click)="save()" [disabled]="!dirty() || busy()">
                {{ dirty() ? 'Save changes' : 'Saved' }}
              </button>
            </div>
            <h2 class="editor-title">{{ draft.title || 'Untitled listing' }}</h2>
          </header>

          @if (cur.upload?.listing_id) {
            <div class="callout" [class.ok]="cur.upload?.published">
              <div>
                @if (cur.upload?.published) {
                  Live on Etsy as listing <b>{{ cur.upload?.listing_id }}</b> ·
                  <a [href]="'https://www.etsy.com/listing/' + cur.upload?.listing_id" target="_blank" rel="noopener">view on Etsy</a>.
                  Changes made here are <b>not</b> sent to Etsy again.
                } @else {
                  Saved on Etsy as draft <b>{{ cur.upload?.listing_id }}</b>
                  ({{ cur.upload?.images_done?.length }}/{{ cur.images.length }} images sent).
                  Uploading again finishes this same draft.
                }
              </div>
              <button class="btn ghost sm" (click)="resetUpload()">Upload as a new listing</button>
            </div>
          }

          @if (cur.errors.length || cur.warnings.length) {
            <div class="issues">
              @for (e of cur.errors; track e) { <div class="issue bad">✖ {{ e }}</div> }
              @for (w of cur.warnings; track w) { <div class="issue warn">⚠ {{ w }}</div> }
              @if (dirty()) { <div class="muted small">Save to re-check.</div> }
            </div>
          } @else if (!dirty()) {
            <div class="issues"><div class="issue good">✔ Ready to upload</div></div>
          }

          <!-- Details -->
          <section class="card">
            <h3>Details</h3>
            <label class="field">
              <span>Title <em class="count" [class.over]="(draft.title?.length ?? 0) > 140">{{ draft.title?.length ?? 0 }}/140</em></span>
              <input [(ngModel)]="draft.title" placeholder="What is it? Lead with the words buyers search for" />
            </label>
            <label class="field">
              <span>Description</span>
              <textarea rows="10" [(ngModel)]="draft.description" placeholder="Describe the item, what's included, sizes, how to use it…"></textarea>
            </label>
            <div class="grid4">
              <label class="field">
                <span>Price</span>
                <input type="number" min="0.2" step="0.01" [(ngModel)]="draft.price" placeholder="4.99" />
              </label>
              <label class="field">
                <span>Quantity</span>
                <input type="number" min="1" max="999" [(ngModel)]="draft.quantity" [placeholder]="'' + (cur.effective.quantity ?? 999)" />
              </label>
              <label class="field">
                <span>Type</span>
                <select [(ngModel)]="draft.type">
                  <option [ngValue]="undefined">Default ({{ typeLabel(defaultOf('type') ?? 'download') }})</option>
                  <option value="download">Digital download</option>
                  <option value="physical">Physical item</option>
                  <option value="both">Both</option>
                </select>
              </label>
              <label class="field">
                <span>Who made it</span>
                <select [(ngModel)]="draft.who_made">
                  <option [ngValue]="undefined">Default</option>
                  <option value="i_did">I did</option>
                  <option value="collective">A member of my shop</option>
                  <option value="someone_else">Another company or person</option>
                </select>
              </label>
            </div>
            <label class="field">
              <span>Shop section <em class="count">optional · a new name is created in your shop on upload</em></span>
              <input [(ngModel)]="draft.section" list="shop-sections" placeholder="e.g. Ramadan & Eid" />
              <datalist id="shop-sections">
                @for (s of sectionNames(); track s) { <option [value]="s"></option> }
              </datalist>
            </label>
          </section>

          <!-- Category -->
          <section class="card">
            <h3>Category</h3>
            @if (draft.taxonomy_id) {
              <div class="row gap category-current">
                <span class="cat-path">{{ taxPath() ?? 'Category ' + draft.taxonomy_id }}</span>
                <span class="muted small mono">#{{ draft.taxonomy_id }}</span>
                <button class="btn ghost sm" (click)="draft.taxonomy_id = null; taxPath.set(null); props.set([])">Change</button>
              </div>
              @if (propsLoading()) {
                <p class="muted small mt"><span class="spinner xs"></span> Loading attributes…</p>
              } @else if (props().length) {
                <h3 class="mt">Attributes <span class="muted small">· holiday, occasion, colors… set on Etsy automatically on upload</span></h3>
                <div class="grid3">
                  @for (p of visibleProps(); track p.property_id) {
                    <label class="field">
                      <span>{{ p.display_name }}</span>
                      <select [ngModel]="propValue(p)" (ngModelChange)="setProp(p, $event)">
                        <option value="">—</option>
                        @for (v of p.values; track v) { <option [value]="v">{{ v }}</option> }
                        @if (propValue(p) && !p.values.includes(propValue(p))) {
                          <option [value]="propValue(p)">{{ propValue(p) }} (not an Etsy choice)</option>
                        }
                      </select>
                    </label>
                  }
                </div>
                @if (props().length > visibleProps().length || showAllProps()) {
                  <button class="btn ghost sm" (click)="showAllProps.set(!showAllProps())">
                    {{ showAllProps() ? 'Show fewer' : 'Show all ' + props().length + ' attributes' }}
                  </button>
                }
              } @else if (propsError()) {
                <p class="muted small mt">{{ propsError() }}</p>
              }
              @for (k of unknownPropKeys(); track k) {
                <p class="issue warn small">⚠ "{{ k }}: {{ draft.properties?.[k] }}" isn't an attribute of this category, so it will be skipped.</p>
              }
            } @else {
              <div class="tax-search">
                <input type="search" placeholder="Search categories, e.g. “digital prints” or “mug”" [(ngModel)]="taxQuery" (input)="searchTax()" />
                @if (taxLoading()) { <span class="spinner sm"></span> }
                @if (taxResults().length) {
                  <ul class="tax-results">
                    @for (t of taxResults(); track t.id) {
                      <li><button (click)="pickTax(t)"><span>{{ t.path }}</span><span class="muted mono small">#{{ t.id }}</span></button></li>
                    }
                  </ul>
                }
                @if (taxError()) { <p class="error-text small">{{ taxError() }}</p> }
              </div>
            }
          </section>

          <!-- Tags -->
          <section class="card">
            <h3>Tags <span class="muted small">· use all 13 for search</span></h3>
            <app-tag-input [values]="draft.tags ?? []" (valuesChange)="draft.tags = $event" placeholder="Add a tag" />
            <h3 class="mt">Materials <span class="muted small">· optional</span></h3>
            <app-tag-input [values]="draft.materials ?? []" (valuesChange)="draft.materials = $event" [maxLen]="45" placeholder="e.g. digital download" />
          </section>

          <!-- Images -->
          <section class="card">
            <div class="row">
              <h3>Photos <span class="muted small">· {{ cur.images.length }}/10 · drag to reorder, the first is the main photo</span></h3>
            </div>
            <div class="image-grid">
              @for (img of cur.images; track img; let i = $index) {
                <figure class="img-tile" draggable="true"
                        [class.dragging]="dragIndex() === i" [class.over]="overIndex() === i"
                        (dragstart)="dragIndex.set(i)" (dragend)="dragIndex.set(null); overIndex.set(null)"
                        (dragover)="$event.preventDefault(); overIndex.set(i)" (drop)="dropOn(i, $event)">
                  <img [src]="api.imageUrl(cur.name, img, cur.modified)" [alt]="altAt(i) || img" />
                  @if (i === 0) { <span class="main-tag">Main</span> }
                  @if (cur.upload?.images_done?.includes(img)) { <span class="sent-tag" title="Already sent to Etsy">✓</span> }
                  <button class="img-del" (click)="deleteAsset('images', img)" title="Remove photo">×</button>
                  <input class="alt" [ngModel]="altAt(i)" (ngModelChange)="setAlt(i, $event)" placeholder="Alt text (describe the photo)" />
                </figure>
              }
              @if (cur.images.length < 10) {
                <label class="drop-tile" [class.hot]="dropHot() === 'images'"
                       (dragover)="fileDragOver($event, 'images')" (dragleave)="dropHot.set(null)" (drop)="dropFiles($event, 'images')">
                  <input type="file" accept=".jpg,.jpeg,.png,.gif" multiple hidden (change)="pickFiles($event, 'images')" />
                  <span class="plus">+</span>
                  <span>Add photos</span>
                  <span class="muted small">or drop them here</span>
                </label>
              }
            </div>
          </section>

          <!-- Video -->
          <section class="card">
            <h3>Video <span class="muted small">· optional · 1 per listing, 5–15 seconds, .mp4 or .mov, up to 100 MB</span></h3>
            @for (v of cur.videos; track v.name) {
              <div class="video-row">
                <video [src]="api.assetUrl(cur.name, 'video', v.name, cur.modified)" controls muted preload="metadata"></video>
                <div class="grow">
                  <div>{{ v.name }}</div>
                  <div class="muted small">{{ size(v.size) }}</div>
                  @if (cur.upload?.video_done === v.name) { <span class="badge live">sent to Etsy</span> }
                </div>
                <button class="btn ghost sm danger-text" (click)="deleteAsset('video', v.name)">Remove</button>
              </div>
            }
            @if (!cur.videos.length) {
              <label class="drop-row" [class.hot]="dropHot() === 'video'"
                     (dragover)="fileDragOver($event, 'video')" (dragleave)="dropHot.set(null)" (drop)="dropFiles($event, 'video')">
                <input type="file" accept=".mp4,.mov,video/mp4,video/quicktime" hidden (change)="pickFiles($event, 'video')" />
                + Add video <span class="muted small">or drop it here</span>
              </label>
            }
          </section>

          <!-- Digital files -->
          @if ((draft.type ?? cur.effective.type) !== 'physical') {
            <section class="card">
              <h3>Digital files <span class="muted small">· what buyers download · max 5, 20 MB each</span></h3>
              @for (f of cur.files; track f.name) {
                <div class="file-row">
                  <span class="file-icon">{{ ext(f.name) }}</span>
                  <span class="grow">{{ f.name }}</span>
                  <span class="muted small">{{ size(f.size) }}</span>
                  @if (cur.upload?.files_done?.includes(f.name)) { <span class="badge live">sent</span> }
                  <button class="btn ghost sm danger-text" (click)="deleteAsset('files', f.name)">Remove</button>
                </div>
              }
              @if (cur.files.length < 5) {
                <label class="drop-row" [class.hot]="dropHot() === 'files'"
                       (dragover)="fileDragOver($event, 'files')" (dragleave)="dropHot.set(null)" (drop)="dropFiles($event, 'files')">
                  <input type="file" multiple hidden (change)="pickFiles($event, 'files')" />
                  + Add files (PDF, ZIP, PNG…) <span class="muted small">or drop them here</span>
                </label>
              }
            </section>
          }

          <!-- Physical -->
          @if ((draft.type ?? cur.effective.type) !== 'download') {
            <section class="card">
              <h3>Shipping <span class="muted small">· leave blank to use your defaults from Settings</span></h3>
              <div class="grid3">
                <label class="field"><span>Shipping profile ID</span>
                  <input type="number" [(ngModel)]="draft.shipping_profile_id" [placeholder]="placeholderOf('shipping_profile_id')" /></label>
                <label class="field"><span>Return policy ID</span>
                  <input type="number" [(ngModel)]="draft.return_policy_id" [placeholder]="placeholderOf('return_policy_id')" /></label>
                <label class="field"><span>Processing profile ID</span>
                  <input type="number" [(ngModel)]="draft.readiness_state_id" [placeholder]="placeholderOf('readiness_state_id')" /></label>
              </div>
            </section>
          }

          @if (uploadingCount() > 0) {
            <div class="uploading-bar"><span class="spinner sm"></span> Adding {{ uploadingCount() }} file(s)…</div>
          }
        } @else {
          <div class="empty">
            <div class="empty-art">🗂️</div>
            <h2>Pick a listing or create one</h2>
            <p class="muted">Write listings with Claude, paste them in with <b>+ New → Paste from Claude</b>, then add your Canva mockups.</p>
            <button class="btn primary" (click)="openNew()">+ New listing</button>
          </div>
        }
      </section>
    </div>

    <!-- ===== new listing dialog ===== -->
    @if (newOpen()) {
      <div class="modal-backdrop" (click)="newOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()" role="dialog" aria-modal="true">
          <h2>New listing</h2>
          <div class="seg">
            <button [class.on]="newMode() === 'blank'" (click)="newMode.set('blank')">Start blank</button>
            <button [class.on]="newMode() === 'paste'" (click)="newMode.set('paste')">Paste from Claude</button>
          </div>
          @if (newMode() === 'blank') {
            <label class="field">
              <span>Title</span>
              <input [(ngModel)]="newTitle" (keydown.enter)="createNew()" placeholder="e.g. Boho Sun Printable Wall Art" autofocus />
            </label>
          } @else {
            <p class="muted small">
              Ask Claude for <b>listing.json</b> content. Paste one listing, or a list of them <code>[{{ '{' }}…{{ '}' }}, {{ '{' }}…{{ '}' }}]</code> to add several at once.
            </p>
            <textarea rows="12" class="mono" [(ngModel)]="pasteText" placeholder='{ "title": "…", "description": "…", "price": 4.99, "tags": [ … ] }'></textarea>
            @if (pasteError()) { <p class="error-text small">{{ pasteError() }}</p> }
          }
          <div class="actions">
            <button class="btn ghost" (click)="newOpen.set(false)">Cancel</button>
            <button class="btn primary" (click)="createNew()" [disabled]="busy()">Create</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class Listings {
  readonly api = inject(Api);
  readonly goUpload = output<void>();

  query = '';
  readonly selected = signal<string | null>(null);
  readonly current = computed(() => this.api.listings().find((l) => l.name === this.selected()) ?? null);
  draft: Listing = {};
  private savedJson = '';
  readonly busy = signal(false);

  // category search
  taxQuery = '';
  readonly taxResults = signal<TaxNode[]>([]);
  readonly taxLoading = signal(false);
  readonly taxError = signal<string | null>(null);
  readonly taxPath = signal<string | null>(null);
  private taxTimer: any;

  // category attributes (holiday, occasion, colors…)
  readonly props = signal<CategoryProperty[]>([]);
  readonly propsLoading = signal(false);
  readonly propsError = signal<string | null>(null);
  readonly showAllProps = signal(false);
  private propsFor: number | null = null;

  // images
  readonly dragIndex = signal<number | null>(null);
  readonly overIndex = signal<number | null>(null);
  readonly dropHot = signal<AssetKind | null>(null);
  readonly uploadingCount = signal(0);

  // new dialog
  readonly newOpen = signal(false);
  readonly newMode = signal<'blank' | 'paste'>('blank');
  readonly pasteError = signal<string | null>(null);
  newTitle = '';
  pasteText = '';

  readonly badge = listingBadge;

  filtered() {
    const q = this.query.trim().toLowerCase();
    const all = this.api.listings();
    if (!q) return all;
    return all.filter((l) =>
      [l.name, l.listing.title, ...(l.listing.tags ?? [])].some((s) => String(s ?? '').toLowerCase().includes(q)));
  }

  dirty() { return !!this.current() && normalize(this.clean(this.draft)) !== this.savedJson; }

  /** Drop empty optional values so "blank" means "use default". */
  private clean(l: Listing): Listing {
    const out: Listing = {};
    for (const [k, v] of Object.entries(l)) {
      if (v === undefined || v === null || v === '') {
        if (k === 'taxonomy_id' || k === 'price') out[k] = null; // keep these visible in the file
        continue;
      }
      out[k] = v;
    }
    return out;
  }

  private load(s: ListingSummary) {
    this.draft = structuredClone(s.listing);
    this.savedJson = normalize(this.clean(s.listing));
    this.taxPath.set(null);
    this.taxResults.set([]);
    this.taxQuery = '';
    this.props.set([]);
    this.propsFor = null;
    this.showAllProps.set(false);
    if (s.listing.taxonomy_id) {
      const id = s.listing.taxonomy_id;
      this.api.taxonomyById(id).then((t) => { if (this.draft.taxonomy_id === id) this.taxPath.set(t?.path ?? null); }).catch(() => {});
      this.loadProps(id);
    }
    if (!this.api.shop() && this.api.status()?.loggedIn) this.api.loadShop().catch(() => {});
  }

  // ---- shop sections & attributes ----
  sectionNames() {
    const secs = this.api.shop()?.sections;
    const names = Array.isArray(secs) ? secs.map((s) => s.title) : [];
    for (const l of this.api.listings()) if (l.listing.section && !names.includes(l.listing.section)) names.push(l.listing.section);
    return names.sort();
  }

  private async loadProps(id: number) {
    if (this.propsFor === id) return;
    this.propsFor = id;
    this.propsLoading.set(true);
    this.propsError.set(null);
    try {
      const list = await this.api.categoryProperties(id);
      if (this.draft.taxonomy_id !== id) return;
      const rank = (p: CategoryProperty) => {
        const i = KEY_PROPS.indexOf(normKey(p.name));
        return i < 0 ? KEY_PROPS.length : i;
      };
      this.props.set([...list].sort((a, b) => rank(a) - rank(b)));
    } catch (e: any) {
      this.props.set([]);
      this.propsError.set(e.message.includes('config.json') ? 'Add your Etsy keys in Settings to see attributes for this category.' : "Couldn't load attributes: " + e.message);
    } finally { this.propsLoading.set(false); }
  }

  visibleProps() {
    const all = this.props();
    if (this.showAllProps()) return all;
    const key = all.filter((p) => KEY_PROPS.includes(normKey(p.name)) || this.propValue(p));
    return key.length ? key : all.slice(0, 6);
  }

  private propKey(p: CategoryProperty) {
    return Object.keys(this.draft.properties ?? {}).find((k) => normKey(k) === normKey(p.name) || normKey(k) === normKey(p.display_name));
  }
  propValue(p: CategoryProperty): string {
    const k = this.propKey(p);
    const raw = k ? this.draft.properties![k] : '';
    const v = String((Array.isArray(raw) ? raw[0] : raw) ?? '');
    // show "red" as Etsy's "Red": upload matches choices the same way
    return p.values.find((o) => normKey(o) === normKey(v)) ?? v;
  }
  setProp(p: CategoryProperty, value: string) {
    const props = { ...(this.draft.properties ?? {}) };
    const k = this.propKey(p);
    if (k) delete props[k];
    if (value) props[p.display_name] = value;
    this.draft.properties = Object.keys(props).length ? props : undefined;
  }
  unknownPropKeys() {
    if (!this.props().length) return [];
    return Object.keys(this.draft.properties ?? {}).filter(
      (k) => !this.props().some((p) => normKey(k) === normKey(p.name) || normKey(k) === normKey(p.display_name)));
  }

  confirmLeave() {
    return !this.dirty() || confirm('You have unsaved changes on this listing. Discard them?');
  }

  select(name: string) {
    if (name === this.selected() || !this.confirmLeave()) return;
    const s = this.api.listings().find((l) => l.name === name);
    if (!s) return;
    this.load(s);
    this.selected.set(name);
  }

  async save(quiet = false) {
    const cur = this.current();
    if (!cur) return;
    this.busy.set(true);
    try {
      const s = await this.api.saveListing(cur.name, this.clean(this.draft));
      this.savedJson = normalize(this.clean(s.listing));
      if (!quiet) this.api.toast(s.errors.length ? `Saved, ${s.errors.length} thing(s) still to fix` : 'Saved, ready to upload', s.errors.length ? 'info' : 'ok');
    } catch (e: any) { this.api.toast(e.message, 'error'); }
    finally { this.busy.set(false); }
  }

  async duplicate() {
    const cur = this.current();
    if (!cur || !this.confirmLeave()) return;
    const s = await this.api.duplicate(cur.name);
    this.load(s);
    this.selected.set(s.name);
    this.api.toast('Duplicated. Edit the copy and save');
  }

  async remove() {
    const cur = this.current();
    if (!cur) return;
    const live = cur.upload?.listing_id ? '\n\nThis only removes it here. Anything already on Etsy stays on Etsy.' : '';
    if (!confirm(`Delete "${cur.listing.title || cur.name}" from this computer?${live}\n\nIt's moved to listings/.deleted, so you can get it back.`)) return;
    await this.api.deleteListing(cur.name);
    this.selected.set(null);
    this.api.toast('Listing deleted');
  }

  async resetUpload() {
    const cur = this.current();
    if (!cur) return;
    if (!confirm('Forget the Etsy upload for this listing? The next upload creates a brand-new Etsy listing. The existing one on Etsy is not changed or removed.')) return;
    await this.api.resetUpload(cur.name);
  }

  // ---- category ----
  searchTax() {
    clearTimeout(this.taxTimer);
    const q = this.taxQuery.trim();
    if (q.length < 2) { this.taxResults.set([]); return; }
    this.taxTimer = setTimeout(async () => {
      this.taxLoading.set(true);
      this.taxError.set(null);
      try { this.taxResults.set(await this.api.taxonomy(q)); if (!this.taxResults().length) this.taxError.set('No matches. Try a broader word.'); }
      catch (e: any) { this.taxError.set(e.message.includes('config.json') ? 'Add your Etsy keys in Settings to search categories.' : e.message); }
      finally { this.taxLoading.set(false); }
    }, 300);
  }
  pickTax(t: TaxNode) {
    this.draft.taxonomy_id = t.id;
    this.taxPath.set(t.path);
    this.taxResults.set([]);
    this.taxQuery = '';
    this.loadProps(t.id);
  }

  // ---- images & files ----
  altAt(i: number) { return this.draft.image_alt_texts?.[i] ?? ''; }
  setAlt(i: number, v: string) {
    const alts = [...(this.draft.image_alt_texts ?? [])];
    while (alts.length < i) alts.push('');
    alts[i] = v;
    while (alts.length && !alts[alts.length - 1]) alts.pop();
    this.draft.image_alt_texts = alts.length ? alts : undefined;
  }

  async dropOn(target: number, e: DragEvent) {
    e.preventDefault();
    const from = this.dragIndex();
    this.dragIndex.set(null);
    this.overIndex.set(null);
    const cur = this.current();
    if (from === null) { if (e.dataTransfer?.files.length) this.addFiles([...e.dataTransfer.files], 'images'); return; }
    if (!cur || from === target) return;
    const order = [...cur.images];
    const [moved] = order.splice(from, 1);
    order.splice(target, 0, moved);
    const alts = cur.images.map((_, i) => this.altAt(i));
    const [mAlt] = alts.splice(from, 1);
    alts.splice(target, 0, mAlt);
    try {
      await this.api.reorderImages(cur.name, order);
      if (alts.some(Boolean)) { this.draft.image_alt_texts = alts; await this.save(true); }
    } catch (err: any) { this.api.toast(err.message, 'error'); }
  }

  fileDragOver(e: DragEvent, kind: AssetKind) {
    if (this.dragIndex() !== null) return;
    e.preventDefault();
    this.dropHot.set(kind);
  }
  dropFiles(e: DragEvent, kind: AssetKind) {
    e.preventDefault();
    this.dropHot.set(null);
    if (this.dragIndex() !== null) return;
    this.addFiles([...(e.dataTransfer?.files ?? [])], kind);
  }
  pickFiles(e: Event, kind: AssetKind) {
    const input = e.target as HTMLInputElement;
    this.addFiles([...(input.files ?? [])], kind);
    input.value = '';
  }
  private async addFiles(files: File[], kind: AssetKind) {
    const cur = this.current();
    if (!cur || !files.length) return;
    const room = kind === 'images' ? 10 - cur.images.length : kind === 'video' ? 1 - cur.videos.length : 5 - cur.files.length;
    const what = kind === 'images' ? 'photo(s)' : kind === 'video' ? 'video' : 'file(s)';
    if (files.length > room) { this.api.toast(`Only ${room} more ${what} allowed; extra ones skipped`, 'info'); files = files.slice(0, room); }
    const limitMb = kind === 'video' ? 100 : 20;
    const big = files.filter((f) => f.size > limitMb * 1024 * 1024);
    if (big.length) { this.api.toast(`${big.map((f) => f.name).join(', ')} is over ${limitMb} MB`, 'error'); files = files.filter((f) => !big.includes(f)); }
    this.uploadingCount.set(files.length);
    for (const f of files) {
      try { await this.api.uploadAsset(cur.name, kind, f); }
      catch (err: any) { this.api.toast(`${f.name}: ${err.message}`, 'error'); }
      this.uploadingCount.update((n) => n - 1);
    }
  }
  async deleteAsset(kind: AssetKind, file: string) {
    const cur = this.current();
    if (!cur) return;
    const idx = cur.images.indexOf(file);
    try {
      await this.api.deleteAsset(cur.name, kind, file);
      if (kind === 'images' && this.draft.image_alt_texts?.[idx] !== undefined) {
        const alts = [...this.draft.image_alt_texts];
        alts.splice(idx, 1);
        this.draft.image_alt_texts = alts.some(Boolean) ? alts : undefined;
        await this.save(true);
      }
    } catch (err: any) { this.api.toast(err.message, 'error'); }
  }

  // ---- new listing ----
  openNew() {
    if (!this.confirmLeave()) return;
    this.newTitle = '';
    this.pasteText = '';
    this.pasteError.set(null);
    this.newOpen.set(true);
  }

  async createNew() {
    this.busy.set(true);
    this.pasteError.set(null);
    try {
      let created: ListingSummary[] = [];
      if (this.newMode() === 'blank') {
        created = [await this.api.createListing({ title: this.newTitle.trim() })];
      } else {
        let parsed: any;
        const text = this.pasteText.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
        try { parsed = JSON.parse(text); } catch (e: any) { throw new Error('That isn’t valid JSON: ' + e.message); }
        const items: Listing[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.listings) ? parsed.listings : [parsed];
        if (!items.length || items.some((x) => typeof x !== 'object' || !x)) throw new Error('Expected a listing object or a list of them.');
        for (const item of items) created.push(await this.api.createListing({ title: item.title, listing: item }));
      }
      this.newOpen.set(false);
      const first = created[0];
      this.load(first);
      this.selected.set(first.name);
      this.api.toast(created.length > 1 ? `${created.length} listings added. Now add photos to each` : 'Listing created');
    } catch (e: any) {
      this.newMode() === 'paste' ? this.pasteError.set(e.message) : this.api.toast(e.message, 'error');
    } finally { this.busy.set(false); }
  }

  // ---- display helpers ----
  defaultOf(k: string) { return this.api.status()?.defaults?.[k] as any; }
  placeholderOf(k: string) { const v = this.defaultOf(k); return v ? `Default: ${v}` : 'Not set'; }
  typeLabel(t: string) { return t === 'physical' ? 'physical' : t === 'both' ? 'both' : 'digital'; }
  ext(n: string) { return (n.split('.').pop() ?? '').toUpperCase().slice(0, 4); }
  size(b: number) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
}
