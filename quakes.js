// Pure helpers for earthquake-jp.
//
// All functions are DOM-free and Leaflet-free so that `node --test` can
// drive them with synthetic GeoJSON. The renderer in `script.js` is the
// only thing that talks to the map.

// USGS FDSN event service. CORS is enabled and there's no auth.
// Bounding box covers the Japanese archipelago + Sakhalin south + Taiwan.
//
// (Be a little wider than the EEZ — Japanese felt earthquakes routinely
// originate in the wider Pacific plate boundary, and "earthquakes near
// Japan" reads more naturally than "earthquakes inside Japan".)
export const JP_BBOX = {
  minLat: 24,
  maxLat: 46,
  minLon: 122,
  maxLon: 148,
};

// Build the FDSN query URL for `windowHours` of data >= `minMag`.
//
// `nowMs` is parameterised so tests are deterministic. In production the
// caller passes `Date.now()`.
export function buildFeedUrl(windowHours, minMag, nowMs = Date.now()) {
  const end = new Date(nowMs).toISOString();
  const start = new Date(nowMs - windowHours * 3600_000).toISOString();
  const params = new URLSearchParams({
    format: "geojson",
    starttime: start,
    endtime: end,
    minlatitude: String(JP_BBOX.minLat),
    maxlatitude: String(JP_BBOX.maxLat),
    minlongitude: String(JP_BBOX.minLon),
    maxlongitude: String(JP_BBOX.maxLon),
    minmagnitude: String(minMag),
    orderby: "time",
  });
  return `https://earthquake.usgs.gov/fdsnws/event/1/query?${params.toString()}`;
}

// Map an earthquake magnitude to a pixel radius for the map's circle marker.
//
// The Richter scale is base-10 logarithmic in *energy*, so a linear-in-
// magnitude radius is the right intuition: M7 should look meaningfully
// larger than M6 (a 32× energy difference), and M3 should still be visible.
// The piecewise multipliers below were tuned by eye for a typical
// 800×500 map zoom of Japan.
export function magnitudeToRadius(mag) {
  if (mag == null || mag < 0) return 4;
  // Linear-in-magnitude reads as "ten-times-larger earthquake → roughly
  // twice the disk" to the eye. Slope tuned so M1 → 3 px (minimum) and
  // M9 → 38 px (maximum), with M5 falling at ~20 px (sensible mid-size).
  // M9+ events are clamped at 38 px so a single great earthquake doesn't
  // swallow the visible map.
  const r = 3 + (mag - 1) * 4.4;
  if (r < 3) return 3;
  if (r > 38) return 38;
  return r;
}

// Map depth (kilometers) to a CSS color.
//
// Shallow events (≤30 km) are red — that's where the surface damage is.
// Mid-crustal (30-100 km) ramps through orange/yellow. Anything past
// ~100 km is in the subducting slab; we tint those cool to make the
// surface/deep distinction immediate on the map.
export function depthToColor(km) {
  if (km == null || km < 0) return "#999999";
  // Anchor points (km, color).
  const stops = [
    [0,   [0xef, 0x44, 0x44]], // red    — surface
    [30,  [0xf9, 0x73, 0x16]], // orange
    [70,  [0xea, 0xb3, 0x08]], // yellow
    [150, [0x10, 0xb9, 0x81]], // teal-green
    [300, [0x06, 0x6c, 0xb5]], // blue
    [700, [0x1e, 0x40, 0xaf]], // deep blue — slab depths
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [d0, c0] = stops[i];
    const [d1, c1] = stops[i + 1];
    if (km <= d1) {
      const t = (km - d0) / (d1 - d0);
      return rgbToHex(lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t));
    }
  }
  return rgbToHex(...stops[stops.length - 1][1]);
}

function lerp(a, b, t) {
  return Math.round(a + (b - a) * Math.max(0, Math.min(1, t)));
}
function rgbToHex(r, g, b) {
  const h = (n) => n.toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

// Convert a single USGS feature into a flat row for the renderer.
//
// USGS GeoJSON shape:
//   feature.geometry.coordinates = [lon, lat, depth_km]
//   feature.properties.mag, .time (ms), .place, .url, .title
export function featureToRow(feature) {
  if (!feature || !feature.geometry || !feature.properties) return null;
  const [lon, lat, depth] = feature.geometry.coordinates;
  const p = feature.properties;
  return {
    id: feature.id,
    lat,
    lon,
    depth,
    mag: p.mag,
    time: p.time,        // ms since epoch
    place: p.place,
    url: p.url,
    title: p.title,
  };
}

// Filter rows to JP_BBOX. USGS already filters server-side but we may
// also feed in unrelated test data, and we want a defensive check before
// rendering.
export function filterToJp(rows) {
  return rows.filter(
    (r) =>
      r.lat >= JP_BBOX.minLat &&
      r.lat <= JP_BBOX.maxLat &&
      r.lon >= JP_BBOX.minLon &&
      r.lon <= JP_BBOX.maxLon,
  );
}

// Filter rows newer than `(nowMs - windowHours*3600_000)`.
export function filterByWindow(rows, windowHours, nowMs = Date.now()) {
  const cutoff = nowMs - windowHours * 3600_000;
  return rows.filter((r) => r.time != null && r.time >= cutoff);
}

// Summary stats for the status bar.
export function statsFromRows(rows) {
  if (!rows.length) {
    return { count: 0, maxMag: null, avgMag: null, mostRecentTime: null };
  }
  let maxMag = -Infinity;
  let sumMag = 0;
  let nMag = 0;
  let mostRecentTime = -Infinity;
  for (const r of rows) {
    if (r.mag != null) {
      if (r.mag > maxMag) maxMag = r.mag;
      sumMag += r.mag;
      nMag++;
    }
    if (r.time != null && r.time > mostRecentTime) mostRecentTime = r.time;
  }
  return {
    count: rows.length,
    maxMag: nMag > 0 ? maxMag : null,
    avgMag: nMag > 0 ? sumMag / nMag : null,
    mostRecentTime: mostRecentTime === -Infinity ? null : mostRecentTime,
  };
}

// Format an absolute time (ms) as "N 分前" / "N 時間前" / "M/D HH:mm".
// `nowMs` parameterized for testability.
export function formatRelativeJa(ms, nowMs = Date.now()) {
  if (ms == null) return "—";
  const diffMs = nowMs - ms;
  if (diffMs < 0) return "今";
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "たった今";
  if (min < 60) return `${min} 分前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 時間前`;
  const d = new Date(ms);
  const mm = d.getMonth() + 1;
  const dd = d.getDate();
  const h = d.getHours();
  const mn = d.getMinutes().toString().padStart(2, "0");
  return `${mm}/${dd} ${h}:${mn}`;
}
