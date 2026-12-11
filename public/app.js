// RuK – Steuerung: Anmelden, Laden, Speichern, Formulare. Ansichten: ansichten.js. Rechnung: lib/rechnung.js.
// Alles, was in der Datenbank liegt, ist verschlüsselt; lesbar wird es erst hier auf dem Gerät.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import * as K from "./lib/schluessel.js";
import { schluesselpaar, importierePrivat, entschluessler } from "./lib/hybrid.js";
import { rechne, regelnAnwenden, planKandidaten, planVorschlag, ZIELE, ZIEL_TEXT, cent, istJahr, istDatum, istMonat } from "./lib/rechnung.js";
import { standardStart, pruefeStart, pruefeSerie, pruefePosten, pruefeRegel, pruefeZuordnung, importLesen, neueId, betragAus,
  startAusAbgleich, vortag, eur, eurE, esc, eingabeBetrag, datumText, monatName, zeitText, heuteBerlin } from "./lib/daten.js";
import * as V from "./ansichten.js";

const VERSION = "1.2.0";
const RPC_TIMEOUT_MS = 25000;
const NEU_LADEN_NACH_MS = 120000;

// Alle Apps unter …github.io teilen sich im Browser einen Speicher: eigener Präfix.
const P = "ruk:";
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(P + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(P + k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(P + k); } catch { /* egal */ } },
};
const $ = (sel, root = document) => root.querySelector(sel);
const app = $("#app");

const S = {
  phase: "start",             // start | laden | einrichten | anmelden | einladung | kennwort | bereit | fehler
  ladeText: "",
  fehlerText: null,
  master: null, zugang: null, dRoh: null, dKey: null,
  rolle: null, personen: [], konfig: {},
  eintraege: new Map(),       // id -> { wert, version, von, am }
  umsaetze: [], konten: [], protokoll: [], fehlerhaft: 0,
  start: null, serien: [], posten: [], regeln: [], zuordnungen: {},
  erg: null, heute: heuteBerlin(),
  tab: LS.get("tab", "uebersicht"),
  buchungsFilter: "offen",
  offeneJahre: null,          // null: nur das laufende Jahr offen
  einladungCode: null, einladungInfo: null, neuesKennwort: null,
  geladenAm: 0, beschaeftigt: false,
  blatt: null,                // offenes Formular { art, … }
};
if (!["uebersicht", "buchungen", "planung", "jahre", "einstellungen"].includes(S.tab)) S.tab = "uebersicht";

// ---------------------------------------------------------------- Datenbank

async function rpc(fn, params = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      body: JSON.stringify(params), signal: ctl.signal, cache: "no-store",
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(body.message ?? `Fehler ${res.status}`);
      e.status = res.status; e.code = body.code; e.detail = body.details ?? body.detail;
      throw e;
    }
    return body;
  } finally { clearTimeout(timer); }
}
function fehlertext(err) {
  if (err?.name === "OperationError") return "Die Daten lassen sich mit diesem Kennwort nicht lesen.";
  if (err?.name === "AbortError") return "Keine Antwort von der Datenbank. Später noch einmal versuchen.";
  if (!err?.status && err instanceof TypeError) return "Keine Verbindung. Netz prüfen und noch einmal versuchen.";
  if (err?.code === "PGRST202" || err?.status === 404) return "Die Datenbank kennt die App noch nicht (SQL-Skript fehlt).";
  if (err?.code === "PT401" || err?.status === 401) return err.message?.includes("Einrichtungscode") ? "Der Einrichtungscode passt nicht." : "Das Kennwort passt nicht.";
  if (err?.code === "PT410") return "Die Einladung ist abgelaufen. Bitte um eine neue.";
  if (err?.code === "PT409") return "Inzwischen hat jemand anderes etwas geändert. Die Daten sind neu geladen – bitte noch einmal.";
  return err?.message || "Unbekannter Fehler.";
}

// ---------------------------------------------------------------- Anmelden, Einrichten, Einladung

async function starten() {
  const m = location.hash.match(/einladung=([0-9A-Za-z-]+)/);
  if (m) {
    S.einladungCode = K.normalizeKennwort(m[1]);
    history.replaceState(null, "", location.pathname + location.search);
    S.phase = "laden"; S.ladeText = "Einladung wird geprüft …"; render();
    try {
      const z = await K.zugangAusMaster(await K.masterFromKennwort(S.einladungCode));
      S.einladungInfo = { ...(await rpc("ruk_api_einladung", { p_einladung: z.token })), zugang: z };
      S.phase = "einladung"; S.fehlerText = null;
    } catch (e) { S.phase = "einladung"; S.einladungInfo = null; S.fehlerText = fehlertext(e); }
    return render();
  }
  const gemerkt = LS.get("master");
  if (gemerkt) {
    S.master = K.fromB64(gemerkt);
    return laden(true);
  }
  S.phase = "laden"; S.ladeText = "Verbinde …"; render();
  try {
    const st = await rpc("ruk_api_status");
    S.phase = st.eingerichtet ? "anmelden" : "einrichten";
  } catch (e) { S.phase = "anmelden"; S.fehlerText = fehlertext(e); }
  render();
}

async function anmelden(kennwort) {
  const kw = K.normalizeKennwort(kennwort);
  if (!K.isKennwort(kw)) { S.fehlerText = `Das Kennwort hat ${K.KENNWORT_LEN} Zeichen (Buchstaben und Ziffern).`; return render(); }
  S.phase = "laden"; S.ladeText = "Kennwort wird geprüft …"; render();
  S.master = await K.masterFromKennwort(kw);
  await laden(true);
}

async function einrichten(code, rolle) {
  S.phase = "laden"; S.ladeText = "Schlüssel werden erzeugt …"; render();
  try {
    const kennwort = K.neuesKennwort();
    const master = await K.masterFromKennwort(kennwort);
    const zugang = await K.zugangAusMaster(master);
    const dRoh = K.neuerDatenschluessel();
    const dKey = await K.datenKey(dRoh);
    const paar = await schluesselpaar();
    const norm = K.normalizeKennwort(code); // Codes in Kennwort-Form: Groß/klein, Bindestriche und Verwechsler egal
    await rpc("ruk_api_einrichten", { p_code: K.isKennwort(norm) ? norm : String(code).trim(), p_rolle: rolle, p_token: zugang.token,
      p_schluessel: await K.verpacke(zugang.huelle, dRoh), p_oeffentlich: paar.oeffentlich,
      p_privat_enc: await K.encrypt(dKey, "ruk-privat", paar.privat) });
    S.master = master;
    LS.set("master", K.toB64(master));
    S.neuesKennwort = { kennwort: K.formatKennwort(kennwort), rolle, text: "eingerichtet" };
    S.phase = "kennwort"; render();
  } catch (e) { S.phase = "einrichten"; S.fehlerText = fehlertext(e); render(); }
}

async function einladungAnnehmen() {
  const info = S.einladungInfo;
  if (!info) return;
  S.phase = "laden"; S.ladeText = "Zugang wird eingerichtet …"; render();
  try {
    const dRoh = await K.entpacke(info.zugang.huelle, info.schluessel);
    const kennwort = K.neuesKennwort();
    const master = await K.masterFromKennwort(kennwort);
    const zugang = await K.zugangAusMaster(master);
    await rpc("ruk_api_einladung_annehmen", { p_einladung: info.zugang.token, p_token: zugang.token, p_schluessel: await K.verpacke(zugang.huelle, dRoh) });
    S.master = master;
    LS.set("master", K.toB64(master));
    S.neuesKennwort = { kennwort: K.formatKennwort(kennwort), rolle: info.rolle, text: "eingeladen" };
    S.einladungInfo = null; S.einladungCode = null;
    S.phase = "kennwort"; render();
  } catch (e) { S.phase = "einladung"; S.fehlerText = fehlertext(e); render(); }
}

// ---------------------------------------------------------------- Laden und Speichern

