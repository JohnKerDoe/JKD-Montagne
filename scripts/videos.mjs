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

// 1) Par l'heure (le plus sûr) : un direct est rattaché à toute montée dont au moins 3 arrivées tombent
//    pendant le direct. Un direct de toute la journée peut ainsi servir à plusieurs montées.
// 2) Sinon par le titre : titre complet de l'épreuve (avec n° d'édition) + nom de la montée.
function associer(video, eps) {
  if (video.debut) {
    const fin = video.fin || (video.duree ? video.debut + video.duree : null);
    if (fin) {
      const res = [];
      for (const ep of eps) for (const f of ep.fenetres) {
        if (f.heures.filter((h) => h >= video.debut && h <= fin).length < 3) continue;
        const montee = ep.montees.find((m) => m.es === f.es) || ep.montees.find((m) => norm(m.nom) === norm(f.nom));
        if (montee) res.push({ ep, montee });
      }
      if (res.length) return res;
    }
  }
  const t = norm(video.titre);
  const ep = eps.filter((e) => t.includes(norm(e.titre))).sort((a, b) => norm(b.titre).length - norm(a.titre).length)[0];
  if (!ep) return [];
  const montee = ep.montees.find((m) => t.includes(norm(m.nom)));
  return montee ? [{ ep, montee }] : [];
}

const base = lireJson(FICHIER, { chaine: null, epreuves: {} });
const { idChaine, videos } = process.env.YT_CLE ? await toutesLesVideos() : await videosRecentes();
console.log(`Chaîne ${idChaine || "?"} : ${videos.length} vidéos lues (${process.env.YT_CLE ? "API" : "RSS"})`);
const eps = epreuves();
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
console.log(`${ajouts} vidéo(s) associée(s), ${sans} sans montée trouvée`);
