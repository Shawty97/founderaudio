"use strict";
// Rat der Gruender: zu einer Entscheidung sprechen Stellen aus verschiedenen Buechern dafuer und dagegen.
// Daten: data/gehirn/raete.json, jede Stimme verweist per "Buch-Abschnitt-Idee" auf eine belegte Idee. Laeuft ohne Server.

/** Loest eine Kennung wie "4431-3-1" in Buch, Abschnitt und Idee auf. */
function stimme({id, weil}) {
  const [nr, abschnitt, idee] = id.split("-"), e = gehirn.buecher[nr]?.einheiten[abschnitt], t = buchZu(nr);
  return e?.ideen[idee] && t ? {t, e, i: e.ideen[idee], weil} : null;
}

/** Passende Entscheidungen, beste zuerst. Seltene Woerter zaehlen mehr als solche, die bei vielen Entscheidungen stehen. */
function findeRaete(frage) {
  const alle = gehirn.raete || [], genau = alle.find(r => r.frage === frage);
  const woerter = [...new Set(frage.toLowerCase().match(/[a-zäöüß]{4,}/g) || [])].filter(w => !FUELL.has(w));
  const passt = (r, w) => r.stich.some(s => w.startsWith(s) || (s.length > 6 && w.includes(s)));
  const punkte = r => woerter.reduce((p, w) => p + (passt(r, w) ? 1 / alle.filter(x => passt(x, w)).length : 0), 0);
  const gefunden = alle.map(r => ({r, p: punkte(r)})).filter(x => x.p > 0).sort((a, b) => b.p - a.p).map(x => x.r);
  return genau ? [genau, ...gefunden.filter(r => r !== genau)] : gefunden;
}

const frageRat = r => { $("b-frage").value = r.frage; geheZu("berater"); zeichneBerater(true); window.scrollTo(0, 0); };
const ratZeile = r => el("button", {type: "button", className: "ratzeile", onclick: () => frageRat(r)}, el("span", {}, r.frage), symbol("weiter"));

function ratSeite(titel, art, stimmen) {
  return el("section", {className: `seite ${art}`}, el("h3", {}, titel), ...stimmen.map(({t, e, i, weil}) =>
    el("button", {type: "button", className: "stimme", "aria-label": `${t.autor}: ${weil} Kapitel öffnen`, onclick: () => oeffne(t, e.kapitel[0])}, cover(t, 100),
      el("span", {}, el("strong", {}, t.autor), el("span", {className: "weil"}, weil), el("q", {lang: "en"}, i.beleg), el("small", {}, `${t.titel.split(":")[0]}, „${e.titel}“`)))));
}

/** genau = false: die eingetippte Frage passt nur ungefaehr, das sagt die Karte dazu. */
function ratKarte(r, genau = true) {
  const dafuer = r.dafuer.map(stimme).filter(Boolean), dagegen = r.dagegen.map(stimme).filter(Boolean);
  if (!dafuer.length || !dagegen.length) return null;
  const buch = dafuer[0].t, zeileNeu = `Vorhaben: ${r.test}`, steht = () => st(buch).notiz.split("\n").some(z => z === zeileNeu || z === `Erledigt: ${r.test}`);
  const nimm = el("button", {type: "button", disabled: steht(), onclick: async () => {
    if (steht() || !await speichere(buch, {notiz: [st(buch).notiz, zeileNeu].filter(Boolean).join("\n")})) return;
    melde("Steht in deinen Vorhaben auf der Startseite.");
  }}, steht() ? "Steht in deinen Vorhaben" : "Nehme ich mir vor");
  const belege = l => l.map(({t, i, weil}) => `- ${t.autor}: ${weil} („${i.beleg}“)`).join("\n");
  return el("article", {className: "rat"}, !genau && el("p", {className: "leise"}, "Deine Frage passt am ehesten zu dieser Entscheidung:"), el("h2", {}, r.frage),
    el("div", {className: "seiten"}, ratSeite("Dafür", "dafuer", dafuer), ratSeite("Dagegen", "dagegen", dagegen)),
    el("div", {className: "kippt"}, el("h3", {}, "Daran hängt es"), el("p", {}, r.kippt)),
    el("div", {className: "tun"}, el("h3", {}, "Kleiner Test für diese Woche"), el("p", {}, r.test), nimm),
    kiLink("Auf meine Lage anwenden", `Ich stehe vor dieser Entscheidung: ${r.frage}\n\nDafür:\n${belege(dafuer)}\n\nDagegen:\n${belege(dagegen)}\n\n`
      + "Stelle mir auf Deutsch zuerst 3 kurze Fragen zu meiner Lage. Wäge danach beide Seiten ab, empfiehl eine Richtung und nenne den stärksten Einwand dagegen. Erfinde keine weiteren Zitate."),
    el("p", {className: "leise"}, "Von KI aus den Büchern zusammengestellt. Die Zitate sind wörtlich geprüft, die Einordnung kann Fehler enthalten. Die Autoren kannten deine Lage nicht."));
}

/** Startseite: Entscheidung eintippen oder eine von drei antippen, jeden Tag andere. */
function zeichneFrage() {
  const alle = gehirn.raete || [];
  if (!alle.length || $("frage").childElementCount) return;
  const ab = Math.floor(Date.now() / TAG) * 3, feld = el("input", {type: "search", enterKeyHint: "go", autocomplete: "off", spellcheck: false, placeholder: "Soll ich …", "aria-label": "Deine Entscheidung"});
  feld.setAttribute("autocorrect", "off"); // als Eigenschaft ist es in neuem WebKit ein Ja/Nein-Wert
  $("frage").append(el("section", {id: "ratfrage"}, el("h2", {}, "Vor welcher Entscheidung stehst du?"),
    el("form", {onsubmit: e => { e.preventDefault(); if (!feld.value.trim()) return feld.focus(); $("b-frage").value = feld.value.trim(); feld.value = ""; geheZu("berater"); zeichneBerater(true); }},
      feld, el("button", {type: "submit", className: "hoeren", "aria-label": "Rat holen"}, symbol("funke"))),
    ...[0, 1, 2].map(i => ratZeile(alle[(ab + i) % alle.length])),
    el("button", {type: "button", className: "breit", onclick: () => { $("b-frage").value = ""; geheZu("berater"); zeichneBerater(true); }}, `Alle ${alle.length} Entscheidungen`)));
}