async function laden(ersterStart = false) {
  if (ersterStart) { S.phase = "laden"; S.ladeText = "Daten werden geladen …"; render(); }
  try {
    S.zugang = await K.zugangAusMaster(S.master);
    const r = await rpc("ruk_api_laden", { p_token: S.zugang.token });
    S.dRoh = await K.entpacke(S.zugang.huelle, r.schluessel);
    S.dKey = await K.datenKey(S.dRoh);
    const lies = entschluessler(await importierePrivat(await K.decrypt(S.dKey, "ruk-privat", r.konfig.privat_enc)));
    let fehlerhaft = 0;
    const eintraege = new Map();
    for (const e of r.eintraege) {
      try { eintraege.set(e.id, { wert: JSON.parse(await K.decrypt(S.dKey, K.fachVon(e.id), e.inhalt)), version: e.version, von: e.von, am: e.am }); }
      catch { fehlerhaft++; eintraege.set(e.id, { wert: null, version: e.version, von: e.von, am: e.am }); }
    }
    const umsaetze = [];
    for (const u of r.umsaetze) {
      try { umsaetze.push({ ...JSON.parse(await lies("ruk-umsatz", u.daten)), id: u.id, buchungstag: u.tag }); } catch { fehlerhaft++; }
    }
    let konten = [];
    if (r.konfig.konten_enc) { try { konten = JSON.parse(await lies("ruk-konten", r.konfig.konten_enc)); } catch { fehlerhaft++; } }
    const protokoll = [];
    for (const p of r.protokoll) {
      let wert = null;
      try { wert = JSON.parse(await K.decrypt(S.dKey, "ruk-protokoll", p.inhalt)); } catch { /* unlesbar */ }
      protokoll.push({ zeit: p.zeit, rolle: p.rolle, wert });
    }
    Object.assign(S, { rolle: r.rolle, personen: r.personen, konfig: r.konfig, eintraege, umsaetze, konten, protokoll, fehlerhaft,
      geladenAm: Date.now(), heute: heuteBerlin(), phase: "bereit", fehlerText: null });
    LS.set("master", K.toB64(S.master));
    ableiten();
    render();
    regelnAutomatisch();
  } catch (e) {
    if (e?.code === "PT401" || e?.name === "OperationError") {
      LS.del("master"); S.master = null; S.phase = "anmelden"; S.fehlerText = fehlertext(e);
    } else if (S.phase === "bereit") { meldung(fehlertext(e), true); return; }
    else { S.phase = "fehler"; S.fehlerText = fehlertext(e); }
    render();
  }
}

/** Aus den Einträgen die Arbeitsdaten bilden und neu rechnen. */
function ableiten() {
  const alle = [...S.eintraege.entries()].filter(([, e]) => e.wert);
  const von = (art) => alle.filter(([id]) => id.startsWith(art + ":")).map(([id, e]) => ({ ...e.wert, id: id.slice(art.length + 1) }));
  S.start = S.eintraege.get("einst:start")?.wert ?? standardStart(S.heute);
  S.serien = von("serie");
  S.posten = von("posten");
  S.regeln = von("regel");
  S.zuordnungen = Object.fromEntries(von("zuo").map((z) => [z.id, z]));
  const saldo = S.konten[0]?.saldo ?? null;
  S.erg = rechne({ start: S.start, serien: S.serien, posten: S.posten, umsaetze: S.umsaetze, zuordnungen: S.zuordnungen, heute: S.heute,
    saldo: saldo ? { betrag: saldo.betrag, stichtag: saldo.stichtag || String(saldo.abgerufen_am ?? "").slice(0, 10) || null } : null });
}

/** Schreibt Einträge (wert = null: löschen), alles oder nichts. Bei Konflikt: neu laden und Fehler werfen. */
async function speichern(liste, { stumm = false } = {}) {
  const aenderungen = [];
  for (const { id, wert } of liste) {
    aenderungen.push({ id, version: S.eintraege.get(id)?.version ?? 0,
      inhalt: wert === null ? null : await K.encrypt(S.dKey, K.fachVon(id), JSON.stringify(wert)) });
  }
  try {
    const r = await rpc("ruk_api_speichern", { p_token: S.zugang.token, p_aenderungen: aenderungen });
    const neu = new Map(r.versionen.map((v) => [v.id, v.version]));
    for (const { id, wert } of liste) {
      if (wert === null) S.eintraege.delete(id);
      else S.eintraege.set(id, { wert, version: neu.get(id), von: r.von, am: r.am });
    }
    ableiten();
  } catch (e) {
    if (e?.code === "PT409" && !stumm) await laden();
    throw e;
  }
}

async function protokolliere(text, extra = {}) {
  const wert = { text, ...extra };
  try {
    await rpc("ruk_api_protokoll", { p_token: S.zugang.token, p_inhalt: await K.encrypt(S.dKey, "ruk-protokoll", JSON.stringify(wert)) });
    S.protokoll.unshift({ zeit: new Date().toISOString(), rolle: S.rolle, wert });
  } catch (e) { meldung("Protokoll: " + fehlertext(e), true); }
}

/** Regeln auf noch nicht zugeordnete Buchungen anwenden (läuft nach jedem Laden). */
async function regelnAutomatisch() {
  if (!S.regeln.length || !S.erg?.eingang.length) return;
  const neu = regelnAnwenden({ start: S.start, serien: S.serien, posten: S.posten, zuordnungen: S.zuordnungen }, S.regeln, S.erg.eingang);
  const liste = Object.entries(neu).map(([id, z]) => ({ id: `zuo:${id}`, wert: z }));
  if (!liste.length) return;
  try {
    await speichern(liste, { stumm: true });
    meldung(`${liste.length} Buchung${liste.length === 1 ? "" : "en"} nach Regel zugeordnet.`);
    render();
  } catch (e) { if (e?.code === "PT409") await laden(); }
}

async function abholen() {
  if (S.beschaeftigt) return;
  S.beschaeftigt = true; meldung("Hole beim Bank-Hub ab …");
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/ruk-abholen`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-ruk-token": S.zugang.token }, body: "{}", cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.fehler ?? `Fehler ${res.status}`);
    await laden();
    meldung(body.neu ? `${body.neu} neue Buchung${body.neu === 1 ? "" : "en"}.` : "Keine neuen Buchungen.");
  } catch (e) { meldung(e instanceof TypeError ? "Keine Verbindung." : e.message, true); await laden(); }
  finally { S.beschaeftigt = false; render(); }
}

// ---------------------------------------------------------------- Nachfragen und Meldungen

let meldungTimer = null;
function meldung(text, fehler = false) {
  let el = $("#meldung");
  if (!el) { el = document.createElement("div"); el.id = "meldung"; el.setAttribute("role", "status"); document.body.append(el); }
  el.textContent = text; el.className = fehler ? "meldung fehler zeigen" : "meldung zeigen";
  clearTimeout(meldungTimer);
  meldungTimer = setTimeout(() => el.classList.remove("zeigen"), fehler ? 7000 : 3500);
}

/** Nachfrage als eigener Dialog. Gibt true/false zurück. */
function frage({ titel, text, ja = "Ja", nein = "Abbrechen", gefahr = false }) {
  return new Promise((resolve) => {
    const el = document.createElement("div");
    el.className = "dialog-huelle";
    el.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t">
      <h2 id="dlg-t">${esc(titel)}</h2><div class="dialog-text">${text}</div>
      <div class="knopfreihe rechts"><button class="knopf leicht" data-w="0">${esc(nein)}</button><button class="knopf${gefahr ? " gefahr" : ""}" data-w="1">${esc(ja)}</button></div></div>`;
    el.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-w]");
      if (!b) return;
      el.remove(); resolve(b.dataset.w === "1");
    });
    document.body.append(el);
    el.querySelector('[data-w="1"]').focus();
  });
}
/** Doppelte Nachfrage für geschützte Werte (Startwerte, Provisionen). */
async function doppelt(titel, aenderungHtml) {
  if (!(await frage({ titel, text: `<p>Diese Änderung betrifft die Grundlage der Verteilung:</p>${aenderungHtml}`, ja: "Weiter" }))) return false;
  return frage({ titel: "Wirklich ändern?", text: `${aenderungHtml}<p>Die Änderung wird mit deinem Kürzel (${S.rolle}) im Protokoll festgehalten.</p>`, ja: "Ja, ändern", gefahr: true });
}

// ---------------------------------------------------------------- Formulare (Blätter)

function blattOeffnen(blatt) { S.blatt = blatt; renderBlatt(); }
function blattZu() { S.blatt = null; $("#blatt")?.remove(); document.body.classList.remove("blatt-offen"); }
function renderBlatt() {
  let el = $("#blatt");
  if (!S.blatt) return blattZu();
  if (!el) { el = document.createElement("div"); el.id = "blatt"; el.className = "blatt-huelle"; document.body.append(el); }
  document.body.classList.add("blatt-offen");
  const scroll = el.querySelector(".blatt")?.scrollTop ?? 0;
  el.innerHTML = `<div class="blatt" role="dialog" aria-modal="true">${blattHtml(S.blatt)}</div>`;
  el.querySelector(".blatt").scrollTop = scroll;
}
const blattKopf = (titel) => `<div class="blatt-kopf"><h2>${titel}</h2><button class="knopf-rund" data-aktion="blatt-zu" aria-label="Schließen">${V.icon("zu")}</button></div>`;
const gewinnWahl = (name, wert) => `<fieldset class="wahl"><legend>Mindert den Gewinn der GmbH?</legend>
  ${[["ja", true, "Ja"], ["nein", false, "Nein"], ["offen", null, "Offen"]].map(([v, w, t]) => `<label><input type="radio" name="${name}" value="${v}"${wert === w ? " checked" : ""}> ${t}</label>`).join("")}</fieldset>`;
