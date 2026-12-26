import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { lavSoeg } from "../src/soeg.js";

const data = JSON.parse(fs.readFileSync(new URL("../src/postnumre.json", import.meta.url)));
const soeg = lavSoeg(data);
const koder = (q) => soeg(q).map((r) => r.detail);

test("hvert postnummer kan findes, alene og med bynavn", () => {
  for (const [kode, by] of data) {
    assert.deepEqual(koder(kode), [kode]);
    assert.deepEqual(koder(`${kode} ${by}`), [kode]);
    assert.deepEqual(koder(`${by} ${kode}`), [kode]);
  }
});
test("hvert bynavn giver mindst ét resultat", () => {
  for (const [, by] of data) assert.ok(soeg(by).length, by);
});
test("delvist postnummer viser alle, ikke kun 6", () => {
  assert.equal(soeg("150").length, data.filter(([k]) => k.startsWith("150")).length);
  assert.ok(soeg("150").length > 6);
});
test("København viser bydelene", () => {
  for (const q of ["København", "kbh", "Kbh.", "køben"]) {
    const l = soeg(q).map((r) => r.label);
    for (const b of ["København K", "København V", "København Ø", "Valby"]) assert.ok(l.includes(b), `${q}: ${b}`);
  }
});
test("en bydel viser alle sine postnumre", () => {
  const v = data.filter((r) => r[1] === "København V").length;
  for (const q of ["København V", "kbh v", "Vesterbro"]) assert.equal(soeg(q).length, v + 1, q);
  assert.deepEqual(koder("Østerbro"), ["2100"]);
  assert.deepEqual(koder("amager"), ["2300"]);
});
test("andre byer virker som før", () => {
  assert.deepEqual(koder("Vejen"), ["6600"]);
  assert.deepEqual(koder("Frederiksberg C").length, 107);
  assert.ok(koder("Aarhus").includes("8000"));
  assert.deepEqual(soeg("findesikke"), []);
  assert.deepEqual(soeg("12345"), []);
});
test("ingen dubletter i en liste (siden bruger koordinat + navn som nøgle)", () => {
  for (const q of ["København", "København K", "København V", "Frederiksberg C", "Frederiksberg", "1"]) {
    const n = soeg(q).map((r) => `${r.lat},${r.lng},${r.label}`);
    assert.equal(new Set(n).size, n.length, q);
  }
});
