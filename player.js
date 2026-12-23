"use strict";
// Spielt ganze Gratis-Hoerbuecher vom Internet Archive, geladene Buecher aus dem Speicher des Geraets.
const SICHERN_ALLE_MS = 15000;
const SPEICHER = "buecher";
const VORLAUF_S = 600;
const player = {titel: null, kapitel: [], nr: 0, wahl: 0, start: 0, gesichert: 0, auftrag: 0, quelle: null, naechste: null, schlafRest: 0, takt: 0, schlafKapitel: false, pausiert: 0, beruehrt: false};
const ton = $("ton");

const uhrzeit = s => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].map(x => String(x).padStart(2, "0")).join(":");
const zeigeZeit = s => uhrzeit(s).replace(/^00:0?/, ""); // Anzeige ohne leere Stunden, Lesezeichen behalten das volle Format
const kapitelListen = new Map(); // je Buch nur ein Abruf, auch wenn vorgeladen
const kapitelVon = t => {
  if (!kapitelListen.has(t.id)) kapitelListen.set(t.id, rufe("/api/kapitel/" + encodeURIComponent(t.id))
    .then(l => l.map(k => ({...k, titel: k.titel.replace(/^\d{1,3} +- +(?=\S)/, "")}))) // LibriVox stellt oft eine zweite Zaehlung voran: "0 - Preface"
    .catch(e => { kapitelListen.delete(t.id); throw e; }));
  return kapitelListen.get(t.id);
};
let tonFrei = false;
const gibFrei = q => { if (q?.url.startsWith("blob:")) URL.revokeObjectURL(q.url); };

/** Geladenes Kapitel aus dem Speicher, sonst Streaming. */
async function quelleFuer(nr) {
  const k = player.kapitel[nr];
  if (!k) return null;
  const treffer = window.caches && await caches.open(SPEICHER).then(c => c.match(k.url)).catch(() => null);
  return {nr, url: treffer ? URL.createObjectURL(await treffer.blob()) : k.url};
}

/** Zeile unter dem Player: Kernideen des Kapitels, wenn ausgewertet, und die Frage an Claude. */
function zeigeWissen() {
  const t = player.titel, k = player.kapitel[player.nr];
  $("p-ki").replaceChildren(...[
    hatText(t) && el("button", {type: "button", onclick: zeigeMitlesen}, symbol("lesen"), "Mitlesen"),
    einheitBei(t, player.nr) && el("button", {type: "button", onclick: () => oeffne(t, player.nr)}, symbol("idee"), "Kernideen"),
    kiLink("Claude fragen", `Ich höre „${t.titel}“ von ${t.autor} und bin bei Kapitel ${player.nr + 1} von ${player.kapitel.length}: „${k.titel}“. `
      + "Fasse mir auf Deutsch kurz zusammen, was bis hierhin wichtig war, ohne vorzugreifen, und nenne 3 Punkte, auf die ich in diesem Kapitel achten soll. Sag ehrlich, wenn du dir bei etwas nicht sicher bist.")].filter(Boolean));
}

async function sichereHoerstand(beimVerlassen = false) {
  if (!player.titel || !player.kapitel.length || !player.beruehrt) return; // nur bereitgelegt zaehlt nicht als gehoert
  player.gesichert = Date.now();
  const id = player.titel.id, werte = {kapitel: player.nr, sekunde: Math.floor(stelle())};
  stand = {...stand, [id]: {...LEER, ...stand[id], ...werte, geaendert: new Date().toISOString()}};
  if (!beimVerlassen && seite === "start") zeichneWeiter();
  try {
    await rufe("/api/stand/" + encodeURIComponent(id),
      {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(werte), keepalive: beimVerlassen});
  } catch (e) { if (!beimVerlassen) melde("Hörstand nicht gespeichert: " + e.message); }
}

