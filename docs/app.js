/* ==========================================================================
   Wanderer's Ledger — Landing Page Interactions & Native Google Form Bridge
   ========================================================================== */

/**
 * NATIVE GOOGLE FORMS CONFIGURATION
 * To connect submissions directly to your Google Sheet (zero Google Forms UI shown):
 * 1. Create a Google Form with 4 short-answer / choice questions:
 *    - Name
 *    - Platform
 *    - Email
 *    - Next Trip (Optional)
 * 2. Click "..." -> "Get pre-filled link", fill dummy values, click "Get link",
 *    and paste your formId + entry.* IDs below (or share that pre-filled link
 *    with your assistant to wire it automatically!).
 */
const EARLY_ACCESS_CONFIG = {
  googleFormActionUrl:
    'https://docs.google.com/forms/d/e/1FAIpQLSf_QZIpEWylUvMiYgYxoQDLhAvUT3KAf_-ESg9zzr5MLxcyFQ/formResponse',
  fields: {
    name: 'entry.1775615350',
    platform: 'entry.1531470188',
    email: 'entry.1111102350',
    nextTrip: 'entry.1035916571',
  },
  fallbackMailto: 'vg.life.apps@gmail.com',
};

/* --------------------------------------------------------------------------
   1. Mobile Navigation Toggle
   -------------------------------------------------------------------------- */
(function initNav() {
  const toggle = document.getElementById('menu-toggle');
  const nav = document.getElementById('primary-nav');
  if (!toggle || !nav) return;

  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(open));
  });

  nav.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      nav.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
    });
  });
})();

/* --------------------------------------------------------------------------
   2. Hero Vertical Story Video Overlay Control
   -------------------------------------------------------------------------- */
(function initHeroVideo() {
  const video = document.getElementById('story-video');
  const playBtn = document.getElementById('video-play-btn');
  if (!video || !playBtn) return;

  playBtn.addEventListener('click', () => {
    video.controls = true;
    playBtn.classList.add('is-hidden');
    video.play().catch(() => {
      playBtn.classList.remove('is-hidden');
    });
  });

  video.addEventListener('play', () => {
    video.controls = true;
    playBtn.classList.add('is-hidden');
  });

  video.addEventListener('ended', () => {
    playBtn.classList.remove('is-hidden');
  });
})();

/* --------------------------------------------------------------------------
   3. Interactive Feature Explorer (9 Chapters)
   -------------------------------------------------------------------------- */
