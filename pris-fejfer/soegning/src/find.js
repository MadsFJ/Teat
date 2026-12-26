// Det, workeren selv kan uden Claude: tilbud nær stedet, kendte webshops og prisen på en side.
const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/(?<!a)[\u0300-\u036f]/g, "").normalize("NFC").replace(/[^a-z0-9æøå]+/g, " ").trim();
const FYLD = new Set("en et den det de jeg vil gerne have har find finde søg søger købe køb billig billige billigst billigste god gode bedste frisk friske fersk ferske nær ved i på til for med og eller af kr kroner under over højst max maks maksimalt op stk tilbud pris priser".split(" "));

/** "Frisk foie gras under 400 kr." bliver til { q: "foie gras", max: 400 } */
export function tolk(tekst) {
  const m = /(?:under|højst|maks(?:imalt)?|max|op til|billigere end)\.?\s*(\d+(?:[.,]\d+)?)\s*(?:kr|kroner|,-|$)/i.exec(tekst);
  const rest = m ? tekst.slice(0, m.index) + " " + tekst.slice(m.index + m[0].length) : tekst;
  return { q: norm(rest).split(" ").filter((o) => o && !FYLD.has(o)).slice(0, 6).join(" "), max: m ? +m[1].replace(",", ".") : null };
}
export function passer(q) {
  const ord = norm(q).split(" ").filter(Boolean);
  return (titel) => {
    const t = norm(titel);
    return ord.length > 0 && ord.every((o) => (o.length < 5 ? ` ${t}`.includes(` ${o}`) : t.includes(o)));
  };
}
export const noegle = (f) => (f.egen ? `${f.url}|${f.titel}` : f.url);

const km = (a, b) => {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371;
};
const dato = (d) => new Date(d).toLocaleDateString("da-DK", { day: "numeric", month: "short", timeZone: "Europe/Copenhagen" });
const dkk = (n) => n.toLocaleString("da-DK", { maximumFractionDigits: 2 });

/** Tilbud fra Prisscanners egen søgning. */
export function fraTilbud(data, her, q, max, nu = Date.now()) {
  const ok = passer(q);
  return (data.offers ?? []).filter((o) => ok(o.title) && o.price > 0 && (!max || o.price <= max) && o.source?.url).map((o) => {
    const naer = o.web ? null : (o.storeIds ?? []).map((i) => data.stores?.[i]).filter(Boolean).map((s) => ({ s, km: km(her, s) })).sort((a, b) => a.km - b.km)[0];
    return {
      egen: true, titel: o.title, butik: o.dealer?.name ?? "",
      sted: o.web ? "Webshop" : naer ? `${naer.s.address || naer.s.name}, ${dkk(Math.round(naer.km * 10) / 10)} km` : "",
      pris_kr: o.price,
      pris_note: [o.size, o.unitPrice && `${dkk(o.unitPrice)} kr./${o.unit}`, !o.web && (Date.parse(o.validFrom) > nu ? `fra ${dato(o.validFrom)}` : o.validTo && `til og med ${dato(o.validTo)}`)].filter(Boolean).join(", "),
      url: o.source.url, hvorfor: o.web ? "" : "Tilbudsavis", bekraeftet: nu,
    };
  });
}

const ENT = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", oslash: "ø", aelig: "æ", aring: "å" };
export const afkod = (s) => String(s ?? "").replace(/&(#x?[0-9a-f]+|\w+);/gi, (h, k) => {
  if (k[0] !== "#") return ENT[k.toLowerCase()] ?? h;
  const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : h;
});

// Webshops, som har en åben varesøgning. Typen findes automatisk, når Claude har fundet butikken.
export const PLATFORME = {
  woo: { proev: "/wp-json/wc/store/v1/products?per_page=1", kende: (d) => Array.isArray(d) && !!d[0]?.prices, soeg: (q) => `/wp-json/wc/store/v1/products?per_page=20&search=${encodeURIComponent(q)}`,
    laes: (d) => (Array.isArray(d) ? d : []).filter((p) => p.is_in_stock !== false).map((p) => ({ titel: afkod(p.name), pris: +p.prices?.price / 10 ** (p.prices?.currency_minor_unit ?? 2), valuta: p.prices?.currency_code, url: p.permalink })) },
  shopify: { proev: "/products.json?limit=1", kende: (d) => Array.isArray(d?.products), soeg: (q) => `/search/suggest.json?resources[type]=product&resources[limit]=10&q=${encodeURIComponent(q)}`,
    laes: (d) => (d?.resources?.results?.products ?? []).filter((p) => p.available).map((p) => ({ titel: p.title, pris: +p.price, valuta: null, url: p.url })) },
};
export function fraButik(host, type, data, q, max, nu = Date.now()) {
  const ok = passer(q);
  return PLATFORME[type].laes(data).flatMap((v) => {
    const valuta = v.valuta ?? (host.endsWith(".dk") ? "DKK" : null);
    if (valuta !== "DKK" || !(v.pris > 0) || !ok(v.titel) || (max && v.pris > max) || !v.url) return [];
    const u = new URL(v.url, `https://${host}`);
    if (u.protocol !== "https:") return [];
    for (const k of [...u.searchParams.keys()]) if (k.startsWith("_")) u.searchParams.delete(k);
    return [{ egen: true, titel: v.titel.slice(0, 160), butik: host.replace(/^www\./, ""), sted: "Webshop", pris_kr: v.pris, pris_note: "", url: u.href, hvorfor: "", bekraeftet: nu }];
  });
}

