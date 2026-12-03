// Fonctions de synchronisation (calendrier + résultats) du Championnat de France de la Montagne.
import fs from "node:fs";
import path from "node:path";
import * as pk from "./pksoft.mjs";

export const DATA = path.resolve("data");
const DELAI = 800; // politesse entre deux requêtes

export const lireJson = (f, defaut = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return defaut; } };
export const ecrireJson = (f, obj) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const neuf = JSON.stringify(obj, null, 1);
  if (fs.existsSync(f) && fs.readFileSync(f, "utf8") === neuf) return false;
  fs.writeFileSync(f, neuf);
  return true;
};
async function get(chemin) {
  await pk.pause(DELAI);
  const r = await pk.telecharger(chemin);
  return r.texte;
}

// ---------- Une épreuve complète ----------
export async function synchroEpreuve(base, id, { forcer = false } = {}) {
  const racine = `/meeting/${base}/${id}`;
  const html = await get(racine);
  if (!html) return null;
  const entete = pk.lireEntete(html);
  const annee = (entete.debut || "").slice(0, 4);
  const fichier = path.join(DATA, annee, `${id}.json`);
  const ancien = lireJson(fichier);
  if (!forcer && ancien && ancien.version === entete.version && entete.etat === 2) return ancien;

  const programme = pk.lireProgramme(html);
  const epreuve = { base, id, ...entete, programme, montees: [], final: null, departs: [], maj: new Date().toISOString() };

  const cltHtml = await get(`${racine}/classements`);
  const puces = cltHtml ? pk.lirePuces(cltHtml) : [];
  for (const p of puces) {
    const page = await get(`${racine}/classements?${p.final ? "final=1" : "es=" + p.es}`);
    if (!page) continue;
    const c = pk.lireClassement(page);
    const prog = programme.find((x) => x.es === p.es) || {};
    const bloc = { es: p.es, court: p.court, nom: p.nom || prog.nom || p.court, statut: p.statut, km: c.km, heure: prog.heure || null, jour: prog.jour || null, lignes: c.lignes };
    if (p.final) epreuve.final = bloc; else epreuve.montees.push(bloc);
  }
  // Montées du programme pas encore classées
  // (avant la course, PatrickSoft ne donne pas encore de n° de montée : on en met un provisoire, 900+)
  programme.forEach((p, i) => {
    if (p.final || p.court === "Final") return;
    if (epreuve.montees.some((m) => (p.es && m.es === p.es) || m.nom === p.nom)) return;
    epreuve.montees.push({ es: p.es || 900 + i, court: p.court, nom: p.nom, statut: "avenir", km: p.km, heure: p.heure, jour: p.jour, lignes: [] });
  });
  epreuve.montees.sort((a, b) => a.es - b.es);

  const depHtml = await get(`${racine}/departs`);
  if (depHtml) {
    for (const liste of pk.lireListesDepart(depHtml)) {
      const page = await get(`${racine}/departs?l=${liste.l}`);
      if (page) epreuve.departs.push({ ...liste, ordre: pk.lireDeparts(page) });
    }
  }
  ecrireJson(fichier, epreuve);
  console.log(`  ✓ ${epreuve.titre} (${puces.length} classements)`);
  return epreuve;
}

// ---------- Calendrier d'une saison ----------
export async function synchroSaison(annee) {
  console.log(`Saison ${annee}`);
  const html = await get(`/meetings?categorie=${pk.CATEGORIE_CFM}&annee=${annee}&vue=tableau`);
  if (!html) return;
  const listes = pk.lireListe(html);
  const retenues = new Map();
  for (const e of listes.archives || []) retenues.set(e.id, e);
  // Les rubriques « en direct » / « à venir » ne sont pas filtrées : on vérifie le sous-titre des côtes.
  for (const e of [...(listes.direct || []), ...(listes.avenir || [])]) {
    if (retenues.has(e.id) || !/c[oô]te/i.test(e.titre) || !(e.debut || "").startsWith(annee)) continue;
    const page = await get(`/meeting/${e.base}/${e.id}`);
    if (page && /Montagne/i.test(pk.lireEntete(page).sousTitre)) retenues.set(e.id, e);
  }
  const calendrier = [...retenues.values()].sort((a, b) => (a.debut || "").localeCompare(b.debut || ""));
  const fichierCal = path.join(DATA, annee, "calendrier.json");
  const ancien = lireJson(fichierCal, { epreuves: [] });
  if (!calendrier.length && ancien.epreuves.length) return; // ne pas effacer en cas de page vide
  // VHC : le Championnat de France de la Montagne VHC court le même week-end, sur la même route et dans
  // les mêmes directs FFSA TV, mais PatrickSoft en fait une épreuve à part (catégorie « Courses de Côte »,
  // titre avec « VHC », mêmes dates, même lieu). On la rattache à l'épreuve CFM.
  const htmlCdc = await get(`/meetings?categorie=${pk.CATEGORIE_COTES}&annee=${annee}&vue=tableau`);
  const vhcs = htmlCdc ? Object.values(pk.lireListe(htmlCdc)).flat().filter((x) => /\bVHC\b/i.test(x.titre)) : [];
  const VIDES = new Set("course cote nationale regionale internationale vhc montagne".split(" "));
  const lieux = (t) => new Set((t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\d+ ?(eme|ere|er|e)\b/g, " ").split(/[^a-z]+/).filter((w) => w.length >= 4 && !VIDES.has(w)));
  for (const e of calendrier) {
    const lc = lieux(e.titre);
    const v = vhcs.find((x) => x.debut <= e.fin && x.fin >= e.debut && [...lieux(x.titre)].some((w) => lc.has(w)));
    if (v) e.vhc = v.id;
  }
  for (const e of calendrier) {
    const ep = await synchroEpreuve(e.base, e.id).catch((err) => { console.log("  ✗", e.titre, err.message); return null; });
    if (ep) Object.assign(e, { statut: ep.statut, etat: ep.etat, sousTitre: ep.sousTitre });
    if (e.vhc) {
      const v = vhcs.find((x) => x.id === e.vhc);
      const epv = await synchroEpreuve(v.base, v.id).catch((err) => { console.log("  ✗ VHC", v.titre, err.message); return null; });
      if (epv) {
        console.log(`  + VHC : ${epv.titre}`);
        // liens croisés CFM ↔ VHC dans les deux fichiers
        for (const [f, autre] of [[e.id, { vhc: v.id }], [v.id, { cfm: e.id }]]) {
          const fichier = path.join(DATA, annee, `${f}.json`), x = lireJson(fichier, null);
          if (x) ecrireJson(fichier, { ...x, ...autre });
        }
      } else delete e.vhc;
    }
  }
  ecrireJson(fichierCal, { annee: +annee, epreuves: calendrier });
}

