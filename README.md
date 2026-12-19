# Etsy Listing Uploader

Uploads your listings (made with Claude + Canva) to your Etsy shop through Etsy's official API.
It saves them as **drafts** by default, so you can check them before they go live.

Needs **Node.js 20+**. The web app's build tools (Angular) are installed by `npm run setup`.

---

## The easy way: the app

**Double-click `Start Uploader.bat`.** The first time, it builds the app, which takes about a minute.
It then opens **http://localhost:4310** in your browser. Keep the black window open while you use it.

Or from a terminal in this folder:
```powershell
npm start
```

The app has three pages:

| Page | What you do there |
|---|---|
| **Settings** | Paste your Etsy keys, click **Connect to Etsy**, choose defaults (product type, shipping/return profiles) |
| **Listings** | Create and edit listings: title, description, price, category search, tags, drag-and-drop photos and download files. **+ New → Paste from Claude** adds one or many listings from JSON that Claude writes. |
| **Upload** | Tick the listings you want and upload them as drafts, or publish them live. Progress shows as it happens. |

The app only runs on your computer (`localhost`), and other websites can't talk to it.

**Changing the app's code:** after editing anything in `ui/src`, run `npm run build:ui`, then restart.
For live reload while developing, run `node server.mjs` and `npm --prefix ui start` together, then open http://localhost:4200.

Everything below also works from the command line, and the setup steps are the same ones the Settings page walks you through.

---

## 1. One-time setup

### a) Create an Etsy app
1. Go to **https://www.etsy.com/developers** → *Create a New App*.
2. Describe it as a personal tool for uploading listings to your own shop.
3. Once it's approved, open the app's page and copy the **Keystring** and the **Shared secret**.
4. In the app settings, add this **Callback URL** exactly:
   ```
   http://localhost:3003/callback
   ```

### b) Add your keys
Copy `config.example.json` to `config.json`, then paste in your keystring and shared secret.

### c) Connect your shop
```powershell
node etsy.mjs login
```
Your browser opens Etsy. Sign in there yourself and click **Allow access**. The tool saves a token in
`tokens.json` and refreshes it automatically after that.

> 🔒 `config.json` and `tokens.json` give access to your shop. Don't share them or upload them anywhere.

### d) Look up your IDs
```powershell
node etsy.mjs info
```
This shows your shipping profiles, return policies and processing profiles.
**Physical** products need these: put the IDs in `config.json` → `"defaults"`.
**Digital** products don't.

---

## 2. Prepare listings

Make one folder per listing inside `listings/`:

```
listings/
  boho-sun-wall-art/
    listing.json        ← title, description, price, tags…
    images/             ← 1–10 mockups (.jpg/.png/.gif); sorted by name, first = main photo
      01-main.png
      02-frame.png
    files/              ← digital downloads only (max 5, ≤ 20 MB each)
      boho-sun.pdf
    video/              ← optional: 1 listing video (.mp4/.mov, 5–15 s, ≤ 100 MB)
      boho-sun.mp4
```

Your listing folders are in `.gitignore`, so your paid files never go to GitHub. Only the sample listing is shared.

**Tip:** name images `01-…`, `02-…` to control their order.

### listing.json fields

| Field | Required | Notes |
|---|---|---|
| `title` | ✔ | max 140 characters |
| `description` | ✔ | use `\n` for new lines |
| `price` | ✔ | e.g. `4.99` (in your shop's currency) |
| `taxonomy_id` | ✔ | category ID: find it with `node etsy.mjs taxonomy wall art` |
| `type` | | `download` (default), `physical`, or `both` |
| `quantity` | | default 999 |
| `tags` | | up to 13, each ≤ 20 characters |
| `materials` | | up to 13 |
| `who_made` | | `i_did` (default), `someone_else`, `collective` |
| `when_made` | | automatic: digital items get the newest range (`2020_2026`), physical items get `made_to_order` |
| `image_alt_texts` | | list of alt texts, matching image order |
| `section` | | shop section **name**, e.g. `"Ramadan & Eid"`. Created in your shop if it doesn't exist yet |
| `properties` | | Etsy attributes for the category, e.g. `{ "Holiday": "Christmas", "Occasion": "Birthday", "Primary color": "Red" }`. Names and values are matched to Etsy's choices ignoring capitals; anything that doesn't match is skipped with a warning |
| `shipping_profile_id`, `return_policy_id`, `readiness_state_id` | physical only | or set once in `config.json` defaults |

Any value in a listing overrides the default in `config.json`. Other Etsy fields also work
(`shop_section_id`, `is_personalizable`, `personalization_instructions`, `item_weight`, `styles`…).

See `listings/example-printable-wall-art/` for a full example. It's marked `"_example": true`, which hides it in the app and keeps it from ever being uploaded.

**Ask Claude to fill these in:** *"Write listing.json files for these 5 designs using the format in the etsy-uploader README."*

---

## 3. Upload

```powershell
node etsy.mjs validate
```
Checks every listing and lists any problems. Nothing is sent to Etsy.

```powershell
node etsy.mjs upload --dry-run
```
Shows exactly what would be uploaded.

```powershell
node etsy.mjs upload
```
Uploads everything as **drafts**. Review them in Shop Manager → Listings → Drafts and publish from there.

```powershell
node etsy.mjs upload --publish
```
Uploads and makes the listings **live** right away. Each one costs Etsy's $0.20 listing fee.

Other options:
- `--only <folder-name>`: upload one listing
- `node etsy.mjs upload D:\some\other\folder`: use a different listings folder

### Safe to re-run
Each listing goes up in this order: draft (with its section) → photos → video → download files → attributes.
Each listing folder gets a hidden `.etsy-upload.json` that records what was uploaded.
- If an upload stops partway (internet drop, Etsy error), run the same command again. It **resumes**
  the same draft instead of creating a duplicate.
- Listings already published are skipped.
- To upload a folder again as a **new** listing, delete its `.etsy-upload.json`.

Every run adds results to `upload-log.csv`.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `invalid_client` / 401 on login | Check the keystring/secret in config.json, and that your app is approved |
| Etsy says redirect URI doesn't match | The app's callback URL must be exactly `http://localhost:3003/callback` (or change `redirect_port` in both places) |
| `taxonomy_id` error | Run `node etsy.mjs taxonomy <words>` and use the most specific ID |
| Physical listing rejected for missing profile | Run `node etsy.mjs info` and add the IDs to `defaults` |
| "Not logged in" or the token stopped working | Run `node etsy.mjs login` again |
| Rate limited (429) | The tool waits and retries automatically |

## Etsy rules to keep in mind
- If AI tools helped create a design, Etsy's creativity standards ask you to disclose it in the listing.
- Only upload designs you have the rights to sell (check Canva's license terms for any template elements).