const ITEMPROP = { "price:amount": "price", "price:currency": "priceCurrency", availability: "availability" };
/** Pris og lager fra en vareside, eller null hvis siden ikke oplyser det entydigt. */
export function laesSide(html) {
  const varer = [];
  const gaa = (x) => {
    if (Array.isArray(x)) return x.forEach(gaa);
    if (!x || typeof x !== "object") return;
    if ([x["@type"]].flat().some((t) => t === "Product" || t === "ProductGroup")) return void varer.push(x);
    gaa(x["@graph"]); gaa(x.mainEntity);
  };
  for (const [, j] of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi))
    try { gaa(JSON.parse(j.trim())); } catch {}
  if (varer.length) {
    const tilbud = [varer[0].offers, [varer[0].hasVariant].flat().map((v) => v?.offers)].flat(3).filter(Boolean).flatMap((o) => (o["@type"] === "AggregateOffer" && o.lowPrice == null && o.offers ? [o.offers].flat() : [o]));
    const priser = tilbud.map((o) => {
      const s = [o.priceSpecification].flat()[0] ?? {};
      return { pris: +(o.lowPrice ?? o.price ?? s.price), valuta: o.priceCurrency ?? s.priceCurrency, lager: String(o.availability ?? "") };
    }).filter((p) => p.pris > 0);
    if (priser.length) {
      const lager = priser.filter((p) => !/OutOfStock|SoldOut|Discontinued/i.test(p.lager));
      return { ...(lager.length ? lager : priser).sort((a, b) => a.pris - b.pris)[0], fra: priser.some((p) => p.pris !== priser[0].pris), udsolgt: !lager.length };
    }
  }
  const meta = (n) => {
    const t = html.match(new RegExp(`<meta[^>]*["'](?:og|product):${n}["'][^>]*>`, "i"))?.[0] ?? html.match(new RegExp(`<meta[^>]*itemprop=["']${ITEMPROP[n]}["'][^>]*>`, "i"))?.[0];
    return t && /content=["']([^"']+)/i.exec(t)?.[1];
  };
  const p = meta("price:amount"), pris = p && +(/,\d{1,2}$/.test(p) ? p.replace(/\./g, "").replace(",", ".") : p.replace(/,/g, ""));
  return pris > 0 ? { pris, valuta: meta("price:currency"), fra: false, udsolgt: /oos|out ?of ?stock/i.test(meta("availability") ?? "") } : null;
}

/** Sammenholder et fund med det, siden selv siger lige nu. */
export function medSide(f, side, nu = Date.now()) {
  if (side === "vaek") return null;
  if (!side || (side.valuta && side.valuta !== "DKK") || (!side.valuta && !new URL(f.url).hostname.endsWith(".dk"))) return { ...f, bekraeftet: null };
  const note = String(f.pris_note ?? "").split(/\s*(?:[,;]|(?<!\b(?:pr|ca|stk|kr))\.)(?=\s|$)\s*/i).filter((s) => s && !/^(pr|ca)\.?$|bekræft|søgeresultat|fra-pris|udsolgt/i.test(s)).join(", ");
  return { ...f, pris_kr: side.pris, foer_kr: f.bekraeftet && f.pris_kr && f.pris_kr !== side.pris ? f.pris_kr : f.foer_kr,
    pris_note: [side.udsolgt && "Udsolgt", side.fra && "Fra-pris", note].filter(Boolean).join(". "), bekraeftet: nu };
}

export function maaHentes(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.port && /\.[a-z]{2,}$/i.test(u.hostname) && !/(^|\.)fejfer\.net$|\.(local|internal)$/i.test(u.hostname);
  } catch { return false; }
}
