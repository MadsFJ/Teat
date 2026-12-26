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
- `soegning/`: egen worker (`pris-soegning`) til "Søg på hele nettet". Claude søger
  på nettet i baggrunden, søgningerne gemmes i en Durable Object, og daglige
  søgninger kører tidligt om morgenen. Højst 20 om dagen (`MAX_PR_DAG`).
  Kræver hemmelighederne `ANTHROPIC_API_KEY` og `ADGANGSKODE` i Cloudflare.
  Udgiv: `cd soegning && npm install && npx wrangler@4 deploy` (før forsiden).

Test: `node --test test/*.test.mjs`
Udgiv: `npx wrangler@4 deploy -c wrangler.katalog.jsonc && npx wrangler@4 deploy`
Fortryd: slet workeren `pris-postnummer` i Cloudflare; så er siden som før.
