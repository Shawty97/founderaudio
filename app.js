"use strict";
// iOS vor 15.4 kennt <dialog> nicht: schlichter Ersatz, damit Buchseite und Kapitelliste trotzdem aufgehen
for (const d of document.querySelectorAll("dialog")) if (!d.showModal) {
  d.showModal = () => d.setAttribute("open", "");
  d.close = () => { d.removeAttribute("open"); d.dispatchEvent(new Event("close")); };
}
const $ = id => document.getElementById(id);
const ANSICHTEN = {gratis: "Alle Bücher", naechstes: "Als Nächstes", alle: "Nur zu kaufen", merkliste: "Merkliste", besitz: "Meine Bücher", vorhaben: "Vorhaben", notizen: "Notizen"};
const EIGENSTAENDIG = typeof lokal === "function"; // App ohne Mac, siehe lokal.js
if (EIGENSTAENDIG) { delete ANSICHTEN.alle; ANSICHTEN.besitz = "Geladen"; }
/** Fuer die Suche: Buecher und Tastatur mischen gerade und runde Zeichen (don't, don’t). */
const einfach = text => text.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”„]/g, '"');
const LEER = {merkliste: 0, naechstes: null, besitz: 0, geladen: 0, bytes: null, gehoert: "offen", notiz: "", kapitel: null, sekunde: null};
const SCHRITT = 100;
const MB_JE_STUNDE_JE_KBIT = 0.45; // 1 kbit/s * 3600 s / 8 / 1000
const GLAETTUNG = 250;
const BEREICHE = {suche: ["gratis", "alle"], bibliothek: ["naechstes", "merkliste", "besitz", "vorhaben", "notizen"]};
const REGALE = {U: "Unternehmen aufbauen", G: "Geld und Vermögen", C: "Betrüger und Verbrechen", D: "Disziplin und Gewohnheiten", S: "Strategie", A: "Echte Abenteuer",
  V: "Reden und überzeugen", T: "Erfinder und Technik", R: "Innere Ruhe", F: "Führung", I: "Starke Frauen", N: "Natur und Wissenschaft"};
let seite = "start", katalog = [], stand = {}, ansicht = "gratis", mittel = 0, hoererMittel = 0, sichtbar = SCHRITT;

const st = t => ({...LEER, ...stand[t.id]});
const datum = iso => iso.split("-").reverse().join(".");
const dauer = t => { const m = t.audible?.minuten ?? Math.round(t.stunden * 60); return `${Math.floor(m / 60)} Std. ${m % 60} Min.`; };
const archivBild = (t, prozent = 200) => t.hoeren.cover || `https://archive.org/services/img/${t.hoeren.archiv.split("/").pop()}/full/pct:${prozent}/0/default.jpg`; // 100 % sind nur 180 Punkte
const zahl = (n, stellen = 0) => n.toLocaleString("de-DE", {maximumFractionDigits: stellen});

function el(tag, eig = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(eig)) {
    if (v == null) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k in e && !k.startsWith("aria")) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kinder.filter(k => k != null && k !== false));
  return e;
}

const link = (url, text) => el("a", {href: url, target: "_blank", rel: "noopener noreferrer"}, text);

function symbol(name) {
  const ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), u = document.createElementNS(ns, "use");
  s.setAttribute("class", "symbol");
  s.setAttribute("aria-hidden", "true");
  u.setAttribute("href", "#i-" + name);
  s.append(u);
  return s;
}

function melde(text) {
  $("meldung").textContent = text;
  $("meldung").hidden = false;
  clearTimeout(melde.uhr);
  melde.uhr = setTimeout(() => { $("meldung").hidden = true; }, 5000);
}

async function rufe(pfad, optionen) {
  if (EIGENSTAENDIG) return lokal(pfad, optionen);
  const r = await fetch(pfad, optionen);
  const daten = await r.json();
  if (!r.ok) throw new Error(daten.fehler || r.statusText);
  return daten;
}

async function speichere(t, werte) {
  try {
    const neu = await rufe("/api/stand/" + encodeURIComponent(t.id),
      {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(werte)});
    stand = {...stand, [t.id]: neu};
    zeichne();
    return true;
  } catch (e) {
    melde("Nicht gespeichert: " + e.message);
    return false;
  }
}

const reihe = () => katalog.filter(t => st(t).naechstes != null && t.hoerbuch !== "offen").sort((a, b) => st(a).naechstes - st(b).naechstes);

