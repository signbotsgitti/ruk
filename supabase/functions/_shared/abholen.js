// RuK – Abholung beim Bank-Hub (Edge Function "ruk-abholen"). Läuft in Deno (Supabase) und in Node (Tests).
//
// Aufrufe:
//   POST …/functions/v1/ruk-abholen   Kopfzeile x-ruk-token: <Token einer Person>   (Knopf „Jetzt abholen“ in der App)
//   POST …/functions/v1/ruk-abholen   Kopfzeile x-ruk-cron:  <Geheimnis aus ruk_konfig>   (täglicher Zeitplan)
//
// Ablauf: Mit dem Zugangscode beim Bank-Hub (Abholstelle bankhub-lieferung) ab der gespeicherten Marke abholen.
// Übernommen werden nur Umsätze des Kontos, dessen IBAN auf die eingestellte Endung (0015) endet. Liefert der Bank-Hub
// weitere Konten, werden sie verworfen und die App zeigt einen Hinweis: So landen nie andere Konten bei R.
// Jeder Umsatz wird sofort mit dem öffentlichen Schlüssel der App verschlüsselt (Verfahren "h1" des Bank-Hubs).
import { importiereOeffentlich, stapel } from "./hybrid.js";

const SCHNITTSTELLE = "bankhub-lieferung/1";
const MAX_SEITEN = 40;

const json = (status, obj, extra = {}) => new Response(JSON.stringify(obj), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
});

/** Vergleich in gleichbleibender Zeit (für das Geheimnis des Zeitplans). */
function gleich(a, b) {
  a = String(a ?? ""); b = String(b ?? "");
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0 && a.length > 0;
}

const endung = (iban) => String(iban ?? "").replace(/\s+/g, "").slice(-4);

function corsKoepfe(origin, erlaubt) {
  if (!origin || !erlaubt.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "content-type, x-ruk-token, apikey, authorization, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

/**
 * deps: { db: { lesen(), stapel(p), ende(p), rolle(token) }, fetch, hubUrl, herkunft: [erlaubte Origins], jetzt?: () => Date }
 */
export function abholHandler(deps) {
  return async (req) => {
    const cors = corsKoepfe(req.headers.get("origin"), deps.herkunft ?? []);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return json(405, { fehler: "Nur POST" }, cors);

    let konf;
    try { konf = await deps.db.lesen(); } catch (e) { return json(500, { fehler: `Datenbank: ${e.message}` }, cors); }

    const cron = req.headers.get("x-ruk-cron");
    const token = req.headers.get("x-ruk-token");
    let wer = null;
    if (cron) wer = gleich(cron, konf.cron_geheim) ? "zeitplan" : null;
    else if (token) wer = await deps.db.rolle(token).catch(() => null);
    if (!wer) return json(401, { fehler: "Nicht angemeldet" }, cors);

    if (!konf.oeffentlich) return json(412, { fehler: "Die App ist noch nicht eingerichtet." }, cors);
    if (!konf.hub_code) return json(412, { fehler: "Der Zugangscode für den Bank-Hub fehlt (Einstellungen → Bank-Hub)." }, cors);

    try {
      return json(200, { ...(await abholen(deps, konf)), wer }, cors);
    } catch (e) {
      const fehler = String(e?.message ?? e).slice(0, 500);
      await deps.db.ende({ fehler }).catch(() => {});
      return json(502, { fehler }, cors);
    }
  };
}

/** Holt alle neuen Umsätze ab Marke. Wirft bei Fehlern (dann bleibt die Marke beim letzten gespeicherten Stapel). */
export async function abholen(deps, konf) {
  const verschluessle = await stapel(await importiereOeffentlich(konf.oeffentlich));
  let nach = Number(konf.marke) || 0;
  let neu = 0, verworfen = 0, konten = [], weitere = 0;
  for (let seite = 1; ; seite++) {
    if (seite > MAX_SEITEN) throw new Error("Bank-Hub liefert ungewöhnlich viele Seiten – Abholung abgebrochen");
    const r = await deps.fetch(`${deps.hubUrl}?nach=${nach}&max=500`, { headers: { "x-bankhub-code": konf.hub_code } });
    let d = {};
    try { d = await r.json(); } catch { /* keine JSON-Antwort */ }
    if (!r.ok) {
      if (r.status === 401) throw new Error("Bank-Hub lehnt den Zugangscode ab (Empfänger gelöscht?). Neuen Code eintragen.");
      throw new Error(`Bank-Hub ${r.status}: ${d.fehler ?? "ohne Angabe"}`);
    }
    if (d.schnittstelle !== SCHNITTSTELLE) throw new Error("Bank-Hub antwortet in unbekannter Form");

    const alle = Array.isArray(d.konten) ? d.konten : [];
    konten = alle.filter((k) => endung(k.iban) === konf.konto_endung);
    weitere = alle.length - konten.length;
    if (!konten.length) {
      throw new Error(`Der Bank-Hub liefert kein Konto mit der Endung ${konf.konto_endung}. ` +
        "Im Bank-Hub beim Empfänger das RuK-Konto auswählen.");
    }
    const ids = new Set(konten.map((k) => k.konto_id));
    const umsaetze = [];
    for (const u of Array.isArray(d.umsaetze) ? d.umsaetze : []) {
      if (!ids.has(u.konto_id)) { verworfen++; continue; }
      if (!u.id || !/^\d{4}-\d{2}-\d{2}$/.test(String(u.buchungstag))) continue;
      umsaetze.push({ id: String(u.id), lfd: Number(u.lfd), tag: u.buchungstag, daten: await verschluessle("ruk-umsatz", JSON.stringify(u)) });
    }
    const weiter = Number(d.weiter);
    const s = await deps.db.stapel({ umsaetze, ...(Number.isFinite(weiter) ? { marke: weiter } : {}) });
    neu += Number(s?.neu ?? 0);
    if (Number.isFinite(weiter)) nach = weiter;
    if (!d.mehr) break;
  }
  const hinweis = weitere > 0
    ? `Der Bank-Hub liefert ${weitere} weitere${weitere === 1 ? "s Konto" : " Konten"} mit. ` +
      "Die werden nicht übernommen. Im Bank-Hub beim Empfänger nur das RuK-Konto auswählen."
    : null;
  await deps.db.ende({ konten_enc: await verschluessle("ruk-konten", JSON.stringify(konten)), hinweis });
  return { neu, verworfen, konten: konten.length, hinweis, abgeholt_am: (deps.jetzt?.() ?? new Date()).toISOString() };
}

/** Datenbankzugriff über postgres.js (Edge Function, Rolle postgres). */
export function pgDb(sql) {
  const eins = async (q, p = []) => (await sql.unsafe(q, p))[0]?.r ?? null;
  return {
    lesen: () => eins("select public.ruk_dienst_lesen() as r"),
    stapel: (p) => eins("select public.ruk_dienst_stapel($1::text::jsonb) as r", [JSON.stringify(p)]),
    ende: (p) => eins("select public.ruk_dienst_ende($1::text::jsonb) as r", [JSON.stringify(p)]),
    rolle: (t) => eins("select public.ruk_dienst_rolle($1) as r", [String(t ?? "")]),
  };
}
