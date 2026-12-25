"use strict";
// Buch-Gehirn: vorab ausgewertete Kapitel (gehirn.json) mit Kernideen, Belegen, Umsetzung und Merkfragen. Laeuft ohne Server und offline.
// Woertliche Belege sind beim Erstellen maschinell gegen den Buchtext geprueft, die deutschen Saetze stammen von einer KI.
const KARTEN = "founderaudio-karten";
const PAUSEN = [1, 3, 7, 21, 60]; // Tage bis zur naechsten Wiederholung
const TAG = 86400000;
let gehirn = {buecher: {}, verbindungen: []};

const VORHABEN = /^(Vorhaben|Erledigt): (.+)$/; // steht als Zeile in den Notizen, wandert so mit jeder Sicherung mit

/** Alle Vorhaben aus den Notizen aller Buecher, offene zuerst. */
const vorhaben = () => katalog.filter(t => st(t).notiz).flatMap(t => st(t).notiz.split("\n").flatMap(zeile => {
  const m = zeile.match(VORHABEN);
  return m ? [{t, zeile, text: m[2], fertig: m[1] === "Erledigt"}] : [];
})).sort((a, b) => a.fertig - b.fertig);

function vorhabenZeile(v) {
  const kasten = el("input", {type: "checkbox", checked: v.fertig, onchange: async () => {
    let getauscht = false; // nur die erste gleiche Zeile
    const notiz = st(v.t).notiz.split("\n").map(z => !getauscht && z === v.zeile ? (getauscht = true, `${v.fertig ? "Vorhaben" : "Erledigt"}: ${v.text}`) : z).join("\n");
    if (!await speichere(v.t, {notiz})) kasten.checked = v.fertig;
  }});
  return el("div", {className: "vorhaben"}, el("label", {}, kasten, el("span", {}, v.text)),
    el("button", {type: "button", onclick: () => oeffne(v.t)}, `${v.t.titel}, ${v.t.autor}`));
}

/** Startseite: die ersten drei offenen Vorhaben. */
function zeichneVorhaben() {
  const offen = vorhaben().filter(v => !v.fertig);
  $("vorhaben").replaceChildren(...(offen.length ? [el("section", {className: "vliste"}, el("div", {className: "vkopf"}, el("h2", {}, "Meine Vorhaben"),
    el("button", {type: "button", onclick: () => { ansicht = "vorhaben"; geheZu("bibliothek"); }}, `Alle (${offen.length})`)), ...offen.slice(0, 3).map(vorhabenZeile))] : []));
}

/** Hoerfassungen haben eine eigene Nummer, die anderen Buecher die von LibriVox. */
const nummerVon = t => t?.hoeren?.gehirn ?? t?.hoeren?.librivox;
const wissen = t => gehirn.buecher[nummerVon(t)];
const buchZu = nr => katalog.find(t => nummerVon(t) === Number(nr));
const einheitBei = (t, kapitel) => wissen(t)?.einheiten.find(e => e.kapitel.includes(kapitel));

/** Ein Kapitel zum Aufklappen. offen = gleich zeigen. */
function kapitelKarte(t, e, zu, offen) {
  const steht = st(t).notiz.split("\n").some(z => z.match(VORHABEN)?.[2] === e.tun);
  const vornehmen = el("button", {type: "button", disabled: steht, onclick: () => {
    const feld = $("notiz");
    feld.value = `${feld.value ? feld.value + "\n" : ""}Vorhaben: ${e.tun}`;
    feld.dispatchEvent(new Event("change"));
    vornehmen.disabled = true;
    vornehmen.textContent = "Steht in deinen Vorhaben";
  }}, steht ? "Steht in deinen Vorhaben" : "Nehme ich mir vor");
  return el("details", {open: !!offen, className: "kapitel"}, el("summary", {}, el("strong", {}, e.titel), el("span", {}, e.kern)),
    ...e.ideen.map(i => el("div", {className: "idee"}, el("p", {}, i.idee), el("blockquote", {lang: t.hoeren.gehirn ? "de" : "en"}, i.beleg))),
    e.tun && el("div", {className: "tun"}, el("h4", {}, "Heute umsetzen"), el("p", {}, e.tun), vornehmen),
    el("details", {className: "merkfrage"}, el("summary", {}, e.frage), el("p", {}, e.antwort)),
    el("button", {type: "button", onclick: () => zu(() => springeZu(t, {kapitel: e.kapitel[0], sekunde: 0}))}, symbol("spiel"), "Dieses Kapitel hören"));
}

