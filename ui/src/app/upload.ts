import { Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, ListingSummary, listingBadge } from './api.service';

interface Tally { draft: number; published: number; skipped: number; failed: number; }
interface RowProgress { state: 'queued' | 'running' | 'draft' | 'published' | 'skipped' | 'failed' | 'invalid'; lines: string[]; error?: string; listing_id?: number | null; }

@Component({
  selector: 'app-upload',
  imports: [FormsModule],
  template: `
    <header class="page-head">
      <div>
        <h1>Upload to Etsy</h1>
        <p class="muted">Pick listings and send them to your shop. They arrive as <b>drafts</b> unless you choose to publish.</p>
      </div>
    </header>

    @if (!api.status()?.loggedIn) {
      <div class="callout warn">
        <div>Your shop isn't connected yet.</div>
        <button class="btn primary sm" (click)="goSettings.emit()">Go to Settings</button>
      </div>
    }

    <section class="card">
      <div class="row gap toolbar">
        <label class="check"><input type="checkbox" [checked]="allChecked()" (change)="toggleAll()" [disabled]="running()" /> Select all ready</label>
        <span class="muted small">{{ selectedNames().length }} selected</span>
        <span class="spacer"></span>
        <label class="check publish" [class.on]="publish">
          <input type="checkbox" [(ngModel)]="publish" [disabled]="running()" />
          Publish live right away <span class="muted small">($0.20 Etsy fee each)</span>
        </label>
        <button class="btn primary" (click)="start()" [disabled]="running() || !selectedNames().length || !api.status()?.loggedIn">
          @if (running()) { <span class="spinner sm light"></span> Uploading… } @else { {{ publish ? 'Upload & publish' : 'Upload as drafts' }} ({{ selectedNames().length }}) }
        </button>
      </div>

      <div class="table-wrap"><table class="up-table">
        <thead><tr><th></th><th></th><th>Listing</th><th class="hide-sm">Photos</th><th class="hide-sm">Files</th><th>Status</th></tr></thead>
        <tbody>
          @for (l of api.listings(); track l.name) {
            <tr [class.disabled]="!selectable(l)">
              <td><input type="checkbox" [checked]="picked().has(l.name)" (change)="toggle(l.name)" [disabled]="!selectable(l) || running()" /></td>
              <td class="thumb-cell">
                @if (l.images.length) { <img [src]="api.imageUrl(l.name, l.images[0], l.modified)" alt="" /> }
              </td>
              <td>
                <div class="li-title">{{ l.listing.title || 'Untitled listing' }}</div>
                @if (l.errors.length) { <div class="error-text small">{{ l.errors[0] }}@if (l.errors.length > 1) { (+{{ l.errors.length - 1 }} more) }</div> }
                @if (progress()[l.name]; as p) {
                  @if (p.lines.length) { <div class="muted small mono last-line">{{ p.lines[p.lines.length - 1] }}</div> }
                  @if (p.error) { <div class="error-text small">{{ p.error }}</div> }
                }
              </td>
              <td class="hide-sm">{{ l.images.length }}</td>
              <td class="hide-sm">{{ l.effective.type === 'physical' ? '–' : l.files.length }}</td>
              <td>
                @if (progress()[l.name]; as p) {
                  @switch (p.state) {
                    @case ('queued') { <span class="badge">Waiting</span> }
                    @case ('running') { <span class="badge draft"><span class="spinner xs"></span> Sending</span> }
                    @case ('draft') { <span class="badge draft">Draft on Etsy</span> }
                    @case ('published') {
                      <a class="badge live" [href]="'https://www.etsy.com/listing/' + p.listing_id" target="_blank" rel="noopener">Live ↗</a>
                    }
                    @case ('skipped') { <span class="badge live">Already live</span> }
                    @default { <span class="badge bad">Failed</span> }
                  }
                } @else {
                  <span class="badge {{ badge(l).cls }}">{{ badge(l).label }}</span>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="6" class="empty-small">No listings yet. Create some on the Listings page.</td></tr>
          }
        </tbody>
      </table></div>
    </section>

    @if (summary()) {
      <div class="callout" [class.ok]="!summary()!.failed" [class.warn]="summary()!.failed">
        <div>
          Done: <b>{{ summary()!.draft }}</b> drafts, <b>{{ summary()!.published }}</b> published,
          {{ summary()!.skipped }} skipped, <b>{{ summary()!.failed }}</b> failed.
          @if (summary()!.draft) { Review drafts in <a href="https://www.etsy.com/your/shops/me/tools/listings" target="_blank" rel="noopener">Shop Manager → Listings</a>. }
          @if (summary()!.failed) { Fix the problems and upload again. Partial uploads pick up where they stopped. }
        </div>
      </div>
    }
    @if (fatal()) { <div class="callout warn"><div>Upload stopped: {{ fatal() }}</div></div> }

    @if (log().length) {
      <details class="card log" open>
        <summary>Activity log</summary>
        <pre>{{ log().join('\\n') }}</pre>
      </details>
    }
  `,
})
export class Upload {
  readonly api = inject(Api);
  readonly goSettings = output<void>();
  readonly badge = listingBadge;

