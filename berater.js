"use strict";
// Buchberater: versteht deutsche Wuensche und sucht auf dem Geraet, ohne Server und ohne Kosten.
// Die Themen je Buch (Buchstaben in data/beste.tsv, wichtigstes zuerst) hat Claude vergeben.
const THEMEN = {
  G: ["Geld", "geld vermögen reich finanz invest spar wohlstand einkommen millionär"],
  U: ["Unternehmen", "unternehm gründ startup startkapital firma business selbstständig geschäft founder konzern"],
  W: ["Werbung und Verkauf", "werb verkauf marketing vertrieb kunden sales akquise show"],
  F: ["Führung", "führ leader chef team mitarbeiter manage"],
  V: ["Überzeugen", "überzeug verhandel reden rede vortrag rhetorik argument sprechen präsent debatt kommunikation"],
  S: ["Strategie", "strateg krieg militär schlacht general taktik wettbewerb"],
  D: ["Disziplin", "disziplin gewohnheit produktiv zeit fokus konzentr fleiß routine aufschieb organis"],
  M: ["Selbstvertrauen", "selbstvertrauen motiv mindset erfolg mut ehrgeiz selbstbewusst ziele antrieb"],
  R: ["Innere Ruhe", "ruhe stress angst gelassen entspann sorgen schlaf einschlaf nerven überlast burnout runterkomm abschalt erhol"],
  L: ["Lernen und Denken", "lernen denken gedächtnis merken bildung logik entscheid kinder erzieh schule"],
  P: ["Menschen verstehen", "psycholog mensch gefühl verhalten beziehung unterbewusst träume manipul masse"],
  O: ["Philosophie", "philosoph sinn stoi weisheit ethik moral leben glück"],
  T: ["Technik und Erfinder", "techni erfind ingenieur maschine elektr flug eisenbahn innovation"],
  N: ["Naturwissenschaft", "natur wissenschaft physik chemie biolog weltall astronom tiere evolution mathe"],
  H: ["Geschichte", "geschicht rom römisch griech mittelalter antike histor revolution"],
  K: ["Politik und Macht", "politik macht staat regier präsident demokrat könig"],
  J: ["Freiheit und Recht", "freiheit gerecht sklav rassis unterdrück widerstand rechte"],
  B: ["Lebensgeschichten", "biogra lebensgeschicht autobiogra vorbild werdegang"],
  A: ["Abenteuer", "abenteuer reise expedition überleben wildnis see polar spannend entdeck"],
  C: ["Betrug und Verbrechen", "betrug betrüg verbrech krimi detektiv gefängnis täusch dieb"],
  X: ["Gesundheit", "gesund körper sport ernähr medizin sucht alkohol fitness"],
  Y: ["Wirtschaft", "wirtschaft ökonom markt inflation kapital handel börse steuer"],
  Z: ["Spiritualität", "spirit relig glaub gott buddha meditation seele"],
  Q: ["Kunst und Literatur", "kunst musik literatur schreib maler autor kultur"],
  I: ["Starke Frauen", "frau weiblich emanzip"],
};
const FUELL = new Set(("ich will möchte suche brauche gib mir ein eine einen etwas was über zum zur für mit und oder das der die den dem buch bücher hörbuch gerne bitte wie ähnlich "
  + "unter max maximal höchstens weniger als stunden stunde std minuten min kurz kurzes kurze lang langes besser werden mehr mein meine meinen im in am an auf von zu ist sind kann man "
  + "sein bin es so mal hören heute lernen nicht kein keine ohne empfiehl zeig welches welche soll you the of and habe hab echt echte echter wenig viel funktioniert funktionieren wirklich richtig finde finden besten beste gutes gute").split(" "));
const themenVon = t => t.hoeren?.themen || "";

