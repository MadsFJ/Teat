// "Søg på hele nettet". Siden gemmer ønsker i en kø; en fast opgave i Claude
// henter køen, søger på nettet og afleverer fundene her. Ingen API-nøgle.
import { DurableObject } from "cloudflare:workers";
import side from "./side.html";

const MAX_PR_DAG = 20;
const MAX_GEMTE = 30;
const MAX_FORKERTE = 10; // forkerte koder pr. IP pr. time
const MAX_FUND = 12;

const svar = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const dag = (t = Date.now()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Copenhagen" }).format(t);
const hash = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const ens = async (a, b) => crypto.subtle.timingSafeEqual(await hash(a), await hash(b));
const kort = (s, n) => String(s ?? "").trim().slice(0, n);

/** Starter den faste opgave i Claude med det samme. Fejler det, tager næste faste tidspunkt køen. */
async function startClaude(env) {
  if (!env.STARTNOEGLE) return false;
  try {
    const r = await fetch(env.START_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${env.STARTNOEGLE.trim()}`, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) console.error("start af Claude", r.status, (await r.text()).slice(0, 300));
    return r.ok;
  } catch (e) {
    console.error("start af Claude", String(e));
    return false;
  }
}

/** Kun fund med et rigtigt weblink slipper igennem. */
export function rensFund(liste) {
  return (Array.isArray(liste) ? liste : []).flatMap((f) => {
    let url;
    try {
      url = new URL(f.url);
    } catch {
      return [];
    }
    if (!/^https?:$/.test(url.protocol) || !kort(f.titel, 1)) return [];
    const pris = Number(f.pris_kr);
    return [{ titel: kort(f.titel, 160), butik: kort(f.butik, 100), sted: kort(f.sted, 140), pris_kr: f.pris_kr != null && pris > 0 && Number.isFinite(pris) ? pris : null,
      pris_note: kort(f.pris_note, 220), url: url.href, hvorfor: kort(f.hvorfor, 240) }];
  }).slice(0, MAX_FUND);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/soeg-nettet")
      return new Response(side, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-cache",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        },
      });
    if (!url.pathname.startsWith("/api/nettet")) return new Response("Ikke fundet", { status: 404 });

    const lager = env.SOEGNINGER.get(env.SOEGNINGER.idFromName("alle"));
    const [, , , id, del] = url.pathname.split("/");
    const { method } = request;
    let kode = "";
    try {
      kode = decodeURIComponent(request.headers.get("x-soeg-token") ?? "").trim();
    } catch {}

    // Kan kun kaldes, mens engangsnøglen OPSAETNING findes i Cloudflare.
    // Med { kode } i body sættes ejerens kode til siden, ellers Claudes nøgle fra headeren.
    if (method === "POST" && id === "opsaet") {
      const noegle = request.headers.get("x-opsaetning") ?? "";
      if (!env.OPSAETNING || !(await ens(noegle, env.OPSAETNING))) return svar({ fejl: "Ikke tilladt" }, 403);
      const valgt = (await request.json().catch(() => null))?.kode;
      if (valgt != null) kode = String(valgt).trim();
      if (kode.length < 8) return svar({ fejl: "Koden mangler eller er under 8 tegn." }, 400);
      await lager.saetKode(valgt != null ? "sidekode" : "kode", kode);
      return svar({ ok: (await lager.adgang(kode, "opsaetning")) === "ok" });
    }

    const adgang = await lager.adgang(kode, request.headers.get("cf-connecting-ip") ?? "ukendt");
    if (adgang === "mangler") return svar({ fejl: "Søgningen er ikke sat op endnu." }, 503);
    if (adgang === "spaerret") return svar({ fejl: "For mange forkerte koder. Vent en time." }, 429);
    if (adgang !== "ok") return svar({ fejl: "Forkert adgangskode." }, 401);

    if (id === "koe") {
      // Bruges af den faste opgave i Claude.
      if (method === "GET") return svar({ antal: await lager.antalKlar() });
      if (method === "POST" && !del) return svar({ soegninger: await lager.hentKoe() });
      if (method === "POST") {
        const d = await request.json().catch(() => null);
        if (!d || !(Array.isArray(d.fund) || d.fejl)) return svar({ fejl: "Send { opsummering, fund: [...] } eller { fejl }" }, 400);
        const fund = rensFund(d.fund);
        const ok = await lager.aflever(del, { opsummering: kort(d.opsummering, 800), fund }, kort(d.fejl, 300));
        return ok ? svar({ ok: true, gemt: fund.length }) : svar({ fejl: "Søgningen findes ikke længere" }, 404);
      }
    }
    if (method === "GET" && !id) return svar(await lager.liste());
    if (method === "POST" && !id) {
      const d = (await request.json().catch(() => null)) ?? {};
      const tekst = kort(String(d.tekst ?? "").replace(/[<>]/g, ""), 300);
      const sted = kort(String(d.sted ?? "").replace(/[<>]/g, ""), 80);
      if (tekst.length < 3) return svar({ fejl: "Skriv, hvad du leder efter." }, 400);
      if (!sted) return svar({ fejl: "Vælg et sted." }, 400);
      const radius = [0, 5, 10, 25, 50, 100].includes(d.radius) ? d.radius : 25;
      const fejl = await lager.opret({ tekst, sted, radius, daglig: !!d.daglig });
      if (fejl) return svar({ fejl }, 429);
      await lager.gemStart(await startClaude(env));
      return svar(await lager.liste(), 201);
    }
    if (method === "DELETE" && id) {
      await lager.slet(id);
      return svar(await lager.liste());
    }
    if (method === "POST" && del === "koer") {
      const fejl = await lager.koerIgen(id);
      if (fejl) return svar({ fejl }, 429);
      await lager.gemStart(await startClaude(env));
      return svar(await lager.liste());
    }
    if (method === "POST" && del === "daglig") {
      await lager.skiftDaglig(id);
      return svar(await lager.liste());
    }
    return svar({ fejl: "Ikke fundet" }, 404);
  },
};

export class Soegninger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS oenske (id TEXT PRIMARY KEY, tekst TEXT, sted TEXT, radius INT, daglig INT, status TEXT,
        fejl TEXT, resultat TEXT, sidst INT, startet INT, sidste_dag TEXT, oprettet INT);
      CREATE TABLE IF NOT EXISTS forbrug (dag TEXT PRIMARY KEY, antal INT);
      CREATE TABLE IF NOT EXISTS forkert (ip TEXT, tid INT);
      CREATE TABLE IF NOT EXISTS opsaetning (navn TEXT PRIMARY KEY, vaerdi TEXT);`);
  }
  raekker(q, ...a) {
    return this.sql.exec(q, ...a).toArray();
  }

  async saetKode(navn, kode) {
    const salt = crypto.randomUUID();
    this.sql.exec("INSERT OR REPLACE INTO opsaetning VALUES (?, ?)", navn, `${salt}:${hex(await hash(salt + kode))}`);
  }
  async adgang(kode, ip) {
    const gemte = this.raekker("SELECT vaerdi FROM opsaetning WHERE navn IN ('kode', 'sidekode')");
    if (!gemte.length) return "mangler";
    this.sql.exec("DELETE FROM forkert WHERE tid < ?", Date.now() - 36e5);
    if (this.raekker("SELECT count(*) n FROM forkert WHERE ip = ?", ip)[0].n >= MAX_FORKERTE) return "spaerret";
    for (const { vaerdi } of gemte) {
      const [salt, facit] = vaerdi.split(":");
      if (await ens(hex(await hash(salt + kode)), facit)) return "ok";
    }
    if (kode) this.sql.exec("INSERT INTO forkert VALUES (?, ?)", ip, Date.now());
    return "forkert";
  }

  gemStart(ok) {
    this.sql.exec("INSERT OR REPLACE INTO opsaetning VALUES ('straks', ?)", ok ? "1" : "0");
  }

  // Daglige søgninger kommer i kø ved dagens første hentning. Går en opgave i stå, frigives søgningen efter en time.
  goerKlar() {
    this.sql.exec("UPDATE oenske SET status = 'koe' WHERE status = 'koerer' AND startet < ?", Date.now() - 36e5);
    this.sql.exec("UPDATE oenske SET status = 'koe' WHERE daglig = 1 AND status IN ('faerdig', 'fejl') AND coalesce(sidste_dag, '') < ?", dag());
  }
  tilbage() {
    return Math.max(0, MAX_PR_DAG - (this.raekker("SELECT antal FROM forbrug WHERE dag = ?", dag())[0]?.antal ?? 0));
  }
  iKoe() {
    return this.raekker("SELECT count(*) n FROM oenske WHERE status = 'koe'")[0].n;
  }
  antalKlar() {
    this.goerKlar();
    return Math.min(this.iKoe(), this.tilbage());
  }
  hentKoe() {
    this.goerKlar();
    const klar = this.raekker("SELECT id, tekst, sted, radius FROM oenske WHERE status = 'koe' ORDER BY oprettet LIMIT ?", Math.min(5, this.tilbage()));
    for (const s of klar) {
      this.sql.exec("UPDATE oenske SET status = 'koerer', fejl = NULL, startet = ?, sidste_dag = ? WHERE id = ?", Date.now(), dag(), s.id);
      this.sql.exec("INSERT INTO forbrug VALUES (?, 1) ON CONFLICT (dag) DO UPDATE SET antal = antal + 1", dag());
    }
    return klar;
  }
  aflever(id, r, fejl) {
    const [s] = this.raekker("SELECT resultat FROM oenske WHERE id = ?", id);
    if (!s) return false;
    if (fejl) this.sql.exec("UPDATE oenske SET status = 'fejl', fejl = ?, sidst = ? WHERE id = ?", fejl, Date.now(), id);
    else {
      const foer = s.resultat && new Set(JSON.parse(s.resultat).fund.map((f) => f.url));
      r.fund = r.fund.map((f) => ({ ...f, ny: !!foer && !foer.has(f.url) }));
      this.sql.exec("UPDATE oenske SET status = 'faerdig', fejl = NULL, resultat = ?, sidst = ? WHERE id = ?", JSON.stringify(r), Date.now(), id);
    }
    return true;
  }

  liste() {
    return {
      brugt: MAX_PR_DAG - this.tilbage() + this.iKoe(),
      max: MAX_PR_DAG,
      straks: this.raekker("SELECT vaerdi FROM opsaetning WHERE navn = 'straks'")[0]?.vaerdi === "1",
      soegninger: this.raekker("SELECT * FROM oenske ORDER BY oprettet DESC").map((s) => ({
        id: s.id, tekst: s.tekst, sted: s.sted, radius: s.radius, daglig: !!s.daglig, status: s.status, fejl: s.fejl, sidst: s.sidst,
        ...(s.resultat && JSON.parse(s.resultat)),
      })),
    };
  }
  loft() {
    return this.iKoe() >= this.tilbage() ? `Dagens ${MAX_PR_DAG} søgninger er brugt. Prøv igen i morgen.` : null;
  }
  opret({ tekst, sted, radius, daglig }) {
    const fejl = this.loft();
    if (fejl) return fejl;
    if (this.raekker("SELECT count(*) n FROM oenske")[0].n >= MAX_GEMTE) return `Du har ${MAX_GEMTE} gemte søgninger. Slet en først.`;
    this.sql.exec("INSERT INTO oenske (id, tekst, sted, radius, daglig, status, oprettet) VALUES (?, ?, ?, ?, ?, 'koe', ?)",
      crypto.randomUUID(), tekst, sted, radius, daglig ? 1 : 0, Date.now());
    return null;
  }
  koerIgen(id) {
    const fejl = this.loft();
    if (fejl) return fejl;
    this.sql.exec("UPDATE oenske SET status = 'koe', fejl = NULL WHERE id = ? AND status NOT IN ('koe', 'koerer')", id);
    return null;
  }
  skiftDaglig(id) {
    this.sql.exec("UPDATE oenske SET daglig = 1 - daglig WHERE id = ?", id);
  }
  slet(id) {
    this.sql.exec("DELETE FROM oenske WHERE id = ?", id);
  }
}
