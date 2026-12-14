const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const fmt = (value, digits = 0) => Number(value ?? 0).toLocaleString(undefined, { maximumFractionDigits: digits });
const safe = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
let summaryData = null;
let lastForecast = null;
let activePage = "overview";
let toastTimer;
const holidayDates = new Set();

function applyTheme(theme) {
  const dark = theme === "dark";
  document.body.dataset.theme = dark ? "dark" : "light";
  const button = $("#theme-toggle");
  if (!button) return;
  button.setAttribute("aria-pressed", String(dark));
  button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  button.title = dark ? "Switch to light mode" : "Switch to dark mode";
  $("#theme-icon").textContent = dark ? "☀" : "☾";
  $("#theme-label").textContent = dark ? "Light mode" : "Dark mode";
}

applyTheme(localStorage.getItem("meridian-theme") || "light");

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("json") ? await response.json() : await response.text();
  if (!response.ok) throw new Error(payload?.detail || payload?.message || `Request failed (${response.status})`);
  return payload;
}

function toast(message, isError = false) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.toggle("error", isError);
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 3600);
}

function setLoading(show, title = "Training your model", copy = "Building a view of your sales history…") {
  $("#loading-title").textContent = title;
  $("#loading-copy").textContent = copy;
  $("#loading-overlay").classList.toggle("show", show);
}

function goTo(view) {
  activePage = view;
  $$(".page-view").forEach(page => page.classList.toggle("active", page.id === `page-${view}`));
  $$(".nav-link").forEach(link => link.classList.toggle("active", link.dataset.view === view));
  const title = { overview: "Overview", explore: "Sales explorer", forecast: "Demand forecast" }[view];
  $("#crumb-current").textContent = title;
  if (view === "explore") loadRecords();
  if (view === "forecast" && $(".forecast-layout").classList.contains("has-results")) {
    setTimeout(() => $(".stock-plan-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function dateLabel(value, year = false) {
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) }).format(d);
}

