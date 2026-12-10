const GEOJSON_URL = "./geojson/kabkot_bivariate_2025.geojson";

const colorMatrix = [
  { povertyClass: 3, label: "Tinggi" },
  { povertyClass: 2, label: "Sedang" },
  { povertyClass: 1, label: "Rendah" },
];

const waterClasses = [1, 2, 3];

const colors = {
  P1W1: "#f2f2f2",
  P1W2: "#bcdff1",
  P1W3: "#4f97c8",
  P2W1: "#f2b6b6",
  P2W2: "#b79acb",
  P2W3: "#466db1",
  P3W1: "#c93434",
  P3W2: "#8b3f83",
  P3W3: "#2f348f",
};

const state = {
  features: [],
  bounds: null,
  activeCode: null,
  filters: {
    province: "",
    kabkot: "",
    bivariate: "",
    poverty: "",
    water: "",
  },
  scatterOutliers: "exclude",
  outlierBounds: null,
};

const svg = document.querySelector("#mapSvg");
const statusEl = document.querySelector("#mapStatus");
const tooltip = document.querySelector("#tooltip");
const filters = {
  province: document.querySelector("#filterProvince"),
  kabkot: document.querySelector("#filterKabkot"),
  bivariate: document.querySelector("#filterBivariate"),
  poverty: document.querySelector("#filterPoverty"),
  water: document.querySelector("#filterWater"),
};
const scatterOutliers = document.querySelector("#scatterOutliers");