const gewinnAus = (v) => (v === "ja" ? true : v === "nein" ? false : null);

function blattHtml(b) {
  if (b.art === "zuordnen") return zuordnenHtml(b);
  if (b.art === "plan") return planHtml(b);
  if (b.art === "start") return startHtml(b);
  if (b.art === "hub") return hubHtml(b);
  if (b.art === "regel") return regelHtml(b);
  if (b.art === "einladung") return einladungHtml(b);
  if (b.art === "gruppe") {
    const inhalt = V.gruppenBlatt(S, b.jahr, b.ziel, b.key);
    return `${blattKopf(esc(b.titel))}${inhalt ?? '<p class="leise">Diese Zeile gibt es nicht mehr (geändert).</p>'}`;
  }
  return "";
}

// ---- Buchung zuordnen
function zuordnenOeffnen(id) {
  const u = S.umsaetze.find((x) => x.id === id);
  if (!u) return;
  const z = S.zuordnungen[id];
  const einfach = z && z.teile.length === 1;
  blattOeffnen({
    art: "zuordnen", id, modus: z ? (einfach ? z.teile[0].ziel : "aufteilen") : (cent(u.betrag) > 0 ? "einnahme" : ""),
    bez: einfach ? z.teile[0].bez : (u.gegenpartei?.name ?? ""), gewinn: einfach ? z.teile[0].mindertGewinn : null,
    plan: z ? (z.plan?.[0] ?? "") : null, regel: false,
    teile: z && !einfach ? z.teile.map((t) => ({ ...t, betrag: eingabeBetrag(t.betrag) })) : [
      { ziel: "R", betrag: eingabeBetrag(Math.round(cent(u.betrag) / 2) / 100), bez: "", mindertGewinn: null },
      { ziel: "K", betrag: eingabeBetrag((cent(u.betrag) - Math.round(cent(u.betrag) / 2)) / 100), bez: "", mindertGewinn: null }],
    fehler: null,
  });
}
function zuordnenHtml(b) {
  const u = S.umsaetze.find((x) => x.id === b.id);
  const c = cent(u.betrag);
  const ziele = [["R", "R"], ["K", "K"], ["firma", "Gemeinsam"], ["einnahme", "Einnahme"], ["neutral", "Zählt nicht"], ["aufteilen", "Aufteilen"]];
  const daten = { start: S.start, serien: S.serien, posten: S.posten, zuordnungen: S.zuordnungen };
  let planWahl = "";
  if (ZIELE.includes(b.modus)) {
    const kand = planKandidaten(daten, u, b.modus, u.id);
    if (b.plan === null) b.plan = planVorschlag(kand, c, b.modus); // freier Posten mit dem nächsten Betrag; Einnahmen: das Jahr
    planWahl = `<label>Mit Plan-Posten verknüpfen
      <select name="plan" data-feld="plan"><option value="">– keiner –</option>
      ${kand.map((k) => `<option value="${esc(k.ref)}"${k.ref === b.plan ? " selected" : ""}>${esc(k.bez)} · ${k.nurJahr ? k.datum.slice(0, 4) : monatName(k.monat)} · ${eur(k.betrag)}${k.status === "erledigt" ? " (erledigt)" : ""}${k.belegt ? " (schon verknüpft)" : ""}</option>`).join("")}
      </select></label>
      <p class="fuss">Verknüpft zählt die Buchung statt des geplanten Betrags. Fehlt noch etwas (z. B. Lohnsteuer im Folgemonat), zählt der Rest bis Ende des nächsten Monats. Bei einem Posten „erledigt“ ersetzt die Buchung den Betrag ganz.</p>`;
  }
  const name = u.gegenpartei?.name ?? "";
  const einfach = b.modus && b.modus !== "aufteilen";
  const summe = b.teile.reduce((s, t) => s + (cent(betragAus(t.betrag)) || 0), 0);
  return `${blattKopf("Buchung zuordnen")}
    <div class="buchung-info"><p class="gross ${c > 0 ? "pos" : "neg"}">${eur(c)}</p>
      <p><b>${esc(name || u.buchungsart || "Buchung")}</b> · ${datumText(u.buchungstag)}</p>
      ${u.verwendungszweck ? `<p class="leise">${esc(u.verwendungszweck)}</p>` : ""}
      ${u.buchungsart ? `<p class="leise">${esc(u.buchungsart)}</p>` : ""}</div>
    <form data-form="zuordnen" class="formular">
      <fieldset class="ziele"><legend>Gehört zu</legend>
        ${ziele.map(([v, t]) => `<label class="ziel-wahl ziel-${v}"><input type="radio" name="modus" value="${v}" data-feld="modus"${b.modus === v ? " checked" : ""}><span>${t}</span></label>`).join("")}
      </fieldset>
      ${einfach ? `
        <label>Bezeichnung<input name="bez" data-feld="bez" value="${esc(b.bez)}" maxlength="120"></label>
        ${b.modus !== "neutral" && b.modus !== "einnahme" ? gewinnWahl("gewinn", b.gewinn) : ""}
        ${planWahl}
        ${b.modus === "neutral" ? `<p class="fuss">„Zählt nicht“: z. B. eine Buchung, die schon in den Startwerten oder der Planung vor dem ${datumText(S.start.bankAb)} steckt.</p>` : ""}
        ${name ? `<label class="haken"><input type="checkbox" data-feld="regel"${b.regel ? " checked" : ""}> Künftige Buchungen von „${esc(name)}“ genauso zuordnen</label>` : ""}
      ` : ""}
      ${b.modus === "aufteilen" ? `<div class="teile">
        ${b.teile.map((t, i) => `<div class="teil">
          <select data-teil="${i}" data-teilfeld="ziel">${[...ZIELE, "neutral"].map((z) => `<option value="${z}"${t.ziel === z ? " selected" : ""}>${ZIEL_TEXT[z]}</option>`).join("")}</select>
          <input data-teil="${i}" data-teilfeld="betrag" inputmode="decimal" value="${esc(t.betrag)}" aria-label="Betrag">
          <input data-teil="${i}" data-teilfeld="bez" value="${esc(t.bez)}" placeholder="Bezeichnung" aria-label="Bezeichnung">
          ${b.teile.length > 1 ? `<button type="button" class="mini" data-aktion="teil-weg" data-i="${i}" aria-label="Zeile entfernen">${V.icon("zu")}</button>` : ""}
        </div>`).join("")}
        <button type="button" class="knopf klein leicht" data-aktion="teil-dazu">${V.icon("plus")} Zeile</button>
        <p class="fuss">Summe ${eur(summe)} von ${eur(c)}${summe !== c ? ` · <b class="warn">es fehlen ${eur(c - summe)}</b>` : " ✓"}. Beträge mit Vorzeichen wie die Buchung.</p>
      </div>` : ""}
      ${b.fehler ? `<p class="warn">${esc(b.fehler)}</p>` : ""}
      <div class="knopfreihe">
        <button class="knopf" type="submit"${b.modus ? "" : " disabled"}>Speichern</button>
        ${S.zuordnungen[b.id] ? `<button class="knopf leicht" type="button" data-aktion="zuordnung-weg">Zuordnung entfernen</button>` : ""}
      </div>
    </form>`;
}
async function zuordnenSpeichern() {
  const b = S.blatt;
  const u = S.umsaetze.find((x) => x.id === b.id);
  const z = b.modus === "aufteilen"
    ? { teile: b.teile.map((t) => ({ ziel: t.ziel, betrag: betragAus(t.betrag), bez: t.bez, mindertGewinn: t.mindertGewinn ?? null })), plan: [] }
    : { teile: [{ ziel: b.modus, betrag: Number(u.betrag), bez: b.bez, mindertGewinn: b.gewinn }], plan: b.plan && ZIELE.includes(b.modus) ? [b.plan] : [] };
  const p = pruefeZuordnung(z, u);
  if (p.fehler) { b.fehler = p.fehler.join(" · "); return renderBlatt(); }
  const liste = [{ id: `zuo:${u.id}`, wert: p.wert }];
  let regelText = "";
  if (b.regel && b.modus !== "aufteilen" && u.gegenpartei?.name) {
    const serie = b.plan?.startsWith("s:") ? b.plan.split(":")[1] : "";
    const r = pruefeRegel({ text: u.gegenpartei.name, feld: "gegenpartei", richtung: cent(u.betrag) > 0 ? "eingang" : "ausgang",
      ziel: b.modus, bez: b.bez, mindertGewinn: b.gewinn, serie });
    if (r.wert) { liste.push({ id: `regel:${neueId()}`, wert: r.wert }); regelText = r.wert.text; }
  }
  try {
    await speichern(liste);
    blattZu(); render();
    meldung(regelText ? `Zugeordnet. Neue Regel für „${regelText}“.` : "Zugeordnet.");
    if (regelText) regelnAutomatisch();
  } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
}