(function initFeatureTabs() {
  const FEATURES = {
    ask: {
      img: 'assets/screen-ask-ai.webp',
      alt: "Wanderer's Ledger Ask My Ledger 2.0 comparing Masinagudi vs Coorg trips and confirming an expense right in chat",
      heading: 'Compare trips, check plans & log bills — right inside on-device AI chat.',
      summary:
        'Ask My Ledger 2.0 pairs 11 local ledger tools with on-device Gemini Nano 4 (plus an instant deterministic offline engine on every phone) so you can compare trips side by side, check packing lists or road mileage, convert Pocket FX, and log new items without leaving chat.',
      points: [
        [
          'Side-by-Side Trip Comparisons & 11 Local Tools',
          'Ask "Compare Masinagudi against Coorg spends", "What’s left to pack?", "What was my mileage?", or "Does my passport expire soon?" — grounded directly in your SQLite ledger with zero cloud uploads.',
        ],
        [
          'Chat Actions with Safe Confirm & Instant Undo',
          'Type "Add ₹450 coffee at Rasta Cafe on UPI" to see an inline Confirm Expense card before saving, or say "Add Abbey Falls to Day 2" and "Add power bank to packing" for instant-save with 1-tap Undo.',
        ],
        [
          '100% Private On-Device Processing',
          'Powered by Android AICore (Gemini Nano 4) right on your phone with instant deterministic fallback — your travel history, Vault metadata, and receipts never leave your device.',
        ],
      ],
    },
    map: {
      img: 'assets/screen-map.webp',
      alt: "Wanderer's Ledger Offline Vector Scratch-Map with glowing visited countries, Flights & Road Trips filters, and Masinagudi route strip",
      heading: 'Offline Vector Scratch-Map — watch your real world glow.',
      summary:
        'Built from offline Natural Earth 110m vector geometry (174 countries, zero map tiles or internet required). Pinch, pan, filter between Flights and Road Trips, auto-focus any domestic drive or international hop, and collect vintage Passport ink stamps.',
      points: [
        [
          'Pinch/Pan Zoom & Flights vs. Road Trips Auto-Focus',
          'Zoom deep into local weekend road trips or pan across continents, tap any trip pill or Route Legs Strip card to auto-frame it, and inspect every leg with crisp vector precision.',
        ],
        [
          'Strict Visited Country Accuracy Across Every Mode',
          'Only countries you truly visited across flights, trains, buses, ferries, and car trips light up in warm amber — while short <24h airport layovers stay separate as hollow Transit Hub rings.',
        ],
        [
          '5,333 Airports, Multi-Country Picker & Vintage Ink Stamps',
          'Search and tag one or more countries across 249 ISO countries on any trip, filter by year, and collect tactile country stamps in your Digital Passport.',
        ],
      ],
    },
    plan: {
      img: 'assets/screen-plan.webp',
      alt: "Wanderer's Ledger Plan tab showing Smart Packing templates, grouped checklist, and Day-wise Places to Visit",
      heading: 'Places to Visit & Smart Packing — right inside every trip.',
      summary:
        'A dedicated 4th Plan tab inside every trip keeps your Day-wise itinerary wishlist and categorized packing checklist together offline, with context-aware Google Maps links and reusable packing templates.',
      points: [
        [
          'Day-Wise Places to Visit with Context-Aware Maps',
          'Organize spots by day (or Unassigned), check them off as you explore, and launch Google Maps automatically enriched with that day’s hotel city, stop, and trip country so generic names resolve to the right spot.',
        ],
        [
          'Smart Packing Templates & Custom Saves',
          'Load curated checklists (Beach, Cold Weather, Road Trip, International, Weekend) in one tap, save your own custom templates, and filter by All, To Pack, or Packed.',
        ],
        [
          'Clean Bulk Controls — Uncheck All or Clear List',
          'Reset checkmarks before a repeat getaway with Uncheck All, or wipe an accidentally loaded template in a single confirmed Clear List tap.',
        ],
      ],
    },
    vault: {
      img: 'assets/screen-widget.webp',
      alt: "Wanderer's Ledger Android 4x2 Home Screen Travel Companion Widget showing Today Mode, Quick Add, and Travel Vault shortcuts",
      heading: 'Offline Travel Vault, Today Mode & Android 4×2 Home Widget.',
      summary:
        'Keep visas, passports, and QR tickets locked offline in your Travel Vault, scroll cleanly through your active trip Today Mode briefing, and glance at your live journey right from your Android Home Screen.',
      points: [
        [
          'Native Android 4×2 Home Screen Travel Widget',
          'Shows your live trip day, next flight or hotel, and 1-tap ⚡ Quick Add and 🔐 Travel Vault launch buttons right on your launcher — reading strictly from local device storage.',
        ],
        [
          'Trip Travel Vault & Personal Travel Vault',
          'Jump straight to trip visas and vouchers from Bookings with the 🔐 Travel Vault shortcut bar, while evergreen IDs (Passport, Global Insurance, License) stay organized inside Passport & Vault.',
        ],
        [
          'Optional Biometric Lock & Multi-Page Pinch-Zoom Viewer',
          'Everyday tickets open in one tap; protect sensitive IDs and visas with native fingerprint, face, or device PIN unlock, 1-tap Copy Ref #, and expiry alerts.',
        ],
      ],
    },
    spend: {
      img: 'assets/screen-spend.webp',
      alt: "Wanderer's Ledger Spend tab with Pocket FX, Split Bill My Share, Export Report, Road Trip Telemetry, and clean Bills & Receipts",
      heading: 'Multi-currency spend, Split Bill (My Share), Road Telemetry & Pocket FX.',
      summary:
        'Track expenses across all 44 Home Currencies with Daily Burn Rate pacing, offline Split Bill (My Share), a currency-smart Pocket FX converter, km/L or MPG Road Trip Telemetry, and 1-tap CSV & Expense Report PDFs.',
      points: [
        [
          'Offline Split Bill (My Share) & Currency-Smart Pocket FX',
          'Split shared group meals or stays offline (÷2, ÷3, ÷4, or custom) so your ledger logs only your share while keeping the full bill reference — plus Pocket FX with currency-scaled quick chips & ECB freshness bar.',
        ],
        [
          'Road Trip Telemetry (Odometer, Fuel, km/L or MPG & Cost)',
          'Log start/end odometer readings, fuel liters or gallons, and fuel/toll receipts on Self-Drive or Rental cars to see automatic trip distance, mileage (km/L or MPG), and running cost per km/mi.',
        ],
        [
          'Itemized Expense Reports, Cards & Pinch-Zoom Bills',
          'Tag UPI, Cash, Forex, or custom credit cards, inspect any receipt with 2-finger pinch zoom, and export reimbursement-ready Expense Report PDFs or CSV spreadsheets in one tap.',
        ],
      ],
    },
    scan: {
      img: 'assets/screen-bulk-scan.webp',
      alt: "Wanderer's Ledger Bulk Bill Scanner review queue with EXIF photo date, 90-degree rotate, duplicate guard, and 1-tap category apply",
      heading: 'One multi-leg PDF or twenty meal bills — scanned 100% offline.',
      summary:
        'Forward airline e-tickets, hotel vouchers, visas, or up to 20 receipt photos straight from Gmail, WhatsApp, or Photos — powered by on-device ML Kit OCR with auto-crop framing and zero server uploads.',
      points: [
        [
          'Smart Magic Scan & 1-Tap Travel Vault Filing',
          'Splits multi-city flight PDFs into chronological legs with one combined Spend entry, detects Visas and Insurance automatically, and files any booking PDF to your Travel Vault in one tap.',
        ],
        [
          '20-Bill Bulk Scanner (Batch Shoot, Gallery & Share Sheet)',
          'Snap receipts back-to-back while OCR runs in the background, or share up to 20 bill photos from Gallery — with EXIF photo date fallback, duplicate guard, and batch category/card apply.',
        ],
        [
          'Precision Scan Frame, 90° Rotate & On-Device AI Clean',
          'A dimmed border crops out stapled neighbor bills automatically, 1-tap 90° rotate fixes sideways receipts on the spot, and optional Gemini Nano cleans messy thermal bills — marked 🔒 100% Offline.',
        ],
      ],
    },
    wrapped: {
      img: 'assets/screen-wrapped.webp',
      alt: "Wanderer's Ledger spend-free Wanderer's Wrapped 1080x1920 story slide preview in Studio",
      heading: "Spend-free Wanderer's Wrapped, Keepsake Magazines & IG Studio.",
      summary:
        'Browse every trip and year from the dedicated Studio tab to export spend-free 1080×1920 Wanderer’s Wrapped slides, 3-theme printable A4 Keepsake Magazine PDFs, 4:5 collages, and 1-tap Family Postcards.',
      points: [
        [
          "Wanderer's Wrapped — Share All 4 Year-in-Review Slides",
          'Generate crisp 1080×1920 vertical story cards celebrating your year’s flights, road-trip kilometers, countries explored, and favorite Polaroids — with Spend Shield stripping every price.',
        ],
        [
          '3-Theme Printable A4 Keepsake Magazine PDFs',
          'Switch between Magazine, Art Book, and Passport folios with drag-and-zoom cover framing that prints cleanly even if you browse the app in Midnight Dark Mode.',
        ],
        [
          '1080p Instagram Studio & 1-Tap Family Postcards',
          'Build 4:5 Feed collages, 9:16 Stories, and WhatsApp-ready Family Postcards paired with spend-free captions generated 100% offline.',
        ],
      ],
    },
    bookings: {
      img: 'assets/screen-bookings.webp',
      alt: "Wanderer's Ledger chronological Bookings timeline with flight local timezones, overnight +1d badge, layover pill, stays, and Trip Travel Vault",
      heading: 'Every flight, train, road trip, stay & Vault paper in one timeline.',
      summary:
        'See your journey unfold chronologically with flight local timezones, overnight +1d badges, connecting layover durations, full train/bus/ferry timetables, editable car telemetry, and a 1-tap 🔐 Travel Vault jump bar.',
      points: [
        [
          'Flight Timezones, Overnight +1d Badges & Layover Pills',
          'See local origin/destination UTC offsets, red-eye +1d/+2d arrival badges, and automatic connection layover pills (with tight-connection alerts) between sequential flights.',
        ],
        [
          'True Multi-Modal Parity (Rail, Bus, Ferry & Car)',
          'Log flights, trains, buses, ferries with departure & arrival times, plus rental or self-drive cars with odometer & km/L or MPG telemetry — all synced with Spend and Scratch-Map.',
        ],
        [
          'Trip Travel Vault Jump Bar & 1-Tap Google Maps',
          'Jump straight to pinned visas, vouchers, and QR tickets at the bottom of Bookings and launch turn-by-turn Google Maps from any stay card or scrollable Today Mode.',
        ],
      ],
    },
    drive: {
      img: 'assets/screen-passport.webp',
      alt: "Wanderer's Ledger 2-tab Passport screen showing Loyalty Programs with 1-tap Copy #, Personal Travel Vault, and Settings & Google Drive Backup",
      heading: '2-Tab Passport, Loyalty Programs & Private Google Drive Backup.',
      summary:
        'Passport cleanly separates your Passport & Vault (ink stamps, Loyalty Programs with 1-tap Copy #, and Personal Travel Vault) from Settings & Backup (all 44 Home Currencies, theme, and isolated Google Drive sync).',
      points: [
        [
          'Loyalty Program Vault with 1-Tap Copy #',
          'Track Airline, Hotel, Rail, and Card frequent-traveler numbers, elite tiers, and points balances — with a 1-tap Copy # button for fast check-in and booking forms.',
        ],
        [
          'Full Travelogue, Plan & Vault Sync in Your Own Drive',
          'Uses only Google Drive’s isolated hidden app folder (drive.appdata) with Auto Daily Backup and Wi-Fi-only full photo uploads — never seeing your other Drive files.',
        ],
        [
          'All 44 Home Currencies, 1-Tap Restore & Cloud Delete',
          'Pick any of 44 home currencies with locale auto-detect, restore your entire travelogue on a new phone in one tap, or erase your Drive backup anytime inside Settings & Backup.',
        ],
      ],
    },
  };

  const tabs = document.querySelectorAll('.feature-tab');
  const img = document.getElementById('feature-screen-img');
  const heading = document.getElementById('feature-heading');
  const summary = document.getElementById('feature-summary');
  const pointsEl = document.getElementById('feature-points');
  if (!tabs.length || !img || !heading || !summary || !pointsEl) return;

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const key = tab.getAttribute('data-feature');
      const data = key ? FEATURES[key] : null;
      if (!data) return;

      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });

      img.style.opacity = '0.35';
      setTimeout(() => {
        img.src = data.img;
        img.alt = data.alt;
        img.style.opacity = '1';
      }, 110);

      heading.textContent = data.heading;
      summary.textContent = data.summary;
      pointsEl.innerHTML = data.points
        .map(
          ([title, desc], idx) => `
          <li>
            <span class="pt-num">0${idx + 1}</span>
            <div>
              <strong>${title}</strong>
              <span>${desc}</span>
            </div>
          </li>`
        )
        .join('');
    });
  });
})();

