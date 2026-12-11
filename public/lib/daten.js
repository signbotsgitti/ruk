// RuK – Formen der Einträge prüfen, Import und Sicherung, Formatierung. Rein, getestet (test/daten.test.mjs).
import { ZIELE, istMonat, istDatum, istJahr, cent } from "./rechnung.js";

export const ZIELE_BANK = [...ZIELE, "neutral"];

export function neueId() {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return [...b].map((x) => x.toString(36).padStart(2, "0")).join("").slice(0, 14);
}

/** Startwerte, wenn noch nichts eingetragen ist. */
export function standardStart(heute) {
  const y = Number(heute.slice(0, 4));
  return { startdatum: `${y}-01-01`, bankAb: `${heute.slice(0, 7)}-01`, bisJahr: y + 4, kasse: [], guthaben: { R: 0, K: 0 } };
}

const zahl = (x) => (typeof x === "number" ? x : Number(String(x ?? "").trim().replace(/\./g, "").replace(",", ".")));
/** Betrag aus Eingabe ("1.234,56" oder 1234.56) -> Zahl mit höchstens 2 Nachkommastellen, sonst NaN. */
export function betragAus(x) {
  if (x === null || x === undefined || x === "") return NaN;
  const s = typeof x === "number" ? String(x) : String(x).trim();
  // deutsche Schreibweise: Punkte als Tausendertrenner, Komma als Dezimaltrenner
  const n = typeof x === "number" ? x : /,/.test(s) ? zahl(s) : /^-?\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, "")) : Number(s);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100) / 100;
}

const text = (s, max = 120) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const gewinn = (g) => (g === true || g === false ? g : null);

export function pruefeStart(s) {
  const f = [];
  if (!istDatum(s?.startdatum)) f.push("Startdatum fehlt");
  if (!istDatum(s?.bankAb)) f.push("„Bankdaten ab“ fehlt");
  if (istDatum(s?.startdatum) && istDatum(s?.bankAb) && s.bankAb < s.startdatum) f.push("„Bankdaten ab“ liegt vor dem Startdatum");
  const bis = Number(s?.bisJahr);
  if (!Number.isInteger(bis) || bis < 2000 || bis > 2100) f.push("Planende (Jahr) fehlt");
  else if (istDatum(s?.startdatum) && bis < Number(s.startdatum.slice(0, 4))) f.push("Planende liegt vor dem Start");
  const kasse = Array.isArray(s?.kasse) ? s.kasse : [];
  kasse.forEach((k, i) => { if (!Number.isFinite(betragAus(k.betrag))) f.push(`Kassenposten ${i + 1}: Betrag fehlt`); });
  for (const p of ["R", "K"]) if (!Number.isFinite(betragAus(s?.guthaben?.[p] ?? 0))) f.push(`Startguthaben ${p}: keine Zahl`);
  if (f.length) return { fehler: f };
  return { wert: {
    startdatum: s.startdatum, bankAb: s.bankAb, bisJahr: bis,
    kasse: kasse.map((k) => ({ bez: text(k.bez) || "Posten", betrag: betragAus(k.betrag) })),
    guthaben: { R: betragAus(s.guthaben?.R ?? 0), K: betragAus(s.guthaben?.K ?? 0) },
  } };
}

export function pruefeSerie(s) {
  const f = [];
  if (!text(s?.bez)) f.push("Bezeichnung fehlt");
  if (!ZIELE.includes(s?.ziel)) f.push("Zuordnung fehlt");
  const b = betragAus(s?.betrag);
  if (!(b > 0)) f.push("Betrag muss größer als 0 sein");
  if (!istMonat(s?.von)) f.push("Beginn (Monat) fehlt");
  if (s?.bis && !istMonat(s.bis)) f.push("Ende (Monat) ungültig");
  if (istMonat(s?.von) && istMonat(s?.bis) && s.bis < s.von) f.push("Ende liegt vor dem Beginn");
  const tag = Number(s?.tag ?? 1);
  if (!Number.isInteger(tag) || tag < 1 || tag > 28) f.push("Tag im Monat: 1 bis 28");
  if (f.length) return { fehler: f };
  const ausnahmen = {};
  for (const [m, v] of Object.entries(s.ausnahmen ?? {})) if (istMonat(m) && (v === "entfaellt" || v === "erledigt")) ausnahmen[m] = v;
  return { wert: { bez: text(s.bez), ziel: s.ziel, betrag: b, von: s.von, bis: s.bis || null, tag, mindertGewinn: gewinn(s.mindertGewinn),
    notiz: text(s.notiz, 500), ausnahmen } };
}

