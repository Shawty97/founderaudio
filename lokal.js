"use strict";
// Ersetzt den Mac-Server in der eigenstaendigen App: Der persoenliche Stand liegt nur auf diesem Geraet.
// Hier und nicht in index.html: Die Testseite gibt es nur in der Online-Fassung. Aus der App geoeffnet sieht sie denselben Speicher, auch vom Home-Bildschirm
document.querySelector("footer")?.append(Object.assign(document.createElement("a"), {href: "testen.html", textContent: "App testen"}));
const LOKAL_STAND = "founderaudio-stand";
const LOKAL_PRUEFUNG = {
  merkliste: v => v === 0 || v === 1, besitz: v => v === 0 || v === 1, geladen: v => v === 0 || v === 1,
  gehoert: v => ["offen", "laeuft", "fertig"].includes(v), notiz: v => typeof v === "string" && v.length <= 20000,
  ...Object.fromEntries(["geaendert", "stelle_am"].map(f => [f, v => typeof v === "string" && !Number.isNaN(Date.parse(v))])),
  ...Object.fromEntries(["naechstes", "bytes", "kapitel", "sekunde"].map(f => [f, v => v === null || (Number.isSafeInteger(v) && v >= 0)])),
};
const lokalLies = () => liesSpeicher(LOKAL_STAND);
const lokalSchreibe = s => localStorage.setItem(LOKAL_STAND, JSON.stringify(s));

function lokalPruefe(werte) {
  if (!werte || typeof werte !== "object" || !Object.keys(werte).length) throw new Error("Unbekannte oder fehlende Felder");
  for (const [k, v] of Object.entries(werte)) if (!Object.prototype.hasOwnProperty.call(LOKAL_PRUEFUNG, k) || !LOKAL_PRUEFUNG[k](v)) throw new Error(`Ungültiger Wert für ${k}`);
  return werte;
}

/** Gehoerte Sekunden je Tag, je Tag gewinnt der groessere Wert. Ungueltiges und Fehlendes (aeltere App-Version) zaehlt nicht. */
const HOERZEIT_MAX = 90000; // laengster Tag, 25 Stunden bei der Zeitumstellung
function fuehreHoerzeit(a, b) {
  const gut = [a, b].flatMap(h => Object.entries(h ?? {})).filter(([tag, s]) => /^\d{4}-\d{2}-\d{2}$/.test(tag) && Number.isInteger(s) && s >= 0 && s <= HOERZEIT_MAX);
  return Object.fromEntries(gut.sort(([t1, s1], [t2, s2]) => t1 < t2 ? -1 : t1 > t2 ? 1 : s1 - s2)); // der groessere Wert steht zuletzt und gilt
}

/** Ein kurzer Netzaussetzer soll die App nicht leer lassen: bis zu drei Versuche. */
async function lokalDatei(pfad, versuche = 3) {
  const r = await fetch(pfad).catch(() => null);
  if (r?.ok) return r.json();
  if (versuche < 2) throw new Error("Datei nicht erreichbar, bitte Internet prüfen");
  await new Promise(weiter => setTimeout(weiter, 800));
  return lokalDatei(pfad, versuche - 1);
}

/** Aeltere Sicherungen nennen keine Zeit der Hoerstelle. Dann gilt die Stelle, die weiter hinten im Buch liegt. */
function mitStelle(hier, dort, zeit) {
  if (typeof zeit === "string" && !Number.isNaN(Date.parse(zeit))) return [hier, {...dort, stelle_am: zeit}];
  if (hier?.kapitel == null) return [hier, dort];
  const weiter = dort.kapitel != null && (dort.kapitel - hier.kapitel || (dort.sekunde ?? 0) - (hier.sekunde ?? 0)) > 0;
  const {kapitel, sekunde, stelle_am} = weiter ? {...dort, stelle_am: dort.geaendert} : hier, stelle = {kapitel, sekunde, stelle_am};
  return [{...hier, ...stelle}, {...dort, ...stelle}];
}