// ---- Plan-Posten (einmalig oder monatlich)
function planOeffnen(id, ziel) {
  if (id) {
    const [art, key] = id.split(":");
    const x = (art === "serie" ? S.serien : S.posten).find((y) => y.id === key);
    if (!x) return;
    blattOeffnen({ ...x, art: "plan", id, typ: art, betrag: eingabeBetrag(x.betrag), nurJahr: art === "posten" && istJahr(x.datum),
      bis: x.bis ?? "", fehler: null });
  } else {
    blattOeffnen({ art: "plan", id: null, typ: "posten", ziel, bez: "", betrag: "", datum: S.heute, nurJahr: false, status: "geplant",
      von: S.heute.slice(0, 7), bis: "", tag: 1, mindertGewinn: null, notiz: "", fehler: null });
  }
}
function planHtml(b) {
  const neu = !b.id;
  const zielWahl = `<fieldset class="ziele ziele-4"><legend>Gehört zu</legend>
    ${ZIELE.map((z) => `<label class="ziel-wahl ziel-${z}"><input type="radio" name="ziel" value="${z}" data-feld="ziel"${b.ziel === z ? " checked" : ""}><span>${ZIEL_TEXT[z]}</span></label>`).join("")}</fieldset>`;
  const typWahl = neu ? `<fieldset class="wahl"><legend>Rhythmus</legend>
    <label><input type="radio" name="typ" value="posten" data-feld="typ"${b.typ === "posten" ? " checked" : ""}> einmalig</label>
    <label><input type="radio" name="typ" value="serie" data-feld="typ"${b.typ === "serie" ? " checked" : ""}> monatlich</label></fieldset>` : "";
  const einmalig = b.typ === "posten" ? `
    <label class="haken"><input type="checkbox" data-feld="nurJahr"${b.nurJahr ? " checked" : ""}> Nur das Jahr ist bekannt</label>
    ${b.nurJahr
      ? `<label>Jahr<input name="jahr" data-feld="datumJahr" inputmode="numeric" maxlength="4" value="${esc(String(b.datum).slice(0, 4))}"></label>`
      : `<label>Datum<input type="date" data-feld="datum" value="${esc(istDatum(b.datum) ? b.datum : "")}"></label>`}
    <fieldset class="wahl"><legend>Stand</legend>
      ${[["geplant", "geplant"], ["erledigt", "erledigt (ohne Bankbuchung)"], ["entfaellt", "entfällt"]].map(([v, t]) => `<label><input type="radio" name="status" value="${v}" data-feld="status"${b.status === v ? " checked" : ""}> ${t}</label>`).join("")}
    </fieldset>` : `
    <div class="zweispaltig">
      <label>Ab Monat<input type="month" data-feld="von" value="${esc(b.von ?? "")}" placeholder="JJJJ-MM"></label>
      <label>Bis Monat (leer = offen)<input type="month" data-feld="bis" value="${esc(b.bis ?? "")}" placeholder="JJJJ-MM"></label>
    </div>
    <label>Tag im Monat<input data-feld="tag" inputmode="numeric" value="${esc(b.tag ?? 1)}" maxlength="2"></label>`;
  return `${blattKopf(neu ? "Neuer Posten" : "Posten bearbeiten")}
    <form data-form="plan" class="formular">
      <label>Bezeichnung<input data-feld="bez" value="${esc(b.bez)}" maxlength="120" required></label>
      ${zielWahl}${typWahl}
      <label>Betrag in €${b.typ === "serie" ? " je Monat" : ""}<input data-feld="betrag" inputmode="decimal" value="${esc(b.betrag)}" required></label>
      ${einmalig}
      ${b.ziel !== "einnahme" ? gewinnWahl("gewinn", b.mindertGewinn) : ""}
      <label>Notiz<textarea data-feld="notiz" rows="2" maxlength="500">${esc(b.notiz ?? "")}</textarea></label>
      ${b.ziel === "einnahme" || S.blatt.zielVorher === "einnahme" ? `<p class="fuss">${V.icon("schloss")} Einnahmen ändern nur mit doppelter Nachfrage; die Änderung steht im Protokoll.</p>` : ""}
      ${b.fehler ? `<p class="warn">${esc(b.fehler)}</p>` : ""}
      <div class="knopfreihe">
        <button class="knopf" type="submit">Speichern</button>
        ${neu ? "" : `<button class="knopf leicht gefahr-text" type="button" data-aktion="plan-loeschen">Löschen</button>`}
      </div>
    </form>`;
}
function planWertAusBlatt(b) {
  if (b.typ === "serie") {
    const alt = b.id ? S.serien.find((s) => s.id === b.id.split(":")[1]) : null;
    return pruefeSerie({ bez: b.bez, ziel: b.ziel, betrag: betragAus(b.betrag), von: b.von, bis: b.bis || null, tag: Number(b.tag),
      mindertGewinn: b.ziel === "einnahme" ? null : b.mindertGewinn, notiz: b.notiz, ausnahmen: alt?.ausnahmen ?? {} });
  }
  return pruefePosten({ bez: b.bez, ziel: b.ziel, betrag: betragAus(b.betrag), datum: b.nurJahr ? String(b.datum).slice(0, 4) : b.datum,
    status: b.status, mindertGewinn: b.ziel === "einnahme" ? null : b.mindertGewinn, notiz: b.notiz });
}
const planBeschreibung = (w) => `${esc(w.bez)}: ${eurE(w.betrag)}${w.von ? " je Monat" : ""} · ${esc(w.von ? `${w.von}–${w.bis ?? "offen"}` : w.datum)}${w.status && w.status !== "geplant" ? ` · ${w.status === "erledigt" ? "erledigt" : "entfällt"}` : ""}`;
async function planSpeichern() {
  const b = S.blatt;
  const p = planWertAusBlatt(b);
  if (p.fehler) { b.fehler = p.fehler.join(" · "); return renderBlatt(); }
  const id = b.id ?? `${b.typ}:${neueId()}`;
  const alt = b.id ? S.eintraege.get(b.id)?.wert : null;
  const geschuetzt = p.wert.ziel === "einnahme" || alt?.ziel === "einnahme";
  if (geschuetzt) {
    const html = `<p>${alt ? `Vorher: ${planBeschreibung(alt)}<br>` : ""}${alt ? "Neu" : "Neue Einnahme"}: ${planBeschreibung(p.wert)}</p>`;
    if (!(await doppelt(alt ? "Einnahme ändern" : "Einnahme anlegen", html))) return;
  }
  try {
    await speichern([{ id, wert: p.wert }]);
    if (geschuetzt) await protokolliere(`${alt ? "Einnahme geändert" : "Einnahme angelegt"}: ${alt ? `${planBeschreibung(alt)} → ` : ""}${planBeschreibung(p.wert)}`.replace(/<[^>]+>/g, ""));
    blattZu(); render(); meldung("Gespeichert.");
  } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
}
async function planLoeschen() {
  const b = S.blatt;
  const alt = S.eintraege.get(b.id)?.wert;
  if (!alt) return;
  const verknuepft = Object.values(S.zuordnungen).filter((z) => (z.plan ?? []).some((r) => (b.typ === "serie" ? r.startsWith(`s:${b.id.split(":")[1]}:`) : r === `p:${b.id.split(":")[1]}`))).length;
  const text = `<p>${planBeschreibung(alt)}</p>${verknuepft ? `<p class="warn">${verknuepft} Buchung${verknuepft === 1 ? " ist" : "en sind"} damit verknüpft; sie zählen weiter, nur ohne Plan.</p>` : ""}`;
  const ok = alt.ziel === "einnahme" ? await doppelt("Einnahme löschen", text) : await frage({ titel: "Posten löschen?", text, ja: "Löschen", gefahr: true });
  if (!ok) return;
  try {
    await speichern([{ id: b.id, wert: null }]);
    await protokolliere(`Gelöscht: ${planBeschreibung(alt)}`.replace(/<[^>]+>/g, ""));
    blattZu(); render(); meldung("Gelöscht.");
  } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
}
/** Status eines Plan-Vorkommens (aus der Jahresansicht): erledigt / entfällt / geplant. */
async function planStatus(ref, status) {
  const [typ, key, monat] = ref.split(":");
  const id = typ === "s" ? `serie:${key}` : `posten:${key}`;
  const alt = S.eintraege.get(id)?.wert;
  if (!alt) return;
  const neu = typ === "s"
    ? { ...alt, ausnahmen: (() => { const a = { ...(alt.ausnahmen ?? {}) }; if (status === "geplant") delete a[monat]; else a[monat] = status; return a; })() }
    : { ...alt, status };
  const was = `${alt.bez}${typ === "s" ? ` (${monatName(monat)})` : ""}: ${status === "geplant" ? "wieder geplant" : status === "erledigt" ? "erledigt" : "entfällt"}`;
  if (alt.ziel === "einnahme" && !(await doppelt("Einnahme ändern", `<p>${esc(was)}</p>`))) return;
  try {
    await speichern([{ id, wert: neu }]);
    await protokolliere(was);
    render();
    if (S.blatt?.art === "gruppe") renderBlatt();
  } catch (e) { meldung(fehlertext(e), true); }
}

