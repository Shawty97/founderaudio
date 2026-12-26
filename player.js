"use strict";
// Spielt ganze Gratis-Hoerbuecher vom Internet Archive, geladene Buecher aus dem Speicher des Geraets.
const SICHERN_ALLE_MS = 5000;
const SPEICHER = "buecher";
const VORLAUF_S = 600;
const RUECKWEG_S = 30;
const SATZ_MAX = 160;
const player = {titel: null, kapitel: [], nr: 0, wahl: 0, start: 0, gesichert: 0, auftrag: 0, quelle: null, naechste: null, schlafRest: 0, takt: 0, schlafKapitel: false, pausiert: 0, beruehrt: false, fortgesetzt: false};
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
    hatText(t) ? el("button", {type: "button", onclick: frageZurStelle}, symbol("funke"), "Claude fragen") : kiLink("Claude fragen", `Ich höre „${t.titel}“ von ${t.autor} und bin bei Kapitel ${player.nr + 1} von ${player.kapitel.length}: „${k.titel}“. `
      + "Fasse mir auf Deutsch kurz zusammen, was bis hierhin wichtig war, ohne vorzugreifen, und nenne 3 Punkte, auf die ich in diesem Kapitel achten soll. Sag ehrlich, wenn du dir bei etwas nicht sicher bist.")].filter(Boolean));
}

async function sichereHoerstand(beimVerlassen = false) {
  if (!player.titel || !player.kapitel.length || !player.beruehrt) return; // nur bereitgelegt zaehlt nicht als gehoert
  const id = player.titel.id, werte = {kapitel: player.nr, sekunde: Math.floor(stelle())}, marke = [id, werte.kapitel, werte.sekunde].join(" ");
  if (beimVerlassen && marke === player.marke) return; // sonst bekommt eine alte Stelle eine neue Zeit und gewinnt beim Abgleich gegen das andere Geraet
  Object.assign(player, {gesichert: Date.now(), fortgesetzt: false});
  const jetzt = new Date().toISOString();
  stand = {...stand, [id]: {...LEER, ...stand[id], ...werte, stelle_am: jetzt, geaendert: jetzt}};
  if (!beimVerlassen && seite === "start") zeichneWeiter();
  try {
    await rufe("/api/stand/" + encodeURIComponent(id),
      {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(werte), keepalive: beimVerlassen});
    player.marke = marke;
  } catch (e) { if (!beimVerlassen) melde("Hörstand nicht gespeichert: " + e.message); }
}

/** Jedes Buch behaelt sein Tempo, ein neues startet mit dem zuletzt gewaehlten. */
const tempi = () => JSON.parse(localStorage.getItem("p-tempi") || "{}");
const stelleTempo = t => { $("p-tempo").value = tempi()[t.id] || localStorage.getItem("p-tempo") || "1"; };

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
  if (spielen) ton.play().catch(e => { if (e.name === "NotAllowedError") melde("Tippe im Player auf Start."); }); // Ladefehler meldet das error-Ereignis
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
    stelleTempo(t);
    vergissRueckweg();
    $("p-titel").textContent = t.titel;
    $("p-autor").textContent = t.autor;
    $("p-cover").src = $("p-hinter").src = archivBild(t);
    $("player").hidden = false;
    document.body.classList.add("mit-player");
    const s = st(t);
    player.pausiert = s.sekunde ? Date.parse(s.geaendert) || 0 : 0;
    const dauer = kapitel[kapitel.length - 1].sekunden; // 0 heisst: LibriVox nennt keine Laenge
    const zuEnde = s.kapitel >= kapitel.length - 1 && dauer > 0 && s.sekunde > dauer - 10; // dann von vorn
    await ladeKapitel(zuEnde ? 0 : Math.min(s.kapitel ?? 0, kapitel.length - 1), zuEnde ? 0 : Math.max(0, (s.sekunde ?? 0) - (spielen ? rueckschritt(player.pausiert) : 0)), spielen);
    if (spielen) $("meldung").hidden = true;
  } catch (e) {
    if (wahl === player.wahl && !player.titel && vorher) await hoere(vorher, false);
    if (spielen) melde("Hörbuch nicht geladen: " + e.message);
  }
}