/** Abschnitt der Buchseite. zu schliesst die Seite und fuehrt danach die Aktion aus. */
function buchGehirn(t, zu, kapitel) {
  const w = wissen(t);
  if (!w) return null;
  const hier = kapitel != null && einheitBei(t, kapitel), eigene = gehirn.verbindungen.filter(v => v.seiten.some(s => s.buch === nummerVon(t)));
  return el("div", {id: "gehirn"}, el("h3", {}, "Buch-Gehirn"), el("p", {}, w.buch.kurz),
    el("ul", {className: "kernideen"}, ...w.buch.kernideen.map(k => el("li", {}, k))),
    el("p", {className: "leise"}, `Für wen: ${w.buch.fuer}`), el("p", {className: "leise"}, `Kritisch hören: ${w.buch.kritisch}`),
    ...eigene.map(v => verbindung(v, zu)),
    el("h3", {}, "Kapitel für Kapitel"), ...w.einheiten.map(e => kapitelKarte(t, e, zu, e === hier)),
    el("p", {className: "leise"}, t.hoeren.gehirn ? "Von KI aus unserer Hörfassung erstellt, nicht aus dem Buch selbst." : "Von KI aus dem Originaltext erstellt. Die englischen Zitate sind wörtlich geprüft, die deutschen Sätze können Fehler enthalten."));
}

function verbindung(v, zu = tun => tun()) {
  return el("div", {className: "verbindung"}, el("h4", {}, v.titel), el("p", {}, v.text), ...v.seiten.map(s => {
    const t = buchZu(s.buch);
    return t && el("button", {type: "button", onclick: () => zu(() => setTimeout(() => oeffne(t, s.kapitel)))}, cover(t, 100),
      el("span", {}, el("strong", {}, t.autor), el("span", {}, s.haltung), el("q", {lang: t.hoeren.gehirn ? "de" : "en"}, s.beleg)), symbol("weiter"));
  }));
}

// Gleichbedeutende Wortanfaenge: eine Frage nach "Schulden" findet auch "Kredit" und "leihen".
const SINN = ["schuld kredit leih borg darleh bürg hafte wechsel bank", "geld kapital vermög reich bargeld", "spar sparsam verschwend kosten ausgab", "mitarbeit angestellt arbeiter leute personal team belegschaft",
  "motivier belohn anerkenn lohn löhne bonus prämie", "werbung anzeig werb reklame plakat marketing bekannt", "verkauf vertrieb kunde käufer abschluss auftrag", "preis teuer billig rabatt marge",
  "streit konflikt widersp diskut verhand überzeug", "konkurr wettbew rivale gegner", "führ chef leitung verantwort vorgesetzt", "partner mitgründ teilhab gesellschafter", "fokus konzentr verzettel ablenk",
  "fehler scheiter pleite bankrott verlust rückschlag krise", "produkt ware qualität", "gewohnh disziplin ordnung fleiß tugend", "lernen lesen bücher üben schreib wissen", "spend stift wohltät gutes", "start gründ anfang anfäng selbstst", "zeit tempo schnell pünktlich effizi",
  "einstell bewerb auswähl talent", "wachs expan skalier vergröß", "prozess ablauf methode planung organis", "vertrau ruf ehrlich fair"].map(g => g.split(" "));
const FLOSKEL = /^(umg[ea]|gewinn(e|en|t)$|soll|woll|könn|mach|besser|gute|beste|richtig|bekomm|finde|findet|kriege|meine|mein|deine|eigene|sagen|sagt|bücher$)/;

/** Zerlegt eine Frage in Begriffe; jeder Begriff ist eine Liste von Wortanfaengen. */
function begriffe(frage) {
  const woerter = [...new Set(frage.toLowerCase().match(/[a-zäöüß]{4,}/g) || [])].filter(w => !FUELL.has(w) && !FLOSKEL.test(w));
  const gruppen = new Set(), frei = [];
  for (const w of woerter) {
    const g = SINN.find(g => g.some(s => w.startsWith(s)));
    if (g) gruppen.add(g); else frei.push([w.slice(0, 6)]);
  }
  return [...gruppen, ...frei];
}