function lineChart(target, points, { color = "#168f7b", fill = true, label = "units", empty = "No data to display yet." } = {}) {
  const host = typeof target === "string" ? $(target) : target;
  if (!host) return;
  if (!points?.length) { host.innerHTML = `<div class="chart-empty">${safe(empty)}</div>`; return; }
  const values = points.map(point => Number(point.value ?? point.units ?? point.predicted_units ?? 0));
  const width = Math.max(420, host.clientWidth || 680), height = 190;
  const left = 40, right = 8, top = 10, bottom = 25;
  const plotW = width - left - right, plotH = height - top - bottom;
  const max = Math.max(...values, 1) * 1.1;
  const min = Math.min(0, ...values);
  const range = max - min || 1;
  const x = i => left + (points.length < 2 ? plotW / 2 : i * plotW / (points.length - 1));
  const y = v => top + plotH - ((v - min) / range) * plotH;
  const poly = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const line = `M ${values.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" L ")}`;
  const area = `${line} L ${x(values.length - 1).toFixed(1)} ${height - bottom} L ${x(0).toFixed(1)} ${height - bottom} Z`;
  const ticks = [0, .5, 1].map(f => {
    const v = min + range * f;
    const yy = y(v);
    return `<line x1="${left}" y1="${yy}" x2="${width - right}" y2="${yy}" stroke="#edf1ef" stroke-dasharray="3 4"/><text x="${left - 8}" y="${yy + 3}" text-anchor="end" fill="#a1aba7" font-size="9">${fmt(v)}</text>`;
  }).join("");
  const labels = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((n, i, a) => a.indexOf(n) === i).map(i => {
    const raw = points[i].date || points[i].label || "";
    return `<text x="${x(i)}" y="${height - 5}" text-anchor="${i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}" fill="#9da8a4" font-size="9">${safe(dateLabel(raw, points.length > 80))}</text>`;
  }).join("");
  const dots = values.length < 45 ? values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="2.6" fill="white" stroke="${color}" stroke-width="1.7"><title>${safe(points[i].date || "")} · ${fmt(v)} ${safe(label)}</title></circle>`).join("") : "";
  host.innerHTML = `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${safe(label)} trend"><defs><linearGradient id="chartFade" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".17"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>${ticks}${fill ? `<path d="${area}" fill="url(#chartFade)"/>` : ""}<polyline points="${poly}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>${dots}${labels}</svg>`;
}

function bars(target, rows, suffix = "") {
  const host = typeof target === "string" ? $(target) : target;
  if (!host) return;
  if (!rows?.length) { host.innerHTML = `<div class="chart-empty">No data to display yet.</div>`; return; }
  const max = Math.max(...rows.map(row => row.value), 1);
  host.innerHTML = rows.map((row, i) => `<div class="hbar-row"><span>${safe(row.label)}</span><div class="hbar-track"><div class="hbar-fill" style="width:${Math.max(2, row.value / max * 100)}%;opacity:${1 - i * .035}"></div></div><span class="hbar-value">${fmt(row.value)}${suffix}</span></div>`).join("");
}

function renderOverview(data) {
  summaryData = data;
  const info = data.info;
  $("#sidebar-dataset").textContent = data.dataset_name || "Sales data";
  $("#date-range").textContent = `${dateLabel(info.start_date, true)} — ${dateLabel(info.end_date, true)}`;
  $("#overview-subtitle").textContent = `${fmt(info.valid_rows)} clean sales records · ${fmt(info.excluded_rows)} rows excluded · ${fmt(info.stores.length)} stores reporting.`;
  $("#metric-units").textContent = fmt(data.total_units);
  $("#metric-daily").textContent = fmt(data.average_daily_units, 1);
  $("#metric-pairs").textContent = fmt(data.pair_count);
  $("#metric-lift").textContent = data.promotion_lift_pct == null ? "—" : `${data.promotion_lift_pct > 0 ? "+" : ""}${fmt(data.promotion_lift_pct, 1)}%`;
  lineChart("#trend-chart", data.trend.map(row => ({ date: row.date, value: row.units })), { color: "#158d79", label: "Units sold" });
  $("#trend-range-label").textContent = `${dateLabel(info.start_date)} – ${dateLabel(info.end_date)}`;
  bars("#products-chart", data.top_products);
  const max = Math.max(...data.weekdays.map(row => row.value), 1);
  $("#weekday-chart").innerHTML = data.weekdays.map(row => `<div class="weekday-col"><b>${fmt(row.value)}</b><div class="weekday-bar" style="height:${Math.max(5, row.value / max * 70)}%"></div><span>${safe(row.label.slice(0, 3))}</span></div>`).join("");
  bars("#stores-chart", data.stores.slice(0, 5));
  populateFilters(info);
}

function populateFilters(info) {
  const set = (selector, values) => {
    const node = $(selector), prior = node.value;
    node.innerHTML = `<option value="">${selector.includes("store") ? "All stores" : "All products"}</option>` + values.map(value => `<option value="${safe(value)}">${safe(value)}</option>`).join("");
    if (values.includes(prior)) node.value = prior;
  };
  set("#filter-store", info.stores);
  set("#filter-product", info.products);
  $("#filter-start").min = info.start_date;
  $("#filter-start").max = info.end_date;
  $("#filter-end").min = info.start_date;
  $("#filter-end").max = info.end_date;
  $("#filter-start").value ||= info.start_date;
  $("#filter-end").value ||= info.end_date;
  updateHolidayWindow();
}

function updateHolidayWindow() {
  if (!summaryData) return;
  const first = new Date(`${summaryData.info.end_date}T00:00:00`);
  first.setDate(first.getDate() + 1);
  const last = new Date(first);
  last.setDate(last.getDate() + Number($("#horizon-select").value) - 1);
  const start = first.toISOString().slice(0, 10);
  const end = last.toISOString().slice(0, 10);
  $("#holiday-date").min = start;
  $("#holiday-date").max = end;
  $("#holiday-hint").textContent = `Add holidays between ${dateLabel(start, true)} and ${dateLabel(end, true)}.`;
}

function renderHolidayChips() {
  const node = $("#holiday-chips");
  node.innerHTML = [...holidayDates].sort().map(value => `<span class="holiday-chip">${safe(dateLabel(value, true))}<button type="button" data-remove-holiday="${safe(value)}" aria-label="Remove ${safe(value)}">×</button></span>`).join("");
}

function updateModelHint() {
  const explanations = {
    auto: "We compare four models on past sales they have not seen, then choose the one with the smallest average error.",
    gradient_boosting: "A strong general-purpose option. We check it against later historical sales before forecasting.",
    random_forest: "A reliable option that combines many decision trees to capture sales patterns.",
    extra_trees: "A tree-based option that can capture complex changes across stores and products.",
    linear_regression: "A simple, easy-to-compare model that looks for consistent relationships in your sales.",
    tuned_gradient_boosting: "Uses the notebook’s parameter search to find a better gradient boosting setup. This can take longer.",
  };
  $("#model-hint").textContent = explanations[$("#model-select").value];
}

function recordQuery() {
  const params = new URLSearchParams();
  const entries = { store: $("#filter-store").value, product: $("#filter-product").value, start: $("#filter-start").value, end: $("#filter-end").value, limit: "300" };
  for (const [key, value] of Object.entries(entries)) if (value) params.set(key, value);
  return `/api/data/records?${params}`;
}

async function loadRecords() {
  try {
    const response = await api(recordQuery());
    renderRecords(response.records || []);
  } catch (error) { toast(error.message, true); }
}

function renderRecords(rows) {
  const body = $("#records-body");
  const dayTotals = new Map();
  rows.forEach(row => dayTotals.set(row.date, (dayTotals.get(row.date) || 0) + Number(row.units_sold)));
  const total = rows.reduce((sum, row) => sum + Number(row.units_sold), 0);
  const daily = [...dayTotals.values()];
  $("#filtered-units").textContent = fmt(total);
  $("#filtered-average").textContent = fmt(daily.length ? total / daily.length : 0, 1);
  $("#filtered-count").textContent = fmt(rows.length);
  $("#table-count").textContent = `${fmt(rows.length)} rows`;
  lineChart("#explore-chart", [...dayTotals].sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value })), { color: "#617be0", label: "Filtered units" });
  body.innerHTML = rows.length ? rows.map(row => `<tr><td>${safe(dateLabel(row.date, true))}</td><td>${safe(row.store_id)}</td><td>${safe(row.product_id)}</td><td>$${fmt(row.unit_price, 2)}</td><td><span class="pill ${row.promotion ? "" : "no"}">${row.promotion ? "Active" : "No"}</span></td><td>${row.is_holiday ? "Yes" : "—"}</td><td class="num">${fmt(row.units_sold)}</td></tr>`).join("") : `<tr><td colspan="7" style="text-align:center;padding:25px;color:#9aa5a1">No records match those filters.</td></tr>`;
}