/** Vor dem ersten Laden kennt das Audio-Element keine Stelle, dann merkt sie sich der Player. */
const stelle = () => player.start || ton.currentTime || 0;
let sprungZeit = 0;
const setzeStelle = s => {
  if (ton.readyState) ton.currentTime = s; else { player.start = s; zeigeLauf(); }
  clearTimeout(sprungZeit); // beim Hoeren sichert der Takt, in der Pause sonst niemand
  if (ton.paused) sprungZeit = setTimeout(() => { if (ton.paused) sichereHoerstand(); }, 400);
};
const springe = s => setzeStelle(Math.max(0, Math.min(ton.duration || player.kapitel[player.nr]?.sekunden || Infinity, stelle() + s)));
const wechsle = schritt => { if (player.kapitel[player.nr + schritt]) merkeRueckweg(); return ladeKapitel(player.nr + schritt); };

/** Nach einem grossen Sprung fuehrt ein Knopf 30 Sekunden lang an die alte Stelle zurueck. */
let rueckweg = null, rueckwegUhr = 0;
function vergissRueckweg() { clearTimeout(rueckwegUhr); rueckweg = null; $("p-rueckweg").hidden = true; }
function merkeRueckweg(von = {nr: player.nr, sekunde: Math.floor(stelle())}) {
  vergissRueckweg();
  if (!player.beruehrt || (!von.nr && von.sekunde < RUECKWEG_S)) return; // am Anfang des Buchs gibt es nichts zu verlieren
  rueckweg = von;
  $("p-rueckweg").textContent = `Zurück zu Kapitel ${von.nr + 1}, ${zeigeZeit(von.sekunde)}`;
  $("p-rueckweg").hidden = false;
  rueckwegUhr = setTimeout(vergissRueckweg, RUECKWEG_S * 1000);
}
$("p-rueckweg").addEventListener("click", () => {
  const ziel = rueckweg;
  vergissRueckweg();
  if (ziel) ladeKapitel(ziel.nr, ziel.sekunde, !ton.paused);
});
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
  const davor = player.kapitel.slice(0, player.nr).reduce((a, k) => a + k.sekunden, 0), prozent = Math.floor(100 * (davor + jetzt) / (davor + laenge + danach || 1));
  $("p-rest").textContent = `${prozent} % · Noch ${Math.floor(rest / 60)} Std. ${rest % 60} Min. im Buch${$("p-tempo").value === "1" ? "" : ` bei ${$("p-tempo").selectedOptions[0].textContent}`}`;
}

/** Lesezeichen stehen als Zeilen in den Notizen, so wandern sie mit jeder Sicherung mit. */
const lesezeichen = t => [...st(t).notiz.matchAll(/^Lesezeichen: Kapitel (\d+), (\d+):(\d\d):(\d\d)(?: · (.*))?$/gm)]
  .map(([zeile, k, h, m, s, name]) => ({zeile, kapitel: k - 1, sekunde: h * 3600 + m * 60 + Number(s), zeit: `${h}:${m}:${s}`, name: name || ""}));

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
  const t = player.titel, nr = player.nr, jetzt = stelle();
  const satz = hatText(t) ? (await gehoerteSaetze(t, nr, jetzt, 1).catch(() => []))[0] : null;
  const zeile = `Lesezeichen: Kapitel ${nr + 1}, ${uhrzeit(jetzt)} · ${satz ? `“${satz.length > SATZ_MAX ? satz.slice(0, SATZ_MAX) + "…" : satz}”` : player.kapitel[nr].titel}`;
  const notiz = st(t).notiz; // erst jetzt lesen, das Warten auf den Text koennte sie veraltet haben
  if (await speichere(t, {notiz: notiz ? `${notiz}\n${zeile}` : zeile})) melde("Lesezeichen gesetzt. Notiz dazu und Löschen unter „Alle Kapitel“.");
}

/** Tauscht genau eine Notizzeile aus, mit null verschwindet sie. */
async function tauscheZeile(t, alt, neu) {
  const zeilen = st(t).notiz.split("\n"), i = zeilen.indexOf(alt);
  if (i < 0) return false;
  return speichere(t, {notiz: [...zeilen.slice(0, i), ...(neu === null ? [] : [neu]), ...zeilen.slice(i + 1)].join("\n")});
}

