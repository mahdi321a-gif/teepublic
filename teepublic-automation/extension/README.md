# TeePublic Automation v1.3.1

Bulk-upload your designs to TeePublic, like ListedNinja / MerchGhost — but **100% local, unlimited, no subscription, no tokens, no server**.

Two parts:

1. **Web dashboard** — prepare designs in **any browser** (drag & drop, AI titles/tags, trademark check, CSV). Host it free on Netlify or open it locally.
2. **Extension** — small upload worker installed in the browser where you are **logged into TeePublic**. It receives designs from the dashboard and fills TeePublic's upload form for you.

> Working title: "TeePublic Automation". Rename anytime in `shared/config.js` (all brand strings live there) + the `name` field in `extension/manifest.json`.

> **v1.3.1 theme:** professional SaaS layout — dark navy sidebar navigation (collapses to a top bar on mobile), light workspace, one orange accent, clear numbered steps, status pills and a dark log panel. Theme only: no feature or behavior changes, all settings/designs in your browser keep working. To update on Netlify, redeploy the new dashboard folder (manual deploy / Netlify Drop) — your browser storage is untouched.

---

## 1. Deploy the dashboard (Netlify)

1. Unzip `TeePublic-Automation-Dashboard-Netlify.zip`.
2. Go to **app.netlify.com/drop** and drop the **extracted folder** (the one with `index.html` at its root) onto the page.
3. Netlify gives you a URL like `https://something.netlify.app` — that's your dashboard. Bookmark it.

Or skip Netlify: open `index.html` locally. Note: the extension bridge only connects on `*.netlify.app`, `localhost` and `127.0.0.1` origins (see "Custom domain" below), so for publishing, Netlify or localhost is the easy path. Preparing designs works anywhere.

Your designs and settings live in **that browser's** storage (IndexedDB + localStorage). A different browser/computer = empty dashboard. Use Backup/Restore JSON for metadata (design files are not in the backup).

## 2. Install the extension

Unzip `TeePublic-Automation-Extension.zip` first. You get a folder `teepublic-automation-extension`.

