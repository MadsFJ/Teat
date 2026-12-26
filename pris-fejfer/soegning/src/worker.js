// "Søg på hele nettet". Workeren søger selv i tilbud og kendte webshops, tjekker priser
// på butikkernes sider og gentager de daglige søgninger. Kun når den finder for lidt,
// kommer ønsket i køen til en fast opgave i Claude, som finder nye steder.
import { DurableObject } from "cloudflare:workers";
import { fraButik, fraTilbud, laesSide, maaHentes, medSide, noegle, PLATFORME, tolk } from "./find.js";
import side from "./side.html";

const MAX_PR_DAG = 20;
const MAX_GEMTE = 30;
const MAX_FORKERTE = 10; // forkerte koder pr. IP pr. time
const MAX_FUND = 12;
const NOK_FUND = 5; // finder workeren mindst så mange, starter Claude ikke af sig selv
const DAGLIGT_UTC = 5 * 60 + 40; // minutter efter midnat
// Butikker, Prisscanner allerede kender (src/butikker.js), skal ikke spørges to gange.
const KENDTE = /(^|\.)(legourmand|osteposten|coolwines)\.dk$/;

async function hentTekst(url, accept, max = 1_500_000) {
  const r = await fetch(url, { headers: { accept, "accept-language": "da,en;q=0.7", "user-agent": "Mozilla/5.0 (compatible; Prisscanner/1.0; +https://pris.fejfer.net)" }, signal: AbortSignal.timeout(7000) });
  if (r.status === 404 || r.status === 410) return "vaek";
  if (!r.ok || !r.body) return (await r.body?.cancel(), null);
  const laeser = r.body.getReader(), dele = [];
  for (let n = 0; n < max; ) {
    const { done, value } = await laeser.read();
    if (done) return new Blob(dele).text();
    n += value.length;
    dele.push(value);
  }
  await laeser.cancel();
  return new Blob(dele).text();
}
const hentJson = async (url) => {
  try {
    return JSON.parse(await hentTekst(url, "application/json", 3_000_000));
  } catch {
    return null;
  }
};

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
      const r = await lager.opret({ tekst, sted, radius, daglig: !!d.daglig });
      if (r.fejl) return svar(r, 429);
      if (r.brugClaude) await lager.gemStart(await startClaude(env));
      return svar(await lager.liste(), 201);
    }
    if (method === "DELETE" && id) {
      await lager.slet(id);
      return svar(await lager.liste());
    }
    if (method === "POST" && del === "opdater") {
      await lager.opdater(id);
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
      CREATE TABLE IF NOT EXISTS opsaetning (navn TEXT PRIMARY KEY, vaerdi TEXT);
      CREATE TABLE IF NOT EXISTS webshop (host TEXT PRIMARY KEY, type TEXT, tjekket INT);`);
    const kolonner = this.raekker("PRAGMA table_info(oenske)").map((k) => k.name);
    if (!kolonner.includes("egne")) this.sql.exec("ALTER TABLE oenske ADD COLUMN egne TEXT");
    if (!kolonner.includes("claude")) this.sql.exec("ALTER TABLE oenske ADD COLUMN claude INT");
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

  // Går en opgave i stå, frigives søgningen efter en time.
  goerKlar() {
    this.sql.exec("UPDATE oenske SET status = 'koe' WHERE status = 'koerer' AND startet < ?", Date.now() - 36e5);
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
      this.sql.exec("UPDATE oenske SET status = 'koerer', fejl = NULL, startet = ? WHERE id = ?", Date.now(), s.id);
      this.sql.exec("INSERT INTO forbrug VALUES (?, 1) ON CONFLICT (dag) DO UPDATE SET antal = antal + 1", dag());
    }
    const kendte = this.raekker("SELECT host FROM webshop WHERE type <> ''").map((b) => b.host);
    return klar.map((s) => ({ ...s, kendte }));
  }
  async aflever(id, r, fejl) {
    const [s] = this.raekker("SELECT resultat FROM oenske WHERE id = ?", id);
    if (!s) return false;
    if (!fejl) {
      await this.laerButikker(r.fund.map((f) => f.url));
      r.fund = await this.tjekSider(r.fund);
    }
    if (fejl) this.sql.exec("UPDATE oenske SET status = 'fejl', fejl = ?, sidst = ? WHERE id = ?", fejl, Date.now(), id);
    else {
      const foer = s.resultat && new Set(JSON.parse(s.resultat).fund.map((f) => f.url));
      r.fund = r.fund.map((f) => ({ ...f, ny: !!foer && !foer.has(f.url) }));
      this.sql.exec("UPDATE oenske SET status = 'faerdig', fejl = NULL, claude = 1, resultat = ?, sidst = ? WHERE id = ?", JSON.stringify(r), Date.now(), id);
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
        ...this.samlet(s),
      })),
    };
  }
  samlet(s) {
    const r = s.resultat ? JSON.parse(s.resultat) : null, egne = s.egne ? JSON.parse(s.egne) : [];
    const vare = (f) => (f.url.includes("/products/") ? f.url.split("?")[0] : f.url);
    const set = new Set(egne.map(vare));
    return { claude: !!s.claude, opsummering: r?.opsummering, fund: [...egne, ...(r?.fund ?? []).filter((f) => !set.has(vare(f)))] };
  }

  // ---- Det, workeren klarer selv ----
  async egneFund({ tekst, sted, radius }) {
    const { q, max } = tolk(tekst);
    if (!q) return [];
    const butikker = this.raekker("SELECT host, type FROM webshop WHERE type <> '' ORDER BY tjekket DESC LIMIT 12").filter((b) => !KENDTE.test(b.host));
    const naer = async () => {
      const spoerg = async (sti) => (await this.env.FORSIDE.fetch("https://pris.fejfer.net" + sti, { signal: AbortSignal.timeout(9000) })).json();
      const [her] = (await spoerg("/api/address?q=" + encodeURIComponent(/\b\d{4}\b/.exec(sted)?.[0] ?? sted))).results ?? [];
      if (!her) return [];
      return fraTilbud(await spoerg(`/api/search?lat=${her.lat}&lng=${her.lng}&radius_km=${Math.min(radius || 50, 50)}&web=1&q=${encodeURIComponent(q)}`), her, q, max);
    };
    const svar = await Promise.allSettled([
      naer(),
      ...butikker.map(async (b) => fraButik(b.host, b.type, await hentJson(`https://${b.host}${PLATFORME[b.type].soeg(q)}`), q, max)),
    ]);
    for (const s of svar) if (s.status === "rejected") console.error("egen søgning", String(s.reason));
    if (svar.every((s) => s.status === "rejected")) throw Error("intet svar");
    const set = new Set();
    return svar.flatMap((s) => s.value ?? []).sort((a, b) => a.pris_kr - b.pris_kr).filter((f) => !set.has(noegle(f)) && set.add(noegle(f))).slice(0, 24);
  }
  tjekSider(fund) {
    return Promise.all(fund.map(async (f) => {
      if (!maaHentes(f.url)) return f;
      const html = await hentTekst(f.url, "text/html").catch(() => null);
      return medSide(f, html && html !== "vaek" ? laesSide(html) : html);
    })).then((l) => l.filter(Boolean));
  }
  /** Finder ud af, om nye butikker har en varesøgning, workeren kan bruge næste gang. */
  async laerButikker(urls) {
    const hosts = [...new Set(urls.filter(maaHentes).map((u) => new URL(u).hostname))]
      .filter((h) => !KENDTE.test(h) && !this.raekker("SELECT 1 FROM webshop WHERE host = ? AND tjekket > ?", h, Date.now() - 30 * 864e5).length).slice(0, 5);
    await Promise.all(hosts.map(async (h) => {
      const proev = await Promise.all(Object.entries(PLATFORME).map(async ([t, p]) => (p.kende(await hentJson(`https://${h}${p.proev}`)) ? t : "")));
      this.sql.exec("INSERT OR REPLACE INTO webshop VALUES (?, ?, ?)", h, proev.find(Boolean) ?? "", Date.now());
    }));
  }
  /** Ny egen søgning og pristjek. Bruger ikke Claude. */
  async opdater(id) {
    const [s] = this.raekker("SELECT * FROM oenske WHERE id = ?", id);
    if (!s) return;
    const r = s.resultat ? JSON.parse(s.resultat) : null;
    if (r) await this.laerButikker(r.fund.map((f) => f.url));
    const [egne, fund] = await Promise.all([this.egneFund(s).catch((e) => (console.error("egen søgning", String(e)), null)), r ? this.tjekSider(r.fund) : null]);
    if (egne) {
      const foer = s.egne && new Map(JSON.parse(s.egne).map((f) => [noegle(f), f]));
      for (const f of egne) {
        const g = foer?.get(noegle(f));
        f.ny = !!foer && !g;
        if (g && g.pris_kr !== f.pris_kr) f.foer_kr = g.pris_kr;
      }
      this.sql.exec("UPDATE oenske SET egne = ? WHERE id = ?", JSON.stringify(egne), id);
    }
    // Er Claude i mellemtiden kommet med nye fund, må de ikke overskrives.
    if (r) this.sql.exec("UPDATE oenske SET resultat = ? WHERE id = ? AND resultat = ?", JSON.stringify({ ...r, fund: fund.map((f) => ({ ...f, ny: false })) }), id, s.resultat);
    if (egne || r) this.sql.exec("UPDATE oenske SET sidst = ? WHERE id = ?", Date.now(), id);
  }

  naesteDaglige() {
    const n = new Date();
    if (n.getUTCHours() * 60 + n.getUTCMinutes() < DAGLIGT_UTC) return null;
    return this.raekker("SELECT id FROM oenske WHERE daglig = 1 AND coalesce(sidste_dag, '') < ? ORDER BY oprettet LIMIT 1", dag())[0]?.id;
  }
  async planlaeg() {
    if (!this.raekker("SELECT 1 FROM oenske WHERE daglig = 1 LIMIT 1").length) return this.ctx.storage.deleteAlarm();
    if (this.naesteDaglige()) return this.ctx.storage.setAlarm(Date.now() + 2000);
    const n = new Date();
    n.setUTCHours(0, DAGLIGT_UTC, 0, 0);
    if (n <= new Date()) n.setUTCDate(n.getUTCDate() + 1);
    await this.ctx.storage.setAlarm(n.getTime());
  }
  // Én søgning pr. alarm, så antallet af opslag pr. kald holdes nede.
  async alarm() {
    const id = this.naesteDaglige();
    if (id) {
      this.sql.exec("UPDATE oenske SET sidste_dag = ? WHERE id = ?", dag(), id);
      await this.opdater(id).catch((e) => console.error("daglig", e));
    }
    await this.planlaeg();
  }
  loft() {
    return this.iKoe() >= this.tilbage() ? `Dagens ${MAX_PR_DAG} søgninger er brugt. Prøv igen i morgen.` : null;
  }
  async opret({ tekst, sted, radius, daglig }) {
    if (this.raekker("SELECT count(*) n FROM oenske")[0].n >= MAX_GEMTE) return { fejl: `Du har ${MAX_GEMTE} gemte søgninger. Slet en først.` };
    const id = crypto.randomUUID();
    this.sql.exec("INSERT INTO oenske (id, tekst, sted, radius, daglig, status, sidste_dag, oprettet) VALUES (?, ?, ?, ?, ?, 'faerdig', ?, ?)",
      id, tekst, sted, radius, daglig ? 1 : 0, dag(), Date.now());
    await this.opdater(id);
    await this.planlaeg();
    const [s] = this.raekker("SELECT egne FROM oenske WHERE id = ?", id);
    const brugClaude = !!s && JSON.parse(s.egne ?? "[]").length < NOK_FUND && !this.loft();
    if (brugClaude) this.sql.exec("UPDATE oenske SET status = 'koe' WHERE id = ?", id);
    return { brugClaude };
  }
  koerIgen(id) {
    const fejl = this.loft();
    if (fejl) return fejl;
    this.sql.exec("UPDATE oenske SET status = 'koe', fejl = NULL WHERE id = ? AND status NOT IN ('koe', 'koerer')", id);
    return null;
  }
  async skiftDaglig(id) {
    this.sql.exec("UPDATE oenske SET daglig = 1 - daglig, sidste_dag = ? WHERE id = ?", dag(), id);
    await this.planlaeg();
  }
  slet(id) {
    this.sql.exec("DELETE FROM oenske WHERE id = ?", id);
  }
}
