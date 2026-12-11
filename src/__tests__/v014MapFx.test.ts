import { WORLD_COUNTRIES_SVG } from '../db/worldCountriesSvg';
import {
  convertCurrency,
  DEFAULT_USD_RATES,
  ECB_LIVE_CURRENCIES,
  isLiveEcbCurrency,
} from '../services/fxService';
import {
  applyZoomAtAnchor,
  clampViewport,
  computeBoundingViewport,
  FULL_WORLD_VIEWPORT,
  MAP_H,
  MAP_W,
  MAX_MAP_ZOOM,
  MIN_MAP_ZOOM,
  panViewport,
  projectLatLng,
} from '../services/mapViewport';

describe('World Map Offline Vector Dataset & Viewport Math', () => {
  test('bundled Natural Earth SVG dataset contains 170+ valid countries including FR, NO, IN, CH, JP', () => {
    expect(WORLD_COUNTRIES_SVG.length).toBeGreaterThanOrEqual(170);
    const byCode = new Map(WORLD_COUNTRIES_SVG.map((c) => [c.code, c]));

    for (const code of ['IN', 'FR', 'NO', 'CH', 'JP', 'US', 'GB', 'IT', 'AU', 'DE']) {
      const entry = byCode.get(code);
      expect(entry).toBeDefined();
      expect(entry?.d.startsWith('M')).toBe(true);
      expect(entry?.d.endsWith('Z')).toBe(true);
    }
    // Antarctica intentionally excluded so inhabited world fills the viewport
    expect(byCode.has('AQ')).toBe(false);
  });

  test('projectLatLng maps coordinates monotonically inside the 360x190 viewport', () => {
    const blr = projectLatLng(12.9716, 77.5946);
    const zurich = projectLatLng(47.3769, 8.5417);
    const tokyo = projectLatLng(35.6762, 139.6503);

    expect(blr.x).toBeGreaterThan(zurich.x);
    expect(tokyo.x).toBeGreaterThan(blr.x);
    expect(zurich.y).toBeLessThan(blr.y); // Further north -> smaller y
    expect(blr.x).toBeGreaterThanOrEqual(0);
    expect(blr.x).toBeLessThanOrEqual(MAP_W);
    expect(blr.y).toBeGreaterThanOrEqual(0);
    expect(blr.y).toBeLessThanOrEqual(MAP_H);
  });

  test('computeBoundingViewport zooms tightly on a domestic road trip (Bengaluru -> Coorg)', () => {
    const blr = projectLatLng(12.9716, 77.5946);
    const coorg = projectLatLng(12.4244, 75.7382);
    const vp = computeBoundingViewport([blr, coorg], {
      paddingRatio: 0.35,
      minSpanX: 26,
      maxZoom: 11,
    });

    // Should zoom in substantially so short road leg is clearly visible
    expect(vp.zoom).toBeGreaterThanOrEqual(8);
    expect(vp.zoom).toBeLessThanOrEqual(11);
    // Both points must remain comfortably inside the computed viewport
    expect(blr.x).toBeGreaterThan(vp.x);
    expect(blr.x).toBeLessThan(vp.x + vp.w);
    expect(coorg.x).toBeGreaterThan(vp.x);
    expect(coorg.x).toBeLessThan(vp.x + vp.w);
    expect(blr.y).toBeGreaterThan(vp.y);
    expect(blr.y).toBeLessThan(vp.y + vp.h);
  });

  test('computeBoundingViewport keeps full world when given empty list or antipodal points', () => {
    expect(computeBoundingViewport([])).toEqual(FULL_WORLD_VIEWPORT);

    const nyc = projectLatLng(40.7128, -74.006);
    const sydney = projectLatLng(-33.8688, 151.2093);
    const wide = computeBoundingViewport([nyc, sydney]);
    expect(wide.zoom).toBeLessThanOrEqual(1.4);
  });

  test('clampViewport, applyZoomAtAnchor, and panViewport never exceed map boundaries', () => {
    const zoomed = applyZoomAtAnchor(FULL_WORLD_VIEWPORT, 4, 0.7, 0.5);
    expect(zoomed.zoom).toBeCloseTo(4, 3);
    expect(zoomed.x).toBeGreaterThanOrEqual(0);
    expect(zoomed.x + zoomed.w).toBeLessThanOrEqual(MAP_W + 0.001);
    expect(zoomed.y).toBeGreaterThanOrEqual(0);
    expect(zoomed.y + zoomed.h).toBeLessThanOrEqual(MAP_H + 0.001);

    const pannedFar = panViewport(zoomed, 9999, -9999);
    expect(pannedFar.x + pannedFar.w).toBeCloseTo(MAP_W, 3);
    expect(pannedFar.y).toBeCloseTo(0, 3);

    const overZoom = clampViewport({ x: 10, y: 10, zoom: 99 });
    expect(overZoom.zoom).toBe(MAX_MAP_ZOOM);

    const underZoom = clampViewport({ x: 10, y: 10, zoom: 0.2 });
    expect(underZoom.zoom).toBe(MIN_MAP_ZOOM);
    expect(underZoom.x).toBe(0);
    expect(underZoom.y).toBe(0);
  });
});

describe('Pocket FX ECB Live vs Reference Metadata', () => {
  test('classifies ECB live currencies vs bundled reference currencies accurately', () => {
    expect(ECB_LIVE_CURRENCIES.size).toBeGreaterThanOrEqual(30);
    expect(isLiveEcbCurrency('INR')).toBe(true);
    expect(isLiveEcbCurrency('eur')).toBe(true);
    expect(isLiveEcbCurrency('CHF')).toBe(true);
    expect(isLiveEcbCurrency('USD')).toBe(true);

    // Non-ECB currencies still convert cleanly via bundled reference rates
    expect(isLiveEcbCurrency('AED')).toBe(false);
    expect(isLiveEcbCurrency('LKR')).toBe(false);
    expect(isLiveEcbCurrency('VND')).toBe(false);

    const conv = convertCurrency(100, 'AED', 'INR', DEFAULT_USD_RATES);
    expect(conv.converted).toBeGreaterThan(2000);
    expect(conv.rate).toBeGreaterThan(20);
  });
});