// ---- Startwerte
function startOeffnen() {
  const s = S.start;
  blattOeffnen({ art: "start", startdatum: s.startdatum, bankAb: s.bankAb, bisJahr: String(s.bisJahr),
    kasse: s.kasse.map((k) => ({ bez: k.bez, betrag: eingabeBetrag(k.betrag) })), gR: eingabeBetrag(s.guthaben.R), gK: eingabeBetrag(s.guthaben.K), fehler: null });
}
function startHtml(b) {
  const summe = b.kasse.reduce((s, k) => s + (cent(betragAus(k.betrag)) || 0), 0);
  return `${blattKopf("Startwerte")}
    <form data-form="start" class="formular">
      <div class="zweispaltig">
        <label>Start<input type="date" data-feld="startdatum" value="${esc(b.startdatum)}"></label>
        <label>Bankdaten ab<input type="date" data-feld="bankAb" value="${esc(b.bankAb)}"></label>
      </div>
      <p class="fuss">Ab „Bankdaten ab“ zählen die zugeordneten Buchungen; davor gelten Startwerte und Planung als geschehen.</p>
      <label>Planung bis (Jahr)<input data-feld="bisJahr" inputmode="numeric" maxlength="4" value="${esc(b.bisJahr)}"></label>
      <fieldset class="liste"><legend>Kasse zum Start</legend>
        ${b.kasse.map((k, i) => `<div class="teil">
          <input data-kasse="${i}" data-kassefeld="bez" value="${esc(k.bez)}" placeholder="Bezeichnung" aria-label="Bezeichnung">
          <input data-kasse="${i}" data-kassefeld="betrag" inputmode="decimal" value="${esc(k.betrag)}" aria-label="Betrag">
          <button type="button" class="mini" data-aktion="kasse-weg" data-i="${i}" aria-label="Posten entfernen">${V.icon("zu")}</button></div>`).join("")}
        <button type="button" class="knopf klein leicht" data-aktion="kasse-dazu">${V.icon("plus")} Posten</button>
        <p class="fuss">Summe: <b>${eur(summe)}</b></p>
      </fieldset>
      <div class="zweispaltig">
        <label>Startguthaben R<input data-feld="gR" inputmode="decimal" value="${esc(b.gR)}"></label>
        <label>Startguthaben K<input data-feld="gK" inputmode="decimal" value="${esc(b.gK)}"></label>
      </div>
      <p class="fuss">Guthaben aus der Zeit vor dem Start (z. B. noch nicht verbrauchte Ansprüche). Wer ein Guthaben hat, darf entsprechend mehr entnehmen.</p>
      ${b.fehler ? `<p class="warn">${esc(b.fehler)}</p>` : ""}
      <button class="knopf" type="submit">Speichern …</button>
    </form>`;
}
function startText(s) {
  const kasse = s.kasse.reduce((a, k) => a + cent(k.betrag), 0);
  return `Start ${datumText(s.startdatum)}, Bankdaten ab ${datumText(s.bankAb)}, bis ${s.bisJahr}, Kasse ${eur(kasse)} (${s.kasse.length} Posten), Startguthaben R ${eurE(s.guthaben.R)} / K ${eurE(s.guthaben.K)}`;
}
async function startSpeichern() {
  const b = S.blatt;
  const p = pruefeStart({ startdatum: b.startdatum, bankAb: b.bankAb, bisJahr: Number(b.bisJahr), kasse: b.kasse.map((k) => ({ bez: k.bez, betrag: betragAus(k.betrag) })),
    guthaben: { R: betragAus(b.gR || 0), K: betragAus(b.gK || 0) } });
  if (p.fehler) { b.fehler = p.fehler.join(" · "); return renderBlatt(); }
  const vorhanden = S.eintraege.has("einst:start");
  const html = `<p>${vorhanden ? `Vorher: ${esc(startText(S.start))}<br><br>` : ""}Neu: ${esc(startText(p.wert))}</p>`;
  if (!(await doppelt("Startwerte ändern", html))) return;
  try {
    await speichern([{ id: "einst:start", wert: p.wert }]);
    await protokolliere(`Startwerte ${vorhanden ? "geändert" : "festgelegt"}: ${startText(p.wert)}`, vorhanden ? { alt: S.start } : {});
    blattZu(); render(); meldung("Startwerte gespeichert.");
  } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
}

/** Kasse zum Start so setzen, dass Startwerte und Planung vor „Bankdaten ab“ den Kontostand laut Bank treffen. */
async function startAbgleichen() {
  const a = S.erg?.abgleich;
  if (!a) return;
  const vorher = S.start, alteKasse = S.erg.kasseStart;
  const p = pruefeStart(startAusAbgleich(S.start, a, alteKasse));
  if (p.fehler) return meldung(p.fehler.join(" · "), true);
  const neuCent = cent(p.wert.kasse[0].betrag);
  const html = `<p>Kasse zum Start: ${eur(alteKasse)} (${vorher.kasse.length} Posten) → <b>${eur(neuCent)}</b> („${esc(p.wert.kasse[0].bez)}“).</p>
    <p>Damit passen Startwerte und Planung bis zum ${datumText(vortag(S.start.bankAb))} zum Kontostand laut Bank. Die bisherigen Posten stehen danach im Protokoll.</p>
    ${a.lueckenhaft ? `<p class="warn">Die Bankdaten beginnen erst am ${a.ersteBuchung ? datumText(a.ersteBuchung) : "–"}. Fehlen davor Buchungen, stimmt der neue Startwert nicht.</p>` : ""}`;
  if (!(await doppelt("Kassen-Startwert angleichen", html))) return;
  try {
    await speichern([{ id: "einst:start", wert: p.wert }]);
    await protokolliere(`Kassen-Startwert an Kontostand angeglichen: ${eur(alteKasse)} → ${eur(neuCent)} (vorher: ${vorher.kasse.map((k) => `${k.bez} ${eurE(k.betrag)}`).join("; ")})`, { alt: vorher });
    render(); meldung("Kassen-Startwert angeglichen.");
  } catch (e) { meldung(fehlertext(e), true); }
}

