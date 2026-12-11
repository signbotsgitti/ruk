// RuK – Rechenkern. Rein (ohne Browser, ohne Datenbank), getestet mit node --test (test/rechnung.test.mjs).
//
// Grundidee wie in der Excel „Aufstellung RuK“: Es geht Geld ein (Provision), gemeinsame Kosten gehen ab, R und K
// entnehmen. Wer weniger entnommen hat, hat ein Guthaben; das wird über die Jahre fortgeschrieben (Ausgleich).
//
// Ziele einer Buchung oder eines Plan-Postens:
//   einnahme  Geld kommt herein (Provision u. a.)           -> erhöht die Kasse
//   firma     gemeinsame Kosten, zählen für niemanden       -> mindern die Kasse und das zu Verteilende
//   R, K      Entnahme dieses Partners (Gehalt brutto, Käufe, Raten …)
//   neutral   nur bei Bankbuchungen: zählt nicht (z. B. schon in den Startwerten enthalten)
//
// Was zählt (Plan gegen Ist), Stichtag „Bankdaten ab“ (start.bankAb):
//   * Plan-Posten vor dem Stichtag gelten als geschehen (wie bisher in der Excel).
//   * Ab dem Stichtag ist das Konto maßgeblich: Zugeordnete Bankbuchungen zählen. Ein Plan-Posten zählt, solange er noch
//     aussteht (laufender Monat und Vormonat), danach nicht mehr – er erscheint dann unter „offen“.
//   * Ist eine Bankbuchung mit einem Plan-Posten verknüpft, zählt die Buchung; vom Plan zählt nur noch ein Rest
//     (z. B. Lohnsteuer, die erst im Folgemonat abgeht), solange der Posten nicht überfällig ist.
//   * „erledigt“ (ohne Bankbuchung) zählt den Planbetrag als Ist; „entfällt“ zählt gar nicht.
// Alle Beträge rechnet der Kern in Cent (ganze Zahlen); nach außen gehen Euro.

export const ZIELE = ["einnahme", "firma", "R", "K"];
export const ZIEL_TEXT = { einnahme: "Einnahme", firma: "Gemeinsam", R: "R", K: "K", neutral: "Zählt nicht" };
const IST_ARTEN = new Set(["historisch", "manuell", "bank"]);

// ---------------------------------------------------------------- kleine Helfer

export const cent = (x) => Math.round(Number(x) * 100);
export const euro = (c) => Math.round(c) / 100;
const pad2 = (n) => String(n).padStart(2, "0");
export const monatPlus = (m, n) => {
  const [y, mo] = m.split("-").map(Number);
  const t = y * 12 + (mo - 1) + n;
  return `${Math.floor(t / 12)}-${pad2((t % 12) + 1)}`;
};
export const istMonat = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s ?? ""));
export const istDatum = (s) => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(s ?? ""));
export const istJahr = (s) => /^\d{4}$/.test(String(s ?? ""));
/** Wert in natürlicher Richtung: Einnahme positiv, Kosten/Entnahme positiv. Aus einem Bankbetrag mit Vorzeichen. */
export const natuerlich = (ziel, bankCent) => (ziel === "einnahme" ? bankCent : -bankCent);
/** Wirkung auf die Kasse (Cent) eines Werts in natürlicher Richtung. */
export const kassenWirkung = (ziel, wertCent) => (ziel === "einnahme" ? wertCent : -wertCent);

/** Vorkommen einer monatlichen Serie bis einschließlich bisMonat. */
export function vorkommen(serie, bisMonat) {
  const out = [];
  if (!istMonat(serie.von)) return out;
  const ende = istMonat(serie.bis) && serie.bis < bisMonat ? serie.bis : bisMonat;
  const tag = Math.min(28, Math.max(1, Number(serie.tag) || 1));
  for (let m = serie.von, i = 0; m <= ende && i < 1200; m = monatPlus(m, 1), i++) {
    out.push({ ref: `s:${serie.id}:${m}`, monat: m, datum: `${m}-${pad2(tag)}`, status: serie.ausnahmen?.[m] ?? "geplant" });
  }
  return out;
}

