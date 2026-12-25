"use strict";
// Gleicht Hoerstand, Notizen und Merkfragen zwischen den eigenen Geraeten ab. Der Code bleibt auf den Geraeten:
// Daraus entstehen der Schluessel und die Adresse, online liegt nur verschluesselter Text.
const ABGLEICH = "founderaudio-abgleich", ABGLEICH_URL = document.querySelector('meta[name="abgleich"]')?.content;
const ABGLEICH_ALLE_MS = 60000, ABGLEICH_NACH_MS = 4000, NOTIZ_MAX = 20000;
const ZEICHEN = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", CODE_LAENGE = 32; // ohne I, O, 0 und 1; 32 Zeichen sind 160 Bit
const FELDER = [["merkliste"], ["besitz"], ["gehoert"], ["naechstes"], ["kapitel", "sekunde", "stelle_am"]];
const abgleichLies = () => { try { return JSON.parse(localStorage.getItem(ABGLEICH)); } catch { return null; } };
const abgleichSchreibe = a => a ? localStorage.setItem(ABGLEICH, JSON.stringify(a)) : localStorage.removeItem(ABGLEICH);
let abgleichLaeuft = false, abgleichNochmal = false, abgleichMeldung = "", abgleichZuletzt = 0, abgleichWecker = 0;

/* Verschluesselung */
const neuerCode = () => [...crypto.getRandomValues(new Uint8Array(CODE_LAENGE))].map(b => ZEICHEN[b % 32]).join("");
const codeAusText = text => { const c = text.toUpperCase().replace(/[\s-]/g, ""); return c.length === CODE_LAENGE && [...c].every(z => ZEICHEN.includes(z)) ? c : null; };
const codeSchoen = c => c.match(/.{4}/g).join("-");
async function schluesselAus(code) {
  const basis = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "HKDF", false, ["deriveBits", "deriveKey"]);
  const art = zweck => ({name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("founderaudio-abgleich-1"), info: new TextEncoder().encode(zweck)});
  const id = [...new Uint8Array(await crypto.subtle.deriveBits(art("adresse"), basis, 256))].map(b => b.toString(16).padStart(2, "0")).join("");
  return {id, aes: await crypto.subtle.deriveKey(art("schluessel"), basis, {name: "AES-GCM", length: 256}, false, ["encrypt", "decrypt"])};
}
async function verschluessle(aes, daten) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), zu = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv}, aes, new TextEncoder().encode(JSON.stringify(daten))));
  let roh = "";
  for (const b of [...iv, ...zu]) roh += String.fromCharCode(b);
  return btoa(roh);
}
async function entschluessle(aes, text) {
  const roh = Uint8Array.from(atob(text), z => z.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name: "AES-GCM", iv: roh.slice(0, 12)}, aes, roh.slice(12))));
}

