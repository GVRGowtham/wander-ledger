/**
 * Offline vector world-map projection & interactive viewport math.
 * Coordinates match `src/db/worldCountriesSvg.ts` (360 x 190 equirectangular,
 * covering lat [-58, 82], lng [-180, 180]).
 */

export const MAP_W = 360;
export const MAP_H = 190;
export const MIN_MAP_ZOOM = 1;
export const MAX_MAP_ZOOM = 14;

export interface MapPoint {
  x: number;
  y: number;
}

export interface MapViewport {
  x: number;
  y: number;
  w: number;
  h: number;
  zoom: number;
}

export const FULL_WORLD_VIEWPORT: MapViewport = {
  x: 0,
  y: 0,
  w: MAP_W,
  h: MAP_H,
  zoom: 1,
};

/**
 * Projects geographic (lat, lng) into the 360x190 vector SVG coordinate system.
 */
export function projectLatLng(lat: number, lng: number): MapPoint {
  const clampedLng = Math.max(-180, Math.min(180, lng));
  const clampedLat = Math.max(-58, Math.min(82, lat));
  const x = 4 + ((clampedLng + 180) / 360) * 352;
  const y = 4 + ((82 - clampedLat) / 140) * 182;
  return { x, y };
}

/**
 * Clamps a viewport so zoom stays in [MIN_MAP_ZOOM, MAX_MAP_ZOOM] and
 * panning never drifts outside the [0..MAP_W, 0..MAP_H] world rectangle.
 */
export function clampViewport(vp: { x: number; y: number; zoom: number }): MapViewport {
  const zoom = Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, vp.zoom));
  const w = MAP_W / zoom;
  const h = MAP_H / zoom;
  const maxX = Math.max(0, MAP_W - w);
  const maxY = Math.max(0, MAP_H - h);
  const x = Math.max(0, Math.min(maxX, vp.x));
  const y = Math.max(0, Math.min(maxY, vp.y));
  return { x, y, w, h, zoom };
}

/**
 * Zooms the viewport around a normalized focal anchor (fx, fy in 0..1 of the visible frame).
 */
export function applyZoomAtAnchor(
  current: MapViewport,
  scaleFactor: number,
  anchorX = 0.5,
  anchorY = 0.5
): MapViewport {
  const nextZoom = Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, current.zoom * scaleFactor));
  const nextW = MAP_W / nextZoom;
  const nextH = MAP_H / nextZoom;
  const worldFocusX = current.x + current.w * anchorX;
  const worldFocusY = current.y + current.h * anchorY;
  return clampViewport({
    x: worldFocusX - nextW * anchorX,
    y: worldFocusY - nextH * anchorY,
    zoom: nextZoom,
  });
}

/**
 * Pans the current viewport by a delta measured in SVG viewBox units.
 */
export function panViewport(current: MapViewport, dxSvg: number, dySvg: number): MapViewport {
  return clampViewport({
    x: current.x + dxSvg,
    y: current.y + dySvg,
    zoom: current.zoom,
  });
}

/**
 * Computes a tightly framed viewport around a list of projected map points
 * (e.g., all pins & legs of a domestic road trip or a single selected trip).
 * Automatically caps zoom so tiny domestic drives still show recognizable country coastlines.
 */
export function computeBoundingViewport(
  points: MapPoint[],
  options?: { paddingRatio?: number; minSpanX?: number; maxZoom?: number }
): MapViewport {
  if (!points.length) return FULL_WORLD_VIEWPORT;

  const paddingRatio = options?.paddingRatio ?? 0.32;
  const minSpanX = options?.minSpanX ?? 34; // ~35 deg longitude (~India/region width)
  const maxZoom = Math.min(MAX_MAP_ZOOM, options?.maxZoom ?? 10);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const rawSpanX = Math.max(0, maxX - minX);
  const rawSpanY = Math.max(0, maxY - minY);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const paddedX = Math.max(minSpanX, rawSpanX * (1 + paddingRatio * 2));
  const paddedY = Math.max(minSpanX * (MAP_H / MAP_W), rawSpanY * (1 + paddingRatio * 2));

  const zoomX = MAP_W / paddedX;
  const zoomY = MAP_H / paddedY;
  const zoom = Math.max(MIN_MAP_ZOOM, Math.min(maxZoom, Math.min(zoomX, zoomY)));

  if (zoom <= 1.08) {
    return FULL_WORLD_VIEWPORT;
  }

  const w = MAP_W / zoom;
  const h = MAP_H / zoom;
  return clampViewport({
    x: centerX - w / 2,
    y: centerY - h / 2,
    zoom,
  });
}