// ---- Bank-Hub
function hubHtml(b) {
  return `${blattKopf("Bank-Hub verbinden")}
    <ol class="anleitung">
      <li>Bank-Hub öffnen: <a href="https://signbotsgitti.github.io/bankhub/" target="_blank" rel="noopener">signbotsgitti.github.io/bankhub</a></li>
      <li>„Empfänger anlegen“, Name z. B. <b>RuK</b>, <b>nur</b> das Konto mit der Endung ${esc(S.konfig.konto_endung)} auswählen.</li>
      <li>Den angezeigten Zugangscode (beginnt mit <code>bhl_</code>) hier einfügen. Er wird nur einmal angezeigt.</li>
    </ol>
    <form data-form="hub" class="formular" autocomplete="off">
      <label>Zugangscode${S.konfig.hub_code_gesetzt ? " (leer lassen = unverändert)" : ""}<input data-feld="code" type="password" spellcheck="false" value="${esc(b.code)}" placeholder="bhl_…"></label>
      <label>Endung der Kontonummer<input data-feld="endung" inputmode="numeric" maxlength="4" value="${esc(b.endung)}"></label>
      <p class="fuss">Übernommen wird nur das Konto mit dieser Endung. Liefert der Bank-Hub weitere Konten, verwirft die App sie und zeigt einen Hinweis.</p>
      ${b.fehler ? `<p class="warn">${esc(b.fehler)}</p>` : ""}
      <button class="knopf" type="submit">Speichern</button>
    </form>`;
}
async function hubSpeichern() {
  const b = S.blatt;
  const code = String(b.code ?? "").trim();
  const endung = String(b.endung ?? "").trim();
  if (code && !/^bhl_[A-Za-z0-9_-]{43}$/.test(code)) { b.fehler = "Der Code beginnt mit bhl_ und hat danach 43 Zeichen."; return renderBlatt(); }
  if (!/^\d{4}$/.test(endung)) { b.fehler = "Endung: genau vier Ziffern."; return renderBlatt(); }
  const endungNeu = endung !== S.konfig.konto_endung;
  if (!code && !endungNeu) return blattZu();
  if (endungNeu && !(await doppelt("Anderes Konto", `<p>Endung der Kontonummer: …${esc(S.konfig.konto_endung)} → …${esc(endung)}. Danach holt die App alle Umsätze neu ab.</p>`))) return;
  try {
    await rpc("ruk_api_bankhub", { p_token: S.zugang.token, p_hub_code: code || null, p_konto_endung: endungNeu ? endung : null });
    await protokolliere([code ? "Zugangscode für den Bank-Hub hinterlegt" : "", endungNeu ? `Konto-Endung …${endung}` : ""].filter(Boolean).join(", "));
    blattZu();
    await laden();
    if (code) abholen();
  } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
}

// ---- Regeln
function regelOeffnen(id) {
  const r = id ? S.regeln.find((x) => x.id === id) : null;
  blattOeffnen({ art: "regel", id: id ?? null, text: r?.text ?? "", feld: r?.feld ?? "gegenpartei", richtung: r?.richtung ?? "", ziel: r?.ziel ?? "K",
    bez: r?.bez ?? "", mindertGewinn: r?.mindertGewinn ?? null, serie: r?.serie ?? "", aktiv: r?.aktiv !== false, fehler: null });
}
function regelHtml(b) {
  const serien = S.serien.filter((s) => s.ziel === b.ziel);
  return `${blattKopf(b.id ? "Regel bearbeiten" : "Neue Regel")}
    <form data-form="regel" class="formular">
      <label>Wenn der Text vorkommt<input data-feld="text" value="${esc(b.text)}" maxlength="80" required></label>
      <fieldset class="wahl"><legend>Gesucht in</legend>
        ${[["gegenpartei", "Gegenpartei"], ["zweck", "Verwendungszweck"], ["beides", "beidem"]].map(([v, t]) => `<label><input type="radio" name="feld" value="${v}" data-feld="feld"${b.feld === v ? " checked" : ""}> ${t}</label>`).join("")}</fieldset>
      <fieldset class="wahl"><legend>Nur bei</legend>
        ${[["", "allen"], ["ausgang", "Ausgängen"], ["eingang", "Eingängen"]].map(([v, t]) => `<label><input type="radio" name="richtung" value="${v}" data-feld="richtung"${b.richtung === v ? " checked" : ""}> ${t}</label>`).join("")}</fieldset>
      <fieldset class="ziele"><legend>Dann gehört die Buchung zu</legend>
        ${[...ZIELE, "neutral"].map((z) => `<label class="ziel-wahl ziel-${z}"><input type="radio" name="ziel" value="${z}" data-feld="ziel"${b.ziel === z ? " checked" : ""}><span>${ZIEL_TEXT[z]}</span></label>`).join("")}</fieldset>
      <label>Bezeichnung<input data-feld="bez" value="${esc(b.bez)}" maxlength="120"></label>
      ${b.ziel !== "einnahme" && b.ziel !== "neutral" ? gewinnWahl("gewinn", b.mindertGewinn) : ""}
      ${serien.length ? `<label>Mit monatlichem Posten verknüpfen<select data-feld="serie"><option value="">– keiner –</option>
        ${serien.map((s) => `<option value="${esc(s.id)}"${b.serie === s.id ? " selected" : ""}>${esc(s.bez)} (${eurE(s.betrag)})</option>`).join("")}</select></label>` : ""}
      <label class="haken"><input type="checkbox" data-feld="aktiv"${b.aktiv ? " checked" : ""}> Regel ist aktiv</label>
      <p class="fuss">Regeln ordnen nur Buchungen zu, die noch offen sind. Was eine Regel zugeordnet hat, ist markiert und lässt sich jederzeit ändern.</p>
      ${b.fehler ? `<p class="warn">${esc(b.fehler)}</p>` : ""}
      <div class="knopfreihe"><button class="knopf" type="submit">Speichern</button>
        ${b.id ? `<button class="knopf leicht gefahr-text" type="button" data-aktion="regel-loeschen">Löschen</button>` : ""}</div>
    </form>`;
}
async function regelSpeichern() {
  const b = S.blatt;
  const p = pruefeRegel({ ...b, mindertGewinn: b.ziel === "einnahme" || b.ziel === "neutral" ? null : b.mindertGewinn,
    serie: S.serien.some((s) => s.id === b.serie && s.ziel === b.ziel) ? b.serie : "" });
  if (p.fehler) { b.fehler = p.fehler.join(" · "); return renderBlatt(); }
  try {
    await speichern([{ id: b.id ? `regel:${b.id}` : `regel:${neueId()}`, wert: p.wert }]);
    blattZu(); render(); meldung("Regel gespeichert."); regelnAutomatisch();
  } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
}

// ---- Einladung
async function einladen(rolle) {
  const p = S.personen.find((x) => x.rolle === rolle);
  const ok = await frage({ titel: `${rolle} einladen`, text: `<p>Du bekommst einen Link, den du ${rolle} schickst. Er gilt 7 Tage.</p>${p?.aktiv ? `<p class="warn">${rolle} hat schon einen Zugang. Sobald ${rolle} den neuen Link nutzt, gilt das alte Kennwort nicht mehr.</p>` : ""}`, ja: "Link erzeugen" });
  if (!ok) return;
  meldung("Einladung wird erzeugt …");
  try {
    const code = K.neuesKennwort();
    const z = await K.zugangAusMaster(await K.masterFromKennwort(code));
    const r = await rpc("ruk_api_einladen", { p_token: S.zugang.token, p_rolle: rolle, p_einladung: z.token, p_schluessel: await K.verpacke(z.huelle, S.dRoh) });
    await protokolliere(`${rolle} eingeladen (gültig bis ${datumText(String(r.bis).slice(0, 10))})`);
    const link = `${location.origin}${location.pathname}#einladung=${K.formatKennwort(code)}`;
    await laden();
    blattOeffnen({ art: "einladung", rolle, link, bis: r.bis });
  } catch (e) { meldung(fehlertext(e), true); }
}
function einladungHtml(b) {
  return `${blattKopf(`Einladung für ${b.rolle}`)}
    <p>Diesen Link an ${b.rolle} schicken. ${b.rolle} öffnet ihn auf dem Gerät, mit dem er die App nutzen will, und bekommt dort ein eigenes Kennwort.</p>
    <p class="link-box">${esc(b.link)}</p>
    <div class="knopfreihe">
      <button class="knopf" data-aktion="kopieren" data-text="${esc(b.link)}">Link kopieren</button>
      ${navigator.share ? `<button class="knopf leicht" data-aktion="teilen" data-text="${esc(b.link)}">Teilen …</button>` : ""}
    </div>
    <p class="fuss">Gültig bis ${esc(new Date(b.bis).toLocaleString("de-DE", { timeZone: "Europe/Berlin" }))}. Der Link ist der Schlüssel zu den Daten: nur über einen vertraulichen Weg schicken (z. B. Signal, persönlich).</p>`;
}