function auswahl() {
  if (ansicht === "naechstes") {
    const eigene = reihe();
    return eigene.length ? eigene : katalog.filter(t => t.hoeren?.platz).sort((a, b) => a.hoeren.platz - b.hoeren.platz).slice(0, 20);
  }
  const worte = einfach($("suche").value).split(/\s+/).filter(Boolean);
  const kat = $("kategorie").value, sprache = ansicht === "gratis" && $("hoersprache").value, nachweis = $("nachweis").value;
  const ende = (a, b, f, auf) => f(a) == null ? (f(b) == null ? 0 : 1) : f(b) == null ? -1 : auf ? f(a) - f(b) : f(b) - f(a);
  // Die Auswahl mit Platz zuerst, dann die meistgehoerten. Deutsche und eigene Buecher stehen am Ende, ausser jemand sucht.
  const beliebt = t => sprache === "de" && (t.hoeren?.gehirn || t.hoeren?.vorn) ? 3e12 - (t.hoeren.vorn || 0) : t.hoeren?.librivox ? (t.hoeren.platz ? 1e12 - t.hoeren.platz : t.hoeren.abrufe) : (worte.length ? Infinity : 0) || (t.hoeren ? -1 : -2);
  const regeln = {
    rang: (a, b) => ansicht === "gratis" ? beliebt(b) - beliebt(a) : a.rang - b.rang || a.kategorie.localeCompare(b.kategorie),
    titel: (a, b) => a.titel.localeCompare(b.titel),
    sterne: (a, b) => ende(a, b, t => t.audible?.sterne) || ende(a, b, t => t.audible?.stimmen),
    belastbar: (a, b) => ende(a, b, belastbar),
    hoerer: (a, b) => ende(a, b, hoererwert),
    kurz: (a, b) => ende(a, b, t => t.stunden, true),
    neu: (a, b) => ende(a, b, t => t.jahr),
  };
  return katalog.filter(t => {
    const text = einfach(`${t.titel} ${t.autor} ${t.frage} ${t.hoeren?.warum || ""} ${st(t).notiz}`);
    return worte.every(w => text.includes(w)) && (!kat || t.kategorie === kat) && (!sprache || spracheVon(t) === sprache)
      && (ansicht === "gratis" || !$("sprache").value || t.deutsch?.length) && (ansicht !== "notizen" || st(t).notiz.trim())
      && (ansicht !== "gratis" || (t.hoeren || t.hoerbuch === "offen")) && (ansicht !== "alle" || (!t.hoeren && t.hoerbuch !== "offen"))
      && (ansicht !== "alle" || !nachweis || (t.hoerbuch === "belegt") === (nachweis === "belegt"))
      && (ansicht !== "merkliste" || st(t).merkliste) && (ansicht !== "besitz" || st(t).besitz || st(t).geladen);
  }).sort(regeln[$("sortierung").value]);
}

// Wenige Stimmen ziehen den Wert zum Mittel aller bewerteten Titel: (n * Sterne + 250 * Mittel) / (n + 250)
function belastbar(t) {
  if (!t.audible) return null;
  const {sterne: s, stimmen: n} = t.audible;
  return (n * s + GLAETTUNG * mittel) / (n + GLAETTUNG);
}

// Gleiche Glaettung fuer die Hoererbewertungen beim Internet Archive, dort sind schon 10 Stimmen viel
const hoererwert = t => t.hoeren?.bewertung && (t.hoeren.bewertung.stimmen * t.hoeren.bewertung.sterne + 10 * hoererMittel) / (t.hoeren.bewertung.stimmen + 10);
const hoererText = t => t.hoeren?.bewertung && `★ ${zahl(t.hoeren.bewertung.sterne, 1)} · ${zahl(t.hoeren.bewertung.stimmen)} ${t.hoeren.bewertung.stimmen === 1 ? "Bewertung" : "Bewertungen"} beim Internet Archive`;

function sterne(t) {
  const b = t.audible;
  return b && `${zahl(b.sterne, 2)} Sterne, ${zahl(b.stimmen)} Stimmen bei Audible${b.stimmen < 100 ? " (wenige Stimmen)" : ""}`;
}

function cover(t, prozent) {
  const url = t.ausgaben[0]?.cover || (t.hoeren && archivBild(t, prozent)) || t.cover;
  return url ? el("img", {className: "cover", src: url.replace("100x100", "200x200"), alt: "", loading: "lazy"}) : el("span", {className: "cover"});
}

const hinten = () => Math.max(0, ...reihe().map(t => st(t).naechstes)) + 1;
const hoerKnopf = t => t.hoeren && el("button", {type: "button", className: "rund", "aria-label": `Hören: ${t.titel}`, onclick: () => hoere(t)}, symbol("spiel"));

function hochKnopf(t, vor) {
  return el("button", {type: "button", className: "rund still", "aria-label": `${t.titel} nach oben`, onclick: async () => {
    const [a, b] = [st(t).naechstes, st(vor).naechstes];
    if (await speichere(t, {naechstes: b})) await speichere(vor, {naechstes: a});
  }}, symbol("hoch"));
}

/** Fertigdatum je Titel der Reihe. Gehoerte Titel und Titel ohne Laenge zaehlen nicht mit. */
function hoerplan(liste) {
  const proTag = Number($("minuten").value) / 60 * Number($("tempo").value);
  let stunden = 0;
  return new Map(liste.filter(t => t.stunden && st(t).gehoert !== "fertig").map(t => {
    stunden += t.stunden;
    const tag = new Date();
    tag.setDate(tag.getDate() + Math.ceil(stunden / proTag) - 1);
    return [t.id, tag.toLocaleDateString("de-DE", {day: "2-digit", month: "2-digit", year: "numeric"})];
  }));
}

const laenge = t => t.stunden && (t.stunden_echt ? dauer(t) : `ca. ${zahl(t.stunden)} Std.`);