/** Das Buch nach diesem in der eigenen Reihe. */
const naechstesBuch = () => { const r = reihe(); return r.slice(r.findIndex(t => t.id === player.titel.id) + 1).find(t => t.hoeren && st(t).gehoert !== "fertig"); };
function starte(q, sekunde, spielen) {
  const k = player.kapitel[q.nr];
  gibFrei(player.quelle);
  Object.assign(player, {quelle: q, nr: q.nr, start: sekunde, naechste: null});
  ton.src = q.url;
  ton.playbackRate = ton.defaultPlaybackRate = Number($("p-tempo").value);
  $("p-kaptext").textContent = `Kapitel ${q.nr + 1} von ${player.kapitel.length} · ${k.titel}`;
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({title: k.titel, artist: player.titel.autor, album: player.titel.titel,
    artwork: [{src: new URL(archivBild(player.titel), location.href).href, ...(player.titel.hoeren.cover && {sizes: "480x480", type: "image/jpeg"})}]});
  zeigeWissen();
  zeigeLauf();
  if (spielen) ton.play().catch(e => { if (e.name !== "AbortError") melde("Tippe im Player auf Start."); });
  // iPhone laedt vor dem Tippen nichts vor; diese Anfrage baut wenigstens die Verbindungen zum Archiv schon auf
  else if (q.url.startsWith("https:")) fetch(q.url, {method: "HEAD"}).catch(() => {});
  // Naechstes Kapitel schon bereitlegen, damit der Wechsel auch bei gesperrtem Bildschirm ohne Wartezeit klappt
  const auftrag = player.auftrag, buch = !player.kapitel[q.nr + 1] && naechstesBuch();
  if (buch) kapitelVon(buch).catch(() => {});
  quelleFuer(q.nr + 1).then(n => { if (auftrag === player.auftrag) player.naechste = n; else gibFrei(n); }).catch(() => {});
}

/** Nach laengerer Pause ein Stueck zurueck, damit man wieder hineinfindet. */
const rueckschritt = seit => { const min = seit ? (Date.now() - seit) / 60000 : 0; return min > 1440 ? 30 : min > 60 ? 20 : min > 5 ? 10 : 0; };

async function ladeKapitel(nr, sekunde = 0, spielen = true) {
  if (!player.kapitel[nr]) return;
  const auftrag = ++player.auftrag;
  if (player.naechste?.nr === nr) return starte(player.naechste, sekunde, spielen);
  gibFrei(player.naechste);
  const q = await quelleFuer(nr);
  if (auftrag === player.auftrag) starte(q, sekunde, spielen); else gibFrei(q);
}

/** Mit spielen = false nur vorbereiten, dann startet der Tipp auf Abspielen ohne Wartezeit. */
async function hoere(t, spielen = true) {
  if (player.titel?.id === t.id && player.kapitel.length) return spielen && spiele();
  const wahl = ++player.wahl;
  // iPhone gibt Ton nur direkt beim Tippen frei; das play() nach dem Laden der Kapitel kaeme sonst zu spaet
  // load() wirft das bereitgelegte Buch weg, sonst liefe es statt des angetippten
  const vorher = player.titel;
  if (spielen && !tonFrei) { player.titel = null; ton.removeAttribute("src"); ton.load(); ton.play().catch(() => {}); }
  try {
    if (player.titel) { ton.pause(); await sichereHoerstand(); }
    if (spielen) melde("Kapitel werden geladen");
    const kapitel = await kapitelVon(t);
    if (wahl !== player.wahl) return;
    if (!kapitel.length) throw new Error("keine Kapitel gefunden");
    gibFrei(player.naechste); // gehoert zum vorigen Buch
    Object.assign(player, {titel: t, kapitel, beruehrt: false, naechste: null});
    $("p-titel").textContent = t.titel;
    $("p-autor").textContent = t.autor;
    $("p-cover").src = $("p-hinter").src = archivBild(t);
    $("player").hidden = false;
    document.body.classList.add("mit-player");
    const s = st(t);
    player.pausiert = s.sekunde ? Date.parse(s.geaendert) || 0 : 0;
    const zuEnde = s.kapitel >= kapitel.length - 1 && s.sekunde > kapitel[kapitel.length - 1].sekunden - 10; // dann von vorn
    await ladeKapitel(zuEnde ? 0 : Math.min(s.kapitel ?? 0, kapitel.length - 1), zuEnde ? 0 : Math.max(0, (s.sekunde ?? 0) - (spielen ? rueckschritt(player.pausiert) : 0)), spielen);
    if (spielen) $("meldung").hidden = true;
  } catch (e) {
    if (wahl === player.wahl && !player.titel && vorher) await hoere(vorher, false);
    if (spielen) melde("Hörbuch nicht geladen: " + e.message);
  }
}

