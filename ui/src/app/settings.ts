import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from './api.service';

@Component({
  selector: 'app-settings',
  imports: [FormsModule],
  template: `
    <header class="page-head">
      <div>
        <h1>Settings</h1>
        <p class="muted">Connect your Etsy shop once. After that you only need the Listings and Upload pages.</p>
      </div>
    </header>

    <div class="stack">
      <!-- Step 1 -->
      <section class="card">
        <div class="step-head">
          <span class="step" [class.done]="api.status()?.configured">1</span>
          <div>
            <h2>Etsy app keys</h2>
            <p class="muted">
              Create an app at <a href="https://www.etsy.com/developers/register" target="_blank" rel="noopener">etsy.com/developers</a>,
              then copy its <b>Keystring</b> and <b>Shared secret</b> here.
            </p>
          </div>
        </div>

        <div class="grid2">
          <label class="field">
            <span>Keystring</span>
            <input [(ngModel)]="keystring" autocomplete="off" spellcheck="false" placeholder="e.g. 1aa2bb33cc44dd55ee66ff77" />
          </label>
          <label class="field">
            <span>Shared secret</span>
            <input type="password" [(ngModel)]="secret" autocomplete="new-password"
                   [placeholder]="api.status()?.hasSecret ? 'Saved. Leave blank to keep it' : 'Paste shared secret'" />
          </label>
        </div>

        <div class="callout">
          <div>
            In your Etsy app settings, set the <b>Callback URL</b> to exactly:
            <code class="copyable">{{ callbackUrl() }}</code>
          </div>
          <button class="btn ghost sm" (click)="copy(callbackUrl())">Copy</button>
        </div>

        <details class="advanced">
          <summary>Advanced</summary>
          <label class="field narrow">
            <span>Login callback port</span>
            <input type="number" [(ngModel)]="port" />
          </label>
        </details>

        <div class="actions">
          <button class="btn primary" (click)="saveKeys()" [disabled]="saving() || !keystring.trim()">Save keys</button>
        </div>
      </section>

      <!-- Step 2 -->
      <section class="card" [class.disabled]="!api.status()?.configured">
        <div class="step-head">
          <span class="step" [class.done]="api.status()?.loggedIn">2</span>
          <div>
            <h2>Connect your shop</h2>
            <p class="muted">Opens Etsy in a new tab. Sign in there yourself and click <b>Allow access</b>.</p>
          </div>
        </div>

        @if (api.status()?.loggedIn) {
          <div class="row gap">
            <span class="pill ok">● Connected</span>
            <span class="muted">Etsy user {{ api.status()?.userId }}</span>
            <span class="spacer"></span>
            <button class="btn ghost sm" (click)="connect()">Reconnect</button>
            <button class="btn ghost sm danger-text" (click)="disconnect()">Disconnect</button>
          </div>
        } @else if (waiting()) {
          <div class="row gap">
            <span class="spinner"></span>
            <span>Waiting for you to approve access on Etsy…</span>
            @if (loginUrl()) {
              <a class="btn ghost sm" [href]="loginUrl()" target="_blank" rel="noopener">Open Etsy again</a>
            }
          </div>
        } @else {
          <button class="btn primary" (click)="connect()" [disabled]="!api.status()?.configured">Connect to Etsy</button>
        }
        @if (api.status()?.login?.error; as err) {
          <p class="error-text">Login failed: {{ err }}</p>
        }
      </section>

      <!-- Step 3 -->
      <section class="card" [class.disabled]="!api.status()?.loggedIn">
        <div class="step-head">
          <span class="step" [class.done]="defaultsSaved()">3</span>
          <div>
            <h2>Listing defaults</h2>
            <p class="muted">Every new listing uses these unless you change them on the listing.</p>
          </div>
          <span class="spacer"></span>
          @if (api.status()?.loggedIn) {
            <button class="btn ghost sm" (click)="loadShop()" [disabled]="shopLoading()">
              {{ shopLoading() ? 'Loading…' : 'Refresh from Etsy' }}
            </button>
          }
        </div>

        @if (api.shop(); as shop) {
          <p class="shop-line">
            Shop: <b>{{ shop.shop_name }}</b>
            @if (shop.url) { · <a [href]="shop.url" target="_blank" rel="noopener">view shop</a> }
            · currency {{ shop.currency }}
          </p>
        }
        @if (shopError()) { <p class="error-text">{{ shopError() }}</p> }

        <div class="grid3">
          <label class="field">
            <span>Product type</span>
            <select [(ngModel)]="defaults['type']">
              <option value="download">Digital download</option>
              <option value="physical">Physical item</option>
              <option value="both">Both</option>
            </select>
          </label>
          <label class="field">
            <span>Who made it</span>
            <select [(ngModel)]="defaults['who_made']">
              <option value="i_did">I did</option>
              <option value="collective">A member of my shop</option>
              <option value="someone_else">Another company or person</option>
            </select>
          </label>
          <label class="field">
            <span>When was it made</span>
            <select [(ngModel)]="defaults['when_made']">
              <option value="">Automatic (digital: 2020–2026, physical: made to order)</option>
              <option value="made_to_order">Made to order</option>
              <option value="2020_2026">2020 – 2026</option>
              <option value="2010_2019">2010 – 2019</option>            </select>
          </label>
          <label class="field">
            <span>Quantity</span>
            <input type="number" min="1" max="999" [(ngModel)]="defaults['quantity']" />
          </label>
          <label class="field check">
            <input type="checkbox" [(ngModel)]="defaults['should_auto_renew']" />
            <span>Auto-renew listings</span>
          </label>
        </div>

        <h3>For physical items</h3>
        <div class="grid3">
          <label class="field">
            <span>Shipping profile</span>
            <select [(ngModel)]="defaults['shipping_profile_id']">
              <option [ngValue]="null">None</option>
              @for (p of shipping(); track p.shipping_profile_id) {
                <option [ngValue]="p.shipping_profile_id">{{ p.title }}</option>
              }
              @if (unknownOption('shipping_profile_id', shipping(), 'shipping_profile_id')) {
                <option [ngValue]="defaults['shipping_profile_id']">ID {{ defaults['shipping_profile_id'] }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span>Return policy</span>
            <select [(ngModel)]="defaults['return_policy_id']">
              <option [ngValue]="null">None</option>
              @for (p of returns(); track p.return_policy_id) {
                <option [ngValue]="p.return_policy_id">{{ p.accepts_returns ? 'Returns within ' + p.return_deadline + ' days' : 'No returns' }}</option>
              }
              @if (unknownOption('return_policy_id', returns(), 'return_policy_id')) {
                <option [ngValue]="defaults['return_policy_id']">ID {{ defaults['return_policy_id'] }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span>Processing profile</span>
            <select [(ngModel)]="defaults['readiness_state_id']">
              <option [ngValue]="null">None</option>
              @for (p of readiness(); track p.readiness_state_id) {
                <option [ngValue]="p.readiness_state_id">
                  {{ p.readiness_state === 'ready_to_ship' ? 'Ready to ship' : 'Made to order' }} · {{ p.min_processing_time }}–{{ p.max_processing_time }} {{ p.processing_time_unit }}
                </option>
              }
              @if (unknownOption('readiness_state_id', readiness(), 'readiness_state_id')) {
                <option [ngValue]="defaults['readiness_state_id']">ID {{ defaults['readiness_state_id'] }}</option>
              }
            </select>
          </label>
        </div>
        @if (api.status()?.loggedIn && !api.shop()) {
          <p class="muted small">Click <b>Refresh from Etsy</b> to load your shipping and return options.</p>
        }

        <div class="actions">
          <button class="btn primary" (click)="saveDefaults()" [disabled]="saving()">Save defaults</button>
        </div>
      </section>
    </div>
  `,
})
export class Settings implements OnInit, OnDestroy {
  readonly api = inject(Api);
  keystring = '';
  secret = '';
  port = 3003;
  defaults: Record<string, any> = {};

