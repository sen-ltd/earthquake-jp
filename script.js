import {
  buildFeedUrl,
  magnitudeToRadius,
  depthToColor,
  featureToRow,
  filterToJp,
  statsFromRows,
  formatRelativeJa,
} from "./quakes.js";

// Map config — centered on Japan, zoom 5 fits the whole archipelago at
// our 480-px canvas height.
const MAP_CENTER = [36.5, 138];
const MAP_ZOOM = 5;
const REFRESH_INTERVAL_MS = 5 * 60_000; // 5 min

// CartoDB Voyager Dark — light enough to read place names against the
// epicenter circles, dark enough to fit the page palette.
const TILE_URL = "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";
const TILE_ATTRIB =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

const els = {
  map: document.getElementById("map"),
  windowSelect: document.getElementById("window"),
  minMagSelect: document.getElementById("min-mag"),
  refreshBtn: document.getElementById("refresh"),
  status: document.getElementById("status"),
  nextRefresh: document.getElementById("next-refresh"),
  count: document.getElementById("stat-count"),
  max: document.getElementById("stat-max"),
  avg: document.getElementById("stat-avg"),
  recent: document.getElementById("stat-recent"),
};

const state = {
  map: null,
  layer: null,
  refreshTimer: null,
  countdownTimer: null,
  lastFetchAt: null,
};

function setupMap() {
  state.map = L.map("map", { zoomSnap: 0.5 }).setView(MAP_CENTER, MAP_ZOOM);
  L.tileLayer(TILE_URL, { attribution: TILE_ATTRIB, maxZoom: 9, minZoom: 3 }).addTo(state.map);
  state.layer = L.layerGroup().addTo(state.map);
}

function setStatus(state_, text) {
  els.status.className = `status ${state_}`;
  els.status.textContent = text;
}

async function fetchAndRender() {
  const hours = Number(els.windowSelect.value);
  const minMag = Number(els.minMagSelect.value);
  setStatus("loading", `USGS から取得中 (${hours}時間 × M≥${minMag}) …`);

  const url = buildFeedUrl(hours, minMag);
  try {
    const res = await fetch(url, { headers: { Accept: "application/geojson" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const rows = (json.features || [])
      .map(featureToRow)
      .filter(Boolean);
    const jp = filterToJp(rows);
    state.lastFetchAt = Date.now();
    renderMarkers(jp);
    renderStats(jp);
    setStatus("ready", `${jp.length} 件取得 (${new Date(state.lastFetchAt).toLocaleTimeString("ja-JP")} 時点)`);
  } catch (err) {
    console.error(err);
    setStatus("error", `取得失敗: ${err.message ?? err}`);
  }
}

function renderMarkers(rows) {
  state.layer.clearLayers();
  for (const r of rows) {
    const marker = L.circleMarker([r.lat, r.lon], {
      radius: magnitudeToRadius(r.mag),
      color: depthToColor(r.depth),
      fillColor: depthToColor(r.depth),
      fillOpacity: 0.55,
      weight: 1.5,
      opacity: 0.9,
    });
    marker.bindPopup(buildPopupHtml(r));
    marker.addTo(state.layer);
  }
}

function buildPopupHtml(r) {
  const t = new Date(r.time).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
  return `
    <b>M ${(r.mag ?? 0).toFixed(1)}</b> · 深さ ${Math.round(r.depth)} km<br>
    ${escapeHtml(r.place || "—")}<br>
    <span style="color:#9aa6b2">${escapeHtml(t)}</span><br>
    <a href="${escapeAttr(r.url)}" target="_blank" rel="noopener">USGS 詳細 →</a>
  `;
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
}

function escapeAttr(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

function renderStats(rows) {
  const s = statsFromRows(rows);
  els.count.textContent = `${s.count}`;
  els.max.textContent = s.maxMag != null ? `M ${s.maxMag.toFixed(1)}` : "—";
  els.avg.textContent = s.avgMag != null ? `M ${s.avgMag.toFixed(2)}` : "—";
  els.recent.textContent = formatRelativeJa(s.mostRecentTime);
}

function scheduleAutoRefresh() {
  if (state.refreshTimer) clearInterval(state.refreshTimer);
  state.refreshTimer = setInterval(fetchAndRender, REFRESH_INTERVAL_MS);
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.countdownTimer = setInterval(updateCountdown, 1000);
  updateCountdown();
}

function updateCountdown() {
  if (!state.lastFetchAt) {
    els.nextRefresh.textContent = "";
    return;
  }
  const remainingMs = state.lastFetchAt + REFRESH_INTERVAL_MS - Date.now();
  if (remainingMs <= 0) {
    els.nextRefresh.textContent = "更新中…";
    return;
  }
  const m = Math.floor(remainingMs / 60_000);
  const s = Math.floor((remainingMs / 1000) % 60);
  els.nextRefresh.textContent = `次回更新まで ${m}:${String(s).padStart(2, "0")}`;
}

function bind() {
  els.windowSelect.addEventListener("change", fetchAndRender);
  els.minMagSelect.addEventListener("change", fetchAndRender);
  els.refreshBtn.addEventListener("click", fetchAndRender);
}

setupMap();
bind();
fetchAndRender().then(scheduleAutoRefresh);
