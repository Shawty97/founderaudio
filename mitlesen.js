"use strict";
// Mitlesen: Originaltext mit Hoerzeit je Satz (kapitel/<librivox>-text.json, siehe tools/mitlesen.py). Tipp auf einen Satz springt dorthin.
const LESEN_RUHE_MS = 5000; // so lange nach eigenem Scrollen nicht mitlaufen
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

async function zeigeMitlesen() {
  const d = $("lesen"), t = player.titel, nr = player.nr;
  let kapitel;
  try { kapitel = (await holeText(t))[nr]; } catch (e) { melde(e.message); return; }
  if (player.titel !== t || player.nr !== nr) return; // inzwischen gewechselt, der naechste Takt holt es nach
  leseKapitel = `${t.id}/${nr}`;
  leseStelle = -1;
  leseGescrollt = 0;
  const spiel = el("button", {type: "button", id: "l-start", className: "hoeren", onclick: () => $("p-start").click()});
  d.replaceChildren(el("div", {className: "lesekopf"}, el("h2", {id: "l-titel"}, player.kapitel[nr].titel), spiel,
      el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => d.close()}, symbol("zu"))),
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

document.body.append(el("dialog", {id: "lesen", "aria-labelledby": "l-titel"}));
$("lesen").addEventListener("click", e => {
  const satz = e.target.closest("[data-s]");
  if (!satz) return;
  leseGescrollt = 0;
  setzeStelle(Number(satz.dataset.s));
  if (ton.paused) $("p-start").click();
  folge();
});
for (const art of ["wheel", "touchmove"]) $("lesen").addEventListener(art, () => { leseGescrollt = Date.now(); }, {passive: true});
for (const art of ["timeupdate", "seeked", "loadedmetadata"]) ton.addEventListener(art, folge);
for (const art of ["play", "pause"]) ton.addEventListener(art, leseTaste);
