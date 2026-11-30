// Contrôle quotidien : vérifie que PatrickSoft et FFSA TV se lisent toujours correctement.
// En cas de problème, envoie une alerte sur le téléphone via ntfy (sujet NTFY_SUJET).
// Écrit data/controle.json, affiché dans les Réglages de l'appli.
import fs from "node:fs";
import * as pk from "./pksoft.mjs";

const SUJET = process.env.NTFY_SUJET || "jkd-montagne-97dbe30be7";
const verifs = [];
async function verifier(nom, fn) {
  try {
    const detail = await fn();
    verifs.push({ nom, ok: true, detail });
  } catch (e) {
    verifs.push({ nom, ok: false, detail: e.message });
  }
  await pk.pause(800);
}
const exiger = (cond, msg) => { if (!cond) throw new Error(msg); };

await verifier("Liste des courses du championnat", async () => {
  const r = await pk.telecharger(`/meetings?categorie=${pk.CATEGORIE_CFM}&annee=2026&vue=tableau`);
  const n = (pk.lireListe(r.texte || "").archives || []).length;
  exiger(n >= 5, `seulement ${n} course(s) lue(s)`);
  return `${n} courses`;
});
await verifier("En-tête et programme d'une course", async () => {
  const r = await pk.telecharger("/meeting/1/2497");
  const e = pk.lireEntete(r.texte || ""), p = pk.lireProgramme(r.texte || "");
  exiger(e.titre && e.debut, "titre ou dates introuvables");
  exiger(p.length >= 3, `programme incomplet (${p.length})`);
  return `${p.length} montées`;
});
await verifier("Classement d'une montée", async () => {
  const r = await pk.telecharger("/meeting/1/2497/classements?es=3");
  const c = pk.lireClassement(r.texte || "");
  exiger(c.lignes.length >= 50 && c.lignes.filter((l) => l.t).length >= 50, `${c.lignes.length} lignes`);
  return `${c.lignes.length} pilotes`;
});
await verifier("Liste de départ", async () => {
  const r = await pk.telecharger("/meeting/1/2497/departs");
  const listes = pk.lireListesDepart(r.texte || "");
  exiger(listes.length >= 1, "aucune liste de départ");
  return `${listes.length} listes`;
});
await verifier("Fiche pilote (heures de départ et d'arrivée)", async () => {
  const r = await pk.telecharger("/meeting/1/2312/pilote/3");
  const l = pk.lirePilote(r.texte || "");
  exiger(l.filter((x) => x.depart && x.arrivee && x.t).length >= 3, "heures introuvables");
  return `${l.length} montées`;
});
await verifier("Page Direct", async () => {
  const r = await pk.telecharger("/direct/1/2497?f=1", { entetes: { "X-Pks-Auto": "1" } });
  const d = pk.lireDirect(r.texte || "");
  exiger(d && d.heure, "format de la page Direct changé");
  return d.lignes.length ? `${d.lignes.length} passages` : "lisible";
});
await verifier("Vidéos FFSA TV (flux RSS)", async () => {
  const r = await fetch("https://www.youtube.com/feeds/videos.xml?channel_id=UC3RJmzn1phGiO3hNsYNvpvQ");
  const t = await r.text();
  const n = (t.match(/<entry>/g) || []).length;
  exiger(r.ok && n >= 1, `flux vide (HTTP ${r.status})`);
  return `${n} vidéos`;
});

// Chiffres affichés dans les Réglages (calculés ici pour que l'appli n'ait rien à télécharger)
const lire = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const annees = fs.readdirSync("data").filter((d) => /^\d{4}$/.test(d)).sort();
let terminees = 0, exactes = 0;
for (const a of annees) for (const e of lire(`data/${a}/calendrier.json`, { epreuves: [] }).epreuves) {
  if (e.etat !== 2 && e.statut !== "Terminé") continue;
  terminees++;
  if (lire(`data/${a}/${e.id}-chrono.json`)?.source === "pksoft") exactes++;
}
const videos = Object.values(lire("data/videos.json", { epreuves: {} }).epreuves).reduce((n, ep) => n + Object.values(ep).reduce((k, m) => k + (m.videos?.length || 1), 0), 0);
const stats = { annees, terminees, exactes, videos };

const ko = verifs.filter((v) => !v.ok);
const resultat = { quand: new Date().toISOString(), ok: !ko.length, verifs, stats };
fs.writeFileSync("data/controle.json", JSON.stringify(resultat, null, 1));
for (const v of verifs) console.log(`${v.ok ? "✓" : "✗"} ${v.nom} : ${v.detail}`);

if (ko.length) {
  await fetch(`https://ntfy.sh/${SUJET}`, {
    method: "POST",
    headers: { Title: "JKD Montagne : lecture en panne", Priority: "high", Tags: "warning" },
    body: ko.map((v) => `✗ ${v.nom} : ${v.detail}`).join("\n") + "\nPatrickSoft ou YouTube a peut-être changé son site.",
  }).catch((e) => console.log("Alerte non envoyée :", e.message));
}
