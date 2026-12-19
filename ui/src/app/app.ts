import { Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { Api } from './api.service';
import { Listings } from './listings';
import { Settings } from './settings';
import { Upload } from './upload';

type Page = 'listings' | 'upload' | 'settings';

@Component({
  selector: 'app-root',
  imports: [Listings, Settings, Upload],
  template: `
    <div class="shell">
      <nav class="sidebar">
        <div class="brand">
          <span class="logo">◐</span>
          <div><div class="brand-name">Listing Uploader</div><div class="brand-sub">for your Etsy shop</div></div>
        </div>
        <button class="nav" [class.active]="page() === 'listings'" (click)="go('listings')">
          <span class="ico">▦</span> Listings <span class="count">{{ api.listings().length }}</span>
        </button>
        <button class="nav" [class.active]="page() === 'upload'" (click)="go('upload')">
          <span class="ico">⇪</span> Upload <span class="count" [class.hot]="readyCount() > 0">{{ readyCount() }}</span>
        </button>
        <button class="nav" [class.active]="page() === 'settings'" (click)="go('settings')">
          <span class="ico">⚙</span> Settings
          @if (!api.status()?.loggedIn) { <span class="dot-warn" title="Not connected"></span> }
        </button>

        <div class="side-foot">
          @if (api.status(); as s) {
            @if (s.loggedIn) { <span class="pill ok">● Shop connected</span> }
            @else if (s.configured) { <span class="pill warn">● Not connected</span> }
            @else { <span class="pill warn">● Setup needed</span> }
          }
        </div>
      </nav>

      <main class="main" [class.flush]="page() === 'listings'">
        @if (error()) {
          <div class="callout warn"><div>Can't reach the uploader server. Is <code>npm start</code> still running? ({{ error() }})</div>
            <button class="btn ghost sm" (click)="init()">Retry</button></div>
        }
        @switch (page()) {
          @case ('listings') { <app-listings /> }
          @case ('upload') { <app-upload (goSettings)="go('settings')" /> }
          @case ('settings') { <app-settings /> }
        }
      </main>
    </div>

    <div class="toasts">
      @for (t of api.toasts(); track t.id) { <div class="toast {{ t.kind }}">{{ t.text }}</div> }
    </div>
  `,
})
export class App implements OnInit {
  readonly api = inject(Api);
  readonly page = signal<Page>('listings');
  readonly error = signal<string | null>(null);
  readonly listingsCmp = viewChild(Listings);
  readonly readyCount = computed(() => this.api.listings().filter((l) => !l.errors.length && !l.upload?.published).length);

  ngOnInit() { this.init(); }

  async init() {
    try {
      this.error.set(null);
      const [s] = await Promise.all([this.api.refreshStatus(), this.api.refreshListings()]);
      if (!s.configured || !s.loggedIn) this.page.set('settings');
    } catch (e: any) { this.error.set(e.message); }
  }

  go(p: Page) {
    if (p === this.page()) return;
    const l = this.listingsCmp();
    if (l && !l.confirmLeave()) return;
    if (p !== 'listings') this.api.refreshListings().catch(() => {});
    this.page.set(p);
  }
}
