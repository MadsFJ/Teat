import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { BUTIKKER, laes, maengde, matcher, tilbud } from "../src/butikker.js";
import { retKode, retSide, SIDEFIL } from "../src/visning.js";

const kopi = new URL("../kopi-af-siden/", import.meta.url);

test("rettelserne passer til den side, der ligger live", () => {
  const kode = fs.readFileSync(new URL(`_next/static/chunks/app/${SIDEFIL}`, kopi), "utf8");
  const ny = retKode(kode);
  assert.ok(ny);
  new Function(ny); // gyldig JavaScript
  assert.equal(retKode(ny), null);
  assert.ok(retSide(fs.readFileSync(new URL("index.html", kopi), "utf8")).includes(`${SIDEFIL}?v=`));
});
test("søgeord", () => {
  for (const q of ["foie gras", "Foie Gras", "foiegras", "andelever", "gåselever", "foie"]) assert.ok(matcher(q)("Foie gras af gås"), q);
  assert.ok(matcher("comte")("Comté 12 Måneder"));
  assert.ok(matcher("trøffel")("Sauce med trøffel"));
  assert.ok(!matcher("ost")("Toast"));
  assert.ok(!matcher("a")("Ande"));
});
test("mængde og kilopris", () => {
  assert.deepEqual(maengde("180 gram Foie", 300), { size: "180 g", unit: "kg", unitPrice: 1666.67 });
  assert.deepEqual(maengde("Crème - 20cl", 25), { size: "20 cl", unit: "l", unitPrice: 125 });
  assert.deepEqual(maengde("Comté 12 Måneder", 25), {});
});
test("udsolgte varer og gavekort er ikke med", () => {
  const k = { type: "shopify", base: "https://x.dk" };
  const v = (o) => ({ id: 1, title: "Default Title", price: "10.00", available: true, ...o });
  const p = (o) => ({ title: "Foie gras 100g", handle: "f", product_type: "", images: [], variants: [v()], ...o });
  const varer = laes(k, { products: [p(), p({ variants: [v({ available: false })] }), p({ product_type: "Gift Card" }), p({ variants: [v({ title: "3 stk" })] })] });
  assert.equal(varer.length, 1);
  const [t] = tilbud(BUTIKKER[0], varer, "foie gras");
  assert.equal(t.price, 10);
  assert.equal(t.unitPrice, 100);
});
