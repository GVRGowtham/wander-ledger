# Wanderer's Ledger — Google Play Console Launch Pack (`v0.14.0`)

> **Built for 100% phone or laptop use:** Open [Google Play Console](https://play.google.com/console) (on mobile Chrome, turn ON **Desktop site**), and use the copy-paste ready fields below. Every field is verified against your live `v0.14.0` (`versionCode 48`, `minSdk 26`, `targetSdk 36`) release bundle, `AndroidManifest.xml`, and `docs/privacy.html`.

---

## 0. Live Website & Privacy Policy URLs (Firebase Hosting)

Your landing page and Privacy Policy auto-deploy from `main / docs` to Firebase Hosting via `.github/workflows/deploy-firebase.yml`:
- **Website URL:** `https://wanderers-ledger.web.app/`
- **Privacy Policy URL:** `https://wanderers-ledger.web.app/privacy.html`
- **Account / Backup Deletion URL:** `https://wanderers-ledger.web.app/privacy.html#account-deletion`
- **Illustrated User Manual (26-Page PDF):** `https://wanderers-ledger.web.app/Wanderers_Ledger_User_Manual_v0.14.0.pdf`

---

## 1. App Identity

| Field | Value |
| :--- | :--- |
| **App name** | `Wanderer's Ledger` |
| **Package name** | `com.wanderledger.app` |
| **Default language** | `English (United States)` |
| **App or game** | `App` |
| **Free or paid** | `Free` |
| **Release Version** | `v0.14.0` (`versionCode 48` · `minSdk 26` / `targetSdk 36`) |

---

## 2. Main Store Listing (Copy-Paste Ready)

### App Name (17 / 30 chars)
```text
Wanderer's Ledger
```
*(Optional keyword-rich alternative: `Wanderer's Ledger: Travel Log` — 29/30 chars.)*

### Short Description (79 / 80 chars)
```text
Offline travelogue, Scratch-Map, Ask AI 2.0, Plan & Packing, Vault & Wrapped.
```

### Full Description (~3,650 / 4,000 chars)
```text
Wanderer's Ledger is your offline-first pocket travelogue — bringing every trip plan, packing checklist, flight, road trip, hotel stay, visa PDF, multi-currency expense, glowing Scratch-Map, and Polaroid memory into one private space crafted for Sunlit Light and Midnight Dark Mode.

✨ ASK MY LEDGER 2.0 (11 ON-DEVICE TOOLS · 100% PRIVATE AI)
• Powered locally by Android AICore (Gemini Nano 4) on supported devices with an instant offline engine on every phone — your travel records never leave your device
• Compare any two trips side by side ("Compare Masinagudi against Coorg spends"), query Places, Packing lists, Road Trip mileage, Travel Vault expiries, offline Pocket FX, and spend-free captions
• Act right inside chat: type "Add ₹450 coffee at Rasta Cafe on UPI" for a safe Confirm Expense card, or add Places & Packing items with instant-save and 1-tap Undo

🗺️ OFFLINE VECTOR SCRATCH-MAP (174 COUNTRIES · 5,333 AIRPORTS)
• Built from Natural Earth 110m vector geometry — zero map tiles or signal required
• Pinch and pan across continents or auto-focus any domestic road trip, filter between Flights and Road Trips, and browse trips in the Postcard Route Legs Strip
• Strict visited-country accuracy across flights, trains, buses, ferries, and car trips — while <24h airport layovers stay separate as hollow Transit Hub rings
• Collect crisp vintage ink stamps in your Digital Passport

🧳 PLAN TAB: DAY-WISE PLACES & SMART PACKING
• Keep a Day-wise Places to Visit wishlist inside every trip with context-aware Google Maps directions automatically enriched with your stay's city and trip country
• Load curated Smart Packing templates (Beach, Cold Weather, Road Trip, International, Weekend), save custom templates, filter by To Pack / Packed, and reset cleanly with Uncheck All or Clear List

🔐 OFFLINE TRAVEL VAULT, TODAY MODE & ANDROID 4×2 HOME WIDGET
• Trip Travel Vault & Personal Travel Wallet: store visas, passport copies, global insurance, hotel vouchers, and QR tickets offline with optional fingerprint/PIN biometric lock & pinch-zoom viewer
• Active Trip "Today / Up Next" Mode surfaces your next flight (PNR, seat & gate), today's hotel with 1-tap Google Maps, and pinned Vault doc chips
• Pin the native Android 4×2 Home Screen Travel Companion Widget for instant Today Mode glance plus 1-tap ⚡ Quick Add and 🔐 Travel Vault shortcuts

✈️ SMART MAGIC SCAN & 20-BILL BULK SCANNER (100% OFFLINE OCR)
• Share multi-page airline PDFs, hotel bookings, visas, or up to 20 meal receipts from Gmail, WhatsApp, or Photos
• Precision Scan Frame auto-crop, 1-tap 90° rotate, EXIF photo date fallback, duplicate guard, batch payment card tagging, and 1-tap "Also save to Travel Vault"

🧾 PRIVATE MULTI-CURRENCY SPEND, ROAD TRIP TELEMETRY & POCKET FX
• Track bills across 44 currencies with Daily Burn Rate pacing, reusable UPI/Cash/Forex/custom card tags, and 1-tap CSV or Itemized Expense Report PDF exports
• Built-in offline Pocket FX converter with ECB rate freshness bar and 1-tap ↻ Refresh
• Road Trip Telemetry: log odometer start/end, fuel liters, and fuel/toll bills on Self-Drive or Rental cars for automatic distance, mileage (km/L), and running cost/km

🎁 WANDERER'S WRAPPED, KEEPSAKE MAGAZINES & 1080p IG STUDIO
• Export spend-free 1080×1920 Wanderer's Wrapped year-in-review story slides, 3-theme printable A4 Keepsake Magazine PDFs, 4:5 collages & 1-tap Family Postcards — Spend Shield strips every price and receipt

☁️ 100% OFFLINE-FIRST & PRIVATE GOOGLE DRIVE BACKUP
• Everything stays locally on your device in private SQLite storage — works in airplane mode
• Optional backup saves directly to Google Drive's isolated hidden app folder (drive.appdata) with Auto Daily Backup, Wi-Fi-only full photo uploads, 1-tap Restore & instant Cloud Delete
```

### Store Settings & Contact Details

| Field | Value |
| :--- | :--- |
| **App category** | `Travel & Local` |
| **Tags (up to 5)** | `Travel`, `Trip planner`, `Travel journal`, `Expense tracker`, `Flight tracker` |
| **Email address** | `vg.life.apps@gmail.com` |
| **Website** | `https://wanderers-ledger.web.app/` |
| **Phone number** | *(Leave blank)* |
| **Marketing opt-out** | Optional (leave unchecked to allow Play Store featuring) |

### Store Graphics (Google Drive `03 - Play Store Assets/`)

| Asset | File in `03 - Play Store Assets/` | Specs |
| :--- | :--- | :--- |
| **App Icon** | `play_store_icon_512.png` | `512 × 512` RGB PNG |
| **Feature Graphic** | `play_store_feature_graphic_1024x500.png` | `1024 × 500` RGB PNG |
| **Phone Screenshots (8)** | `Play Store Screenshots / 01_…08_.png` | `1080 × 1920` (9:16) RGB PNG |

---

## 3. Uploading Your Release Bundle (`.aab`) & App Signing

1. In Play Console, open **Test and release → Testing → Closed testing** (or **Production**) → **Manage track → Create new release**.
2. Upload **`WanderersLedger-v0.14.0-release.aab`** (`versionCode 48`, `versionName 0.14.0`) from Drive `01 - Releases/`.
3. **Never lose** `02 - Signing Keys/wanderledger-upload-key.jks` — every Play Store update uses this exact upload key.
4. Paste these **Release Notes (`<en-US>`)**:
```text
What's new in v0.14.0:
• Ask My Ledger 2.0 (11 on-device AI tools): compare any two trips side by side ("Compare Masinagudi against Coorg spends"), query Places, Packing lists, Road Trip mileage, Vault expiries & offline Pocket FX
• Chat Actions: log expenses right inside Ask with an inline Confirm card, or add Places & Packing items with instant-save and 1-tap Undo
• Offline Vector Scratch-Map (174 countries) with pinch/pan zoom, Flights vs. Road Trips filters & strict visited-country accuracy
• Plan Tab (Places with context-aware Google Maps + Smart Packing UX v2), Road Trip Telemetry, Pocket FX freshness bar, spend-free Wanderer's Wrapped & Android 4×2 Home Widget
```

---

## 4. App Content & Policy Declarations (Verified for `v0.14.0`)

Go to **Policy and programs → App content** and verify every section:

### 4.1 Privacy Policy
- **Privacy policy URL:** `https://wanderers-ledger.web.app/privacy.html`

### 4.2 App Access
- **All functionality in my app is available without any access restrictions**
  *(Google Sign-In for Drive backup is 100% optional; reviewers can tap "Start Offline" immediately and test every feature.)*

### 4.3 Ads
- **Does your app contain ads?** → **No, my app does not contain ads**

### 4.4 Content Rating (IARC)
- **Email address:** `vg.life.apps@gmail.com`
- **Category:** `All Other App Types`
- **Violence / Sexuality / Language / Controlled Substances / Gambling / Horror / User Interaction / Location Sharing / Digital Purchases:** **No** to all.

### 4.5 Target Audience & Other Declarations
- **Target age group:** **18 and over** ONLY.
- **Financial features:** **No** *(offline personal expense log & calculator only; never connects to banks, stores card numbers, or processes payments)*.
- **Health / News / Government / Advertising ID (`AD_ID`):** **No**.

### 4.6 Permissions Declared in `v0.14.0`
- `CAMERA` — Smart Magic Scan, Batch Shoot, and Polaroid memory capture.
- `READ_MEDIA_IMAGES` — Importing trip memories, receipts, and Vault documents, plus saving exported 1080p Wanderer's Wrapped slides & Studio collages.
- `USE_BIOMETRIC` / `USE_FINGERPRINT` — Optional native OS biometric/PIN prompt for user-locked Travel Vault documents (never reads or stores biometric data).
- `ACCESS_COARSE_LOCATION` / `ACCESS_FINE_LOCATION` (optional) — Tagging a Polaroid memory with your current city on user tap.
- `POST_NOTIFICATIONS` / `SCHEDULE_EXACT_ALARM` (optional) — Local offline flight check-in, departure, and hotel check-in reminders.

---

## 5. Data Safety Form (Verified Against `v0.14.0`)

> [!IMPORTANT]
> **Important Nuance for Optional Google Drive (`drive.appdata`) Backup:** All travel data stays locally on the user's phone by default (including the Android 4×2 Home Screen Widget snapshot stored in local `SharedPreferences` and Ask My Ledger 2.0 running 100% on-device). When a user optionally signs in with Google to back up to their own hidden Google Drive `drive.appdata` folder, Google Sign-In reads their basic Name & Email locally on-device and writes encrypted HTTPS backup files directly to the user's own Google Drive (never to any developer-owned server).
>
> Under Google Play's Data Safety definitions, data transferred directly from the device to the user's own personal cloud storage (Google Drive) without passing through a developer server is generally not considered "collected" by the developer — **however**, if you prefer the safest conservative declaration for optional Google Sign-In:
> - **Data encrypted in transit:** **Yes** (HTTPS / TLS to Google APIs & Frankfurter ECB rates)
> - **Account / Backup deletion URL:** `https://wanderers-ledger.web.app/privacy.html#account-deletion`
> - **Data shared with third parties:** **No**
> - **Independent security review (MASA):** **No**

---

## 6. Files Stored in Google Drive (`Wanderer's Ledger/`)

| Folder | Contents |
| :--- | :--- |
| `01 - Releases/` | `WanderersLedger-v0.14.0-release.aab` (`versionCode 48`, signed) & recent releases |
| `02 - Signing Keys/` | `wanderledger-upload-key.jks`, `keystore.properties`, `KEYSTORE-CREDENTIALS.txt` |
| `03 - Play Store Assets/` | `PLAY_CONSOLE_LAUNCH_PACK.md`, `privacy.html`, `play_store_icon_512.png`, `play_store_feature_graphic_1024x500.png`, `Play Store Screenshots/01_…08_.png` |
| `04 - Docs & Media/` | `Wanderers_Ledger_User_Manual_v0.14.0.pdf` (26 pages), `Wanderers_Ledger_Story_v0.14.0.mp4` (~85s vertical walkthrough) |
| `05 - Early Access/` | Early Access Google Form & sign-up responses sheet |
| `06 - Archive/` | Archived superseded manuals, videos, APKs/AABs, and `v0.5.0` Play Store graphics |