/** Sucht die Frage in allen ausgewerteten Ideen. Woerter der Frage zaehlen mehr als sinnverwandte, seltene mehr als haeufige. */
function antworten(frage, anzahl = 4) {
  const trifft = (woerter, anfaenge) => woerter.some(w => anfaenge.some(a => w.startsWith(a)));
  const alle = Object.entries(gehirn.buecher).filter(([nr]) => buchZu(nr)).flatMap(([nr, w]) => w.einheiten.flatMap(e => e.ideen.map(i => ({nr, e, i, woerter: i.idee.toLowerCase().match(/[a-zäöüß]+/g) || []}))));
  const direkt = (frage.toLowerCase().match(/[a-zäöüß]{4,}/g) || []).map(w => w.slice(0, 6));
  const gesucht = begriffe(frage).map(a => ({alles: a, selbst: direkt.filter(d => a.some(s => d.startsWith(s.slice(0, 6)) || s.startsWith(d)))}))
    .map(b => ({...b, gewicht: Math.log((alle.length + 1) / (alle.filter(x => trifft(x.woerter, b.alles)).length + 1))})).filter(b => alle.some(x => trifft(x.woerter, b.alles)));
  if (!gesucht.length) return [];
  return alle.map(x => ({...x, treffer: gesucht.filter(b => trifft(x.woerter, b.alles)).length, punkte: gesucht.reduce((p, b) => p + (trifft(x.woerter, b.alles) ? b.gewicht : 0) + (trifft(x.woerter, b.selbst) ? b.gewicht : 0), 0)}))
    .filter(x => x.treffer).sort((a, b) => b.punkte - a.punkte).filter((x, i, l) => l.findIndex(y => y.e === x.e) === i)
    .filter((x, i, l) => l.slice(0, i).filter(y => y.nr === x.nr).length < 2).slice(0, anzahl); // hoechstens zwei je Buch
}

const antwortBlock = frage => {
  const gefunden = antworten(frage);
  return gefunden.length && el("section", {className: "antworten"}, el("h2", {}, "Das sagen deine Bücher"), ...gefunden.map(({nr, e, i}) => {
    const t = buchZu(nr);
    return el("button", {type: "button", onclick: () => oeffne(t, e.kapitel[0])}, el("span", {}, i.idee), el("small", {}, `${t.autor}, „${e.titel}“`), symbol("weiter"));
  }));
};

const kartenStand = () => { try { return JSON.parse(localStorage.getItem(KARTEN)) || {}; } catch { return {}; } };

/** Faellige Merkfragen, nur aus schon gehoerten Kapiteln. */
function faellige(jetzt = Date.now()) {
  const s = kartenStand();
  return Object.keys(gehirn.buecher).flatMap(nr => {
    const t = buchZu(nr);
    if (!t) return [];
    const bis = st(t).gehoert === "fertig" ? Infinity : st(t).kapitel ?? 0;
    return gehirn.buecher[nr].einheiten.filter(e => Math.max(...e.kapitel) < bis).map(e => ({t, e, id: `${nr}-${e.kapitel[0]}`}));
  }).filter(k => (s[k.id]?.faellig ?? 0) <= jetzt).sort((a, b) => (s[a.id]?.faellig ?? jetzt) - (s[b.id]?.faellig ?? jetzt));
}

function bewerte(id, gewusst, jetzt = Date.now()) {
  const s = kartenStand(), stufe = gewusst ? Math.min((s[id]?.stufe ?? -1) + 1, PAUSEN.length - 1) : -1;
  localStorage.setItem(KARTEN, JSON.stringify({...s, [id]: {stufe, faellig: jetzt + (gewusst ? PAUSEN[stufe] * TAG : 10 * 60000)}}));
}

function zeichneKarten() {
  const offen = faellige(), k = offen[0];
  if (!k) return $("karten").replaceChildren();
  const urteil = (text, gewusst) => el("button", {type: "button", onclick: () => { bewerte(k.id, gewusst); zeichneKarten(); }}, text);
  const antwort = el("div", {hidden: true}, el("p", {}, k.e.antwort), el("div", {className: "urteil"}, urteil("Nochmal zeigen", false), urteil("Gewusst", true)));
  const zeigen = el("button", {type: "button", className: "breit", onclick: () => { antwort.hidden = false; zeigen.hidden = true; }}, "Antwort zeigen");
  $("karten").replaceChildren(el("section", {className: "karte"}, el("h2", {}, "Weißt du es noch?"), el("p", {className: "leise"}, `${k.t.autor}, „${k.e.titel}“ · ${offen.length} ${offen.length === 1 ? "Frage" : "Fragen"} offen`),
    el("p", {className: "worum"}, k.e.frage), zeigen, antwort));
}

/** Jeden Tag eine andere Verbindung auf der Startseite. */
function zeichneVerbindung() {
  const v = gehirn.verbindungen[Math.floor(Date.now() / TAG) % (gehirn.verbindungen.length || 1)];
  $("verbindung").replaceChildren(...(v ? [verbindung(v)] : []));
}

fetch("gehirn.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(async g => {
  gehirn = g;
  await bereit;
  if (player.titel) zeigeWissen();
  $("b-beispiele").replaceChildren(); // mit Entscheidungen neu aufbauen
  zeichne();
}).catch(e => console.warn("Buch-Gehirn nicht geladen:", e.message)); // die App laeuft auch ohne
