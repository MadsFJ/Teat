import assert from "node:assert/strict";
import test from "node:test";
import { afkod, fraButik, fraTilbud, laesSide, maaHentes, medSide, passer, tolk } from "../soegning/src/find.js";

test("ønsket tolkes", () => {
  assert.deepEqual(tolk("Frisk foie gras under 400 kr."), { q: "foie gras", max: 400 });
  assert.deepEqual(tolk("Jeg søger billig kaffe"), { q: "kaffe", max: null });
  assert.deepEqual(tolk("Rødvin max 80"), { q: "rødvin", max: 80 });
  assert.equal(tolk("PlayStation 5").q, "playstation 5");
});
test("ord skal passe", () => {
  assert.ok(passer("foie gras")("Foie Gras d'Oie Entier")); assert.ok(passer("kaffe")("Filterkaffe")); assert.ok(passer("entree")("Entrée"));
  assert.ok(!passer("foie gras cru")("Foie gras entier")); assert.ok(!passer("")("x")); assert.ok(passer("rødgrød på")("Rødgrød på glas"));
});
test("tilbud nær stedet", () => {
  const d = { stores: { a: { address: "A 1", lat: 55.5, lng: 9 }, b: { address: "B 2", lat: 55.48, lng: 9.13 } }, offers: [{ title: "Kaffe", price: 59, storeIds: ["a", "b"], dealer: { name: "REMA" }, source: { url: "https://x.dk" } }, { title: "Te", price: 5, source: { url: "https://x.dk" } }] };
  const r = fraTilbud(d, { lat: 55.48, lng: 9.14 }, "kaffe", 60);
  assert.equal(r.length, 1); assert.match(r[0].sted, /^B 2, 0,6 km/); assert.equal(fraTilbud(d, { lat: 55, lng: 9 }, "kaffe", 50).length, 0);
});
test("kendte webshops", () => {
  const w = [{ name: "Foie gras &#8211; hel", is_in_stock: true, permalink: "https://g.com/p/1", prices: { price: "46800", currency_code: "DKK", currency_minor_unit: 2 } }, { name: "Foie gras", permalink: "https://g.com/2", prices: { price: "100", currency_code: "EUR" } }];
  const r = fraButik("g.com", "woo", w, "foie gras", null);
  assert.equal(r.length, 1); assert.equal(r[0].pris_kr, 468); assert.equal(r[0].titel, "Foie gras – hel");
  assert.equal(fraButik("s.dk", "shopify", { resources: { results: { products: [{ title: "Foie gras", price: "99.00", available: true, url: "/products/f?_pos=1" }] } } }, "foie gras")[0].url, "https://s.dk/products/f");
});
test("pris fra vareside", () => {
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  assert.equal(laesSide(ld({ "@graph": [{ "@type": "Product", offers: { price: "469.00", priceCurrency: "DKK" } }] })).pris, 469);
  const s = laesSide(ld({ "@type": "Product", offers: [{ price: 5, priceCurrency: "DKK", availability: "http://schema.org/OutOfStock" }, { price: 9, priceCurrency: "DKK" }] }));
  assert.equal(s.pris, 9); assert.ok(s.fra);
  assert.equal(laesSide('<meta property="product:price:amount" content="1.299,50"><meta property="product:price:currency" content="DKK">').pris, 1299.5);
  assert.equal(laesSide('<meta itemprop="price" content="459.00"><meta itemprop="priceCurrency" content="DKK">').pris, 459);
  assert.equal(laesSide("<p>299 kr.</p>"), null); assert.equal(afkod("&#99999999;"), "&#99999999;");
});
test("fund holdes op mod siden", () => {
  const f = { url: "https://x.dk/a", pris_kr: 210, pris_note: "Pr. 500 g. Ikke bekræftet på siden." };
  const r = medSide(f, { pris: 250, valuta: "DKK" }, 7);
  assert.equal(r.pris_kr, 250); assert.equal(r.pris_note, "Pr. 500 g"); assert.equal(r.foer_kr, undefined);
  assert.equal(medSide(r, { pris: 199, valuta: "DKK" }).foer_kr, 250);
  assert.equal(medSide(f, { pris: 30, valuta: "EUR" }).pris_kr, 210); assert.equal(medSide(f, "vaek"), null);
  assert.ok(maaHentes("https://a.dk/x")); for (const u of ["http://a.dk", "https://127.0.0.1/", "https://pris.fejfer.net/", "https://a.dk:81/"]) assert.ok(!maaHentes(u), u);
});