function renderForecast(result) {
  lastForecast = result;
  const metrics = result.metrics;
  const comparison = result.comparison?.length > 1 ? `<article class="panel comparison-panel"><div class="panel-head"><div><h2>Model comparison</h2><p>We checked these models against past sales they had not seen. A smaller average error is better.</p></div><span class="table-count">Selected: ${safe(result.model)}</span></div><div class="table-scroll"><table><thead><tr><th>Model</th><th class="num">Average error ↓</th><th class="num">Larger-miss score</th><th class="num">Pattern score</th></tr></thead><tbody>${result.comparison.map((row, index) => `<tr><td>${index === 0 ? "✳ " : ""}${safe(row.name)}</td><td class="num">${fmt(row.mae, 2)} units</td><td class="num">${fmt(row.rmse, 2)}</td><td class="num">${fmt(row.r2, 3)}</td></tr>`).join("")}</tbody></table></div></article>` : "";
  const storeOptions = [...new Set(result.summary.map(row => row.store_id))].sort().map(store => `<option value="${safe(store)}">${safe(store)}</option>`).join("");
  const html = `<div class="result-head"><div><h2>Your ${result.horizon}-day outlook</h2><p>${safe(result.model)} · Checked against actual sales from ${safe(dateLabel(metrics.holdout_start, true))}</p></div><div class="result-controls"><button class="small-button" id="edit-forecast">✎ Change assumptions</button><button class="small-button" data-download="summary">↓ Stock plan CSV</button><button class="small-button" data-download="daily">↓ Daily CSV</button></div></div>
    <div class="forecast-metrics"><div class="forecast-metric"><small>Expected units · ${result.horizon} days</small><b>${fmt(result.total_units)}</b><span>Across all stores and products</span></div><div class="forecast-metric"><small>Typical demand per day</small><b>${fmt(result.average_daily_units, 1)}</b><span>Forecast daily average</span></div><div class="forecast-metric"><small>Typical prediction error</small><b>${fmt(metrics.mae, 2)} units</b><span>Per store, product, and day</span></div><div class="forecast-metric"><small>Pattern score</small><b>${fmt(metrics.r2, 3)}</b><span>Closer to 1 means a closer fit</span></div></div>
    <article class="panel stock-plan-panel"><div class="stock-plan-heading"><div><div class="stock-plan-kicker"><span>✳</span> YOUR STOCK PLAN</div><h2>Which products need stock at each store?</h2><p>Expected sales units for the next ${result.horizon} days, ranked from highest demand. Compare with current stock before deciding how much to reorder.</p></div><div class="stock-total"><span>Total expected demand</span><b>${fmt(result.total_units)} <small>units</small></b><em>Next ${result.horizon} days</em></div></div><div class="stock-toolbar"><label class="stock-search"><span aria-hidden="true">⌕</span><input id="stock-search" type="search" placeholder="Find a product or store" aria-label="Find a product or store"></label><label class="stock-store-filter"><span>Store</span><select id="stock-store-filter"><option value="">All stores</option>${storeOptions}</select></label><span class="stock-row-count" id="stock-row-count"></span></div><div class="table-scroll stock-table-scroll"><table><thead><tr><th>Store</th><th>Product</th><th class="num">Expected units</th></tr></thead><tbody id="stock-plan-body"></tbody></table></div><div class="stock-plan-foot"><span>These are estimated sales, not current inventory or a final order quantity.</span><span>Highest demand shown first</span></div></article>
    ${comparison}
    <article class="panel result-chart-panel"><div class="panel-head"><div><h2>Daily demand outlook</h2><p>See how expected demand changes over the forecast period</p></div><div class="chart-legend"><i></i> Expected units</div></div><div id="forecast-chart" class="result-chart"></div><div class="table-footer"><span>Future prices use the most recent recorded price.</span><button class="text-button" data-download="validation">View accuracy details <span>↓</span></button></div></article>`;
  $("#forecast-results").innerHTML = html;
  $(".forecast-layout").classList.add("has-results");
  renderStockPlan(result);
  $("#stock-search").addEventListener("input", () => renderStockPlan(result));
  $("#stock-store-filter").addEventListener("change", () => renderStockPlan(result));
  lineChart("#forecast-chart", result.daily.map(row => ({ date: row.date, value: row.predicted_units })), { color: "#158d79", label: "Forecast units" });
  $("#edit-forecast").addEventListener("click", () => {
    $(".forecast-layout").classList.remove("has-results");
    $(".forecast-config").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $(".stock-plan-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  $$('[data-download]').forEach(button => button.addEventListener("click", () => { window.location.href = `/api/forecast/download/${button.dataset.download}`; }));
}

function renderStockPlan(result) {
  const query = $("#stock-search")?.value.trim().toLowerCase() || "";
  const selectedStore = $("#stock-store-filter")?.value || "";
  const rows = result.summary.filter(row => (!selectedStore || row.store_id === selectedStore) && (!query || `${row.store_id} ${row.product_id}`.toLowerCase().includes(query)));
  $("#stock-row-count").textContent = `${fmt(rows.length)} store · product pairs`;
  $("#stock-plan-body").innerHTML = rows.length ? rows.map(row => {
    return `<tr><td><span class="store-tag">${safe(row.store_id)}</span></td><td class="stock-product">${safe(row.product_id)}</td><td class="stock-units">${fmt(row.predicted_units, 1)}</td></tr>`;
  }).join("") : `<tr><td colspan="3" class="stock-empty">No store or product matches that search.</td></tr>`;
}

async function refresh() {
  try {
    const data = await api("/api/dashboard/summary");
    renderOverview(data);
    $(".api-status").innerHTML = "<i></i> API connected";
  } catch (error) {
    $(".api-status").textContent = "API disconnected";
    toast(`Could not load the dashboard: ${error.message}`, true);
  }
}

async function restoreLatestForecast() {
  try {
    const saved = await api("/api/forecast/latest");
    if (!saved.forecast?.length) return;
    const dailyMap = new Map();
    const totals = new Map();
    saved.forecast.forEach(row => {
      dailyMap.set(row.date, (dailyMap.get(row.date) || 0) + Number(row.predicted_units));
      const key = `${row.store_id}\u0000${row.product_id}`;
      totals.set(key, (totals.get(key) || 0) + Number(row.predicted_units));
    });
    const summary = [...totals].map(([key, predicted_units]) => {
      const [store_id, product_id] = key.split("\u0000");
      return { store_id, product_id, predicted_units };
    }).sort((a, b) => b.predicted_units - a.predicted_units);
    const daily = [...dailyMap].sort((a, b) => a[0].localeCompare(b[0])).map(([date, predicted_units]) => ({ date, predicted_units }));
    const total_units = saved.forecast.reduce((sum, row) => sum + Number(row.predicted_units), 0);
    renderForecast({ ...saved, total_units, average_daily_units: total_units / Math.max(1, daily.length), daily, summary });
  } catch { /* A previous forecast is optional. */ }
}

async function chooseFile(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".csv")) { toast("Please choose a .csv file.", true); return; }
  setLoading(true, "Loading your sales data", "Checking required columns and cleaning rows…");
  try {
    const form = new FormData();
    form.append("file", file);
    await api("/api/data/upload", { method: "POST", body: form });
    lastForecast = null;
    await refresh();
    if (activePage === "explore") await loadRecords();
    toast(`${file.name} is ready to explore.`);
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); $("#file-input").value = ""; }
}