// ---- Import und Sicherung
async function importieren(datei) {
  let obj;
  try { obj = JSON.parse(await datei.text()); } catch { return meldung("Die Datei ist kein gültiges JSON.", true); }
  const imp = importLesen(obj);
  if (imp.fehler) return frage({ titel: "Import nicht möglich", text: `<ul>${imp.fehler.slice(0, 12).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>`, ja: "OK", nein: "Schließen" });
  if (imp.sicherung) return wiederherstellen(imp, datei.name);
  const schon = S.serien.length + S.posten.length;
  const text = `<p>${imp.serien.length} monatliche Posten, ${imp.posten.length} einmalige Posten, ${imp.regeln.length} Regeln${imp.start ? " und die Startwerte" : ""}.</p>
    ${schon ? `<p class="warn">Es gibt schon ${schon} Plan-Posten. Der Import fügt hinzu (doppelte Posten möglich).</p>` : ""}
    ${imp.start ? `<p>Startwerte neu: ${esc(startText(imp.start))}</p>` : ""}`;
  const ok = imp.start || imp.posten.some((p) => p.ziel === "einnahme") || imp.serien.some((s) => s.ziel === "einnahme")
    ? await doppelt("Startdaten importieren", text) : await frage({ titel: "Importieren?", text, ja: "Importieren" });
  if (!ok) return;
  const liste = [
    ...(imp.start ? [{ id: "einst:start", wert: imp.start }] : []),
    ...imp.serien.map(({ id, ...w }) => ({ id: `serie:${id}`, wert: w })),
    ...imp.posten.map(({ id, ...w }) => ({ id: `posten:${id}`, wert: w })),
    ...imp.regeln.map(({ id, ...w }) => ({ id: `regel:${id}`, wert: w })),
  ];
  try {
    await speichern(liste);
    await protokolliere(`Startdaten importiert (${datei.name}): ${imp.serien.length} monatliche, ${imp.posten.length} einmalige Posten${imp.start ? ", Startwerte: " + startText(imp.start) : ""}`);
    render(); meldung("Importiert.");
  } catch (e) { meldung(fehlertext(e), true); }
}
/** Sicherung einspielen: Startwerte, Planung, Regeln und Zuordnungen werden genau auf den Stand der Sicherung gesetzt. */
async function wiederherstellen(imp, name) {
  const zuo = [];
  let ohneBuchung = 0, unpassend = 0;
  for (const [id, z] of Object.entries(imp.zuordnungen)) {
    const u = S.umsaetze.find((x) => x.id === id);
    if (!u) { ohneBuchung++; continue; }
    const p = pruefeZuordnung(z, u);
    if (p.fehler) { unpassend++; continue; }
    zuo.push({ id: `zuo:${id}`, wert: p.wert });
  }
  const neu = [
    { id: "einst:start", wert: imp.start },
    ...imp.serien.map(({ id, ...w }) => ({ id: `serie:${id}`, wert: w })),
    ...imp.posten.map(({ id, ...w }) => ({ id: `posten:${id}`, wert: w })),
    ...imp.regeln.map(({ id, ...w }) => ({ id: `regel:${id}`, wert: w })),
    ...zuo,
  ];
  const ids = new Set(neu.map((x) => x.id));
  const weg = [...S.eintraege.keys()].filter((id) => /^(einst|serie|posten|regel|zuo):/.test(id) && !ids.has(id)).map((id) => ({ id, wert: null }));
  const text = `<p>Sicherung ${imp.erstellt ? `vom ${esc(zeitText(imp.erstellt))}` : ""}${imp.von ? ` (von ${esc(imp.von)})` : ""}:
    ${imp.serien.length} monatliche und ${imp.posten.length} einmalige Posten, ${imp.regeln.length} Regeln, ${zuo.length} Zuordnungen, Startwerte.</p>
    <p>Der jetzige Stand dieser Teile wird ersetzt; ${weg.length} Einträge, die es in der Sicherung nicht gibt, werden gelöscht.
    Bankbuchungen und Protokoll bleiben.</p>
    ${ohneBuchung || unpassend ? `<p class="warn">${ohneBuchung ? `${ohneBuchung} Zuordnungen ohne passende Bankbuchung` : ""}${ohneBuchung && unpassend ? ", " : ""}${unpassend ? `${unpassend} passen nicht mehr zum Betrag` : ""} – sie werden übersprungen.</p>` : ""}`;
  if (!(await doppelt("Sicherung wiederherstellen", text))) return;
  try {
    await speichern([...neu, ...weg]);
    await protokolliere(`Sicherung wiederhergestellt (${name}${imp.erstellt ? `, Stand ${zeitText(imp.erstellt)}` : ""}): ${imp.serien.length} monatliche, ${imp.posten.length} einmalige Posten, ${zuo.length} Zuordnungen, ${weg.length} Einträge entfernt`);
    render(); meldung("Sicherung wiederhergestellt.");
  } catch (e) { meldung(fehlertext(e), true); }
}
function sicherungHerunterladen() {
  const daten = { format: "ruk-sicherung/1", erstellt: new Date().toISOString(), von: S.rolle, start: S.start, serien: S.serien, posten: S.posten,
    regeln: S.regeln, zuordnungen: S.zuordnungen, umsaetze: S.umsaetze, protokoll: S.protokoll };
  const url = URL.createObjectURL(new Blob([JSON.stringify(daten, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = `${S.heute}-RuK-Sicherung.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------------------------------------------------------------- Anzeigen

function render() {
  if (S.phase === "laden" || S.phase === "start") { app.innerHTML = V.ladenSchirm(S.ladeText || "…"); return; }
  if (S.phase === "einrichten") { app.innerHTML = V.einrichten(S.fehlerText); return; }
  if (S.phase === "anmelden") { app.innerHTML = V.anmelden(S.fehlerText); return; }
  if (S.phase === "einladung") { app.innerHTML = V.einladung(S.einladungInfo, S.fehlerText); return; }
  if (S.phase === "kennwort") { app.innerHTML = V.kennwortSchirm(S.neuesKennwort.kennwort, S.neuesKennwort.rolle); return; }
  if (S.phase === "fehler") {
    app.innerHTML = V.rahmen(`<h1>Fehler</h1><p class="warn">${esc(S.fehlerText)}</p><button class="knopf voll" data-aktion="neu-laden">Noch einmal</button>`);
    return;
  }
  const leer = !S.eintraege.has("einst:start") && !S.serien.length && !S.posten.length;
  const inhalt = {
    uebersicht: () => (leer ? leerHinweis() : "") + V.uebersicht(S),
    buchungen: () => V.buchungen(S),
    planung: () => V.planung(S),
    jahre: () => V.jahre(S),
    einstellungen: () => V.einstellungen(S, VERSION),
  }[S.tab]();
  const scroll = window.scrollY;
  app.innerHTML = `${V.kopf(S)}<main class="inhalt">${inhalt}</main>${V.navigation(S)}`;
  for (const el of app.querySelectorAll("[data-breite]")) el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.breite) || 0))}%`;
  if (S.letzterTab === S.tab) window.scrollTo(0, scroll); else window.scrollTo(0, 0);
  S.letzterTab = S.tab;
}
function leerHinweis() {
  return `<section class="karte karte-akzent"><h2>Willkommen</h2>
    <p>Noch keine Startwerte. Am schnellsten: die Importdatei mit den Zahlen aus der Excel laden.</p>
    <div class="knopfreihe">
      <label class="knopf">Startdaten importieren<input type="file" accept="application/json,.json" data-aktion="import" hidden></label>
      <button class="knopf leicht" data-aktion="start-bearbeiten">Von Hand eingeben</button>
    </div></section>`;
}

// ---------------------------------------------------------------- Ereignisse

document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-aktion]");
  if (!el || el.tagName === "INPUT" && el.type !== "checkbox") return;
  const a = el.dataset.aktion;
  if (el.type === "checkbox") {
    if (a === "notiert") { const w = $('[data-aktion="weiter"]'); if (w) w.disabled = !el.checked; }
    return;
  }
  if (S.blatt && el.closest("#blatt")) {
    const b = S.blatt;
    if (a === "blatt-zu") return blattZu();
    if (a === "teil-dazu") { b.teile.push({ ziel: "K", betrag: "", bez: "", mindertGewinn: null }); return renderBlatt(); }
    if (a === "teil-weg") { b.teile.splice(Number(el.dataset.i), 1); return renderBlatt(); }
    if (a === "kasse-dazu") { b.kasse.push({ bez: "", betrag: "" }); return renderBlatt(); }
    if (a === "kasse-weg") { b.kasse.splice(Number(el.dataset.i), 1); return renderBlatt(); }
    if (a === "zuordnung-weg") {
      if (!(await frage({ titel: "Zuordnung entfernen?", text: "<p>Die Buchung kommt zurück in „Offen“.</p>", ja: "Entfernen" }))) return;
      try { await speichern([{ id: `zuo:${b.id}`, wert: null }]); blattZu(); render(); } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
      return;
    }
    if (a === "plan-loeschen") return planLoeschen();
    if (a === "regel-loeschen") {
      if (!(await frage({ titel: "Regel löschen?", text: `<p>„${esc(b.text)}“. Schon zugeordnete Buchungen bleiben zugeordnet.</p>`, ja: "Löschen", gefahr: true }))) return;
      try { await speichern([{ id: `regel:${b.id}`, wert: null }]); blattZu(); render(); } catch (e) { b.fehler = fehlertext(e); renderBlatt(); }
      return;
    }
  }
  switch (a) {
    case "tab": S.tab = el.dataset.tab; LS.set("tab", S.tab); blattZu(); return render();
    case "buchungsfilter": S.buchungsFilter = el.dataset.filter; return render();
    case "zuordnen": return zuordnenOeffnen(el.dataset.id);
    case "abholen": return abholen();
    case "plan-neu": return planOeffnen(null, el.dataset.ziel);
    case "plan-bearbeiten": return planOeffnen(el.dataset.id);
    case "plan-status": return planStatus(el.dataset.ref, el.dataset.status);
    case "offen-zeigen": {
      S.tab = "jahre"; S.offeneJahre = new Set(S.erg.offen.map((o) => o.jahr)); render();
      const y = Math.min(...S.offeneJahre);
      document.getElementById(`jahr-${y}`)?.scrollIntoView({ block: "start" });
      return;
    }
    case "gruppe": {
      const titel = `${el.querySelector(".rk-text > span")?.textContent ?? ""}`;
      return blattOeffnen({ art: "gruppe", jahr: Number(el.dataset.jahr), ziel: el.dataset.ziel, key: el.dataset.key, titel });
    }
    case "start-bearbeiten": return startOeffnen();
    case "start-abgleichen": return startAbgleichen();
    case "hub-bearbeiten": return blattOeffnen({ art: "hub", code: "", endung: S.konfig.konto_endung, fehler: null });
    case "regel-neu": return regelOeffnen(null);
    case "regel-bearbeiten": return regelOeffnen(el.dataset.id);
    case "einladen": return einladen(el.dataset.rolle);
    case "einladung-zurueck":
      if (!(await frage({ titel: "Einladung zurückziehen?", text: "<p>Der Link funktioniert danach nicht mehr.</p>", ja: "Zurückziehen" }))) return;
      try { await rpc("ruk_api_einladung_zurueck", { p_token: S.zugang.token, p_rolle: el.dataset.rolle }); await protokolliere(`Einladung für ${el.dataset.rolle} zurückgezogen`); await laden(); } catch (e) { meldung(fehlertext(e), true); }
      return;
    case "einladung-annehmen": return einladungAnnehmen();
    case "zur-anmeldung": S.fehlerText = null; S.phase = "anmelden"; return render();
    case "export": return sicherungHerunterladen();
    case "abmelden":
      if (!(await frage({ titel: "Abmelden?", text: "<p>Auf diesem Gerät wird das Kennwort gelöscht. Zum Anmelden brauchst du es wieder.</p>", ja: "Abmelden" }))) return;
      LS.del("master"); location.reload(); return;
    case "kopieren":
      try { await navigator.clipboard.writeText(el.dataset.text); meldung("Kopiert."); } catch { meldung("Kopieren ging nicht – bitte von Hand markieren.", true); }
      return;
    case "teilen": try { await navigator.share({ text: el.dataset.text }); } catch { /* abgebrochen */ } return;
    case "weiter":
      if (S.neuesKennwort?.text === "eingeladen") protokolliereNachLaden = `${S.neuesKennwort.rolle} hat die Einladung angenommen`;
      if (S.neuesKennwort?.text === "eingerichtet") protokolliereNachLaden = `App eingerichtet von ${S.neuesKennwort.rolle}`;
      S.neuesKennwort = null; await laden(true);
      if (protokolliereNachLaden && S.phase === "bereit") { await protokolliere(protokolliereNachLaden); protokolliereNachLaden = null; render(); }
      return;
    case "neu-laden": return S.master ? laden(true) : starten();
    default:
  }
});
let protokolliereNachLaden = null;

// Eingaben in offenen Formularen: Werte ins Blatt übernehmen (Auswahlfelder rendern das Blatt neu)
document.addEventListener("input", (ev) => {
  const b = S.blatt;
  if (!b || !ev.target.closest("#blatt")) return;
  const t = ev.target;
  if (t.dataset.teil !== undefined) { b.teile[Number(t.dataset.teil)][t.dataset.teilfeld] = t.value; if (t.tagName === "SELECT") renderBlatt(); else zeigeSumme(); return; }
  if (t.dataset.kasse !== undefined) { b.kasse[Number(t.dataset.kasse)][t.dataset.kassefeld] = t.value; return; }
  const f = t.dataset.feld;
  if (!f || f === "nurJahr") return;           // „nur Jahr“ behandelt der change-Handler
  if (t.type === "checkbox") b[f] = t.checked;
  else if (t.type === "radio") {
    if (f === "modus") { b.modus = t.value; b.plan = null; }
    else if (f === "ziel") { if (b.art === "plan" && b.zielVorher === undefined) b.zielVorher = b.ziel; b.ziel = t.value; }
    else if (t.name === "gewinn") b.mindertGewinn = b.gewinn = gewinnAus(t.value);
    else b[f] = t.value;
    if (b.art === "plan" && f === "typ") b.betrag = b.betrag ?? "";
    return renderBlatt();
  } else if (f === "datumJahr") b.datum = t.value;
  else b[f] = t.value;
  if (t.tagName === "SELECT") renderBlatt();
});
// Auf- und Zuklappen der Jahre merken, damit es ein Neuaufbau nicht zurücksetzt
document.addEventListener("toggle", (ev) => {
  if (!ev.target.matches?.("details[data-jahr]")) return;
  S.offeneJahre = new Set([...document.querySelectorAll("details[data-jahr][open]")].map((d) => Number(d.dataset.jahr)));   // „Alle Posten“ je Jahr
}, true);
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.name === "gewinn" && S.blatt) { S.blatt.mindertGewinn = S.blatt.gewinn = gewinnAus(t.value); return; }
  if (t.dataset?.feld === "nurJahr" && S.blatt) {
    S.blatt.nurJahr = t.checked;
    S.blatt.datum = t.checked ? String(S.blatt.datum || S.heute).slice(0, 4) : (istDatum(S.blatt.datum) ? S.blatt.datum : `${String(S.blatt.datum || S.heute).slice(0, 4)}-12-31`);
    return renderBlatt();
  }
  if (t.dataset?.aktion === "import" && t.files?.[0]) { const f = t.files[0]; t.value = ""; importieren(f); }
});
function zeigeSumme() {
  // Summenzeile beim Aufteilen ohne Neuaufbau des Formulars (Fokus bleibt im Feld)
  const b = S.blatt, u = S.umsaetze.find((x) => x.id === b.id);
  const fuss = $("#blatt .teile .fuss");
  if (!fuss || !u) return;
  const c = cent(u.betrag), summe = b.teile.reduce((s, t) => s + (cent(betragAus(t.betrag)) || 0), 0);
  fuss.innerHTML = `Summe ${eur(summe)} von ${eur(c)}${summe !== c ? ` · <b class="warn">es fehlen ${eur(c - summe)}</b>` : " ✓"}. Beträge mit Vorzeichen wie die Buchung.`;
}

document.addEventListener("submit", async (ev) => {
  const form = ev.target.closest("form[data-form]");
  if (!form) return;
  ev.preventDefault();
  const art = form.dataset.form;
  const fd = new FormData(form);
  if (art === "anmelden") return anmelden(fd.get("kennwort"));
  if (art === "einrichten") return einrichten(fd.get("code"), fd.get("rolle"));
  const knopf = form.querySelector('[type="submit"]');
  if (knopf) knopf.disabled = true;
  try {
    if (art === "zuordnen") await zuordnenSpeichern();
    else if (art === "plan") await planSpeichern();
    else if (art === "start") await startSpeichern();
    else if (art === "hub") await hubSpeichern();
    else if (art === "regel") await regelSpeichern();
  } finally { if (knopf && document.contains(knopf)) knopf.disabled = false; }
});

document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && S.blatt && !$(".dialog-huelle")) blattZu(); });

// Zurück in die App nach einer Weile: still neu laden (die andere Person könnte etwas geändert haben)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && S.phase === "bereit" && !S.blatt && Date.now() - S.geladenAm > NEU_LADEN_NACH_MS) laden();
});

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("./sw.js").catch(() => {});
starten();
