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

// Toutes les épreuves connues (calendriers + épreuves suivies hors championnat)
function epreuves() {
  const liste = [];
  for (const an of fs.readdirSync(DATA).filter((d) => /^\d{4}$/.test(d))) {
    for (const f of fs.readdirSync(path.join(DATA, an)).filter((f) => /^\d+\.json$/.test(f))) {
      const ep = lireJson(path.join(DATA, an, f), null);
      if (ep?.titre && ep.montees?.length) liste.push(ep);
    }
  }
  return liste;
}

function associer(video, eps) {
  const t = norm(video.titre);
  // l'épreuve dont le titre complet (avec le n° d'édition, propre à chaque année) est dans le titre de la vidéo
  const ep = eps.filter((e) => t.includes(norm(e.titre))).sort((a, b) => norm(b.titre).length - norm(a.titre).length)[0];
  if (!ep) return null;
  const montee = ep.montees.find((m) => t.includes(norm(m.nom)));
  return montee ? { ep, montee } : null;
}

const base = lireJson(FICHIER, { chaine: null, epreuves: {} });
const { idChaine, videos } = await videosRecentes();
console.log(`Chaîne ${idChaine || "?"} : ${videos.length} vidéos lues`);
const eps = epreuves();
let ajouts = 0;
for (const v of videos) {
  const a = associer(v, eps);
  if (!a) continue;
  const parEp = (base.epreuves[a.ep.id] ||= {});
  // Une montée peut avoir plusieurs vidéos (direct relancé après une longue interruption) : on les garde toutes.
  const entree = (parEp[a.montee.es] ||= { nom: a.montee.nom, videos: [] });
  if (entree.id) { entree.videos = [{ id: entree.id, titre: entree.titre, date: entree.date }]; delete entree.id; delete entree.titre; delete entree.date; }
  if (entree.videos.some((x) => x.id === v.id)) continue;
  entree.videos.push({ id: v.id, titre: v.titre, date: v.date });
  entree.videos.sort((x, y) => (x.date || "").localeCompare(y.date || ""));
  ajouts++;
  console.log(`  ✓ ${a.ep.titre} · ${a.montee.court} → ${v.id}`);
}
if (idChaine) base.chaine = idChaine;
fs.writeFileSync(FICHIER, JSON.stringify(base, null, 1));
console.log(`${ajouts} vidéo(s) associée(s)`);