- **Chrome:** `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the folder.
- **Edge:** `edge://extensions` → enable **Developer mode** → **Load unpacked** → select the folder.
- **Brave:** `brave://extensions` → Developer mode → Load unpacked.
- **Opera:** `opera://extensions` → Developer mode → Load unpacked.
- **Firefox (experimental, untested in real Firefox):** use `TeePublic-Automation-Extension-Firefox.zip`, unzip, then `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `manifest.json` inside the folder. Temporary add-ons disappear when Firefox closes.

Install it in the **same browser** where you are logged into TeePublic, and open the dashboard in that same browser.

## 3. Connect + first test (important)

1. Open your dashboard URL. Top banner should turn **🟢 Extension connected**. If it stays red: check the extension is installed/enabled in this browser, then reload the dashboard page.
2. Click the extension icon → paste your dashboard URL → **Save URL** (so "Open dashboard" works later).
3. **First test = 1 design, Review mode.** Add one PNG, check title/main tag/tags/description, keep mode on **✋ Review**, press **▶ Send to extension & start queue**.
4. The extension opens TeePublic. Log in if asked, go to **Upload Art** if the upload form doesn't appear — the queue is armed and continues by itself when the form shows. An orange panel (bottom-right) shows status + a `debug:` line.
5. In Review mode it fills everything and **stops before Publish**. Check the form, then click Publish yourself (or **Continue** in the panel).
6. If something looks wrong, click **Copy debug log** in the panel and send that + a screenshot — it shows exactly which fields were found.

Modes: **Review** (fill, you publish — default), **Auto-publish** (fill + Publish + next, with delay), **Save for later** (fill + Save for Later draft).

## Features

- Drag & drop many PNGs, thumbnails, size warnings (<1500px, JPG).
- Per design: title, main tag (max 39 chars), up to 15 secondary tags (deduped), description (max 750), mature yes/no, shirt color mode (dark/light/any → best-effort default color Black/White).
- Metadata: generate from filenames (no AI), defaults + description template `{title}`, or **AI listing with your own key — Gemini, OpenAI or Grok** (pick the provider in step 2; same keys as the Design Generator, chat model names editable in Settings; keys stay in your browser, sent only to their provider; the extension never sees them). AI looks at the design image where the provider supports it (text-only fallback if rejected).
- Trademark helper: built-in risky-terms list (~250 brands/franchises/celebs) + your own banned words. Flagged designs are skipped by default. **Helper only, not a legal guarantee.**
- CSV import/export/template (matched by filename), backup/restore metadata JSON.
- Queue: delay between designs (default 60s, min 20s, ±30% jitter), pause/resume/stop from dashboard, popup or TeePublic panel, daily counter with cap warning (default 25), progress log, per-design status/errors, recovery after browser restart (stuck uploads return to Ready with a warning — check TeePublic for duplicates).
- Products + default color per design (v1.3): toggles for T-Shirt/Hoodie/Tank/Crewneck/Long Sleeve/Baseball Tee/Kids/Kids Hoodie/Kids Long Sleeve + default color (Auto/Black/White/Navy/Heather Grey/Red/Forest), with defaults + apply-to-all in step 2. The extension sets them **best effort** by label on the TeePublic form; anything not found is logged and left at TeePublic defaults — never fatal.
- 🎨 Design Generator (v1.1): Gemini / OpenAI / Grok image generation with your own keys, auto background removal, 5000×5500 transparent PNG export, straight into the queue. See its section below.
- 🧹 **Background removal for uploaded designs too (v1.2):** per design in step 2 (🧹 Remove BG + tolerance slider + ↩ Restore original), **Remove BG — all designs** batch button, or **Auto-remove background on upload** checkbox (off by default, remembered). Optional trim + pad/resize to 5000×5500 (checkbox, on by default). Checkerboard thumbnails show transparency. Originals are kept in this browser for restore. Flood-fill from the corners: **best on solid white/black/color backgrounds** — complex photos/gradients/shadows will not cut cleanly.
- 🚀 **One-click pipeline (v1.2):** in the Design Generator, **Generate + Remove BG + Listing + Send to TeePublic** runs generate → BG removal → queue → AI listing → trademark check → send + start, with progress per stage and stop-on-error. It preflights keys + extension connection *before* generating (no charge if something is missing), respects your publish mode (**Review still stops before Publish**), and trademark-flagged designs are skipped + reported. Queue shortcut in step 3: **🚀 List all ready on TeePublic**.


## v1.3 pack: research, retry, ZIP, profiles, mature detect

- **🔎 Research niches:** dashboard Research card → type a keyword → **Open TeePublic search** (URL template editable in Settings, default `https://www.teepublic.com/t-shirts?query={q}`) → on the results page click **🔎 Collect designs on this page** in the extension panel. Manual click, one page at a time — **no auto-crawling**. Collected titles/tags import into the dashboard automatically (dedupe by URL), export CSV, then **🤖 AI niche analysis** (your Gemini/OpenAI/Grok listing key) turns up to 100 titles into original idea cards (niche, angle, design prompt, exact text, main tag) with **🎨 Send to Design Generator** + copy buttons. **Titles only — no sales/rank/revenue data; ideas are suggestions, not facts.** Never copy a collected design.
- **↻ Auto-retry:** step 3 setting, default 2 (0–3). Retries **only** failures before the Publish/Save click (form not found, file set, fill, processing timeout) with 15s → 30s backoff; attempt count shows in panel/log/dashboard. After Publish is clicked it **never** auto-retries (duplicate risk) — it pauses for your manual check. Failed designs get a **↻ Retry this design** button in step 2.
- **🤖 Mature auto-detect:** AI listing (all 3 providers) now returns `mature: true/false`; the card shows a "mature: AI-set — double-check" badge and your manual override always wins. If the AI omits it, your manual value is kept.
- **⬇ Download all ZIP:** queue ZIP (design PNGs named from titles + `metadata.csv` inside) and generated-designs ZIP. Built-in store-only ZIP writer, no external service.
- **👤 Account profiles:** store name, Active/Closed status, notes, created date, published-today counter per profile with cap warning, CSV export. **No passwords — there is deliberately no password field; login stays in your browser.** Pick the active profile and queue publishes count toward it.

