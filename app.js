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
  selectedCode: "",
  regions: new Map(),
  zoom: 1,
  page: 0,
  filters: {
    province: "",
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
const tableSearch = document.querySelector("#regionSearch");
const tableSort = document.querySelector("#regionSort");
const pageSize = 12;
const mapPaths = new Map();
let mapProjection;
let mapSize;
let mapLayer;
let outline;
let marker;

const element = (id) => document.getElementById(id);
const percent = (value) => Number.isFinite(value) ? `${fmtNumber(value)}%` : "–";
const selectedRegion = () => state.regions.get(state.selectedCode);

function selectRegion(code, source) {
  state.selectedCode = code && state.regions.has(code) ? code : "";
  hideTooltip();
  updateDashboard();
  if (source === "table" || (source === "map" && matchMedia("(max-width: 760px)").matches)) {
    element("overview").scrollIntoView({ block: "start" });
  }
}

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
  state.regions = new Map(state.features.map((feature) => [feature.properties.kode_kabkot, feature]));
  state.outlierBounds = computeOutlierBounds(state.features);
  document.querySelector("#waterLegendTitle").textContent = label;
  document.querySelector("#waterFilterLabel").textContent = `Kategori ${label.toLowerCase()}`;
  document.querySelector("#averageWaterLabel").textContent = `Rata-rata ${label.toLowerCase()}`;
  element("scatterTitle").textContent = `Kemiskinan vs ${label.toLowerCase()}`;
  element("tableWaterLabel").textContent = label;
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
  if (!state.outlierBounds || !Number.isFinite(feature.properties.akses_air_bersih_pct)) return false;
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
  const { width, height } = svg.getBoundingClientRect();
  if (!width || !height) return;
  const province = state.filters.province;
  const visibleRegions = province
    ? state.originalFeatures.filter(({ properties }) => properties.nama_provinsi === province)
    : state.originalFeatures;
  if (!visibleRegions.length) return;
  if (mapSize?.width !== width || mapSize?.height !== height || mapSize?.province !== province) {
    mapSize = { width, height, province };
    const bounds = province ? getBounds(visibleRegions) : state.bounds;
    mapProjection = projector(width, height, bounds);
    mapPaths.clear();
    mapLayer = document.createElementNS(svg.namespaceURI, "g");
    outline = document.createElementNS(svg.namespaceURI, "path");
    outline.classList.add("selection-outline");
    outline.setAttribute("aria-hidden", "true");
    marker = document.createElementNS(svg.namespaceURI, "circle");
    marker.classList.add("selection-marker");
    marker.setAttribute("aria-hidden", "true");

    visibleRegions.forEach((feature, index) => {
      const { kode_kabkot: code, nama_kabkot: name } = feature.properties;
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("d", geometryToPath(feature.geometry, mapProjection));
      path.setAttribute("data-region", code);
      path.setAttribute("role", "button");
      path.setAttribute("aria-label", name);
      path.classList.add("map-region");
      path.addEventListener("pointermove", (event) => {
        if (event.pointerType !== "touch") showTooltip(event, state.regions.get(code));
      });
      path.addEventListener("pointerleave", hideTooltip);
      path.addEventListener("click", () => selectRegion(code, "map"));
      path.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectRegion(code, "map");
          return;
        }
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const nextIndex = (index + step + visibleRegions.length) % visibleRegions.length;
        const nextCode = visibleRegions[nextIndex].properties.kode_kabkot;
        path.setAttribute("tabindex", "-1");
        const next = mapPaths.get(nextCode);
        next.setAttribute("tabindex", "0");
        next.focus();
      });
      mapPaths.set(code, path);
      mapLayer.append(path);
    });
    svg.replaceChildren(mapLayer, outline, marker);
  }

  const selected = selectedRegion();
  const firstCode = visibleRegions[0].properties.kode_kabkot;
  const currentFocus = document.activeElement?.dataset.region;
  const tabCode = [currentFocus, state.selectedCode, firstCode].find((code) => mapPaths.has(code));
  for (const [code, path] of mapPaths) {
    const feature = state.regions.get(code);
    const p = feature.properties;
    const active = code === state.selectedCode;
    path.setAttribute("fill", p.color_hex || colors[p.bivariate_code] || "#879e99");
    path.setAttribute("data-code", p.bivariate_code || "");
    path.setAttribute("aria-pressed", String(active));
    path.setAttribute("tabindex", code === tabCode ? "0" : "-1");
    path.classList.toggle("is-selected", active);
    const dimmed = !active && (Boolean(selected) || (hasActiveFilters() && !featureMatches(feature)));
    path.classList.toggle("is-dimmed", dimmed);
  }

  let selectedCenter;
  const selectedPath = selected && mapPaths.get(state.selectedCode);
  marker.toggleAttribute("hidden", !selectedPath);
  if (selectedPath) {
    const bounds = getBounds([selected]);
    selectedCenter = mapProjection([(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2]);
    marker.setAttribute("cx", selectedCenter[0]);
    marker.setAttribute("cy", selectedCenter[1]);
    marker.setAttribute("r", 4.2 / state.zoom);
    if (document.activeElement !== selectedPath) mapLayer.append(selectedPath);
    outline.setAttribute("d", selectedPath.getAttribute("d"));
  } else {
    outline.removeAttribute("d");
  }

  const viewWidth = width / state.zoom;
  const viewHeight = height / state.zoom;
  const center = state.zoom > 1 && selectedCenter ? selectedCenter : [width / 2, height / 2];
  const x = Math.max(0, Math.min(width - viewWidth, center[0] - viewWidth / 2));
  const y = Math.max(0, Math.min(height - viewHeight, center[1] - viewHeight / 2));
  svg.setAttribute("viewBox", `${x} ${y} ${viewWidth} ${viewHeight}`);
  element("zoomOut").disabled = state.zoom === 1;
  element("zoomIn").disabled = state.zoom >= 8;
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
      cell.setAttribute("aria-label", `Kemiskinan ${row.label.toLowerCase()}, akses air ${["rendah", "sedang", "tinggi"][waterClass - 1]}`);
      cell.addEventListener("click", () => {
        state.filters.bivariate = state.filters.bivariate === code ? "" : code;
        state.page = 0;
        updateDashboard();
      });
      legend.appendChild(cell);
    });
  });
}

