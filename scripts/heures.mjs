// Heures exactes de départ et d'arrivée de chaque pilote, lues sur sa fiche PatrickSoft,
// pour les épreuves terminées. Écrit data/<année>/<id>-chrono.json (source « pksoft »),
// ce qui permet la synchro vidéo exacte même pour les courses qui n'ont pas été suivies en direct.
// Usage : node scripts/heures.mjs [année ...] | --epreuve <id> [--base 1]
import fs from "node:fs";
import path from "node:path";
import * as pk from "./pksoft.mjs";

const DATA = path.resolve("data");
const DELAI = 500;
const MAX_EPREUVES = +process.env.JKD_MAX_EPREUVES || 6; // par exécution, pour rester raisonnable
const lireJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const MOIS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };
const norm = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const iso = (d) => d.toISOString().slice(0, 10);
const plusUnJour = (dIso) => iso(new Date(Date.parse(dIso + "T12:00:00Z") + 864e5));

// « Samedi 8 Août » + année → "2026-08-08"
function dateDuJour(jour, annee) {
  const m = norm(jour).match(/(\d{1,2})\s+([a-z]+)/);
  if (!m || !MOIS[m[2]]) return null;
  return `${annee}-${String(MOIS[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

async function heuresEpreuve(ep) {
  const nums = new Set([...ep.departs.flatMap((d) => d.ordre.map((o) => o.num)), ...ep.montees.flatMap((m) => m.lignes.map((l) => l.num))]);
  const parPilote = new Map();
  for (const num of nums) {
    await pk.pause(DELAI);
    const r = await pk.telecharger(`/meeting/${ep.base}/${ep.id}/pilote/${num}`).catch(() => null);
    if (r?.texte) parPilote.set(num, pk.lirePilote(r.texte));
  }
  // Jour de chaque montée : celui du programme, sauf si la montée a commencé plus tôt dans la journée
  // que la précédente (elle a alors été courue le lendemain, ex. Mont-Dore 2024).
  const annee = ep.debut.slice(0, 4);
  const montees = {};
  let jourPrec = null, debutPrec = null;
  for (const m of ep.montees) {
    const lignes = [...parPilote].map(([num, ls]) => ({ num, l: ls.find((x) => norm(x.nom) === norm(m.nom)) })).filter((x) => x.l?.arrivee);
    if (!lignes.length) continue;
    const debut = Math.min(...lignes.map((x) => pk.secondesDuJour(x.l.depart ?? x.l.arrivee)));
    let jour = dateDuJour(m.jour, annee) || ep.debut;
    if (jourPrec) {
      let mini = debutPrec != null && debut < debutPrec ? plusUnJour(jourPrec) : jourPrec;
      if (jour < mini) jour = mini;
    }
    jourPrec = jour; debutPrec = debut;
    montees[m.nom] = {
      es: m.es, nom: m.nom, jour,
      passages: lignes.map(({ num, l }) => {
        const sd = pk.secondesDuJour(l.depart), sa = pk.secondesDuJour(l.arrivee);
        const jourArr = sd != null && sa < sd ? plusUnJour(jour) : jour; // passage de minuit (improbable)
        return { num, t: l.t, depart: sd != null ? pk.parisVersInstant(jour, sd) : null, heure: pk.parisVersInstant(jourArr, sa) };
      }).sort((a, b) => a.heure - b.heure),
    };
  }
  return montees;
}

const args = process.argv.slice(2);
let cibles = [];
if (args[0] === "--epreuve") {
  const id = +args[1];
  for (const an of fs.readdirSync(DATA).filter((d) => /^\d{4}$/.test(d))) {
    const ep = lireJson(path.join(DATA, an, `${id}.json`));
    if (ep) cibles.push(ep);
  }
} else {
  const annees = args.length ? args : fs.readdirSync(DATA).filter((d) => /^\d{4}$/.test(d));
  for (const an of annees) {
    const cal = lireJson(path.join(DATA, an, "calendrier.json"), { epreuves: [] });
    for (const id of cal.epreuves.flatMap((e) => (e.vhc ? [e.id, e.vhc] : [e.id]))) {
      const ep = lireJson(path.join(DATA, an, `${id}.json`));
      const ch = lireJson(path.join(DATA, an, `${id}-chrono.json`));
      // terminée, ou restée « En direct » chez PatrickSoft alors que le week-end est passé
      const finie = ep && (ep.etat === 2 || (ep.fin && ep.fin < new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)));
      if (finie && ep.montees.some((m) => m.lignes.length) && ch?.source !== "pksoft") cibles.push(ep);
    }
  }
  cibles = cibles.slice(0, MAX_EPREUVES);
}
for (const ep of cibles) {
  console.log(`${ep.titre}`);
  const montees = await heuresEpreuve(ep);
  const n = Object.values(montees).reduce((a, m) => a + m.passages.length, 0);
  if (!n) { console.log("  aucune heure trouvée"); continue; }
  const fichier = path.join(DATA, ep.debut.slice(0, 4), `${ep.id}-chrono.json`);
  const ancien = lireJson(fichier, {});
  fs.writeFileSync(fichier, JSON.stringify({ id: ep.id, titre: ep.titre, source: "pksoft", direct: ancien.source === "pksoft" ? ancien.direct : ancien.montees, montees }, null, 1));
  console.log(`  ✓ ${Object.keys(montees).length} montées, ${n} passages`);
}
