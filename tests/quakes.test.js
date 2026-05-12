import { test } from "node:test";
import assert from "node:assert/strict";

import {
  JP_BBOX,
  buildFeedUrl,
  magnitudeToRadius,
  depthToColor,
  featureToRow,
  filterToJp,
  filterByWindow,
  statsFromRows,
  formatRelativeJa,
} from "../quakes.js";

// Tiny synthetic USGS-style feature factory.
function feat({ id = "x", mag = 4, lon = 140, lat = 36, depth = 30, time = 1_700_000_000_000, place = "near Tokyo" }) {
  return {
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [lon, lat, depth] },
    properties: { mag, time, place, url: `https://example.org/${id}`, title: `M ${mag} - ${place}` },
  };
}

test("buildFeedUrl carries window + bbox + minmagnitude params", () => {
  const url = buildFeedUrl(24, 3.0, 1_700_000_000_000);
  assert.ok(url.startsWith("https://earthquake.usgs.gov/fdsnws/event/1/query?"));
  assert.ok(url.includes("format=geojson"));
  assert.ok(url.includes(`minlatitude=${JP_BBOX.minLat}`));
  assert.ok(url.includes(`maxlatitude=${JP_BBOX.maxLat}`));
  assert.ok(url.includes(`minlongitude=${JP_BBOX.minLon}`));
  assert.ok(url.includes(`maxlongitude=${JP_BBOX.maxLon}`));
  assert.ok(url.includes("minmagnitude=3"));
  assert.ok(url.includes("orderby=time"));
});

test("buildFeedUrl windows backwards from nowMs", () => {
  const now = Date.parse("2026-05-12T00:00:00Z");
  const url = buildFeedUrl(48, 2.5, now);
  // starttime = now - 48h, endtime = now
  const params = new URLSearchParams(url.split("?")[1]);
  assert.equal(params.get("endtime"), new Date(now).toISOString());
  assert.equal(params.get("starttime"), new Date(now - 48 * 3600_000).toISOString());
});

test("magnitudeToRadius grows linearly in magnitude (eye-readable, not energy-linear)", () => {
  const m3 = magnitudeToRadius(3);
  const m5 = magnitudeToRadius(5);
  const m7 = magnitudeToRadius(7);
  // 2-step magnitude gaps should produce roughly equal radius increments.
  assert.ok(m5 > m3);
  assert.ok(m7 > m5);
  assert.ok(Math.abs((m5 - m3) - (m7 - m5)) < 0.5);
});

test("magnitudeToRadius clamps the upper end so M9 doesn't blow out", () => {
  assert.equal(magnitudeToRadius(9), 38);
  assert.equal(magnitudeToRadius(11), 38); // out of band, still clamped
});

test("magnitudeToRadius has a minimum radius for tiny / null magnitudes", () => {
  assert.ok(magnitudeToRadius(0) >= 3);
  assert.equal(magnitudeToRadius(null), 4);
  assert.equal(magnitudeToRadius(-1), 4);
});

test("depthToColor returns warm hex for surface events", () => {
  // 0 km is the anchor point — exactly red.
  assert.equal(depthToColor(0).toLowerCase(), "#ef4444");
});

test("depthToColor returns cool hex for slab-depth events", () => {
  // 700 km anchor — deep blue.
  assert.equal(depthToColor(700).toLowerCase(), "#1e40af");
});

test("depthToColor interpolates between anchor stops", () => {
  // 15 km is halfway between 0 (red) and 30 (orange) → between the two.
  const c = depthToColor(15);
  assert.match(c, /^#[0-9a-f]{6}$/i);
  assert.notEqual(c.toLowerCase(), "#ef4444"); // not exactly red
  assert.notEqual(c.toLowerCase(), "#f97316"); // not exactly orange
});

test("depthToColor handles null / negative depth defensively", () => {
  assert.equal(depthToColor(null), "#999999");
  assert.equal(depthToColor(-1), "#999999");
});

test("featureToRow flattens USGS GeoJSON to {lat, lon, depth, mag, time, ...}", () => {
  const f = feat({ id: "us7000", mag: 5.4, lon: 140.5, lat: 35.6, depth: 45, time: 1_700_000_000_000 });
  const row = featureToRow(f);
  assert.equal(row.id, "us7000");
  assert.equal(row.lat, 35.6);
  assert.equal(row.lon, 140.5);
  assert.equal(row.depth, 45);
  assert.equal(row.mag, 5.4);
  assert.equal(row.time, 1_700_000_000_000);
});

test("featureToRow returns null for malformed input", () => {
  assert.equal(featureToRow(null), null);
  assert.equal(featureToRow({}), null);
});

test("filterToJp drops points outside the bbox", () => {
  const rows = [
    { lat: 36, lon: 140 },   // Japan
    { lat: 50, lon: 140 },   // Russia
    { lat: 36, lon: 100 },   // China
    { lat: 32, lon: 132 },   // Japan
    { lat: 24, lon: 122 },   // bbox corner (inclusive)
    { lat: 47, lon: 140 },   // just north of bbox
  ];
  const kept = filterToJp(rows);
  assert.equal(kept.length, 3);
  assert.ok(kept.every((r) => r.lat >= 24 && r.lat <= 46));
});

test("filterByWindow keeps only rows newer than (now - hours*3600s)", () => {
  const now = 1_700_000_000_000;
  const rows = [
    { time: now - 1 * 3600_000, id: "1h ago" },     // within 24h window
    { time: now - 23 * 3600_000, id: "23h ago" },   // within 24h window
    { time: now - 25 * 3600_000, id: "25h ago" },   // outside
    { time: null, id: "no time" },                  // dropped
  ];
  const kept = filterByWindow(rows, 24, now);
  assert.equal(kept.length, 2);
  assert.ok(kept.every((r) => r.id !== "25h ago"));
});

test("statsFromRows handles empty input", () => {
  const s = statsFromRows([]);
  assert.deepEqual(s, { count: 0, maxMag: null, avgMag: null, mostRecentTime: null });
});

test("statsFromRows tracks count, max magnitude, average, most-recent time", () => {
  const s = statsFromRows([
    { mag: 4, time: 100 },
    { mag: 5.5, time: 200 },
    { mag: 3, time: 50 },
  ]);
  assert.equal(s.count, 3);
  assert.equal(s.maxMag, 5.5);
  assert.ok(Math.abs(s.avgMag - (4 + 5.5 + 3) / 3) < 1e-9);
  assert.equal(s.mostRecentTime, 200);
});

test("formatRelativeJa uses 分前 / 時間前 / M/D HH:mm thresholds", () => {
  const now = Date.parse("2026-05-12T12:00:00Z");
  assert.equal(formatRelativeJa(now, now), "たった今");
  assert.equal(formatRelativeJa(now - 30 * 60_000, now), "30 分前");
  assert.equal(formatRelativeJa(now - 3 * 3600_000, now), "3 時間前");
  // > 24h falls through to absolute date format. Don't pin exact tz output;
  // just check the shape.
  const ancient = formatRelativeJa(now - 50 * 3600_000, now);
  assert.match(ancient, /^\d{1,2}\/\d{1,2} \d{1,2}:\d{2}$/);
});

test("formatRelativeJa handles future times and nulls", () => {
  assert.equal(formatRelativeJa(null), "—");
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeJa(now + 1000, now), "今");
});