/** Zerlegt einen Wunsch in Themen, Laenge, Vorbild-Buch und freie Woerter. */
function verstehe(frage) {
  const text = frage.toLowerCase().replace(/(\d),(\d)/g, "$1.$2"), worte = text.match(/[a-zäöüß0-9]+/g) || [];
  const ja = new Set(), nein = new Set(), frei = [];
  let gegen = false;
  for (const w of worte) {
    if (/^(nicht|kein|keine|keinen|ohne)$/.test(w)) { gegen = true; continue; }
    if (/^(aber|sondern|und|lieber)$/.test(w)) { gegen = false; continue; }
    const finde = pruefe => Object.entries(THEMEN).filter(([, [, staemme]]) => staemme.split(" ").some(pruefe)).map(([k]) => k);
    const vorn = finde(s => w.startsWith(s)), treffer = vorn.length ? vorn : finde(s => s.length > 5 && w.includes(s)); // "verhandeln" ist kein "Handel"
    treffer.forEach(k => (gegen ? nein : ja).add(k));
    if (!treffer.length && w.length > 3 && !FUELL.has(w) && !/^\d/.test(w)) frei.push(w);
  }
  const zeit = text.match(/(\d+(?:\.\d+)?)\s*(std|stund|h\b|min)/);
  const grenze = zeit ? Number(zeit[1]) / (zeit[2] === "min" ? 60 : 1) : /\bkurz/.test(text) ? 3 : null;
  const mindestens = !!zeit && /(über|mindestens|länger|mehr als)\s*\d/.test(text) || (!zeit && /\blang(e|es|er)?\b/.test(text));
  // "wie Carnegie": Nachname oder ganzer Titel im Wunsch; bei mehreren Treffern gewinnt der bessere Platz
  const vorbild = /ähnlich|\bwie\b/.test(text) ? katalog.filter(t => t.hoeren?.platz && (text.includes(t.titel.toLowerCase()) || worte.includes(t.autor.toLowerCase().split(" ").pop())))
    .sort((a, b) => text.includes(b.titel.toLowerCase()) - text.includes(a.titel.toLowerCase()) || a.hoeren.platz - b.hoeren.platz)[0] : null;
  const themen = [...ja].filter(k => !nein.has(k)), sonst = themen.length || vorbild || grenze || mindestens;
  const bekannt = frei.filter(w => !vorbild?.autor.toLowerCase().includes(w) && (!sonst || katalog.some(t => t.hoeren && `${t.titel} ${t.autor} ${t.hoeren.warum || ""}`.toLowerCase().includes(w))));
  return {ja: themen, nein: [...nein], frei: bekannt, vorbild, max: mindestens ? null : grenze, min: mindestens ? grenze ?? 10 : null};
}

const naehe = (a, b) => [...themenVon(a)].reduce((s, k, i) => s + (themenVon(b).includes(k) ? 3 - Math.min(i, 2) : 0), 0) + (themenVon(a)[0] === themenVon(b)[0] ? 2 : 0) + (a.autor === b.autor ? 1 : 0);
const aehnliche = (t, anzahl = 10) => katalog.filter(x => x.id !== t.id && x.hoeren?.platz && st(x).gehoert !== "fertig").map(x => [naehe(t, x), x]).filter(([n]) => n > 2)
  .sort((a, b) => b[0] - a[0] || a[1].hoeren.platz - b[1].hoeren.platz).slice(0, anzahl).map(([, x]) => x);

function berate(w) {
  return katalog.filter(t => t.hoeren && t.id !== w.vorbild?.id && st(t).gehoert !== "fertig" && (!w.max || t.stunden <= w.max) && (!w.min || t.stunden >= w.min)
    && !w.nein.some(k => themenVon(t).includes(k))).map(t => {
    const text = `${t.titel} ${t.autor} ${t.hoeren.warum || ""}`.toLowerCase(), codes = themenVon(t);
    const themen = w.ja.filter(k => codes.includes(k)), worte = w.frei.filter(x => text.includes(x));
    const passt = themen.reduce((s, k) => s + (codes[0] === k ? 5 : 3), 0) + worte.length * 4 + (w.vorbild ? naehe(w.vorbild, t) : 0);
    const nurLaenge = !w.ja.length && !w.frei.length && !w.vorbild && (w.max || w.min) && t.hoeren.platz;
    return {t, themen, punkte: passt || nurLaenge ? passt + (t.hoeren.platz ? 2 - t.hoeren.platz / 250 : 0) + (t.hoeren.bewertung ? hoererwert(t) / 5 : 0) : 0};
  }).filter(x => x.punkte > 0).sort((a, b) => b.punkte - a.punkte);
}

