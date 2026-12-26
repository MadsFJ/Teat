# pris.fejfer.net – postnummersøgning

- `kopi-af-siden/`: kopi af den offentlige side (HTML, JS, CSS) hentet 26-12-2026.
  Det er den kompilerede kode; serverdelen og kildekoden er ikke med.
- `src/`: Cloudflare Worker, der kun svarer på `pris.fejfer.net/api/address`.
  Resten af siden kører uændret videre.
- `src/postnumre.json`: 1154 postnumre med koordinater, hentet fra sidens egen søgning.

Test: `node --test test/*.test.mjs`
Udgiv: `npx wrangler@4 deploy` (kræver login til Cloudflare)
Fortryd: slet workeren `pris-postnummer` i Cloudflare; så er siden som før.