/** Vor dem ersten Laden kennt das Audio-Element keine Stelle, dann merkt sie sich der Player. */
const stelle = () => player.start || ton.currentTime || 0;
const setzeStelle = s => { if (ton.readyState) ton.currentTime = s; else { player.start = s; zeigeLauf(); } };
const springe = s => setzeStelle(Math.max(0, Math.min(ton.duration || player.kapitel[player.nr]?.sekunden || Infinity, stelle() + s)));
const wechsle = schritt => ladeKapitel(player.nr + schritt);
/** Nach einem Netzabbruch ist das Audio-Element tot, dann das Kapitel an derselben Stelle neu laden. */
const spiele = () => {
  if (ton.error) return ladeKapitel(player.nr, player.start || ton.currentTime);
  const zurueck = rueckschritt(player.pausiert);
  player.pausiert = 0;
  if (zurueck && player.start) player.start = Math.max(1, player.start - zurueck); // Kapitel noch nicht geladen
  else if (zurueck) springe(-zurueck);
  return ton.play().catch(e => melde("Start nicht möglich: " + e.message));
};
const spieleOderPausiere = () => ton.paused || ton.error ? spiele() : ton.pause();

function zeigeLauf() {
  const laenge = ton.duration || player.kapitel[player.nr]?.sekunden || 0, jetzt = stelle();
  const danach = player.kapitel.slice(player.nr + 1).reduce((a, k) => a + k.sekunden, 0);
  const rest = Math.round((danach + Math.max(0, laenge - jetzt)) / Number($("p-tempo").value) / 60);
  $("p-lauf").max = String(Math.floor(laenge));
  $("p-lauf").value = String(Math.floor(jetzt));
  $("p-lauf").setAttribute("aria-valuetext", `${uhrzeit(jetzt)} von ${uhrzeit(laenge)}`);
  $("p-jetzt").textContent = zeigeZeit(jetzt);
  $("p-laenge").textContent = zeigeZeit(laenge);
  $("p-rest").textContent = `Noch ${Math.floor(rest / 60)} Std. ${rest % 60} Min. im Buch${$("p-tempo").value === "1" ? "" : ` bei ${$("p-tempo").selectedOptions[0].textContent}`}`;
}

/** Lesezeichen stehen als Zeilen in den Notizen, so wandern sie mit jeder Sicherung mit. */
const lesezeichen = t => [...st(t).notiz.matchAll(/^Lesezeichen: Kapitel (\d+), (\d+):(\d\d):(\d\d)(?: · (.*))?$/gm)]
  .map(([, k, h, m, s, name]) => ({kapitel: k - 1, sekunde: h * 3600 + m * 60 + Number(s), zeit: `${h}:${m}:${s}`, name: name || ""}));

async function springeZu(t, m) {
  if (player.titel?.id !== t.id) await hoere(t);
  if (player.titel?.id === t.id) ladeKapitel(m.kapitel, m.sekunde);
}

function zeigeTasten(an) {
  $("player").classList.toggle("auto", an);
  $("p-auto").setAttribute("aria-pressed", String(an));
}

function zeigeGross(an) {
  if (!an) zeigeTasten(false);
  $("player").classList.toggle("gross", an);
  document.body.classList.toggle("player-gross", an);
  $("p-auf").setAttribute("aria-expanded", String(an));
  $("p-auf").setAttribute("aria-label", an ? "Player verkleinern" : "Player vergrößern");
}

