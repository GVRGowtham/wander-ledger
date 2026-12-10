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
    vault: {
      img: 'assets/screen-bookings.webp',
      alt: "Wanderer's Ledger Offline Travel Vault and Active Trip Today Mode",
      heading: "Visas, passports & today's plan — ready at borders in airplane mode.",
      summary:
        'Keep every critical travel document offline in your Trip Travel Vault or evergreen Personal Travel Wallet — with optional fingerprint/PIN protection and an automatic "Today / Up Next" briefing whenever a trip is live or departing within 48 hours.',
      points: [
        [
          'Trip Vault & Personal Travel Wallet',
          'Store trip-specific Schengen visas, hotel vouchers, and museum QR tickets inside Bookings, while keeping your Passport copy, Travel Insurance, and License evergreen in Passport.',
        ],
        [
          'Optional Biometric Lock & Multi-Page Zoom Viewer',
          'Regular tickets open in one tap; protect sensitive IDs and visas with native fingerprint, face, or device PIN unlock — with crisp pinch-to-zoom, 1-tap Copy Ref #, and private Drive backup.',
        ],
        [
          'Active Trip "Today / Up Next" Mode',
          'Automatically surfaces your next flight (with PNR, seat & gate), today’s hotel with 1-tap Google Maps, and pinned Vault doc chips right on your Trips Hub and Trip Detail screen.',
        ],
      ],
    },
    ask: {
      img: 'assets/screen-trips-dark.webp',
      alt: "Wanderer's Ledger Ask My Ledger conversational on-device AI and Quick Add",
      heading: 'Chat privately with your entire travel ledger — 100% on-device.',
      summary:
        'Ask natural questions about any trip, booking, card spend, or category with follow-up memory powered by on-device Gemini Nano on supported Android devices (plus instant offline search on every phone) — or type a quick expense like "Coffee 350 UPI".',
      points: [
        [
          'Conversational Q&A with Follow-Up Context',
          'Ask "How much did I spend on hotels in Japan?" or "What did I pay on my Infinia card?" and follow up naturally — with full visibility into flights, stays, transports, expenses & memories.',
        ],
        [
          'Natural-Language Quick Add (⚡ Quick)',
          'Type "Taxi 18 EUR cash yesterday" or "Blue Tokai 450 UPI" from Trips Hub or Trip Spend and watch merchant, amount, currency, category, date, and payment method fill in automatically.',
        ],
        [
          '100% Private On-Device Processing',
          'Powered by Android AICore (Gemini Nano) right on your phone with instant deterministic fallback — your travel history and bills never leave your device.',
        ],
      ],
    },
    scan: {
      img: 'assets/screen-scan.webp',
      alt: "Wanderer's Ledger Smart Magic Scan multi-leg review screen",
      heading: 'Share one PDF. Every leg & Vault doc falls into place.',
      summary:
        'Forward multi-page airline e-tickets, hotel vouchers, visas, travel insurance, or restaurant receipts straight from Gmail or WhatsApp — with auto-cropped Precision Scan framing, 1-tap 90° rotation, and automatic Travel Vault filing.',
      points: [
        [
          'Multi-City Flights & 1-Tap Save to Travel Vault',
          'Splits 4-flight itineraries into chronological flights with one combined Spend entry, auto-detects Visas/Insurance/Passports as Vault Docs, and lets you save any booking PDF to your Travel Vault in one tap.',
        ],
        [
          'Precision Scan Frame, 90° Rotate & On-Device AI Clean',
          'A dimmed border crops out stapled neighbor bills automatically, 1-tap 90° rotation fixes sideways receipts on the spot, and optional on-device Gemini Nano cleans up tricky thermal bills.',
        ],
        [
          'One-Tap Amount & Smart Trip Currency Picker',
          'Switch between labeled totals like Final vs. Net or Base Fare vs. Grand Total in one tap, with smart trip-currency fallback and live search across 44 currencies.',
        ],
      ],
    },
    bulk: {
      img: 'assets/screen-bulk-scan.webp',
      alt: "Wanderer's Ledger Bulk Bill Scanner review queue showing 4 receipts with EXIF photo date, duplicate guard, and 1-tap category apply",
      heading: 'Came home with a stack of bills? Scan 20 in under a minute.',
      summary:
        'Snap receipts back-to-back in Batch Shoot mode while offline OCR reads in the background, pick up to 20 bill photos from your Gallery, or share a stack straight from Photos — complete with 90° rotate, payment method tagging, and 1-tap save.',
      points: [
        [
          'Batch Camera Shoot, Gallery & Share Sheet (Up to 20 Bills)',
          'Keep shooting without leaving the camera or share up to 20 bill photos from Photos at once. Choosing 2–3 photos lets you pick Separate Bills or Pages of 1 Booking in one tap.',
        ],
        [
          'Photo Date Fallback, Rotate & Smart Duplicate Guard',
          'Falls back to the photo’s original capture date on faded thermal bills, lets you rotate sideways receipts or run on-device AI Clean per bill, and flags duplicates already logged.',
        ],
        [
          'Auto Categories + Batch Payment Method Tagging',
          'Every receipt gets its own auto-detected category and payment hint, with optional 1-tap Apply Category or Payment Method across the entire batch.',
        ],
      ],
    },
    drive: {
      img: 'assets/screen-passport.webp',
      alt: "Wanderer's Ledger Passport screen showing Private Google Drive Backup and Personal Travel Wallet",
      heading: 'Completely private to you — stored only in your own Drive.',
      summary:
        'Your trips, Travel Vault PDFs, expenses, custom cards, and photos stay strictly yours and never pass through our servers. Optional personal backups save directly from your phone into Google Drive’s private hidden app folder.',
      points: [
        [
          'Full Vault & Travelogue Sync in Your Own Drive',
          'Uses only Google Drive’s isolated hidden app folder — backing up every trip, Vault document page, receipt, custom payment card, and photo without ever seeing your other Drive files.',
        ],
        [
          'Auto Daily Backup & Wi-Fi-Only Full Photos',
          'Enable quiet daily background backups while keeping full photo uploads on Wi-Fi only so roaming cellular data stays safe.',
        ],
        [
          '1-Tap Restore & Instant Cloud Delete',
          'Restore your entire travelogue, Travel Vault, and photos on a new phone in one tap, or tap Delete Cloud Backup inside Passport to erase your Drive copy immediately.',
        ],
      ],
    },
    passport: {
      img: 'assets/screen-map.webp',
      alt: "Wanderer's Ledger World Map with year filters, flight paths, and transit hubs",
      heading: 'Real ink stamps, Multi-Country Picker & Personal Travel Wallet.',
      summary:
        'Your World Map draws sweeping flight paths across 5,333 airports and 249 countries completely offline, while your Digital Passport collects vintage ink stamps and holds your evergreen Personal Travel Wallet.',
      points: [
        [
          '5,333 Airports, 249 Countries & Multi-Country Picker',
          'Search and tag one or more countries on any trip with strict ISO-249 validation, while your World Map filters cleanly by year with quick trip summaries.',
        ],
        [
          'Short Layovers Stay Separate',
          'Airside airport connections under 24 hours appear as hollow Transit Hub rings without inflating your visited country count.',
        ],
        [
          'Personal Travel Wallet & Offline Alerts',
          'Keep your Passport copy, Global Travel Insurance, and Driver’s License right inside Passport with optional biometric lock, alongside Light/Dark mode and offline flight reminders.',
        ],
      ],
    },
    spend: {
      img: 'assets/screen-spend.webp',
      alt: "Wanderer's Ledger multi-currency spend ledger with daily burn rate, payment methods, and export reports",
      heading: 'Multi-currency spend, daily pacing & reimbursement-ready reports.',
      summary:
        'Track meals, stays, and transit across 44 currencies with Natural-Language Quick Add, reusable payment cards (UPI, Cash, Forex & custom cards), Daily Burn Rate pacing, and 1-tap CSV & Itemized Expense Report PDF exports.',
      points: [
        [
          'Daily Burn Rate & Payment Method Filtering',
          'See your live daily spend average and remaining budget per day at a glance, tag UPI, Cash, Forex, or custom credit cards on any bill or stay, and filter Spend by card.',
        ],
        [
          'Itemized Expense Report PDF & CSV Export',
          'Export Excel/Sheets-ready CSVs or clean, reimbursement-ready Expense Report PDFs with category totals, payment summaries, and an optional scanned-receipts appendix.',
        ],
        [
          'Pinch-Zoomable Bill Viewer & Date-Locked Rates',
          'Inspect any receipt with smooth 2-finger pinch zoom and edit any entry anytime, while prepaid bookings lock to payment-date ECB rates and Pay Later hotels track live rates until check-in.',
        ],
      ],
    },
    bookings: {
      img: 'assets/screen-bookings.webp',
      alt: "Wanderer's Ledger chronological Bookings timeline with Trip Travel Vault and Google Maps",
      heading: 'Every flight, train, stay & Vault paper in one timeline.',
      summary:
        'See your entire journey unfold chronologically from departure to return — with date-aware connecting flights, editable trip stops, trains, cars, and stays, one-click Google Maps navigation, and your Trip Travel Vault right underneath.',
      points: [
        [
          'Smart Connecting Flights & Multi-Date Stopovers',
          'Connecting layovers stay neatly grouped (BOM → ZRH via DXB), and round trips passing through the same hub on different dates keep each stopover separate.',
        ],
        [
          'Editable Bookings + Trip Travel Vault',
          'Tap any Trip Stop, train, bus, car, or hotel card to adjust details with instant Spend sync — and keep visas, hotel vouchers, and QR tickets offline right inside the Bookings tab.',
        ],
        [
          'One-Click Google Maps Navigation',
          'Tap Maps on any stay card or inside Active Trip Today Mode to launch turn-by-turn Google Maps directions instantly.',
        ],
      ],
    },
    studio: {
      img: 'assets/screen-studio.webp',
      alt: "Wanderer's Ledger dedicated Studio tab with IG Studio, Keepsake PDF Book, and Postcard actions",
      heading: 'One dedicated Studio tab for every spend-free keepsake.',
      summary:
        'Browse every trip from the dedicated Studio tab and craft a printable 3-theme A4 Keepsake Magazine PDF, a 1080p Instagram collage or Story, or a 1-tap Family Postcard — 100% offline with zero prices ever shown.',
      points: [
        [
          '3-Theme Printable A4 Keepsake Books',
          'Switch between Magazine, Art Book, and Passport folios with drag-and-zoom cover framing that prints exactly as previewed.',
        ],
        [
          '1080p Instagram Studio & Spend-Free Captions',
          'Build 4:5 Feed collages, 9:16 Stories, and Carousels paired with offline captions that never mention fares or budgets.',
        ],
        [
          '1-Tap Family Postcards',
          'Share crisp route & photo postcards straight to WhatsApp or Messages in a single tap — guaranteed receipt-free.',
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