/** Alle Plan-Posten (Serien-Vorkommen und Einzelposten) in einheitlicher Form. */
export function planPosten(serien, posten, bisMonat) {
  const out = [];
  for (const s of serien) {
    for (const v of vorkommen(s, bisMonat)) {
      out.push({ ref: v.ref, typ: "serie", quelleId: s.id, bez: s.bez, ziel: s.ziel, betrag: cent(s.betrag), monat: v.monat,
        datum: v.datum, nurJahr: false, status: v.status, mindertGewinn: s.mindertGewinn ?? null });
    }
  }
  for (const p of posten) {
    const nurJahr = istJahr(p.datum);
    if (!nurJahr && !istDatum(p.datum)) continue;
    const status = p.status ?? "geplant";
    // Nur ein Jahr bekannt: erledigt -> Jahresanfang, geplant -> spätestens Jahresende
    const datum = nurJahr ? (status === "erledigt" ? `${p.datum}-01-01` : `${p.datum}-12-31`) : p.datum;
    out.push({ ref: `p:${p.id}`, typ: "posten", quelleId: p.id, bez: p.bez, ziel: p.ziel, betrag: cent(p.betrag),
      monat: datum.slice(0, 7), datum, nurJahr, status, mindertGewinn: p.mindertGewinn ?? null });
  }
  return out;
}

/** Betrag eines Bankumsatzes in Cent (mit Vorzeichen). */
export const umsatzCent = (u) => cent(u?.betrag ?? 0);

// ---------------------------------------------------------------- Hauptrechnung

/**
 * @param {object} d
 *   start: { startdatum, bankAb, bisJahr, kasse: [{bez, betrag}], guthaben: {R, K} }
 *   serien, posten: Plan (siehe planPosten)
 *   umsaetze: entschlüsselte Bankumsätze [{id, buchungstag, betrag, gegenpartei, verwendungszweck, …}]
 *   zuordnungen: { [umsatzId]: { teile: [{ziel, betrag, bez, mindertGewinn}], plan: [ref], auto, regel } }
 *   heute: "YYYY-MM-DD"
 *   saldo: { betrag, stichtag } | null   – Kontostand laut Bank
 */