/** Eine Buchzeile. grund erklaert, warum der Berater sie zeigt; extra ist ein zusaetzlicher Knopf. */
/** Sprache des Tons. Eigene Dateien nennen keine. */
const SPRACHEN = {de: "Deutsch", en: "Englisch"};
const spracheVon = t => t.kategorie === "Auf Deutsch" ? "de" : t.hoeren?.sprache;
function zeile(t, grund, extra) {
  const s = st(t);
  const angaben = [t.autor, t.hoeren && spracheVon(t) !== "en" && SPRACHEN[spracheVon(t)], t.stunden && `${zahl(t.stunden, 1)} Std.`, t.hoeren?.bewertung?.stimmen >= 5 && `★ ${zahl(t.hoeren.bewertung.sterne, 1)}`, s.geladen && "geladen",
    s.gehoert === "fertig" ? "gehört" : s.kapitel != null && `bei Kapitel ${s.kapitel + 1}`].filter(Boolean);
  return el("li", {},
    el("button", {type: "button", className: "buch", onclick: () => oeffne(t)}, cover(t, 100),
      el("span", {}, el("strong", {}, t.titel), el("small", {}, angaben.join(" · ")),
        (t.hoeren?.warum || t.frage) && el("span", {className: "warum"}, t.hoeren?.warum || t.frage),
        grund && el("span", {className: "grund"}, grund),
        t.hoerbuch === "offen" ? el("small", {}, "Noch ohne Ton") : t.hoeren?.fassung ? el("small", {}, "Hörfassung, nicht das ganze Buch") : t.hoerbuch !== "belegt" && !t.hoeren && el("small", {className: "warn"}, t.hoerbuch === "nur_kurz" ? "Nur Kurzfassung gefunden" : "Hörbuch nicht belegt"))),
    extra, hoerKnopf(t));
}

const zuletztGehoert = t => Date.parse(st(t).stelle_am || st(t).geaendert); // Merken oder Laden ist kein Hoeren
/** Zuletzt gehoerte Buecher mit einem Tipp fortsetzen. */
const angefangen = () => katalog.filter(t => t.hoeren && st(t).kapitel != null && st(t).gehoert !== "fertig")
  .sort((a, b) => zuletztGehoert(b) - zuletztGehoert(a));

/** Anteil des Buchs, der schon gehoert ist, nach Kapiteln geschaetzt. */
const anteil = t => Math.min(1, (st(t).kapitel || 0) / (t.hoeren.kapitel || 1));

const kachel = (t, tun = () => oeffne(t), text = t.autor) => el("button", {type: "button", className: "kachel", onclick: tun}, cover(t), el("strong", {}, t.titel), el("small", {}, text));
const regal = (titel, buecher, alle) => el("section", {className: "regal"},
  el("div", {}, el("h2", {}, titel), alle && el("button", {type: "button", "aria-label": `Alle: ${titel}`, onclick: alle}, "Alle")), el("div", {className: "reihe"}, ...buecher));

/** Gehoerte Zeit je Tag. Geht mit in Sicherung und Abgleich, je Tag gilt der groessere Wert. */
const tagVon = d => d.toLocaleDateString("sv-SE");
/** Beschaedigtes beiseitelegen statt die App leer zu lassen. */
function liesSpeicher(name) {
  const roh = localStorage.getItem(name) || "{}";
  try { const w = JSON.parse(roh); if (w && typeof w === "object" && !Array.isArray(w)) return w; } catch { /* unten weiter */ }
  try { localStorage.setItem(name + "-defekt", roh); } catch { /* Speicher voll */ }
  localStorage.removeItem(name);
  melde("Gespeicherte Daten waren beschädigt und wurden beiseitegelegt. Hast du eine Sicherung, lade sie wieder.");
  return {};
}
const hoerzeit = () => liesSpeicher("hoerzeit");
function zeichneHoerzeit() {
  const alle = hoerzeit(), montag = new Date();
  montag.setDate(montag.getDate() - (montag.getDay() + 6) % 7);
  const min = Math.round(Object.entries(alle).reduce((a, [tag, s]) => a + (tag >= tagVon(montag) ? s : 0), 0) / 60), tage = Object.values(alle).filter(s => s >= 60).length;
  const ziel = Number(localStorage.getItem("wochenziel")) || 0;
  $("ziel").hidden = !tage;
  $("z-balken").hidden = !ziel;
  $("z-balken").max = ziel || 1;
  $("z-balken").value = Math.min(min, ziel);
  $("wochenziel").value = String(ziel);
  $("hoerzeit").hidden = !tage;
  $("hoerzeit").textContent = `Diese Woche ${min >= 60 ? `${Math.floor(min / 60)} Std. ` : ""}${min % 60} Min. gehört. Insgesamt an ${tage} ${tage === 1 ? "Tag" : "Tagen"}.${ziel && min >= ziel ? " Wochenziel geschafft." : ""}`;
}

$("wochenziel").addEventListener("change", e => { localStorage.setItem("wochenziel", e.target.value); zeichneHoerzeit(); });