/* --------------------------------------------------------------------------
   3b. Interactive Light / Midnight Dark Mode Showcase (Idea A)
   -------------------------------------------------------------------------- */
(function initAppearanceShowcase() {
  const card = document.getElementById('appearance-showcase');
  const btns = document.querySelectorAll('.mode-switch-btn');
  const img = document.getElementById('appearance-phone-img');
  const caption = document.getElementById('appearance-caption');
  if (!card || !btns.length || !img) return;

  const MODES = {
    light: {
      src: 'assets/screen-trips.webp',
      alt: "Wanderer's Ledger Trips Hub in Sunlit Light Mode",
      caption: 'SUNLIT LIGHT MODE · CRISP IN DAYLIGHT',
    },
    dark: {
      src: 'assets/screen-trips-dark.webp',
      alt: "Wanderer's Ledger Trips Hub in Midnight Dark Mode",
      caption: 'MIDNIGHT DARK MODE · EASY ON YOUR EYES AT NIGHT',
    },
  };

  btns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-mode') === 'light' ? 'light' : 'dark';
      const data = MODES[mode];
      card.setAttribute('data-mode', mode);

      btns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });

      img.style.opacity = '0.35';
      setTimeout(() => {
        img.src = data.src;
        img.alt = data.alt;
        img.style.opacity = '1';
      }, 110);

      if (caption) caption.textContent = data.caption;
    });
  });
})();

