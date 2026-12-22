"use strict";
const $ = id => document.getElementById(id);
const ANSICHTEN = {beste: "Die 500 besten", gratis: "Alle Gratis-Bücher", naechstes: "Als Nächstes", alle: "Nur zu kaufen", merkliste: "Merkliste", besitz: "Meine Bücher", notizen: "Notizen"};
const EIGENSTAENDIG = typeof lokal === "function"; // App ohne Mac, siehe lokal.js
if (EIGENSTAENDIG) { delete ANSICHTEN.alle; ANSICHTEN.besitz = "Geladen"; }
const LEER = {merkliste: 0, naechstes: null, besitz: 0, geladen: 0, bytes: null, gehoert: "offen", notiz: "", kapitel: null, sekunde: null};
const SCHRITT = 100;
const MB_JE_STUNDE_JE_KBIT = 0.45; // 1 kbit/s * 3600 s / 8 / 1000
const GLAETTUNG = 250;
let katalog = [], stand = {}, ansicht = "beste", mittel = 0, hoererMittel = 0, sichtbar = SCHRITT;

const st = t => ({...LEER, ...stand[t.id]});
const datum = iso => iso.split("-").reverse().join(".");
const dauer = t => { const m = t.audible?.minuten ?? Math.round(t.stunden * 60); return `${Math.floor(m / 60)} Std. ${m % 60} Min.`; };
const archivBild = t => "https://archive.org/services/img/" + t.hoeren.archiv.split("/").pop();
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

const reihe = () => katalog.filter(t => st(t).naechstes != null).sort((a, b) => st(a).naechstes - st(b).naechstes);