export function pruefePosten(p) {
  const f = [];
  if (!text(p?.bez)) f.push("Bezeichnung fehlt");
  if (!ZIELE.includes(p?.ziel)) f.push("Zuordnung fehlt");
  const b = betragAus(p?.betrag);
  if (!(b > 0)) f.push("Betrag muss größer als 0 sein");
  if (!istDatum(p?.datum) && !istJahr(p?.datum)) f.push("Datum oder Jahr fehlt");
  const status = p?.status ?? "geplant";
  if (!["geplant", "erledigt", "entfaellt"].includes(status)) f.push("Status ungültig");
  if (f.length) return { fehler: f };
  return { wert: { bez: text(p.bez), ziel: p.ziel, betrag: b, datum: p.datum, status, mindertGewinn: gewinn(p.mindertGewinn), notiz: text(p.notiz, 500) } };
}

export function pruefeRegel(r) {
  const f = [];
  if (!text(r?.text, 80)) f.push("Suchtext fehlt");
  if (!["gegenpartei", "zweck", "beides"].includes(r?.feld ?? "beides")) f.push("Feld ungültig");
  if (!ZIELE_BANK.includes(r?.ziel)) f.push("Zuordnung fehlt");
  if (r?.richtung && !["eingang", "ausgang"].includes(r.richtung)) f.push("Richtung ungültig");
  if (f.length) return { fehler: f };
  return { wert: { text: text(r.text, 80), feld: r.feld ?? "beides", richtung: r.richtung || "", ziel: r.ziel, bez: text(r.bez),
    mindertGewinn: gewinn(r.mindertGewinn), serie: r.serie || "", aktiv: r.aktiv !== false } };
}

/** Zuordnung eines Umsatzes: Teile müssen zusammen genau den Bankbetrag ergeben (gleiches Vorzeichen je Teil). */
export function pruefeZuordnung(z, umsatz) {
  const f = [];
  const teile = Array.isArray(z?.teile) ? z.teile : [];
  if (!teile.length) f.push("Mindestens eine Zuordnung");
  const soll = cent(umsatz.betrag);
  let summe = 0;
  const neu = teile.map((t, i) => {
    if (!ZIELE_BANK.includes(t.ziel)) f.push(`Teil ${i + 1}: Zuordnung fehlt`);
    const b = betragAus(t.betrag);
    if (!Number.isFinite(b) || b === 0) f.push(`Teil ${i + 1}: Betrag fehlt`);
    else if (Math.sign(b) !== Math.sign(soll)) f.push(`Teil ${i + 1}: Vorzeichen wie die Buchung`);
    summe += cent(b);
    return { ziel: t.ziel, betrag: b, bez: text(t.bez), mindertGewinn: gewinn(t.mindertGewinn) };
  });
  if (teile.length && summe !== soll) f.push(`Die Teile ergeben ${(summe / 100).toFixed(2).replace(".", ",")} statt ${(soll / 100).toFixed(2).replace(".", ",")}`);
  if (f.length) return { fehler: f };
  return { wert: { teile: neu, plan: [...new Set((z.plan ?? []).filter((r) => /^(s:[a-z0-9]+:\d{4}-\d{2}|p:[a-z0-9]+)$/.test(r)))],
    auto: !!z.auto, regel: z.regel || null } };
}

/** Tag vor einem Datum ("YYYY-MM-DD"). */
export function vortag(d) {
  const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}

/**
 * Startwerte so angleichen, dass Kasse zum Start + Planung vor „Bankdaten ab“ genau den Kontostand der Bank am Vortag
 * ergeben. Die Kasse wird dabei ein einziger Posten. kasseStart und abgleich.startDifferenz in Cent (aus rechne()).
 */
export function startAusAbgleich(start, abgleich, kasseStart) {
  const tag = datumText(vortag(start.bankAb));
  const bez = start.startdatum === start.bankAb ? `Kontostand am ${tag} laut Bank` : `Startwert, abgeglichen mit dem Kontostand am ${tag}`;
  return { ...start, kasse: [{ bez, betrag: Math.round(kasseStart + abgleich.startDifferenz) / 100 }] };
}

/**
 * Importdatei (Format ruk-import/1) lesen. Liefert { start, serien, posten, regeln } mit neuen Kennungen
 * oder { fehler: [...] }.
 */
