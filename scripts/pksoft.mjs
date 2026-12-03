// Lecture des pages de 5.pksoft.fr (PatrickSoft) — aucune dépendance.
export const BASE_URL = "https://5.pksoft.fr";
export const CATEGORIE_CFM = 12; // « Courses de Côte Championnat de France »
export const CATEGORIE_COTES = 13; // « Courses de Côte » (dont les épreuves VHC)
const UA = "Mozilla/5.0 (compatible; JKD-Montagne/1.0; +https://github.com/JohnKerDoe/JKD-Montagne)";

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export async function telecharger(chemin, { essais = 3, entetes = {} } = {}) {
  for (let i = 1; i <= essais; i++) {
    try {
      const r = await fetch(BASE_URL + chemin, { headers: { "User-Agent": UA, ...entetes } });
      if (r.status === 304) return { statut: 304, texte: null, etag: r.headers.get("etag") };
      if (r.status === 404) return { statut: 404, texte: null };
      if (r.status === 429) { await pause(30000); continue; }
      if (!r.ok) throw new Error("HTTP " + r.status);
      return { statut: r.status, texte: await r.text(), etag: r.headers.get("etag") };
    } catch (e) {
      if (i === essais) throw e;
      await pause(3000 * i);
    }
  }
  return { statut: 429, texte: null };
}

