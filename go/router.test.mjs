import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCfTrace,
  parseGeojs,
  parseRegionOverride,
  buildDestination,
  targetForCountry,
  detectCountry,
  runRedirect,
  CF_TRACE_URL,
  GEO_FALLBACK_URL,
} from "./router.js";
import { CAMPAIGNS, getCampaign, getCampaignIdFromPath } from "./campaigns.js";

const campaign = CAMPAIGNS["2027"];
const TW = campaign.default;
const HK = campaign.hkmo;

function trace(loc) {
  return `fl=1\nh=www.cloudflare.com\nip=1.2.3.4\nloc=${loc}\nwarp=off\n`;
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function textResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => {
      throw new Error("not json");
    },
  };
}

function mockFetch(handler) {
  return async (url) => handler(String(url));
}

test("campaign path resolution", () => {
  assert.equal(getCampaignIdFromPath("/go/2027/"), "2027");
  assert.equal(getCampaignIdFromPath("/go/2027/index.html"), "2027");
  assert.equal(getCampaignIdFromPath("/2027"), "2027");
  assert.equal(getCampaignIdFromPath("/go/"), null);
  assert.equal(getCampaign("/go/2027/").hkmo, HK);
});

test("parseCfTrace reads loc=", () => {
  assert.equal(parseCfTrace(trace("TW")), "TW");
  assert.equal(parseCfTrace(trace("HK")), "HK");
  assert.equal(parseCfTrace(trace("MO")), "MO");
  assert.equal(parseCfTrace(trace("US")), "US");
  assert.equal(parseCfTrace(trace("hk")), "HK");
  assert.equal(parseCfTrace("no loc here\n"), null);
  assert.equal(parseCfTrace(""), null);
});

test("parseGeojs", () => {
  assert.equal(parseGeojs({ country: "HK" }), "HK");
  assert.equal(parseGeojs({ country_code: "mo" }), "MO");
  assert.equal(parseGeojs({ country: "Taiwan" }), null);
  assert.equal(parseGeojs(null), null);
});

test("region override is test-only and case-insensitive", () => {
  assert.equal(parseRegionOverride("?region=hk"), "hk");
  assert.equal(parseRegionOverride("?region=HK"), "hk");
  assert.equal(parseRegionOverride("?region=mo"), "hk");
  assert.equal(parseRegionOverride("?utm_source=x&region=tw"), "tw");
  assert.equal(parseRegionOverride("?region=us"), null);
  assert.equal(parseRegionOverride("?utm_source=x"), null);
});

test("buildDestination preserves UTM/fbclid and strips region", () => {
  const url = buildDestination(
    TW,
    "?utm_source=kol&fbclid=abc&region=hk&utm_campaign=2027",
    "#shop"
  );
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, TW);
  assert.equal(parsed.searchParams.get("utm_source"), "kol");
  assert.equal(parsed.searchParams.get("fbclid"), "abc");
  assert.equal(parsed.searchParams.get("utm_campaign"), "2027");
  assert.equal(parsed.searchParams.get("region"), null);
  assert.equal(parsed.hash, "#shop");
});

test("targetForCountry: HK/MO vs everyone else", () => {
  assert.equal(targetForCountry(campaign, "HK"), HK);
  assert.equal(targetForCountry(campaign, "MO"), HK);
  assert.equal(targetForCountry(campaign, "TW"), TW);
  assert.equal(targetForCountry(campaign, "US"), TW);
  assert.equal(targetForCountry(campaign, null), TW);
});

async function dest(search, fetchFn, extra = {}) {
  const replaced = [];
  const url = await runRedirect({
    campaign,
    search,
    hash: "",
    fetch: fetchFn,
    replace: (u) => replaced.push(u),
    ...extra,
  });
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0], url);
  return url;
}

test("mock trace TW → Taiwan site", async () => {
  const url = await dest("", mockFetch((u) => {
    assert.equal(u, CF_TRACE_URL);
    return textResponse(trace("TW"));
  }));
  assert.equal(url, TW);
});

test("mock trace HK → Hong Kong site", async () => {
  const url = await dest("?utm_source=kol", mockFetch(() => textResponse(trace("HK"))));
  assert.equal(new URL(url).origin + new URL(url).pathname, HK);
  assert.equal(new URL(url).searchParams.get("utm_source"), "kol");
});

test("mock trace MO → Hong Kong site", async () => {
  const url = await dest("", mockFetch(() => textResponse(trace("MO"))));
  assert.equal(url, HK);
});

test("mock trace US → Taiwan site (default)", async () => {
  const url = await dest("", mockFetch(() => textResponse(trace("US"))));
  assert.equal(url, TW);
});

test("Cloudflare failure falls back to geojs HK", async () => {
  const calls = [];
  const url = await dest("", mockFetch((u) => {
    calls.push(u);
    if (u === CF_TRACE_URL) throw new Error("network");
    if (u === GEO_FALLBACK_URL) return jsonResponse({ country: "HK", name: "Hong Kong" });
    throw new Error("unexpected " + u);
  }));
  assert.deepEqual(calls, [CF_TRACE_URL, GEO_FALLBACK_URL]);
  assert.equal(url, HK);
});

test("Cloudflare empty loc falls back to geojs MO", async () => {
  const url = await dest("", mockFetch((u) => {
    if (u === CF_TRACE_URL) return textResponse("ip=1.2.3.4\n");
    return jsonResponse({ country: "MO" });
  }));
  assert.equal(url, HK);
});

test("both providers fail → Taiwan default", async () => {
  const url = await dest("?fbclid=xyz", mockFetch(() => {
    throw new Error("down");
  }));
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, TW);
  assert.equal(parsed.searchParams.get("fbclid"), "xyz");
});

test("hard timeout (~1.5s) skips fallback and defaults to TW", async () => {
  let current = 0;
  const url = await dest("", async () => {
    current = 1500;
    return new Promise(() => {});
  }, {
    now: () => current,
    timeoutMs: 1500,
    setTimeout: (fn) => {
      fn();
      return 0;
    },
    clearTimeout: () => {},
  });
  assert.equal(url, TW);
});

test("timeout after CF leaves no time for fallback", async () => {
  let current = 0;
  const calls = [];
  const url = await dest("", async (u) => {
    calls.push(String(u));
    current = 1500;
    throw new Error("slow fail");
  }, {
    now: () => current,
    timeoutMs: 1500,
  });
  assert.deepEqual(calls, [CF_TRACE_URL]);
  assert.equal(url, TW);
});

test("?region=hk overrides geo (even if trace says TW)", async () => {
  let called = false;
  const url = await dest("?region=hk&utm_source=lihi", mockFetch(() => {
    called = true;
    return textResponse(trace("TW"));
  }));
  assert.equal(called, false);
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, HK);
  assert.equal(parsed.searchParams.get("utm_source"), "lihi");
  assert.equal(parsed.searchParams.get("region"), null);
});

test("?region=tw overrides geo (even if trace says HK)", async () => {
  const url = await dest("?region=TW", mockFetch(() => textResponse(trace("HK"))));
  assert.equal(url, TW);
});
