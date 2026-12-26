import Anthropic from "@anthropic-ai/sdk";
import { DurableObject } from "cloudflare:workers";
import { fejltekst, findPaaNettet } from "./claude.js";
import side from "./side.html";

const MAX_PR_DAG = 20;
const MAX_GEMTE = 30;
const MAX_FORKERTE = 10; // forkerte koder pr. IP pr. time

const svar = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const dag = (t = Date.now()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Copenhagen" }).format(t);

async function ens(a, b) {
  const h = (s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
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
    if (!env.ANTHROPIC_API_KEY || !env.ADGANGSKODE) return svar({ fejl: "Søgningen er ikke sat op endnu. ANTHROPIC_API_KEY og ADGANGSKODE mangler i Cloudflare." }, 503);

    const lager = env.SOEGNINGER.get(env.SOEGNINGER.idFromName("alle"));
    const ip = request.headers.get("cf-connecting-ip") ?? "ukendt";
    if (await lager.spaerret(ip)) return svar({ fejl: "For mange forkerte koder. Vent en time." }, 429);
    let kode = "";
    try {
      kode = decodeURIComponent(request.headers.get("x-kode") ?? "");
    } catch {}
    if (!(await ens(kode, env.ADGANGSKODE))) {
      if (kode) await lager.forkert(ip);
      return svar({ fejl: "Forkert adgangskode." }, 401);
    }

    const [, , , id, handling] = url.pathname.split("/");
    if (request.method === "GET" && !id) return svar(await lager.liste());
    if (request.method === "POST" && !id) {
      const d = await request.json().catch(() => ({}));
      const tekst = String(d.tekst ?? "").trim().slice(0, 300);
      const sted = String(d.sted ?? "").replace(/[<>]/g, "").trim().slice(0, 80);
      const radius = [0, 5, 10, 25, 50, 100].includes(d.radius) ? d.radius : 25;
      if (tekst.length < 3) return svar({ fejl: "Skriv, hvad du leder efter." }, 400);
      if (!sted) return svar({ fejl: "Vælg et sted." }, 400);
      const fejl = await lager.opret({ tekst: tekst.replace(/[<>]/g, ""), sted, radius, daglig: !!d.daglig });
      return fejl ? svar({ fejl }, 429) : svar(await lager.liste(), 201);
    }
    if (id && request.method === "DELETE") return await lager.slet(id), svar(await lager.liste());
    if (id && request.method === "POST" && handling === "koer") {
      const fejl = await lager.koerIgen(id);
      return fejl ? svar({ fejl }, 429) : svar(await lager.liste());
    }
    if (id && request.method === "POST" && handling === "daglig") {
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
      CREATE TABLE IF NOT EXISTS soegning (id TEXT PRIMARY KEY, tekst TEXT, sted TEXT, radius INT, daglig INT, status TEXT,
        fejl TEXT, resultat TEXT, sidst INT, sidste_dag TEXT, oprettet INT);
      CREATE TABLE IF NOT EXISTS forbrug (dag TEXT PRIMARY KEY, antal INT, dollars REAL);
      CREATE TABLE IF NOT EXISTS forkert (ip TEXT, tid INT);`);
  }
  raekker(q, ...a) {
    return this.sql.exec(q, ...a).toArray();
  }

  spaerret(ip) {
    this.sql.exec("DELETE FROM forkert WHERE tid < ?", Date.now() - 36e5);
    return this.raekker("SELECT count(*) n FROM forkert WHERE ip = ?", ip)[0].n >= MAX_FORKERTE;
  }
  forkert(ip) {
    this.sql.exec("INSERT INTO forkert VALUES (?, ?)", ip, Date.now());
  }

  brugt() {
    return this.raekker("SELECT antal FROM forbrug WHERE dag = ?", dag())[0]?.antal ?? 0;
  }
  iKoe() {
    return this.raekker("SELECT count(*) n FROM soegning WHERE status = 'koe'")[0].n;
  }
  loft() {
    return this.brugt() + this.iKoe() >= MAX_PR_DAG ? `Dagens ${MAX_PR_DAG} søgninger er brugt. Prøv igen i morgen.` : null;
  }

  liste() {
    return {
      brugt: this.brugt() + this.iKoe(),
      max: MAX_PR_DAG,
      soegninger: this.raekker("SELECT * FROM soegning ORDER BY oprettet DESC").map((s) => ({
        id: s.id, tekst: s.tekst, sted: s.sted, radius: s.radius, daglig: !!s.daglig, status: s.status, fejl: s.fejl, sidst: s.sidst,
        ...(s.resultat && JSON.parse(s.resultat)),
      })),
    };
  }

  async opret({ tekst, sted, radius, daglig }) {
    const fejl = this.loft();
    if (fejl) return fejl;
    if (this.raekker("SELECT count(*) n FROM soegning")[0].n >= MAX_GEMTE) return `Du har ${MAX_GEMTE} gemte søgninger. Slet en først.`;
    this.sql.exec("INSERT INTO soegning (id, tekst, sted, radius, daglig, status, oprettet) VALUES (?, ?, ?, ?, ?, 'koe', ?)",
      crypto.randomUUID(), tekst, sted, radius, daglig ? 1 : 0, Date.now());
    await this.planlaeg();
    return null;
  }
  async koerIgen(id) {
    const fejl = this.loft();
    if (fejl) return fejl;
    this.sql.exec("UPDATE soegning SET status = 'koe', fejl = NULL WHERE id = ? AND status NOT IN ('koe', 'koerer')", id);
    await this.planlaeg();
    return null;
  }
  async skiftDaglig(id) {
    this.sql.exec("UPDATE soegning SET daglig = 1 - daglig WHERE id = ?", id);
    await this.planlaeg();
  }
  async slet(id) {
    this.sql.exec("DELETE FROM soegning WHERE id = ?", id);
  }

  async planlaeg() {
    if (this.arbejder) return; // alarmen planlægger selv videre, når den er færdig
    if (this.iKoe()) return this.ctx.storage.setAlarm(Date.now());
    if (!this.raekker("SELECT 1 FROM soegning WHERE daglig = 1 LIMIT 1").length) return this.ctx.storage.deleteAlarm();
    // Næste daglige tjek ca. 05.40 UTC, dvs. tidlig morgen i Danmark.
    const n = new Date();
    n.setUTCHours(5, 40, 0, 0);
    if (n <= new Date()) n.setUTCDate(n.getUTCDate() + 1);
    await this.ctx.storage.setAlarm(n.getTime());
  }

  // Må aldrig kaste fejl: Cloudflare ville gentage kaldet, og så betales der igen.
  async alarm() {
    this.arbejder = true;
    try {
      // En søgning, der stadig "kører" her, blev afbrudt. Den gentages ikke af sig selv.
      this.sql.exec("UPDATE soegning SET status = 'fejl', fejl = 'Søgningen blev afbrudt. Prøv igen.' WHERE status = 'koerer'");
      const nu = new Date();
      if (nu.getUTCHours() * 60 + nu.getUTCMinutes() >= 340)
        this.sql.exec("UPDATE soegning SET status = 'koe' WHERE daglig = 1 AND status IN ('faerdig', 'fejl') AND coalesce(sidste_dag, '') < ?", dag());
      const [s] = this.raekker("SELECT * FROM soegning WHERE status = 'koe' ORDER BY oprettet LIMIT 1");
      if (s) await this.koer(s);
    } catch (e) {
      console.error("alarm", e);
    } finally {
      this.arbejder = false;
    }
    await this.planlaeg();
  }

  async koer(s) {
    if (this.brugt() >= MAX_PR_DAG) {
      this.sql.exec("UPDATE soegning SET status = 'fejl', fejl = 'Dagens søgninger er brugt.', sidste_dag = ? WHERE status = 'koe'", dag());
      return;
    }
    const d = dag();
    this.sql.exec("UPDATE soegning SET status = 'koerer', fejl = NULL, sidste_dag = ? WHERE id = ?", d, s.id);
    this.sql.exec("INSERT INTO forbrug VALUES (?, 1, 0) ON CONFLICT (dag) DO UPDATE SET antal = antal + 1", d);
    await this.ctx.storage.sync();
    let dollars = 0;
    try {
      const client = new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY, baseURL: this.env.ANTHROPIC_BASE_URL, timeout: 4 * 60_000, maxRetries: 1 });
      const r = await findPaaNettet(client, s);
      dollars = r.dollars;
      const foer = s.resultat && new Set(JSON.parse(s.resultat).fund.map((f) => f.url));
      r.fund = r.fund.map((f) => ({ ...f, ny: !!foer && !foer.has(f.url) }));
      this.sql.exec("UPDATE soegning SET status = 'faerdig', resultat = ?, sidst = ? WHERE id = ?", JSON.stringify(r), Date.now(), s.id);
    } catch (e) {
      dollars = e.dollars ?? 0;
      console.error("soegning", e);
      this.sql.exec("UPDATE soegning SET status = 'fejl', fejl = ?, sidst = ? WHERE id = ?", fejltekst(e), Date.now(), s.id);
    }
    this.sql.exec("UPDATE forbrug SET dollars = dollars + ? WHERE dag = ?", dollars, d);
  }
}