/* Zusammenfuehren: basis ist der letzte gemeinsame Stand. Was nur ein Geraet geaendert hat, gilt; bei beiden gilt das neuere. */
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function fuehreNotizen(neuer, aelter) {
  if (neuer.includes(aelter)) return neuer;
  if (aelter.includes(neuer)) return aelter;
  const zeilen = neuer.split("\n"), da = new Set(zeilen);
  const fehlt = aelter.split("\n").filter(z => z && !da.has(z) && !da.has(z.replace(/^Vorhaben: /, "Erledigt: ")) && !da.has(z.replace(/^Erledigt: /, "Vorhaben: ")));
  const alles = [...zeilen, ...fehlt].join("\n");
  if (alles.length > NOTIZ_MAX) throw new Error("Eine Notiz ist auf beiden Geräten zusammen zu lang. Kürze sie auf einem Gerät");
  return alles;
}
function fuehreBuch(basis, hier, dort) {
  if (!hier || !dort) return hier || dort;
  const b = {...LEER, ...basis}, h = {...LEER, ...hier}, d = {...LEER, ...dort}, hierNeuer = Date.parse(h.geaendert) >= Date.parse(d.geaendert);
  const neu = {geaendert: hierNeuer ? h.geaendert : d.geaendert};
  for (const felder of FELDER) {
    const teil = e => felder.map(f => e[f]);
    const zeit = e => Date.parse(felder.includes("stelle_am") && e.stelle_am || e.geaendert); // Merken macht eine alte Hoerstelle nicht neuer
    const von = gleich(teil(h), teil(b)) ? d : gleich(teil(d), teil(b)) ? h : zeit(h) >= zeit(d) ? h : d;
    for (const f of felder) neu[f] = von[f];
  }
  neu.notiz = h.notiz === b.notiz ? d.notiz : d.notiz === b.notiz ? h.notiz : hierNeuer ? fuehreNotizen(h.notiz, d.notiz) : fuehreNotizen(d.notiz, h.notiz);
  return neu;
}
const fuehreKarte = (b, h, d) => !h || !d ? h || d : gleich(h, b) ? d : gleich(d, b) ? h : h.stufe >= d.stufe ? h : d;
const fuehreAlle = (tun, b = {}, h = {}, d = {}) => Object.fromEntries([...new Set([...Object.keys(h), ...Object.keys(d)])].sort().map(id => [id, tun(b[id], h[id], d[id])]));
const fuehreZusammen = (b, h, d) => ({format: "founderaudio-abgleich-1", stand: fuehreAlle(fuehreBuch, b?.stand, h.stand, d?.stand), karten: fuehreAlle(fuehreKarte, b?.karten, h.karten, d?.karten), hoerzeit: fuehreHoerzeit(h.hoerzeit, d?.hoerzeit)});

/** Eigener Stand ohne das, was nur dieses Geraet betrifft (geladene Dateien). Feste Reihenfolge, damit Vergleiche stimmen. */
const eigenerStand = () => fuehreZusammen(null, {stand: Object.fromEntries(Object.entries(lokalLies()).filter(([, e]) => e.geaendert).map(([id, e]) => [id, fuehreBuch({}, {...LEER, ...e}, {...LEER, ...e})])), karten: kartenStand(), hoerzeit: hoerzeit()}, null);

function pruefeFremd(daten) {
  if (daten?.format !== "founderaudio-abgleich-1" || typeof daten.stand !== "object" || typeof daten.karten !== "object") throw new Error("Online-Stand unlesbar");
  for (const e of Object.values(daten.stand)) { lokalPruefe(e); if (!e.geaendert) throw new Error("Online-Stand unlesbar"); }
  for (const [id, k] of Object.entries(daten.karten)) if (!/^\d+-\d+$/.test(id) || !Number.isInteger(k?.stufe) || k.stufe < -1 || k.stufe >= PAUSEN.length || !Number.isFinite(k.faellig)) throw new Error("Online-Stand unlesbar");
  return daten;
}

/** Schreibt den gemeinsamen Stand auf dieses Geraet. Ein pausiertes oder gerade erst fortgesetztes Buch springt an die neue Stelle. */
function uebernimmAbgleich(neu) {
  const vorher = lokalLies();
  lokalSchreibe({...vorher, ...Object.fromEntries(Object.entries(neu.stand).map(([id, e]) => [id, {...LEER, ...e, geladen: vorher[id]?.geladen ?? 0, bytes: vorher[id]?.bytes ?? null}]))});
  localStorage.setItem(KARTEN, JSON.stringify(neu.karten));
  localStorage.setItem("hoerzeit", JSON.stringify(neu.hoerzeit));
  stand = lokalLies();
  zeichne();
  const t = player.titel, a = t && vorher[t.id], b = t && stand[t.id];
  const spielt = !ton.paused;
  if (t && (!spielt || player.fortgesetzt) && b && (a?.kapitel !== b.kapitel || a?.sekunde !== b.sekunde)) { player.titel = null; hoere(t, spielt); }
}