  readonly saving = signal(false);
  readonly waiting = signal(false);
  readonly loginUrl = signal<string | null>(null);
  readonly shopLoading = signal(false);
  readonly shopError = signal<string | null>(null);
  readonly defaultsSaved = signal(false);
  private poll: any;

  readonly callbackUrl = computed(() => `http://localhost:${this.api.status()?.redirect_port ?? 3003}/callback`);
  readonly shipping = computed(() => this.arr(this.api.shop()?.shipping));
  readonly returns = computed(() => this.arr(this.api.shop()?.returns));
  readonly readiness = computed(() => this.arr(this.api.shop()?.readiness));

  private arr<T>(v: T[] | { error: string } | undefined): T[] { return Array.isArray(v) ? v : []; }

  async ngOnInit() {
    const s = await this.api.refreshStatus();
    this.keystring = s.keystring;
    this.port = s.redirect_port;
    this.defaults = {
      type: 'download', who_made: 'i_did', when_made: '', quantity: 999, should_auto_renew: true,
      shipping_profile_id: null, return_policy_id: null, readiness_state_id: null,
      ...s.defaults,
    };
    this.defaultsSaved.set(Object.keys(s.defaults).length > 0);
    if (s.loggedIn && !this.api.shop()) this.loadShop();
    this.api.status.set({ ...s }); // re-render with loaded form values
  }

