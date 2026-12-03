// Associe les vidéos de la chaîne YouTube « FFSA MONTAGNE OFFICIEL » aux montées PatrickSoft.
// Titre type : « #Direct : 1ère Montée de course de la 66ème Course de Côte du Mont-Dore / Chambon-sur-Lac »
// Résultat : data/videos.json  { epreuves: { "<id épreuve>": { "<es>": { nom, videos: [{ id, titre, date }] } } } }
// (plusieurs vidéos pour une montée = direct relancé après une interruption, dans l'ordre chronologique)
import fs from "node:fs";
import path from "node:path";

const DATA = path.resolve("data");
const FICHIER = path.join(DATA, "videos.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const norm = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const decoder = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

async function texte(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9", Cookie: "CONSENT=YES+cb; SOCS=CAI" } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}

// Vidéos récentes : flux RSS public de la chaîne (les 15 dernières vidéos et directs).
// Lancé chaque nuit et toutes les 10 min pendant les courses, il suffit à suivre la saison au fil de l'eau.
const ID_CHAINE = "UC3RJmzn1phGiO3hNsYNvpvQ"; // FFSA MONTAGNE OFFICIEL (@ffsamontagne2025)
async function videosRecentes() {
  const vues = new Map();
  const rss = await texte(`https://www.youtube.com/feeds/videos.xml?channel_id=${ID_CHAINE}`);
  for (const e of rss.split("<entry>").slice(1)) {
    const id = (e.match(/<yt:videoId>([\w-]{11})</) || [])[1];
    const titre = decoder((e.match(/<title>([^<]*)</) || [])[1] || "");
    const date = (e.match(/<published>([^<]*)</) || [])[1] || null;
    if (id) vues.set(id, { id, titre, date });
  }
  return { idChaine: ID_CHAINE, videos: [...vues.values()] };
}

// Toutes les vidéos de la chaîne : API YouTube Data v3 (clé dans le secret YT_CLE du dépôt).
// Liste « uploads » de la chaîne (50 par page), puis détails par paquets de 50 : début/fin du direct et durée.
const dureeIso = (x) => { const m = (x || "").match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (((+m[1] || 0) * 24 + (+m[2] || 0)) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) * 1000 : null; };
async function api(chemin, params) {
  const u = new URL("https://www.googleapis.com/youtube/v3/" + chemin);
  for (const [k, v] of Object.entries({ ...params, key: process.env.YT_CLE })) u.searchParams.set(k, v);
  const r = await fetch(u);
  if (!r.ok) throw new Error(`API YouTube ${chemin} → HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
async function toutesLesVideos() {
  const ids = [];
  let page = "";
  for (let i = 0; i < 60; i++) {
    const d = await api("playlistItems", { part: "contentDetails", playlistId: "UU" + ID_CHAINE.slice(2), maxResults: 50, ...(page ? { pageToken: page } : {}) });
    ids.push(...d.items.map((x) => x.contentDetails.videoId));
    page = d.nextPageToken; if (!page) break;
  }
  const videos = [];
  for (let i = 0; i < ids.length; i += 50) {
    const d = await api("videos", { part: "snippet,liveStreamingDetails,contentDetails", id: ids.slice(i, i + 50).join(",") });
    for (const it of d.items) {
      const l = it.liveStreamingDetails || {};
      videos.push({ id: it.id, titre: it.snippet.title, date: l.actualStartTime || it.snippet.publishedAt,
        debut: Date.parse(l.actualStartTime || "") || null, fin: Date.parse(l.actualEndTime || "") || null, duree: dureeIso(it.contentDetails?.duration) });
    }
  }
  return { idChaine: ID_CHAINE, videos };
}

// Toutes les épreuves connues (calendriers + épreuves suivies hors championnat), avec leurs heures de passage
function epreuves() {
  const liste = [];
  for (const an of fs.readdirSync(DATA).filter((d) => /^\d{4}$/.test(d))) {
    for (const f of fs.readdirSync(path.join(DATA, an)).filter((f) => /^\d+\.json$/.test(f))) {
      const ep = lireJson(path.join(DATA, an, f), null);
      if (!ep?.titre || !ep.montees?.length) continue;
      const chrono = lireJson(path.join(DATA, an, f.replace(".json", "-chrono.json")), null);
      // fenêtre de chaque montée : premier départ → dernière arrivée
      ep.fenetres = Object.values(chrono?.montees || {}).map((m) => {
        const ps = (m.passages || []).filter((p) => p.heure);
        return ps.length ? { es: m.es, nom: m.nom, a: Math.min(...ps.map((p) => p.depart ?? p.heure - (p.t || 0))), b: Math.max(...ps.map((p) => p.heure)), heures: ps.map((p) => p.heure) } : null;
      }).filter(Boolean);
      liste.push(ep);
    }
  }
  return liste;
}

// Titre de la vidéo ↔ épreuve : même n° d'édition et au moins un nom de lieu en commun
// (« 51ème Course de Côte de St-Jean-du-Gard - Col St-Pierre » ↔ « 51èmeCourse de Côte Internationale St Jean du Gard… »).
const VIDES = new Set("course courses cote cotes de la le les du des en et sur nationale internationale pea montagne direct vivez finale montee essai essais samedi dimanche".split(" "));
const edition = (s) => +((norm(s).match(/(\d{1,3}) ?(?:eme|e) ?course/) || [])[1] || 0);
const lieux = (s) => new Set(norm(s).replace(/\d+ ?(?:eme|ere|er|e)(?=\s|course|$)/g, " ").replace(/course/g, " course ").split(" ").filter((w) => w.length >= 4 && !VIDES.has(w) && !/^\d+$/.test(w)));
const typeM = (m) => (/course/i.test(m.court) ? "C" : /essai/i.test(m.court) ? "E" : "?");
const numM = (m) => +((m.court.match(/\d+/) || [0])[0]);
function epreuveDuTitre(video, eps) {
  const ed = edition(video.titre); if (!ed) return null;
  const lv = lieux(video.titre), quand = Date.parse(video.date || "") || 0;
  return eps.filter((e) => edition(e.titre) === ed && [...lieux(e.titre)].some((w) => lv.has(w)))
    .sort((a, b) => Math.abs(Date.parse(a.debut) - quand) - Math.abs(Date.parse(b.debut) - quand))[0] || null;
}
function monteeDuTitre(video, ep) {
  const m = norm(video.titre).match(/(\d) ?(?:ere|eme|er|e)? montee d(?:e)? ?(essai|course)/);
  if (!m) return null;
  return ep.montees.find((x) => typeM(x) === (m[2] === "course" ? "C" : "E") && numM(x) === +m[1]) || null;
}
const dansDirect = (f, video, decal = 0) => {
  const fin = video.fin || (video.duree ? video.debut + video.duree : null);
  return fin ? f.heures.filter((h) => h + decal >= video.debut && h + decal <= fin).length : 0;
};

// 1) Par le titre (épreuve + n° et type de montée).
// 2) Sinon par l'heure : un direct sans montée dans le titre (« Vivez la … Dimanche ») est rattaché à toute
//    montée dont au moins 3 arrivées tombent pendant le direct.
// Si le titre désigne une montée dont les heures enregistrées tombent un jour à côté du direct, le programme
// PatrickSoft s'était trompé de jour : les heures sont recalées plus bas, passage par passage.

function associer(video, eps) {
  const ep = epreuveDuTitre(video, eps);
  if (ep) {
    const montee = monteeDuTitre(video, ep);
    if (montee) {
      const f = ep.fenetres.find((x) => x.es === montee.es);
      return [{ ep, montee }];
    }
  }
  if (video.debut) {
    const res = [];
    for (const e of ep ? [ep] : eps) for (const f of e.fenetres) {
      if (dansDirect(f, video) < 3) continue;
      const montee = e.montees.find((m) => m.es === f.es) || e.montees.find((m) => norm(m.nom) === norm(f.nom));
      if (montee) res.push({ ep: e, montee });
    }
    return res;
  }
  return [];
}

// Avec l'API on relit toute la chaîne : on repart de zéro (corrige d'éventuels anciens rattachements).
const base = process.env.YT_CLE ? { chaine: null, epreuves: {} } : lireJson(FICHIER, { chaine: null, epreuves: {} });
const { idChaine, videos } = process.env.YT_CLE ? await toutesLesVideos() : await videosRecentes();
console.log(`Chaîne ${idChaine || "?"} : ${videos.length} vidéos lues (${process.env.YT_CLE ? "API" : "RSS"})`);
const toutes = epreuves();
// Les vidéos sont rattachées aux montées CFM ; les épreuves VHC (même week-end, mêmes directs) en profitent via leur épreuve CFM.
const eps = toutes.filter((e) => !e.cfm);
let ajouts = 0, sans = 0;
for (const v of videos) {
  const as = associer(v, eps);
  if (!as.length) { sans++; if (process.env.YT_CLE) console.log(`  · sans montée : ${v.id} ${v.date || ""} ${v.debut ? "direct" : ""} « ${v.titre} »`); continue; }
  for (const a of as) {
    const parEp = (base.epreuves[a.ep.id] ||= {});
    // Une montée peut avoir plusieurs vidéos (direct relancé après une longue interruption) : on les garde toutes.
    const entree = (parEp[a.montee.es] ||= { nom: a.montee.nom, videos: [] });
    if (entree.id) { entree.videos = [{ id: entree.id, titre: entree.titre, date: entree.date }]; delete entree.id; delete entree.titre; delete entree.date; }
    const fiche = { id: v.id, titre: v.titre, date: v.date, ...(v.debut ? { debut: v.debut, fin: v.fin, duree: v.duree } : {}) };
    const k = entree.videos.findIndex((x) => x.id === v.id);
    if (k >= 0) { entree.videos[k] = { ...entree.videos[k], ...fiche }; continue; }
    entree.videos.push(fiche);
    entree.videos.sort((x, y) => (x.date || "").localeCompare(y.date || ""));
    ajouts++;
    console.log(`  ✓ ${a.ep.titre} · ${a.montee.court} → ${v.id}  « ${v.titre} »`);
  }
}
if (idChaine) base.chaine = idChaine;
fs.writeFileSync(FICHIER, JSON.stringify(base, null, 1));
// Corrections de jour : on décale les heures de la montée dans le fichier chrono.
// Jours des heures de passage, vérifiés avec les directs. Le programme PatrickSoft se trompe parfois de jour,
// et une montée peut être coupée en deux jours (Course 1 commencée le samedi soir, finie le dimanche matin).
// Chaque passage qui tombe hors des directs de sa montée mais pile dedans un jour avant/après est décalé
// d'un jour. Si toute l'épreuve est décalée, les montées sans vidéo le sont aussi.
const UNJOUR = 864e5;
for (const ep of eps) {
  const vids = base.epreuves[ep.id]; if (!vids) continue;
  const fichier = path.join(DATA, ep.debut.slice(0, 4), `${ep.id}-chrono.json`);
  const ch = lireJson(fichier, null); if (!ch?.montees) continue;
  let modif = false; const bilan = [];
  for (const m of Object.values(ch.montees)) {
    const fen = (vids[m.es]?.videos || []).filter((v) => v.debut && (v.fin || v.duree)).map((v) => [v.debut - 6e5, (v.fin || v.debut + v.duree) + 6e5]);
    if (!fen.length) continue;
    const dedans = (h) => fen.some(([a, b]) => h >= a && h <= b);
    const n = { ok: 0, [-UNJOUR]: 0, [UNJOUR]: 0, total: 0 };
    for (const p of m.passages) {
      if (!p.heure) continue; n.total++;
      if (dedans(p.heure)) { n.ok++; continue; }
      for (const d of [-UNJOUR, UNJOUR]) if (dedans(p.heure + d)) { p.heure += d; if (p.depart) p.depart += d; n[d]++; modif = true; break; }
    }
    bilan.push(n);
    if (n[-UNJOUR] || n[UNJOUR]) console.log(`  ↻ ${ep.titre} · ${m.nom} : ${n[-UNJOUR] + n[UNJOUR]} passage(s) sur ${n.total} recalé(s) d'un jour sur le direct`);
  }
  // toute l'épreuve décalée du même jour → montées sans vidéo aussi
  for (const d of [-UNJOUR, UNJOUR]) {
    if (!bilan.length || !bilan.every((n) => n.total && n[d] / n.total >= 0.9)) continue;
    for (const m of Object.values(ch.montees)) {
      if ((vids[m.es]?.videos || []).some((v) => v.debut)) continue;
      for (const p of m.passages) { if (p.heure) p.heure += d; if (p.depart) p.depart += d; }
      if (m.jour) m.jour = new Date(Date.parse(m.jour + "T12:00:00Z") + d).toISOString().slice(0, 10);
      modif = true;
      console.log(`  ↻ ${ep.titre} · ${m.nom} (sans vidéo) : décalée de ${d > 0 ? "+" : "−"}1 jour comme le reste de l'épreuve`);
    }
  }
  if (modif) fs.writeFileSync(fichier, JSON.stringify(ch, null, 1));
}