export function rechne(d) {
  const start = d.start;
  const heute = d.heute;
  const heuteMonat = heute.slice(0, 7);
  const vormonat = monatPlus(heuteMonat, -1);
  const heuteJahr = Number(heute.slice(0, 4));
  const startJahr = Number(start.startdatum.slice(0, 4));
  const bisJahr = Math.max(Number(start.bisJahr) || heuteJahr, heuteJahr);
  const bisMonat = `${bisJahr}-12`;
  const zuo = d.zuordnungen ?? {};
  const umsaetze = [...(d.umsaetze ?? [])].sort((a, b) => (a.buchungstag < b.buchungstag ? -1 : a.buchungstag > b.buchungstag ? 1 : 0));

  const eintraege = [];  // alles, was zählt
  const eingang = [];    // Bankbuchungen ab Stichtag ohne Zuordnung
  const neutral = [];    // Bankbuchungen ab Stichtag, die nicht zählen
  const archiv = [];     // Bankbuchungen vor dem Stichtag
  const offen = [];      // überfällige Plan-Posten ohne Buchung
  const entfallen = [];
  const verknuepft = new Map(); // ref -> Cent (natürliche Richtung) aus verknüpften Bankbuchungen

  for (const u of umsaetze) {
    if (u.buchungstag < start.bankAb) { archiv.push(u); continue; }
    const z = zuo[u.id];
    if (!z || !Array.isArray(z.teile) || !z.teile.length) { eingang.push(u); continue; }
    let zaehlt = false;
    for (const t of z.teile) {
      if (!ZIELE.includes(t.ziel)) continue;
      zaehlt = true;
      const wert = natuerlich(t.ziel, cent(t.betrag));
      eintraege.push({ art: "bank", datum: u.buchungstag, jahr: Number(u.buchungstag.slice(0, 4)), ziel: t.ziel, wert,
        bez: t.bez || u.gegenpartei?.name || "Buchung", mindertGewinn: t.mindertGewinn ?? null, umsatzId: u.id, auto: !!z.auto });
    }
    if (!zaehlt) neutral.push(u);
    for (const ref of Array.isArray(z.plan) ? z.plan : []) {
      // dem Plan-Posten zugerechnet: Teile mit demselben Ziel wie der Posten (Ziel steht erst unten fest -> merken)
      const liste = verknuepft.get(ref) ?? [];
      for (const t of z.teile) if (ZIELE.includes(t.ziel)) liste.push({ ziel: t.ziel, wert: natuerlich(t.ziel, cent(t.betrag)) });
      verknuepft.set(ref, liste);
    }
  }

  const ueberfaellig = (p) => p.monat < vormonat;
  const plan = planPosten(d.serien ?? [], d.posten ?? [], bisMonat).filter((p) => p.datum >= start.startdatum);
  for (const p of plan) {
    const basis = { datum: p.datum, jahr: Number(p.datum.slice(0, 4)), ziel: p.ziel, bez: p.bez, mindertGewinn: p.mindertGewinn,
      ref: p.ref, typ: p.typ, quelleId: p.quelleId, nurJahr: p.nurJahr };
    if (p.status === "entfaellt") { entfallen.push({ ...basis, wert: p.betrag }); continue; }
    if (p.datum < start.bankAb) { eintraege.push({ ...basis, art: "historisch", wert: p.betrag }); continue; }
    const links = verknuepft.get(p.ref);
    if (links) {
      const gebucht = links.filter((l) => l.ziel === p.ziel).reduce((s, l) => s + l.wert, 0);
      const rest = p.betrag - gebucht;
      if (p.status !== "erledigt" && rest > 0 && !ueberfaellig(p)) eintraege.push({ ...basis, art: "rest", wert: rest, gebucht });
      continue;
    }
    if (p.status === "erledigt") { eintraege.push({ ...basis, art: "manuell", wert: p.betrag }); continue; }
    if (ueberfaellig(p)) { offen.push({ ...basis, wert: p.betrag }); continue; }
    eintraege.push({ ...basis, art: "plan", wert: p.betrag });
  }
  eintraege.sort((a, b) => (a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : 0));

  // ---- Jahre
  const kasseStart = (start.kasse ?? []).reduce((s, k) => s + cent(k.betrag), 0);
  const gR = cent(start.guthaben?.R ?? 0), gK = cent(start.guthaben?.K ?? 0);
  const letztesJahr = Math.max(bisJahr, ...eintraege.map((e) => e.jahr));
  const jahre = [];
  let kasse = kasseStart, cumR = 0, cumK = 0;
  let dVor = (cumR - gR) - (cumK - gK); // > 0: K liegt zurück
  for (let y = startJahr; y <= letztesJahr; y++) {
    const ein = eintraege.filter((e) => e.jahr === y);
    const summe = (pred) => ein.filter(pred).reduce((s, e) => s + e.wert, 0);
    const j = {
      jahr: y,
      kasseAnfang: kasse,
      einnahmen: summe((e) => e.ziel === "einnahme"),
      kosten: summe((e) => e.ziel === "firma"),
      entR: summe((e) => e.ziel === "R"),
      entK: summe((e) => e.ziel === "K"),
      istR: summe((e) => e.ziel === "R" && IST_ARTEN.has(e.art)),
      istK: summe((e) => e.ziel === "K" && IST_ARTEN.has(e.art)),
      istEinnahmen: summe((e) => e.ziel === "einnahme" && IST_ARTEN.has(e.art)),
      gewinnmindernd: summe((e) => e.ziel !== "einnahme" && e.mindertGewinn === true),
      unklar: summe((e) => e.ziel !== "einnahme" && (e.mindertGewinn === null || e.mindertGewinn === undefined)),
      offen: offen.filter((o) => o.jahr === y).length,
      dAnfang: dVor,
    };
    kasse += j.einnahmen - j.kosten - j.entR - j.entK;
    cumR += j.entR; cumK += j.entK;
    j.kasseEnde = kasse;
    j.ueberschuss = j.einnahmen - j.kosten - j.entR - j.entK;   // „nicht verbraucht“
    j.gewinnRest = j.einnahmen - j.gewinnmindernd;              // grob: was davon den Gewinn nicht mindert
    j.dEnde = (cumR - gR) - (cumK - gK);
    // Verteilung: das Jahr soll die Einnahmen nach gemeinsamen Kosten verbrauchen und den Rückstand ausgleichen
    const budget = j.einnahmen - j.kosten;
    let sollK = 0, sollR = 0;
    if (budget > 0) {
      sollK = Math.round((budget + dVor) / 2); sollR = budget - sollK;
      if (sollR < 0) { sollR = 0; sollK = budget; }
      if (sollK < 0) { sollK = 0; sollR = budget; }
    }
    Object.assign(j, { budget, sollR, sollK, freiR: sollR - j.entR, freiK: sollK - j.entK });
    j.warnungen = [];
    if (j.kasseEnde < 0) j.warnungen.push({ art: "kasse", text: "Kasse im Minus", betrag: j.kasseEnde });
    dVor = j.dEnde;
    jahre.push(j);
  }
  // Am Ende des Plans: Lässt sich der Rückstand noch aus der Kasse ausgleichen? (Zwischendurch können spätere
  // Einnahmen den Ausgleich bringen; darum nur hier.)
  const letztes = jahre[jahre.length - 1];
  if (letztes) {
    const rueck = Math.abs(letztes.dEnde);
    if (rueck > 0 && rueck > Math.max(0, letztes.kasseEnde)) {
      letztes.warnungen.push({ art: "ausgleich", text: "Kasse reicht am Planende nicht für den Ausgleich", betrag: rueck - Math.max(0, letztes.kasseEnde) });
    }
  }

  // ---- Stand heute (nur Gebuchtes)
  const ist = eintraege.filter((e) => IST_ARTEN.has(e.art) && e.datum <= heute);
  const istSumme = (z) => ist.filter((e) => e.ziel === z).reduce((s, e) => s + e.wert, 0);
  const heuteStand = {
    entR: istSumme("R"), entK: istSumme("K"), einnahmen: istSumme("einnahme"), kosten: istSumme("firma"),
  };
  heuteStand.d = (heuteStand.entR - gR) - (heuteStand.entK - gK);
  heuteStand.kasse = kasseStart + heuteStand.einnahmen - heuteStand.kosten - heuteStand.entR - heuteStand.entK;

  // ---- Abgleich mit dem Kontostand der Bank
  let abgleich = null;
  if (d.saldo && d.saldo.betrag !== undefined && d.saldo.betrag !== null) {
    const saldo = cent(d.saldo.betrag);
    const abStichtag = umsaetze.filter((u) => u.buchungstag >= start.bankAb);
    const seitAb = abStichtag.reduce((s, u) => s + umsatzCent(u), 0);
    const kontoVorAb = saldo - seitAb;
    const historisch = eintraege.filter((e) => e.art === "historisch");
    const kasseVorAb = kasseStart + historisch.reduce((s, e) => s + kassenWirkung(e.ziel, e.wert), 0);
    const manuellAb = eintraege.filter((e) => e.art === "manuell" && e.datum >= start.bankAb && e.datum <= heute)
      .reduce((s, e) => s + kassenWirkung(e.ziel, e.wert), 0);
    const ersteBuchung = umsaetze[0]?.buchungstag ?? null;
    abgleich = {
      saldo, stichtag: d.saldo.stichtag ?? null,
      kasseApp: heuteStand.kasse,
      differenz: saldo - heuteStand.kasse,
      kontoVorAb, kasseVorAb, startDifferenz: kontoVorAb - kasseVorAb,
      offeneBuchungen: eingang.reduce((s, u) => s + umsatzCent(u), 0),
      neutraleBuchungen: neutral.reduce((s, u) => s + umsatzCent(u), 0),
      manuellAb,
      ersteBuchung,
      // Beginnen die Bankdaten deutlich nach dem Stichtag, fehlen dazwischen womöglich Buchungen
      lueckenhaft: !ersteBuchung || tageZwischen(start.bankAb, ersteBuchung) > 10,
    };
  }

  return { eintraege, eingang, neutral, archiv, offen, entfallen, jahre, heute: heuteStand, abgleich, kasseStart, guthaben: { R: gR, K: gK } };
}