/* --------------------------------------------------------------------------
   4. Interactive Instagram Studio (Format Switcher + Illustrated Scenes)
   -------------------------------------------------------------------------- */
(function initInstagramStudio() {
  const card = document.getElementById('ig-card');
  const fmtBtns = document.querySelectorAll('.format-btn');
  const sceneBtns = document.querySelectorAll('.scene-btn');
  const heroImg = document.getElementById('ig-hero-img');
  const subImg = document.getElementById('ig-sub-img');
  const subCaption = document.getElementById('ig-sub-caption');
  const stampPill = document.getElementById('ig-stamp-pill');
  const collageStamp = document.getElementById('ig-collage-stamp');
  const collageRoute = document.getElementById('ig-collage-route');
  const routeTag = document.getElementById('ig-route-tag');
  const titleEl = document.getElementById('ig-title');
  const statsLeft = document.getElementById('ig-stats-left');
  const statsRight = document.getElementById('ig-stats-right');
  const captionText = document.getElementById('studio-caption-text');
  const specRatio = document.getElementById('studio-spec-ratio');
  const copyBtn = document.getElementById('copy-caption-btn');

  if (!card || !fmtBtns.length || !sceneBtns.length) return;

  const FORMAT_SPECS = {
    story: '1080×1920 · 9:16 Story PNG',
    collage: '1080×1350 · 4:5 Feed Collage PNG',
    stamp: '1080×1350 · 4:5 Passport Card PNG',
  };

  const SCENES = {
    alps: {
      heroImg: 'assets/scene-alps.svg',
      heroAlt: 'Illustrated Swiss Alps red scenic train crossing stone viaduct over turquoise lake',
      subImg: 'assets/scene-alps-2.svg',
      subAlt: 'Illustrated Alpine cable car over wildflower meadow',
      subCaption: 'Mt. Pilatus · Sep 15',
      stamp: 'ADMITTED · SWITZERLAND',
      shortRoute: 'BOM → ZRH → LUCERNE',
      routeTag: 'SEP 12 – SEP 21 · BOM → ZRH → LUCERNE',
      title: 'Swiss Alps Autumn',
      statsLeft: '14,680 KM · 2 COUNTRIES',
      statsRight: '6 MEMORIES',
      caption:
        "From boarding gates to alpine train windows — 9 sunlit days winding through Zurich, Lake Lucerne, and the peaks beyond.\n\nRoute: Mumbai → Zurich → Lucerne → Munich\n14,680 km logged · 2 new passport stamps · 6 favorite frames.\n\nLogged offline with Wanderer's Ledger.\n#SwissAlps #TravelJournal #WanderersLedger",
    },
    kyoto: {
      heroImg: 'assets/scene-kyoto.svg',
      heroAlt: 'Illustrated Kyoto vermilion torii gate, pagoda, paper lanterns, and autumn maple trees',
      subImg: 'assets/scene-kyoto-2.svg',
      subAlt: 'Illustrated Shinkansen bullet train passing snow-capped Mount Fuji',
      subCaption: 'Shinkansen · Nov 06',
      stamp: 'ADMITTED · JAPAN',
      shortRoute: 'BLR → HND → KYOTO',
      routeTag: 'NOV 02 – NOV 11 · BLR → HND → KYOTO',
      title: 'Kyoto Lanterns',
      statsLeft: '13,240 KM · 1 COUNTRY',
      statsRight: '12 MEMORIES',
      caption:
        "Quiet stone pathways, glowing paper lanterns, and crimson maples at twilight — nine unhurried days between Tokyo and Kyoto.\n\nRoute: Bengaluru → Tokyo → Kyoto → Osaka\n13,240 km logged · 1 new passport stamp · 12 favorite frames.\n\nLogged offline with Wanderer's Ledger.\n#KyotoAutumn #JapanTravel #WanderersLedger",
    },
    amalfi: {
      heroImg: 'assets/scene-amalfi.svg',
      heroAlt: 'Illustrated Amalfi Coast pastel cliffside villas, lemon branches, and white sailboat on turquoise sea',
      subImg: 'assets/scene-amalfi-2.svg',
      subAlt: 'Illustrated vintage red scooter and striped umbrellas along a sunlit Mediterranean terrace',
      subCaption: 'Positano · Jun 19',
      stamp: 'ADMITTED · ITALY',
      shortRoute: 'DEL → FCO → AMALFI',
      routeTag: 'JUN 16 – JUN 23 · DEL → FCO → AMALFI',
      title: 'Amalfi Sunsets',
      statsLeft: '12,110 KM · 1 COUNTRY',
      statsRight: '9 MEMORIES',
      caption:
        "Lemon groves above the cliffs, coastal ferries, and slow Mediterranean evenings — a week of warm sea breeze along the Amalfi Coast.\n\nRoute: New Delhi → Rome → Naples → Positano\n12,110 km logged · 1 new passport stamp · 9 favorite frames.\n\nLogged offline with Wanderer's Ledger.\n#AmalfiCoast #ItalyDiaries #WanderersLedger",
    },
  };

  fmtBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const fmt = btn.getAttribute('data-studio-format') || 'story';
      card.setAttribute('data-format', fmt);
      fmtBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      if (specRatio) specRatio.textContent = FORMAT_SPECS[fmt] || FORMAT_SPECS.story;
    });
  });

  sceneBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-studio-scene') || 'alps';
      const s = SCENES[key] || SCENES.alps;

      sceneBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });

      if (heroImg) {
        heroImg.src = s.heroImg;
        heroImg.alt = s.heroAlt;
      }
      if (subImg) {
        subImg.src = s.subImg;
        subImg.alt = s.subAlt;
      }
      if (subCaption) subCaption.textContent = s.subCaption;
      if (stampPill) stampPill.textContent = s.stamp;
      if (collageStamp) collageStamp.textContent = s.stamp;
      if (collageRoute) collageRoute.textContent = s.shortRoute;
      if (routeTag) routeTag.textContent = s.routeTag;
      if (titleEl) titleEl.textContent = s.title;
      if (statsLeft) statsLeft.textContent = s.statsLeft;
      if (statsRight) statsRight.textContent = s.statsRight;
      if (captionText) captionText.textContent = s.caption;
      if (copyBtn) copyBtn.textContent = 'Copy Sample Caption';
    });
  });

  if (copyBtn && captionText) {
    copyBtn.addEventListener('click', async () => {
      const text = captionText.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = 'Copied to Clipboard ✓';
      } catch {
        copyBtn.textContent = 'Caption Ready ✓';
      }
      setTimeout(() => {
        copyBtn.textContent = 'Copy Sample Caption';
      }, 2200);
    });
  }
})();

