// RuK – Ansichten: baut HTML aus dem Zustand. Keine Ereignisse, kein Speichern (das macht app.js).
// Breiten von Balken stehen in data-breite (Prozent); app.js überträgt sie, weil die Sicherheitsrichtlinie
// keine style-Attribute im HTML erlaubt.
import { ZIELE, ZIEL_TEXT, rhythmusText, istJahr, cent } from "./lib/rechnung.js";
import { eur, eurE, esc, datumText, datumKurz, monatName, zeitText } from "./lib/daten.js";

// ---------------------------------------------------------------- Bausteine

const PFADE = {
  zahnrad: '<path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  neu: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  zu: '<path d="M6 6l12 12M18 6 6 18"/>',
  pfeil: '<path d="m9 6 6 6-6 6"/>',
  schloss: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  waage: '<path d="M12 3v18M7 21h10M5 7h14"/><path d="m5 7-3 7a3 3 0 0 0 6 0L5 7ZM19 7l-3 7a3 3 0 0 0 6 0l-3-7Z"/>',
  liste: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  kalender: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  balken: '<path d="M3 3v18h18"/><path d="M7 15v3M12 10v8M17 6v12"/>',
  warn: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
};
export const icon = (n, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PFADE[n] ?? ""}</svg>`;

const minus = (c) => (c > 0 ? `− ${eur(c)}` : c < 0 ? `+ ${eur(-c)}` : eur(0));
const chip = (ziel) => `<span class="chip chip-${ziel}">${esc(ZIEL_TEXT[ziel] ?? ziel)}</span>`;
const betragKlasse = (c) => (c > 0 ? "pos" : c < 0 ? "neg" : "");
const ART_TEXT = { historisch: "vor Bankdaten", manuell: "erledigt", bank: "gebucht", plan: "geplant", rest: "Rest geplant" };
const art = (a) => `<span class="art art-${a}">${ART_TEXT[a] ?? a}</span>`;

/** Wer liegt zurück? d > 0: K hat weniger entnommen. */
export function rueckstand(d) {
  if (Math.abs(d) < 100) return { wer: null, betrag: 0 };
  return d > 0 ? { wer: "K", vor: "R", betrag: d } : { wer: "R", vor: "K", betrag: -d };
}

export function kopf(S) {
  const titel = { uebersicht: "Übersicht", buchungen: "Buchungen", planung: "Planung", jahre: "Jahre", einstellungen: "Einstellungen" }[S.tab];
  return `<header class="kopf">
    <div class="marke"><span class="logo" aria-hidden="true">R<i>|</i>K</span><span class="titel">${titel}</span></div>
    <div class="kopf-rechts">
      <span class="ich chip chip-${S.rolle}" title="Angemeldet als ${S.rolle}">${S.rolle}</span>
      <button class="knopf-rund${S.tab === "einstellungen" ? " aktiv" : ""}" data-aktion="tab" data-tab="einstellungen" aria-label="Einstellungen">${icon("zahnrad")}</button>
    </div>
  </header>`;
}

export function navigation(S) {
  const n = S.erg?.eingang.length ?? 0;
  const t = (id, label, ic, badge = "") => `<button class="nav-knopf${S.tab === id ? " aktiv" : ""}" data-aktion="tab" data-tab="${id}" aria-current="${S.tab === id ? "page" : "false"}">${icon(ic)}<span>${label}</span>${badge}</button>`;
  return `<nav class="nav">
    ${t("uebersicht", "Übersicht", "waage")}
    ${t("buchungen", "Buchungen", "liste", n ? `<b class="badge">${n}</b>` : "")}
    ${t("planung", "Planung", "kalender")}
    ${t("jahre", "Jahre", "balken")}
  </nav>`;
}

// ---------------------------------------------------------------- Übersicht

export function uebersicht(S) {
  const e = S.erg;
  const r = rueckstand(e.heute.d);
  const gR = e.guthaben.R, gK = e.guthaben.K;
  const effR = e.heute.entR - gR, effK = e.heute.entK - gK;
  const max = Math.max(effR, effK, 1);
  const jahr = Number(S.heute.slice(0, 4));
  const j = e.jahre.find((x) => x.jahr === jahr);
  const letztes = e.jahre[e.jahre.length - 1];
  const rEnde = j ? rueckstand(j.dEnde) : null;

  const held = `<section class="karte held">
    <p class="vorzeile">Ausgleich · Stand heute</p>
    ${r.wer
      ? `<p class="gross"><span class="farbe-${r.wer}">${r.wer}</span> hat ${eur(r.betrag, false)} gut</p>
         <p class="leise">${r.wer} hat bisher ${eur(r.betrag, false)} weniger entnommen als ${r.vor}${gR || gK ? " (mit Startguthaben)" : ""}.</p>`
      : `<p class="gross">Ausgeglichen</p><p class="leise">R und K haben gleich viel entnommen.</p>`}
    <div class="balken-paar" role="img" aria-label="Entnahmen seit Start: R ${eur(effR, false)}, K ${eur(effK, false)}">
      <div class="balken-zeile"><span class="balken-name">R</span><span class="balken-spur"><span class="balken balken-R" data-breite="${Math.max(0, effR) / max * 100}"></span></span><span class="balken-wert">${eur(effR, false)}</span></div>
      <div class="balken-zeile"><span class="balken-name">K</span><span class="balken-spur"><span class="balken balken-K" data-breite="${Math.max(0, effK) / max * 100}"></span></span><span class="balken-wert">${eur(effK, false)}</span></div>
    </div>
    <p class="fuss">Entnahmen seit ${datumText(S.start.startdatum)}${gR || gK ? ", abzüglich Startguthaben" : ""}. Nur Gebuchtes${S.start.bankAb > S.start.startdatum ? `, vor dem ${datumText(S.start.bankAb)} laut Planung` : ""}.</p>
    ${rEnde && j ? `<p class="fuss">Ende ${jahr} mit Planung: ${rEnde.wer ? `<b class="farbe-${rEnde.wer}">${rEnde.wer}</b> hat ${eur(rEnde.betrag, false)} gut` : "ausgeglichen"}.</p>` : ""}
  </section>`;

  return `${held}${hinweise(S)}${j ? verteilungKarte(S, j) : ""}${kasseKarte(S)}${letztes && letztes.jahr !== jahr ? planendeKarte(letztes) : ""}`;
}

function verteilungKarte(S, j) {
  const restR = j.entR - j.istR, restK = j.entK - j.istK;
  if (j.budget <= 0) {
    return `<section class="karte"><h2>${j.jahr} · Verteilung</h2>
      <p class="leise">Für ${j.jahr} ist keine Einnahme geplant. Entnahmen gehen zulasten der Kasse.</p>
      ${tabelle([["", "R", "K"], ["Entnommen", eur(j.istR, false), eur(j.istK, false)], ["Noch geplant", eur(restR, false), eur(restK, false)]])}
    </section>`;
  }
  const frei = (c) => `<b class="${c < 0 ? "neg" : "pos"}">${eur(c, false)}</b>`;
  return `<section class="karte"><h2>${j.jahr} · Verteilung</h2>
    <dl class="werte">
      <div><dt>Einnahmen${j.istEinnahmen < j.einnahmen ? " (geplant)" : ""}</dt><dd>${eur(j.einnahmen, false)}</dd></div>
      <div><dt>Gemeinsame Kosten</dt><dd>${j.kosten ? "− " : ""}${eur(j.kosten, false)}</dd></div>
      <div class="summe"><dt>Zu verteilen</dt><dd>${eur(j.budget, false)}</dd></div>
    </dl>
    ${tabelle([["", "R", "K"], ["Anteil", eur(j.sollR, false), eur(j.sollK, false)], ["Entnommen", eur(j.istR, false), eur(j.istK, false)],
      ["Noch geplant", eur(restR, false), eur(restK, false)], ["Noch frei", frei(j.freiR), frei(j.freiK)]], true)}
    <p class="fuss">Anteil: je die Hälfte von dem, was nach den gemeinsamen Kosten bleibt, dazu der Ausgleich des Rückstands aus dem Vorjahr (${j.dAnfang ? `${rueckstand(j.dAnfang).wer} hatte ${eur(Math.abs(j.dAnfang), false)} gut` : "keiner"}).</p>
  </section>`;
}

function kasseKarte(S) {
  const a = S.erg.abgleich;
  if (!a) {
    return `<section class="karte"><h2>Kasse</h2>
      <dl class="werte"><div><dt>Laut App</dt><dd>${eur(S.erg.heute.kasse, false)}</dd></div></dl>
      <p class="leise">${S.konfig.hub_code_gesetzt ? "Noch kein Kontostand vom Bank-Hub. „Jetzt abholen“ unter Buchungen." : "Der Bank-Hub ist noch nicht verbunden (Einstellungen → Bank-Hub)."}</p></section>`;
  }
  const ok = Math.abs(a.differenz) < 100;
  return `<section class="karte"><h2>Kasse</h2>
    <dl class="werte">
      <div><dt>Kontostand laut Bank${a.stichtag ? ` (${datumText(a.stichtag)})` : ""}</dt><dd>${eur(a.saldo)}</dd></div>
      <div><dt>Laut App</dt><dd>${eur(a.kasseApp)}</dd></div>
      <div class="summe"><dt>Differenz</dt><dd class="${ok ? "pos" : "warn"}">${eur(a.differenz)}</dd></div>
    </dl>
    ${ok ? `<p class="leise">Bank und App stimmen überein.</p>` : `<details class="aufklapp"><summary>Woher kommt die Differenz?</summary>
      <dl class="werte klein">
        <div><dt>Startwerte gegen Konto am ${datumText(vortag(S.start.bankAb))}</dt><dd>${eur(a.startDifferenz)}</dd></div>
        <div><dt>Buchungen noch nicht zugeordnet</dt><dd>${eur(a.offeneBuchungen)}</dd></div>
        <div><dt>Buchungen „zählt nicht“</dt><dd>${eur(a.neutraleBuchungen)}</dd></div>
        ${a.manuellAb ? `<div><dt>„erledigt“ ohne Bankbuchung</dt><dd>${eur(-a.manuellAb)}</dd></div>` : ""}
      </dl>
      <p class="fuss">Konto am ${datumText(vortag(S.start.bankAb))} laut Bank: ${eur(a.kontoVorAb)}. Laut Startwerten und Planung bis dahin: ${eur(a.kasseVorAb)}.
      ${a.lueckenhaft ? `<br><b class="warn">Die Bankdaten beginnen erst am ${a.ersteBuchung ? datumText(a.ersteBuchung) : "–"}; dieser Vergleich ist deshalb ungenau.</b>` : ""}</p>
      ${Math.abs(a.startDifferenz) >= 100 ? `<button class="knopf klein" data-aktion="start-abgleichen">Kassen-Startwert an Kontostand angleichen</button>
      <p class="fuss">Setzt die Kasse zum Start auf ${eur(S.erg.kasseStart + a.startDifferenz)} (bisher ${eur(S.erg.kasseStart)}), damit Startwerte und Planung bis zum ${datumText(vortag(S.start.bankAb))} zum Kontostand passen. Mit doppelter Nachfrage.
      ${a.lueckenhaft ? `<b class="warn">Nur angleichen, wenn sicher ist, dass zwischen dem ${datumText(S.start.bankAb)} und der ersten Buchung keine Buchungen fehlen.</b>` : ""}</p>` : ""}
    </details>`}
  </section>`;
}
function vortag(d) {
  const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}

function planendeKarte(j) {
  const r = rueckstand(j.dEnde);
  const w = j.warnungen.find((x) => x.art === "ausgleich");
  return `<section class="karte${w ? " karte-warn" : ""}"><h2>Planende ${j.jahr}</h2>
    <dl class="werte">
      <div><dt>Ausgleich</dt><dd>${r.wer ? `<b class="farbe-${r.wer}">${r.wer}</b> hat ${eur(r.betrag, false)} gut` : "ausgeglichen"}</dd></div>
      <div><dt>Kasse</dt><dd>${eur(j.kasseEnde, false)}</dd></div>
    </dl>
    ${w ? `<p class="warn">${icon("warn")} Die Kasse reicht nicht für den Ausgleich: Es fehlen ${eur(w.betrag, false)}.</p>` : ""}
  </section>`;
}

function hinweise(S) {
  const e = S.erg, h = [];
  if (e.eingang.length) h.push(`<button class="hinweis" data-aktion="tab" data-tab="buchungen">${e.eingang.length} Buchung${e.eingang.length === 1 ? "" : "en"} zuordnen ${icon("pfeil")}</button>`);
  if (e.offen.length) h.push(`<button class="hinweis" data-aktion="offen-zeigen">${e.offen.length} geplante${e.offen.length === 1 ? "r Posten" : " Posten"} nicht im Konto gefunden ${icon("pfeil")}</button>`);
  const anderer = S.rolle === "R" ? "K" : "R";
  const p = S.personen.find((x) => x.rolle === anderer);
  if (p && !p.aktiv && !p.einladung_bis) h.push(`<button class="hinweis" data-aktion="tab" data-tab="einstellungen">${anderer} hat noch keinen Zugang – einladen ${icon("pfeil")}</button>`);
  if (!S.konfig.hub_code_gesetzt) h.push(`<button class="hinweis" data-aktion="tab" data-tab="einstellungen">Bank-Hub verbinden ${icon("pfeil")}</button>`);
  if (S.konfig.abhol_fehler) h.push(`<p class="hinweis hinweis-fehler">${icon("warn")} Abholung: ${esc(S.konfig.abhol_fehler)}</p>`);
  if (S.konfig.abhol_hinweis) h.push(`<p class="hinweis hinweis-warn">${icon("warn")} ${esc(S.konfig.abhol_hinweis)}</p>`);
  if (S.fehlerhaft) h.push(`<p class="hinweis hinweis-fehler">${icon("warn")} ${S.fehlerhaft} Einträge ließen sich nicht entschlüsseln.</p>`);
  return h.length ? `<div class="hinweise">${h.join("")}</div>` : "";
}

function tabelle(zeilen, letzteBetont = false) {
  const [kopfZ, ...rest] = zeilen;
  return `<table class="tab"><thead><tr>${kopfZ.map((x, i) => `<th${i ? ` class="farbe-${x}"` : ""}>${x}</th>`).join("")}</tr></thead>
    <tbody>${rest.map((z, i) => `<tr${letzteBetont && i === rest.length - 1 ? ' class="betont"' : ""}>${z.map((x, k) => (k ? `<td>${x}</td>` : `<th scope="row">${x}</th>`)).join("")}</tr>`).join("")}</tbody></table>`;
}

// ---------------------------------------------------------------- Buchungen

export function buchungen(S) {
  const e = S.erg;
  const k = S.konfig;
  const filter = S.buchungsFilter;
  const zugeordnet = S.umsaetze.filter((u) => u.buchungstag >= S.start.bankAb && S.zuordnungen[u.id]);
  const listen = { offen: e.eingang, zugeordnet: [...zugeordnet].reverse(), vorher: [...e.archiv].reverse() };
  const liste = listen[filter] ?? [];
  const seg = (id, label, n) => `<button class="seg${filter === id ? " aktiv" : ""}" data-aktion="buchungsfilter" data-filter="${id}">${label}${n !== null ? ` <b>${n}</b>` : ""}</button>`;
  let monat = "", zeilen = "";
  for (const u of liste) {
    const m = u.buchungstag.slice(0, 7);
    if (m !== monat) { zeilen += `<li class="monat">${monatName(m)}</li>`; monat = m; }
    zeilen += buchungZeile(S, u, filter !== "vorher");
  }
  const leer = { offen: "Alles zugeordnet.", zugeordnet: "Noch nichts zugeordnet.", vorher: `Keine Buchungen vor dem ${datumText(S.start.bankAb)}.` }[filter];
  return `<section class="leiste">
      <p class="leise">${k.abgeholt_am ? `Abgeholt ${zeitText(k.abgeholt_am)}` : "Noch nie abgeholt"}${k.konto_endung ? ` · Konto …${esc(k.konto_endung)}` : ""}</p>
      <button class="knopf klein" data-aktion="abholen"${k.hub_code_gesetzt ? "" : " disabled"}>${icon("neu")} Jetzt abholen</button>
    </section>
    <div class="segmente" role="tablist">${seg("offen", "Offen", e.eingang.length)}${seg("zugeordnet", "Zugeordnet", zugeordnet.length)}${seg("vorher", `Vor ${datumKurz(S.start.bankAb)}`, e.archiv.length)}</div>
    ${filter === "vorher" ? `<p class="leise abstand">Buchungen vor dem ${datumText(S.start.bankAb)} zählen nicht: Bis dahin gelten die Startwerte und die Planung (wie in der Excel).</p>` : ""}
    ${liste.length ? `<ul class="buchungsliste">${zeilen}</ul>` : `<p class="leer">${leer}</p>`}`;
}

function buchungZeile(S, u, klickbar) {
  const z = S.zuordnungen[u.id];
  const c = cent(u.betrag);
  const chips = z ? [...new Set(z.teile.map((t) => t.ziel))].map(chip).join("") + (z.auto ? '<span class="art">Regel</span>' : "") + (z.plan?.length ? '<span class="art">Plan</span>' : "") : "";
  const inhalt = `<span class="b-tag">${datumKurz(u.buchungstag)}</span>
    <span class="b-text"><b>${esc(u.gegenpartei?.name || u.buchungsart || "Buchung")}</b><small>${esc(u.verwendungszweck ?? "")}</small>${chips ? `<span class="b-chips">${chips}</span>` : ""}</span>
    <span class="b-betrag ${betragKlasse(c)}">${eur(c)}</span>`;
  return klickbar ? `<li><button class="buchung" data-aktion="zuordnen" data-id="${esc(u.id)}">${inhalt}</button></li>` : `<li><div class="buchung still">${inhalt}</div></li>`;
}

// ---------------------------------------------------------------- Planung

export function planung(S) {
  const gruppen = ZIELE.map((ziel) => {
    const serien = S.serien.filter((s) => s.ziel === ziel).sort((a, b) => (a.von < b.von ? -1 : a.von > b.von ? 1 : 0));
    const posten = S.posten.filter((p) => p.ziel === ziel).sort((a, b) => (String(a.datum) < String(b.datum) ? -1 : 1));
    const titel = { einnahme: "Einnahmen", firma: "Gemeinsame Kosten", R: "Entnahmen R", K: "Entnahmen K" }[ziel];
    const schutz = ziel === "einnahme" ? `<span class="schutz" title="Änderungen mit doppelter Nachfrage und im Protokoll">${icon("schloss")}</span>` : "";
    const zeilen = [
      ...serien.map((s) => planZeile(`serie:${s.id}`, s.bez, rhythmusText(s), `${eurE(s.betrag)}<small>/Monat</small>`, null)),
      ...posten.map((p) => planZeile(`posten:${p.id}`, p.bez, rhythmusText(p), eurE(p.betrag), p.status)),
    ].join("");
    return `<section class="karte"><h2>${titel} ${schutz}</h2>
      ${zeilen ? `<ul class="planliste">${zeilen}</ul>` : `<p class="leise">Noch nichts geplant.</p>`}
      <button class="knopf klein leicht" data-aktion="plan-neu" data-ziel="${ziel}">${icon("plus")} Posten</button>
    </section>`;
  });
  return `<p class="leise abstand">Was künftig ein- und ausgeht. Ab dem ${datumText(S.start.bankAb)} ersetzen zugeordnete Bankbuchungen die Planung; bis dahin gilt die Planung als geschehen.</p>${gruppen.join("")}`;
}
function planZeile(id, bez, rhythmus, betrag, status) {
  const st = status && status !== "geplant" ? `<span class="art art-${status === "erledigt" ? "manuell" : "entfaellt"}">${status === "erledigt" ? "erledigt" : "entfällt"}</span>` : "";
  return `<li><button class="planposten" data-aktion="plan-bearbeiten" data-id="${esc(id)}">
    <span class="b-text"><b>${esc(bez)}</b><small>${esc(rhythmus)} ${st}</small></span><span class="b-betrag">${betrag}</span>${icon("pfeil", "leise")}</button></li>`;
}

// ---------------------------------------------------------------- Jahre

const IST = new Set(["historisch", "manuell", "bank"]);

function planNachRef(S, ref) {
  const [t, id] = String(ref).split(":");
  return (t === "s" ? S.serien : S.posten).find((y) => y.id === id) ?? null;
}
/** Bezeichnung für die Gruppe: bei verknüpften Bankbuchungen die des Plan-Postens (so stehen sie neben dem Plan). */
function gruppenBez(S, x) {
  if (x.art === "bank") {
    const ref = S.zuordnungen[x.umsatzId]?.plan?.[0];
    const p = ref ? planNachRef(S, ref) : null;
    if (p?.bez) return p.bez;
  }
  return x.bez || "ohne Bezeichnung";
}

/**
 * Posten eines Jahres für ein Ziel, zusammengefasst nach Bezeichnung (wie eine Zeile der Excel).
 * [{ key, bez, eintraege, summe, anzahl, geplant (Anzahl noch geplanter Posten), gleich (Einzelbetrag, wenn alle
 *    gleich), erstes }]
 */
export function gruppen(S, jahr, ziel) {
  const map = new Map();
  for (const x of S.erg.eintraege) {
    if (x.jahr !== jahr || x.ziel !== ziel) continue;
    const bez = gruppenBez(S, x);
    const key = bez.toLocaleLowerCase("de-DE").replace(/\s+/g, " ").trim();
    let g = map.get(key);
    if (!g) { g = { key, bez, eintraege: [], summe: 0, geplant: 0, erstes: x.datum }; map.set(key, g); }
    g.eintraege.push(x); g.summe += x.wert;
    if (!IST.has(x.art)) g.geplant++;
    if (x.datum < g.erstes) g.erstes = x.datum;
  }
  const liste = [...map.values()];
  for (const g of liste) {
    g.anzahl = g.eintraege.length;
    g.gleich = g.eintraege.every((x) => x.wert === g.eintraege[0].wert) ? g.eintraege[0].wert : null;
  }
  return liste.sort((a, b) => (a.erstes < b.erstes ? -1 : a.erstes > b.erstes ? 1 : 0));
}

const zahl0 = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });
const zahl2 = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Betrag ohne €-Zeichen (in der Gegenüberstellung), Minus als echtes Minuszeichen. */
const zahl = (c) => (c % 100 === 0 ? zahl0 : zahl2).format(c / 100).replace("-", "−");
function gruppenUnter(g) {
  const teile = [];
  if (g.anzahl > 1) teile.push(g.gleich !== null ? `${g.anzahl} × ${zahl(g.gleich)}` : `${g.anzahl} Posten`);
  else if (!g.eintraege[0].nurJahr && g.eintraege[0].art === "bank") teile.push(datumKurz(g.eintraege[0].datum));
  let t = teile.join(" · ");
  if (g.geplant) t += g.geplant === g.anzahl ? `${t ? " · " : ""}geplant` : ` (${g.geplant} geplant)`;
  return t;
}
function rkZeile(g, jahr, ziel) {
  const unter = gruppenUnter(g);
  return `<li><button class="rk-zeile${g.geplant === g.anzahl ? " rk-plan" : ""}" data-aktion="gruppe" data-jahr="${jahr}" data-ziel="${ziel}" data-key="${esc(g.key)}">
    <span class="rk-text"><span>${esc(g.bez)}</span>${unter ? `<small>${esc(unter)}</small>` : ""}</span>
    <span class="rk-betrag">${zahl(Math.round(g.summe / 100) * 100)}</span></button></li>`;
}
const ausgleichText = (d) => { const r = rueckstand(d); return r.wer ? `<b class="farbe-${r.wer}">${r.wer}</b> hat ${eur(r.betrag, false)} gut` : "ausgeglichen"; };

export function jahre(S) {
  const e = S.erg;
  return e.jahre.map((j, i) => {
    const gR = gruppen(S, j.jahr, "R"), gK = gruppen(S, j.jahr, "K"), gF = gruppen(S, j.jahr, "firma");
    const eintraege = e.eintraege.filter((x) => x.jahr === j.jahr);
    const offenePosten = e.offen.filter((x) => x.jahr === j.jahr);
    const entf = e.entfallen.filter((x) => x.jahr === j.jahr);
    const verfuegbar = j.kasseAnfang + j.einnahmen;
    const postenOffen = S.offeneJahre?.has(j.jahr);
    return `<section class="karte jahr" id="jahr-${j.jahr}">
      <div class="jahr-kopf"><span class="jahr-zahl">${j.jahr}</span>
        <span class="jahr-kasse">Kasse am Ende <b>${eur(j.kasseEnde, false)}</b>${j.warnungen.length ? ` ${icon("warn", "warn")}` : ""}</span></div>
      <p class="jahr-verfuegbar">${i === 0 ? "Startwert" : "Übertrag"} ${eur(j.kasseAnfang, false)} + Einnahmen ${eur(j.einnahmen, false)} = <b>${eur(verfuegbar, false)}</b> verfügbar</p>

      <div class="rk">
        <div class="rk-kopf"><span class="farbe-R">R</span><span class="farbe-K">K</span></div>
        <div class="rk-spalten">
          <ul class="rk-liste rk-R">${gR.map((g) => rkZeile(g, j.jahr, "R")).join("") || '<li class="rk-leer">—</li>'}</ul>
          <ul class="rk-liste rk-K">${gK.map((g) => rkZeile(g, j.jahr, "K")).join("") || '<li class="rk-leer">—</li>'}</ul>
        </div>
        <div class="rk-summe"><span class="rk-halb"><span>Summe</span><b class="farbe-R">${eur(j.entR, false)}</b></span><span class="rk-halb rk-halb-K"><b class="farbe-K">${eur(j.entK, false)}</b><span>Summe</span></span></div>
      </div>
      ${gF.length ? `<div class="rk-firma"><p class="rk-firma-kopf">Gemeinsame Kosten <b>${eur(j.kosten, false)}</b></p>
        <ul class="rk-liste">${gF.map((g) => rkZeile(g, j.jahr, "firma")).join("")}</ul></div>` : ""}
      <p class="rk-ausgleich">${i === 0 && !j.dAnfang ? "" : `Vorjahr: ${ausgleichText(j.dAnfang)} → `}Ende ${j.jahr}: ${ausgleichText(j.dEnde)}</p>
      ${j.warnungen.map((w) => `<p class="warn">${icon("warn")} ${esc(w.text)}${w.art === "ausgleich" ? `: es fehlen ${eur(w.betrag, false)}` : ""}</p>`).join("")}
      ${offenePosten.length ? `<p class="warn klein">${icon("warn")} ${offenePosten.length} geplante${offenePosten.length === 1 ? "r Posten" : " Posten"} nicht im Konto gefunden (unten unter „Alle Posten“)</p>` : ""}

      <details class="aufklapp"><summary>Kasse, Verteilung und Gewinn</summary>
        <dl class="werte klein">
          <div><dt>Kasse am Jahresanfang</dt><dd>${eur(j.kasseAnfang)}</dd></div>
          <div><dt>Einnahmen</dt><dd${j.einnahmen ? ' class="pos"' : ""}>${j.einnahmen ? "+ " : ""}${eur(j.einnahmen)}</dd></div>
          <div><dt>Gemeinsame Kosten</dt><dd>${minus(j.kosten)}</dd></div>
          <div><dt><span class="farbe-R">Entnahmen R</span></dt><dd>${minus(j.entR)}</dd></div>
          <div><dt><span class="farbe-K">Entnahmen K</span></dt><dd>${minus(j.entK)}</dd></div>
          <div class="summe"><dt>Kasse am Jahresende</dt><dd>${eur(j.kasseEnde)}</dd></div>
          <div><dt>Nicht verbraucht</dt><dd>${eur(j.ueberschuss)}</dd></div>
          ${j.budget > 0 ? `<div><dt>Anteil R / K</dt><dd>${eur(j.sollR, false)} / ${eur(j.sollK, false)}</dd></div>
          <div><dt>Noch frei R / K</dt><dd>${eur(j.freiR, false)} / ${eur(j.freiK, false)}</dd></div>` : ""}
        </dl>
        ${j.einnahmen ? `<dl class="werte klein">
          <div><dt>Mindert den Gewinn (markiert)</dt><dd>${minus(j.gewinnmindernd)}</dd></div>
          <div class="summe"><dt>Bleibt als Gewinn (grob)</dt><dd>${eur(j.gewinnRest)}</dd></div>
          <div><dt>Noch nicht markiert</dt><dd>${eur(j.unklar)}</dd></div>
        </dl>
        <p class="fuss">Gewinn nur so gut wie die Markierung „mindert Gewinn“ je Posten. Käufe von Werten (z. B. Firmenkauf, Uhren) mindern den Gewinn meist nicht sofort. Kein Steuerrat.</p>` : ""}
      </details>
      <details class="aufklapp" data-jahr="${j.jahr}"${postenOffen ? " open" : ""}><summary>Alle Posten (${eintraege.length}${offenePosten.length ? `, ${offenePosten.length} offen` : ""})</summary>
        <ul class="postenliste">
          ${offenePosten.map((x) => postenZeile(x, "offen")).join("")}
          ${eintraege.map((x) => postenZeile(x, x.art)).join("")}
          ${entf.map((x) => postenZeile(x, "entfaellt")).join("")}
        </ul>
      </details>
    </section>`;
  }).join("");
}

/** Inhalt des Blatts „Gruppe“: die einzelnen Posten einer Zeile der Gegenüberstellung. */
export function gruppenBlatt(S, jahr, ziel, key) {
  const g = gruppen(S, jahr, ziel).find((x) => x.key === key);
  if (!g) return null;
  return `<p class="leise">${chip(ziel)} ${jahr} · ${g.anzahl} Posten${g.geplant ? `, davon ${g.geplant} geplant` : ""} · zusammen <b>${eur(g.summe)}</b></p>
    <ul class="postenliste">${[...g.eintraege].sort((a, b) => (a.datum < b.datum ? -1 : 1)).map((x) => postenZeile(x, x.art)).join("")}</ul>`;
}

export function postenZeile(x, a) {
  const aktion = x.ref && ["plan", "offen", "manuell", "entfaellt", "rest"].includes(a)
    ? `<span class="aktionen">
        ${a === "plan" || a === "offen" || a === "rest" ? `<button class="mini" data-aktion="plan-status" data-ref="${esc(x.ref)}" data-status="erledigt">erledigt</button><button class="mini" data-aktion="plan-status" data-ref="${esc(x.ref)}" data-status="entfaellt">entfällt</button>` : ""}
        ${a === "manuell" || a === "entfaellt" ? `<button class="mini" data-aktion="plan-status" data-ref="${esc(x.ref)}" data-status="geplant">zurücksetzen</button>` : ""}
      </span>` : "";
  const label = a === "offen" ? '<span class="art art-offen">nicht im Konto</span>' : a === "entfaellt" ? '<span class="art art-entfaellt">entfällt</span>' : art(a);
  const buchung = x.umsatzId ? `<span class="aktionen"><button class="mini" data-aktion="zuordnen" data-id="${esc(x.umsatzId)}">Buchung öffnen</button></span>` : "";
  return `<li class="${a === "entfaellt" ? "durch" : ""}"><span class="p-tag">${x.nurJahr ? "—" : datumKurz(x.datum)}</span>
    <span class="b-text"><b>${esc(x.bez)}</b><small>${chip(x.ziel)} ${label}${x.mindertGewinn === true ? ' <span class="art">mindert Gewinn</span>' : ""}</small>${aktion}${buchung}</span>
    <span class="b-betrag">${eur(x.wert)}</span></li>`;
}

// ---------------------------------------------------------------- Einstellungen

export function einstellungen(S, version) {
  const s = S.start, k = S.konfig;
  const kasse = s.kasse.reduce((a, x) => a + cent(x.betrag), 0);
  const anderer = S.rolle === "R" ? "K" : "R";
  const personen = S.personen.map((p) => {
    const status = p.aktiv ? `seit ${datumText(String(p.seit ?? "").slice(0, 10))}${p.zuletzt ? `, zuletzt ${zeitText(p.zuletzt)}` : ""}` : "kein Zugang";
    const einl = p.einladung_bis ? `<br><small class="warn">Einladung offen bis ${zeitText(p.einladung_bis)}</small>` : "";
    const knopf = p.rolle === anderer
      ? (p.einladung_bis
        ? `<button class="knopf klein leicht" data-aktion="einladung-zurueck" data-rolle="${p.rolle}">Zurückziehen</button>`
        : `<button class="knopf klein" data-aktion="einladen" data-rolle="${p.rolle}">${p.aktiv ? "Neu einladen" : "Einladen"}</button>`)
      : `<span class="leise">du</span>`;
    return `<li class="zeile"><span>${chip(p.rolle)} <span class="leise">${status}</span>${einl}</span>${knopf}</li>`;
  }).join("");
  const regeln = S.regeln.map((r) => `<li><button class="planposten" data-aktion="regel-bearbeiten" data-id="${esc(r.id)}">
      <span class="b-text"><b>„${esc(r.text)}“ → ${esc(ZIEL_TEXT[r.ziel])}${r.bez ? ` · ${esc(r.bez)}` : ""}</b>
      <small>${{ gegenpartei: "Gegenpartei", zweck: "Verwendungszweck", beides: "Gegenpartei oder Zweck" }[r.feld]}${r.richtung ? ` · nur ${r.richtung === "eingang" ? "Eingänge" : "Ausgänge"}` : ""}${r.aktiv ? "" : " · aus"}</small></span>${icon("pfeil", "leise")}</button></li>`).join("");
  const protokoll = S.protokoll.slice(0, 30).map((p) => `<li><small class="leise">${zeitText(p.zeit)} · ${esc(p.rolle)}</small><span>${esc(p.wert?.text ?? "(nicht lesbar)")}</span></li>`).join("");
  return `
  <section class="karte"><h2>Startwerte ${icon("schloss")}</h2>
    <dl class="werte">
      <div><dt>Start</dt><dd>${datumText(s.startdatum)}</dd></div>
      <div><dt>Bankdaten ab</dt><dd>${datumText(s.bankAb)}</dd></div>
      <div><dt>Planung bis</dt><dd>${s.bisJahr}</dd></div>
      <div><dt>Kasse zum Start (${s.kasse.length} Posten)</dt><dd>${eur(kasse)}</dd></div>
      <div><dt>Startguthaben R / K</dt><dd>${eurE(s.guthaben.R)} / ${eurE(s.guthaben.K)}</dd></div>
    </dl>
    <button class="knopf klein" data-aktion="start-bearbeiten">Ändern</button>
    <p class="fuss">Änderungen nur mit doppelter Nachfrage; sie stehen im Protokoll.</p>
  </section>

  <section class="karte"><h2>Bank-Hub</h2>
    <dl class="werte">
      <div><dt>Konto</dt><dd>…${esc(k.konto_endung)}</dd></div>
      <div><dt>Zugangscode</dt><dd>${k.hub_code_gesetzt ? `hinterlegt ${zeitText(k.hub_code_am)}${k.hub_code_von ? ` von ${esc(k.hub_code_von)}` : ""}` : "<b class='warn'>fehlt</b>"}</dd></div>
      <div><dt>Letzte Abholung</dt><dd>${k.abgeholt_am ? zeitText(k.abgeholt_am) : "–"}</dd></div>
    </dl>
    ${k.abhol_fehler ? `<p class="warn">${esc(k.abhol_fehler)}</p>` : ""}
    <button class="knopf klein" data-aktion="hub-bearbeiten">${k.hub_code_gesetzt ? "Code oder Konto ändern" : "Bank-Hub verbinden"}</button>
  </section>

  <section class="karte"><h2>Zugänge</h2><ul class="zeilen">${personen}</ul>
    <p class="fuss">Kennwort vergessen? Die andere Person lädt neu ein; das alte Kennwort gilt dann nicht mehr. Verlieren beide ihr Kennwort, sind die Daten nicht mehr lesbar.</p>
  </section>

  <section class="karte"><h2>Regeln für Buchungen</h2>
    ${regeln ? `<ul class="planliste">${regeln}</ul>` : `<p class="leise">Noch keine. Beim Zuordnen einer Buchung lässt sich eine Regel anlegen.</p>`}
    <button class="knopf klein leicht" data-aktion="regel-neu">${icon("plus")} Regel</button>
  </section>

  <section class="karte"><h2>Protokoll</h2>
    ${protokoll ? `<ul class="protokoll">${protokoll}</ul>` : `<p class="leise">Noch leer.</p>`}
  </section>

  <section class="karte"><h2>Daten</h2>
    <div class="knopfreihe">
      <button class="knopf klein leicht" data-aktion="export">Sicherung herunterladen</button>
      <label class="knopf klein leicht">Importieren oder wiederherstellen<input type="file" accept="application/json,.json" data-aktion="import" hidden></label>
    </div>
    <p class="fuss">Die Sicherung enthält Startwerte, Planung, Regeln und Zuordnungen, unverschlüsselt (lesbares JSON) – gut aufbewahren.
      Wiederherstellen ersetzt genau diese Teile durch den Stand der Sicherung; Bankbuchungen und Protokoll bleiben.
      Startdaten (ruk-import) werden dagegen hinzugefügt.</p>
  </section>

  <section class="karte"><h2>Dieses Gerät</h2>
    <button class="knopf klein leicht" data-aktion="abmelden">Abmelden</button>
    <p class="fuss">Angemeldet als ${S.rolle}. Version ${version}.</p>
  </section>`;
}

// ---------------------------------------------------------------- Bildschirme ohne Anmeldung

export const rahmen = (inhalt) => `<div class="tor"><div class="tor-logo" aria-hidden="true">R<i>|</i>K</div>${inhalt}</div>`;

export const ladenSchirm = (text) => rahmen(`<p class="leise">${esc(text)}</p><div class="kreisel" aria-hidden="true"></div>`);

export const anmelden = (fehler) => rahmen(`<h1>Anmelden</h1>
  <form data-form="anmelden" class="formular" autocomplete="off">
    <label>Kennwort<input name="kennwort" inputmode="text" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" required></label>
    ${fehler ? `<p class="warn">${esc(fehler)}</p>` : ""}
    <button class="knopf voll" type="submit">Anmelden</button>
  </form>
  <p class="fuss">Kennwort vergessen? Die andere Person kann dich in der App neu einladen.</p>`);

export const einrichten = (fehler) => rahmen(`<h1>Einrichten</h1>
  <p class="leise">Einmalig. Danach bekommst du dein Kennwort und kannst die andere Person einladen.</p>
  <form data-form="einrichten" class="formular" autocomplete="off">
    <label>Einrichtungscode<input name="code" spellcheck="false" required></label>
    <fieldset class="wahl"><legend>Ich bin</legend>
      <label><input type="radio" name="rolle" value="K" checked> K</label>
      <label><input type="radio" name="rolle" value="R"> R</label>
    </fieldset>
    ${fehler ? `<p class="warn">${esc(fehler)}</p>` : ""}
    <button class="knopf voll" type="submit">Einrichten</button>
  </form>`);

export const einladung = (info, fehler) => rahmen(`<h1>Einladung</h1>
  ${info ? `<p>Du richtest den Zugang für <b class="farbe-${info.rolle}">${info.rolle}</b> ein${info.von ? ` (eingeladen von ${esc(info.von)})` : ""}.</p>` : ""}
  ${fehler ? `<p class="warn">${esc(fehler)}</p>` : ""}
  ${info ? `<button class="knopf voll" data-aktion="einladung-annehmen">Zugang einrichten</button>` : `<button class="knopf voll leicht" data-aktion="zur-anmeldung">Zur Anmeldung</button>`}`);

export const kennwortSchirm = (kennwort, rolle) => rahmen(`<h1>Dein Kennwort</h1>
  <p>Angemeldet als <b class="farbe-${rolle}">${rolle}</b>. Dieses Gerät merkt sich das Kennwort. Für ein weiteres Gerät brauchst du es:</p>
  <p class="kennwort" data-kennwort>${esc(kennwort)}</p>
  <button class="knopf klein leicht" data-aktion="kopieren" data-text="${esc(kennwort)}">Kopieren</button>
  <p class="fuss">Am besten im Passwort-Manager ablegen. Die App zeigt es nur dieses eine Mal.</p>
  <label class="haken"><input type="checkbox" data-aktion="notiert"> Ich habe das Kennwort sicher abgelegt.</label>
  <button class="knopf voll" data-aktion="weiter" disabled>Weiter</button>`);
