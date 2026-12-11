// Lokaler Dev-Server ohne Supabase: statische Dateien aus public/, RPC wie PostgREST auf PGlite und die Edge Function
// ruk-abholen mit einem nachgebauten Bank-Hub (erfundene Buchungen). Daten nur im Speicher.
// Start: node scripts/dev-server.mjs [port]   – Einrichtungscode: DEV-CODE
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { abholHandler } from "../supabase/functions/_shared/abholen.js";

const PORT = Number(process.argv[2] ?? 8790);
const ROOT = new URL("../public/", import.meta.url).pathname;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".css": "text/css", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

const db = new PGlite();
await db.exec("do $$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; end $$;");
await db.exec(readFileSync(new URL("../supabase/2026-12-11-ruk-schema.sql", import.meta.url), "utf8"));
await db.exec("update public.ruk_konfig set einrichtung_hash = public.ruk_hash('DEV-CODE')");

// ---- nachgebauter Bank-Hub
const KONTO = { konto_id: "DEV-KONTO", iban: "DE00700000000000000015", name: "Muster GmbH", bank: "Musterbank",
  saldo: { betrag: process.env.DEV_SALDO ?? "41250.00", waehrung: "EUR", art: "CLBD", stichtag: "2026-12-10", abgerufen_am: "2026-12-11T04:23:41.000Z" } };
const ANDERES = { konto_id: "DEV-PRIVAT", iban: "DE00700000000000009999", name: "Privat", bank: "Musterbank", saldo: null };
let lfd = 100;
const u = (tag, betrag, name, zweck, konto = KONTO.konto_id) => ({ lfd: ++lfd, id: `dev${lfd}-1`, konto_id: konto, iban: konto === KONTO.konto_id ? KONTO.iban : ANDERES.iban,
  buchungstag: tag, valuta: tag, betrag, waehrung: "EUR", richtung: betrag.startsWith("-") ? "ausgang" : "eingang",
  gegenpartei: { name, iban: null }, verwendungszweck: zweck, buchungsart: betrag.startsWith("-") ? "Lastschrift" : "Gutschrift", roh: {} });
const BUCHUNGEN = [
  u("2026-11-03", "-299.00", "Muster Leasing GmbH", "Rate 11/2026 Vertrag 4711"),
  u("2026-11-28", "-2100.00", "K", "Gehalt 11/2026"),
  u("2026-12-01", "-299.00", "Muster Leasing GmbH", "Rate 12/2026 Vertrag 4711"),
  u("2026-12-01", "-120.00", "Muster Versicherung AG", "Kfz-Versicherung 12/2026"),
  u("2026-12-02", "-15.90", "Musterbank", "Kontoführung 11/2026"),
  u("2026-12-03", "-48.00", "Privat Händler", "nur privat", ANDERES.konto_id),
  u("2026-12-10", "-640.00", "Finanzamt München", "Lohnsteuer 11/2026"),
  u("2026-12-15", "50000.00", "Kunde AG", "Provision 2026"),
  u("2026-12-18", "-1890.00", "Juwelier Muster", "Rechnung 2026-55"),
];
// Zusätzliche erfundene Buchungen aus einer Datei (nur lokal): DEV_BUCHUNGEN=datei.json mit [{tag, betrag, name, zweck}]
if (process.env.DEV_BUCHUNGEN && existsSync(process.env.DEV_BUCHUNGEN)) {
  for (const b of JSON.parse(readFileSync(process.env.DEV_BUCHUNGEN, "utf8"))) BUCHUNGEN.push(u(b.tag, b.betrag, b.name, b.zweck));
  BUCHUNGEN.sort((a, b) => (a.buchungstag < b.buchungstag ? -1 : 1)).forEach((b, i) => { b.lfd = 101 + i; b.id = `dev${b.lfd}-1`; });
}
const hubFetch = async (url) => {
  const nach = Number(new URL(url).searchParams.get("nach"));
  const rest = BUCHUNGEN.filter((b) => b.lfd > nach);
  return new Response(JSON.stringify({ schnittstelle: "bankhub-lieferung/1", empfaenger: "RuK", stand: new Date().toISOString(),
    konten: [KONTO, ANDERES], umsaetze: rest, weiter: rest.length ? rest[rest.length - 1].lfd : nach, mehr: false }), { status: 200 });
};
const eins = async (q, p = []) => (await db.query(q, p)).rows[0]?.r ?? null;
const abholen = abholHandler({
  db: {
    lesen: () => eins("select public.ruk_dienst_lesen() as r"),
    stapel: (p) => eins("select public.ruk_dienst_stapel($1::jsonb) as r", [JSON.stringify(p)]),
    ende: (p) => eins("select public.ruk_dienst_ende($1::jsonb) as r", [JSON.stringify(p)]),
    rolle: (t) => eins("select public.ruk_dienst_rolle($1) as r", [t]),
  },
  fetch: hubFetch, hubUrl: "http://hub.local/functions/v1/bankhub-lieferung", herkunft: [],
});

async function rpc(fn, params) {
  if (!/^ruk_api_[a-z_]+$/.test(fn)) return [404, { message: "Unbekannte Funktion", code: "PGRST202" }];
  const keys = Object.keys(params ?? {});
  try {
    const r = await db.query(`select public.${fn}(${keys.map((k, i) => `${k} := $${i + 1}`).join(", ")}) as result`,
      keys.map((k) => (typeof params[k] === "object" && params[k] !== null ? JSON.stringify(params[k]) : params[k])));
    return [200, r.rows[0].result];
  } catch (err) {
    const code = err.code ?? "";
    return [/^PT\d{3}$/.test(code) ? Number(code.slice(2)) : 400, { message: err.message?.replace(/^.*?error:\s*/i, ""), code, details: err.detail }];
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const send = (status, body, type = "application/json") => { res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(body); };
  let raw = "";
  for await (const c of req) raw += c;
  if (url.pathname.startsWith("/rest/v1/rpc/") && req.method === "POST") {
    const [status, body] = await rpc(url.pathname.slice("/rest/v1/rpc/".length), raw ? JSON.parse(raw) : {});
    if (process.env.DEV_LOG) console.log(`${req.method} ${url.pathname} ${status}`);
    return send(status, JSON.stringify(body));
  }
  if (url.pathname === "/functions/v1/ruk-abholen") {
    const r = await abholen(new Request(`http://localhost${url.pathname}`, { method: req.method, headers: req.headers, body: req.method === "POST" ? raw : undefined }));
    return send(r.status, await r.text());
  }
  if (url.pathname === "/config.js") return send(200, 'export const SUPABASE_URL = ""; export const SUPABASE_ANON_KEY = "dev";', MIME[".js"]);
  let file = normalize(join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) return send(403, "forbidden", "text/plain");
  if (file.endsWith("/")) file += "index.html";
  if (!existsSync(file)) return send(404, "not found", "text/plain");
  send(200, readFileSync(file), MIME[extname(file)] ?? "application/octet-stream");
}).listen(PORT, () => console.log(`Dev-Server: http://localhost:${PORT}/  (Einrichtungscode: DEV-CODE)`));