function zeichneWeiter() {
  const offen = angefangen(), t = offen[0] || katalog.find(x => x.hoeren?.platz === 1);
  if (!t) return $("weiter").replaceChildren();
  $("weiter").replaceChildren(
    el("div", {id: "buehne"}, el("img", {className: "hinter", src: archivBild(t), alt: ""}),
      el("button", {type: "button", className: "buch", "aria-label": `${t.titel} öffnen`, onclick: () => oeffne(t)}, cover(t),
        el("span", {}, el("strong", {}, t.titel), el("span", {}, t.autor), el("small", {}, offen[0] ? `Kapitel ${st(t).kapitel + 1} von ${t.hoeren.kapitel}` : t.hoeren.warum))),
      offen[0] && el("progress", {max: 1, value: anteil(t), "aria-label": "Fortschritt"}),
      el("button", {type: "button", className: "hoeren", onclick: () => hoere(t)}, symbol("spiel"), offen[0] ? "Weiterhören" : "Hören")));
  if (offen.length > 1) $("weiter").append(regal("Auch angefangen", offen.slice(1, 9).map(x => kachel(x, () => hoere(x), `Kapitel ${st(x).kapitel + 1} von ${x.hoeren.kapitel}`))));
}

/** Regale der Startseite. Jedes Buch steht nur einmal da; neu gebaut wird nur bei neuem Inhalt, sonst spraenge das Blaettern zurueck. */
function zeichneRegale() {
  const zuletzt = angefangen()[0], weg = new Set(angefangen().map(t => t.id));
  const nimm = liste => { const n = liste.filter(t => !weg.has(t.id)).slice(0, 12); n.forEach(t => weg.add(t.id)); return n; };
  const beste = katalog.filter(t => t.hoeren?.platz && st(t).gehoert !== "fertig").sort((a, b) => a.hoeren.platz - b.hoeren.platz);
  const frage = text => () => { $("b-frage").value = text; geheZu("berater"); zeichneBerater(true); };
  const inhalt = [
    zuletzt && [`Weil du „${zuletzt.titel.split(":")[0]}“ hörst`, nimm(aehnliche(zuletzt, 20))],
    $("hoersprache").value !== "en" && ["Auf Deutsch", nimm(katalog.filter(t => t.hoeren && spracheVon(t) === "de" && !t.hoeren.podcast && st(t).gehoert !== "fertig")
      .sort((a, b) => !!b.hoeren.gehirn - !!a.hoeren.gehirn || (a.hoeren.vorn || 1e3) - (b.hoeren.vorn || 1e3) || b.hoeren.abrufe - a.hoeren.abrufe)), () => { $("hoersprache").value = "de"; $("kategorie").value = ""; ansicht = "gratis"; geheZu("suche"); zeichne(); }],
    ...["Podcasts", "Meditation"].map(k => [k, nimm(katalog.filter(t => t.kategorie === k)), () => { $("hoersprache").value = ""; $("kategorie").value = k; ansicht = "gratis"; geheZu("suche"); zeichne(); }]),
    ["An einem Abend gehört", nimm(beste.filter(t => t.stunden <= 3)), frage("höchstens 3 Stunden")],
    ...Object.entries(REGALE).map(([k, titel]) => [titel, nimm(beste.filter(t => themenVon(t).slice(0, 2).includes(k))), frage(THEMEN[k][0])]),
  ].filter(r => r && r[1].length > 2);
  const schluessel = JSON.stringify(inhalt.map(([titel, b]) => [titel, b.map(t => t.id)]));
  if (schluessel === zeichneRegale.stand) return;
  zeichneRegale.stand = schluessel;
  $("regale").replaceChildren(...inhalt.map(([titel, b, alle]) => regal(titel, b.map(t => kachel(t)), alle)));
}

function geheZu(ziel) {
  if (seite === ziel) return window.scrollTo({top: 0, behavior: "smooth"});
  seite = ziel;
  if (BEREICHE[seite]) { ansicht = BEREICHE[seite].includes(ansicht) ? ansicht : BEREICHE[seite][0]; sichtbar = SCHRITT; }
  zeichne();
  window.scrollTo(0, 0);
}
for (const k of document.querySelectorAll("#leiste button")) k.addEventListener("click", () => geheZu(k.dataset.seite));

/** Laufende Downloads: ID zu Abbruch und Text. Die Buchseite darf zwischendurch zu- und wieder aufgehen. */
const laden = new Map();
const ladeKnoepfe = t => [...document.querySelectorAll("button[data-laden]")].filter(k => k.dataset.laden === t.id);
function geraeteKnopf(t) {
  const knopf = el("button", {type: "button"}, symbol("laden"), laden.get(t.id)?.text || (st(t).geladen ? "Vom Gerät löschen" : `Offline (${zahl(t.stunden * (t.hoeren.kbit || 64) * MB_JE_STUNDE_JE_KBIT)} MB)`));
  knopf.dataset.laden = t.id;
  knopf.onclick = async () => {
    if (t.hoeren.eigen) return void await loescheEigenes(t);
    if (laden.has(t.id)) return laden.get(t.id).abbruch.abort();
    const drauf = st(t).geladen, lauf = {abbruch: new AbortController(), text: ""};
    const zeige = text => { lauf.text = text + " · Stopp"; for (const k of ladeKnoepfe(t)) k.textContent = lauf.text; };
    if (!drauf) { laden.set(t.id, lauf); zeige("Lädt"); } else knopf.disabled = true;
    const ok = drauf ? await entferneVomGeraet(t) : await ladeAufsGeraet(t, zeige, lauf.abbruch.signal);
    laden.delete(t.id);
    knopf.disabled = false;
    for (const k of [...new Set([knopf, ...ladeKnoepfe(t)])]) k.textContent = st(t).geladen ? "Vom Gerät löschen" : ok ? "Offline laden" : "Weiter laden";
  };
  return knopf;
}