/** Fuehrt eine Sicherung zusammen, je Buch nach den Regeln des Abgleichs, damit keine Notiz und keine Hoerstelle verloren geht. Geladene Dateien wandern nicht mit. */
function lokalEinlesen(daten) {
  if (daten?.format !== "founderaudio-stand-1" || !daten.stand || typeof daten.stand !== "object") throw new Error("Keine FounderAudio-Sicherung");
  const vorher = lokalLies();
  const neu = Object.fromEntries(Object.entries(daten.stand).map(([id, e]) => {
    lokalPruefe(e);
    if (!e.geaendert) throw new Error(`Zeitangabe fehlt: ${id}`);
    const alt = vorher[id]?.geaendert ? vorher[id] : null, [hier, dort] = mitStelle(alt, e, daten.stellen?.[id]);
    const eins = fuehreBuch({}, hier, dort), wie = b => fuehreBuch({}, b, b);
    return alt && gleich(wie(eins), wie(alt)) ? null : [id, {...LEER, ...eins, geladen: vorher[id]?.geladen ?? 0, bytes: vorher[id]?.bytes ?? null}];
  }).filter(Boolean));
  lokalSchreibe({...vorher, ...neu});
  if (daten.karten && typeof daten.karten === "object") { // Merkfragen: je Karte gewinnt die hoehere Stufe
    const da = JSON.parse(localStorage.getItem(KARTEN) || "{}");
    const gut = Object.entries(daten.karten).filter(([id, k]) => /^\d+-\d+$/.test(id) && Number.isInteger(k?.stufe) && Number.isFinite(k.faellig) && k.stufe > (da[id]?.stufe ?? -2));
    localStorage.setItem(KARTEN, JSON.stringify({...da, ...Object.fromEntries(gut.map(([id, k]) => [id, {stufe: Math.min(k.stufe, PAUSEN.length - 1), faellig: k.faellig}]))}));
  }
  localStorage.setItem("hoerzeit", JSON.stringify(fuehreHoerzeit(hoerzeit(), daten.hoerzeit)));
  return {uebernommen: Object.keys(neu).length, unveraendert: Object.keys(daten.stand).length - Object.keys(neu).length};
}

async function lokal(pfad, {method = "GET", body} = {}) {
  if (pfad === "/api/daten") {
    const [frei, vomAutor] = await Promise.all([lokalDatei("daten.json"), lokalDatei("autoren.json")]);
    autoren = vomAutor;
    return {katalog: [...frei, ...weitereBuecher()], stand: lokalLies()};
  }
  if (pfad.startsWith("/api/kapitel/")) {
    const id = decodeURIComponent(pfad.slice("/api/kapitel/".length));
    const eigenes = [...autoren.buecher, ...eigeneLies()].find(e => e.id === id);
    if (eigenes) return eigenes.kapitel;
    return lokalDatei(`kapitel/${katalog.find(t => t.id === id).hoeren.librivox}.json`);
  }
  if (pfad.startsWith("/api/stand/") && method === "PUT") {
    const id = decodeURIComponent(pfad.slice("/api/stand/".length)), alles = lokalLies();
    const werte = lokalPruefe(JSON.parse(body)), jetzt = new Date().toISOString();
    const neu = {...LEER, ...alles[id], ...werte, ...("kapitel" in werte ? {stelle_am: jetzt} : {}), geaendert: jetzt};
    lokalSchreibe({...alles, [id]: neu});
    dispatchEvent(new Event("standneu"));
    return neu;
  }
  if (pfad === "/api/sicherung") return method === "POST" ? lokalEinlesen(JSON.parse(body))
    : {format: "founderaudio-stand-1", erstellt: new Date().toISOString(), karten: kartenStand(), hoerzeit: fuehreHoerzeit(hoerzeit()), // stelle_am braucht nur der Abgleich
      stand: Object.fromEntries(Object.entries(lokalLies()).map(([id, {stelle_am, ...e}]) => [id, e])),
      stellen: Object.fromEntries(Object.entries(lokalLies()).filter(([, e]) => e.stelle_am).map(([id, e]) => [id, e.stelle_am]))};
  throw new Error("Nicht gefunden");
}

const GESICHERT = "founderaudio-gesichert", SPAETER = "founderaudio-spaeter", TAG_MS = 86400000;
function merkeSicherung() {
  localStorage.setItem(GESICHERT, String(Date.now()));
  zeichneSichern();
}

