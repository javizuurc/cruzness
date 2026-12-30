const form = document.querySelector("#search-form");
const status = document.querySelector("#status");
const error = document.querySelector("#error");
const errorMessage = document.querySelector("#error-message");
const results = document.querySelector("#results");
let controller;

const colors = ["#1769aa", "#c43d2f", "#238636", "#8a45a4", "#b45d00"];

function render(data) {
  results.hidden = false;
  const wrap = document.querySelector("#chart-wrap");
  const tableWrap = document.querySelector("#table-wrap");
  wrap.replaceChildren();
  tableWrap.replaceChildren();
  if (!data.points.length) {
    const empty = document.createElement("p");
    empty.textContent = "Sin resultados para estos términos y periodo.";
    wrap.append(empty);
    return;
  }
  const width = 760,
    height = 300,
    left = 44,
    right = 12,
    top = 14,
    bottom = 40;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Interés de búsqueda de 0 a 100 a lo largo del tiempo");
  for (let tick = 0; tick <= 100; tick += 20) {
    const y = top + ((100 - tick) / 100) * (height - top - bottom);
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", left);
    line.setAttribute("x2", width - right);
    line.setAttribute("y1", y);
    line.setAttribute("y2", y);
    line.setAttribute("stroke", "#8888");
    const label = document.createElementNS(ns, "text");
    label.setAttribute("x", 4);
    label.setAttribute("y", y + 4);
    label.textContent = String(tick);
    svg.append(line, label);
  }
  data.terms.forEach((_, series) => {
    const points = data.points
      .map((point, index) => ({ value: point.values[series], index }))
      .filter(({ value }) => value !== null && value !== undefined)
      .map(({ value, index }) => [
        left + (index / Math.max(data.points.length - 1, 1)) * (width - left - right),
        top + ((100 - value) / 100) * (height - top - bottom),
      ]);
    const path = document.createElementNS(ns, "polyline");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", colors[series]);
    path.setAttribute("stroke-width", "2");
    path.setAttribute("points", points.map((point) => point.join(",")).join(" "));
    svg.append(path);
  });
  const first = document.createElementNS(ns, "text");
  first.setAttribute("x", left);
  first.setAttribute("y", height - 8);
  first.textContent = data.points[0].date;
  const last = document.createElementNS(ns, "text");
  last.setAttribute("x", width - right);
  last.setAttribute("y", height - 8);
  last.setAttribute("text-anchor", "end");
  last.textContent = data.points.at(-1).date;
  svg.append(first, last);
  wrap.append(svg);
  const legend = document.createElement("p");
  legend.className = "legend";
  data.terms.forEach((term, index) => {
    const item = document.createElement("span");
    item.style.color = colors[index];
    item.textContent = `${term}: ${data.points.at(-1).values[index] ?? "—"}`;
    legend.append(item);
  });
  wrap.append(legend);
  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  ["Fecha", ...data.terms].forEach((value) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = value;
    head.append(cell);
  });
  const body = table.createTBody();
  data.points.forEach((point) => {
    const row = body.insertRow();
    [point.date, ...data.terms.map((_, index) => point.values[index] ?? "—")].forEach((value) => {
      const cell = row.insertCell();
      cell.textContent = String(value);
    });
  });
  tableWrap.append(table);
}

async function submit() {
  controller?.abort();
  controller = new AbortController();
  const params = new URLSearchParams(new FormData(form));
  status.hidden = false;
  status.textContent = "Cargando tendencias…";
  error.hidden = true;
  results.hidden = true;
  try {
    const response = await fetch(`/api/trends?${params}`, { signal: controller.signal });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "No se pudieron consultar las tendencias.");
    render(payload);
    status.hidden = true;
  } catch (cause) {
    if (cause.name === "AbortError") return;
    status.hidden = true;
    error.hidden = false;
    errorMessage.textContent = cause.message;
  }
}
form.addEventListener("submit", (event) => {
  event.preventDefault();
  submit();
});
document.querySelector("#retry").addEventListener("click", submit);
