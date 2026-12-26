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
- `soegning/`: egen worker (`pris-soegning`) til "Søg på hele nettet".
  - Workeren søger selv (`src/find.js`): tilbud nær stedet, specialbutikker og
    webshops, den har lært at kende. Den læser priser på butikkernes sider og
    gentager de daglige søgninger ca. kl. 05.40 UTC. Det bruger ikke Claude.
  - Finder den under 5 varer (`NOK_FUND`), eller trykkes "Find flere med Claude",
    kommer søgningen i kø til en fast opgave i Claude (`/api/nettet/koe`), højst
    20 om dagen. Den startes straks, når hemmeligheden `STARTNOEGLE` er sat,
    ellers på de faste tidspunkter. Nye butikker derfra læres automatisk.
  - Adgangskoden sendes i headeren `x-soeg-token` og gemmes kun som hash.
  - Udgiv: `cd soegning && npx wrangler@4 deploy`.

Test: `node --test test/*.test.mjs`
Udgiv: `npx wrangler@4 deploy -c wrangler.katalog.jsonc && npx wrangler@4 deploy`
Fortryd: slet workeren `pris-postnummer` i Cloudflare; så er siden som før.