function renderSummary(features) {
  const feature = selectedRegion();
  const selected = feature?.properties;
  element("viewContext").textContent = selected
    ? `${selected.nama_provinsi} / ${selected.kode_kabkot}`
    : state.filters.province || "INDONESIA / NASIONAL";
  element("viewTitle").textContent = selected?.nama_kabkot || state.filters.province || "Kemiskinan dan Akses PDAM";
  element("viewNote").textContent = selected
    ? `${selected.nama_provinsi} · Profil kabupaten/kota 2025`
    : "Kemiskinan dan akses PDAM menurut kabupaten/kota · 2025";
  element("selectionStatus").textContent = selected
    ? `Terpilih: ${selected.nama_kabkot}`
    : "Belum ada wilayah terpilih.";
  element("clearSelection").hidden = !selected;
  element("focusRegion").hidden = !selected;
  element("territoryLabel").textContent = selected ? "Pelanggan PDAM" : "Kabupaten/kota";
  element("povertyLabel").textContent = selected ? "Kemiskinan (P0)" : "Rata-rata kemiskinan (P0)";
  element("averageWaterLabel").textContent = selected ? waterLabel() : `Rata-rata ${waterLabel().toLowerCase()}`;
  element("categoryLabel").textContent = selected ? "Kelas bivariat" : "Kelas bivariat dominan";

  if (selected) {
    const customerTotal = state.rbData[selected.kode_kabkot]?.pelanggan?.Total;
    element("totalKabkot").textContent = fmtInteger(customerTotal);
    element("territoryNote").textContent = Number.isFinite(customerTotal) ? "Seluruh jenis pelanggan · RB Tematik" : "Data pelanggan tidak tersedia";
    element("avgP0").textContent = percent(selected.p0);
    element("avgWater").textContent = percent(selected.akses_air_bersih_pct);
    element("waterNote").textContent = Number.isFinite(selected.akses_air_bersih_pct)
      ? (state.waterMode === "layak" ? "Persentase rumah tangga · RB Tematik" : "Persentase akses PDAM · data awal")
      : "Data akses air tidak tersedia";
    element("topCategory").textContent = selected.bivariate_code || "–";
    element("categoryNote").textContent = selected.kategori_bivariate;
    return;
  }

  const props = features.map(({ properties }) => properties);
  const avg = (key) => {
    const values = props.map((p) => p[key]).filter(Number.isFinite);
    return values.length ? percent(values.reduce((sum, value) => sum + value, 0) / values.length) : "–";
  };
  const counts = Object.fromEntries(Object.keys(colors).map((code) => [code, 0]));
  props.forEach((p) => {
    if (p.bivariate_code) counts[p.bivariate_code] += 1;
  });
  const [code, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  element("totalKabkot").textContent = fmtInteger(props.length);
  element("territoryNote").textContent = `Dari ${fmtInteger(state.originalFeatures.length)} wilayah pada peta`;
  element("avgP0").textContent = avg("p0");
  element("avgWater").textContent = avg("akses_air_bersih_pct");
  element("waterNote").textContent = `${props.filter((p) => Number.isFinite(p.akses_air_bersih_pct)).length} wilayah dengan data`;
  element("topCategory").textContent = count ? code : "–";
  element("categoryNote").textContent = count ? `${count} wilayah dalam kelas ini` : "Tidak ada kelas pada hasil filter";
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
  const selected = selectedRegion()?.properties;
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
    .filter(({ properties: p }) => !state.filters.province || p.nama_provinsi === state.filters.province || p.kode_kabkot === state.selectedCode)
    .map(({ properties }) => properties)
    .sort((a, b) => a.nama_kabkot.localeCompare(b.nama_kabkot, "id"));
  setSelectOptions(filters.kabkot, kabkotPool, "Pilih wilayah", (p) => p.kode_kabkot, (p) => p.nama_kabkot);
  filters.kabkot.value = state.selectedCode;

  const bivariates = Object.keys(colors).map((code) => {
    const feature = state.features.find((item) => item.properties.bivariate_code === code);
    return { code, label: feature?.properties.kategori_bivariate || code };
  });
  setSelectOptions(filters.bivariate, bivariates, "Semua kategori", (item) => item.code, (item) => `${item.code} · ${item.label}`);
  filters.bivariate.value = state.filters.bivariate;

  const poverty = ["Kemiskinan rendah", "Kemiskinan sedang", "Kemiskinan tinggi"];
  const water = state.waterMode === "pdam"
    ? ["Akses air bersih rendah", "Akses air bersih sedang", "Akses air bersih tinggi"]
    : ["rendah", "sedang", "tinggi"].map((level) => `${waterLabel()} ${level}`);
  setSelectOptions(filters.poverty, poverty, "Semua kategori");
  setSelectOptions(filters.water, water, "Semua kategori");
}

function renderLegendActive() {
  document.querySelectorAll(".legend-cell").forEach((cell) => {
    const active = cell.title === state.filters.bivariate;
    cell.classList.toggle("active", active);
    cell.setAttribute("aria-pressed", String(active));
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
  const selected = selectedRegion();
  const dots = plotUniverse.filter((feature) => feature !== selected);
  if (selected && hasData(selected)) dots.push(selected);
  const allProps = dots.map((feature) => feature.properties);
  const maxX = Math.ceil(Math.max(1, ...allProps.map((p) => p.akses_air_bersih_pct)) / 10) * 10;
  const maxY = Math.ceil(Math.max(1, ...allProps.map((p) => p.p0)) / 10) * 10;
  const xScale = (value) => margin.left + (Number(value || 0) / maxX) * innerW;
  const yScale = (value) => margin.top + innerH - (Number(value || 0) / maxY) * innerH;

  [0, 0.25, 0.5, 0.75, 1].forEach((tick) => {
    const y = margin.top + innerH - tick * innerH;
    const x = margin.left + tick * innerW;
    chart.insertAdjacentHTML("beforeend", `
      <line class="chart-grid-line" x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}" />
      <text class="axis-text" x="${margin.left - 6}" y="${y + 3}" text-anchor="end">${fmtNumber(maxY * tick, 1)}</text>
      <text class="axis-text" x="${x}" y="${height - 14}" text-anchor="middle">${fmtNumber(maxX * tick, 1)}</text>
    `);
  });
  chart.insertAdjacentHTML("beforeend", `
    <text class="axis-text" x="${width / 2}" y="${height - 2}" text-anchor="middle">${waterLabel()} (%)</text>
    <text class="axis-text" x="4" y="8">P0 %</text>
  `);

  const active = new Set(plotFeatures.map((feature) => feature.properties.kode_kabkot));
  for (const feature of dots) {
    const p = feature.properties;
    const isSelected = feature === selected;
    const circle = document.createElementNS(chart.namespaceURI, "circle");
    circle.classList.add("scatter-point");
    circle.classList.toggle("is-selected", isSelected);
    const x = xScale(p.akses_air_bersih_pct);
    const y = yScale(p.p0);
    circle.setAttribute("cx", x);
    circle.setAttribute("cy", y);
    circle.setAttribute("r", isSelected ? "6" : "3.5");
    circle.setAttribute("fill", p.color_hex || colors[p.bivariate_code] || "#879e99");
    circle.setAttribute("opacity", isSelected || active.has(p.kode_kabkot) ? "1" : "0.2");
    const label = `${p.nama_kabkot} · P0 ${percent(p.p0)} · ${waterLabel()} ${percent(p.akses_air_bersih_pct)}`;
    const tip = document.createElementNS(chart.namespaceURI, "title");
    tip.textContent = label;
    circle.append(tip);
    circle.addEventListener("click", () => selectRegion(p.kode_kabkot, "table"));
    chart.append(circle);
  }
  const missing = features.length - features.filter(hasData).length;
  const note = [`${plotFeatures.length} titik`];
  if (hiddenOutliers) note.push(`${hiddenOutliers} pencilan disembunyikan`);
  if (missing) note.push(`${missing} tanpa data`);
  if (selected && !canPlot(selected) && hasData(selected)) note.push("Wilayah terpilih tetap ditampilkan");
  element("scatterNote").textContent = note.join(" · ");
}

function tableRecords() {
  const query = tableSearch.value.toLocaleLowerCase("id").trim();
  const records = filteredFeatures().map(({ properties }) => properties)
    .filter((p) => `${p.nama_kabkot} ${p.nama_provinsi} ${p.kode_kabkot}`.toLocaleLowerCase("id").includes(query));
  const sortKey = { poverty: "p0", water: "akses_air_bersih_pct" }[tableSort.value];
  return records.sort((a, b) => {
    if (sortKey && a[sortKey] !== b[sortKey]) {
      return (b[sortKey] ?? -Infinity) - (a[sortKey] ?? -Infinity);
    }
    return a.nama_kabkot.localeCompare(b.nama_kabkot, "id");
  });
}

function renderTable() {
  const records = tableRecords();
  const lastPage = Math.max(0, Math.ceil(records.length / pageSize) - 1);
  state.page = Math.min(state.page, lastPage);
  const start = state.page * pageSize;
  const body = element("regionRows");
  body.replaceChildren();
  for (const p of records.slice(start, start + pageSize)) {
    const row = body.insertRow();
    const active = p.kode_kabkot === state.selectedCode;
    row.classList.toggle("active-row", active);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = p.nama_kabkot;
    button.setAttribute("aria-pressed", String(active));
    button.addEventListener("click", () => selectRegion(p.kode_kabkot, "table"));
    row.insertCell().append(button);
    for (const value of [p.nama_provinsi, percent(p.p0), percent(p.akses_air_bersih_pct), p.bivariate_code || "–"]) {
      row.insertCell().textContent = value;
    }
  }
  element("tableStatus").textContent = records.length
    ? `${start + 1}–${Math.min(start + pageSize, records.length)} dari ${records.length} wilayah`
    : "Tidak ada wilayah yang cocok.";
  element("previousPage").disabled = state.page === 0;
  element("nextPage").disabled = state.page >= lastPage;
  element("downloadCsv").disabled = !records.length;
}

function downloadCsv() {
  const records = tableRecords();
  if (!records.length) return;
  const headings = ["Kode", "Kabupaten/kota", "Provinsi", "P0 (%)", `${waterLabel()} (%)`, "Kelas bivariat"];
  const rows = records.map((p) => [
    p.kode_kabkot, p.nama_kabkot, p.nama_provinsi, p.p0, p.akses_air_bersih_pct, p.bivariate_code,
  ]);
  const csv = [headings, ...rows].map((row) => row.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `kemiskinan-akses-air-2025-${state.waterMode}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateDashboard() {
  if (!state.originalFeatures.length) return;
  renderFilters();
  renderLegendActive();
  const features = filteredFeatures();
  renderSummary(features);
  renderRbDetails(selectedRegion() ? [selectedRegion()] : features);
  renderMap();
  renderCategoryChart(features);
  renderScatterChart(features);
  renderTable();
  const selected = selectedRegion()?.properties.nama_kabkot;
  const province = state.filters.province;
  const scope = province || "Indonesia";
  const visibleCount = province
    ? state.originalFeatures.filter(({ properties }) => properties.nama_provinsi === province).length
    : state.originalFeatures.length;
  statusEl.textContent = selected
    ? `${selected} terpilih · ${scope}`
    : `${scope} · ${features.length} dari ${visibleCount} kabupaten/kota`;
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
  if (!state.originalFeatures?.length) throw new Error("Peta tidak berisi data wilayah.");
  state.bounds = getBounds(state.originalFeatures);
  if (rb.status === "fulfilled" && rb.value && typeof rb.value === "object" && !Array.isArray(rb.value)) {
    state.rbData = rb.value;
    const rates = Object.values(state.rbData).map((row) => row.airMinumLayak);
    state.waterCutoffs = [quantile(rates, 1 / 3), quantile(rates, 2 / 3)];
    waterIndicator.disabled = false;
  }
  applyWaterIndicator();
}

function clearFilters() {
  Object.keys(state.filters).forEach((key) => {
    state.filters[key] = "";
    filters[key].value = "";
  });
  state.page = 0;
}

element("resetView").addEventListener("click", () => {
  clearFilters();
  state.selectedCode = "";
  state.zoom = 1;
  tableSearch.value = "";
  tableSort.value = "name";
  state.waterMode = waterIndicator.value = "pdam";
  state.scatterOutliers = scatterOutliers.value = "exclude";
  if (state.originalFeatures.length) applyWaterIndicator();
});

waterIndicator.addEventListener("change", () => {
  state.waterMode = waterIndicator.value;
  state.filters.bivariate = state.filters.water = "";
  filters.bivariate.value = filters.water.value = "";
  state.page = 0;
  applyWaterIndicator();
});

element("clearFilters").addEventListener("click", () => {
  clearFilters();
  state.zoom = 1;
  updateDashboard();
});
element("clearSelection").addEventListener("click", () => {
  state.zoom = 1;
  selectRegion("");
});
filters.kabkot.addEventListener("change", () => selectRegion(filters.kabkot.value));

for (const key of Object.keys(state.filters)) {
  filters[key].addEventListener("change", () => {
    state.filters[key] = filters[key].value;
    state.page = 0;
    if (key === "province") {
      state.zoom = 1;
      const selected = selectedRegion();
      if (selected && state.filters.province && selected.properties.nama_provinsi !== state.filters.province) {
        state.selectedCode = "";
      }
    }
    updateDashboard();
  });
}

scatterOutliers.addEventListener("change", () => {
  state.scatterOutliers = scatterOutliers.value;
  if (state.originalFeatures.length) renderScatterChart(filteredFeatures());
});

function setZoom(zoom) {
  state.zoom = Math.min(8, Math.max(1, zoom));
  if (state.originalFeatures.length) renderMap();
}
element("zoomOut").addEventListener("click", () => setZoom(state.zoom / 2));
element("zoomIn").addEventListener("click", () => setZoom(state.zoom * 2));
element("fitMap").addEventListener("click", () => {
  state.filters.province = filters.province.value = "";
  state.selectedCode = "";
  state.zoom = 1;
  state.page = 0;
  updateDashboard();
});
element("focusRegion").addEventListener("click", () => setZoom(4));

function resetTablePage() {
  state.page = 0;
  if (state.originalFeatures.length) renderTable();
}
tableSearch.addEventListener("input", resetTablePage);
tableSort.addEventListener("change", resetTablePage);
element("previousPage").addEventListener("click", () => {
  state.page -= 1;
  renderTable();
});
element("nextPage").addEventListener("click", () => {
  state.page += 1;
  renderTable();
});
element("downloadCsv").addEventListener("click", downloadCsv);

const chartObserver = new ResizeObserver(() => {
  if (!state.originalFeatures.length) return;
  renderMap();
  const features = filteredFeatures();
  renderCategoryChart(features);
  renderScatterChart(features);
});
chartObserver.observe(svg);
chartObserver.observe(element("categoryChart"));
chartObserver.observe(element("scatterChart"));

init().catch((error) => {
  statusEl.textContent = error.message;
  statusEl.style.color = "#a02727";
  element("rbStatus").textContent = "Data wilayah tidak dapat dimuat.";
  element("tableStatus").textContent = "Data wilayah tidak dapat dimuat.";
});
