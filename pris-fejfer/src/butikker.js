// Specialbutikker med webshop. Tilføj en butik her; "shopify" og "squarespace" kan læses direkte.
const shopify = (base, samlinger) =>
  samlinger.map((s) => ({ type: "shopify", base, url: `${base}${s}/products.json?limit=250` }));

export const BUTIKKER = [
  {
    id: "legourmand",
    navn: "Le Gourmand",
    adresse: "Værnedamsvej 3A, 1819 Frederiksberg",
    lat: 55.6728,
    lng: 12.5466,
    levering: "Fragt fra 55 kr., gratis fra 750 kr. Kan hentes gratis i butikken på Værnedamsvej 3A, 1819 Frederiksberg.",
    kilder: [
      { type: "squarespace", base: "https://www.legourmand.dk", url: "https://www.legourmand.dk/alle-produkter?format=json" },
    ],
  },
  {
    id: "osteposten",
    navn: "Osteposten",
    adresse: "Søgårdsvej 1, 2820 Gentofte",
    lat: 55.7493,
    lng: 12.5445,
    levering: "Fragt 85 kr., gratis fra 999 kr. Kan hentes gratis i butikken på Søgårdsvej 1, 2820 Gentofte.",
    kilder: shopify("https://osteposten.dk", [""]).flatMap((k) => [1, 2].map((n) => ({ ...k, url: `${k.url}&page=${n}` }))),
  },
  {
    id: "coolwines",
    navn: "Coolwines",
    adresse: "",
    lat: 57.7209,
    lng: 10.5839,
    levering: "Gratis fragt ved køb over 799 kr. Ellers kommer fragt oveni.",
    kilder: shopify("https://coolwines.dk", [
      "/collections/lafitte",
      "/collections/fangst",
      "/collections/krydderier",
      "/collections/chokolade",
      "/collections/fond-glace",
    ]),
  },
];

const rens = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
// "Les folies foie gras/fromages" er tilbehør, ikke foie gras eller ost.
const titel = (s) => rens(s).replace(/^Les folies (foie gras|fromages) - /i, "Les folies (tilbehør) - ");
const STANDARD = /^(default title|standard titel|1 stk\.?)$/i;

// Vare: { titel, variant, pris, foer, billede, url }. Kun varer på lager tages med.
export function laes(kilde, data) {
  if (kilde.type === "shopify")
    return (data.products ?? []).flatMap((p) =>
      /gift card/i.test(p.product_type)
        ? []
        : p.variants
            .filter((v) => v.available && +v.price > 0 && !/^([2-9]|\d\d+) ?stk/i.test(v.title))
            .map((v) => ({
              id: String(v.id),
              titel: titel(p.title),
              variant: STANDARD.test(v.title) ? "" : rens(v.title),
              pris: +v.price,
              foer: +v.compare_at_price > +v.price ? +v.compare_at_price : undefined,
              billede: (v.featured_image?.src ?? p.images?.[0]?.src) || undefined,
              url: `${kilde.base}/products/${p.handle}?variant=${v.id}`,
            })),
    );
  return (data.items ?? []).flatMap((i) =>
    (i.structuredContent?.variants ?? [])
      .filter((v) => (v.unlimited || v.qtyInStock > 0) && v.price > 0)
      .map((v) => ({
        id: v.id,
        titel: titel(i.title),
        variant: rens((v.optionValues ?? []).map((o) => o.value).join(", ")),
        pris: (v.onSale && v.salePrice ? v.salePrice : v.price) / 100,
        foer: v.onSale && v.salePrice ? v.price / 100 : undefined,
        billede: i.assetUrl ? `${i.assetUrl}?format=300w` : undefined,
        url: kilde.base + i.fullUrl,
      })),
  );
}

const norm = (s) =>
  s.normalize("NFD").replace(/[\u0300-\u0302\u0308\u0327]/g, "").toLowerCase().replace(/[^a-z0-9æøå\u030a]+/g, " ").normalize("NFC").trim();
// Danske ord for det samme som "foie gras".
const synonym = (q) => q.replace(/\b(foiegras|(ande|gåse|gaase)lever)\b/g, "foie gras");

export function matcher(sogning) {
  const ord = synonym(norm(sogning)).split(" ").filter(Boolean);
  if (!ord.some((o) => o.length >= 3)) return () => false;
  return (titel) => {
    const t = norm(titel).split(" ");
    return ord.every((o) => t.some((x) => (o.length < 3 ? x === o : x.startsWith(o))));
  };
}

const ENHED = { kg: ["kg", 1], g: ["kg", 0.001], gr: ["kg", 0.001], gram: ["kg", 0.001], l: ["l", 1], cl: ["l", 0.01], ml: ["l", 0.001] };
export function maengde(tekst, pris) {
  const m = /(?<![\d,.])(\d+(?:[.,]\d+)?)\s*(kg|gram|gr|g|cl|ml|l)(?![a-zæøå])/i.exec(tekst);
  if (!m) return {};
  const [unit, faktor] = ENHED[m[2].toLowerCase()];
  const antal = +m[1].replace(",", ".") * faktor;
  if (!antal) return {};
  return { size: `${m[1].replace(".", ",")} ${m[2].toLowerCase().replace(/^gr(am)?$/, "g")}`, unit, unitPrice: Math.round((pris / antal) * 100) / 100 };
}

/** Varer fra én butik som tilbud i det format, siden allerede viser. */
export function tilbud(butik, varer, sogning, nu = new Date()) {
  const passer = matcher(sogning);
  const set = new Set();
  return varer
    .filter((v) => passer(v.titel) && !set.has(v.id) && set.add(v.id))
    .map((v) => ({
      id: `web-${butik.id}-${v.id}`,
      title: v.variant && !v.titel.includes(v.variant) ? `${v.titel}, ${v.variant}` : v.titel,
      description: butik.levering,
      thumbUrl: v.billede,
      imageUrl: v.billede,
      price: v.pris,
      prePrice: v.foer,
      ...maengde(`${v.variant} ${v.titel}`, v.pris),
      validFrom: new Date(+nu - 864e5).toISOString(),
      validTo: new Date(+nu + 7 * 864e5).toISOString(),
      dealer: { id: `web-${butik.id}`, name: butik.navn },
      storeIds: [`web-${butik.id}`],
      web: true,
      source: { url: v.url },
    }));
}

export const butikSomSted = (b) => ({ id: `web-${b.id}`, name: b.navn, address: b.adresse, lat: b.lat, lng: b.lng, hours: [], web: true });
