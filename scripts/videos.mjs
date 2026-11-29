// Associe les vidéos de la chaîne YouTube « FFSA MONTAGNE OFFICIEL » aux montées PatrickSoft.
// Titre type : « #Direct : 1ère Montée de course de la 66ème Course de Côte du Mont-Dore / Chambon-sur-Lac »
// Résultat : data/videos.json  { "<id épreuve>": { "<es>": { id, titre, date } } }
import fs from "node:fs";
import path from "node:path";

const DATA = path.resolve("data");
const FICHIER = path.join(DATA, "videos.json");
const POIGNEE = "ffsamontagne2025";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

const lireJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const norm = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const decoder = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

async function texte(url) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9", Cookie: "CONSENT=YES+cb; SOCS=CAI" } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}

// Vidéos récentes : flux RSS (15 dernières) + onglets Directs et Vidéos de la chaîne (~30 chacun)
async function videosRecentes(base) {
  const vues = new Map();
  let idChaine = base.chaine;
  if (!idChaine) {
    const page = await texte(`https://www.youtube.com/@${POIGNEE}`);
    idChaine = (page.match(/"externalId":"(UC[\w-]{22})"/) || page.match(/channel\/(UC[\w-]{22})/) || [])[1];
  }
  if (idChaine) {
    try {
      const rss = await texte(`https://www.youtube.com/feeds/videos.xml?channel_id=${idChaine}`);
      for (const e of rss.split("<entry>").slice(1)) {
        const id = (e.match(/<yt:videoId>([\w-]{11})</) || [])[1];
        const titre = decoder((e.match(/<title>([^<]*)</) || [])[1] || "");
        const date = (e.match(/<published>([^<]*)</) || [])[1] || null;
        if (id) vues.set(id, { id, titre, date });
      }
    } catch (e) { console.log("RSS :", e.message); }
  }
  for (const onglet of ["streams", "videos"]) {
    try {
      const page = await texte(`https://www.youtube.com/@${POIGNEE}/${onglet}`);
      // dans ytInitialData : "videoId":"xxx" … "title":{"runs":[{"text":"…"}]
      for (const m of page.matchAll(/"videoId":"([\w-]{11})"[^{}]{0,400}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/g)) {
        if (!vues.has(m[1])) vues.set(m[1], { id: m[1], titre: JSON.parse(`"${m[2]}"`), date: null });
      }
    } catch (e) { console.log(onglet, ":", e.message); }
  }
  return { idChaine, videos: [...vues.values()] };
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
const { idChaine, videos } = await videosRecentes(base);
console.log(`Chaîne ${idChaine || "?"} : ${videos.length} vidéos lues`);
const eps = epreuves();
let ajouts = 0;
for (const v of videos) {
  const a = associer(v, eps);
  if (!a) continue;
  const parEp = (base.epreuves[a.ep.id] ||= {});
  if (parEp[a.montee.es]?.id === v.id) continue;
  parEp[a.montee.es] = { id: v.id, nom: a.montee.nom, titre: v.titre, date: v.date };
  ajouts++;
  console.log(`  ✓ ${a.ep.titre} · ${a.montee.court} → ${v.id}`);
}
if (idChaine) base.chaine = idChaine;
fs.writeFileSync(FICHIER, JSON.stringify(base, null, 1));
console.log(`${ajouts} vidéo(s) associée(s)`);
