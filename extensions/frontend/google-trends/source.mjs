export class TrendsValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "TrendsValidationError";
    this.code = "VALIDATION_ERROR";
    this.status = 400;
  }
}

export class TrendsSourceError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "TrendsSourceError";
    this.code = status === 429 ? "RATE_LIMITED" : "UPSTREAM_ERROR";
    this.status = status;
  }
}

function validate({ terms, geo, timeframe, hl }) {
  const parsed = (Array.isArray(terms) ? terms : typeof terms === "string" ? terms.split(",") : [])
    .map((term) => (typeof term === "string" ? term.trim() : ""))
    .filter(Boolean);
  if (
    !parsed.length ||
    parsed.length > 5 ||
    parsed.some(
      (term) =>
        term.length > 60 ||
        [...term].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127),
    )
  ) {
    throw new TrendsValidationError("Introduce entre 1 y 5 términos de hasta 60 caracteres.");
  }
  if (!/^[A-Z]{2}$/.test(geo))
    throw new TrendsValidationError("El país debe ser un código ISO de dos letras mayúsculas.");
  if (!["now 7-d", "today 3-m", "today 12-m", "today 5-y", "all"].includes(timeframe)) {
    throw new TrendsValidationError("Periodo no válido.");
  }
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(hl)) throw new TrendsValidationError("Idioma no válido.");
  return [...new Set(parsed)];
}

async function jsonResponse(response, label) {
  if (!response.ok) {
    const limited = response.status === 429 || response.status === 403;
    throw new TrendsSourceError(
      `${label}: Google Trends respondió ${response.status}.`,
      limited ? 429 : 502,
    );
  }
  try {
    return JSON.parse((await response.text()).replace(/^\)\]\}',?\s*/, ""));
  } catch {
    throw new TrendsSourceError(`${label}: respuesta JSON no válida.`);
  }
}

export async function fetchGoogleTrends({
  terms,
  geo = "ES",
  timeframe = "today 12-m",
  hl = "es",
  fetchImpl = fetch,
}) {
  const normalized = validate({ terms, geo, timeframe, hl });
  const request = {
    comparisonItem: normalized.map((q) => ({ q, geo, time: timeframe })),
    category: 0,
    property: "",
  };
  const exploreUrl = new URL("https://trends.google.com/trends/api/explore");
  exploreUrl.search = new URLSearchParams({ hl, tz: "0", req: JSON.stringify(request) });
  const explore = await jsonResponse(await fetchImpl(exploreUrl), "Explorar tendencias");
  const widget = explore.widgets?.find((item) => item.id === "TIMESERIES");
  if (!widget?.token || !widget.request?.request)
    throw new TrendsSourceError("Google Trends no devolvió el widget TIMESERIES.");
  const seriesUrl = new URL("https://trends.google.com/trends/api/widgetdata/timeseries");
  seriesUrl.search = new URLSearchParams({
    hl,
    tz: "0",
    req: JSON.stringify(widget.request.request),
    token: widget.token,
  });
  const series = await jsonResponse(await fetchImpl(seriesUrl), "Consultar series");
  const points = (series.default?.timelineData ?? []).map(({ time, value }) => ({
    date: new Date(Number(time) * 1000).toISOString().slice(0, 10),
    values: normalized.map((_, index) => {
      const raw = Number(value?.[index]);
      return Number.isFinite(raw) ? raw : null;
    }),
  }));
  return {
    terms: normalized,
    geo,
    timeframe,
    source: "Google Trends (unofficial widget endpoints)",
    points,
  };
}