function tageZwischen(a, b) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

// ---------------------------------------------------------------- Zuordnung: Regeln und Plan-Kandidaten

const klein = (s) => String(s ?? "").toLocaleLowerCase("de-DE");

/** Passt die Regel auf den Umsatz? */
export function regelPasst(regel, u) {
  if (!regel || regel.aktiv === false || !String(regel.text ?? "").trim()) return false;
  const betrag = umsatzCent(u);
  if (regel.richtung === "eingang" && betrag <= 0) return false;
  if (regel.richtung === "ausgang" && betrag >= 0) return false;
  const text = klein(regel.text).trim();
  const gp = klein(u.gegenpartei?.name);
  const vz = klein(u.verwendungszweck);
  if (regel.feld === "gegenpartei") return gp.includes(text);
  if (regel.feld === "zweck") return vz.includes(text);
  return gp.includes(text) || vz.includes(text);
}

/**
 * Plan-Posten, mit denen ein Umsatz verknüpft werden kann: gleiches Ziel, nicht entfallen, ab Stichtag, Monat der
 * Buchung ±1 (bei „nur Jahr“: gleiches Jahr). Auch „erledigt“ ist möglich: Dann ersetzt die Buchung den Planbetrag
 * (z. B. ein Kauf, der aus der Excel als erledigt übernommen wurde und jetzt im Konto auftaucht).
 * Sortiert nach Nähe (zuerst der älteste offene aus Vormonat/Monat, damit verspätete Abbuchungen den richtigen Monat
 * treffen), dann nach Betrag.
 */
