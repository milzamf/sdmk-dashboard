const GEOJSON_URL = "./geojson/kabkot_bivariate_2025.geojson";
const RB_DATA_URL = "./data/rb-tematik-2025.json";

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
  originalFeatures: [],
  rbData: {},
  waterMode: 'pdam',
  waterCutoffs: [],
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
const waterIndicator = document.querySelector("#waterIndicator");

function waterLabel() {
  return state.waterMode === "layak" ? "Akses air minum layak" : "Akses PDAM";
}

function applyWaterIndicator() {
  const label = waterLabel();
  state.features = state.waterMode === "pdam" ? state.originalFeatures : state.originalFeatures.map((feature) => {
    const p = feature.properties;
    const value = state.rbData[p.kode_kabkot]?.airMinumLayak ?? null;
    const [low, high] = state.waterCutoffs;
    const waterClass = value === null ? null : value <= low ? 1 : value <= high ? 2 : 3;
    const code = waterClass === null ? null : `P${p.poverty_class}W${waterClass}`;
    const category = waterClass === null ? null : `${label} ${["rendah", "sedang", "tinggi"][waterClass - 1]}`;
    return {
      ...feature,
      properties: {
        ...p,
        akses_air_bersih_pct: value,
        kategori_akses_air_bersih: category,
        kategori_bivariate: code ? `${p.kategori_kemiskinan} | ${category}` : "Data air minum layak tidak tersedia",
        bivariate_code: code,
        color_hex: colors[code],
      },
    };
  });
  state.outlierBounds = computeOutlierBounds(state.features);
  document.querySelector("#waterLegendTitle").textContent = label;
  document.querySelector("#waterFilterLabel").textContent = `Kategori ${label.toLowerCase()}`;
  document.querySelector("#averageWaterLabel").textContent = `Rata-rata ${label.toLowerCase()}`;
  document.querySelector("#scatterTitle").textContent = `P0 vs ${label}`;
  document.querySelector("#legendNote").textContent = state.waterMode === "layak"
    ? `Batas kelas air minum layak memakai tertil nasional (${fmtNumber(state.waterCutoffs[0])}% dan ${fmtNumber(state.waterCutoffs[1])}%). Abu-abu berarti data tidak tersedia.`
    : "Merah lebih pekat berarti P0 lebih tinggi. Biru lebih pekat berarti akses PDAM lebih tinggi.";
  updateDashboard();
}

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
  const water = features.map((feature) => feature.properties.akses_air_bersih_pct);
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
  const rate = p.akses_air_bersih_pct === null ? "data tidak tersedia" : `${fmtNumber(p.akses_air_bersih_pct)}%`;
  const fields = [
    ["strong", p.nama_kabkot],
    ["span", `${p.kode_kabkot} · ${p.nama_provinsi}`],
    ["span", p.kategori_bivariate],
    ["span", `P0: ${fmtNumber(p.p0)}% · ${waterLabel()}: ${rate}`],
    ["span", `RT pengguna PDAM (data awal): ${fmtInteger(p.jumlah_rt_pdam)}`],
  ];
  tooltip.replaceChildren(...fields.map(([tag, value]) => {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
  }));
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
    path.setAttribute("data-code", code || "");
    path.setAttribute("data-region", p.kode_kabkot);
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
      if (activeFilters && !matched) return;
      hideTooltip();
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
  const avg = (key) => {
    const values = props.map((p) => p[key]).filter(Number.isFinite);
    return values.length ? `${fmtNumber(values.reduce((sum, value) => sum + value, 0) / values.length)}%` : "–";
  };
  const counts = Object.fromEntries(Object.keys(colors).map((code) => [code, 0]));
  props.forEach((p) => {
    if (p.bivariate_code) counts[p.bivariate_code] += 1;
  });
  const [topCode, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];

  document.querySelector("#totalKabkot").textContent = fmtInteger(props.length);
  document.querySelector("#avgP0").textContent = avg("p0");
  document.querySelector("#avgWater").textContent = avg("akses_air_bersih_pct");
  document.querySelector("#topCategory").textContent = count ? `${topCode} (${count})` : "–";
}