function fmtNumber(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "-";
  return Number(value).toLocaleString("id-ID", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtInteger(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "-";
  return Number(value).toLocaleString("id-ID");
}

function hasActiveFilters() {
  return Object.values(state.filters).some(Boolean);
}

function featureMatches(feature) {
  const p = feature.properties;
  return (
    (!state.filters.province || p.nama_provinsi === state.filters.province) &&
    (!state.filters.kabkot || p.kode_kabkot === state.filters.kabkot) &&
    (!state.filters.bivariate || p.bivariate_code === state.filters.bivariate) &&
    (!state.filters.poverty || p.kategori_kemiskinan === state.filters.poverty) &&
    (!state.filters.water || p.kategori_akses_air_bersih === state.filters.water)
  );
}

function filteredFeatures() {
  return state.features.filter(featureMatches);
}

function uniqueSorted(items) {
  return [...new Set(items.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "id"));
}

function quantile(values, q) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function getIqrBounds(values) {
  const q1 = quantile(values, 0.25);
  const q3 = quantile(values, 0.75);
  const iqr = q3 - q1;
  return {
    lower: q1 - 1.5 * iqr,
    upper: q3 + 1.5 * iqr,
  };
}

function computeOutlierBounds(features) {
  const p0 = features.map((feature) => Number(feature.properties.p0));
  const water = features.map((feature) => Number(feature.properties.akses_air_bersih_pct));
  return {
    p0: getIqrBounds(p0),
    water: getIqrBounds(water),
  };
}

function isScatterOutlier(feature) {
  if (!state.outlierBounds) return false;
  const p = feature.properties;
  const p0 = Number(p.p0);
  const water = Number(p.akses_air_bersih_pct);
  return (
    p0 < state.outlierBounds.p0.lower ||
    p0 > state.outlierBounds.p0.upper ||
    water < state.outlierBounds.water.lower ||
    water > state.outlierBounds.water.upper
  );
}

function setSelectOptions(select, options, firstLabel, getValue = (value) => value, getLabel = (value) => value) {
  const current = select.value;
  select.innerHTML = `<option value="">${firstLabel}</option>`;
  options.forEach((option) => {
    const element = document.createElement("option");
    element.value = getValue(option);
    element.textContent = getLabel(option);
    select.appendChild(element);
  });
  select.value = [...select.options].some((option) => option.value === current) ? current : "";
}

function eachCoordinate(geometry, callback) {
  const walk = (coords) => {
    if (typeof coords[0] === "number") {
      callback(coords[0], coords[1]);
      return;
    }
    coords.forEach(walk);
  };
  walk(geometry.coordinates);
}

function getBounds(features) {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  features.forEach((feature) => {
    eachCoordinate(feature.geometry, (x, y) => {
      bounds.minX = Math.min(bounds.minX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.maxY = Math.max(bounds.maxY, y);
    });
  });
  return bounds;
}

function projector(width, height, bounds) {
  const padding = 26;
  const dataWidth = bounds.maxX - bounds.minX;
  const dataHeight = bounds.maxY - bounds.minY;
  const scale = Math.min((width - padding * 2) / dataWidth, (height - padding * 2) / dataHeight);
  const offsetX = (width - dataWidth * scale) / 2;
  const offsetY = (height - dataHeight * scale) / 2;

  return ([x, y]) => [
    offsetX + (x - bounds.minX) * scale,
    height - (offsetY + (y - bounds.minY) * scale),
  ];
}

function ringToPath(ring, project) {
  return ring
    .map((point, index) => {
      const [x, y] = project(point);
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ") + " Z";
}

function geometryToPath(geometry, project) {
  if (geometry.type === "Polygon") {
    return geometry.coordinates.map((ring) => ringToPath(ring, project)).join(" ");
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates
      .flatMap((polygon) => polygon.map((ring) => ringToPath(ring, project)))
      .join(" ");
  }
  return "";
}

function showTooltip(event, feature) {
  const p = feature.properties;
  tooltip.innerHTML = `
    <strong>${p.nama_kabkot}</strong>
    <span>${p.kode_kabkot} · ${p.nama_provinsi}</span>
    <span>${p.kategori_bivariate}</span>
    <span>P0: ${fmtNumber(p.p0)} · Akses PDAM: ${fmtNumber(p.akses_air_bersih_pct)}%</span>
    <span>RT pengguna PDAM: ${fmtInteger(p.jumlah_rt_pdam)}</span>
  `;
  tooltip.hidden = false;
  const x = Math.min(event.clientX + 14, window.innerWidth - tooltip.offsetWidth - 12);
  const y = Math.min(event.clientY + 14, window.innerHeight - tooltip.offsetHeight - 12);
  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${y}px`;
}

function hideTooltip() {
  tooltip.hidden = true;
}

function renderMap() {
  const rect = svg.getBoundingClientRect();
  const width = Math.max(rect.width, 640);
  const height = Math.max(rect.height, 520);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.innerHTML = "";

  const project = projector(width, height, state.bounds);
  const fragment = document.createDocumentFragment();
  const activeFilters = hasActiveFilters();

  state.features.forEach((feature) => {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const p = feature.properties;
    const code = p.bivariate_code;
    path.setAttribute("d", geometryToPath(feature.geometry, project));
    path.setAttribute("fill", p.color_hex || colors[code] || "#d7e0e8");
    path.setAttribute("data-code", code);
    path.classList.add("map-region");
    const matched = featureMatches(feature);
    if (activeFilters && !matched) path.classList.add("dimmed");
    if (activeFilters && matched) path.classList.add("selected-category");

    path.addEventListener("mouseenter", (event) => {
      state.activeCode = p.kode_kabkot;
      path.classList.add("active");
      showTooltip(event, feature);
    });
    path.addEventListener("mousemove", (event) => showTooltip(event, feature));
    path.addEventListener("mouseleave", () => {
      state.activeCode = null;
      path.classList.remove("active");
      hideTooltip();
    });
    path.addEventListener("click", () => {
      state.filters.kabkot = p.kode_kabkot;
      filters.kabkot.value = p.kode_kabkot;
      updateDashboard();
    });

    fragment.appendChild(path);
  });

  svg.appendChild(fragment);
}

function renderLegend() {
  const legend = document.querySelector("#legendGrid");
  legend.innerHTML = "";
  colorMatrix.forEach((row) => {
    const label = document.createElement("div");
    label.className = "legend-label";
    label.textContent = row.label;
    legend.appendChild(label);

    waterClasses.forEach((waterClass) => {
      const code = `P${row.povertyClass}W${waterClass}`;
      const cell = document.createElement("button");
      cell.className = "legend-cell";
      cell.type = "button";
      cell.style.background = colors[code];
      cell.title = code;
      cell.setAttribute("aria-label", code);
      cell.addEventListener("click", () => {
        state.filters.bivariate = state.filters.bivariate === code ? "" : code;
        filters.bivariate.value = state.filters.bivariate;
        updateDashboard();
      });
      legend.appendChild(cell);
    });
  });
}

function renderSummary(features) {
  const props = features.map((feature) => feature.properties);
  const avg = (key) => props.length ? props.reduce((sum, p) => sum + Number(p[key] || 0), 0) / props.length : 0;
  const counts = props.reduce((acc, p) => {
    acc[p.bivariate_code] = (acc[p.bivariate_code] || 0) + 1;
    return acc;
  }, {});
  const topCode = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "-";

  document.querySelector("#totalKabkot").textContent = fmtInteger(props.length);
  document.querySelector("#avgP0").textContent = props.length ? `${fmtNumber(avg("p0"))}%` : "-";
  document.querySelector("#avgWater").textContent = props.length ? `${fmtNumber(avg("akses_air_bersih_pct"))}%` : "-";
  document.querySelector("#topCategory").textContent = `${topCode} (${counts[topCode] || 0})`;
}

function renderFilters() {
  const provinces = uniqueSorted(state.features.map((feature) => feature.properties.nama_provinsi));
  setSelectOptions(filters.province, provinces, "Semua provinsi");

  const kabkotPool = state.features
    .filter((feature) => !state.filters.province || feature.properties.nama_provinsi === state.filters.province)
    .map((feature) => feature.properties)
    .sort((a, b) => a.nama_kabkot.localeCompare(b.nama_kabkot, "id"));
  setSelectOptions(filters.kabkot, kabkotPool, "Semua kabupaten/kota", (p) => p.kode_kabkot, (p) => p.nama_kabkot);

  const bivariates = Object.entries(colors).map(([code]) => {
    const feature = state.features.find((item) => item.properties.bivariate_code === code);
    return { code, label: feature?.properties.kategori_bivariate || code };
  });
  setSelectOptions(filters.bivariate, bivariates, "Semua kategori", (item) => item.code, (item) => `${item.code} · ${item.label}`);

  const poverty = ["Kemiskinan rendah", "Kemiskinan sedang", "Kemiskinan tinggi"];
  const water = ["Akses air bersih rendah", "Akses air bersih sedang", "Akses air bersih tinggi"];
  setSelectOptions(filters.poverty, poverty, "Semua kategori");
  setSelectOptions(filters.water, water, "Semua kategori");
}

function renderLegendActive() {
  document.querySelectorAll(".legend-cell").forEach((cell) => {
    cell.classList.toggle("active", cell.title === state.filters.bivariate);
  });
}

function renderCategoryChart(features) {
  const chart = document.querySelector("#categoryChart");
  const rect = chart.getBoundingClientRect();
  const width = Math.max(rect.width, 360);
  const height = Math.max(rect.height, 188);
  chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
  chart.innerHTML = "";

  const margin = { top: 8, right: 12, bottom: 26, left: 28 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const codes = Object.keys(colors);
  const counts = Object.fromEntries(codes.map((code) => [code, 0]));
  features.forEach((feature) => counts[feature.properties.bivariate_code] += 1);
  const max = Math.max(1, ...Object.values(counts));
  const gap = 7;
  const barW = (innerW - gap * (codes.length - 1)) / codes.length;

  codes.forEach((code, i) => {
    const value = counts[code];
    const barH = (value / max) * innerH;
    const x = margin.left + i * (barW + gap);
    const y = margin.top + innerH - barH;
    chart.insertAdjacentHTML("beforeend", `
      <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="3" fill="${colors[code]}" stroke="rgba(31,43,55,.22)" />
      <text class="bar-label" x="${x + barW / 2}" y="${Math.max(12, y - 4)}" text-anchor="middle">${value}</text>
      <text class="axis-text" x="${x + barW / 2}" y="${height - 7}" text-anchor="middle">${code}</text>
    `);
  });
  document.querySelector("#barChartNote").textContent = `${features.length} wilayah terfilter`;
}

function renderScatterChart(features) {
  const chart = document.querySelector("#scatterChart");
  const rect = chart.getBoundingClientRect();
  const width = Math.max(rect.width, 360);
  const height = Math.max(rect.height, 188);
  chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
  chart.innerHTML = "";

  const margin = { top: 10, right: 14, bottom: 28, left: 38 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const shouldIncludeOutliers = state.scatterOutliers === "include";
  const plotUniverse = state.features.filter((feature) => shouldIncludeOutliers || !isScatterOutlier(feature));
  const plotFeatures = features.filter((feature) => shouldIncludeOutliers || !isScatterOutlier(feature));
  const hiddenOutliers = features.length - plotFeatures.length;
  const allProps = plotUniverse.map((feature) => feature.properties);
  const maxX = Math.max(1, ...allProps.map((p) => Number(p.akses_air_bersih_pct || 0)));
  const maxY = Math.max(1, ...allProps.map((p) => Number(p.p0 || 0)));
  const xScale = (value) => margin.left + (Number(value || 0) / maxX) * innerW;
  const yScale = (value) => margin.top + innerH - (Number(value || 0) / maxY) * innerH;

  [0, 0.5, 1].forEach((tick) => {
    const y = margin.top + innerH - tick * innerH;
    chart.insertAdjacentHTML("beforeend", `<line class="chart-grid-line" x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}" />`);
  });
  chart.insertAdjacentHTML("beforeend", `
    <text class="axis-text" x="${margin.left}" y="${height - 7}">Akses air bersih</text>
    <text class="axis-text" x="4" y="${margin.top + 10}">P0</text>
  `);

  const active = new Set(plotFeatures.map((feature) => feature.properties.kode_kabkot));
  plotUniverse.forEach((feature) => {
    const p = feature.properties;
    const matched = active.has(p.kode_kabkot);
    const outlier = isScatterOutlier(feature);
    chart.insertAdjacentHTML("beforeend", `
      <circle class="scatter-point" cx="${xScale(p.akses_air_bersih_pct)}" cy="${yScale(p.p0)}" r="${outlier ? 5 : matched ? 4 : 2.2}" fill="${p.color_hex}" opacity="${matched ? 0.92 : 0.12}" stroke-dasharray="${outlier ? "2 2" : "0"}" />
    `);
  });
  document.querySelector("#scatterNote").textContent = shouldIncludeOutliers
    ? "termasuk pencilan"
    : `${hiddenOutliers} pencilan disembunyikan`;
}

function updateDashboard() {
  renderFilters();
  renderLegendActive();
  const features = filteredFeatures();
  renderSummary(features);
  renderMap();
  renderCategoryChart(features);
  renderScatterChart(features);
  statusEl.textContent = `${features.length} dari ${state.features.length} kab/kota`;
}

async function init() {
  renderLegend();
  const response = await fetch(GEOJSON_URL);
  if (!response.ok) throw new Error(`GeoJSON gagal dimuat: ${response.status}`);
  const geojson = await response.json();
  state.features = geojson.features;
  state.bounds = getBounds(state.features);
  state.outlierBounds = computeOutlierBounds(state.features);
  updateDashboard();
}

document.querySelector("#resetView").addEventListener("click", () => {
  Object.keys(state.filters).forEach((key) => state.filters[key] = "");
  updateDashboard();
});

document.querySelector("#clearFilters").addEventListener("click", () => {
  Object.keys(state.filters).forEach((key) => state.filters[key] = "");
  updateDashboard();
});

scatterOutliers.addEventListener("change", () => {
  state.scatterOutliers = scatterOutliers.value;
  updateDashboard();
});

Object.entries(filters).forEach(([key, select]) => {
  select.addEventListener("change", () => {
    state.filters[key] = select.value;
    if (key === "province") state.filters.kabkot = "";
    updateDashboard();
  });
});

window.addEventListener("resize", () => {
  if (state.features.length) updateDashboard();
});

init().catch((error) => {
  statusEl.textContent = error.message;
  statusEl.style.color = "#c93434";
});