// ---------- Outils texte ----------
const ENTITES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function decoder(s) {
  return (s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITES[n.toLowerCase()] ?? m);
}
export const texte = (html) => decoder((html || "").replace(/<\/?(strong|sup|em|b|i|a)\b[^>]*>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const attr = (bloc, nom) => { const m = bloc.match(new RegExp(nom + '="([^"]*)"')); return m ? decoder(m[1]) : null; };
const span = (bloc, classe) => { const m = bloc.match(new RegExp('<span class="' + classe + '[^"]*"[^>]*>([\\s\\S]*?)</span>\\s*(?=<span|</div>|$)')); return m ? texte(m[1]) : ""; };

// "04/12/26" -> "2026-12-04"
export function dateIso(jjmmaa) {
  const m = (jjmmaa || "").match(/(\d{2})\/(\d{2})\/(\d{2})/);
  return m ? `20${m[3]}-${m[2]}-${m[1]}` : null;
}
// "2:14,433" / "2:14.433" / "14.433" -> millisecondes
export function tempsMs(s) {
  const m = (s || "").replace(",", ".").match(/(?:(\d+):)?(\d+)\.(\d+)/);
  if (!m) return null;
  return ((+(m[1] || 0)) * 60 + +m[2]) * 1000 + Math.round(+("0." + m[3]) * 1000);
}

// ---------- Liste des épreuves ----------
// Retourne { direct: [...], avenir: [...], archives: [...] } ; chaque élément {base, id, titre, debut, fin, club, image}
export function lireListe(html) {
  const sections = {};
  const parties = html.split(/<section aria-labelledby="t-/);
  for (const p of parties.slice(1)) {
    const nom = p.slice(0, p.indexOf('"'));
    const lignes = [];
    for (const m of p.matchAll(/<a class="ligne"[^>]*href="\/meeting\/(\d+)\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const b = m[3];
      const titre = texte((b.match(/col-titre[^>]*>([\s\S]*?)<\/span>\s*<span class="col-date/) || [])[1]);
      const dates = texte((b.match(/col-date[^>]*>([\s\S]*?)<\/span>/) || [])[1]).split(/\s*[–-]\s*/);
      const img = (b.match(/<img src="([^"]+)"/) || [])[1];
      lignes.push({
        base: +m[1], id: +m[2], titre,
        debut: dateIso(dates[0]), fin: dateIso(dates[1] || dates[0]),
        club: texte((b.match(/col-club[^>]*>([\s\S]*?)<\/span>/) || [])[1]),
        image: img ? BASE_URL + decoder(img) : null,
        enCours: texte((b.match(/col-encours[^>]*>([\s\S]*?)<\/span>\s*<\/a>/) || [])[1]) || null,
      });
    }
    sections[nom] = lignes;
  }
  return sections;
}

// ---------- En-tête d'une épreuve ----------
export function lireEntete(html) {
  const tdb = html.match(/<div class="tableau-bord"([\s\S]*?)>/);
  const titre = texte((html.match(/<h1 class="titre-meeting">([\s\S]*?)<\/h1>/) || [])[1]);
  const sousTitre = texte((html.match(/<div class="sous-titre titre-meeting">([\s\S]*?)<\/div>\s*<\/div>/) || [])[1]);
  const dates = texte((html.match(/<p class="tdb-dates">([\s\S]*?)<span/) || [])[1]).split(/\s*[–-]\s*/);
  const statut = texte((html.match(/<span class="pastille[^"]*">([\s\S]*?)<\/span>/) || [])[1]);
  return {
    titre, sousTitre, statut,
    etat: tdb ? +attr(tdb[1], "data-etat") : null,
    version: tdb ? attr(tdb[1], "data-version") : null,
    debut: dateIso(dates[0]), fin: dateIso(dates[1] || dates[0]),
  };
}

// ---------- Programme ----------
export function lireProgramme(html) {
  const jours = [];
  for (const j of html.matchAll(/<section class="programme-jour[^"]*">([\s\S]*?)<\/section>/g)) {
    const jour = texte((j[1].match(/<h2 class="programme-titre">([\s\S]*?)<span/) || [])[1]);
    for (const l of j[1].matchAll(/<li class="prog-li">([\s\S]*?)<\/li>/g)) {
      const b = l[1];
      const es = (b.match(/classements\?es=(\d+)/) || [])[1];
      jours.push({
        jour,
        es: es ? +es : null,
        final: /classements\?final=1/.test(b) && !es,
        court: texte((b.match(/<span class="puce[^"]*">([\s\S]*?)<\/span>/) || [])[1]),
        nom: texte((b.match(/<span class="programme-nom">([\s\S]*?)<\/span>/) || [])[1]),
        km: parseFloat(((b.match(/info-km">[\s\S]*?<\/svg>([\d,]+)/) || [])[1] || "").replace(",", ".")) || null,
        heure: (b.match(/info-heure">[\s\S]*?<\/svg>(\d{2}:\d{2})/) || [])[1] || null,
        statut: texte((b.match(/<a class="statut[^"]*"[^>]*>([\s\S]*?)<\/a>/) || [])[1]) || texte((b.match(/<span class="statut[^"]*"[^>]*>([\s\S]*?)<\/span>/) || [])[1]),
      });
    }
  }
  return jours;
}

// ---------- Classements ----------
export function lirePuces(html) {
  const puces = [];
  for (const m of html.matchAll(/<a class="clt-puce([^"]*)" href="[^"]*classements\?(es=(\d+)|final=1)"([^>]*)>\s*<b>([\s\S]*?)<\/b>/g)) {
    const titre = decoder((m[4].match(/title="([^"]*)"/) || [])[1] || "");
    puces.push({ es: m[3] ? +m[3] : null, final: !m[3], statut: (m[1].match(/statut-(\w+)/) || [])[1] || null, nom: titre.split(" – ")[0], court: texte(m[5]) });
  }
  return puces;
}

export function lireClassement(html) {
  const lignes = [];
  const zone = html.slice(html.indexOf('class="clt-table"'));
  const km = parseFloat((zone.match(/data-km="([\d.]+)"/) || [])[1]) || null;
  const sections = zone.split(/<h3 class="clt-section-titre">/).slice(1);
  for (const sec of sections) {
    const serie = texte(sec.slice(0, sec.indexOf("<span")));
    for (const m of sec.matchAll(/<div class="clt-ligne" role="row"[^>]*data-num="(\d+)"(?: data-t="(\d*)")?[^>]*>([\s\S]*?)<span class="c-ann">([\s\S]*?)<\/span>\s*<\/div>/g)) {
      const b = m[3];
      lignes.push({
        pos: parseInt(texte((b.match(/<span class="c-pos">([\s\S]*?)<\/span>/) || [])[1])) || null,
        num: +m[1],
        pilote: texte((b.match(/<span class="c-eq">\s*<b>([\s\S]*?)<\/b>/) || [])[1]),
        voiture: texte((b.match(/<span class="c-voit">([\s\S]*?)<\/span>/) || [])[1]),
        grp: texte((b.match(/<span class="grp">([\s\S]*?)<\/span>/) || [])[1]),
        cla: texte((b.match(/<span class="cla">([\s\S]*?)<\/span>/) || [])[1]),
        t: m[2] ? +m[2] : tempsMs(texte((b.match(/<span class="c-t">([\s\S]*?)<\/span>\s*<\/span>/) || [])[1])),
        temps: texte((b.match(/<span class="c-t">\s*<span>([\s\S]*?)<\/span>/) || [])[1]),
        serie,
        annexes: [...m[4].matchAll(/<i class="annexe[^>]*>([\s\S]*?)<\/i>/g)].map((a) => texte(a[1])).filter(Boolean),
      });
    }
  }
  return { km, lignes };
}

// ---------- Départs ----------
export function lireListesDepart(html) {
  return [...html.matchAll(/<select name="l">([\s\S]*?)<\/select>/g)].flatMap((s) =>
    [...s[1].matchAll(/<option value="(\d+)"[^>]*>([\s\S]*?)<\/option>/g)].map((o) => ({ l: +o[1], nom: texte(o[2]) })));
}
export function lireDeparts(html) {
  const zone = html.slice(html.indexOf('class="eng-zone"'));
  const ordre = [];
  for (const sec of zone.split(/<h3 class="clt-section-titre">/).slice(1)) {
    const groupe = texte(sec.slice(0, sec.indexOf("<span")));
    for (const m of sec.matchAll(/<div class="clt-ligne" role="row" data-num="(\d+)">([\s\S]*?)<\/div>/g)) {
      const b = m[2];
      ordre.push({
        num: +m[1], groupe,
        pilote: texte((b.match(/<span class="c-eq">\s*<b>([\s\S]*?)<\/b>/) || [])[1]),
        voiture: texte((b.match(/<span class="c-voit">([\s\S]*?)<\/span>/) || [])[1]),
        grp: texte((b.match(/<span class="grp">([\s\S]*?)<\/span>/) || [])[1]),
        cla: texte((b.match(/<span class="cla">([\s\S]*?)<\/span>/) || [])[1]),
      });
    }
  }
  return ordre;
}

// ---------- Direct (course de côte) ----------
export function lireDirect(html) {
  const tables = html.match(/<div id="dir-tables"([^>]*)>/);
  if (!tables) return null;
  const heure = +attr(tables[1], "data-heure") || null;
  const montee = texte((html.match(/<div class="dcc-titre">\s*<h1>([\s\S]*?)<\/h1>/) || [])[1]);
  const activite = texte((html.match(/<span class="dcc-activite">([\s\S]*?)<\/span>/) || [])[1]);
  const suivi = html.slice(html.indexOf('dcc-suivi'), html.indexOf('</section>', html.indexOf('dcc-suivi')));
  const lignes = [];
  for (const m of suivi.matchAll(/<div class="dcc-ligne( dernier)?" data-num="(\d+)"[^>]*>([\s\S]*?)<span class="c-cumul">/g)) {
    const b = m[3];
    const temps = texte((b.match(/<span class="c-temps">([\s\S]*?)<\/span>/) || [])[1]);
    // commentaire du direct (ex. « SRSG Poste 15 », « Méca au départ »), affiché pendant la course
    const cmt = texte((b.match(/<span class="c-cmt">([\s\S]*?)<\/span>/) || [])[1]) || null;
    lignes.push({ num: +m[2], dernier: !!m[1], temps, t: tempsMs(temps), cmt });
  }
  return { heure, montee, activite, dernier: +attr(tables[1], "data-dernier") || null, lignes };
}

// ---------- Onglet Abandons : motif par pilote (seulement les motifs précis) ----------
// /meeting/<base>/<id>/abandons  →  { 117: "Problème mécanique", … }
export function lireAbandons(html) {
  const motifs = {};
  const liens = [...html.matchAll(/\/pilote\/(\d+)/g)];
  for (let i = 0; i < liens.length; i++) {
    const bloc = texte(html.slice(liens[i].index, liens[i + 1]?.index ?? liens[i].index + 3000)).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const num = +liens[i][1];
    if (motifs[num]) continue;
    if (/meca/.test(bloc)) motifs[num] = "Problème mécanique";
    else if (/sortie de route|srsg|sortie/.test(bloc)) motifs[num] = "Sortie de route";
  }
  return motifs;
}

// ---------- Fiche pilote : heures exactes de départ et d'arrivée de chaque montée ----------
// /meeting/<base>/<id>/pilote/<num>  →  [{ nom, depart: "13:13:34,084", arrivee: "13:15:51,559", t }]
export function lirePilote(html) {
  const lignes = [];
  for (const m of html.matchAll(/<div class="pil-ligne " role="row">([\s\S]*?)<\/div>/g)) {
    const b = m[1];
    const val = (c) => texte((b.match(new RegExp(`<span class="${c}">([\\s\\S]*?)</span>`)) || [])[1]);
    const depart = val("p-dep"), arrivee = val("p-arr");
    lignes.push({
      nom: val("p-nom"),
      depart: /\d{1,2}:\d{2}:\d{2}/.test(depart) ? depart : null,
      arrivee: /\d{1,2}:\d{2}:\d{2}/.test(arrivee) ? arrivee : null,
      t: tempsMs(texte((b.match(/<span class="p-te">[\s\S]*?<b>([\s\S]*?)<\/b>/) || [])[1])),
    });
  }
  return lignes;
}
// "13:15:51,559" → secondes depuis minuit (avec les millièmes)
export function secondesDuJour(hms) {
  const m = (hms || "").replace(",", ".").match(/(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null;
}
// Date + heure de Paris → instant (ms)
export function parisVersInstant(dateIso, secondes) {
  const [a, mo, j] = dateIso.split("-").map(Number);
  const naif = Date.UTC(a, mo - 1, j) + Math.round(secondes * 1000);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
    .formatToParts(new Date(naif)).map((x) => [x.type, +x.value]));
  const vuParis = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) + (naif % 1000);
  return naif - (vuParis - naif);
}
