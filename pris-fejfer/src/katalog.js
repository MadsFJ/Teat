// Henter én specialbutiks varer og returnerer kun det nødvendige.
// Egen worker, så en langsom butik aldrig kan vælte den almindelige søgning.
import { BUTIKKER, laes } from "./butikker.js";

export default {
  async fetch(request) {
    const [, b, k] = new URL(request.url).pathname.split("/");
    const kilde = BUTIKKER[b]?.kilder[k];
    if (!kilde) return new Response("Ukendt butik", { status: 404 });
    const svar = await fetch(kilde.url, { headers: { accept: "application/json", "user-agent": "prisscanner" }, signal: AbortSignal.timeout(5000) });
    if (!svar.ok) return new Response(`Butikken svarede ${svar.status}`, { status: 502 });
    return Response.json(laes(kilde, await svar.json()));
  },
};