$(".main-nav").addEventListener("click", event => {
  const button = event.target.closest("[data-view]");
  if (button) goTo(button.dataset.view);
});
$$('[data-go]').forEach(button => button.addEventListener("click", () => goTo(button.dataset.go)));
$("#side-upload").addEventListener("click", () => $("#file-input").click());
$("#overview-upload").addEventListener("click", () => $("#file-input").click());
$("#file-input").addEventListener("change", event => chooseFile(event.target.files[0]));
$("#refresh-btn").addEventListener("click", refresh);
$("#theme-toggle").addEventListener("click", () => {
  const theme = document.body.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("meridian-theme", theme);
  applyTheme(theme);
});
$("#horizon-select").addEventListener("change", updateHolidayWindow);
$("#model-select").addEventListener("change", updateModelHint);
$("#add-holiday").addEventListener("click", () => {
  const value = $("#holiday-date").value;
  if (!value) { toast("Choose a holiday date first.", true); return; }
  const input = $("#holiday-date");
  if (input.min && value < input.min || input.max && value > input.max) {
    toast(`Choose a date within your forecast window: ${dateLabel(input.min, true)} to ${dateLabel(input.max, true)}.`, true);
    return;
  }
  holidayDates.add(value);
  input.value = "";
  renderHolidayChips();
});
$("#holiday-chips").addEventListener("click", event => {
  const remove = event.target.closest("[data-remove-holiday]");
  if (!remove) return;
  holidayDates.delete(remove.dataset.removeHoliday);
  renderHolidayChips();
});
$("#apply-filters").addEventListener("click", loadRecords);
$("#load-more").addEventListener("click", loadRecords);
$("#download-data").addEventListener("click", async () => {
  try {
    const { records: rows } = await api(recordQuery());
    if (!rows.length) { toast("There are no rows to export."); return; }
    const cols = Object.keys(rows[0]);
    const csv = [cols.join(","), ...rows.map(row => cols.map(key => `"${String(row[key] ?? "").replaceAll('"', '""')}"`).join(","))].join("\r\n");
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    anchor.download = "retail_sales_filtered.csv";
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  } catch (error) { toast(error.message, true); }
});

$("#run-forecast").addEventListener("click", async () => {
  const rawDates = [...holidayDates];
  const button = $("#run-forecast");
  button.disabled = true;
  button.innerHTML = '<span class="spinner"></span> Training model…';
  setLoading(true, "Training your model", "Evaluating unseen dates and building the forecast…");
  try {
    const result = await api("/api/forecast", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: $("#model-select").value, horizon: Number($("#horizon-select").value), promotion: Number($("#promotion-select").value), holidays: rawDates }),
    });
    renderForecast(result);
    toast("Your forecast is ready.");
  } catch (error) { toast(error.message, true); }
  finally { setLoading(false); button.disabled = false; button.innerHTML = "<span>✳</span> Train model &amp; forecast"; }
});

window.addEventListener("resize", () => {
  if (summaryData) lineChart("#trend-chart", summaryData.trend.map(row => ({ date: row.date, value: row.units })), { color: "#158d79", label: "Units sold" });
  if (activePage === "explore") loadRecords();
  if (lastForecast && $("#forecast-chart")) lineChart("#forecast-chart", lastForecast.daily.map(row => ({ date: row.date, value: row.predicted_units })), { color: "#158d79", label: "Forecast units" });
});

refresh().then(restoreLatestForecast);
