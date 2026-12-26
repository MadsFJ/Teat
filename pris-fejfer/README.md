# pris.fejfer.net – postnummersøgning

- `kopi-af-siden/`: kopi af den offentlige side (HTML, JS, CSS) hentet 26-12-2026.
  Det er den kompilerede kode; serverdelen og kildekoden er ikke med.
- `src/worker.js`: ligger foran hele siden. Svarer på stedsøgning, fletter
  specialbutikker ind i varesøgningen og sender alt andet uændret videre til
  den oprindelige worker `prisscanner`.
- `src/katalog.js`: egen worker (`pris-specialbutikker`), der læser butikkernes
  webshops. Varerne gemmes en time.
- `src/butikker.js`: listen over specialbutikker. Tilføj flere her.
- `src/visning.js`: små tekstrettelser i sidens kode ("Webshop" i stedet for
  afstand). De passer til den nuværende udgave af siden. Udgives `prisscanner`
  på ny, skal `SIDEFIL` og evt. rettelserne opdateres; indtil da vises siden
  uden specialbutikker, og resten virker stadig.
- `src/postnumre.json`: 1154 postnumre med koordinater, fra sidens egen søgning.
- `soegning/`: egen worker (`pris-soegning`) til "Søg på hele nettet". Siden
  lægger ønsker i en kø (Durable Object). En fast opgave i Claude henter køen
  med `POST /api/nettet/koe`, søger på nettet og afleverer fund med
  `POST /api/nettet/koe/<id>`. Siden starter opgaven ved hver søgning, når
  hemmeligheden `STARTNOEGLE` er sat; ellers tager de faste tidspunkter køen. Højst 20 om dagen.
  Adgangskoden sendes i headeren `x-soeg-token`; den gemmes kun som hash.
  Udgiv: `cd soegning && npx wrangler@4 deploy`.

Test: `node --test test/*.test.mjs`
Udgiv: `npx wrangler@4 deploy -c wrangler.katalog.jsonc && npx wrangler@4 deploy`
Fortryd: slet workeren `pris-postnummer` i Cloudflare; så er siden som før.