function speicherbedarf(titel) {
  const kbit = Number($("bitrate").value);
  const mb = t => st(t).bytes ? st(t).bytes / 1e6 : t.stunden ? t.stunden * kbit * MB_JE_STUNDE_JE_KBIT : null;
  const groessen = titel.map(mb), bekannt = groessen.filter(x => x != null);
  const summe = bekannt.reduce((a, b) => a + b, 0);
  return {gb: summe / 1000, mitReserve: (summe * 1.2 + Math.max(0, ...bekannt)) / 1000,
    gemessen: titel.filter(t => st(t).bytes).length, unbekannt: groessen.length - bekannt.length, anzahl: titel.length};
}

function zeichne() {
  for (const [id, an] of [["s-start", seite === "start"], ["s-berater", seite === "berater"], ["s-listen", !!BEREICHE[seite]]]) $(id).hidden = !an;
  for (const k of document.querySelectorAll("#leiste button")) k.toggleAttribute("aria-current", k.dataset.seite === seite);
  if (seite === "start") { zeichneWeiter(); zeichneHoerzeit(); zeichneFrage(); if (EIGENSTAENDIG) zeichneSichern(); zeichneVorhaben(); zeichneKarten(); zeichneVerbindung(); return zeichneRegale(); }
  if (seite === "berater") return zeichneBerater();
  $("listentitel").textContent = seite === "suche" ? "Entdecken" : "Bibliothek";
  $("ansichten").replaceChildren(...Object.entries(ANSICHTEN).filter(([k]) => BEREICHE[seite].includes(k)).map(([k, text]) =>
    el("button", {type: "button", "aria-current": k === ansicht ? "page" : null, onclick: () => { ansicht = k; sichtbar = SCHRITT; zeichne(); }}, text)));
  $("ansichten").hidden = $("ansichten").children.length < 2;
  if (ansicht === "vorhaben") {
    const alle = vorhaben();
    for (const id of ["filter", "plan", "speicher", "mehr"]) $(id).hidden = true;
    $("anzahl").textContent = alle.length ? `${alle.filter(v => !v.fertig).length} offen, ${alle.filter(v => v.fertig).length} erledigt` : "Noch nichts vorgenommen. Tippe bei den Kernideen auf „Nehme ich mir vor“ oder schreibe „Vorhaben: …“ in deine Notizen.";
    return $("liste").replaceChildren(...alle.map(vorhabenZeile));
  }
  const liste = auswahl(), eigene = reihe().length;
  $("filter").hidden = ansicht === "naechstes";
  $("nachweis").hidden = ansicht !== "alle";
  $("hoersprache").hidden = ansicht !== "gratis";
  $("sprache").hidden = EIGENSTAENDIG || ansicht === "gratis";
  $("anzahl").textContent = ansicht === "naechstes"
    ? (eigene ? `${eigene} Titel in deiner Reihe` : "Vorschlag: 20 Bücher für den Anfang. Öffne ein Buch und tippe auf „Als Nächstes“, um deine eigene Reihe zu starten.")
    : ansicht === "alle" ? `${zahl(liste.length)} Titel, die es nicht legal gratis gibt. Nur als Wunschliste.`
    : ansicht === "gratis" ? `${zahl(liste.length)} ${liste.length === 1 ? "Buch" : "Bücher"}`
    : liste.length ? `${liste.length} Titel` : ansicht === "merkliste" ? "Noch nichts gemerkt. Öffne ein Buch und tippe auf „Merken“."
    : ansicht === "notizen" ? "Noch keine Notizen. Öffne einen Titel und beantworte die Frage zum Buch."
    : EIGENSTAENDIG ? "Noch nichts geladen. Öffne ein Buch und tippe auf „Offline laden“, am besten im WLAN."
    : "Noch kein Buch. Setze im Titel „Besitze ich“, sobald du die Datei gekauft hast.";
  $("speicher").hidden = ["gratis", "alle", "notizen"].includes(ansicht) || !liste.length || EIGENSTAENDIG;
  const s = speicherbedarf(liste);
  $("speichertext").textContent = `${s.anzahl} Titel brauchen etwa ${zahl(s.gb, 1)} GB, mit Reserve ${zahl(s.mitReserve, 1)} GB je Festplatte. `
    + `${s.gemessen} gemessen, ${s.anzahl - s.gemessen - s.unbekannt} geschätzt` + (s.unbekannt ? `, ${s.unbekannt} ohne Längenangabe nicht eingerechnet.` : ".");
  const plan = hoerplan(liste), offen = liste.filter(t => st(t).gehoert !== "fertig"), ohne = offen.length - plan.size;
  $("plan").hidden = ansicht !== "naechstes";
  $("plantext").textContent = (plan.size ? `Bei ${zahl(Number($("minuten").value))} Min. am Tag bist du etwa am ${[...plan.values()].pop()} durch.` : "Alles gehört.")
    + (ohne ? ` ${ohne} Titel ohne Längenangabe nicht eingerechnet.` : "");
  $("liste").replaceChildren(...liste.slice(0, sichtbar).map((t, i) => zeile(t, ansicht === "notizen" ? st(t).notiz : ansicht === "naechstes" && plan.has(t.id) ? `Fertig etwa am ${plan.get(t.id)}` : null,
    ansicht === "naechstes" && st(t).naechstes != null && i > 0 && hochKnopf(t, liste[i - 1]))));
  $("mehr").hidden = liste.length <= sichtbar;
}