function auswahl() {
  if (ansicht === "naechstes") {
    const eigene = reihe();
    return eigene.length ? eigene : katalog.filter(t => t.hoeren?.platz).sort((a, b) => a.hoeren.platz - b.hoeren.platz).slice(0, 20);
  }
  const worte = $("suche").value.toLowerCase().split(/\s+/).filter(Boolean);
  const kat = $("kategorie").value, nachweis = $("nachweis").value;
  const ende = (a, b, f, auf) => f(a) == null ? (f(b) == null ? 0 : 1) : f(b) == null ? -1 : auf ? f(a) - f(b) : f(b) - f(a);
  const regeln = {
    rang: (a, b) => ansicht === "beste" ? a.hoeren.platz - b.hoeren.platz : ansicht === "gratis" ? b.hoeren.abrufe - a.hoeren.abrufe : a.rang - b.rang || a.kategorie.localeCompare(b.kategorie),
    titel: (a, b) => a.titel.localeCompare(b.titel),
    sterne: (a, b) => ende(a, b, t => t.audible?.sterne) || ende(a, b, t => t.audible?.stimmen),
    belastbar: (a, b) => ende(a, b, belastbar),
    hoerer: (a, b) => ende(a, b, hoererwert),
    kurz: (a, b) => ende(a, b, t => t.stunden, true),
    neu: (a, b) => ende(a, b, t => t.jahr),
  };
  return katalog.filter(t => {
    const text = `${t.titel} ${t.autor} ${t.frage} ${t.hoeren?.warum || ""} ${st(t).notiz}`.toLowerCase();
    return worte.every(w => text.includes(w)) && (!kat || t.kategorie === kat)
      && (["beste", "gratis"].includes(ansicht) || !$("sprache").value || t.deutsch?.length) && (ansicht !== "notizen" || st(t).notiz.trim())
      && (ansicht !== "gratis" || t.hoeren) && (ansicht !== "beste" || t.hoeren?.platz) && (ansicht !== "alle" || !t.hoeren)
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

function cover(t) {
  const url = t.ausgaben[0]?.cover || (t.hoeren && archivBild(t));
  return url ? el("img", {className: "cover", src: url.replace("100x100", "200x200"), alt: "", loading: "lazy"}) : el("span", {className: "cover"});
}

function schalter(t, feld, text) {
  const an = !!st(t)[feld];
  return el("button", {type: "button", "aria-pressed": String(an), "aria-label": `${text}: ${t.titel}`,
    onclick: () => speichere(t, {[feld]: an ? 0 : 1})}, text);
}

const hinten = () => Math.max(0, ...reihe().map(t => st(t).naechstes)) + 1;
const hoerKnopf = t => t.hoeren && el("button", {type: "button", className: "hoeren", "aria-label": `Hören: ${t.titel}`, onclick: () => hoere(t)},
  st(t).kapitel != null ? `Weiter ab Kapitel ${st(t).kapitel + 1}` : "Hören");

function reiheKnopf(t) {
  const an = st(t).naechstes != null;
  return el("button", {type: "button", "aria-pressed": String(an), "aria-label": `Als Nächstes: ${t.titel}`,
    onclick: () => speichere(t, {naechstes: an ? null : hinten()})}, "Als Nächstes");
}

function hochKnopf(t, vor) {
  return el("button", {type: "button", "aria-label": `${t.titel} nach oben`, onclick: async () => {
    const [a, b] = [st(t).naechstes, st(vor).naechstes];
    if (await speichere(t, {naechstes: b})) await speichere(vor, {naechstes: a});
  }}, "Nach oben");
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

function zeile(t, i, liste, plan) {
  const s = st(t);
  const angaben = [t.kategorie, t.stunden && (t.stunden_echt ? dauer(t) : `ca. ${zahl(t.stunden)} Std. (geschätzt)`), t.jahr,
    s.besitz && "im Besitz", s.geladen && "geladen", s.gehoert === "laeuft" && "läuft", s.gehoert === "fertig" && "gehört"].filter(Boolean);
  return el("li", {}, cover(t),
    el("div", {},
      el("button", {type: "button", className: "titel", onclick: () => oeffne(t)}, t.titel),
      el("div", {}, t.autor),
      (t.hoeren?.warum || t.frage) && el("p", {className: "frage"}, t.hoeren?.warum || t.frage),
      el("div", {className: "leise"}, angaben.join(" · ")),
      sterne(t) && el("div", {className: "leise"}, sterne(t)),
      hoererText(t) && el("div", {className: "leise"}, hoererText(t)),
      t.deutsch?.length > 0 && el("div", {className: "leise"}, "Auch auf Deutsch"),
      ansicht === "naechstes" && plan.has(t.id) && el("div", {className: "leise"}, `Fertig etwa am ${plan.get(t.id)}`),
      ansicht === "notizen" && el("p", {className: "notiztext"}, st(t).notiz),
      t.hoerbuch !== "belegt" && !t.hoeren && el("div", {className: "warn"}, t.hoerbuch === "nur_kurz" ? "Nur Kurzfassung gefunden" : "Hörbuch nicht belegt")),
    el("div", {className: "knoepfe"}, hoerKnopf(t), ansicht === "naechstes" && s.naechstes != null && i > 0 && hochKnopf(t, liste[i - 1]),
      reiheKnopf(t), schalter(t, "merkliste", "Merken")));
}

/** Zuletzt gehoerte Buecher mit einem Tipp fortsetzen. */
const angefangen = () => katalog.filter(t => t.hoeren && st(t).kapitel != null && st(t).gehoert !== "fertig")
  .sort((a, b) => Date.parse(st(b).geaendert) - Date.parse(st(a).geaendert));

function zeichneWeiter() {
  const offen = angefangen().slice(0, 5);
  $("weiter").hidden = ansicht !== "beste" || !offen.length;
  $("weiter").replaceChildren(el("h2", {}, "Weiterhören"), el("div", {}, ...offen.map(t =>
    el("button", {type: "button", "aria-label": `Weiterhören: ${t.titel}`, onclick: () => hoere(t)}, el("img", {src: archivBild(t), alt: "", loading: "lazy"}),
      el("span", {}, t.titel), el("small", {}, `Kapitel ${st(t).kapitel + 1} von ${t.hoeren.kapitel}`)))));
}

function geraeteKnopf(t) {
  const knopf = el("button", {type: "button"}, st(t).geladen ? "Vom Gerät löschen" : `Offline laden (etwa ${zahl(t.stunden * 64 * MB_JE_STUNDE_JE_KBIT)} MB)`);
  knopf.onclick = async () => {
    const drauf = st(t).geladen;
    knopf.disabled = true;
    const ok = drauf ? await entferneVomGeraet(t) : await ladeAufsGeraet(t, text => { knopf.textContent = text; });
    knopf.disabled = false;
    knopf.textContent = st(t).geladen ? "Vom Gerät löschen" : ok ? "Offline laden" : "Weiter laden";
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
  zeichneWeiter();
  $("ansichten").replaceChildren(...Object.entries(ANSICHTEN).map(([k, text]) =>
    el("button", {type: "button", "aria-current": k === ansicht ? "page" : null, onclick: () => { ansicht = k; sichtbar = SCHRITT; zeichne(); }}, text)));
  const liste = auswahl(), eigene = reihe().length;
  $("filter").hidden = ansicht === "naechstes";
  $("nachweis").hidden = ansicht !== "alle";
  $("sprache").hidden = EIGENSTAENDIG || ["beste", "gratis"].includes(ansicht);
  $("anzahl").textContent = ansicht === "naechstes"
    ? (eigene ? `${eigene} Titel in deiner Reihe` : "Vorschlag: die ersten 20 aus „Die 500 besten“. Tippe auf „Als Nächstes“, um deine eigene Reihe zu starten.")
    : ansicht === "alle" ? `${zahl(liste.length)} Titel, die es nicht legal gratis gibt. Nur als Wunschliste.`
    : ansicht === "beste" ? `${zahl(liste.length)} Klassiker als ganze Hörbücher, Englisch, kostenlos. Auswahl von Claude, kein offizielles Ranking.`
    : ansicht === "gratis" ? `${zahl(liste.length)} ganze Sachhörbücher, Englisch, kostenlos. Tippe auf „Hören“.`
    : liste.length ? `${liste.length} Titel` : ansicht === "merkliste" ? "Noch nichts gemerkt. Tippe bei einem Titel auf „Merken“."
    : ansicht === "notizen" ? "Noch keine Notizen. Öffne einen Titel und beantworte die Frage zum Buch."
    : EIGENSTAENDIG ? "Noch nichts geladen. Öffne ein Buch und tippe auf „Offline laden“, am besten im WLAN."
    : "Noch kein Buch. Setze im Titel „Besitze ich“, sobald du die Datei gekauft hast.";
  $("speicher").hidden = ["beste", "gratis", "alle", "notizen"].includes(ansicht) || !liste.length || EIGENSTAENDIG;
  const s = speicherbedarf(liste);
  $("speichertext").textContent = `${s.anzahl} Titel brauchen etwa ${zahl(s.gb, 1)} GB, mit Reserve ${zahl(s.mitReserve, 1)} GB je Festplatte. `
    + `${s.gemessen} gemessen, ${s.anzahl - s.gemessen - s.unbekannt} geschätzt` + (s.unbekannt ? `, ${s.unbekannt} ohne Längenangabe nicht eingerechnet.` : ".");
  const plan = hoerplan(liste), offen = liste.filter(t => st(t).gehoert !== "fertig"), ohne = offen.length - plan.size;
  $("plan").hidden = ansicht !== "naechstes";
  $("plantext").textContent = (plan.size ? `Mit diesem Tempo bist du etwa am ${[...plan.values()].pop()} durch.` : "Alles gehört.")
    + (ohne ? ` ${ohne} Titel ohne Längenangabe nicht eingerechnet.` : "");
  $("liste").replaceChildren(...liste.slice(0, sichtbar).map((t, i) => zeile(t, i, liste, plan)));
  $("mehr").hidden = liste.length <= sichtbar;
}

function oeffne(t) {
  const s = st(t), a = t.ausgaben[0], suche = encodeURIComponent(`${t.titel.split(":")[0]} ${t.autor}`);
  const link = (url, text) => el("a", {href: url, target: "_blank", rel: "noopener noreferrer"}, text);
  const haken = (feld, text) => {
    const k = el("button", {type: "button", "aria-pressed": String(!!s[feld])}, text);
    k.onclick = async () => {
      const an = k.getAttribute("aria-pressed") === "true";
      if (await speichere(t, {[feld]: an ? 0 : 1})) k.setAttribute("aria-pressed", String(!an));
    };
    return k;
  };
  const gehoert = el("select", {"aria-label": "Hörstand", onchange: e => speichere(t, {gehoert: e.target.value})},
    ...[["offen", "Noch nicht gehört"], ["laeuft", "Höre ich gerade"], ["fertig", "Gehört"]].map(([v, x]) => el("option", {value: v, selected: s.gehoert === v}, x)));
  const notiz = el("textarea", {id: "notiz", value: s.notiz, maxLength: 20000});
  const sichere = async () => { if (notiz.value !== st(t).notiz) return speichere(t, {notiz: notiz.value}); return true; };
  notiz.addEventListener("input", () => { clearTimeout(sichere.uhr); sichere.uhr = setTimeout(sichere, 800); });
  notiz.addEventListener("change", sichere);
  const ausgabe = x => el("li", {}, link(x.url, x.titel), ` · ${x.autor_angabe} · ${x.sprache || "Sprache unbekannt"} · `
    + `${x.ungekuerzt ? "ungekürzt" : "gekürzt oder ungekürzt: unbekannt"} · ${x.shop}`
    + (x.preis > 0 ? ` · ${zahl(x.preis, 2)} ${x.waehrung}` : ""));
  const d = $("detail");
  d.replaceChildren(el("div", {},
    el("button", {type: "button", className: "schliessen", onclick: async () => { if (await sichere()) d.close(); }}, "Schließen"),
    el("h2", {id: "d-titel"}, t.titel), el("div", {className: "leise"}, [t.autor, t.kategorie, t.jahr, t.seiten && `${t.seiten} Seiten`].filter(Boolean).join(" · ")),
    t.hoeren && el("div", {}, el("div", {className: "knoepfe"}, el("button", {type: "button", className: "hoeren", onclick: () => { d.close(); hoere(t); }}, "Ganzes Hörbuch gratis hören"), EIGENSTAENDIG && geraeteKnopf(t)),
      el("p", {className: "leise"}, `LibriVox, gelesen von Freiwilligen · ${zahl(t.hoeren.stunden, 1)} Std. · ${t.hoeren.kapitel} Kapitel · ${zahl(t.hoeren.abrufe)} Abrufe`
        + (t.hoeren.uebersetzer ? ` · übersetzt von ${t.hoeren.uebersetzer}` : "")),
      el("p", {}, link(t.hoeren.archiv, "Dateien zum Mitnehmen (MP3, M4B)"), " · ", link(t.hoeren.url, "LibriVox"))),
    el("p", {}, t.frage), t.hinweis && el("p", {className: "warn"}, t.hinweis),
    a?.hoerprobe && el("div", {}, el("h3", {}, "Hörprobe"), el("audio", {controls: true, preload: "none", src: a.hoerprobe})),
    el("h3", {}, "Mein Stand"), el("div", {className: "knoepfe"}, !EIGENSTAENDIG && haken("besitz", "Besitze ich"), !EIGENSTAENDIG && haken("geladen", "Auf Festplatte"), gehoert),
    s.bytes && el("p", {className: "leise"}, `Gemessen: ${zahl(s.bytes / 1e6)} MB`),
    el("h3", {}, el("label", {htmlFor: "notiz"}, "Notizen")), notiz,
    t.hoerbuch !== "gratis" && el("h3", {}, "Ausgaben zum Kaufen"),
    t.audible && el("p", {}, link(t.audible.url, "Audible"), ` · ${dauer(t)}, ungekürzt, ${t.audible.sprache} · gelesen von ${t.audible.sprecher}`,
      el("br"), `${sterne(t)}. Geprüft ${datum(t.audible.stand)}.`),
    t.hoerbuch === "gratis" ? null : t.ausgaben.length ? el("ul", {}, ...t.ausgaben.slice(0, 8).map(ausgabe)) : el("p", {}, t.hoerbuch === "nur_kurz" ? "Bei Apple Books (US, DE) nur gekürzt gefunden." : t.geprueft ? "Kein Treffer bei Apple Books (US, DE). Das heißt nicht, dass es kein Hörbuch gibt." : "Apple Books konnte nicht geprüft werden."),
    t.geprueft && el("p", {className: "leise"}, `Apple Books geprüft ${datum(t.geprueft)}. Sprache aus der Beschreibung erkannt. Sprecher und Laufzeit nennt Apple hier nicht. Verfügbarkeit in Zypern offen.`),
    t.deutsch?.length > 0 && el("div", {}, el("h3", {}, "Auf Deutsch"), el("ul", {}, ...t.deutsch.slice(0, 4).map(ausgabe))),
    t.gratis && !t.hoeren && el("p", {}, link(t.gratis, "LibriVox-Aufnahme"), " Rechte in der EU nicht geklärt, deshalb hier nicht abspielbar."),
    !t.hoeren && el("h3", {}, "Suchen und Quellen"),
    !t.hoeren && el("div", {className: "links"}, link("https://libro.fm/search?q=" + suche, "Libro.fm (ohne Kopierschutz)"), link("https://www.audible.com/search?keywords=" + suche, "Audible"),
      t.metadaten_url && link(t.metadaten_url, "Open Library"))));
  d.oncancel = e => { e.preventDefault(); sichere().then(ok => ok && d.close()); };
  d.onclose = () => d.replaceChildren(); // stoppt die Hoerprobe
  if (t.hoeren) kapitelVon(t).catch(() => {}); // Kapitel schon holen, waehrend man liest
  d.showModal();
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

rufe("/api/daten").then(d => {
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
  $("kategorie").append(...[...new Set(katalog.map(t => t.kategorie))].map(k => el("option", {value: k}, k)));
  zeichne();
  const zuerst = angefangen()[0] || katalog.find(t => t.hoeren?.platz === 1);
  if (zuerst) hoere(zuerst, false); // zuletzt gehoertes Buch, sonst Platz 1 bereitlegen
  if (navigator.standalone === false && !localStorage.getItem("hinweis-weg")) { // nur Safari auf dem iPhone kennt standalone
    const hinweis = el("p", {className: "hinweis"}, "Als App aufs iPhone: unten auf Teilen tippen, dann „Zum Home-Bildschirm“. ",
      el("button", {type: "button", onclick: () => { localStorage.setItem("hinweis-weg", "1"); hinweis.remove(); }}, "Ok"));
    document.querySelector("main").prepend(hinweis);
  }
}).catch(e => { $("anzahl").textContent = "Katalog nicht geladen: " + e.message; });
