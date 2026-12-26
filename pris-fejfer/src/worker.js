// Svarer på pris.fejfer.net/api/address. Resten af siden rammes ikke af ruten.
import postnumre from "./postnumre.json";
import { lavSoeg } from "./soeg.js";

const soeg = lavSoeg(postnumre);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/api/address") return fetch(request);
    const results = soeg((url.searchParams.get("q") ?? "").slice(0, 80));
    // Intet fund her: lad den oprindelige side svare.
    if (!results.length) return fetch(request);
    return Response.json({ results }, { headers: { "cache-control": "public, max-age=3600" } });
  },
};