/** Faellig 7 Tage nach der letzten Sicherung, wenn es Neues gibt. Beim ersten Mal einen Tag, nachdem der erste Eintrag auffaellt. */
function sicherungFaellig(jetzt = Date.now()) {
  const zeiten = Object.values(lokalLies()).map(e => Date.parse(e.geaendert)).filter(Number.isFinite), letzte = Number(localStorage.getItem(GESICHERT));
  if (!zeiten.length) return false;
  if (!letzte && !localStorage.getItem(SPAETER)) localStorage.setItem(SPAETER, String(jetzt + TAG_MS));
  if (jetzt < Number(localStorage.getItem(SPAETER))) return false;
  return !letzte || (jetzt - letzte > 7 * TAG_MS && Math.max(...zeiten) > letzte);
}

function zeichneSichern() {
  $("sichern").replaceChildren(...(sicherungFaellig() ? [el("section", {className: "karte"}, el("h2", {}, "Sichere deinen Stand"),
    el("p", {}, "Hörstand, Notizen und Vorhaben liegen nur auf diesem Gerät. " + (navigator.maxTouchPoints > 1 && navigator.standalone !== undefined ? "Tippe auf „Jetzt sichern“, dann auf „In Dateien sichern“ und wähle iCloud Drive." : "„Jetzt sichern“ speichert sie als Datei.")),
    el("div", {className: "urteil"}, el("button", {type: "button", onclick: () => { localStorage.setItem(SPAETER, String(Date.now() + 3 * TAG_MS)); zeichneSichern(); }}, "In 3 Tagen"),
      el("a", {href: "/api/sicherung", className: "knopf"}, "Jetzt sichern")))] : []));
}
if (!/firefox/i.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {}); // bittet das Geraet, den Stand nicht von selbst zu loeschen

document.addEventListener("click", async e => {
  if (!e.target.closest?.('a[href="/api/sicherung"]')) return;
  e.preventDefault();
  const datei = new File([JSON.stringify(await lokal("/api/sicherung"))], `FounderAudio-Sicherung-${new Date().toISOString().slice(0, 10)}.json`, {type: "application/json"});
  if (navigator.canShare?.({files: [datei]})) {
    try { await navigator.share({files: [datei]}); return merkeSicherung(); } catch (f) {
      if (f.name === "AbortError") return;
      if (f.name !== "NotAllowedError") return melde("Nicht gesichert: " + f.message);
    } // Teilen verboten, etwa weil Android diese Dateiart nicht teilt: dann als Download
  }
  const url = URL.createObjectURL(datei);
  Object.assign(document.createElement("a"), {href: url, download: datei.name}).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  merkeSicherung();
});
if ("serviceWorker" in navigator) {
  let umgeschaltet = false, getippt = false;
  const erstbesuch = !navigator.serviceWorker.controller; // dann ist alles frisch, Umschalten wuerde nur neu laden
  document.addEventListener("pointerdown", () => { getippt = true; }, true);
  // nie beim Hoeren, Schreiben oder Tippen stoeren, sonst springt die App mittendrin auf Start
  const frei = () => !erstbesuch && !getippt && $("ton").paused && !laden.size && !nimmtAuf && !$("detail").open && !document.activeElement?.matches("input, textarea");
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (umgeschaltet) location.reload(); });
  navigator.serviceWorker.register("sw.js").then(async reg => {
    const pruefen = () => {
      if (!reg.waiting || !navigator.serviceWorker.controller || !frei()) return;
      umgeschaltet = true;
      reg.waiting.postMessage("umschalten");
    };
    await bereit; // erst wenn alle Skripte dieser Version laufen
    reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", pruefen));
    reg.installing?.addEventListener("statechange", pruefen);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { getippt = false; pruefen(); reg.update().catch(() => {}); } });
    pruefen();
    setInterval(pruefen, 2000); // "installed" kommt manchmal, bevor reg.waiting gesetzt ist, dann bliebe die neue Version liegen
  }).catch(() => {});
}

// Zweiter Tab am PC: dessen Aenderungen uebernehmen, sonst ueberschreiben sich beide
addEventListener("storage", e => {
  if (e.key !== LOKAL_STAND) return;
  stand = lokalLies();
  zeichne();
  if (ton.paused && player.titel) { const t = player.titel; player.titel = null; hoere(t, false); }
});