function oeffne(t, kapitel) {
  const s = st(t), a = t.ausgaben[0], suche = encodeURIComponent(`${t.titel.split(":")[0]} ${t.autor}`);
  const haken = (feld, text, bild, ein = () => 1, aus = 0) => {
    const k = el("button", {type: "button", "aria-pressed": String(feld === "naechstes" ? s.naechstes != null : !!s[feld])}, bild && symbol(bild), text);
    k.onclick = async () => {
      const an = k.getAttribute("aria-pressed") === "true";
      if (await speichere(t, {[feld]: an ? aus : ein()})) k.setAttribute("aria-pressed", String(!an));
    };
    return k;
  };
  const gehoert = el("select", {"aria-label": "Hörstand", onchange: e => speichere(t, {gehoert: e.target.value})},
    ...[["offen", "Noch nicht gehört"], ["laeuft", "Höre ich gerade"], ["fertig", "Gehört"]].map(([v, x]) => el("option", {value: v, selected: s.gehoert === v}, x)));
  const notiz = el("textarea", {id: "notiz", value: s.notiz, maxLength: 20000});
  let gesichert = s.notiz; // nur eigene Eingaben speichern, sonst ueberschriebe das Feld Aenderungen aus Abgleich oder zweitem Tab
  const sichere = async () => { if (notiz.value === gesichert) return true; gesichert = notiz.value; const gut = await speichere(t, {notiz: gesichert}); if (!gut) gesichert = null; return gut; };
  notiz.addEventListener("input", () => { clearTimeout(sichere.uhr); sichere.uhr = setTimeout(sichere, 800); });
  notiz.addEventListener("change", sichere);
  const ausgabe = x => el("li", {}, link(x.url, x.titel), ` · ${x.autor_angabe} · ${x.sprache || "Sprache unbekannt"} · `
    + `${x.ungekuerzt ? "ungekürzt" : "gekürzt oder ungekürzt: unbekannt"} · ${x.shop}`
    + (x.preis > 0 ? ` · ${zahl(x.preis, 2)} ${x.waehrung}` : ""));
  const d = $("detail");
  const offen = t.hoerbuch === "offen"; // steht im Katalog, hat aber noch keinen Ton
  const zu = async tun => { if (await sichere()) { d.close(); tun(); } };
  d.replaceChildren(el("div", {},
    el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: async () => { if (await sichere()) d.close(); }}, symbol("zu")),
    el("div", {className: "kopf"}, t.hoeren && el("img", {className: "hinter", src: archivBild(t), alt: ""}), cover(t),
      el("h2", {id: "d-titel", tabIndex: -1, autofocus: true}, t.titel), el("p", {}, t.autor), el("p", {className: "leise"}, [t.jahr, laenge(t), t.hoeren && `${t.hoeren.kapitel} Kapitel`].filter(Boolean).join(" · ")),
      t.hoeren?.fassung && el("p", {className: "leise"}, "Hörfassung, nicht das ganze Buch"),
      hoererText(t) && el("p", {className: "leise"}, hoererText(t))),
    t.hoeren && el("button", {type: "button", className: "hoeren breit", onclick: () => { d.close(); hoere(t); }}, symbol("spiel"), s.kapitel != null ? `Weiter ab Kapitel ${s.kapitel + 1}` : "Hören"),
    offen && el("label", {className: "datei hoeren breit"}, "Hörbuch hinzufügen", tonWahl(f => { d.close(); zeigeEigenes(f, t); })),
    offen && el("p", {className: "leise"}, "Hast du das Hörbuch als MP3 oder M4B? Füge es hinzu, dann läuft es hier wie jedes andere."),
    el("div", {className: "taten"}, !offen && haken("naechstes", "Als Nächstes", "reihe", hinten, null), haken("merkliste", "Merken", "merken"), t.hoeren && EIGENSTAENDIG && geraeteKnopf(t)),
    t.hoeren?.warum && el("p", {className: "worum"}, t.hoeren.warum),
    themenVon(t) && el("div", {className: "themen"}, ...[...themenVon(t)].map(k => el("button", {type: "button", onclick: async () => {
      if (!await sichere()) return;
      d.close(); $("b-frage").value = THEMEN[k][0]; geheZu("berater"); zeichneBerater(true);
    }}, THEMEN[k][0]))),
    t.hoeren && el("div", {className: "kikasten"}, el("h3", {}, "Mit Claude vertiefen"), el("p", {className: "leise"}, "Öffnet Claude mit einer fertigen Frage. Antworten können Fehler enthalten."),
      kiLink("Worum geht es?", `Ich überlege, „${t.titel}“ von ${t.autor} zu hören. Nenne mir auf Deutsch die 5 Kernideen, für wen es sich lohnt und was heute überholt ist. Trenne sicheres Wissen von Vermutungen.`),
      kiLink("Auf mich anwenden", `Ich höre „${t.titel}“ von ${t.autor}. Stelle mir auf Deutsch 3 kurze Fragen zu meiner Lage und leite dann konkrete nächste Schritte aus den Ideen des Buchs ab.`),
      kiLink("Prüf mein Wissen", `Ich habe „${t.titel}“ von ${t.autor} gehört. Prüfe mich auf Deutsch mit 5 Fragen, immer eine nach der anderen, und erkläre nach jeder Antwort, was stimmt.`)),
    buchGehirn(t, zu, kapitel),
    lesezeichen(t).length > 0 && el("div", {}, el("h3", {}, "Lesezeichen"), el("div", {className: "marken"}, ...lesezeichen(t).map(m =>
      el("button", {type: "button", onclick: async () => { if (!await sichere()) return; d.close(); springeZu(t, m); }}, symbol("merken"), `Kapitel ${m.kapitel + 1}, ${m.zeit}`, el("small", {}, m.name))))),
    t.hoeren && aehnliche(t, 8).length > 0 && regal("Ähnliche Bücher", aehnliche(t, 8).map(x => kachel(x, async () => { if (await sichere()) { d.close(); setTimeout(() => oeffne(x)); } }))),
    t.hoeren?.eigen ? el("p", {className: "leise"}, "Deine eigene Datei. Sie liegt nur auf diesem Gerät.") : t.hoeren?.fassung ? el("div", {}, el("p", {className: "leise"}, "Hörfassung von FounderAudio: die wichtigsten Ideen in eigenen Worten, gesprochen von einer Computerstimme. Nicht das Buch selbst. Hast du das ganze Hörbuch als MP3 oder M4B? Dann ersetzt es diese Fassung."), el("label", {className: "datei"}, "Hörbuch hinzufügen", tonWahl(f => { d.close(); zeigeEigenes(f, t); }))) : t.hoeren?.podcast ? el("p", {className: "leise"}, "Gratis-Podcast, direkt vom Anbieter der Sendung. Kann Werbung enthalten. ", link(t.hoeren.seite, "Seite der Sendung")) : t.hoeren?.seite ? el("p", {className: "leise"}, "Auf Deutsch, vom Autor selbst kostenlos als Podcast angeboten. ", link(t.hoeren.seite, "Seite des Autors")) : t.hoeren && el("p", {className: "leise"}, "LibriVox, gelesen von Freiwilligen" + (t.hoeren.uebersetzer ? `, übersetzt von ${t.hoeren.uebersetzer}` : "") + ". ", link(t.hoeren.archiv, "Dateien zum Mitnehmen"), " · ", link(t.hoeren.url, "LibriVox")),
    !t.hoeren?.warum && el("p", {}, t.frage), t.hinweis && el("p", {className: "warn"}, t.hinweis),
    a?.hoerprobe && el("div", {}, el("h3", {}, "Hörprobe"), el("audio", {controls: true, preload: "none", src: a.hoerprobe})),
    el("h3", {}, "Mein Stand"), el("div", {className: "knoepfe"}, !EIGENSTAENDIG && haken("besitz", "Besitze ich"), !EIGENSTAENDIG && haken("geladen", "Auf Festplatte"), gehoert),
    s.bytes && el("p", {className: "leise"}, `Gemessen: ${zahl(s.bytes / 1e6)} MB`),
    el("h3", {}, el("label", {htmlFor: "notiz"}, "Notizen")), notiz,
    t.hoerbuch !== "gratis" && !offen && el("h3", {}, "Ausgaben zum Kaufen"),
    t.audible && el("p", {}, link(t.audible.url, "Audible"), ` · ${dauer(t)}, ungekürzt, ${t.audible.sprache} · gelesen von ${t.audible.sprecher}`,
      el("br"), `${sterne(t)}. Geprüft ${datum(t.audible.stand)}.`),
    t.hoerbuch === "gratis" || offen ? null : t.ausgaben.length ? el("ul", {}, ...t.ausgaben.slice(0, 8).map(ausgabe)) : el("p", {}, t.hoerbuch === "nur_kurz" ? "Bei Apple Books (US, DE) nur gekürzt gefunden." : t.geprueft ? "Kein Treffer bei Apple Books (US, DE). Das heißt nicht, dass es kein Hörbuch gibt." : "Apple Books konnte nicht geprüft werden."),
    t.geprueft && el("p", {className: "leise"}, `Apple Books geprüft ${datum(t.geprueft)}. Sprache aus der Beschreibung erkannt. Sprecher und Laufzeit nennt Apple hier nicht. Verfügbarkeit in Zypern offen.`),
    t.deutsch?.length > 0 && el("div", {}, el("h3", {}, "Auf Deutsch"), el("ul", {}, ...t.deutsch.slice(0, 4).map(ausgabe))),
    t.gratis && !t.hoeren && el("p", {}, link(t.gratis, "LibriVox-Aufnahme"), " Rechte in der EU nicht geklärt, deshalb hier nicht abspielbar."),
    !t.hoeren && !offen && el("h3", {}, "Suchen und Quellen"),
    !t.hoeren && !offen && el("div", {className: "links"}, link("https://libro.fm/search?q=" + suche, "Libro.fm (ohne Kopierschutz)"), link("https://www.audible.com/search?keywords=" + suche, "Audible"),
      t.metadaten_url && link(t.metadaten_url, "Open Library"))));
  d.oncancel = e => { e.preventDefault(); sichere().then(ok => ok && d.close()); };
  d.onclose = () => d.replaceChildren(); // stoppt die Hoerprobe
  if (t.hoeren) kapitelVon(t).catch(() => {}); // Kapitel schon holen, waehrend man liest
  d.showModal();
  const ziel = kapitel != null && d.querySelector(".kapitel[open]");
  d.scrollTop = 0;
  // erst nach dem ersten Bildaufbau: WebKit verwirft das Scrollen direkt nach showModal
  if (ziel) requestAnimationFrame(() => requestAnimationFrame(() => ziel.scrollIntoView()));
}

