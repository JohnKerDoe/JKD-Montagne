// Enregistre l'heure d'arrivée de chaque pilote pendant un week-end de course.
// Tourne dans GitHub Actions les jours d'épreuve ; écrit data/<annee>/<id>-chrono.json
// et pousse régulièrement les fichiers dans le dépôt.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import * as pk from "./pksoft.mjs";
import { synchroEpreuve } from "./sync-lib.mjs";

const DATA = path.resolve("data");
const INTERVALLE = 3000;                         // une lecture du direct toutes les 3 s (ETag : 304 si rien de neuf)
const DUREE_MAX = (+process.env.DUREE_MINUTES || 340) * 60000;
const HEURE_FIN = 20;                            // on s'arrête à 20 h (heure de Paris)
const ENVOI_TOUTES = 3 * 60000;
const RESULTATS_TOUTES = 10 * 60000;
const DIRECT_TOUTES = 5000;                      // publication de live.json (branche « direct ») au plus toutes les 5 s
const DOSSIER_DIRECT = "/tmp/direct";

const parisJour = () => new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());
const parisHeure = () => +new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).find((p) => p.type === "hour").value;
const lireJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };

function envoyer(message) {
  try {
    execSync("git add data", { stdio: "ignore" });
    execSync(`git diff --cached --quiet || (git commit -q -m "${message}" && (git push -q || (git pull -q --rebase -X theirs && git push -q)))`, { stdio: "inherit", shell: "/bin/bash" });
  } catch (e) { console.log("Envoi impossible :", e.message); }
}

const nomMontee = (titre) => titre.replace(/\s*\([^)]*km\)\s*$/i, "").trim();
const norm = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Branche orpheline « direct » avec un seul fichier live.json, réécrite à chaque mise à jour :
// l'appli la lit via l'API GitHub pour l'incrustation en direct.
function preparerDirect() {
  try {
    fs.rmSync(DOSSIER_DIRECT, { recursive: true, force: true });
    fs.mkdirSync(DOSSIER_DIRECT, { recursive: true });
    execSync(`git init -q -b direct && cp "${path.resolve(".git/config")}" .git/config && git config --unset-all core.bare || true`, { cwd: DOSSIER_DIRECT, shell: "/bin/bash" });
    return true;
  } catch (e) { console.log("Branche direct indisponible :", e.message); return false; }
}
let premierEnvoiDirect = true;
function publierDirect(contenu) {
  try {
    fs.writeFileSync(path.join(DOSSIER_DIRECT, "live.json"), JSON.stringify(contenu));
    execSync(`git add live.json && git -c user.name=jkd-montagne-bot -c user.email=actions@github.com commit -q -m direct ${premierEnvoiDirect ? "" : "--amend"} && git push -q -f origin direct`, { cwd: DOSSIER_DIRECT, shell: "/bin/bash", stdio: "ignore" });
    premierEnvoiDirect = false;
  } catch (e) { console.log("Publication direct impossible :", e.message); }
}

