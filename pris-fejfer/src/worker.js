// Ligger foran pris.fejfer.net. Tilføjer postnummersøgning og specialbutikker;
// alt andet sendes uændret videre til den oprindelige side.
import postnumre from "./postnumre.json";
import { BUTIKKER, butikSomSted, tilbud } from "./butikker.js";
import { lavSoeg } from "./soeg.js";
import { retKode, retSide, SIDEFIL, VERSION } from "./visning.js";

// Hæv tallet, når butikkernes data læses på en ny måde.
const KATALOG_VERSION = 2;
const soeg = lavSoeg(postnumre);

function nytSvar(tekst, svar) {
  const headers = new Headers(svar.headers);
  for (const h of ["content-length", "content-encoding", "etag"]) headers.delete(h);
  return new Response(tekst, { status: svar.status, headers });
}

async function katalog(env, ctx, b, k) {
  const noegle = `https://pris.fejfer.net/__katalog/${KATALOG_VERSION}/${b}/${k}`;
  const gemt = await caches.default.match(noegle);
  if (gemt) return gemt.json();
  const svar = await env.KATALOG.fetch(`https://katalog/${b}/${k}`, { signal: AbortSignal.timeout(6000) });
  if (!svar.ok) throw Error(`${BUTIKKER[b].navn}: ${svar.status}`);
  const varer = await svar.json();
  ctx.waitUntil(caches.default.put(noegle, Response.json(varer, { headers: { "cache-control": "public, max-age=3600" } })));
  return varer;
}

async function specialbutikker(env, ctx, q) {
  const fundet = await Promise.all(
    BUTIKKER.map(async (butik, b) => {
      const dele = await Promise.allSettled(butik.kilder.map((_, k) => katalog(env, ctx, b, k)));
      for (const d of dele) if (d.status === "rejected") console.error("specialbutik", butik.id, String(d.reason));
      return { butik, offers: tilbud(butik, dele.flatMap((d) => d.value ?? []), q) };
    }),
  );
  return fundet.filter((f) => f.offers.length);
}

async function varesoegning(request, env, ctx, url) {
  const q = (url.searchParams.get("q") ?? "").slice(0, 80);
  url.searchParams.delete("web");
  const [svar, special] = await Promise.all([
    fetch(new Request(url, request)),
    specialbutikker(env, ctx, q).catch((e) => (console.error(e), [])),
  ]);
  if (!svar.ok || !special.length) return svar;
  const tekst = await svar.text();
  // Flettes ind som tekst, så store svar ikke skal læses og skrives om.
  const m = '"stores":{';
  const i = tekst.indexOf(m);
  const j = tekst.lastIndexOf('"offers":[');
  if (i < 0 || j < i || !tekst.endsWith("]}")) return nytSvar(tekst, svar);
  const indre = (o) => JSON.stringify(o).slice(1, -1);
  const steder = indre(Object.fromEntries(special.map((f) => [`web-${f.butik.id}`, butikSomSted(f.butik)])));
  const varer = indre(special.flatMap((f) => f.offers));
  const start = i + m.length;
  const ud =
    tekst.slice(0, start) + steder + (tekst[start] === "}" ? "" : ",") + tekst.slice(start, -2) +
    (tekst.at(-3) === "[" ? "" : ",") + varer + "]}";
  return nytSvar(ud, svar);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/soeg-nettet" || /^\/api\/nettet(\/|$)/.test(url.pathname)) return env.SOEGNING.fetch(request);
    if (request.method !== "GET") return fetch(request);

    if (url.pathname === "/api/address") {
      const results = soeg((url.searchParams.get("q") ?? "").slice(0, 80));
      // Intet fund her: lad den oprindelige side svare.
      if (!results.length) return fetch(request);
      return Response.json({ results }, { headers: { "cache-control": "public, max-age=3600" } });
    }
    if (url.pathname === "/api/search" && url.searchParams.has("web")) return varesoegning(request, env, ctx, url);

    if (url.pathname === "/") {
      const svar = await fetch(request);
      if (!svar.ok || !/text\/(html|x-component)/.test(svar.headers.get("content-type") ?? "")) return svar;
      return nytSvar(retSide(await svar.text()), svar);
    }
    if (url.pathname.endsWith(`/${SIDEFIL}`) && url.searchParams.get("v") === VERSION) {
      url.search = "";
      const svar = await fetch(new Request(url, { headers: { accept: "*/*" } }));
      if (!svar.ok) return svar;
      const kode = await svar.text();
      return nytSvar(retKode(kode) ?? kode, svar);
    }
    return fetch(request);
  },
};