async function abgleichRuf(id, zusatz = "", optionen = {}) {
  const r = await fetch(`${ABGLEICH_URL}/v1/${id}${zusatz}`, {...optionen, cache: "no-store", credentials: "omit"}).catch(() => { throw new Error("Kein Netz"); });
  const daten = await r.json().catch(() => ({}));
  if (!r.ok && ![404, 409].includes(r.status)) throw new Error(daten.fehler || `Fehler ${r.status}`);
  return {status: r.status, ...daten};
}

async function einAbgleich() {
  const a = abgleichLies(), {id, aes} = await schluesselAus(a.code);
  for (let versuch = 0; versuch < 4; versuch++) {
    const online = await abgleichRuf(id), nochDa = abgleichLies();
    if (nochDa?.code !== a.code) return; // inzwischen getrennt
    if (online.status === 404 && nochDa.version) { abgleichSchreibe(null); throw new Error("Der Online-Stand wurde gelöscht. Auf diesem Gerät ist alles noch da"); }
    const dort = online.status === 404 ? null : pruefeFremd(await entschluessle(aes, online.inhalt));
    if ($("detail").open) { planeAbgleich(); throw new Error("Es ist gerade eine Buchseite offen"); }
    // ab hier bis zum Schreiben ohne Warten, damit keine Aenderung dazwischen verloren geht
    const hier = eigenerStand(), neu = fuehreZusammen(nochDa.basis, hier, dort);
    if (!gleich(neu, hier)) uebernimmAbgleich(neu);
    if (dort) abgleichSchreibe({...nochDa, version: online.version, basis: dort});
    if (dort && gleich(neu, dort)) return;
    const r = await abgleichRuf(id, `?version=${dort ? online.version : 0}`, {method: "PUT", body: await verschluessle(aes, neu)});
    if (r.status === 200) { const danach = abgleichLies(); if (danach?.code === a.code) abgleichSchreibe({...danach, version: r.version, basis: neu}); return; }
  }
  throw new Error("Gerade ändern mehrere Geräte zugleich");
}

/** Nie, waehrend eine Buchseite offen ist oder geschrieben wird: das Notizfeld schriebe sonst alten Text zurueck. */
const abgleichFrei = () => !$("detail").open && !document.activeElement?.matches("input:not([type=range]),textarea");
async function gleicheAb() {
  if (!ABGLEICH_URL || !abgleichLies() || !navigator.onLine) return;
  if (abgleichLaeuft) { abgleichNochmal = true; return; }
  if (!abgleichFrei()) return planeAbgleich();
  abgleichLaeuft = true;
  abgleichZuletzt = Date.now();
  try {
    await einAbgleich();
    abgleichMeldung = `Zuletzt abgeglichen um ${new Date().toLocaleTimeString("de-DE", {hour: "2-digit", minute: "2-digit"})} Uhr.`;
  } catch (e) {
    abgleichMeldung = `Nicht abgeglichen: ${e.name === "OperationError" ? "Online-Stand unlesbar" : e.message}.`;
  } finally { abgleichLaeuft = false; }
  if ($("abgleich").open) zeigeAbgleich();
  if (abgleichNochmal) { abgleichNochmal = false; planeAbgleich(); }
}
function planeAbgleich() { clearTimeout(abgleichWecker); abgleichWecker = setTimeout(gleicheAb, ABGLEICH_NACH_MS); }

async function verbinde(code, neu) {
  const {id} = await schluesselAus(code), online = await abgleichRuf(id);
  if (!neu && online.status === 404) throw new Error("Zu diesem Code liegt nichts online. Prüfe ihn auf Tippfehler");
  abgleichSchreibe({code, version: 0, basis: null});
  try {
    await einAbgleich();
    abgleichMeldung = "Verbunden.";
  } catch (e) {
    // Ohne Netz kann der neue Code schon angekommen sein und den Platz belegen, dann darf er nicht verloren gehen
    if (!neu || e.message !== "Kein Netz") { abgleichSchreibe(null); throw e; }
    abgleichMeldung = "Der Code ist angelegt. Abgeglichen wird, sobald das Netz wieder da ist.";
  }
}

