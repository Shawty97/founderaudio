"use strict";
// Mitlesen: Originaltext mit Hoerzeit je Satz (kapitel/<librivox>-text.json, siehe tools/mitlesen.py). Tipp auf einen Satz springt dorthin.
const LESEN_RUHE_MS = 5000; // so lange nach eigenem Scrollen nicht mitlaufen
const FRAGE_SAETZE = 12, FRAGE_ZEICHEN = 1800; // laengere Links nimmt nicht jeder Browser an
const TREFFER_MAX = 40;
const texte = new Map();
let leseKapitel = null, leseSaetze = [], leseStelle = -1, leseGescrollt = 0;

const hatText = t => (gehirn.mitlesen || []).includes(String(t?.hoeren?.librivox));
function holeText(t) {
  const nr = t.hoeren.librivox;
  if (!texte.has(nr)) texte.set(nr, lokalText(`kapitel/${nr}-text.json`).catch(e => { texte.delete(nr); throw e; }));
  return texte.get(nr);
}
async function lokalText(pfad) {
  const r = await fetch(pfad).catch(() => null);
  if (!r?.ok) throw new Error("Text nicht erreichbar, bitte Internet prüfen");
  return r.json();
}

/** Die letzten Saetze vor einer Stelle. */
async function gehoerteSaetze(t, nr, sekunde, anzahl) {
  return ((await holeText(t))[nr] || []).flat().filter(([s]) => s <= sekunde + .15).slice(-anzahl).map(([, satz]) => satz);
}

/** Fragt Claude zu dem, was gerade zu hoeren war, mit dem Originaltext statt aus dem Gedaechtnis. */
async function frageZurStelle() {
  const t = player.titel, nr = player.nr, d = $("stellenfrage");
  let saetze;
  try { saetze = await gehoerteSaetze(t, nr, stelle(), FRAGE_SAETZE); } catch (e) { melde(e.message); return; }
  const text = saetze.join(" ").slice(-FRAGE_ZEICHEN), quelle = `Ich höre „${t.titel}“ von ${t.autor}, Kapitel ${nr + 1}: „${player.kapitel[nr].titel}“. Gerade habe ich das gehört:\n\n“${text}”\n\n`;
  d.replaceChildren(el("div", {}, el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => d.close()}, symbol("zu")),
    el("h2", {id: "f-titel", tabIndex: -1, autofocus: true}, "Claude zu dieser Stelle fragen"), el("blockquote", {lang: "en"}, text || "Noch nichts gehört."),
    el("p", {className: "leise"}, "Der Text geht mit der Frage an Claude. Antworten können Fehler enthalten."),
    el("div", {className: "kikasten"},
      kiLink("Einfach erklären", quelle + "Erkläre mir diese Stelle auf Deutsch in einfachen Worten. Halte dich an den Text und sag dazu, was du ergänzt."),
      kiLink("Übersetzen", quelle + "Übersetze die Stelle in natürliches Deutsch und erkläre danach schwierige oder veraltete Wörter."),
      kiLink("Was heißt das für mich?", quelle + "Stelle mir auf Deutsch 2 kurze Fragen zu meiner Firma und leite dann einen Schritt ab, den ich diese Woche gehen kann."),
      kiLink("Stimmt das heute noch?", quelle + "Prüfe auf Deutsch, was an dieser Stelle heute noch gilt und was überholt ist. Nenne Belege und trenne sicheres Wissen von Vermutungen."))));
  d.showModal();
}