async function setzeLesezeichen() {
  const t = player.titel, notiz = st(t).notiz;
  const zeile = `Lesezeichen: Kapitel ${player.nr + 1}, ${uhrzeit(stelle())} · ${player.kapitel[player.nr].titel}`;
  if (await speichere(t, {notiz: notiz ? `${notiz}\n${zeile}` : zeile})) melde("Lesezeichen gesetzt. Du findest es auf der Buchseite.");
}

/** Laedt das naechste Kapitel 10 Minuten vor Schluss ganz in den Speicher, damit der Wechsel auch im Funkloch und bei gesperrtem Bildschirm klappt. */
async function holeNaechstes() {
  const n = player.naechste;
  if (!n || n.laeuft || n.url.startsWith("blob:") || !((ton.duration - ton.currentTime) / ton.playbackRate < VORLAUF_S)) return;
  n.laeuft = true;
  try {
    const r = await fetch(n.url);
    if (!r.ok) throw new Error(r.status);
    const inhalt = await r.blob();
    if (player.naechste === n) n.url = URL.createObjectURL(inhalt);
  } catch { setTimeout(() => { n.laeuft = false; }, 30000); } // Funkloch: spaeter noch einmal, sonst bleibt Streaming
}

/** Laedt alle Kapitel ins Geraet. Abbruch ist harmlos: vorhandene Kapitel werden beim naechsten Mal uebersprungen. */
async function ladeAufsGeraet(t, zeige) {
  try {
    navigator.storage?.persist?.().catch(() => {}); // Firefox fragt nach, das Laden wartet nicht darauf
    if (navigator.serviceWorker?.controller) kapitelListen.delete(t.id); // noch einmal durch den Service Worker, damit auch die Kapitelliste offline da ist
    const kapitel = await kapitelVon(t), speicher = await caches.open(SPEICHER);
    if (hatText(t)) await holeText(t);
    let bytes = 0;
    for (const [i, k] of kapitel.entries()) {
      zeige(`Lädt ${i + 1} von ${kapitel.length}`);
      let antwort = await speicher.match(k.url);
      if (!antwort) {
        const r = await fetch(k.url);
        if (!r.ok) throw new Error(`Kapitel ${i + 1}: ${r.status}`);
        await speicher.put(k.url, r);
        antwort = await speicher.match(k.url);
      }
      bytes += (await antwort.blob()).size;
    }
    await speichere(t, {geladen: 1, bytes});
    if (player.titel?.id === t.id) { // laeuft gerade: das bereitgelegte naechste Kapitel zeigt sonst weiter ins Netz
      const auftrag = player.auftrag, n = await quelleFuer(player.nr + 1);
      if (auftrag === player.auftrag) { gibFrei(player.naechste); player.naechste = n; } else gibFrei(n);
    }
    melde(`„${t.titel}“ ist geladen und läuft jetzt ohne Internet.`);
    return true;
  } catch (e) {
    const voll = e.name === "QuotaExceededError";
    if (voll) await entferneVomGeraet(t).catch(() => {}); // halbe Buecher belegen sonst unsichtbar Platz
    melde(voll ? "Zu wenig Platz auf dem Gerät. Lösche ein geladenes Buch und versuche es noch einmal." : `Laden unterbrochen: ${e.message}. Beim nächsten Versuch geht es dort weiter.`);
    return false;
  }
}

async function entferneVomGeraet(t) {
  const speicher = await caches.open(SPEICHER);
  for (const k of await kapitelVon(t)) await speicher.delete(k.url);
  return speichere(t, {geladen: 0, bytes: null});
}