async function principal() {
  const jour = parisJour();
  const annee = jour.slice(0, 4);
  const cal = lireJson(path.join(DATA, annee, "calendrier.json"), { epreuves: [] });
  const actives = cal.epreuves.filter((e) => e.debut <= jour && jour <= e.fin);
  // Épreuves hors championnat à suivre quand même (tests) : JKD_EPREUVES="1/2533,1/2600"
  for (const ref of (process.env.JKD_EPREUVES || "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const [base, id] = ref.split("/").map(Number);
    if (!id || actives.some((e) => e.id === id)) continue;
    const ep = lireJson(path.join(DATA, annee, `${id}.json`), {});
    actives.push({ base, id, titre: ep.titre || `Épreuve ${id}`, debut: jour, fin: jour });
  }
  if (!actives.length) { console.log("Aucune épreuve aujourd'hui (" + jour + ")."); return; }
  console.log("Épreuves suivies :", actives.map((e) => e.titre).join(" | "));

  const etats = actives.map((e) => {
    const fichier = path.join(DATA, annee, `${e.id}-chrono.json`);
    return { e, fichier, etag: null, derniereHeure: null, chrono: lireJson(fichier, { id: e.id, titre: e.titre, montees: {} }), dernierResultat: 0 };
  });

  const directOk = preparerDirect();
  let directModifie = false, dernierDirect = 0;
  const debut = Date.now();
  let dernierEnvoi = Date.now();
  while (Date.now() - debut < DUREE_MAX && parisHeure() < HEURE_FIN) {
    for (const s of etats) {
      let r;
      try { r = await pk.telecharger(`/direct/${s.e.base}/${s.e.id}?f=1`, { essais: 1, entetes: { "X-Pks-Auto": "1", ...(s.etag ? { "If-None-Match": s.etag } : {}) } }); }
      catch (err) { console.log("Lecture impossible :", err.message); continue; }
      if (r.statut === 404) continue;
      if (r.statut === 304 || !r.texte) continue;
      s.etag = r.etag;
      const d = pk.lireDirect(r.texte);
      if (!d || !d.montee) continue;
      const nom = nomMontee(d.montee);
      // Heure estimée : milieu entre la lecture précédente (rien de neuf) et celle-ci.
      const premiere = s.derniereHeure == null;
      const avant = s.derniereHeure ?? d.heure;
      const estimee = Math.round((avant + d.heure) / 2);
      s.derniereHeure = d.heure;

      const ep = lireJson(path.join(DATA, annee, `${s.e.id}.json`), { montees: [] });
      const es = (ep.montees.find((m) => norm(m.nom) === norm(nom)) || {}).es ?? null;
      const m = (s.chrono.montees[nom] ||= { es, nom, passages: [] });
      if (es && (!m.es || (m.es >= 900 && es < 900))) m.es = es;
      for (const l of d.lignes) {
        // Commentaires (sortie de route, méca…) : texte et heure où il est apparu, gardés par pilote
        if (l.cmt) {
          const c = (m.commentaires ||= {});
          if (c[l.num]?.texte !== l.cmt) { c[l.num] = { texte: l.cmt, heure: premiere ? null : estimee }; console.log(`${nom} · n°${l.num} : ${l.cmt}`); }
        }
        if (!l.t) continue;
        const p = m.passages.find((x) => x.num === l.num);
        if (!p) {
          // À la première lecture, on ignore quand les pilotes déjà classés sont arrivés.
          m.passages.push({ num: l.num, t: l.t, heure: premiere ? null : estimee });
          console.log(`${nom} · n°${l.num} ${l.temps}`);
        } else if (p.t !== l.t) {
          // Temps modifié (montée refaite, correction) : on garde la trace.
          (p.historique ||= []).push({ t: p.t, heure: p.heure });
          p.t = l.t; p.heure = estimee;
        }
      }
      fs.writeFileSync(s.fichier, JSON.stringify(s.chrono, null, 1));
      s.monteeEnCours = { nom, es: m.es, activite: d.activite };
      directModifie = true;

      if (Date.now() - s.dernierResultat > RESULTATS_TOUTES) {
        s.dernierResultat = Date.now();
        await synchroEpreuve(s.e.base, s.e.id, { forcer: true }).catch((err) => console.log("Résultats :", err.message));
        try { execSync("node scripts/videos.mjs", { stdio: "inherit" }); } catch { }
      }
    }
    if (directOk && directModifie && Date.now() - dernierDirect > DIRECT_TOUTES) {
      publierDirect({
        maj: Date.now(),
        epreuves: etats.filter((s) => s.monteeEnCours).map((s) => {
          const m = s.chrono.montees[s.monteeEnCours.nom];
          return { id: s.e.id, annee: +annee, heure: s.derniereHeure, activite: s.monteeEnCours.activite, montee: m.nom, es: m.es, passages: m.passages.map(({ num, t, heure }) => ({ num, t, heure })), commentaires: m.commentaires || {} };
        }),
      });
      directModifie = false; dernierDirect = Date.now();
    }
    if (Date.now() - dernierEnvoi > ENVOI_TOUTES) { envoyer("Direct : heures de passage"); dernierEnvoi = Date.now(); }
    await pk.pause(INTERVALLE);
  }
  for (const s of etats) await synchroEpreuve(s.e.base, s.e.id, { forcer: true }).catch(() => {});
  envoyer("Direct : fin de session");
}

await principal();
