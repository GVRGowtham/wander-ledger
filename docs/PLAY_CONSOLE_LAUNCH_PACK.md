# Wanderer's Ledger — Google Play Console Launch Pack (`v0.11.0`)

> **Built for 100% phone or laptop use:** Open [Google Play Console](https://play.google.com/console) (on mobile Chrome, turn ON **Desktop site**), and use the copy-paste ready fields below. Every field is verified against your live `v0.11.0` (`versionCode 42`, `minSdk 26`, `targetSdk 36`) release bundle, `AndroidManifest.xml`, and `docs/privacy.html`.

---

## 0. Live Website & Privacy Policy URLs (GitHub Pages)

Your landing page and Privacy Policy are live via GitHub Pages from `main / docs`:
- **Website URL:** `https://gvrgowtham.github.io/wander-ledger/`
- **Privacy Policy URL:** `https://gvrgowtham.github.io/wander-ledger/privacy.html`
- **Account / Backup Deletion URL:** `https://gvrgowtham.github.io/wander-ledger/privacy.html#account-deletion`
- **Illustrated User Manual (22-Page PDF):** `https://gvrgowtham.github.io/wander-ledger/Wanderers_Ledger_User_Manual_v0.11.0.pdf`

---

## 1. App Identity

| Field | Value |
| :--- | :--- |
| **App name** | `Wanderer's Ledger` |
| **Package name** | `com.wanderledger.app` |
| **Default language** | `English (United States)` |
| **App or game** | `App` |
| **Free or paid** | `Free` |
| **Release Version** | `v0.11.0` (`versionCode 42` · `minSdk 26` / `targetSdk 36`) |

---

## 2. Main Store Listing (Copy-Paste Ready)

### App Name (17 / 30 chars)
```text
Wanderer's Ledger
```
*(Optional keyword-rich alternative: `Wanderer's Ledger: Travel Log` — 29/30 chars.)*

### Short Description (77 / 80 chars)
```text
Offline travel journal, Travel Vault, on-device AI, PDF scan & spend reports.
```

### Full Description (~3,150 / 4,000 chars)
```text
Wanderer's Ledger is your offline-first pocket travelogue — bringing every flight, train, hotel stay, visa PDF, multi-currency expense, world map arc, and Polaroid memory into one private, quiet space crafted for Sunlit Light and Midnight Dark Mode.

🔐 OFFLINE TRAVEL VAULT & ACTIVE TRIP "TODAY" MODE
Stop digging through Gmail or WhatsApp at immigration with no signal:
• Trip Travel Vault: Keep Schengen visas, hotel vouchers, museum QR tickets, and transit passes stored offline inside every trip's Bookings tab
• Personal Travel Wallet: Keep evergreen essentials — Passport copy, Global Travel Insurance, and Driver's License — always ready inside Passport
• Optional Biometric Lock: Everyday tickets open in one tap; protect sensitive IDs and visas with your phone's native fingerprint, face, or device PIN prompt
• Active Trip "Today / Up Next" Mode: Automatically surfaces your next flight (PNR, seat & gate), today's hotel with 1-tap Google Maps, and pinned Vault doc chips on live trips or trips departing within 48 hours

✨ CONVERSATIONAL "ASK MY LEDGER" & QUICK ADD (100% ON-DEVICE AI)
• Ask natural questions about your trips, hotel costs, dining totals, card spend, or flights with multi-turn follow-up context powered locally by Android AICore (Gemini Nano) on supported devices — plus instant offline answers on every phone
• Natural-Language Quick Add (⚡ Quick): Type "Blue Tokai coffee 450 UPI" or "Taxi 18 EUR cash yesterday" and watch merchant, amount, currency, category, date, and payment method fill in automatically

✈️ SMART MAGIC SCAN & 20-BILL BULK SCANNER (100% OFFLINE OCR)
• Share multi-page airline e-ticket PDFs, hotel confirmations, train tickets, visas, or receipts straight from Gmail, WhatsApp, or Photos
• Auto-splits round-trip & open-jaw itineraries into chronological flights with one combined Spend entry, with a 1-tap "Also save to Travel Vault" toggle
• Bulk Bill Scanner: Snap up to 20 meal receipts back-to-back in Batch Shoot mode or pick up to 20 bill photos from Gallery — with Precision Scan Frame auto-crop, 1-tap 90° rotate, photo EXIF date fallback, duplicate guard, and optional 1-tap on-device AI Clean

🧾 PRIVATE MULTI-CURRENCY SPEND, BURN RATE & EXPENSE REPORT PDFs
• Track bills across 44 currencies with date-locked ECB exchange rates (and live rates for Pay Later hotels)
• Tag UPI, Cash, Forex, or custom reusable credit card labels across bills, stays & bulk scans, and filter Spend by card
• Watch live Daily Burn Rate & remaining budget/day pacing at a glance
• Export reimbursement-ready CSV spreadsheets or Itemized Expense Report PDFs (with category breakdowns, payment summaries & optional scanned-receipts appendix)

🗺️ WORLD MAP (5,333 AIRPORTS), MULTI-COUNTRY PICKER & INK STAMPS
• Search and tag one or more countries across 249 ISO countries on any trip
• Watch geodesic flight arcs connect 5,333 airports completely offline, filterable by year, while short <24h airport layovers stay separate as hollow Transit Hub rings
• Collect vintage country ink stamps and track airline loyalty miles inside Passport

📸 POLAROID MEMORIES, KEEPSAKE MAGAZINE PDFs & 1080p IG STUDIO
• Auto-match Polaroid memories to city stops using photo EXIF dates & GPS
• Craft 3-theme printable A4 Keepsake Magazine PDFs, 1080p 4:5 Feed collages, 9:16 Stories & 1-tap Family Postcards from the dedicated Studio tab — with Spend Shield automatically stripping every price and receipt

☁️ 100% OFFLINE-FIRST & PRIVATE GOOGLE DRIVE BACKUP
• Everything stays locally on your device in private SQLite storage — works even in airplane mode
• Optional backup saves directly to Google Drive's isolated hidden app folder (drive.appdata) with Auto Daily Backup, Wi-Fi-only full photo uploads, 1-tap Restore on a new phone, and instant Cloud Delete
```

### Store Settings & Contact Details

| Field | Value |
| :--- | :--- |
| **App category** | `Travel & Local` |
| **Tags (up to 5)** | `Travel`, `Trip planner`, `Travel journal`, `Expense tracker`, `Flight tracker` |
| **Email address** | `vg.life.apps@gmail.com` |
| **Website** | `https://gvrgowtham.github.io/wander-ledger/` |
| **Phone number** | *(Leave blank)* |
| **Marketing opt-out** | Optional (leave unchecked to allow Play Store featuring) |

### Store Graphics (All Ready in Google Drive `03 - Play Store Assets/`)

| Asset | File in `03 - Play Store Assets/` | Specs |
| :--- | :--- | :--- |
| **App Icon** | `play_store_icon_512.png` | `512 × 512` RGB PNG |
| **Feature Graphic** | `play_store_feature_graphic_1024x500.png` | `1024 × 500` RGB PNG |
| **Phone Screenshots (8)** | `Play Store Screenshots / 01_today_hub.png` … `08_dark_mode_drive.png` | `1080 × 1920` (9:16) RGB PNG |

---

## 3. Uploading Your Release Bundle (`.aab`) & App Signing

1. In Play Console, open **Test and release → Testing → Closed testing** (or **Production**) → **Manage track → Create new release**.
2. Upload **`WanderersLedger-v0.11.0-release.aab`** (`versionCode 42`, `versionName 0.11.0`) from Drive `01 - Releases/`.
3. **Never lose** `02 - Signing Keys/wanderledger-upload-key.jks` — every Play Store update uses this exact upload key.
4. Paste these **Release Notes (`<en-US>`)**:
```text
What's new in v0.11.0:
• Offline Travel Vault & Personal Travel Wallet: keep visas, passport copies, travel insurance, hotel vouchers & QR tickets offline inside Bookings and Passport
• Optional Biometric Lock (fingerprint, face, or device PIN) for sensitive Vault docs, with multi-page pinch-zoom viewer & 1-tap Copy Ref #
• Active Trip "Today / Up Next" Mode surfacing your next flight, today's stay with Google Maps & pinned Vault docs
• Full private Google Drive backup & restore for Travel Vault documents
```

---

## 4. App Content & Policy Declarations (Verified for `v0.11.0`)

Go to **Policy and programs → App content** and verify every section:

### 4.1 Privacy Policy
- **Privacy policy URL:** `https://gvrgowtham.github.io/wander-ledger/privacy.html`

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

### 4.6 Permissions Declared in `v0.11.0`
- `CAMERA` — Smart Magic Scan, Batch Shoot, and Polaroid memory capture.
- `READ_MEDIA_IMAGES` — Importing trip memories, receipts, and Vault documents, plus saving exported 1080p Studio collages.
- `USE_BIOMETRIC` / `USE_FINGERPRINT` — Optional native OS biometric/PIN prompt for user-locked Travel Vault documents (never reads or stores biometric data).
- `ACCESS_COARSE_LOCATION` / `ACCESS_FINE_LOCATION` (optional) — Tagging a Polaroid memory with your current city on user tap.
- `POST_NOTIFICATIONS` / `SCHEDULE_EXACT_ALARM` (optional) — Local offline flight check-in, departure, and hotel check-in reminders.

---

## 5. Data Safety Form (Verified Against `v0.11.0`)

> [!IMPORTANT]
> **Important Nuance for Optional Google Drive (`drive.appdata`) Backup:** All travel data stays locally on the user's phone by default. When a user optionally signs in with Google to back up to their own hidden Google Drive `drive.appdata` folder, Google Sign-In reads their basic Name & Email locally on-device and writes encrypted HTTPS backup files directly to the user's own Google Drive (never to any developer-owned server).
>
> Under Google Play's Data Safety definitions, data transferred directly from the device to the user's own personal cloud storage (Google Drive) without passing through a developer server is generally not considered "collected" by the developer — **however**, if you prefer the safest conservative declaration for optional Google Sign-In:
> - **Data encrypted in transit:** **Yes** (HTTPS / TLS to Google APIs & Frankfurter ECB rates)
> - **Account / Backup deletion URL:** `https://gvrgowtham.github.io/wander-ledger/privacy.html#account-deletion`
> - **Data shared with third parties:** **No**
> - **Independent security review (MASA):** **No**

---

## 6. Files Stored in Google Drive (`Wanderer's Ledger/`)

| Folder | Contents |
| :--- | :--- |
| `01 - Releases/` | `WanderersLedger-v0.11.0-release.aab` (`versionCode 42`, signed) & recent releases |
| `02 - Signing Keys/` | `wanderledger-upload-key.jks`, `keystore.properties`, `KEYSTORE-CREDENTIALS.txt` |
| `03 - Play Store Assets/` | `PLAY_CONSOLE_LAUNCH_PACK.md`, `privacy.html`, `play_store_icon_512.png`, `play_store_feature_graphic_1024x500.png`, `Play Store Screenshots/01_…08_.png` |
| `04 - Docs & Media/` | `Wanderers_Ledger_User_Manual_v0.11.0.pdf` (22 pages), `Wanderers_Ledger_Story_v0.11.0.mp4` (~75s vertical walkthrough) |
| `05 - Early Access/` | Early Access Google Form & sign-up responses sheet |
| `06 - Archive/` | Archived superseded manuals, videos, APKs/AABs, and `v0.5.0` Play Store graphics |