ton.addEventListener("loadedmetadata", () => {
  if (player.start && player.start < ton.duration) ton.currentTime = player.start;
  player.start = 0;
  zeigeLauf();
});
ton.addEventListener("timeupdate", () => {
  zeigeLauf();
  if (!ton.paused) holeNaechstes();
  const jetzt = Date.now(), vergangen = ton.paused ? 0 : jetzt - player.takt;
  player.takt = jetzt;
  zaehleHoerzeit(vergangen);
  if (player.schlafRest) { // zaehlt nur gehoerte Zeit, Pausen verbrauchen nichts
    player.schlafRest -= vergangen;
    if (player.schlafRest <= 0) { stelleSchlaf("0"); ton.pause(); } else zeigeSchlaf();
  }
  if (!ton.paused && Date.now() - player.gesichert > SICHERN_ALLE_MS) sichereHoerstand();
});
for (const art of ["play", "pause"]) ton.addEventListener(art, () => {
  $("player").classList.toggle("laeuft", !ton.paused);
  player.pausiert = ton.paused ? Date.now() : 0;
  player.takt = Date.now();
  $("p-start").setAttribute("aria-label", ton.paused ? "Abspielen" : "Pause");
});
ton.addEventListener("playing", () => { tonFrei = player.beruehrt = true; sichereHoerstand(); });
ton.addEventListener("pause", () => { if (!ton.ended) sichereHoerstand(); });
ton.addEventListener("ended", async () => {
  const schlafen = player.schlafKapitel;
  if (schlafen) stelleSchlaf("0");
  if (!player.kapitel[player.nr + 1]) {
    const ende = `„${player.titel.titel}“ ist zu Ende. „Gehört“ setzt du auf der Buchseite.`, buch = !schlafen && naechstesBuch();
    await sichereHoerstand();
    if (buch) await hoere(buch);
    melde(buch && !ton.paused ? `${ende} Jetzt läuft „${buch.titel}“ aus deiner Reihe.` : ende);
    return;
  }
  await ladeKapitel(player.nr + 1, 0, !schlafen);
  sichereHoerstand();
});
// Funkloch: nach 8 Sekunden Stille sagen, was los ist
let stille = 0;
ton.addEventListener("waiting", () => { clearTimeout(stille); stille = setTimeout(() => melde("Kein Netz. Es geht weiter, sobald die Verbindung wieder da ist."), 8000); });
for (const art of ["playing", "pause", "emptied"]) ton.addEventListener(art, () => clearTimeout(stille));
ton.addEventListener("error", () => { if (!ton.src) return; ton.pause(); melde("Dieses Kapitel lässt sich gerade nicht laden. Internet prüfen und dann auf Start tippen."); });

function stelleSchlaf(wert) {
  $("p-schlaf").value = wert;
  player.schlafKapitel = wert === "kapitel";
  player.schlafRest = Number(wert) * 60000 || 0;
  zeigeSchlaf();
}
function zeigeSchlaf() {
  $("p-laenger").hidden = !player.schlafRest;
  const text = `Schläft in ${Math.ceil(player.schlafRest / 60000)} Min. · 15 Min. länger`;
  if ($("p-laenger").textContent !== text) $("p-laenger").textContent = text; // Safari verschluckt einen Tipp, wenn der Text dabei neu geschrieben wird
}
$("p-laenger").addEventListener("click", () => { player.schlafRest += 15 * 60000; zeigeSchlaf(); });

/** Merkt die gehoerte Zeit je Tag, geschrieben wird alle 15 Sekunden. */
let ungezaehlt = 0;
function zaehleHoerzeit(ms) {
  ungezaehlt += ms;
  if (ungezaehlt < SICHERN_ALLE_MS) return;
  const alle = hoerzeit(), tag = tagVon(new Date());
  localStorage.setItem("hoerzeit", JSON.stringify({...alle, [tag]: (alle[tag] || 0) + Math.round(ungezaehlt / 1000)}));
  ungezaehlt = 0;
}