$("einlesen").addEventListener("change", async e => {
  const datei = e.target.files[0];
  e.target.value = "";
  if (!datei) return;
  try {
    const r = await rufe("/api/sicherung", {method: "POST", headers: {"Content-Type": "application/json"}, body: await datei.text()});
    ({stand} = await rufe("/api/daten"));
    zeichne();
    melde(`${r.uebernommen} Einträge übernommen, ${r.unveraendert} waren schon aktuell.`);
  } catch (f) { melde("Sicherung nicht eingelesen: " + f.message); }
});
for (const id of ["suche", "kategorie", "nachweis", "sprache", "sortierung", "bitrate"]) $(id).addEventListener("input", () => { sichtbar = SCHRITT; zeichne(); });
$("mehr").addEventListener("click", () => { sichtbar += SCHRITT; zeichne(); });

// Android und PC (Chrome, Edge) bieten das Installieren selbst an; iPhone und Firefox kennen das Ereignis nicht
let installation = null;
function zeigeInstallation() {
  if (localStorage.getItem("hinweis-weg") || document.querySelector(".hinweis")) return;
  const weg = () => { localStorage.setItem("hinweis-weg", "1"); hinweis.remove(); };
  const hinweis = el("div", {className: "hinweis"}, "FounderAudio als App auf diesem Gerät: ",
    el("span", {className: "knoepfe"}, el("button", {type: "button", className: "hoeren", onclick: () => { installation.prompt(); weg(); }}, "Installieren"), el("button", {type: "button", onclick: weg}, "Nicht jetzt")));
  $("weiter").before(hinweis);
}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installation = e; if (katalog.length) zeigeInstallation(); });