const verstanden = w => [...w.ja.map(k => THEMEN[k][0]), ...w.nein.map(k => `ohne ${THEMEN[k][0]}`), w.vorbild && `ähnlich wie „${w.vorbild.titel}“`,
  w.max && `höchstens ${zahl(w.max, 1)} Std.`, w.min && `mindestens ${zahl(w.min, 1)} Std.`, ...w.frei.map(x => `„${x}“`)].filter(Boolean);

/** Oeffnet Claude mit fertiger Frage. Erst der Tipp uebertraegt den Text, vorher verlaesst nichts das Geraet. */
const kiLink = (text, frage) => el("a", {className: "ki", href: "https://claude.ai/new?q=" + encodeURIComponent(frage), target: "_blank", rel: "noopener noreferrer"}, symbol("funke"), text);

const BEISPIELE = ["Besser verhandeln, unter 5 Stunden", "Ich habe Stress und will runterkommen", "Wie Rockefeller, aber nicht Politik", "Echte Abenteuer, spannend", "Wie funktionieren Betrüger?", "Disziplin, maximal 90 Minuten"];
let gezeigt = 6;

function zeichneBerater(neu = false) {
  if (neu) gezeigt = 6;
  const frage = $("b-frage").value.trim();
  $("b-beispiele").hidden = !!frage;
  if (!$("b-beispiele").childElementCount) $("b-beispiele").append(...(gehirn.raete?.length ? [el("h2", {}, "Entscheidungen"), ...gehirn.raete.map(ratZeile), el("h2", {}, "Oder ein Buch finden")] : []), ...BEISPIELE.map(b => el("button", {type: "button", onclick: () => { $("b-frage").value = b; zeichneBerater(true); }}, el("span", {}, b), symbol("weiter"))));
  if (!frage) return $("b-antwort").replaceChildren();
  const raete = findeRaete(frage), w = verstehe(frage), treffer = berate(w), was = verstanden(w);
  $("b-antwort").replaceChildren(...[
    raete[0] && ratKarte(raete[0], raete[0].frage === frage),
    raete.length > 1 && el("section", {className: "auchrat"}, el("h2", {}, "Ähnliche Entscheidungen"), ...raete.slice(1, 4).map(ratZeile)),
    antwortBlock(frage),
    treffer.length > 0 && el("h2", {}, "Bücher dazu"),
    el("p", {className: "verstanden"}, !was.length ? "Das habe ich nicht verstanden. Nenne ein Thema, eine Länge oder ein Buch, das dir gefallen hat."
      : treffer.length ? `Verstanden: ${was.join(", ")}` : `Verstanden: ${was.join(", ")}. Dazu habe ich nichts gefunden. Lass eine Bedingung weg.`),
    el("ol", {className: "buecher"}, ...treffer.slice(0, gezeigt).map(({t, themen}) => zeile(t, themen.length ? `Passt zu ${themen.map(k => THEMEN[k][0]).join(" und ")}` : null))),
    treffer.length > gezeigt && el("button", {type: "button", className: "breit", onclick: () => { gezeigt += 6; zeichneBerater(); }}, "Mehr Vorschläge"),
    treffer.length > 0 && kiLink("Mit Claude weiter beraten", `Ich suche ein Hörbuch. Mein Wunsch: ${frage}\n\nZur Auswahl stehen:\n${treffer.slice(0, 8).map(({t}) => `- ${t.titel} (${t.autor}, ${zahl(t.stunden, 1)} Std.)`).join("\n")}\n\nWelches passt am besten und warum? Antworte kurz und auf Deutsch.`)].filter(Boolean));
}
$("b-form").addEventListener("submit", e => { e.preventDefault(); $("b-frage").blur(); zeichneBerater(true); });
$("b-frage").addEventListener("input", () => { if (!$("b-frage").value) zeichneBerater(true); });