/* --------------------------------------------------------------------------
   5. Native Early Access Form -> Silent Google Forms POST
   -------------------------------------------------------------------------- */
(function initEarlyAccessForm() {
  const form = document.getElementById('early-access-form');
  const errorEl = document.getElementById('ea-error');
  const submitBtn = document.getElementById('ea-submit-btn');
  const successBox = document.getElementById('ea-success');
  const successMsg = document.getElementById('ea-success-msg');
  const emailLabel = document.getElementById('ea-email-label');
  const emailHint = document.getElementById('ea-email-hint');
  const emailInput = document.getElementById('ea-email');
  if (!form || !errorEl || !submitBtn || !successBox) return;

  // Dynamically tailor email helper copy for Android Play Store vs iOS TestFlight
  form.querySelectorAll('input[name="platform"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const isIos = radio.value.toLowerCase().includes('ios');
      if (emailLabel) {
        emailLabel.textContent = isIos ? 'Apple ID / Email Address' : 'Google Play Email Address';
      }
      if (emailHint) {
        emailHint.textContent = isIos
          ? "Watch your inbox — you'll be first to receive a TestFlight invite when iOS takes off."
          : 'Enter your Google Play Gmail so we can unlock your private Play Store access.';
      }
      if (emailInput) {
        emailInput.placeholder = isIos ? 'you@icloud.com' : 'you@gmail.com';
      }
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.classList.remove('is-visible');
    errorEl.textContent = '';

    const name = (document.getElementById('ea-name')?.value || '').trim();
    const email = (emailInput?.value || '').trim();
    const platform =
      form.querySelector('input[name="platform"]:checked')?.value || 'Android';
    const nextTrip = (document.getElementById('ea-trip')?.value || '').trim();

    if (name.length < 2) {
      errorEl.textContent = 'Please enter your name so we know who to invite.';
      errorEl.classList.add('is-visible');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errorEl.textContent = 'Please enter a valid email address.';
      errorEl.classList.add('is-visible');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Issuing your pass...';

    try {
      if (EARLY_ACCESS_CONFIG.googleFormActionUrl) {
        const body = new URLSearchParams();
        body.append(EARLY_ACCESS_CONFIG.fields.name, name);
        body.append(EARLY_ACCESS_CONFIG.fields.platform, platform);
        body.append(EARLY_ACCESS_CONFIG.fields.email, email);
        if (EARLY_ACCESS_CONFIG.fields.nextTrip) {
          body.append(EARLY_ACCESS_CONFIG.fields.nextTrip, nextTrip || '—');
        }

        // Silent no-cors POST straight into Google Forms -> lands cleanly in your Google Sheet
        await fetch(EARLY_ACCESS_CONFIG.googleFormActionUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
          body: body.toString(),
        });
      } else {
        // Fallback if Google Form URL has not been pasted yet: opens pre-filled email cleanly
        const subject = encodeURIComponent(`Wanderer's Ledger Early Access — ${name}`);
        const mailBody = encodeURIComponent(
          `Hi! I'd love early access to Wanderer's Ledger.\n\nName: ${name}\nPlatform: ${platform}\nEmail: ${email}\nNext Trip: ${nextTrip || 'TBD'}\n`
        );
        window.location.href = `mailto:${EARLY_ACCESS_CONFIG.fallbackMailto}?subject=${subject}&body=${mailBody}`;
      }

      form.style.display = 'none';
      if (successMsg) {
        const isIos = platform.toLowerCase().includes('ios');
        successMsg.textContent = isIos
          ? `You're on the founding iOS list, ${name}! Watch ${email} — you'll be first to receive a TestFlight invite when iOS takes off.`
          : `You're in, ${name}! We're unlocking early access for ${email} — watch your inbox for your private Google Play invite and be among the first travelers inside.`;
      }
      successBox.classList.add('is-visible');
    } catch {
      errorEl.textContent = 'Something went wrong while sending — please try again in a moment.';
      errorEl.classList.add('is-visible');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Request Early Access';
    }
  });
})();

/* --------------------------------------------------------------------------
   6. Accessible FAQ Accordion
   -------------------------------------------------------------------------- */
(function initFaq() {
  const items = document.querySelectorAll('.faq-item');
  items.forEach((item) => {
    const btn = item.querySelector('.faq-trigger');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const willOpen = !item.classList.contains('is-open');
      items.forEach((other) => {
        other.classList.remove('is-open');
        const ob = other.querySelector('.faq-trigger');
        if (ob) ob.setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        item.classList.add('is-open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });
})();