export function importLesen(obj) {
  if (obj?.format === "ruk-sicherung/1") return sicherungLesen(obj);
  if (!obj || obj.format !== "ruk-import/1") return { fehler: ["Unbekanntes Dateiformat (erwartet ruk-import/1 oder ruk-sicherung/1)"] };
  const f = [];
  let start = null;
  if (obj.start) {
    const s = pruefeStart(obj.start);
    if (s.fehler) f.push(...s.fehler.map((x) => "Startwerte: " + x)); else start = s.wert;
  }
  const liste = (arr, pruefe, name) => (Array.isArray(arr) ? arr : []).map((x, i) => {
    const r = pruefe(x);
    if (r.fehler) { f.push(...r.fehler.map((e) => `${name} ${i + 1}: ${e}`)); return null; }
    return { id: neueId(), ...r.wert };
  }).filter(Boolean);
  const serien = liste(obj.serien, pruefeSerie, "Serie");
  const posten = liste(obj.posten, pruefePosten, "Posten");
  const regeln = liste(obj.regeln, pruefeRegel, "Regel");
  if (f.length) return { fehler: f };
  return { start, serien, posten, regeln };
}

/**
 * Sicherung (Format ruk-sicherung/1, aus „Sicherung herunterladen“) lesen. Anders als beim Import bleiben die Kennungen
 * erhalten, damit Verknüpfungen zwischen Buchungen und Plan-Posten stimmen. Zuordnungen werden roh übernommen; die App
 * prüft sie gegen die Bankumsätze. Liefert { sicherung: true, erstellt, von, start, serien, posten, regeln, zuordnungen }.
 */
export function sicherungLesen(obj) {
  const f = [];
  const s = pruefeStart(obj.start);
  if (s.fehler) f.push(...s.fehler.map((x) => "Startwerte: " + x));
  const kennung = (id) => typeof id === "string" && /^[a-z0-9]{1,40}$/.test(id);
  const liste = (arr, pruefe, name) => (Array.isArray(arr) ? arr : []).map((x, i) => {
    if (!kennung(x?.id)) { f.push(`${name} ${i + 1}: Kennung fehlt`); return null; }
    const r = pruefe(x);
    if (r.fehler) { f.push(...r.fehler.map((e) => `${name} ${i + 1}: ${e}`)); return null; }
    return { id: x.id, ...r.wert };
  }).filter(Boolean);
  const serien = liste(obj.serien, pruefeSerie, "Serie");
  const posten = liste(obj.posten, pruefePosten, "Posten");
  const regeln = liste(obj.regeln, pruefeRegel, "Regel");
  const zuordnungen = {};
  for (const [id, z] of Object.entries(obj.zuordnungen ?? {})) {
    if (!/^[A-Za-z0-9_.:-]{1,190}$/.test(id) || !Array.isArray(z?.teile)) { f.push(`Zuordnung ${id.slice(0, 20)}: ungültig`); continue; }
    zuordnungen[id] = { teile: z.teile, plan: Array.isArray(z.plan) ? z.plan : [], auto: !!z.auto, regel: z.regel || null };
  }
  if (f.length) return { fehler: f };
  return { sicherung: true, erstellt: obj.erstellt ?? null, von: obj.von ?? null, start: s.wert, serien, posten, regeln, zuordnungen };
}

// ---------------------------------------------------------------- Anzeige

const fmt2 = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });
/** Cent -> "1.234,56 €" (genau) oder "1.235 €" (gerundet). */
export const eur = (c, genau = true) => `${(genau ? fmt2 : fmt0).format((Number(c) || 0) / 100)}\u00a0€`.replace("-", "−");
/** Euro -> Text */
export const eurE = (e, genau = true) => eur(Math.round(Number(e) * 100), genau);
/** Zahl für ein Eingabefeld: 1234.5 -> "1.234,50" */
export const eingabeBetrag = (e) => (Number.isFinite(Number(e)) && e !== null && e !== "" ? fmt2.format(Number(e)) : "");
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
export const monatName = (m) => `${MONATE[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const datumText = (d) => (istDatum(d) ? `${d.slice(8)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : istJahr(d) ? d : "");
export const datumKurz = (d) => (istDatum(d) ? `${d.slice(8)}.${d.slice(5, 7)}.` : d);
export function zeitText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
}
export function heuteBerlin(jetzt = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(jetzt);
}
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