/** Ein Lesezeichen in der Kapitelliste: hinspringen, benennen, loeschen. */
function lesezeichenZeile(t, m, gehe) {
  let zeile = m.zeile;
  const kopf = `Lesezeichen: Kapitel ${m.kapitel + 1}, ${m.zeit}`;
  const name = el("input", {type: "text", value: m.name, maxLength: 300, placeholder: "Notiz", "aria-label": `Notiz zu Kapitel ${m.kapitel + 1}, ${zeigeZeit(m.sekunde)}`, onchange: async () => {
    const neu = name.value.trim() ? `${kopf} · ${name.value.trim()}` : kopf;
    if (await tauscheZeile(t, zeile, neu)) zeile = neu; else melde("Notiz nicht gespeichert.");
  }});
  const reihe = el("div", {className: "marke"}, el("button", {type: "button", onclick: gehe}, symbol("merken"), `Kapitel ${m.kapitel + 1}, ${zeigeZeit(m.sekunde)}`),
    el("button", {type: "button", className: "weg", "aria-label": `Lesezeichen Kapitel ${m.kapitel + 1}, ${zeigeZeit(m.sekunde)} löschen`, onclick: async () => { if (await tauscheZeile(t, zeile, null)) reihe.remove(); }}, symbol("zu")), name);
  return reihe;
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
async function ladeAufsGeraet(t, zeige, signal) {
  try {
    navigator.storage?.persist?.().catch(() => {}); // Firefox fragt nach, das Laden wartet nicht darauf
    if (navigator.serviceWorker?.controller) kapitelListen.delete(t.id); // noch einmal durch den Service Worker, damit auch die Kapitelliste offline da ist
    const kapitel = await kapitelVon(t), speicher = await caches.open(SPEICHER);
    if (hatText(t)) await holeText(t);
    let bytes = 0;
    for (const [i, k] of kapitel.entries()) {
      signal?.throwIfAborted?.();
      zeige(`Lädt ${i + 1} von ${kapitel.length}`);
      let antwort = await speicher.match(k.url);
      if (!antwort) {
        const r = await fetch(k.url, {signal});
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
    if (e.name === "AbortError") { melde("Laden angehalten. Beim nächsten Mal geht es dort weiter."); return false; }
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
  // Im Funkloch laeuft die Uhr weiter, der Ton nicht. Nach einem Sprung laeuft der Ton voraus. Der kleinere Wert ist die gehoerte Zeit
  const jetzt = Date.now(), gelaufen = Math.max(0, ton.currentTime - player.taktStelle) * 1000 / ton.playbackRate;
  const vergangen = ton.paused ? 0 : Math.min(jetzt - player.takt, gelaufen);
  Object.assign(player, {takt: jetzt, taktStelle: ton.currentTime});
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
  Object.assign(player, {takt: Date.now(), taktStelle: ton.currentTime});
  $("p-start").setAttribute("aria-label", ton.paused ? "Abspielen" : "Pause");
});
ton.addEventListener("play", () => { player.fortgesetzt = player.will = true; });
ton.addEventListener("pause", () => { if (!ton.error) player.will = false; }); // Pause durch Ladefehler ist kein Wunsch
ton.addEventListener("playing", () => {
  tonFrei = player.beruehrt = true;
  if (!player.titel) return;
  const s = st(player.titel);
  if (s.gehoert === "fertig") speichere(player.titel, {gehoert: "laeuft"}); // wieder angefangen, sonst fehlt es unter Weiterhoeren
  // Nur fortgesetzt: noch nicht neu merken. Meldet der Abgleich gleich eine neuere Stelle vom anderen Geraet, gilt die.
  if (player.fortgesetzt && s.kapitel === player.nr && Math.abs(stelle() - s.sekunde) < 60) player.gesichert = Date.now();
  else sichereHoerstand();
});
ton.addEventListener("pause", () => { if (!ton.ended) sichereHoerstand(); });
ton.addEventListener("ended", async () => {
  const schlafen = player.schlafKapitel;
  if (schlafen) stelleSchlaf("0");
  if (!player.kapitel[player.nr + 1]) {
    const fertig = player.titel, buch = !schlafen && naechstesBuch();
    await sichereHoerstand();
    if (buch) await hoere(buch);
    zeigeEnde(fertig, buch && !ton.paused ? buch : null);
    return;
  }
  await ladeKapitel(player.nr + 1, 0, !schlafen);
  sichereHoerstand();
});

/** Karte am Buchende. "Gehoert" setzt nur ein Tipp, nie die App von selbst. */
function zeigeEnde(t, laeuft) {
  const d = $("ende"), w = wissen(t), zu = tun => () => { d.close(); tun?.(); };
  const danach = laeuft ? [] : aehnliche(t, 12).filter(x => x.hoeren && st(x).gehoert !== "fertig").slice(0, 4);
  const haken = el("button", {type: "button", className: "hoeren breit", onclick: async () => {
    if (await speichere(t, {gehoert: "fertig", naechstes: null})) { haken.disabled = true; haken.textContent = "Als gehört markiert"; }
  }}, "Als gehört markieren");
  d.replaceChildren(el("div", {}, el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: zu()}, symbol("zu")),
    el("p", {className: "leise"}, "Zu Ende gehört"), el("h2", {id: "e-titel", tabIndex: -1, autofocus: true}, t.titel), el("p", {className: "leise"}, t.autor),
    laeuft && el("p", {}, `Jetzt läuft „${laeuft.titel}“ aus deiner Reihe.`), haken,
    w && el("div", {}, el("h3", {}, "Das nimmst du mit"), el("ul", {}, ...w.buch.kernideen.map(x => el("li", {}, x))),
      el("button", {type: "button", className: "breit", onclick: zu(() => oeffne(t))}, symbol("idee"), "Vorhaben und Merkfragen ansehen")),
    danach.length > 0 && regal("Das passt danach", danach.map(x => kachel(x, zu(() => oeffne(x)))))));
  if (!document.querySelector("dialog[open]")) d.showModal(); else melde(`„${t.titel}“ ist zu Ende. „Gehört“ setzt du auf der Buchseite.`);
}

// Funkloch: nach 8 Sekunden Stille sagen, was los ist
let stille = 0;
ton.addEventListener("waiting", () => { clearTimeout(stille); stille = setTimeout(() => melde("Kein Netz. Es geht weiter, sobald die Verbindung wieder da ist."), 8000); });
for (const art of ["playing", "pause", "emptied"]) ton.addEventListener(art, () => clearTimeout(stille));
/** Ladefehler: Fehlt die Datei beim Anbieter, hilft nur das naechste Kapitel. Sonst fehlt das Netz, dann von selbst weiter, sobald es wieder da ist. */
const WARTE_HOECHSTENS_MS = 10 * 60000, NEU_VERSUCHEN_MS = 10000;
let wartetSeit = 0, versuch = 0, wartetAuf = "";
const vergissWarten = () => { clearTimeout(versuch); wartetSeit = 0; };
function versucheWeiter() {
  if (!wartetSeit) return;
  if (ton.src !== wartetAuf || !ton.paused || Date.now() - wartetSeit > WARTE_HOECHSTENS_MS) return vergissWarten(); // anderes Kapitel gewaehlt, oder der Ton ueberrascht nur noch
  ladeKapitel(player.nr, stelle());
}
ton.addEventListener("error", async () => {
  if (!ton.src || !player.titel) return;
  const url = ton.src, wollte = player.will; // ton.paused taugt nicht: Chrome pausiert vor diesem Ereignis
  ton.pause();
  const fehlt = url.startsWith("https:") && await fetch(url, {method: "HEAD"}).then(r => r.status === 404 || r.status === 403 || r.status === 410, () => false);
  if (ton.src !== url) return; // inzwischen laeuft etwas anderes
  if (fehlt) {
    vergissWarten();
    $("p-kaptext").textContent = `Kapitel ${player.nr + 1} fehlt beim Anbieter`;
    return melde(player.kapitel[player.nr + 1] ? "Dieses Kapitel fehlt gerade beim Anbieter. Tippe auf „Nächstes Kapitel“." : "Dieses Kapitel fehlt gerade beim Anbieter.");
  }
  $("p-kaptext").textContent = "Kein Netz. Geht von selbst weiter.";
  if (!wollte) return;
  if (!wartetSeit) melde("Kein Netz. Es geht weiter, sobald die Verbindung wieder da ist.");
  wartetSeit ||= Date.now();
  wartetAuf = url;
  clearTimeout(versuch);
  versuch = setTimeout(versucheWeiter, NEU_VERSUCHEN_MS); // iOS meldet "online" nicht immer
});
addEventListener("online", versucheWeiter);
ton.addEventListener("playing", vergissWarten);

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
  try { localStorage.setItem("hoerzeit", JSON.stringify({...alle, [tag]: (alle[tag] || 0) + Math.round(ungezaehlt / 1000)})); }
  catch { return; } // Speicher voll: spaeter erneut, Schlaf-Timer und Hoerstand laufen weiter
  ungezaehlt = 0;
}

