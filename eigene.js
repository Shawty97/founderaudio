"use strict";
// Eigene Hoerbuecher: Dateien ohne Kopierschutz aus dem Geraet. Der Ton liegt wie geladene Buecher in SPEICHER und verlaesst das Geraet nie.
const EIGENE = "founderaudio-eigene";
const eigeneLies = () => JSON.parse(localStorage.getItem(EIGENE) || "[]");
const eigeneSchreibe = liste => localStorage.setItem(EIGENE, JSON.stringify(liste));
const TONARTEN = {mp3: "audio/mpeg", m4b: "audio/mp4", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav"};
const endung = name => name.split(".").pop().toLowerCase();

/** Gleicher Titel und Autor ergeben auf jedem Geraet dieselbe ID, damit der Abgleich die Hoerstelle findet. */
const eigeneId = (titel, autor) => "eigen-" + `${titel} ${autor}`.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

/** Schlichtes Cover aus Titel und Autor. */
function eigenesCover(titel, autor) {
  const sauber = x => x.replace(/[<>&"']/g, "");
  const zeilen = sauber(titel).split(/\s+/).reduce((z, w) => ((z[z.length - 1] + " " + w).trim().length > 14 ? [...z, w] : [...z.slice(0, -1), (z[z.length - 1] + " " + w).trim()]), [""]).filter(Boolean).slice(0, 5);
  return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 480" width="480" height="480"><rect width="480" height="480" fill="#1d3a33"/><g fill="#f3ead8" font-family="Georgia,serif" font-weight="bold" font-size="46">${
    zeilen.map((z, i) => `<text x="36" y="${90 + i * 58}">${z.slice(0, 18)}</text>`).join("")}</g><text x="36" y="440" fill="#e5b95c" font-family="Georgia,serif" font-size="26">${sauber(autor).slice(0, 30)}</text></svg>`);
}

const eigenesBuch = e => ({id: e.id, titel: e.titel, autor: e.autor, kategorie: "Eigene Hörbücher", frage: "", jahr: null, rang: 0, ausgaben: [], hoerbuch: "gratis",
  stunden: e.kapitel.reduce((a, k) => a + k.sekunden, 0) / 3600, hoeren: {eigen: true, platz: null, kapitel: e.kapitel.length, abrufe: 0, cover: eigenesCover(e.titel, e.autor)}});

/** Hoerbuecher, die der Autor selbst gratis anbietet, und das Regal mit den 12 Buechern (data/autoren.json). */
let autoren = {buecher: [], regal: []};
const autorenBuch = b => ({id: b.id, titel: b.titel, autor: b.autor, kategorie: "Unternehmertum und Unternehmensaufbau", frage: "", jahr: b.jahr, rang: 0, ausgaben: [], hoerbuch: "gratis",
  stunden: b.kapitel.reduce((a, k) => a + k.sekunden, 0) / 3600, hoeren: {seite: b.seite, kbit: 130, platz: null, kapitel: b.kapitel.length, abrufe: 0, cover: eigenesCover(b.titel, b.autor)}});

function zeigeZwoelf() {
  $("zwoelf")?.remove();
  const d = el("dialog", {id: "zwoelf"}), im = r => katalog.find(t => t.id === eigeneId(r.titel, r.autor)) || katalog.find(t => t.hoeren?.seite && t.titel === r.titel);
  const zeile12 = r => {
    const t = im(r), wahl = tonWahl(f => { d.close(); zeigeEigenes(f, r); });
    return el("li", {}, el("strong", {}, r.titel), el("span", {className: "leise"}, r.autor), el("div", {className: "knoepfe"}, ...(t
      ? [el("button", {type: "button", className: "hoeren", onclick: () => { d.close(); hoere(t); }}, symbol("spiel"), "Hören"), el("button", {type: "button", onclick: () => { d.close(); oeffne(t); }}, "Zum Buch")]
      : [el("label", {className: "datei"}, "Datei hinzufügen", wahl), r.link ? link(r.link, "Hörbuch bei Apple") : el("span", {className: "leise"}, "Kein Hörbuch gefunden")])));
  };
  const da = autoren.regal.filter(im).length;
  d.append(el("div", {className: "abgleich"}, el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => d.close()}, symbol("zu")), el("h2", {}, "Das 12er-Regal"),
    el("p", {className: "leise"}, `${da} von ${autoren.regal.length} hier hörbar. Für die anderen war keine legale Gratis-Fassung zu finden. Hast du ein Hörbuch als MP3 oder M4B ohne Kopierschutz, füge es hinzu, dann läuft es hier. Käufe bei Apple oder Audible sind geschützt und laufen nur dort.`),
    el("ul", {className: "zwoelf"}, ...[...autoren.regal].sort((a, b) => !!im(b) - !!im(a)).map(zeile12))));
  d.onclose = () => { if (location.hash === "#zwoelf") history.replaceState(null, "", location.pathname + location.search); d.remove(); };
  document.body.append(d);
  d.showModal();
}

/** Laenge einer Datei, 0 wenn der Browser sie nicht nennt. Wirft, wenn er sie nicht abspielen kann. */
const tonLaenge = datei => new Promise((gut, schlecht) => {
  const a = new Audio(), url = URL.createObjectURL(datei), uhr = setTimeout(() => ende(() => gut(0)), 15000);
  const ende = tun => { clearTimeout(uhr); a.onloadedmetadata = a.onerror = null; a.removeAttribute("src"); URL.revokeObjectURL(url); tun(); };
  a.preload = "metadata";
  a.onloadedmetadata = () => { const s = Number.isFinite(a.duration) ? Math.round(a.duration) : 0; ende(() => gut(s)); };
  a.onerror = () => ende(() => schlecht(new Error(`„${datei.name}“ lässt sich nicht abspielen. Dateien mit Kopierschutz gehen nicht.`)));
  a.src = url;
});

async function nimmEigenes(dateien, titel, autor, zeige) {
  const id = eigeneId(titel, autor), stapel = `/eigen/${id}/${Date.now()}/`, speicher = await caches.open(SPEICHER), kapitel = [];
  let bytes = 0;
  if (eigeneLies().some(e => e.id === id)) throw new Error("Dieses Buch ist schon da. Lösche es zuerst, wenn du es ersetzen willst.");
  navigator.storage?.persist?.().catch(() => {});
  try {
    for (const [i, datei] of dateien.entries()) {
      zeige(`Übernimmt ${i + 1} von ${dateien.length}`);
      const roh = datei.slice(0, datei.size, TONARTEN[endung(datei.name)]), url = new URL(stapel + i, location.href).href;
      const sekunden = await tonLaenge(new File([roh], datei.name, {type: roh.type}));
      await speicher.put(url, new Response(roh, {headers: {"Content-Type": roh.type}}));
      kapitel.push({titel: datei.name.replace(/\.[^.]+$/, ""), url, sekunden});
      bytes += datei.size;
    }
    const e = {id, titel, autor, kapitel};
    eigeneSchreibe([...eigeneLies(), e]);
    const t = eigenesBuch(e);
    katalog = [...katalog, t];
    await speichere(t, {geladen: 1, bytes});
    return t;
  } catch (f) {
    for (const k of kapitel) await speicher.delete(k.url);
    if (f.name === "QuotaExceededError") throw new Error("Zu wenig Platz auf dem Gerät.");
    throw f;
  }
}

async function loescheEigenes(t) {
  if (!confirm(`„${t.titel}“ von diesem Gerät löschen? Deine Originaldatei bleibt, wo sie ist.`)) return false;
  if (player.titel?.id === t.id) { ton.pause(); await sichereHoerstand(); }
  await entferneVomGeraet(t);
  eigeneSchreibe(eigeneLies().filter(e => e.id !== t.id));
  location.reload(); // Player, Regale und Listen fangen ohne das Buch neu an
  return true;
}

/** Ordnername oder gemeinsamer Anfang der Dateinamen als Vorschlag. */
function titelVorschlag(dateien) {
  const namen = dateien.map(d => d.name.replace(/\.[^.]+$/, ""));
  const gemeinsam = namen.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); });
  return gemeinsam.replace(/[_]+/g, " ").replace(/(\s|-|\(|part|teil|kapitel|chapter|track|cd|\d)+$/i, "").trim();
}

function zeigeEigenes(gewaehlt, vorgabe) {
  const dateien = [...gewaehlt].filter(d => TONARTEN[endung(d.name)]).sort((a, b) => a.name.localeCompare(b.name, "de", {numeric: true}));
  if (!dateien.length) return melde("Keine Hördatei dabei. Es gehen MP3, M4B und M4A ohne Kopierschutz. ZIP-Dateien bitte vorher entpacken.");
  const d = el("dialog", {id: "eigenes"}), titel = el("input", {id: "e-t", required: true, maxLength: 200, value: vorgabe?.titel ?? titelVorschlag(dateien)}), autor = el("input", {id: "e-a", required: true, maxLength: 200, value: vorgabe?.autor ?? ""});
  const knopf = el("button", {type: "submit", className: "hoeren breit"}, "Hinzufügen"), lage = el("p", {className: "warn"});
  lage.setAttribute("role", "status");
  const form = el("form", {onsubmit: async e => {
    e.preventDefault();
    knopf.disabled = true; lage.textContent = "";
    try {
      const t = await nimmEigenes(dateien, titel.value.trim(), autor.value.trim(), x => { knopf.textContent = x; });
      d.close(); oeffne(t);
    } catch (f) { lage.textContent = f.message; knopf.textContent = "Hinzufügen"; knopf.disabled = false; }
  }}, el("label", {htmlFor: "e-t"}, "Titel"), titel, el("label", {htmlFor: "e-a"}, "Autor"), autor,
    el("p", {className: "leise"}, `${dateien.length} ${dateien.length === 1 ? "Datei" : "Dateien"}, ${zahl(dateien.reduce((a, x) => a + x.size, 0) / 1e6)} MB. Bleibt nur auf diesem Gerät.`), knopf, lage);
  d.append(el("div", {className: "abgleich"}, el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => { if (!knopf.disabled) d.close(); }}, symbol("zu")), el("h2", {}, "Eigenes Hörbuch"), form));
  d.addEventListener("cancel", e => { if (knopf.disabled) e.preventDefault(); });
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
}

/** Dateiauswahl fuer Ton, tun bekommt die gewaehlten Dateien. */
function tonWahl(tun) {
  const wahl = el("input", {type: "file", multiple: true, accept: "audio/*,.mp3,.m4b,.m4a", onchange: () => { const f = [...wahl.files]; wahl.value = ""; if (f.length) tun(f); }});
  return wahl;
}

document.addEventListener("DOMContentLoaded", () => {
  if (!window.caches) return;
  $("anzahl").before(el("div", {className: "knoepfe", id: "eigenes-leiste"}, el("button", {type: "button", id: "zwoelf-auf", onclick: zeigeZwoelf}, "Das 12er-Regal"),
    el("label", {className: "datei", id: "eigenes-neu"}, "Eigenes Hörbuch hinzufügen", tonWahl(f => zeigeEigenes(f)))));
  const perLink = () => { if (location.hash === "#zwoelf") bereit.then(zeigeZwoelf); };
  perLink();
  addEventListener("hashchange", perLink);
});