  publish = false;
  readonly picked = signal<Set<string>>(new Set());
  readonly running = signal(false);
  readonly progress = signal<Record<string, RowProgress>>({});
  readonly log = signal<string[]>([]);
  readonly summary = signal<Tally | null>(null);
  readonly fatal = signal<string | null>(null);

  readonly selectable = (l: ListingSummary) => !l.errors.length && !l.upload?.published;
  readonly ready = computed(() => this.api.listings().filter(this.selectable));
  readonly selectedNames = computed(() => this.ready().map((l) => l.name).filter((n) => this.picked().has(n)));
  readonly allChecked = computed(() => this.ready().length > 0 && this.selectedNames().length === this.ready().length);

  toggle(name: string) {
    const s = new Set(this.picked());
    s.has(name) ? s.delete(name) : s.add(name);
    this.picked.set(s);
  }
  toggleAll() {
    this.picked.set(this.allChecked() ? new Set() : new Set(this.ready().map((l) => l.name)));
  }

  private setRow(name: string, patch: Partial<RowProgress>, line?: string) {
    this.progress.update((p) => {
      const row = p[name] ?? { state: 'queued', lines: [] };
      return { ...p, [name]: { ...row, ...patch, lines: line ? [...row.lines, line] : row.lines } };
    });
  }

  async start() {
    const names = this.selectedNames();
    if (!names.length) return;
    if (this.publish && !confirm(`Publish ${names.length} listing(s) live on Etsy now?\n\nEtsy charges $0.20 per listing. Choose Cancel to upload as drafts instead.`)) return;

    this.running.set(true);
    this.summary.set(null);
    this.fatal.set(null);
    this.log.set([]);
    this.progress.set(Object.fromEntries(names.map((n) => [n, { state: 'queued', lines: [] } as RowProgress])));
    const stamp = () => new Date().toLocaleTimeString();

    try {
      await this.api.upload(names, this.publish, (e) => {
        switch (e.type) {
          case 'start':
            this.setRow(e.listing, { state: 'running' });
            this.log.update((l) => [...l, `${stamp()}  → ${e.title || e.listing}`]);
            break;
          case 'log':
            this.setRow(e.listing, {}, e.msg);
            this.log.update((l) => [...l, `${stamp()}     ${e.msg}`]);
            break;
          case 'result':
            this.setRow(e.listing, { state: e.status as RowProgress['state'], error: e.error, listing_id: e.listing_id });
            if (e.error) this.log.update((l) => [...l, `${stamp()}     ✖ ${e.error}`]);
            break;
          case 'done': this.summary.set(e.tally as unknown as Tally); break;
          case 'fatal': this.fatal.set(e.error); break;
        }
      });
    } catch (err: any) {
      this.fatal.set(err.message);
    } finally {
      this.running.set(false);
      this.picked.set(new Set());
      await this.api.refreshListings();
    }
  }
}