export function planKandidaten(d, u, ziel, ausserUmsatz = null) {
  const bisMonat = `${Math.max(Number(d.start.bisJahr) || 0, Number(u.buchungstag.slice(0, 4)) + 1)}-12`;
  const belegt = new Set();
  for (const [id, z] of Object.entries(d.zuordnungen ?? {})) {
    if (id === ausserUmsatz) continue;
    for (const r of z?.plan ?? []) belegt.add(r);
  }
  const m = u.buchungstag.slice(0, 7);
  const betrag = Math.abs(umsatzCent(u));
  return planPosten(d.serien ?? [], d.posten ?? [], bisMonat)
    .filter((p) => p.ziel === ziel && p.status !== "entfaellt" && p.datum >= d.start.bankAb)
    .filter((p) => (p.nurJahr ? p.datum.slice(0, 4) === u.buchungstag.slice(0, 4) : p.monat >= monatPlus(m, -1) && p.monat <= monatPlus(m, 1)))
    .map((p) => ({ ...p, belegt: belegt.has(p.ref), abstand: p.nurJahr ? 6 : Math.abs(monatsAbstand(p.monat, m)) }))
    .sort((a, b) => (a.belegt - b.belegt) || (a.monat < m && b.monat >= m ? -1 : b.monat < m && a.monat >= m ? 1 : 0) ||
      (a.abstand - b.abstand) || (Math.abs(a.betrag - betrag) - Math.abs(b.betrag - betrag)));
}
/**
 * Vorschlag aus den Kandidaten: der freie Posten mit dem nächsten Betrag, höchstens 50 % daneben (mindestens 1 €).
 * Bei Einnahmen zählt nur das Jahr (die Provision kommt selten auf den Euro genau wie geplant). Liefert ref oder "".
 */
export function planVorschlag(kandidaten, betragCent, ziel) {
  const frei = kandidaten.filter((k) => !k.belegt);
  if (ziel === "einnahme") return frei[0]?.ref ?? "";
  const b = Math.abs(betragCent);
  let best = null;
  for (const k of frei) {
    const diff = Math.abs(k.betrag - b);
    if (diff > Math.max(100, b * 0.5)) continue;
    if (!best || diff < best.diff) best = { ref: k.ref, diff };
  }
  return best?.ref ?? "";
}
function monatsAbstand(a, b) {
  const [ya, ma] = a.split("-").map(Number); const [yb, mb] = b.split("-").map(Number);
  return (ya * 12 + ma) - (yb * 12 + mb);
}

/** Zuordnung aus einer Regel: ganzer Betrag an ein Ziel, verknüpft mit dem passenden offenen Vorkommen der Serie. */
export function zuordnungAusRegel(d, regel, u) {
  const teil = { ziel: regel.ziel, betrag: euro(umsatzCent(u)), bez: regel.bez || u.gegenpartei?.name || "", mindertGewinn: regel.mindertGewinn ?? null };
  const z = { teile: [teil], plan: [], auto: true, regel: regel.id };
  if (regel.serie && ZIELE.includes(regel.ziel)) {
    const k = planKandidaten(d, u, regel.ziel).find((p) => p.typ === "serie" && p.quelleId === regel.serie && !p.belegt);
    if (k) z.plan.push(k.ref);
  }
  return z;
}

/** Regeln auf den Eingang anwenden: liefert {umsatzId: zuordnung} für alle Umsätze, auf die eine Regel passt. */
export function regelnAnwenden(d, regeln, eingang) {
  const neu = {};
  const arbeit = { ...d, zuordnungen: { ...(d.zuordnungen ?? {}) } };
  for (const u of eingang) {
    const r = regeln.find((x) => regelPasst(x, u));
    if (!r) continue;
    const z = zuordnungAusRegel(arbeit, r, u);
    neu[u.id] = z;
    arbeit.zuordnungen[u.id] = z; // damit derselbe Plan-Posten nicht zweimal verknüpft wird
  }
  return neu;
}

/** Text zu einem Plan-Rhythmus, z. B. "monatlich · 05/2026–12/2030" oder "einmalig · 2026". */
export function rhythmusText(x) {
  const mm = (m) => (istMonat(m) ? `${m.slice(5)}/${m.slice(0, 4)}` : "");
  if (x.von !== undefined) return `monatlich · ${mm(x.von)}–${x.bis ? mm(x.bis) : "offen"}`;
  if (istJahr(x.datum)) return `einmalig · ${x.datum}`;
  if (istDatum(x.datum)) return `einmalig · ${x.datum.slice(8)}.${x.datum.slice(5, 7)}.${x.datum.slice(0, 4)}`;
  return "einmalig";
}