function zeigeAbgleich() {
  const d = $("abgleich"), a = abgleichLies();
  const knopf = (text, tun, klasse = "") => { const k = el("button", {type: "button", className: `breit ${klasse}`, onclick: async () => {
    k.disabled = true;
    try { await tun(); } catch (e) { abgleichMeldung = e.message + "."; }
    zeigeAbgleich();
  }}, text); return k; };
  const feld = el("input", {type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: false, placeholder: "ABCD-EFGH-…", "aria-label": "Code vom anderen Gerät"});
  d.replaceChildren(el("div", {className: "abgleich"}, el("button", {type: "button", className: "schliessen", "aria-label": "Schließen", onclick: () => d.close()}, symbol("zu")),
    el("h2", {id: "a-titel"}, "Alle Geräte gleich"),
    ...(a ? [el("p", {}, "Hörstand, Hörzeit, Notizen, Vorhaben und Merkfragen sind verbunden. Gib diesen Code auf deinem anderen Gerät ein:"),
      el("output", {}, codeSchoen(a.code)),
      knopf("Code kopieren", async () => { await navigator.clipboard.writeText(codeSchoen(a.code)); abgleichMeldung = "Code kopiert."; }, "hoeren"),
      el("p", {className: "leise"}, "Wer den Code hat, kann alles lesen und ändern. Hebe ihn im Passwort-Manager auf, er lässt sich nicht wiederherstellen."),
      knopf("Jetzt abgleichen", gleicheAb),
      knopf("Dieses Gerät trennen", () => { abgleichSchreibe(null); abgleichMeldung = "Getrennt. Auf diesem Gerät ist alles noch da."; }),
      knopf("Online-Stand löschen", async () => {
        if (!confirm("Den Online-Stand endgültig löschen? Der Abgleich endet dann auf allen Geräten. Was auf den Geräten liegt, bleibt.")) return;
        await abgleichRuf((await schluesselAus(a.code)).id, "", {method: "DELETE"});
        abgleichSchreibe(null); abgleichMeldung = "Online gelöscht. Auf diesem Gerät ist alles noch da.";
      })]
    : [el("p", {}, "Am Handy hören, am PC weitermachen. Dein Stand wird auf dem Gerät verschlüsselt, der Speicher im Internet kann ihn nicht lesen."),
      knopf("Neuen Code erstellen", () => verbinde(neuerCode(), true), "hoeren"),
      el("h3", {}, "Code vom anderen Gerät"), feld,
      knopf("Verbinden", () => { const c = codeAusText(feld.value); if (!c) throw new Error("Der Code hat 32 Zeichen, zum Beispiel ABCD-EFGH"); return verbinde(c, false); })]),
    el("p", {className: "leise", role: "status"}, abgleichMeldung)));
  if (!d.open) d.showModal();
}

if (ABGLEICH_URL) {
  document.body.append(el("dialog", {id: "abgleich", "aria-labelledby": "a-titel"}));
  // Der Dienst hat genau einen Platz. Darum sieht den Knopf nur, wer schon verbunden ist oder in der Suche "abgleich" eingibt.
  const abgleichKnopf = el("button", {type: "button", hidden: !abgleichLies(), onclick: () => { abgleichMeldung = ""; zeigeAbgleich(); }}, "Alle Geräte gleich");
  document.querySelector("footer").prepend(abgleichKnopf);
  $("suche").addEventListener("input", () => { if (einfach($("suche").value).trim() !== "abgleich") return; abgleichKnopf.hidden = false; zeigeAbgleich(); });
  bereit.then(gleicheAb);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) gleicheAb(); });
  addEventListener("online", gleicheAb);
  ton.addEventListener("play", gleicheAb);
  ton.addEventListener("pause", gleicheAb); // sofort, iOS haelt die App gleich danach an
  addEventListener("standneu", () => { if (ton.paused) planeAbgleich(); }); // beim Hoeren reicht der Takt unten
  ton.addEventListener("timeupdate", () => { if (Date.now() - abgleichZuletzt > ABGLEICH_ALLE_MS) gleicheAb(); });
}