/** Findet Woerter im gesprochenen Text des ganzen Buchs. */
function sucheImText(kapitel, frage) {
  const wort = frage.trim().toLowerCase();
  if (wort.length < 3) return [];
  return kapitel.flatMap((k, nr) => k.flat().flatMap(([s, satz]) => satz.toLowerCase().includes(wort) ? [{nr, s, satz}] : []));
}
function zeigeTreffer(kapitel, frage) {
  const alle = sucheImText(kapitel, frage), d = $("lesen");
  $("l-treffer").hidden = !frage.trim();
  d.querySelector(".lesetext").hidden = !!frage.trim();
  $("l-treffer").replaceChildren(el("p", {className: "leise", role: "status"}, frage.trim().length < 3 ? "Gib mindestens 3 Buchstaben ein." : alle.length ? `${alle.length} ${alle.length === 1 ? "Stelle" : "Stellen"} im Buch${alle.length > TREFFER_MAX ? `, die ersten ${TREFFER_MAX}` : ""}` : "Nichts gefunden. Der Text ist englisch."),
    ...alle.slice(0, TREFFER_MAX).map(x => el("button", {type: "button", onclick: () => {
      merkeRueckweg();
      leseKapitel = null; // Text neu aufbauen, sobald das Kapitel da ist
      ladeKapitel(x.nr, x.s).then(zeigeMitlesen);
    }}, el("small", {}, `Kapitel ${x.nr + 1}, ${zeigeZeit(x.s)}`), el("span", {lang: "en"}, x.satz))));
}

async function zeigeMitlesen() {
  const d = $("lesen"), t = player.titel, nr = player.nr;
  let kapitel, alle;
  try { alle = await holeText(t); kapitel = alle[nr]; } catch (e) { melde(e.message); return; }
  if (player.titel !== t || player.nr !== nr) return; // inzwischen gewechselt, der naechste Takt holt es nach
  leseKapitel = `${t.id}/${nr}`;
  leseStelle = -1;
  leseGescrollt = 0;
  const spiel = el("button", {type: "button", id: "l-start", className: "hoeren", onclick: () => $("p-start").click()});
  d.replaceChildren(el("div", {className: "lesekopf"}, el("h2", {id: "l-titel"}, player.kapitel[nr].titel), spiel,
      el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => d.close()}, symbol("zu")),
      el("input", {type: "search", placeholder: "Im ganzen Buch suchen", "aria-label": "Im ganzen Buch suchen", autocapitalize: "off", oninput: e => zeigeTreffer(alle, e.target.value)})),
    el("div", {id: "l-treffer", hidden: true}),
    el("div", {className: "lesetext", lang: "en"}, ...kapitel.map(a => el("p", {}, ...a.flatMap(([s, satz]) => [el("span", {"data-s": s}, satz), " "])))));
  leseSaetze = [...d.querySelectorAll("[data-s]")];
  if (!d.open) d.showModal();
  leseTaste();
  requestAnimationFrame(() => requestAnimationFrame(folge));
}
function leseTaste() {
  const k = $("l-start");
  if (!k) return;
  k.replaceChildren(symbol(ton.paused ? "spiel" : "pause"));
  k.setAttribute("aria-label", ton.paused ? "Abspielen" : "Pause");
}

/** Hebt den gesprochenen Satz hervor und haelt ihn im Blick. */
function folge() {
  if (!$("lesen").open || !player.titel) return;
  if (leseKapitel !== `${player.titel.id}/${player.nr}`) { if (hatText(player.titel)) zeigeMitlesen(); else $("lesen").close(); return; }
  const jetzt = stelle() + .15;
  let i = leseSaetze.length - 1;
  while (i > 0 && Number(leseSaetze[i].dataset.s) > jetzt) i--;
  if (i === leseStelle) return;
  leseSaetze[leseStelle]?.removeAttribute("aria-current");
  leseSaetze[leseStelle = i]?.setAttribute("aria-current", "true");
  if (Date.now() - leseGescrollt > LESEN_RUHE_MS) leseSaetze[i]?.scrollIntoView({block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
}

document.body.append(el("dialog", {id: "lesen", "aria-labelledby": "l-titel"}), el("dialog", {id: "stellenfrage", "aria-labelledby": "f-titel"}));
$("lesen").addEventListener("click", e => {
  const satz = e.target.closest("[data-s]");
  if (!satz) return;
  leseGescrollt = 0;
  if (Math.abs(Number(satz.dataset.s) - stelle()) > RUECKWEG_S) merkeRueckweg();
  setzeStelle(Number(satz.dataset.s));
  if (ton.paused) $("p-start").click();
  folge();
});
for (const art of ["wheel", "touchmove"]) $("lesen").addEventListener(art, () => { leseGescrollt = Date.now(); }, {passive: true});
for (const art of ["timeupdate", "seeked", "loadedmetadata"]) ton.addEventListener(art, folge);
for (const art of ["play", "pause"]) ton.addEventListener(art, leseTaste);