/** Kapitel und Lesezeichen des laufenden Buchs zum Antippen. */
function zeigeInhalt() {
  const d = $("inhalt"), t = player.titel, gehe = (nr, s) => () => { d.close(); ladeKapitel(nr, s); };
  const marken = lesezeichen(t);
  d.replaceChildren(el("div", {}, el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => d.close()}, symbol("zu")),
    el("h2", {id: "i-titel"}, "Kapitel"),
    marken.length > 0 && el("div", {className: "marken"}, ...marken.map(m => el("button", {type: "button", onclick: gehe(m.kapitel, m.sekunde)}, symbol("merken"), `Kapitel ${m.kapitel + 1}, ${zeigeZeit(m.sekunde)}`))),
    el("ol", {className: "kapitelliste"}, ...player.kapitel.map((k, i) => el("li", {}, el("button", {type: "button", className: i < player.nr ? "vorbei" : "", "aria-current": i === player.nr ? "true" : null, onclick: gehe(i, 0)},
      el("span", {}, String(i + 1)), el("strong", {}, k.titel), el("small", {}, zeigeZeit(k.sekunden))))))));
  d.showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => d.querySelector("[aria-current]")?.scrollIntoView({block: "center"}))); // WebKit verwirft das Scrollen direkt nach showModal
}
$("inhalt").addEventListener("click", e => { if (e.target === $("inhalt")) $("inhalt").close(); });
/** Damit Sperrbildschirm, Auto und Kopfhoerer die Stelle kennen. */
function meldeStelle() {
  if (navigator.mediaSession?.setPositionState && Number.isFinite(ton.duration) && ton.duration > 0)
    navigator.mediaSession.setPositionState({duration: ton.duration, position: Math.min(ton.currentTime, ton.duration), playbackRate: ton.playbackRate});
}
for (const art of ["loadedmetadata", "seeked", "ratechange", "play"]) ton.addEventListener(art, meldeStelle);
$("p-schlaf").addEventListener("change", e => stelleSchlaf(e.target.value));
$("p-auf").addEventListener("click", () => zeigeGross(!$("player").classList.contains("gross")));
$("player").addEventListener("keydown", e => { if (e.key === "Escape") zeigeGross(false); });
$("p-start").addEventListener("click", spieleOderPausiere);
$("p-lauf").addEventListener("input", e => { player.beruehrt = true; setzeStelle(Number(e.target.value)); });
$("p-kapitel").addEventListener("click", zeigeInhalt);
$("p-kap-zurueck").addEventListener("click", () => wechsle(-1));
$("p-kap-vor").addEventListener("click", () => wechsle(1));
$("p-zurueck").addEventListener("click", () => springe(-30));
$("p-vor").addEventListener("click", () => springe(30));
$("p-marke").addEventListener("click", setzeLesezeichen);
$("p-auto").addEventListener("click", () => zeigeTasten(!$("player").classList.contains("auto")));
$("p-tempo").value = localStorage.getItem("p-tempo") || "1";
$("p-tempo").addEventListener("change", e => { localStorage.setItem("p-tempo", e.target.value); ton.playbackRate = ton.defaultPlaybackRate = Number(e.target.value); zeigeLauf(); });
// Tastatur am PC: Leertaste Start und Pause, Pfeile 30 Sekunden. In Feldern und auf Knoepfen behalten die Tasten ihren Sinn.
document.addEventListener("keydown", e => {
  if (!player.titel || document.querySelector("dialog[open]") || e.metaKey || e.ctrlKey || e.altKey || e.target.closest("input,select,textarea,button,a,summary")) return;
  const tun = {" ": spieleOderPausiere, ArrowLeft: () => springe(-30), ArrowRight: () => springe(30)}[e.key];
  if (tun) { e.preventDefault(); tun(); }
});
window.addEventListener("pagehide", () => sichereHoerstand(true));
if ("mediaSession" in navigator) for (const [taste, tun] of Object.entries({play: spiele, pause: () => ton.pause(), seekbackward: () => springe(-30),
  seekforward: () => springe(30), previoustrack: () => wechsle(-1), nexttrack: () => wechsle(1), seekto: e => setzeStelle(e.seekTime)}))
  try { navigator.mediaSession.setActionHandler(taste, tun); } catch { /* Taste auf diesem Geraet nicht vorhanden */ }
