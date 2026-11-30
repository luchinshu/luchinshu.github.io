/**
 * Campaign geo-routing map.
 * To add a campaign: add an entry here and copy go/2027/index.html to go/<id>/index.html.
 */
export const CAMPAIGNS = {
  "2027": {
    name: "2027year",
    hkmo: "https://www.luchinshu-hk.com/HK27",
    default: "https://www.luchinshu.com/2027year",
  },
};

export function getCampaignIdFromPath(pathname) {
  const parts = String(pathname || "").split("/").filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    if (part === "index.html" || part === "go") continue;
    if (CAMPAIGNS[part]) return part;
  }
  return null;
}

export function getCampaign(idOrPath) {
  const id = CAMPAIGNS[idOrPath] ? idOrPath : getCampaignIdFromPath(idOrPath);
  if (!id || !CAMPAIGNS[id]) return null;
  return { id, ...CAMPAIGNS[id] };
}