  ngOnDestroy() { clearInterval(this.poll); }

  unknownOption(key: string, list: any[], idKey: string) {
    const v = this.defaults[key];
    return v != null && !list.some((x) => x[idKey] === v);
  }

  async saveKeys() {
    this.saving.set(true);
    try {
      await this.api.saveConfig({ keystring: this.keystring, shared_secret: this.secret, redirect_port: Number(this.port) });
      this.secret = '';
      await this.api.refreshStatus();
      this.api.toast('Keys saved');
    } catch (e: any) { this.api.toast(e.message, 'error'); }
    finally { this.saving.set(false); }
  }

  async connect() {
    try {
      const { url } = await this.api.login();
      this.loginUrl.set(url);
      this.waiting.set(true);
      window.open(url, '_blank', 'noopener');
      const started = Date.now();
      clearInterval(this.poll);
      this.poll = setInterval(async () => {
        const s = await this.api.refreshStatus();
        if (!s.login.pending || Date.now() - started > 5 * 60_000) {
          clearInterval(this.poll);
          this.waiting.set(false);
          if (s.loggedIn && !s.login.error) { this.api.toast('Connected to Etsy'); this.loadShop(); }
        }
      }, 1500);
    } catch (e: any) { this.api.toast(e.message, 'error'); }
  }

  async disconnect() {
    if (!confirm('Disconnect this computer from your Etsy shop? You can connect again any time.')) return;
    await this.api.logout();
    this.api.shop.set(null);
    await this.api.refreshStatus();
  }

  async loadShop() {
    this.shopLoading.set(true);
    this.shopError.set(null);
    try { await this.api.loadShop(); }
    catch (e: any) { this.shopError.set('Could not load shop: ' + e.message); }
    finally { this.shopLoading.set(false); }
  }

  async saveDefaults() {
    this.saving.set(true);
    try {
      const d = { ...this.defaults, quantity: Number(this.defaults['quantity']) || 999 };
      await this.api.saveConfig({ defaults: d });
      await Promise.all([this.api.refreshStatus(), this.api.refreshListings()]);
      this.defaultsSaved.set(true);
      this.api.toast('Defaults saved');
    } catch (e: any) { this.api.toast(e.message, 'error'); }
    finally { this.saving.set(false); }
  }

  copy(text: string) {
    navigator.clipboard.writeText(text).then(() => this.api.toast('Copied', 'info'));
  }
}
