import { CAMPAIGNS, getCampaign } from "./campaigns.js";

export const DETECT_TIMEOUT_MS = 1500;
export const CF_TRACE_URL = "https://www.cloudflare.com/cdn-cgi/trace";
export const GEO_FALLBACK_URL = "https://get.geojs.io/v1/ip/country.json";


/** Parse loc=XX from a Cloudflare cdn-cgi/trace body. */
export function parseCfTrace(text) {
  const match = String(text || "").match(/(?:^|\n)loc=([A-Za-z]{2})[ \t]*(?:\n|$)/);
  return match ? match[1].toUpperCase() : null;
}

/** Parse a country code from geojs (or similar) JSON. */
export function parseGeojs(data) {
  if (!data || typeof data !== "object") return null;
  const code = String(data.country || data.country_code || "").trim();
  return /^[A-Za-z]{2}$/.test(code) ? code.toUpperCase() : null;
}

/**
 * Test-only override: ?region=hk|mo → HK/MO site, ?region=tw → Taiwan site.
 * Invalid or missing values are ignored so geo detection can run.
 */
export function parseRegionOverride(search) {
  const params = new URLSearchParams(
    String(search || "").startsWith("?") ? String(search).slice(1) : search || ""
  );
  const raw = (params.get("region") || "").trim().toLowerCase();
  if (raw === "hk" || raw === "mo") return "hk";
  if (raw === "tw") return "tw";
  return null;
}

/** Build the destination URL, copying inbound query/hash and stripping region=. */
export function buildDestination(baseUrl, search, hash) {
  const url = new URL(baseUrl);
  const params = new URLSearchParams(
    String(search || "").startsWith("?") ? String(search).slice(1) : search || ""
  );
  params.delete("region");
  for (const [key, value] of params) {
    url.searchParams.set(key, value);
  }
  if (hash) {
    url.hash = String(hash).startsWith("#") ? hash : `#${hash}`;
  }
  return url.toString();
}

export function targetForCountry(campaign, country) {
  if (country === "HK" || country === "MO" || country === "hk") return campaign.hkmo;
  return campaign.default;
}

async function fetchWithTimeout(fetchFn, url, timeoutMs, init, schedule, unschedule) {
  if (timeoutMs <= 0) throw new Error("timeout");
  const ac = new AbortController();
  const startTimer = schedule || setTimeout;
  const stopTimer = unschedule || clearTimeout;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = startTimer(() => {
      ac.abort();
      reject(Object.assign(new Error("timeout"), { name: "TimeoutError" }));
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([
      Promise.resolve().then(() =>
        fetchFn(url, { cache: "no-store", ...init, signal: ac.signal })
      ),
      timeout,
    ]);
    if (!res || !res.ok) throw new Error(res ? `http ${res.status}` : "no response");
    return res;
  } finally {
    stopTimer(timer);
  }
}

/**
 * Resolve ISO country: Cloudflare trace first, then geojs. Hard timeout
 * (default 1.5s) returns null so the caller can fall back to the TW site.
 */
export async function detectCountry(options = {}) {
  const fetchFn = options.fetch || globalThis.fetch;
  const now = options.now || (() => Date.now());
  const timeoutMs = options.timeoutMs ?? DETECT_TIMEOUT_MS;
  const start = now();
  const remaining = () => timeoutMs - (now() - start);

  try {
    const res = await fetchWithTimeout(
      fetchFn,
      CF_TRACE_URL,
      remaining(),
      undefined,
      options.setTimeout,
      options.clearTimeout
    );
    const country = parseCfTrace(await res.text());
    if (country) return country;
  } catch {
    // fall through to the backup API
  }

  if (remaining() <= 0) return null;

  try {
    const res = await fetchWithTimeout(
      fetchFn,
      GEO_FALLBACK_URL,
      remaining(),
      undefined,
      options.setTimeout,
      options.clearTimeout
    );
    const country = parseGeojs(await res.json());
    if (country) return country;
  } catch {
    // give up
  }

  return null;
}

/**
 * Decide the destination and call replace(url). Always resolves to a URL:
 * HK/MO → hkmo, everything else and any failure/timeout → default (TW).
 * @returns {Promise<string>}
 */
export async function runRedirect(options) {
  const campaign = options.campaign;
  if (!campaign || !campaign.hkmo || !campaign.default) {
    throw new Error("missing campaign");
  }

  const override = parseRegionOverride(options.search);
  let country = override === "hk" ? "HK" : override === "tw" ? "TW" : null;
  if (!override) {
    try {
      country = await detectCountry(options);
    } catch {
      country = null;
    }
  }

  const dest = buildDestination(
    targetForCountry(campaign, country),
    options.search,
    options.hash
  );
  if (typeof options.replace === "function") options.replace(dest);
  return dest;
}

function showManualLinks(campaign, search, hash) {
  const tw = document.getElementById("link-tw");
  const hk = document.getElementById("link-hk");
  if (tw) tw.href = buildDestination(campaign.default, search, hash);
  if (hk) hk.href = buildDestination(campaign.hkmo, search, hash);
}

export async function boot(options = {}) {
  const loc = options.location || (typeof location !== "undefined" ? location : null);
  if (!loc) return null;
  const campaign =
    options.campaign ||
    getCampaign(options.pathname || loc.pathname);
  if (!campaign) return null;

  const search = options.search ?? loc.search ?? "";
  const hash = options.hash ?? loc.hash ?? "";
  showManualLinks(campaign, search, hash);
  const manual = typeof document !== "undefined" ? document.getElementById("manual") : null;
  if (manual) {
    window.setTimeout(() => {
      manual.hidden = false;
    }, 2500);
  }

  const replace =
    options.replace ||
    ((url) => {
      loc.replace(url);
    });

  return runRedirect({
    campaign,
    search,
    hash,
    fetch: options.fetch,
    now: options.now,
    timeoutMs: options.timeoutMs,
    replace,
  });
}

const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";
if (isBrowser && !globalThis.LUCHINSHU_GO_NO_BOOT) {
  boot().catch(() => {
    const campaign = getCampaign(location.pathname);
    if (campaign) showManualLinks(campaign, location.search, location.hash);
  });
}

export { CAMPAIGNS, getCampaign };