/** Kapitel und Lesezeichen des laufenden Buchs zum Antippen. */
function zeigeInhalt() {
  const d = $("inhalt"), t = player.titel, gehe = (nr, s) => () => { d.close(); merkeRueckweg(); ladeKapitel(nr, s); };
  const marken = lesezeichen(t);
  d.replaceChildren(el("div", {}, el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => d.close()}, symbol("zu")),
    el("h2", {id: "i-titel"}, "Kapitel"),
    marken.length > 0 && el("div", {className: "marken"}, ...marken.map(m => lesezeichenZeile(t, m, gehe(m.kapitel, m.sekunde)))),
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
let ziehtVon = null; // Stelle vor dem Ziehen
$("p-lauf").addEventListener("input", e => {
  ziehtVon ??= {nr: player.nr, sekunde: Math.floor(stelle())};
  setzeStelle(Number(e.target.value));
});
$("p-lauf").addEventListener("change", e => {
  if (ziehtVon && Math.abs(Number(e.target.value) - ziehtVon.sekunde) > RUECKWEG_S) merkeRueckweg(ziehtVon);
  ziehtVon = null;
  player.beruehrt = true;
  if (ton.paused) sichereHoerstand();
});
$("p-kapitel").addEventListener("click", zeigeInhalt);
$("p-kap-zurueck").addEventListener("click", () => wechsle(-1));
$("p-kap-vor").addEventListener("click", () => wechsle(1));
const sprung = () => Number($("p-sprung").value);
function zeigeSprung() {
  for (const [knopf, bild, wort] of [["p-zurueck", "i-rueck30", "zurück"], ["p-vor", "i-vor30", "vor"]]) {
    $(knopf).setAttribute("aria-label", `${sprung()} Sekunden ${wort}`);
    $(bild).querySelector("text").textContent = String(sprung());
  }
}
$("p-sprung").value = localStorage.getItem("p-sprung") || "30";
zeigeSprung();
$("p-sprung").addEventListener("change", e => { localStorage.setItem("p-sprung", e.target.value); zeigeSprung(); });
$("p-zurueck").addEventListener("click", () => springe(-sprung()));
$("p-vor").addEventListener("click", () => springe(sprung()));

// Grosse Tasten: auf der freien Flaeche blind bedienen. Tippen startet, seitlich wischen springt, hoch wischen setzt ein Lesezeichen.
let wischt = null;
const WISCH_WEG = 40;
$("p-wisch").addEventListener("pointerdown", e => { wischt = {x: e.clientX, y: e.clientY}; $("p-wisch").setPointerCapture(e.pointerId); });
$("p-wisch").addEventListener("pointercancel", () => { wischt = null; });
$("p-wisch").addEventListener("pointerup", e => {
  if (!wischt) return;
  const x = e.clientX - wischt.x, y = e.clientY - wischt.y;
  wischt = null;
  if (Math.max(Math.abs(x), Math.abs(y)) < WISCH_WEG) return spieleOderPausiere();
  if (Math.abs(x) > Math.abs(y)) springe(x > 0 ? sprung() : -sprung());
  else if (y < 0) setzeLesezeichen();
});
$("p-marke").addEventListener("click", setzeLesezeichen);
$("p-auto").addEventListener("click", () => zeigeTasten(!$("player").classList.contains("auto")));
$("p-tempo").value = localStorage.getItem("p-tempo") || "1";
$("p-tempo").addEventListener("change", e => {
  localStorage.setItem("p-tempo", e.target.value);
  if (player.titel) localStorage.setItem("p-tempi", JSON.stringify({...tempi(), [player.titel.id]: e.target.value}));
  ton.playbackRate = ton.defaultPlaybackRate = Number(e.target.value);
  zeigeLauf();
});
// Tastatur am PC: Leertaste Start und Pause, Pfeile springen. In Feldern und auf Knoepfen behalten die Tasten ihren Sinn.
document.addEventListener("keydown", e => {
  if (!player.titel || document.querySelector("dialog[open]") || e.metaKey || e.ctrlKey || e.altKey || e.target.closest("input,select,textarea,button,a,summary")) return;
  const tun = {" ": spieleOderPausiere, ArrowLeft: () => springe(-sprung()), ArrowRight: () => springe(sprung())}[e.key];
  if (tun) { e.preventDefault(); tun(); }
});
window.addEventListener("pagehide", () => sichereHoerstand(true));
// Wischt man die App auf dem iPhone weg, kommt oft kein pagehide. Pausiert ist die Stelle schon gesichert.
document.addEventListener("visibilitychange", () => { if (document.hidden && !ton.paused) sichereHoerstand(true); });
if ("mediaSession" in navigator) for (const [taste, tun] of Object.entries({play: spiele, pause: () => ton.pause(), seekbackward: () => springe(-sprung()),
  seekforward: () => springe(sprung()), previoustrack: () => wechsle(-1), nexttrack: () => wechsle(1), seekto: e => setzeStelle(e.seekTime)}))
  try { navigator.mediaSession.setActionHandler(taste, tun); } catch { /* Taste auf diesem Geraet nicht vorhanden */ }