## Design Generator — the tool can also DESIGN

Yes, designing needs an API key — there is no free built-in designer. Pick **one** provider, paste **your own key** in Settings (step 4), and generate right in the dashboard:

| Provider | Key from | Cost per image |
|---|---|---|
| **Gemini image** (default model `gemini-nano-banana-2.1`) | aistudio.google.com | Paid, **no free tier** (~3–5¢ at 1K). Billing must be enabled on your Google project. Best text spelling. |
| **OpenAI** (default `gpt-image-2.6-flare`) | platform.openai.com | Paid, varies by quality (low/medium/high). Tries transparent background first, retries opaque if the model rejects it. |
| **Grok / xAI** (default `grok-imagine-image-2.0`) | console.x.ai | Paid, ~4–8¢/image. |

Model names are editable in Settings (providers rename models often — if you get "model not found", update the name there).

How it works: write the niche/idea + optional exact text + style → Generate 1–8 variations → preview on checkerboard / black shirt / white shirt → background is removed automatically (tolerance adjustable per design), trimmed, and exported as transparent PNG **5000×5500** (TeePublic all products) or 4500×5400 → **➕ Add to queue** sends it through the normal queue (AI title/tags optional, trademark check applies).

- **Reference image** (optional): the AI is instructed to make an **original variation inspired by** it, never a copy. Originality and trademark responsibility is yours.
- **Tips:** short text (2–4 words) spells best; always zoom and check spelling before publishing; dark-shirt designs are generated bright-on-black, light-shirt designs dark-on-white, so background removal stays clean.
- **Keys:** stored only in this browser's localStorage, sent only to their own provider, never to the extension, never in backups. Calls go directly from your browser to the provider — use restricted / spend-limited keys where the provider offers them. If a call fails with a network/CORS error, check connection, key and model name, then retry.
- Errors are mapped in plain language: 401 = invalid key, 402/403 = billing/permission, 429 = quota/rate limit.

## Custom dashboard domain

The bridge only runs on `https://*.netlify.app/*`, `http://localhost/*`, `http://127.0.0.1/*`. If you host the dashboard on your own domain:

1. In the extension folder, open `manifest.json`.
2. In the second `content_scripts` block (the one with `content/bridge.js`), add your origin, e.g. `"https://dashboard.yourdomain.com/*"`.
3. Reload the extension (`chrome://extensions` → reload icon), then reload the dashboard page.

## Honest limits / risk

- **Live TeePublic test pending** on your logged-in browser. Form filling is heuristic (finds fields by label/placeholder/name) because TeePublic has no public upload API and we cannot log in as you. First run: 1 design, Review mode.
- Automation always carries **some risk on your TeePublic account**. Respect the daily upload cap (~25 designs/24h apprentice, ~50 artisan), keep delays human, don't spam duplicates.
- Dashboard data lives in one browser's storage. Clearing site data deletes designs/settings there.
- PC browser for publishing (extension). The dashboard itself opens on phone for prep, but publishing needs the desktop extension.
- Firefox build is experimental and untested in real Firefox.
- Research collection is heuristic (design links/titles on the visible page) and manual one-page-at-a-time by design. Product toggles/colors are best-effort by label — verify in Review mode on the first run. Auto-retry never runs after a Publish click.

## Source layout / rebuild

```
shared/      config.js (brand + settings), lib.js (pure logic), db.js (IndexedDB)
dashboard/   index.html + dashboard.css + js/  (copies of shared files in js/)
extension/   manifest.json, background.js, popup, content/ (TeePublic filler + panel + bridge)
tests/       node unit tests + jsdom mock-form/bridge tests
build.sh     syncs shared/ copies, builds single-file dashboard, makes all ZIPs
```

Run `./build.sh` after editing `shared/` — it copies shared files into dashboard/extension (no drift), inlines the dashboard into one self-contained `index.html`, and rebuilds the ZIPs in `~/workspace/your_files/`.
