// Stedsøgning: finder alle postnumre for et tal, et bynavn eller en bydel.
const norm = (s) =>
  s.normalize("NFC").toLowerCase().replace(/\bkbh\b\.?/g, "københavn").replace(/[.,–-]/g, " ").replace(/\s+/g, " ").trim();

const nr = (fra, til = fra) => (kode) => kode >= fra && kode <= til;
const navn = (n) => (_, by) => by === n;

/** Københavnske bydele, i den rækkefølge de vises ved søgning på "København". */
const BYDELE = [
  { navn: "København K", match: navn("København K"), alias: ["indre by"] },
  { navn: "København V", match: navn("København V"), alias: ["vesterbro"] },
  { navn: "København N", match: nr(2200), alias: ["nørrebro"] },
  { navn: "København Ø", match: nr(2100), alias: ["østerbro"] },
  { navn: "København S", match: nr(2300), alias: ["amager", "islands brygge", "ørestad"] },
  { navn: "København NV", match: nr(2400), alias: ["nordvest", "bispebjerg"] },
  { navn: "København SV", match: nr(2450), alias: ["sydhavn", "sydhavnen"] },
  { navn: "Nordhavn", match: nr(2150), alias: [] },
  { navn: "Valby", match: nr(2500), alias: [] },
  { navn: "Vanløse", match: nr(2720), alias: [] },
  { navn: "Brønshøj", match: nr(2700), alias: ["husum"] },
  { navn: "Frederiksberg", match: nr(2000), alias: [] },
  { navn: "Frederiksberg C", match: navn("Frederiksberg C"), alias: [] },
];

const tilHit = ([kode, by, lat, lng]) => ({ label: by, detail: kode, lat, lng, precise: false });

// Postnumre uden egen placering i kilden ligger alle ved Rådhuspladsen.
const erReserve = ([, , lat, lng]) => lat === 55.6759 && lng >= 12.5655 && lng < 12.5662;

/** Midtpunktet af bydelens postnumre med en rigtig placering. */
function samlet(bydel, raekker) {
  if (raekker.length === 1) return tilHit(raekker[0]);
  const placeret = raekker.filter((r) => !erReserve(r));
  const snit = (i) => +(placeret.reduce((s, r) => s + r[i], 0) / placeret.length).toFixed(4);
  return {
    label: bydel.navn,
    detail: `hele bydelen, ${raekker[0][0]}–${raekker.at(-1)[0]}`,
    lat: snit(2),
    lng: snit(3),
    precise: false,
  };
}

export function lavSoeg(postnumre) {
  const bydele = BYDELE.map((b) => ({
    ...b,
    raekker: postnumre.filter(([kode, by]) => b.match(+kode, by)),
  })).filter((b) => b.raekker.length);

  return function soeg(tekst) {
    const q = norm(tekst);
    if (!q) return [];

    // "1550", "155" eller "1550 København V": tallet bestemmer.
    const tal = q.match(/^(\d{1,4})(?!\d)/)?.[1];
    if (tal) return postnumre.filter(([kode]) => kode.startsWith(tal)).map(tilHit);
    if (/^\d/.test(q)) return [];

    // "København V 1550": postnummer efter bynavnet.
    const sidst = q.match(/ (\d{4})$/)?.[1];
    if (sidst) return postnumre.filter(([kode]) => kode === sidst).map(tilHit);

    if (q.length >= 3 && "københavn".startsWith(q)) {
      const hits = bydele.map((b) => samlet(b, b.raekker));
      // "køb" kan også være en anden by, fx Købelev.
      const andre = postnumre.filter(([, by]) => norm(by).startsWith(q) && !norm(by).startsWith("københavn"));
      return [...hits, ...andre.map(tilHit)];
    }

    // En bestemt bydel: hele bydelen først, derefter hvert postnummer.
    const fundet = bydele.filter((b) => norm(b.navn) === q || (q.length >= 4 && b.alias.some((a) => a.startsWith(q))));
    const udvalgt = fundet.flatMap((b) =>
      b.raekker.length === 1 ? b.raekker.map(tilHit) : [samlet(b, b.raekker), ...b.raekker.map(tilHit)],
    );

    // Øvrige bynavne. En bydel med mange postnumre vises samlet på én linje.
    const brugt = new Set(fundet.flatMap((b) => b.raekker.map((r) => r[0])));
    const andre = [];
    for (const r of postnumre) {
      if (brugt.has(r[0]) || !norm(r[1]).startsWith(q)) continue;
      const b = bydele.find((x) => x.raekker.includes(r));
      for (const x of b ? b.raekker : [r]) brugt.add(x[0]);
      andre.push(b ? samlet(b, b.raekker) : tilHit(r));
    }
    return [...udvalgt, ...andre];
  };
}