function renderRbDetails(features) {
  const title = document.querySelector("#rbTitle");
  const list = document.querySelector("#rbDetails");
  const status = document.querySelector("#rbStatus");
  list.replaceChildren();
  if (!Object.keys(state.rbData).length) {
    status.textContent = "Data RB Tematik gagal dimuat.";
    return;
  }
  const rows = features.map(({ properties }) => state.rbData[properties.kode_kabkot]).filter(Boolean);
  const covered = rows.filter((row) => row.pelanggan);
  const waterCoverage = rows.filter((row) => Number.isFinite(row.airMinumLayak)).length;
  const selected = features.length === 1 ? features[0].properties : null;
  title.textContent = selected ? `RB Tematik 2025 · ${selected.nama_kabkot}` : "RB Tematik 2025";
  status.textContent = covered.length === features.length
    ? `Pelanggan dan indikator kemiskinan tersedia untuk ${covered.length} wilayah. Air minum layak tersedia untuk ${waterCoverage} wilayah.`
    : `Pelanggan dan indikator kemiskinan tersedia untuk ${covered.length} dari ${features.length} wilayah. Air minum layak tersedia untuk ${waterCoverage} wilayah.`;
  const add = (label, value) => {
    const item = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    item.append(term, description);
    list.append(item);
  };
  if (covered.length) {
    for (const key of ["Total", "Rumah tangga", "Sosial", "IP", "Niaga", "Industri", "Khusus", "Lainnya"]) {
      const values = covered.map((row) => row.pelanggan[key]).filter(Number.isFinite);
      add(`Pelanggan PDAM · ${key}`, values.length ? fmtInteger(values.reduce((sum, value) => sum + value, 0)) : "–");
    }
    add("Penduduk miskin (ribu jiwa)", fmtNumber(covered.reduce((sum, row) => sum + row.pendudukMiskinRibu, 0), 3));
    if (selected) {
      const [rb] = covered;
      add("Persentase penduduk miskin (P0)", `${fmtNumber(rb.p0)}%`);
      add("Indeks kedalaman kemiskinan (P1)", fmtNumber(rb.p1, 3));
      add("Indeks keparahan kemiskinan (P2)", fmtNumber(rb.p2, 3));
      add("Garis kemiskinan (Rp/kapita/bulan)", fmtInteger(rb.garisKemiskinan));
    }
  }
  if (selected) {
    const value = rows[0]?.airMinumLayak;
    add("Akses air minum layak", Number.isFinite(value) ? `${fmtNumber(value)}%` : "–");
  }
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
  const water = state.waterMode === "pdam"
    ? ["Akses air bersih rendah", "Akses air bersih sedang", "Akses air bersih tinggi"]
    : ["rendah", "sedang", "tinggi"].map((level) => `${waterLabel()} ${level}`);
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
  features.forEach(({ properties }) => {
    if (properties.bivariate_code) counts[properties.bivariate_code] += 1;
  });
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
  const categorized = Object.values(counts).reduce((sum, value) => sum + value, 0);
  document.querySelector("#barChartNote").textContent = `${categorized} dari ${features.length} wilayah punya kategori`;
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
  const hasData = ({ properties }) => Number.isFinite(properties.akses_air_bersih_pct) && Number.isFinite(properties.p0);
  const canPlot = (feature) => hasData(feature) && (shouldIncludeOutliers || !isScatterOutlier(feature));
  const plotUniverse = state.features.filter(canPlot);
  const plotFeatures = features.filter(canPlot);
  const hiddenOutliers = features.filter(hasData).length - plotFeatures.length;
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
    <text class="axis-text" x="${margin.left}" y="${height - 7}">${waterLabel()} (%)</text>
    <text class="axis-text" x="4" y="${margin.top + 10}">P0 %</text>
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
  if (!state.originalFeatures.length) return;
  renderFilters();
  renderLegendActive();
  const features = filteredFeatures();
  renderSummary(features);
  renderRbDetails(features);
  renderMap();
  renderCategoryChart(features);
  renderScatterChart(features);
  statusEl.textContent = `${features.length} dari ${state.features.length} kab/kota`;
}

async function init() {
  renderLegend();
  const fetchJson = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  };
  const [geometry, rb] = await Promise.allSettled([fetchJson(GEOJSON_URL), fetchJson(RB_DATA_URL)]);
  if (geometry.status === "rejected") throw geometry.reason;
  state.originalFeatures = geometry.value.features;
  state.bounds = getBounds(state.originalFeatures);
  if (rb.status === "fulfilled") {
    state.rbData = rb.value;
    const rates = Object.values(state.rbData).map((row) => row.airMinumLayak);
    state.waterCutoffs = [quantile(rates, 1 / 3), quantile(rates, 2 / 3)];
    waterIndicator.disabled = false;
  }
  applyWaterIndicator();
}

document.querySelector("#resetView").addEventListener("click", () => {
  Object.keys(state.filters).forEach((key) => state.filters[key] = "");
  state.waterMode = waterIndicator.value = "pdam";
  state.scatterOutliers = scatterOutliers.value = "exclude";
  if (state.originalFeatures.length) applyWaterIndicator();
});

waterIndicator.addEventListener("change", () => {
  state.waterMode = waterIndicator.value;
  state.filters.bivariate = state.filters.water = "";
  applyWaterIndicator();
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
    if (key === "province") {
      state.filters.kabkot = "";
      filters.kabkot.value = "";
    }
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