// Erst loslegen, wenn auch berater.js und player.js da sind; die Buchliste kann schneller sein als sie
const skripteDa = new Promise(fertig => document.addEventListener("DOMContentLoaded", fertig, {once: true}));
const bereit = Promise.all([rufe("/api/daten"), skripteDa]).then(([d]) => {
  ({katalog, stand} = d);
  const bewertet = katalog.filter(t => t.audible);
  mittel = bewertet.reduce((a, t) => a + t.audible.sterne, 0) / (bewertet.length || 1);
  const beurteilt = katalog.filter(t => t.hoeren?.bewertung);
  hoererMittel = beurteilt.reduce((a, t) => a + t.hoeren.bewertung.sterne, 0) / (beurteilt.length || 1);
  if (d.iphone) Object.assign($("iphone"), {href: d.iphone, hidden: false, textContent: "iPhone-Link: " + d.iphone});
  for (const feld of ["minuten", "tempo"]) {
    $(feld).value = localStorage.getItem(feld) || (feld === "minuten" ? "60" : "1");
    $(feld).addEventListener("input", () => { localStorage.setItem(feld, $(feld).value); zeichne(); });
  }
  $("hoersprache").value = localStorage.getItem("hoersprache") || "";
  $("hoersprache").addEventListener("change", () => { localStorage.setItem("hoersprache", $("hoersprache").value); sichtbar = SCHRITT; zeichne(); });
  $("kategorie").append(...[...new Set(katalog.map(t => t.kategorie))].filter(k => k !== "Auf Deutsch").map(k => el("option", {value: k}, k)));
  zeichne();
  const zuerst = angefangen()[0] || katalog.find(t => t.hoeren?.platz === 1);
  if (zuerst) hoere(zuerst, false); // zuletzt gehoertes Buch, sonst Platz 1 bereitlegen
  if (navigator.standalone === false && navigator.maxTouchPoints > 1 && !localStorage.getItem("hinweis-weg")) { // iPhone und iPad; Safari am Mac kennt standalone auch, hat aber keinen Touchscreen
    const hinweis = el("p", {className: "hinweis"}, "Als App behalten: auf „…“ oder Teilen tippen, dann „Zum Home-Bildschirm“. Im Browser kann dein Hörstand nach 7 Tagen Pause verloren gehen.",
      el("button", {type: "button", onclick: () => { localStorage.setItem("hinweis-weg", "1"); hinweis.remove(); }}, "Ok"));
    $("weiter").before(hinweis);
  }
  if (installation) zeigeInstallation();
}).catch(e => {
  // Selbstheilung: Seite und Skripte aus zwei Versionen, ein Neuladen holt beides aus derselben
  if (navigator.serviceWorker?.controller && !sessionStorage.getItem("geheilt")) { sessionStorage.setItem("geheilt", "1"); return location.reload(); }
  $("weiter").replaceChildren(el("p", {className: "warn"}, "Bücher nicht geladen: " + e.message)); });
