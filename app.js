// JKD Montagne — Championnat de France de la Montagne
"use strict";

// Version de l'appli (à augmenter à chaque mise à jour, comme VERSION dans sw.js)
const VERSION_APP = "1.45";
const DATE_VERSION = "3 décembre 2026";

const $ = (s, r = document) => r.querySelector(s);
const vue = $("#vue");
const titre = $("#titre");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Stockage local ----------
// Clés propres à l'appareil, jamais synchronisées (jetons, thème, caches, mécanique de synchro)
const SYNC_LOCAL = /^(jeton|cleYouTube|theme|majIgnoree|maj|synchro\.|ytInfo\.)/;
const memo = {
  lire(k, d) { try { const v = localStorage.getItem("jkdm." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  ecrire(k, v) {
    try { localStorage.setItem("jkdm." + k, JSON.stringify(v)); } catch { }
    if (!SYNC_LOCAL.test(k)) { try { const m = JSON.parse(localStorage.getItem("jkdm.maj") || "{}"); m[k] = Date.now(); localStorage.setItem("jkdm.maj", JSON.stringify(m)); } catch { } planifierSynchro(); }
  },
};
const favoris = new Set(memo.lire("favoris", []));
const estFavori = (nom) => favoris.has(nom);
function basculerFavori(nom) {
  favoris.has(nom) ? favoris.delete(nom) : favoris.add(nom);
  memo.ecrire("favoris", [...favoris]);
}

// ---------- Anti-spoil ----------
const resultatsVus = new Set(memo.lire("resultatsVus", []));
const resultatsVisibles = (id) => resultatsVus.has(+id);
function montrerResultats(id) { resultatsVus.add(+id); memo.ecrire("resultatsVus", [...resultatsVus]); }
function masquerResultats(id) { resultatsVus.delete(+id); memo.ecrire("resultatsVus", [...resultatsVus]); }

// ---------- Données ----------
const cache = new Map();
async function charger(chemin, { frais = false } = {}) {
  if (!frais && cache.has(chemin)) return cache.get(chemin);
  try {
    const r = await fetch("data/" + chemin, { cache: "no-cache" });
    const j = r.ok ? await r.json() : null;
    cache.set(chemin, j);
    return j;
  } catch { return cache.get(chemin) ?? null; }
}

// ---------- Formats ----------
// Nom de famille = mots en majuscules (« DE PIERO Charly » → « DE PIERO »).
function nomFamille(p) { const m = (p || "").split(" "), nom = []; for (const w of m) { if (w && w === w.toUpperCase()) nom.push(w); else break; } return esc((nom.length ? nom : m.slice(0, 1)).join(" ")); }
const MOIS = ["janv.", "févr.", "mars", "avril", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const auj = () => new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());
const jourMois = (iso) => { const [, m, j] = iso.split("-"); return { j: +j, m: MOIS[+m - 1] }; };
function chrono(ms) {
  if (ms == null) return "";
  const m = Math.floor(ms / 60000), s = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return m ? `${m}:${s}` : (ms / 1000).toFixed(3);
}
const ecart = (ms) => (ms > 0 ? "+" + chrono(ms) : "");
const nomCourt = (titre) => titre.replace(/^\d+\s*(ème|e|er)\s*/i, "").replace(/^Course de Côte\s*(Nationale\s*)?(PEA\s*)?(de |du |des |d')?/i, "").trim() || titre;
const etatEpreuve = (e) => (e.debut <= auj() && auj() <= e.fin ? "encours" : e.fin < auj() ? "termine" : "avenir");

// ---------- Navigation ----------
let nettoyage = [];
function quitterVue() { nettoyage.forEach((f) => f()); nettoyage = []; }
function entete(t, retour) {
  titre.innerHTML = t;
  $("#retour").hidden = !retour;
  $("#retour").onclick = () => (history.length > 1 ? history.back() : (location.hash = retour));
}
function marquerBarre(nom) {
  document.querySelectorAll(".barre a").forEach((a) => a.dataset.nom === nom ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
}
async function router() {
  quitterVue();
  document.body.classList.remove("ecran-video");
  $("#choix-annee").hidden = true;
  const [, page, a, b, c, d] = location.hash.split("/");
  window.scrollTo(0, 0);
  if (page === "e") return vueEpreuve(a, b, c);
  if (page === "v") return vueVideo(a, b, c, d);
  if (page === "p") return vueFiche(a, b);
  if (page === "cmp") return vueComparer(a, b, c);
  if (page === "c") return vueChampionnat(a, b);
  if (page === "rs") return vueResume(a, b, c);
  if (page === "f") return vueFavoris();
  if (page === "r") return vueReglages();
  return vueAccueil(page === "s" ? a : null);
}
window.addEventListener("hashchange", router);

// ---------- Accueil : prochaine manche + saison ----------
async function vueAccueil(anneeDemandee) {
  marquerBarre("saison");
  entete("JKD <b>Montagne</b>");
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  const index = await charger("index.json");
  const annees = index?.annees || [];
  if (!annees.length) { vue.innerHTML = `<p class="vide-msg">Les données ne sont pas encore disponibles. Reviens dans quelques minutes.</p>`; return; }

  // Calendrier PatrickSoft, complété par le calendrier FFSA (prevu.json) tant que PatrickSoft n'a pas créé les épreuves.
  const saisons = await Promise.all(annees.map(async (a) => {
    const [cal, prevu] = await Promise.all([charger(`${a}/calendrier.json`), charger(`${a}/prevu.json`)]);
    const pk = cal?.epreuves || [];
    const extra = (prevu?.epreuves || []).filter((p) => !pk.some((e) => e.debut <= p.fin && p.debut <= e.fin))
      .map((p) => ({ ...p, prevu: true, titre: p.nom, club: "" }));
    return { epreuves: [...pk, ...extra].sort((x, y) => x.debut.localeCompare(y.debut)) };
  }));
  const toutes = saisons.flatMap((s) => s?.epreuves || []);
  const prochaine = toutes.find((e) => e.fin >= auj());
  const anneeDefaut = prochaine && toutes.some((e) => e.debut.startsWith(prochaine.debut.slice(0, 4)) && e.fin < auj()) ? +prochaine.debut.slice(0, 4) : annees.find((a) => saisons[annees.indexOf(a)]?.epreuves?.some((e) => e.fin < auj())) || annees[0];
  const annee = +anneeDemandee || anneeDefaut;

  const sel = $("#choix-annee");
  sel.hidden = false;
  sel.innerHTML = annees.map((a) => `<option ${a === annee ? "selected" : ""}>${a}</option>`).join("");
  sel.onchange = () => (location.hash = "#/s/" + sel.value);

  let html = "";
  // Reprendre la dernière vidéo regardée, avec tous ses réglages
  const rep = memo.lire("reprise", null);
  if (rep && Date.now() - rep.quand < 60 * 864e5) {
    const h = Math.floor(rep.pos / 3600), mi = Math.floor((rep.pos % 3600) / 60), se = Math.floor(rep.pos % 60);
    const pos = (h ? h + ":" + String(mi).padStart(2, "0") : mi) + ":" + String(se).padStart(2, "0");
    html += `<a class="reprendre" href="#/v/${rep.annee}/${rep.id}/${rep.es}"><span class="rp-icone">▶</span>
      <span><b>Reprendre</b><br>${esc(rep.titre)} · ${esc(rep.court)} · à ${pos}</span></a>`;
  }
  if (prochaine) {
    const enCours = etatEpreuve(prochaine) === "encours";
    const jours = Math.round((new Date(prochaine.debut) - new Date(auj())) / 864e5);
    const d = jourMois(prochaine.debut), f = jourMois(prochaine.fin);
    html += `<h2>${enCours ? "En ce moment" : "Prochaine manche"}</h2>
      <a class="prochaine ${enCours ? "direct" : ""}" ${prochaine.prevu ? "" : `href="#/${enCours ? "v" : "e"}/${prochaine.debut.slice(0, 4)}/${prochaine.id}"`}>
        <span class="quoi">${d.j}${d.m !== f.m ? " " + d.m : ""} – ${f.j} ${f.m} ${prochaine.debut.slice(0, 4)}</span>
        <span class="nom">${esc(nomCourt(prochaine.titre))}</span>
        <span class="lieu">${prochaine.prevu ? "Calendrier FFSA · pas encore sur PatrickSoft" : "ASA " + esc(prochaine.club.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()))}</span>
        <span class="compte">${enCours ? "Direct" : jours <= 1 ? (jours === 1 ? "Demain" : "Aujourd'hui") : jours}${!enCours && jours > 1 ? "<small>jours</small>" : ""}</span>
      </a>`;
  } else {
    html += `<h2>Prochaine manche</h2><p class="discret">Le calendrier de la saison prochaine n'est pas encore publié sur PatrickSoft.</p>`;
  }

  const saison = saisons[annees.indexOf(annee)]?.epreuves || [];
  html += `<h2>Saison ${annee}</h2>`;
  html += saison.length ? `<ul class="saison">${saison.map((e) => {
    const etat = etatEpreuve(e), d = jourMois(e.debut);
    const lab = { termine: "Terminé", encours: "En cours", avenir: "À venir" }[etat];
    if (e.prevu) return `<li class="prevue"><div class="ligne-saison">
      <span class="date"><span>${d.j}</span>${d.m}</span>
      <span><span class="titre">${esc(e.nom)}</span><br><span class="club">Calendrier FFSA</span></span>
      <span class="etiquette avenir">Prévu</span></div></li>`;
    return `<li class="${etat === "termine" ? "passee" : ""}"><a href="#/e/${annee}/${e.id}">
      <span class="date"><span>${d.j}</span>${d.m}</span>
      <span><span class="titre">${esc(nomCourt(e.titre))}${e.vhc ? ` <small class="tag-vhc">+ VHC</small>` : ""}</span><br><span class="club">${esc(e.titre)}</span></span>
      <span class="etiquette ${etat}">${lab}</span></a></li>`;
  }).join("")}</ul>` : `<p class="vide-msg">Aucune manche publiée pour ${annee}.</p>`;
  vue.innerHTML = html;
}

// ---------- Classement (rendu commun) ----------
function lignesClassees(lignes) {
  // Positions recalculées par série, à partir des temps.
  const parSerie = new Map();
  for (const l of lignes) { if (!parSerie.has(l.serie)) parSerie.set(l.serie, []); parSerie.get(l.serie).push(l); }
  const res = [];
  for (const [serie, ls] of parSerie) {
    const avecT = ls.filter((l) => l.t).sort((a, b) => a.t - b.t);
    const sansT = ls.filter((l) => !l.t);
    avecT.forEach((l, i) => res.push({ ...l, rang: i + 1, ecart: l.t - avecT[0].t, serie }));
    sansT.forEach((l) => res.push({ ...l, rang: null, ecart: null, serie }));
  }
  return res;
}
function rendreClassement(lignes, { filtre = {}, neuf = null, saut = null, liens = true } = {}) {
  const q = (filtre.q || "").toLowerCase();
  const visibles = lignes.filter((l) =>
    (!filtre.serie || l.serie === filtre.serie) && (!filtre.grp || l.grp === filtre.grp) &&
    (!filtre.fav || estFavori(l.pilote)) &&
    (!q || l.pilote.toLowerCase().includes(q) || String(l.num) === q || l.voiture.toLowerCase().includes(q)));
  if (!visibles.length) return `<div class="clt"><p class="vide-msg">${lignes.length ? "Aucun pilote ne correspond à ce filtre." : "Pas encore de temps sur cette montée."}</p></div>`;
  let html = "", serie = null;
  for (const l of visibles) {
    if (l.serie !== serie) { serie = l.serie; html += `<div class="serie">${esc(serie)}</div>`; }
    html += `<div class="ligne ${estFavori(l.pilote) ? "fav" : ""} ${neuf === l.num ? "neuf" : ""}">
      <span class="pos">${l.rang ?? "–"}</span><span class="n">${l.num}</span>
      <span class="qui"><b>${liens ? `<a class="lien-pilote" href="${lienPilote(l.pilote)}">${esc(l.pilote)}</a>` : esc(l.pilote)}</b><small>${esc(l.voiture)} · ${esc(l.grp)} ${esc(l.cla)}</small></span>
      <span class="t">${l.t ? chrono(l.t) : "—"}<small>${l.rang > 1 ? ecart(l.ecart) : ""}</small></span>
      ${saut && saut(l) ? `<button class="saut" data-saut="${l.num}" aria-label="Revoir l'arrivée de ${esc(l.pilote)}">▶</button>` : ""}<button class="etoile" data-fav="${esc(l.pilote)}" aria-pressed="${estFavori(l.pilote)}" aria-label="Suivre ${esc(l.pilote)}">★</button>
    </div>`;
  }
  return `<div class="clt">${html}</div>`;
}
function brancherEtoiles(zone, rafraichir) {
  zone.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-fav]");
    if (!b) return;
    basculerFavori(b.dataset.fav);
    rafraichir();
  });
}
function filtresHtml(lignes, filtre) {
  const series = [...new Set(lignes.map((l) => l.serie))];
  const grps = [...new Set(lignes.map((l) => l.grp))].filter(Boolean).sort();
  return `<div class="filtres">
    ${series.length > 1 ? `<select data-f="serie"><option value="">Toutes séries</option>${series.map((s) => `<option ${filtre.serie === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>` : ""}
    <select data-f="grp"><option value="">Tous groupes</option>${grps.map((g) => `<option ${filtre.grp === g ? "selected" : ""}>${esc(g)}</option>`).join("")}</select>
    <select data-f="fav"><option value="">Tous les pilotes</option><option value="1" ${filtre.fav ? "selected" : ""}>Mes pilotes</option></select>
    <input type="search" data-f="q" placeholder="N°, pilote, voiture" value="${esc(filtre.q || "")}" enterkeyhint="search">
  </div>`;
}
function brancherFiltres(zone, filtre, rafraichir) {
  zone.addEventListener("input", (ev) => {
    const k = ev.target.dataset?.f;
    if (!k) return;
    filtre[k] = ev.target.value;
    memo.ecrire("filtre", { serie: filtre.serie, grp: filtre.grp, fav: filtre.fav });
    rafraichir(k !== "q");
  });
}

// ---------- Vue épreuve ----------
// Vidéo FFSA TV trouvée pour une montée ?
const videoDispo = (vj, id, m) => Object.entries(vj?.epreuves?.[id] || {}).some(([k, v]) => (+k === m.es || v.nom === m.nom) && (v.videos?.length || v.id));
const pastilleVideo = (ok) => `<i class="pv ${ok ? "ok" : "non"}" title="${ok ? "Vidéo disponible" : "Pas de vidéo"}"></i>`;
async function vueEpreuve(annee, id, esDemande) {
  marquerBarre("saison");
  entete("Épreuve", "#/s/" + annee);
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  const [ep, vj] = await Promise.all([charger(`${annee}/${id}.json`), charger("videos.json")]);
  if (!ep) { vue.innerHTML = `<p class="vide-msg">Cette épreuve n'est pas encore disponible.</p>`; return; }
  entete(esc(nomCourt(ep.titre)), "#/s/" + annee);
  // Bascule CFM / VHC (même week-end). Les vidéos sont celles de l'épreuve CFM.
  const idCfm = ep.cfm || +id, estVhc = !!ep.cfm;
  const bascule = ep.vhc || ep.cfm ? `<div class="mode bascule-vhc" role="group" aria-label="Championnat">
      <a class="bouton-seg" ${estVhc ? `href="#/e/${annee}/${idCfm}"` : `aria-current="true"`}>CFM</a>
      <a class="bouton-seg" ${estVhc ? `aria-current="true"` : `href="#/e/${annee}/${ep.vhc}"`}>VHC</a></div>` : "";
  const lienVideo = (es) => estVhc ? `#/v/${annee}/${idCfm}/vhc${es}` : `#/v/${annee}/${id}/${es}`;

  // Anti-spoil : les résultats d'une course restent masqués tant qu'on ne demande pas à les voir.
  if (!resultatsVisibles(id) && etatEpreuve(ep) !== "avenir" && ep.montees.some((m) => m.lignes.length)) {
    vue.innerHTML = `${bascule}
      <h2>${esc(ep.titre)}</h2>
      <p class="discret">${esc(ep.sousTitre)}</p>
      <div class="commandes"><a class="bouton fort" href="${lienVideo(ep.montees[0]?.es ?? "")}">▶ Regarder avec la vidéo</a></div>
      <h3>Programme</h3>
      <ul class="saison programme">${ep.montees.map((m) => `<li><a href="${lienVideo(m.es)}"><span class="date"><span style="font-size:20px">${esc(m.heure || "")}</span>${esc((m.jour || "").split(" ")[0] || "")}</span><span><span class="titre">${esc(m.nom || m.court)}</span><br><span class="club">${m.km ? m.km + " km" : ""}</span></span>${estVhc ? "" : videoDispo(vj, id, m) ? `<span class="etiquette dispo">▶ Vidéo</span>` : `<span class="etiquette indispo">Pas de vidéo</span>`}</a></li>`).join("")}</ul>
      <div class="aide" style="margin-top:16px"><p><b>Résultats masqués</b></p><p>Pour ne rien te gâcher si tu regardes la course en différé.</p>
        <button class="bouton" id="voir-resultats">Voir les résultats</button></div>`;
    $("#voir-resultats").onclick = () => { montrerResultats(id); vueEpreuve(annee, id, esDemande); };
    return;
  }

  const onglets = [...ep.montees, ...(ep.final ? [{ ...ep.final, es: "final", court: "Final" }] : [])];
  const avecTemps = onglets.filter((o) => o.lignes?.length && o.es !== "final");
  let choix = esDemande ? (esDemande === "final" ? "final" : +esDemande) : (ep.final?.lignes?.length ? "final" : (avecTemps.at(-1) || onglets[0] || {}).es);
  const filtre = { ...memo.lire("filtre", {}), q: "" };

  vue.innerHTML = `${bascule}
    <h2>${esc(ep.titre)}</h2>
    <p class="discret">${esc(ep.sousTitre)} · ${esc(ep.statut || "")}</p>
    <div class="commandes"><a class="bouton fort" id="regarder">▶ Regarder avec la vidéo</a><a class="bouton" id="resume">📋 Résumé de la montée</a><button class="bouton" id="masquer">Masquer les résultats</button></div>
    <div class="puces" role="group" aria-label="Montées">${onglets.map((o) => `<button data-es="${o.es}" class="${o.lignes?.length ? "" : "vide"}">${o.es !== "final" && !estVhc && etatEpreuve(ep) !== "avenir" ? pastilleVideo(videoDispo(vj, id, o)) : ""}${esc(o.court)}</button>`).join("")}</div>
    <div id="infos" class="discret"></div>
    <div id="zone-filtres"></div>
    <div id="zone-clt"></div>`;

  const afficher = (refiltres = true) => {
    const o = onglets.find((x) => x.es === choix) || onglets[0];
    if (!o) { $("#zone-clt").innerHTML = `<p class="vide-msg">Programme pas encore publié.</p>`; return; }
    vue.querySelectorAll(".puces button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.es === String(o.es))));
    $("#infos").textContent = [o.nom, o.km && o.km + " km", o.jour, o.heure].filter(Boolean).join(" · ");
    const lignes = o.es === "final" ? o.lignes.map((l) => ({ ...l, rang: l.pos, ecart: null })) : lignesClassees(o.lignes || []);
    if (o.es === "final") { const t1 = {}; lignes.forEach((l) => { t1[l.serie] ??= l.t; l.ecart = l.t - t1[l.serie]; }); }
    if (refiltres) $("#zone-filtres").innerHTML = o.lignes?.length ? filtresHtml(lignes, filtre) : "";
    $("#zone-clt").innerHTML = rendreClassement(lignes, { filtre });
    $("#regarder").href = lienVideo(o.es === "final" ? (avecTemps.at(-1)?.es || ep.montees[0]?.es || "") : o.es);
    $("#resume").hidden = o.es === "final" || !o.lignes?.length;
    $("#resume").href = `#/rs/${annee}/${id}/${o.es}`;
    history.replaceState(null, "", `#/e/${annee}/${id}/${o.es}`);
  };
  vue.querySelector(".puces").addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    choix = b.dataset.es === "final" ? "final" : +b.dataset.es; afficher();
  });
  brancherFiltres($("#zone-filtres"), filtre, afficher);
  brancherEtoiles($("#zone-clt"), () => afficher(false));
  $("#masquer").onclick = () => { masquerResultats(id); vueEpreuve(annee, id); };
  afficher();
}

// ---------- YouTube ----------
function idYoutube(url) {
  const m = (url || "").match(/(?:youtu\.be\/|v=|\/live\/|\/embed\/|\/shorts\/)([\w-]{11})/);
  return m ? m[1] : /^[\w-]{11}$/.test(url || "") ? url : null;
}
function debutYoutube(url) {
  const m = (url || "").match(/[?&]t=(?:(\d+)h)?(?:(\d+)m)?(\d+)s?/);
  return m ? (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + +m[3] : 0;
}
let apiYoutube = null;
function chargerApiYoutube() {
  if (apiYoutube) return apiYoutube;
  apiYoutube = new Promise((ok) => {
    window.onYouTubeIframeAPIReady = () => ok(window.YT);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(s);
  });
  return apiYoutube;
}

// ---------- VHC : même week-end, mêmes directs ----------
// PatrickSoft publie le Championnat de France de la Montagne VHC comme une épreuve à part (n° 3xx, autre
// programme). Pour la vidéo, chaque passage VHC est rangé dans la montée CFM pendant laquelle il a eu lieu
// (d'après les directs rattachés, sinon les heures de la montée), avec la série « VHC » : il est classé
// à part, dans le championnat VHC.
function fusionnerVhc(ep, ch, ev, cv, vids) {
  const grpsCfm = new Set(ep.montees.flatMap((m) => m.lignes.map((l) => l.grp)));
  const fen = ep.montees.map((m) => {
    const cm = Object.values(ch.montees || {}).find((x) => x.es === m.es || x.nom === m.nom);
    const hs = (cm?.passages || []).filter((p) => p.heure).map((p) => p.heure);
    const v = (Object.entries(vids || {}).find(([k, x]) => +k === m.es || x.nom === m.nom)?.[1]?.videos || [])
      .filter((x) => x.debut).map((x) => [x.debut, x.fin || x.debut + (x.duree || 0)]);
    return { m, cm, w: v.length ? v : hs.length ? [[Math.min(...hs) - 12e5, Math.max(...hs) + 12e5]] : [] };
  }).filter((x) => x.cm && x.w.length);
  let n = 0;
  ch.motifs = { ...(ch.motifs || {}), ...(cv.motifs || {}) };
  // infos des pilotes VHC (pour un abandon, absent des classements)
  ep.departs = [...ep.departs.filter((d) => d.nom !== "VHC"), { nom: "VHC", ordre: ev.departs.flatMap((d) => d.ordre).map((o) => ({ ...o, grp: grpsCfm.has(o.grp) ? o.grp + " VHC" : o.grp, vhc: true })) }];
  for (const vm of Object.values(cv.montees || {})) {
    const mv = ev.montees.find((x) => x.es === vm.es || x.nom === vm.nom); if (!mv) continue;
    for (const p of vm.passages || []) {
      if (p.abandon && p.depart) {
        const f = fen.find((x) => x.w.some(([a, b]) => p.depart >= a && p.depart <= b));
        if (f && !f.cm.passages.some((x) => x.num === p.num)) f.cm.passages.push({ ...p, vhcCourt: mv.court });
        continue;
      }
      if (!p.heure) continue;
      const f = fen.find((x) => x.w.some(([a, b]) => p.heure >= a && p.heure <= b));
      const l = mv.lignes.find((x) => x.num === p.num);
      if (!f || !l || f.m.lignes.some((x) => x.num === p.num)) continue;
      f.m.lignes.push({ ...l, serie: "VHC", grp: grpsCfm.has(l.grp) ? l.grp + " VHC" : l.grp, vhc: true, vhcEs: mv.es, vhcCourt: mv.court });
      f.cm.passages.push({ ...p });
      n++;
    }
  }
  return n;
}

// ---------- Vue vidéo : classement au rythme de la vidéo ----------
async function vueVideo(annee, id, esDemande, sautDemande) {
  marquerBarre("saison");
  document.body.classList.add("ecran-video");
  entete("Vidéo", `#/e/${annee}/${id}`);
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  let [ep, chronoData, videosFFSA] = await Promise.all([charger(`${annee}/${id}.json`, { frais: true }), charger(`${annee}/${id}-chrono.json`, { frais: true }), charger("videos.json", { frais: true })]);
  if (!ep) { vue.innerHTML = `<p class="vide-msg">Cette épreuve n'est pas encore disponible.</p>`; return; }
  entete(esc(nomCourt(ep.titre)), `#/e/${annee}/${id}`);
  const enCours = etatEpreuve(ep) === "encours";
  // VHC du même week-end (réglage « Pilotes VHC dans la vidéo », activé par défaut)
  let epVhc = null;
  const avecVhc = async () => {
    if (!ep.vhc || !memo.lire("vhcVideo", true) || !chronoData?.montees) return;
    const [ev, cv] = await Promise.all([charger(`${annee}/${ep.vhc}.json`), charger(`${annee}/${ep.vhc}-chrono.json`)]);
    if (ev && cv?.montees && fusionnerVhc(ep, chronoData, ev, cv, videosFFSA?.epreuves?.[id])) epVhc = ev;
  };
  await avecVhc();
  // Lien depuis la page VHC (« vhc3 ») : la montée CFM où ont roulé le plus de VHC de cette montée
  if (/^vhc\d+$/.test(esDemande || "")) {
    const ev = +esDemande.slice(3), compte = (m) => m.lignes.filter((l) => l.vhcEs === ev).length;
    esDemande = String([...ep.montees].sort((a, b) => compte(b) - compte(a))[0]?.es ?? "");
  }

  let es = +esDemande || (resultatsVisibles(id) ? (ep.montees.filter((m) => m.lignes.length).at(-1) || ep.montees[0]) : ep.montees[0])?.es;
  const filtre = { ...memo.lire("filtre", {}), q: "" };
  let joueur = null, minuteur = null, dernierNeuf, direct = null, erreurDirect = null, esDirect;

  vue.innerHTML = `<div id="ecran">
    <div class="video"><div class="cadre" id="cadre"><div id="joueur"></div>
      <div class="incrust" id="incrust" aria-live="polite" hidden></div>
      <div class="prog-coin" id="prog" hidden></div>
      <div class="arret" id="saut-coupure" hidden><span>Arrêt de course <small id="arret-reste"></small></span><button id="arret-passer">Passer ⏭</button></div>
      <button class="zone-clt" id="toucher-clt" aria-label="Classement complet"></button>
      <div class="voile-clt" id="voile-clt" hidden></div>
      <div class="panneau-clt" id="panneau-clt" hidden></div>
      <button class="plein" id="plein" aria-label="Plein écran">⛶</button></div>
      <div class="panneau attente" id="panneau"></div></div>
    <div>
      <div class="puces" role="group" aria-label="Montées" style="margin-top:12px">${ep.montees.map((m) => `<button data-es="${m.es}" class="${m.lignes.length ? "" : "vide"}">${enCours ? "" : pastilleVideo(videoDispo(videosFFSA, id, m))}${esc(m.court)}</button>`).join("")}</div>
      <div class="parties" id="parties"></div>
      <form class="lien-video" id="form-lien"><input id="lien" type="url" inputmode="url" placeholder="Colle le lien YouTube FFSA TV"><button class="bouton">Charger</button></form>
      <div class="commandes"><div class="mode" role="group" aria-label="Mode">
        ${enCours ? `<button data-mode="direct">Direct</button>` : ""}<button data-mode="auto">Synchro vidéo</button><button data-mode="bouton">Bouton</button><button data-mode="tout">Tout voir</button>
      </div></div>
      <div class="reglages">
        <label>Décalage de l'affichage <span><input type="number" id="reg-decal" step="0.5" inputmode="decimal"> s</span></label>
        <label>Durée du bandeau d'arrivée <span><input type="number" id="reg-duree" min="1" step="1" inputmode="numeric"> s</span></label>
        <p class="discret">Propres à cette montée. Décalage positif : les temps s'affichent plus tard ; négatif : plus tôt.</p>
      </div>
      <div id="zone-mode"></div>
      <div id="zone-filtres"></div>
      <div id="zone-clt"></div>
    </div></div>`;
  const ecran = $("#ecran");

  // --- réglages de l'incrustation : propres à chaque montée. Une montée jamais réglée reprend le dernier
  // réglage fait sur cette épreuve, sinon les valeurs par défaut des Réglages.
  const regEpreuve = () => memo.lire("regEp." + id, {});
  const valDecal = () => etatMontee().decalAff ?? regEpreuve().decal ?? memo.lire("decalageAffichage", 0);
  const valDuree = () => etatMontee().dureeRes ?? regEpreuve().duree ?? memo.lire("dureeResultat", 12);
  const decalUtil = () => (parseFloat(valDecal()) || 0) * 1000;
  const dureeResultat = () => Math.max(1, parseFloat(valDuree()) || 12) * 1000;
  const majChampsReglages = () => { $("#reg-decal").value = valDecal(); $("#reg-duree").value = valDuree(); };
  ecran.addEventListener("input", (ev) => {
    if (ev.target.id === "reg-decal") { const v = parseFloat(ev.target.value.replace(",", ".")) || 0; majEtat({ decalAff: v }); memo.ecrire("regEp." + id, { ...regEpreuve(), decal: v }); afficher(true); }
    if (ev.target.id === "reg-duree") { const v = Math.max(1, parseFloat(ev.target.value) || 12); majEtat({ dureeRes: v }); memo.ecrire("regEp." + id, { ...regEpreuve(), duree: v }); }
  });

  // --- vidéo active : une montée peut être en plusieurs parties (direct relancé), chacune a son propre calage ---
  let vidActive = null;
  // Une vidéo peut avoir plusieurs points de calage (coupures dans la vidéo) : on prend le dernier
  // point situé avant la position courante, sinon le premier.
  function pointActif(tv = tempsVideo()) {
    const pts = etatMontee().points?.[vidActive];
    if (!pts?.length) return null;
    let p = pts[0];
    for (const x of pts) if (x.v <= tv) p = x;
    return p;
  }
  function decalageVideo(tv = tempsVideo()) {
    const st = etatMontee();
    const p = pointActif(tv); if (p) return p.d;
    if (st.decalages && vidActive in st.decalages) return st.decalages[vidActive];
    if (!st.decalages && st.decalage != null) return st.decalage; // ancien format
    return null;
  }
  // Calage manuel (horloge, pilote, ±) : s'il existe une heure de début YouTube, on apprend l'écart.
  // Nouveau point de calage à la position courante. Les points manuels déjà posés ailleurs sont gardés
  // (avant/après une coupure) ; un calage automatique est remplacé.
  function majDecalage(x) {
    const st = etatMontee(), tv = tempsVideo();
    const anciens = st.autos?.[vidActive] ? [] : (st.points?.[vidActive] || (st.decalages?.[vidActive] != null ? [{ v: 0, d: st.decalages[vidActive] }] : []));
    const pts = x == null ? [] : [...anciens.filter((p) => Math.abs(p.v - tv) > 120000), { v: tv, d: x }].sort((a, b) => a.v - b.v);
    majEtat({ points: { ...(st.points || {}), [vidActive]: pts }, decalages: { ...(st.decalages || {}), [vidActive]: pts.length ? pts[0].d : null }, autos: { ...(st.autos || {}), [vidActive]: false } });
    const yt = infoYouTube(vidActive);
    if (x != null && yt?.fiable && pts.length === 1) apprendreBiais(x - yt.debut);
  }
  // Réglage fin (±) : corrige le point de calage en vigueur à cet endroit de la vidéo.
  function ajusterDecalage(delta) {
    const st = etatMontee(), p = pointActif();
    if (!p) return majDecalage(decalageVideo() + delta);
    const pts = (st.points[vidActive]).map((x) => (x === p || (x.v === p.v && x.d === p.d) ? { ...x, d: x.d + delta } : x));
    majEtat({ points: { ...st.points, [vidActive]: pts }, autos: { ...(st.autos || {}), [vidActive]: false } });
  }
  // Autocalage dès que la vidéo est chargée, si elle n'a pas encore de calage
  async function autoCalage() {
    const vid = vidActive;
    // Calage automatique fait avec l'ancienne version (sans contrôle de coupure) : on le refait.
    const st0 = etatMontee();
    if (vid && st0.autos?.[vid] && memo.lire("ytInfo." + vid, undefined) === undefined) majEtat({ points: { ...(st0.points || {}), [vid]: [] }, decalages: { ...(st0.decalages || {}), [vid]: null }, confirmes: { ...(st0.confirmes || {}), [vid]: false } });
    // Début/fin du direct déjà relevés par GitHub (videos.json) : pas besoin de clé YouTube.
    const vf = videosAuto().find((v) => v.id === vid);
    if (vf?.debut && !memo.lire("ytInfo." + vid, null)) memo.ecrire("ytInfo." + vid, { debut: vf.debut, fin: vf.fin ?? null, duree: vf.duree ?? null, fiable: !vf.fin || !vf.duree || Math.abs(vf.fin - vf.debut - vf.duree) < 90000 });
    if (!vid || decalageVideo() != null || !passagesDates().length) return;
    const yt = await debutDirectYouTube(vid);
    if (!yt || vid !== vidActive || decalageVideo() != null) return;
    // Vidéo coupée par FFSA TV (début retiré) : on se cale sur la fin du direct plutôt que sur son début.
    const d = yt.fiable ? yt.debut + biaisYouTube() : yt.fin - yt.duree;
    const st = etatMontee();
    majEtat({ points: { ...(st.points || {}), [vid]: [{ v: 0, d }] }, decalages: { ...(st.decalages || {}), [vid]: d }, autos: { ...(st.autos || {}), [vid]: true } });
    rendreMode(); afficher(true);
  }
  const memeVideo = (st, n) => !st.vid?.[n] || st.vid[n] === vidActive;

  // --- état par montée ---
  const cle = () => `video.${id}.${es}`;
  const etatMontee = () => memo.lire(cle(), {});
  const majEtat = (p) => memo.ecrire(cle(), { ...etatMontee(), ...p });
  const montee = () => ep.montees.find((m) => m.es === es) || ep.montees[0];
  const passagesDirect = () => {
    const l = (direct?.epreuves || []).find((x) => x.id === +id);
    return l && (l.es === es || l.montee === montee()?.nom) ? l.passages : null;
  };
  const passages = () => {
    // (pas d'appel à mode() ici : mode() dépend de passages())
    if ((etatMontee().mode || (enCours ? "direct" : null)) === "direct") return passagesDirect() || [];
    const m = Object.values(chronoData?.montees || {}).find((x) => x.es === es || x.nom === montee()?.nom);
    return m ? m.passages : [];
  };
  // Infos d'un pilote (nom, voiture, groupe, série) depuis les classements ou les listes de départ.
  const infoPilote = (num) => {
    for (const m of [montee(), ...ep.montees]) { const l = m?.lignes.find((x) => x.num === num); if (l) return l; }
    const d = ep.departs.flatMap((x) => x.ordre).find((x) => x.num === num);
    return d ? { ...d, serie: "" } : { num, pilote: "", voiture: "", grp: "", cla: "", serie: "" };
  };
  const passagesDates = () => passages().filter((p) => p.heure).sort((a, b) => a.heure - b.heure);
  const autoPossible = () => passagesDates().length >= 3;
  // Ordre de passage : liste des essais, ou listes de course (série B puis série A).
  const departsMontee = () => {
    const m = montee();
    const essai = /essai/i.test(m.court + m.nom);
    let listes = ep.departs.filter((d) => (essai ? /essai/i : /course/i).test(d.nom));
    if (!listes.length) listes = ep.departs.slice(0, 1);
    const serieA = (d) => d.ordre.some((o) => /s[ée]rie A/i.test(o.groupe)) && !d.ordre.some((o) => /s[ée]rie B/i.test(o.groupe));
    return [...listes].sort((a, b) => serieA(a) - serieA(b)).flatMap((d) => d.ordre);
  };
  const ordreDepart = () => {
    const vus = new Set();
    const ordre = departsMontee().map((x) => x.num).filter((n) => !vus.has(n) && vus.add(n));
    return ordre.concat(montee().lignes.map((l) => l.num).filter((n) => !vus.has(n)));
  };
  const mode = () => etatMontee().mode || (enCours ? "direct" : autoPossible() ? "auto" : "bouton");
  let lisse = { brut: null, a: 0 };
  function tempsVideoLisse() {
    const brut = tempsVideo(), maintenant = performance.now();
    if (brut !== lisse.brut) lisse = { brut, a: maintenant };
    const enLecture = joueur?.getPlayerState?.() === 1;
    const vitesse = joueur?.getPlaybackRate?.() || 1;
    return enLecture ? brut + Math.min(1000, (maintenant - lisse.a) * vitesse) : brut;
  }
  const tempsVideo = () => (joueur?.getCurrentTime ? joueur.getCurrentTime() * 1000 : 0);

  // --- numéros dévoilés selon le mode ---
  function devoiles() {
    const m = montee();
    if (mode() === "tout") return { nums: m.lignes.map((l) => l.num), dernier: null };
    if (mode() === "bouton") {
      // Chaque arrivée garde son moment dans la vidéo : revenir en arrière masque les suivantes.
      const st = etatMontee(), v = st.v || {}, t = joueur ? tempsVideo() / 1000 + 0.5 : Infinity;
      // arrivées touchées dans une autre partie de la vidéo : toujours affichées
      const r = (st.reveles || []).filter((n) => v[n] == null || !memeVideo(st, n) || v[n] <= t);
      return { nums: r, dernier: r.at(-1) ?? null };
    }
    let vt;
    if (mode() === "direct") vt = Date.now() - (etatMontee().retard ?? 20000) - decalUtil();
    else {
      const dec = decalageVideo();
      if (dec == null) return { nums: [], dernier: null };
      vt = dec + tempsVideo() - decalUtil();
    }
    const datees = passagesDates().filter((p) => p.heure <= vt);
    const sansHeure = datees.length ? passages().filter((p) => !p.heure && !p.abandon).map((p) => p.num) : [];
    return { nums: [...sansHeure, ...datees.map((p) => p.num)], dernier: datees.at(-1)?.num ?? null };
  }

  function majPanneau(lignes, dernier) {
    const p = $("#panneau");
    const l = lignes.find((x) => x.num === dernier);
    if (!l) {
      p.className = "panneau attente";
      p.innerHTML = `<span class="rang">–</span><span class="qui"><b>En attente d'une arrivée</b><small>${esc(montee()?.nom || "")}</small></span><span class="chrono"></span>`;
      return;
    }
    p.className = "panneau";
    p.innerHTML = `<span class="rang">${l.rang ?? "–"}</span>
      <span class="qui"><b>${l.num} · ${esc(l.pilote)}</b><small>${esc(l.voiture)} · ${esc(l.grp)} ${esc(l.cla)}</small></span>
      <span class="chrono">${l.t ? chrono(l.t) : "—"}<small>${l.rang > 1 ? ecart(l.ecart) : l.rang === 1 ? "Meilleur temps" : "Pas de temps"}</small></span>`;
  }

  // Incrustation sur la vidéo : temps, place dans le groupe et au scratch, pendant 12 s.
  let minuteurIncrust = null, resultatJusqua = 0, pisteNum = null, pisteRef = null, imageChrono = null;

  // ----- Pilote en piste : prochain à arriver, avec son chrono qui tourne -----
  // Instant courant dans l'échelle des heures d'arrivée (ms) ou de la vidéo (s, mode bouton).
  function instantCourant(tv = tempsVideo()) {
    const st = etatMontee();
    if (mode() === "direct") return Date.now() - (st.retard ?? 20000) - decalUtil();
    if (mode() === "auto") { const dec = decalageVideo(tv); return dec == null ? null : dec + tv - decalUtil(); }
    if (mode() === "bouton") return joueur ? (tv - decalUtil()) / 1000 : null;
    return null;
  }
  function prochainEnPiste() {
    const vt = instantCourant(); if (vt == null) return null;
    const ordre = ordreDepart();
    if (mode() === "bouton") {
      const mod = modele();
      if (!mod) return null;
      const c = enPiste().map((n) => ({ n, a: mod.arrivee(n), t: tempsMontee(n) })).filter((x) => x.a != null && x.a > vt).sort((x, y) => x.a - y.a)[0];
      if (!c) return null;
      const depart = c.a - c.t / 1000;
      return depart <= vt ? { num: c.n, ecoule: (vt - depart) * 1000, depart, unite: "s", t: c.t } : null;
    }
    const ps = passages().filter((p) => p.heure && p.t);
    // 1) connu exactement : arrivée enregistrée (ou prévue, pour un abandon) mais pas encore affichée
    const ex = [...ps, ...(mode() === "auto" ? abandonsPrevus() : [])].filter((p) => p.heure > vt).sort((a, b) => a.heure - b.heure)[0];
    if (ex) { const depart = ex.depart ?? ex.heure - ex.t; return depart <= vt ? { num: ex.num, ecoule: vt - depart, depart, unite: "ms", t: ex.t } : null; }
    // 2) sinon (direct) : départ estimé = départs connus + intervalle moyen entre deux départs
    const deps = ps.map((p) => ({ k: ordre.indexOf(p.num), d: p.heure - p.t })).filter((x) => x.k >= 0).sort((a, b) => a.k - b.k);
    if (deps.length < 2) return null;
    const iv = [];
    for (let i = 1; i < deps.length; i++) { const dk = deps[i].k - deps[i - 1].k; if (dk > 0) { const v = (deps[i].d - deps[i - 1].d) / dk; if (v >= 5000 && v <= 240000) iv.push(v); } }
    if (!iv.length) return null;
    iv.sort((a, b) => a - b);
    const D = iv[Math.floor(iv.length / 2)], der = deps.at(-1);
    const vus = new Set(ps.map((p) => p.num));
    const n = ordre.slice(der.k + 1).find((x) => !vus.has(x));
    if (n == null) return null;
    const depart = der.d + (ordre.indexOf(n) - der.k) * D;
    return depart <= vt ? { num: n, ecoule: vt - depart, depart, unite: "ms", t: null } : null;
  }
  // ----- Abandons : départ connu, pas d'arrivée -----
  // Arrivée « prévue » = son départ + le temps de la voiture partie juste avant lui (mêmes conditions de piste).
  let abandonsCache = null;
  function abandonsPrevus() {
    const ps = passages(), k = es + "|" + ps.length;
    if (abandonsCache?.k === k) return abandonsCache.v;
    const avecT = ps.filter((p) => p.depart && p.t).sort((a, b) => a.depart - b.depart);
    // motif précis (onglet Abandons) : seulement pour la dernière montée où le pilote est parti sans arriver
    const motifs = chronoData?.motifs || {};
    const dernier = (num) => Math.max(0, ...Object.values(chronoData?.montees || {}).flatMap((m) => m.passages.filter((x) => x.num === num && x.abandon).map((x) => x.depart || 0)));
    const v = ps.filter((p) => p.abandon && p.depart).map((p) => {
      const t = avecT.filter((x) => x.depart < p.depart).at(-1)?.t ?? avecT[0]?.t;
      const motif = motifs[p.num] && p.depart >= dernier(p.num) ? motifs[p.num] : null;
      return t ? { num: p.num, depart: p.depart, heure: p.depart + t, t, abandon: true, vhcCourt: p.vhcCourt, motif } : null;
    }).filter(Boolean);
    abandonsCache = { k, v };
    return v;
  }
  function bandeauAbandon(a) {
    const box = $("#incrust"), f = infoPilote(a.num);
    box.className = "incrust inc-piste abandon" + (f.vhc ? " vhc" : "");
    box.innerHTML = `<div class="inc-principal"><div class="inc-haut"><span class="inc-num ${f.vhc ? "vhc" : ""}">${a.num}${f.vhc ? "<small>VHC</small>" : ""}</span><span class="inc-nom">${esc(f.pilote)} <small class="inline">${esc(f.voiture)}</small></span></div>
      <div class="inc-bas"><span class="inc-temps rg"><span>–</span><small class="sous">${f.grp ? "groupe " + esc(f.grp) : ""}</small></span>
      <span class="inc-ref"><small class="lab">${esc(a.vhcCourt || f.vhcCourt || montee().court)}</small><b class="tps sortie">${a.motif ? esc(a.motif) : "Sortie de route<br>Problème mécanique"}</b></span></div></div>`;
    box.hidden = false;
    void box.offsetWidth; box.classList.add("entre");
  }
  // ----- Avancement de la montée (coin bas gauche) -----
  function intervalleDeparts() {
    const ordre = ordreDepart();
    const deps = passages().filter((p) => p.heure && p.t).map((p) => ({ k: ordre.indexOf(p.num), d: p.depart ?? p.heure - p.t })).filter((x) => x.k >= 0).sort((a, b) => a.k - b.k);
    const iv = [];
    for (let i = 1; i < deps.length; i++) { const dk = deps[i].k - deps[i - 1].k; if (dk > 0) { const v = (deps[i].d - deps[i - 1].d) / dk; if (v >= 5000 && v <= 240000) iv.push(v); } }
    if (!iv.length) return null;
    iv.sort((a, b) => a - b);
    return { D: iv[Math.floor(iv.length / 2)], deps };
  }
  const heureParis = (ms) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(ms)).replace(":", "h");
  let progSig = "";
  function majProgression() {
    const el = $("#prog"); if (!el) return;
    if (mode() === "tout" || (mode() === "auto" && decalageVideo() == null)) { el.hidden = true; progSig = ""; return; }
    const total = ordreDepart().length || montee().lignes.length;
    const st = etatMontee();
    const faits = devoiles().nums.length + (mode() === "bouton" ? (st.passes || []).length : 0);
    let fin = "";
    if (mode() !== "bouton") {
      const iv = intervalleDeparts();
      if (iv) {
        const der = iv.deps.at(-1);
        const tps = passages().filter((p) => p.t).map((p) => p.t).sort((a, b) => a - b);
        const tMed = tps[Math.floor(tps.length / 2)] || 0;
        fin = ` · fin ~ ${heureParis(der.d + (total - 1 - der.k) * iv.D + tMed)}`;
      }
    }
    const sig = `${faits}|${total}|${fin}|${montee().court}`;
    if (sig === progSig) return;
    progSig = sig;
    el.innerHTML = `${esc(montee().court)} · <b>${Math.min(faits, total)}</b>/${total}${fin}<i style="width:${total ? Math.min(100, faits / total * 100) : 0}%"></i>`;
    el.hidden = !total;
  }
  // --- aller à un instant de la course dans la vidéo (calage en vigueur à cet endroit) ---
  function allerA(instant) {
    if (!joueur?.seekTo || mode() !== "auto" || decalageVideo() == null) return false;
    const pts = [...(etatMontee().points?.[vidActive] || [])].sort((a, b) => a.v - b.v);
    const cand = pts.length ? pts : [{ v: 0, d: decalageVideo() }];
    let tv = instant - cand[0].d + decalUtil();
    for (const p of cand) { const x = instant - p.d + decalUtil(); if (x >= p.v - 1000) tv = x; }
    joueur.seekTo(Math.max(0, tv / 1000), true); joueur.playVideo?.();
    signature = ""; dernierNeuf = undefined; resultatJusqua = 0; pisteNum = null; $("#incrust").hidden = true;
    return true;
  }
  let sautEnAttente = /^p\d+$/.test(sautDemande || "") ? +sautDemande.slice(1) : null;
  const sautPossible = () => mode() === "auto" && decalageVideo() != null && !!joueur?.seekTo;
  const heureArrivee = (num) => passagesDates().find((p) => p.num === num)?.heure ?? null;
  function allerAuPilote(num) {
    const h = heureArrivee(num); if (!h) return;
    if (allerA(h - 20000)) fermerClt();
  }
  // --- arrêts de course : trou dans les arrivées (> 3 min et > 5 fois l'intervalle habituel) ---
  let coupuresCache = null;
  function coupures() {
    const k = es + "|" + passagesDates().length;
    if (coupuresCache?.k === k) return coupuresCache.v;
    const ps = passagesDates(), iv = [];
    for (let i = 1; i < ps.length; i++) iv.push(ps[i].heure - ps[i - 1].heure);
    const med = [...iv].sort((a, b) => a - b)[Math.floor(iv.length / 2)] || 0;
    const res = [];
    if (ps.length >= 6) for (let i = 1; i < ps.length; i++) {
      if (iv[i - 1] <= Math.max(180000, med * 5)) continue;
      const n = ps[i], reprise = n.depart ?? n.heure - (n.t || 0);
      if (reprise - ps[i - 1].heure > 120000) res.push({ debut: ps[i - 1].heure, reprise });
    }
    coupuresCache = { k, v: res };
    return res;
  }
  function majCoupure() {
    const b = $("#saut-coupure"); if (!b) return;
    const inst = sautPossible() ? instantCourant(tempsVideo()) : null;
    // on attend aussi l'arrivée prévue d'une voiture sortie de la route, pour ne rien dévoiler avant l'image
    const finAttendue = (x) => Math.max(x.debut, ...abandonsPrevus().filter((a) => a.depart < x.reprise && a.heure > x.debut).map((a) => a.heure + dureeResultat()));
    const c = inst == null ? null : coupures().find((x) => inst > finAttendue(x) + 20000 && inst < x.reprise - 30000);
    if (!c) { b.hidden = true; return; }
    $("#arret-reste").textContent = `· reprise dans ${Math.max(1, Math.round((c.reprise - inst) / 60000))} min`;
    $("#arret-passer").onclick = () => allerA(c.reprise - 15000);
    b.hidden = false;
  }
  const chronoCourt = (ms) => { const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 100) / 10; return `${m}:${s.toFixed(1).padStart(4, "0")}`; };
  function majEnPiste() {
    const box = $("#incrust");
    if (Date.now() < resultatJusqua || mode() === "tout") return;
    // Abandon : à son heure d'arrivée prévue, bandeau « Sortie de route / Problème mécanique »
    const vtA = mode() === "auto" ? instantCourant() : null;
    const ab = vtA == null ? null : abandonsPrevus().find((a) => vtA >= a.heure && vtA < a.heure + dureeResultat());
    if (ab) { if (pisteNum !== "x" + ab.num) { pisteNum = "x" + ab.num; bandeauAbandon(ab); } return; }
    const p = prochainEnPiste();
    if (!p) { if (pisteNum != null) { box.hidden = true; pisteNum = null; } return; }
    if (p.num !== pisteNum) {
      pisteNum = p.num;
      const f = infoPilote(p.num);
      // Place prévue dans le groupe : meilleur essai (Course 1), cumul (Course 2 et +), essai précédent (essais).
      const pp = placePrevue(p.num);
      box.className = "incrust inc-piste" + (f.vhc ? " vhc" : "");
      box.innerHTML = `<div class="inc-principal"><div class="inc-haut"><span class="inc-num ${f.vhc ? "vhc" : ""}">${p.num}${f.vhc ? "<small>VHC</small>" : ""}</span><span class="inc-nom">${esc(f.pilote)} <small class="inline">${esc(f.voiture)}</small></span></div>
        <div class="inc-bas">${pp ? `<span class="inc-temps rg"><span>${pp.rg}<small class="tot">/${pp.tot}</small></span><small class="sous">groupe ${esc(f.grp)}</small></span>
        <span class="inc-ref"><small class="lab"><i class="point"></i>${esc(pp.lab)}</small><b class="tps">${chrono(pp.v)}</b></span>`
        : `<span class="inc-ref"><small class="lab"><i class="point"></i>En piste</small><b class="tps">${f.grp ? "Groupe " + esc(f.grp) : "&nbsp;"}</b></span>`}</div></div>`;
      box.hidden = false;
      void box.offsetWidth; box.classList.add("entre");
    }
    pisteRef = p; // le chrono lui-même est rafraîchi à chaque image (voir tourner())
  }
  // Montée de référence : Course N → Course N-1 ; Course 1 → meilleur essai ; Essai 2 → Essai 1.
  const typeMontee = (m) => (/course/i.test(m.court) ? "C" : /essai/i.test(m.court) ? "E" : "?");
  const numMontee = (m) => +((m.court.match(/\d+/) || [0])[0]);
  function reference(num) {
    const { E, m } = ctxPilote(num), ty = typeMontee(m), n = numMontee(m);
    const tps = (x) => x.lignes.find((l) => l.num === num)?.t ?? null;
    if (ty === "C" && n > 1) {
      const p = E.montees.find((x) => typeMontee(x) === "C" && numMontee(x) === n - 1);
      const t = p && tps(p); return t ? { t, court: "C" + (n - 1) } : null;
    }
    if (ty === "C" && n === 1) {
      const ts = E.montees.filter((x) => typeMontee(x) === "E").map(tps).filter(Boolean);
      return ts.length ? { t: Math.min(...ts), court: "essais" } : null;
    }
    if (ty === "E" && n > 1) {
      const p = E.montees.find((x) => typeMontee(x) === "E" && numMontee(x) === n - 1);
      const t = p && tps(p); return t ? { t, court: "E" + (n - 1) } : null;
    }
    return null;
  }
  // Valeur de classement avant la montée : Course 1 → meilleur essai ; Course N → cumul des 2 meilleures
  // montées de course déjà faites ; Essai N → meilleur des essais précédents. k = nb de montées comptées.
  // Épreuve et montée « à soi » d'un pilote : celles du VHC pour un pilote VHC
  const ctxPilote = (num) => {
    const l = montee().lignes.find((x) => x.num === num);
    const mv = l?.vhc && epVhc ? epVhc.montees.find((x) => x.es === l.vhcEs) : null;
    return mv ? { E: epVhc, m: mv } : { E: ep, m: montee() };
  };
  function valeurRef(num) {
    const { E, m } = ctxPilote(num), ty = typeMontee(m), n = numMontee(m);
    const tps = (x) => x.lignes.find((l) => l.num === num)?.t ?? null;
    if (ty === "C" && n > 1) {
      const ts = E.montees.filter((x) => typeMontee(x) === "C" && numMontee(x) < n).map(tps).filter(Boolean).sort((a, b) => a - b);
      return ts.length ? { v: ts.length >= 2 ? ts[0] + ts[1] : ts[0], k: Math.min(2, ts.length), lab: "Cumul" } : null;
    }
    if (ty !== "C" && ty !== "E") return null;
    const es = E.montees.filter((x) => typeMontee(x) === "E" && (ty === "C" || numMontee(x) < n)).map(tps).filter(Boolean);
    return es.length ? { v: Math.min(...es), k: 1, lab: ty === "E" && n === 2 ? "Essai 1" : "Meilleur essai" } : null;
  }
  // Pilotes du groupe dans cette montée : liste de départ en direct ; classement de la montée une fois
  // l'épreuve terminée (les forfaits et non-partants n'y figurent pas).
  const membresGroupe = (grp) => (enCours ? ordreDepart() : [...montee().lignes.map((l) => l.num), ...passages().filter((p) => p.abandon).map((p) => p.num)]).filter((n) => infoPilote(n).grp === grp);
  function placePrevue(num) {
    const f = infoPilote(num), r = valeurRef(num);
    if (!r || !f.grp) return null;
    const pool = membresGroupe(f.grp).map((n) => ({ n, r: valeurRef(n) })).filter((x) => x.r && x.r.k === r.k).sort((a, b) => a.r.v - b.r.v);
    const rg = pool.findIndex((x) => x.n === num) + 1;
    return rg ? { rg, tot: pool.length, ...r } : null;
  }
  // Place réelle à l'arrivée parmi les pilotes du groupe déjà passés (temps de la montée, ou cumul à partir
  // de la Course 2), et places gagnées par rapport à leur classement d'avant (même pilotes).
  function placeArrivee(lignes, l) {
    const { E, m } = ctxPilote(l.num), cumul = typeMontee(m) === "C" && numMontee(m) >= 2;
    const avant = E.montees.filter((y) => typeMontee(y) === "C" && numMontee(y) < numMontee(m));
    const apres = (x) => {
      if (!cumul) return x.t;
      const ts = [...avant.map((y) => y.lignes.find((z) => z.num === x.num)?.t).filter(Boolean), x.t].sort((a, b) => a - b);
      return ts.length >= 2 ? ts[0] + ts[1] : null;
    };
    const arr = lignes.filter((x) => x.grp === l.grp && x.t);
    const pool = arr.map((x) => ({ n: x.num, a: apres(x), b: valeurRef(x.num)?.v ?? null })).filter((x) => x.a != null);
    const rang = (xs, k) => [...xs].sort((p, q) => p[k] - q[k]).findIndex((x) => x.n === l.num) + 1;
    const rg = rang(pool, "a"); if (!rg) return null;
    const avecRef = pool.filter((x) => x.b != null);
    const gain = avecRef.some((x) => x.n === l.num) ? rang(avecRef, "b") - rang(avecRef, "a") : 0;
    const vus = new Set(arr.map((x) => x.num));
    // encore à passer : pilotes du groupe ayant une référence (comme le « /11 » en piste ; les forfaits ne comptent pas)
    return { rg, gain, cumul, reste: membresGroupe(l.grp).filter((n) => !vus.has(n) && valeurRef(n)).length };
  }
  // Cumul provisoire (règlement : 2 meilleures montées de course), parmi les pilotes déjà passés de la série.
  function cumulProvisoire(lignes, l) {
    const m = montee();
    if (typeMontee(m) !== "C" || numMontee(m) < 2) return null;
    const avant = ep.montees.filter((x) => typeMontee(x) === "C" && numMontee(x) < numMontee(m));
    const tempsAvant = (num) => avant.map((x) => x.lignes.find((y) => y.num === num)?.t).filter(Boolean);
    const deuxMeilleurs = (ts) => (ts.length >= 2 ? [...ts].sort((a, b) => a - b).slice(0, 2).reduce((a, b) => a + b, 0) : null);
    const ref = (ts) => (ts.length >= 2 ? deuxMeilleurs(ts) : ts[0] ?? null);
    const pool = lignes.filter((x) => x.serie === l.serie && x.t).map((x) => {
      const av = tempsAvant(x.num);
      return { num: x.num, apres: deuxMeilleurs([...av, x.t]), avant: ref(av) };
    }).filter((x) => x.apres != null && x.avant != null);
    const moi = pool.find((x) => x.num === l.num); if (!moi) return null;
    const rang = [...pool].sort((a, b) => a.apres - b.apres).findIndex((x) => x.num === l.num) + 1;
    const rangAvant = [...pool].sort((a, b) => a.avant - b.avant).findIndex((x) => x.num === l.num) + 1;
    return { rang, gain: rangAvant - rang };
  }

  function incruster(lignes, dernier) {
    const box = $("#incrust");
    const l = lignes.find((x) => x.num === dernier);
    clearTimeout(minuteurIncrust);
    if (!l) { box.hidden = true; return; }
    const groupe = lignes.filter((x) => x.grp === l.grp && x.t).sort((a, b) => a.t - b.t);
    const rg = l.t ? groupe.findIndex((x) => x.num === l.num) + 1 : null;
    const e1 = rg > 1 ? l.t - groupe[0].t : null;
    // Mini-classements groupe et classe : le 1er, puis la fenêtre autour du pilote.
    // Nom de famille = mots en majuscules (« DE PIERO Charly » → « DE PIERO »).
    const nomCourtPilote = (p) => { const m = (p || "").split(" "), nom = []; for (const w of m) { if (w && w === w.toUpperCase()) nom.push(w); else break; } return esc((nom.length ? nom : m.slice(0, 1)).join(" ")); };
    const tableau = (titre, liste) => {
      const r = liste.findIndex((x) => x.num === l.num) + 1;
      if (!r) return "";
      const n = liste.length;
      // 3 lignes : les 3 premiers, ou le 1er + celui juste devant + le pilote
      const idx = r <= 3 ? [...Array(Math.min(3, n)).keys()] : [0, r - 2, r - 1];
      let prec = null;
      const lis = idx.map((k) => {
        const x = liste[k], cls = [];
        if (prec !== null && k !== prec + 1) cls.push("saut");
        if (x.num === l.num) cls.push("moi"); else if (k + 1 > r) cls.push("apres");
        prec = k;
        return `<li class="${cls.join(" ")}"><span class="p">${k + 1}</span><span class="n">${nomCourtPilote(x.pilote)}</span><span class="e">${k === 0 ? chrono(x.t) : ecart(x.t - liste[0].t)}</span></li>`;
      }).join("");
      return `<div class="inc-tab"><div class="inc-tab-titre">${esc(titre)}</div><ol>${lis}</ol></div>`;
    };
    const classe = l.cla ? groupe.filter((x) => x.cla === l.cla) : [];
    const tables = l.t ? tableau("Groupe " + l.grp, groupe) + (classe.length ? tableau(`Classe ${l.grp}-${l.cla}`, classe) : "") : "";
    box.classList.remove("inc-piste", "abandon");
    box.classList.toggle("large", !!tables);
    // Infos en plus : écart avec la montée précédente, cumul provisoire, vitesse moyenne
    const prec = l.t ? reference(l.num) : null;
    const dPrec = prec ? l.t - prec.t : null;
    const cum = l.t ? cumulProvisoire(lignes, l) : null;
    const km = montee().km;
    const vitesse = l.t && km ? (km / (l.t / 3600000)).toFixed(1).replace(".", ",") : null;
    const sousPlace = cum ? `${cum.rang}<sup>${cum.rang === 1 ? "er" : "e"}</sup> cumul${cum.gain ? ` <span class="${cum.gain > 0 ? "mieux" : "moins"}">${cum.gain > 0 ? "▲" : "▼"}${Math.abs(cum.gain)}</span>` : ""}` : e1 ? ecart(e1) : "";
    // Place dans le groupe : réelle parmi les pilotes passés, en vert s'il gagne des places ; temps en vert s'il progresse.
    const pa = l.t ? placeArrivee(lignes, l) : null;
    const sup = (n) => `<sup>${n === 1 ? "er" : "e"}</sup>`;
    const bloc = pa
      ? `<span class="inc-temps rg ${pa.gain > 0 ? "vert" : ""}"><span>${pa.rg}${sup(pa.rg)}${pa.gain ? `<small class="gain ${pa.gain > 0 ? "vert" : "rouge"}">${pa.gain > 0 ? "▲" : "▼"}${Math.abs(pa.gain)}</small>` : ""}</span><small class="sous">${pa.cumul ? "cumul · " : ""}${pa.reste ? `${pa.reste} encore à passer` : "groupe " + esc(l.grp)}</small></span>
        <span class="inc-ref"><small class="lab">${esc(l.vhcCourt || montee().court)}</small><b class="tps ${dPrec != null && dPrec < 0 ? "vert" : ""}">${chrono(l.t)}</b>${dPrec != null ? `<small class="ec ${dPrec < 0 ? "vert" : "rouge"}">${dPrec < 0 ? "−" : "+"}${chrono(Math.abs(dPrec))} vs ${esc(prec.court)}</small>` : ""}</span>`
      : `<span class="inc-temps">${l.t ? chrono(l.t) : "Pas de temps"}</span>
        ${rg ? `<span class="inc-place"><span><b>${rg}${sup(rg)}</b> groupe ${esc(l.grp)}</span>${sousPlace ? `<small>${sousPlace}</small>` : ""}</span>` : ""}`;
    // Nouveau leader : meilleur temps de sa série (ou du VHC) parmi les pilotes déjà passés, qui en détrônent un autre
    const rivaux = lignes.filter((x) => x.serie === l.serie && x.t && x.num !== l.num);
    const ancien = rivaux.length ? rivaux.reduce((a, b) => (b.t < a.t ? b : a)) : null;
    const leader = memo.lire("nouveauLeader", true) && l.t && ancien && l.t < ancien.t;
    const ruban = leader ? `<div class="leader-ruban"><span>★ NOUVEAU LEADER${l.vhc ? " VHC" : ""}</span><span>−${chrono(ancien.t - l.t)} sur ${nomCourtPilote(ancien.pilote)}</span></div>` : "";
    box.innerHTML = `${tables ? `<div class="inc-tables">${tables}</div>` : ""}<div class="inc-principal">${ruban}
      <div class="inc-haut"><span class="inc-num ${l.vhc ? "vhc" : ""}">${l.num}${l.vhc ? "<small>VHC</small>" : ""}</span><span class="inc-nom">${esc(l.pilote)} <small class="inline">${esc(l.voiture)}</small></span></div>
      <div class="inc-bas">${bloc}
      ${l.rang ? `<span class="inc-scratch"><span><b>${l.rang}${sup(l.rang)}</b> ${l.vhc ? "VHC" : "scratch"}</span>${vitesse ? `<small>${vitesse} km/h</small>` : ""}</span>` : ""}</div></div>`;
    box.classList.toggle("arrive", !!pa);
    box.classList.toggle("vhc", !!l.vhc); // bleu pour le VHC, jaune pour le CFM
    box.hidden = false;
    box.classList.remove("entre"); void box.offsetWidth; box.classList.add("entre");
    resultatJusqua = Date.now() + dureeResultat(); pisteNum = null;
    minuteurIncrust = setTimeout(() => { box.hidden = true; majEnPiste(); }, dureeResultat());
  }

  // ----- Panneau de classement complet (toucher la zone « Derniers chronos » de FFSA TV) -----
  let lignesVisibles = [], ongletClt = "scratch";
  function fermerClt() { $("#panneau-clt").hidden = true; $("#voile-clt").hidden = true; }
  function rendrePanneauClt() {
    const p = $("#panneau-clt"), m = montee();
    // référence : le dernier arrivé avec un temps (pas un pilote « sans temps »)
    const avecTemps = lignesVisibles.filter((x) => x.t);
    const der = avecTemps.find((x) => x.num === dernierNeuf) || null;
    const series = [...new Set(avecTemps.map((x) => x.serie).filter(Boolean))];
    const serie = der?.serie || series[0] || "";
    const autre = series.find((x) => x !== serie);
    const avecCumul = typeMontee(m) === "C" && numMontee(m) >= 2;
    const onglets = [["scratch", "Scratch"], ...(der?.grp ? [["groupe", "Groupe " + der.grp]] : []), ...(der?.cla ? [["classe", `Classe ${der.grp}-${der.cla}`]] : []), ...(avecCumul ? [["cumul", "Cumul"]] : []), ...(autre ? [["autre", (/sport/i.test(autre) ? "Série Sport" : "Série Production")]] : [])];
    if (!onglets.some(([k]) => k === ongletClt)) ongletClt = "scratch";
    let liste, titreSerie = serie;
    const tri = (xs) => xs.filter((x) => x.t).sort((a, b) => a.t - b.t);
    if (ongletClt === "groupe") liste = tri(lignesVisibles.filter((x) => x.grp === der.grp));
    else if (ongletClt === "classe") liste = tri(lignesVisibles.filter((x) => x.grp === der.grp && x.cla === der.cla));
    else if (ongletClt === "autre") { liste = tri(lignesVisibles.filter((x) => x.serie === autre)); titreSerie = autre; }
    else if (ongletClt === "cumul") {
      const avant = ep.montees.filter((x) => typeMontee(x) === "C" && numMontee(x) < numMontee(m));
      liste = lignesVisibles.filter((x) => x.serie === serie && x.t).map((x) => {
        const ts = [...avant.map((a) => a.lignes.find((y) => y.num === x.num)?.t).filter(Boolean), x.t].sort((a, b) => a - b);
        return ts.length >= 2 ? { ...x, t: ts[0] + ts[1] } : null;
      }).filter(Boolean).sort((a, b) => a.t - b.t);
    } else liste = tri(lignesVisibles.filter((x) => x.serie === serie));
    const court = (s) => (/sport/i.test(s) ? "Sport" : /prod/i.test(s) ? "Production" : s);
    p.innerHTML = `<div class="pc-tete"><b>${esc(m.court)} · ${esc(court(titreSerie))}${ongletClt === "cumul" ? " · cumul provisoire" : ""}</b><button class="pc-x" id="fermer-clt" aria-label="Fermer">✕</button></div>
      <div class="pc-onglets">${onglets.map(([k, l]) => `<button data-onglet="${k}" class="${k === ongletClt ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
      <ol>${liste.map((x, i) => `<li class="${x.num === dernierNeuf ? "moi" : estFavori(x.pilote) ? "fav" : ""}" ${sautPossible() && heureArrivee(x.num) ? `data-saut="${x.num}"` : ""}><span class="p">${i + 1}</span><span class="nn">${x.num}</span><span class="n">${esc(x.pilote)}</span><span class="g">${esc(x.grp)}</span><span class="e">${i === 0 ? chrono(x.t) : ecart(x.t - liste[0].t)}</span></li>`).join("") || `<li class="vide">Aucun pilote arrivé pour l'instant.</li>`}</ol>
      <div class="pc-pied">${lignesVisibles.filter((x) => x.t).length} pilotes arrivés · ${sautPossible() ? "touche un pilote pour revoir son arrivée" : "touche l'image pour fermer"}</div>`;
  }

  let signature = "";
  function afficher(forcer = false) {
    const m = montee(); if (!m) return;
    const { nums, dernier } = devoiles();
    const sig = mode() + "|" + nums.join(",") + "|" + JSON.stringify(filtre) + "|" + favoris.size;
    if (!forcer && sig === signature) return;
    signature = sig;
    const set = new Set(nums);
    const source = mode() === "direct"
      ? passages().filter((p) => set.has(p.num)).map((p) => ({ ...infoPilote(p.num), num: p.num, t: p.t }))
      : m.lignes.filter((l) => set.has(l.num));
    const lignes = lignesClassees(source);
    // pilotes dévoilés sans temps (bouton sur un abandonné, par ex.)
    if (mode() === "bouton") for (const n of nums) if (!m.lignes.some((l) => l.num === n)) {
      const d = ep.departs.flatMap((x) => x.ordre).find((x) => x.num === n);
      if (d) lignes.push({ ...d, serie: "Sans temps", t: null, rang: null });
    }
    if (dernier !== dernierNeuf) { if (dernierNeuf !== undefined) incruster(lignes, dernier); dernierNeuf = dernier; }
    majPanneau(lignes, dernier);
    lignesVisibles = lignes;
    if (!$("#panneau-clt").hidden) rendrePanneauClt();
    if (forcer || !$("#zone-filtres").innerHTML) $("#zone-filtres").innerHTML = filtresHtml(m.lignes.length ? lignesClassees(m.lignes) : [], filtre);
    $("#zone-clt").innerHTML = rendreClassement(lignes, { filtre, neuf: dernier, saut: sautPossible() ? (l) => !!heureArrivee(l.num) : null, liens: false });
    if (mode() === "bouton") rendreBouton();
  }

  // --- panneaux de mode ---
  function rendreMode() {
    vue.querySelectorAll(".mode button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode())));
    vue.querySelector('[data-mode="auto"]').disabled = !autoPossible() && mode() !== "auto";
    const z = $("#zone-mode");
    const horloge = `<form class="lien-video" id="form-horloge"><input id="horloge" type="time" step="1" required aria-label="Heure affichée sur la vidéo"><button class="bouton">Caler sur l'horloge</button></form>
      <p class="discret">Ou recopie l'heure affichée au-dessus de « Derniers chronos »${mode() === "direct" ? "" : " (vidéo en pause)"}.</p>`;
    const reglage = (cal, attr = "data-recaler") => `<div class="commandes"><span class="discret">Incrustation :</span>
          <button class="bouton" data-regler="-5000">−5 s</button><button class="bouton" data-regler="-1000">−1 s</button>
          <button class="bouton" data-regler="1000">+1 s</button><button class="bouton" data-regler="5000">+5 s</button>
          <button class="bouton" ${attr}>${cal}</button></div>`;
    if (mode() === "direct") {
      const recents = [...(passagesDirect() || [])].filter((p) => p.heure).sort((a, b) => b.heure - a.heure).slice(0, 8);
      const jeton = memo.lire("jeton", "");
      z.innerHTML = erreurDirect ? `<div class="aide"><p><b>Direct indisponible</b></p><p>${esc(erreurDirect)}</p>
          <form id="form-jeton" class="lien-video"><input id="jeton" type="password" placeholder="Jeton GitHub (lecture seule)" value="${esc(jeton)}"><button class="bouton">Enregistrer</button></form></div>`
        : !passagesDirect() ? `<p class="discret">En attente des premiers temps de cette montée…</p>`
        : etatMontee().caler ? `<div class="aide"><p><b>Calage sur le direct</b></p><p>Touche le pilote dès que son temps apparaît dans « Derniers chronos » de FFSA TV.</p></div>${horloge}
          <div class="calage">${recents.map((p) => { const l = infoPilote(p.num); return `<button data-caler-direct="${p.num}"><b>${p.num}</b> · ${esc(l.pilote)} <span class="discret">${esc(l.voiture)}</span></button>`; }).join("")}</div>`
        : `<p class="discret">Les temps s'affichent avec ${Math.round((etatMontee().retard ?? 20000) / 1000)} s de retard pour suivre l'image. Cale-toi sur « Derniers chronos » de FFSA TV pour être pile au bon moment.</p>` + reglage("Caler sur une arrivée");
    } else if (mode() === "tout") {
      z.innerHTML = enCours ? `<p class="discret">Classement complet, mis à jour toutes les minutes pendant la course.</p>` : `<p class="discret">Tous les temps de la montée sont affichés.</p>`;
    } else if (mode() === "auto") {
      const dec = decalageVideo();
      if (dec == null) {
        z.innerHTML = `<div class="aide"><p><b>Calage de la vidéo</b></p><p>Mets la vidéo en pause dès qu'un nouveau temps apparaît dans « Derniers chronos » de FFSA TV, puis choisis ce pilote ci-dessous.</p></div>
          ${horloge}
          <div class="calage">${passagesDates().map((p) => { const l = montee().lignes.find((x) => x.num === p.num); return `<button data-caler="${p.num}"><b>${p.num}</b> · ${esc(l?.pilote || "")} <span class="discret">${esc(l?.voiture || "")}</span></button>`; }).join("")}</div>`;
      } else if (etatMontee().autos?.[vidActive] && !etatMontee().confirmes?.[vidActive]) {
        const yt = infoYouTube(vidActive);
        z.innerHTML = `<div class="aide suggestion"><p><b>Calage automatique</b> ${yt && !yt.fiable ? "(vidéo raccourcie par FFSA TV : calage estimé sur la fin du direct)" : "(heure de début du direct YouTube)"}</p>
          <p>Vérifie : là où en est la vidéo, l'horloge FFSA TV devrait afficher <b class="attendue" id="horloge-attendue">—</b></p>
          <div class="commandes"><button class="bouton fort" data-confirmer>C'est bon</button><button class="bouton" data-corriger>Corriger</button></div></div>`;
      } else if (etatMontee().corriger) {
        z.innerHTML = `<div class="aide"><p><b>Corriger le calage</b></p><p>Mets la vidéo en pause, recopie l'heure affichée au-dessus de « Derniers chronos », ou ajuste avec les boutons.</p>
          <p>Si la vidéo a une coupure, recale-toi juste après : le calage d'avant la coupure est gardé.</p></div>${horloge}` + reglage("Fermer", "data-fermer-calage")
          + `<p class="discret" style="margin:0">Horloge attendue à l'image : <b id="horloge-attendue">—</b> · <button class="lien" data-reinit>Tout recommencer</button></p>`;
      } else {
        const n = etatMontee().points?.[vidActive]?.length || 0;
        z.innerHTML = reglage("Recaler") + `<p class="discret" style="margin:0">Horloge attendue à l'image : <b id="horloge-attendue">—</b>${n > 1 ? ` · ${n} points de calage` : ""}</p>`;
      }
    } else {
      z.innerHTML = `<div id="zone-bouton"></div>`;
      rendreBouton();
    }
  }
  function groupesDepart() {
    const ordre = ordreDepart(), vus = new Set(), res = [];
    for (const d of departsMontee()) {
      if (vus.has(d.groupe)) continue;
      vus.add(d.groupe);
      const i = ordre.indexOf(d.num);
      if (i >= 0) res.push({ nom: d.groupe, i });
    }
    return res;
  }
  ecran.addEventListener("change", (ev) => {
    if (ev.target.id !== "sauter" || ev.target.value === "") return;
    memoriser({ i: +ev.target.value });
    afficher(true);
  });
  // Mode bouton : jusqu'à 4 voitures peuvent être en piste en même temps.
  // On affiche les 4 prochaines arrivées attendues ; on touche celle dont le temps apparaît.
  const EN_PISTE = 4;
  function enPiste() {
    const st = etatMontee(), pris = new Set([...(st.reveles || []), ...(st.passes || [])]);
    // Un pilote sans temps (abandon, non-partant) reste affiché pour ne rien dévoiler à l'avance,
    // puis disparaît une fois que 4 voitures parties après lui sont arrivées.
    const ordre = ordreDepart();
    const avecTemps = new Set(montee().lignes.filter((l) => l.t).map((l) => l.num));
    const kMax = Math.max(-1, ...(st.reveles || []).map((n) => ordre.indexOf(n)));
    return ordre.slice(st.i || 0).filter((n) => !pris.has(n) && (avecTemps.has(n) || !avecTemps.size || ordre.indexOf(n) > kMax - EN_PISTE)).slice(0, EN_PISTE);
  }
  function memoriser(changement) {
    const st = etatMontee();
    const avant = { i: st.i || 0, reveles: st.reveles || [], passes: st.passes || [], v: st.v || {}, m: st.m || {}, suspendu: !!st.suspendu };
    majEtat({ ...changement, hist: [...(st.hist || []), avant].slice(-80) });
  }

  // ----- Suivi semi-automatique -----
  // En course de côte, ce qui est régulier, c'est l'intervalle entre deux DÉPARTS.
  // Arrivée d'un pilote (dans la vidéo) = départ du 1er + rang de départ × intervalle + son temps de montée.
  // Les arrivées touchées à la main servent à calculer l'intervalle et à recaler le modèle.
  const tempsMontee = (n) => (montee().lignes.find((l) => l.num === n)?.t ?? null);
  function modele() {
    const st = etatMontee(), v = st.v || {}, m = st.m || {};
    const ordre = ordreDepart();
    // ancres : arrivées touchées à la main, avec un temps connu
    const ancres = (st.reveles || []).filter((n) => m[n] && v[n] != null && memeVideo(st, n) && tempsMontee(n) != null)
      .map((n) => ({ n, k: ordre.indexOf(n), depart: v[n] - tempsMontee(n) / 1000 }))
      .filter((a) => a.k >= 0);
    if (ancres.length < 2) return null;
    const intervalles = [];
    for (let i = 1; i < ancres.length; i++) {
      const a = ancres[i - 1], b = ancres[i];
      if (b.k <= a.k) continue;
      const d = (b.depart - a.depart) / (b.k - a.k);
      if (d >= 5 && d <= 240) intervalles.push(d);
    }
    if (!intervalles.length) return null;
    const recents = intervalles.slice(-4).sort((x, y) => x - y);
    const D = recents[Math.floor(recents.length / 2)];
    const der = ancres.at(-1);
    // on recale sur la dernière arrivée touchée
    return { D, arrivee: (n) => { const k = ordre.indexOf(n), t = tempsMontee(n); return k < 0 || t == null ? null : der.depart + (k - der.k) * D + t / 1000; } };
  }
  function cadence() { return modele()?.D ?? null; }
  function moteurAuto() {
    if (mode() !== "bouton" || !joueur?.getPlayerState || joueur.getPlayerState() !== 1) return;
    const st = etatMontee();
    if (st.semi === false || st.suspendu) return;
    const mod = modele(); if (!mod) return;
    const maintenant = (tempsVideo() - decalUtil()) / 1000;
    // parmi les voitures attendues, la première dont l'arrivée prévue est passée
    const candidats = enPiste().map((n) => ({ n, a: mod.arrivee(n) })).filter((c) => c.a != null && c.a <= maintenant).sort((x, y) => x.a - y.a);
    if (!candidats.length) return;
    const c = candidats[0];
    memoriser({ reveles: [...(st.reveles || []), c.n], v: { ...(st.v || {}), [c.n]: c.a }, vid: { ...(st.vid || {}), [c.n]: vidActive } });
    afficher(true);
  }

  function etatSuivi() {
    const st = etatMontee();
    if (st.semi === false) return `<div class="suivi"><span>Suivi auto désactivé.</span><button class="bouton" data-act="semi">Activer</button></div>`;
    if (!joueur) return `<div class="suivi"><span>Charge la vidéo pour activer le suivi auto.</span></div>`;
    const pas = cadence();
    if (!pas) return `<div class="suivi"><span>Suivi auto : touche ${(st.m && Object.keys(st.m).length) ? "encore une arrivée" : "2 arrivées de suite"} pour le lancer.</span><button class="bouton" data-act="semi">Désactiver</button></div>`;
    if (st.suspendu) return `<div class="suivi pause"><span>Suivi auto en pause. Touche le prochain pilote à son arrivée pour reprendre.</span><button class="bouton" data-act="pause-auto">Reprendre</button></div>`;
    return `<div class="suivi actif"><span>Suivi auto : un départ toutes les ~${Math.round(pas)} s, arrivées calculées avec le temps de chaque pilote. Si l'appli est en avance, touche « Annuler » ; si elle est en retard, touche le pilote.</span><button class="bouton" data-act="pause-auto">Pause</button></div>`;
  }
  function rendreBouton() {
    const zb = $("#zone-bouton"); if (!zb) return;
    const st = etatMontee();
    const liste = enPiste();
    const total = ordreDepart().length, faits = (st.reveles || []).length + (st.passes || []).length;
    zb.innerHTML = `
      <p class="discret">Touche le pilote dès que son temps apparaît dans « Derniers chronos » de FFSA TV (${faits}/${total}).</p>
      ${etatSuivi()}
      ${liste.length ? `<div class="piste">${liste.map((n, k) => { const f = infoPilote(n); return `
        <div class="en-piste ${k === 0 ? "premier" : ""}">
          <button class="arrivee" data-arrive="${n}"><b>${n} · ${esc(f.pilote)}</b><small>${esc(f.voiture)} · ${esc(f.grp)} ${esc(f.cla)}</small></button>
          <button class="abandon" data-passe="${n}" aria-label="Pas de temps pour le ${n}">Pas de temps</button>
        </div>`; }).join("")}</div>` : `<p class="prochain"><b>Tous les pilotes sont passés.</b></p>`}
      <div class="commandes">
        <select id="sauter" class="bouton" aria-label="Reprendre à un groupe"><option value="">Reprendre à…</option>${groupesDepart().map((g) => `<option value="${g.i}">${esc(g.nom)}</option>`).join("")}</select>
        <button class="bouton" data-act="annuler" ${!(st.hist || []).length ? "disabled" : ""}>Annuler</button>
        <button class="bouton" data-act="reset" ${!faits && !(st.i) ? "disabled" : ""}>Recommencer</button>
      </div>`;
  }

  ecran.addEventListener("click", (ev) => {
    const t = ev.target.closest("button"); if (!t || t.dataset.fav) return;
    if (t.dataset.mode) { majEtat({ mode: t.dataset.mode }); rendreMode(); afficher(true); }
    else if (t.dataset.caler) {
      const p = passagesDates().find((x) => x.num === +t.dataset.caler);
      majDecalage(p.heure - tempsVideo()); rendreMode(); afficher(true);
    } else if (t.dataset.calerDirect) {
      const p = passagesDirect().find((x) => x.num === +t.dataset.calerDirect);
      majEtat({ retard: Date.now() - p.heure, caler: false }); rendreMode(); afficher(true);
    } else if (t.dataset.regler) {
      if (mode() === "direct") majEtat({ retard: (etatMontee().retard ?? 20000) + +t.dataset.regler });
      else ajusterDecalage(-t.dataset.regler);
      rendreMode(); afficher(true);
    } else if (t.hasAttribute("data-confirmer")) {
      const yt = infoYouTube(vidActive);
      if (yt?.fiable) apprendreBiais(decalageVideo() - yt.debut);
      majEtat({ confirmes: { ...(etatMontee().confirmes || {}), [vidActive]: true } }); rendreMode();
    } else if (t.hasAttribute("data-corriger")) {
      majEtat({ confirmes: { ...(etatMontee().confirmes || {}), [vidActive]: true }, corriger: true }); rendreMode();
    } else if (t.hasAttribute("data-recaler")) { if (mode() === "direct") majEtat({ caler: true }); else majEtat({ corriger: true }); rendreMode(); afficher(true); }
    else if (t.hasAttribute("data-fermer-calage")) { majEtat({ corriger: false }); rendreMode(); }
    else if (t.hasAttribute("data-reinit")) { majEtat({ corriger: false }); majDecalage(null); rendreMode(); afficher(true); }
    else if (t.id === "plein") pleinEcran();
    else if (t.dataset.partie) { const url = `https://youtu.be/${t.dataset.partie}`; $("#lien").value = url; chargerVideo(url); afficher(true); rendreMode(); }
    else if (t.id === "toucher-clt") { ongletClt = "scratch"; $("#panneau-clt").hidden = false; $("#voile-clt").hidden = false; rendrePanneauClt(); }
    else if (t.dataset.onglet) { ongletClt = t.dataset.onglet; rendrePanneauClt(); }
    else if (t.id === "fermer-clt") fermerClt();
    else if (t.dataset.arrive) {
      const st = etatMontee(), n = +t.dataset.arrive;
      const ch = { reveles: [...(st.reveles || []), n], suspendu: false };
      if (joueur) { ch.v = { ...(st.v || {}), [n]: tempsVideo() / 1000 }; ch.m = { ...(st.m || {}), [n]: true }; ch.vid = { ...(st.vid || {}), [n]: vidActive }; }
      memoriser(ch); afficher(true);
    }
    else if (t.dataset.act === "reset") { memoriser({ i: 0, reveles: [], passes: [], v: {}, m: {}, suspendu: false }); afficher(true); }
    else if (t.dataset.act === "pause-auto") { majEtat({ suspendu: !etatMontee().suspendu }); afficher(true); }
    else if (t.dataset.act === "semi") { majEtat({ semi: etatMontee().semi === false }); afficher(true); }
    else if (t.dataset.passe) { const st = etatMontee(); memoriser({ passes: [...(st.passes || []), +t.dataset.passe] }); afficher(true); }
    else if (t.dataset.act === "annuler") {
      const hist = etatMontee().hist || [];
      // Après une annulation, le suivi auto attend la prochaine arrivée touchée à la main.
      if (hist.length) majEtat({ ...hist.at(-1), suspendu: true, hist: hist.slice(0, -1) });
      afficher(true);
    }
  });
  vue.querySelector(".puces").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-es]"); if (!b) return;
    es = +b.dataset.es; history.replaceState(null, "", `#/v/${annee}/${id}/${es}`);
    choisirMontee();
  });
  brancherFiltres($("#zone-filtres"), filtre, (f) => afficher(f));
  brancherEtoiles($("#zone-clt"), () => afficher(true));

  // --- vidéo ---
  let joueurPret = null;
  async function chargerVideo(url) {
    const vid = idYoutube(url);
    if (!vid) return;
    vidActive = vid;
    rendreParties();
    autoCalage();
    memo.ecrire(`video.${id}.lien`, url);
    majEtat({ lien: url });
    // Reprise : on repart de la position enregistrée pour cette vidéo, sinon du début demandé dans le lien.
    const st = etatMontee();
    // Long direct (toute la journée) : on démarre 1 min avant le premier départ de la montée.
    const vf = videosAuto().find((v) => v.id === vid), ps = passagesDates();
    const debutDirect = vf?.debut ? (vf.fin && vf.duree && Math.abs(vf.fin - vf.debut - vf.duree) >= 90000 ? vf.fin - vf.duree : vf.debut) : null;
    const premier = ps.length ? Math.min(...ps.map((p) => p.depart ?? p.heure - (p.t || 0))) : null;
    const auto = debutDirect && premier && premier - debutDirect > 180000 ? Math.floor((premier - debutDirect) / 1000 - 60) : 0;
    const depart = st.posVid === vid && st.pos > 5 ? Math.floor(st.pos) : debutYoutube(url) || auto;
    const YT = await chargerApiYoutube();
    // Un seul lecteur : s'il est en cours de création, on attend qu'il soit prêt avant de changer de vidéo
    // (deux lecteurs créés coup sur coup laissaient l'appli lire un lecteur mort, figé à 0:00).
    if (!joueurPret) {
      joueurPret = new Promise((ok) => {
        joueur = new YT.Player("joueur", { videoId: vid, playerVars: { playsinline: 1, rel: 0, fs: 0, start: depart }, events: { onReady: () => ok(joueur) } });
      });
      return;
    }
    const j = await joueurPret;
    if (vid === vidActive && j.getVideoData?.().video_id !== vid) j.cueVideoById({ videoId: vid, startSeconds: depart });
  }
  $("#form-lien").addEventListener("submit", (ev) => { ev.preventDefault(); chargerVideo($("#lien").value.trim()); });

  // Vidéos FFSA TV trouvées pour cette montée (plusieurs si le direct a été relancé)
  function videosAuto() {
    const e = Object.entries(videosFFSA?.epreuves?.[id] || {}).find(([k, v]) => +k === es || v.nom === montee()?.nom)?.[1];
    return e ? (e.videos || (e.id ? [e] : [])) : [];
  }
  function rendreParties() {
    const z = $("#parties"); if (!z) return;
    const vs = videosAuto();
    z.innerHTML = vs.length > 1 ? `<span class="discret">Direct en ${vs.length} parties :</span>${vs.map((v, i) => `<button class="${v.id === vidActive ? "on" : ""}" data-partie="${v.id}">Partie ${i + 1}</button>`).join("")}` : "";
  }
  function choisirMontee() {
    majChampsReglages();
    vue.querySelectorAll(".puces button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.es === es)));
    // Vidéo : lien collé pour cette montée, sinon vidéo FFSA TV trouvée automatiquement, sinon dernier lien de l'épreuve.
    const auto = videosAuto();
    const lien = etatMontee().lien || (auto[0] ? `https://youtu.be/${auto[0].id}` : "") || memo.lire(`video.${id}.lien`, "");
    vidActive = idYoutube(lien);
    rendreParties();
    $("#lien").value = lien;
    if (lien) chargerVideo(lien);
    $("#zone-filtres").innerHTML = "";
    dernierNeuf = undefined; $("#incrust").hidden = true;
    rendreMode();
    afficher(true);
  }
  choisirMontee();

  // Plein écran sur le cadre (vidéo + incrustation), en paysage si possible.
  function pleinEcran() {
    const c = $("#cadre");
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    (c.requestFullscreen?.() || Promise.reject()).then(() => screen.orientation?.lock?.("landscape").catch(() => { })).catch(() => { });
  }
  // Calage sur l'horloge FFSA TV : l'heure affichée à l'image donne la correspondance vidéo ↔ heure réelle.
  function heureVersInstant(hms) {
    const ref = passages().find((p) => p.heure)?.heure;
    if (!ref || !hms) return null;
    const [h, mi, se = 0] = hms.split(":").map(Number);
    const parts = Object.fromEntries(new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(new Date(ref)).map((x) => [x.type, +x.value]));
    let diff = ((h * 3600 + mi * 60 + se) - (parts.hour * 3600 + parts.minute * 60 + parts.second)) * 1000;
    if (diff > 432e5) diff -= 864e5; else if (diff < -432e5) diff += 864e5;
    // Montée sur deux jours (reprise le lendemain) : on prend le jour où il y a des passages à cette heure-là.
    const hs = passages().filter((p) => p.heure).map((p) => p.heure);
    const base = ref - (ref % 1000) + diff;
    const proche = (x) => Math.min(...hs.map((h) => Math.abs(h - x)));
    return [-2, -1, 0, 1, 2].map((k) => base + k * 864e5).sort((a, b) => proche(a) - proche(b))[0];
  }
  $("#voile-clt").addEventListener("click", fermerClt);
  // ▶ revoir l'arrivée d'un pilote (classement sous la vidéo ou panneau plein écran)
  ecran.addEventListener("click", (ev) => { const x = ev.target.closest("[data-saut]"); if (x) { ev.stopPropagation(); allerAuPilote(+x.dataset.saut); } }, true);
  ecran.addEventListener("submit", (ev) => {
    if (ev.target.id === "form-horloge") {
      ev.preventDefault();
      const instant = heureVersInstant($("#horloge").value);
      if (instant == null) return;
      if (mode() === "direct") majEtat({ retard: Date.now() - instant, caler: false });
      else { majDecalage(instant - tempsVideo()); majEtat({ corriger: false }); }
      rendreMode(); afficher(true);
      return;
    }
    if (ev.target.id !== "form-jeton") return;
    ev.preventDefault(); memo.ecrire("jeton", $("#jeton").value.trim()); erreurDirect = null; lireLeDirect();
  });

  // Direct : live.json publié par GitHub Actions sur la branche « direct », lu via l'API GitHub.
  async function lireLeDirect() {
    const jeton = memo.lire("jeton", "");
    try {
      const r = await fetch("https://api.github.com/repos/JohnKerDoe/JKD-Montagne/contents/live.json?ref=direct", {
        cache: "no-cache", headers: { Accept: "application/vnd.github.raw+json", ...(jeton ? { Authorization: "Bearer " + jeton } : {}) },
      });
      if (r.status === 403 || r.status === 429) throw new Error("GitHub limite les lectures sans jeton. Colle un jeton GitHub en lecture seule pour suivre le direct sans coupure.");
      if (r.status === 401) throw new Error("Ce jeton GitHub n'est pas accepté. Vérifie-le ou crée-en un nouveau.");
      if (!r.ok) throw new Error("Le direct n'a pas encore commencé.");
      const avant = JSON.stringify(direct);
      direct = await r.json();
      // Suivre automatiquement la montée en cours.
      const live = (direct.epreuves || []).find((x) => x.id === +id);
      if (live?.es && live.es !== esDirect) {
        const suivre = esDirect === undefined ? !esDemande : es === esDirect;
        esDirect = live.es;
        if (suivre && es !== live.es) { es = live.es; history.replaceState(null, "", `#/v/${annee}/${id}/${es}`); choisirMontee(); }
      }
      const avaitErreur = erreurDirect; erreurDirect = null;
      if (avaitErreur || avant !== JSON.stringify(direct)) { if (mode() === "direct") rendreMode(); afficher(); }
    } catch (e) {
      if (erreurDirect !== e.message) { erreurDirect = e.message; if (mode() === "direct") rendreMode(); }
    }
  }
  let sondeDirect = null;
  if (enCours) { lireLeDirect(); sondeDirect = setInterval(() => { if (mode() === "direct" && !document.hidden) lireLeDirect(); }, 5000); }

  // Chrono « En piste » fluide, au millième : recalculé à chaque image de l'écran.
  function tourner() {
    imageChrono = requestAnimationFrame(tourner);
    const el = pisteNum != null && pisteRef && pisteRef.num === pisteNum ? document.querySelector("#incrust .inc-course .ch") : null;
    if (!el) return;
    // YouTube ne donne sa position que ~4 fois par seconde : on interpole entre deux valeurs pour un chrono fluide.
    const vt = instantCourant(tempsVideoLisse()); if (vt == null) return;
    let ec = pisteRef.unite === "s" ? (vt - pisteRef.depart) * 1000 : vt - pisteRef.depart;
    if (pisteRef.t) ec = Math.min(ec, pisteRef.t);
    el.textContent = chrono(Math.max(0, Math.floor(ec)));
  }
  imageChrono = requestAnimationFrame(tourner);

  let derniereSauvegarde = 0;
  minuteur = setInterval(() => {
    if (mode() === "auto" || mode() === "direct") afficher();
    const ha = $("#horloge-attendue"), dec = decalageVideo();
    if (ha && mode() === "auto" && dec != null) ha.textContent = heureSec(dec + tempsVideo());
    // Enregistre la position toutes les 5 s pendant la lecture (pour « Reprendre »)
    if (joueur?.getPlayerState?.() === 1 && Date.now() - derniereSauvegarde > 5000) {
      derniereSauvegarde = Date.now();
      const pos = tempsVideo() / 1000;
      majEtat({ pos, posVid: vidActive });
      memo.ecrire("reprise", { annee: +annee, id: +id, es, titre: nomCourt(ep.titre), court: montee().court, pos, quand: Date.now() });
    }
    try { majEnPiste(); } catch { }
    try { majProgression(); } catch { }
    try { majCoupure(); } catch { }
    // ▶ depuis une fiche pilote : saut à son arrivée dès que la vidéo est prête et calée
    if (sautEnAttente && sautPossible() && heureArrivee(sautEnAttente)) { const n = sautEnAttente; sautEnAttente = null; allerA(heureArrivee(n) - 20000); }
    if (mode() === "bouton") { moteurAuto(); afficher(); }
  }, 400);
  let rechargement = null;
  if (enCours) rechargement = setInterval(async () => {
    [ep, chronoData] = await Promise.all([charger(`${annee}/${id}.json`, { frais: true }), charger(`${annee}/${id}-chrono.json`, { frais: true })]);
    await avecVhc();
    afficher(true);
  }, 60000);
  nettoyage.push(() => { cancelAnimationFrame(imageChrono); clearInterval(minuteur); clearInterval(rechargement); clearInterval(sondeDirect); clearTimeout(minuteurIncrust); try { joueur?.destroy(); } catch { } joueur = null; });
}

// ---------- Mes pilotes ----------
async function vueFavoris() {
  marquerBarre("favoris");
  entete("Mes pilotes");
  if (!favoris.size) {
    vue.innerHTML = `<h2>Mes pilotes</h2><p class="vide-msg">Touche l'étoile à côté d'un pilote dans un classement pour le suivre ici.</p>`;
    return;
  }
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  const index = await charger("index.json");
  let epreuves = [];
  for (const a of index?.annees || []) {
    const cal = await charger(`${a}/calendrier.json`);
    const passees = (cal?.epreuves || []).filter((e) => e.debut <= auj());
    if (passees.length) { epreuves = await Promise.all(passees.map((e) => charger(`${a}/${e.id}.json`))); break; }
  }
  epreuves = epreuves.filter(Boolean);
  const blocs = [...favoris].sort().map((nom) => {
    const res = epreuves.map((ep) => {
      const f = ep.final?.lignes.find((l) => l.pilote === nom);
      const vu = f || ep.montees.flatMap((m) => m.lignes).find((l) => l.pilote === nom);
      return vu ? { ep, f, vu } : null;
    }).filter(Boolean);
    const voiture = res.at(-1)?.vu.voiture || "";
    return `<div class="pilote"><header><b>${esc(nom)}</b><a class="lien-fiche" href="${lienPilote(nom)}">Fiche ›</a><button class="etoile" data-fav="${esc(nom)}" aria-pressed="true" aria-label="Ne plus suivre">★</button></header>
      <span class="discret">${esc(voiture)}</span>
      ${res.length ? `<table>${res.map((r) => `<tr><td><a href="#/e/${r.ep.debut.slice(0, 4)}/${r.ep.id}">${esc(nomCourt(r.ep.titre))}</a></td><td>${!resultatsVisibles(r.ep.id) ? `<span class="discret">Masqué</span>` : r.f ? `${r.f.pos}<sup>e</sup> · ${chrono(r.f.t)}` : "Non classé"}</td></tr>`).join("")}</table>` : `<p class="discret">Pas encore de résultat cette saison.</p>`}</div>`;
  });
  vue.innerHTML = `<h2>Mes pilotes</h2><p class="discret">Classement final de chaque manche de la saison.</p>
    <div class="commandes"><button class="bouton fort" id="cmp-deux">⚖ Comparer 2 pilotes</button></div><div class="favoris-liste">${blocs.join("")}</div>`;
  $("#cmp-deux").onclick = comparerDeux;
  brancherEtoiles($(".favoris-liste"), vueFavoris);
}

// ---------- Réglages et infos ----------
async function vueReglages() {
  marquerBarre("");
  entete("Réglages", "#/");
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  // Un seul petit fichier : les chiffres sont calculés chaque matin par GitHub (scripts/controle.mjs)
  const controle = await charger("controle.json", { frais: true });
  const st = controle?.stats || {};
  const index = st.annees ? null : await charger("index.json");
  const annees = st.annees || (index?.annees || []).map(String);
  const jeton = memo.lire("jeton", "");
  vue.innerHTML = `
    <h2>Réglages</h2>
    <h3>Incrustation sur la vidéo (par défaut)</h3>
    <div class="reglages">
      <label>Décalage de l'affichage <span><input type="number" id="r-decal" step="0.5" inputmode="decimal" value="${memo.lire("decalageAffichage", 0)}"> s</span></label>
      <label>Durée du bandeau d'arrivée <span><input type="number" id="r-duree" min="1" step="1" inputmode="numeric" value="${memo.lire("dureeResultat", 12)}"> s</span></label>
      <p class="discret">Valeurs par défaut. Chaque montée garde ensuite son propre réglage, fait depuis l'écran vidéo. Décalage positif : les temps s'affichent plus tard ; négatif : plus tôt.</p>
    </div>
    <h3>Direct</h3>
    <div class="reglages">
      <label>Jeton GitHub (lecture seule) <span><input type="password" id="r-jeton" value="${esc(jeton)}" placeholder="à coller ici" style="width:110px;text-align:left"><button class="bouton oeil" data-voir="r-jeton" type="button" aria-label="Afficher">👁</button><button class="bouton oeil" data-copier="r-jeton" type="button">Copier</button></span></label>
      <label>Lectures autorisées par heure <span id="r-limite">—</span> <button class="bouton" id="r-tester">Tester</button></label>
      <p class="discret">Sans jeton, GitHub n'accepte que 60 lectures par heure : le mode Direct s'arrêterait au bout de quelques minutes. Avec un jeton : 5 000.</p>
    </div>
    <h3>Autocalage des vidéos</h3>
    <div class="reglages">
      <label>Clé YouTube (API) <span><input type="password" id="r-cleyt" value="${esc(memo.lire("cleYouTube", ""))}" placeholder="à coller ici" style="width:110px;text-align:left"><button class="bouton oeil" data-voir="r-cleyt" type="button" aria-label="Afficher">👁</button><button class="bouton oeil" data-copier="r-cleyt" type="button">Copier</button></span></label>
      <label>Test <span id="r-cleyt-res">—</span> <button class="bouton" id="r-cleyt-test">Tester</button></label>
      <label>Retard de démarrage appris <span>${memo.lire("biaisYT", []).length ? `${(biaisYouTube() / 1000).toFixed(1).replace(".", ",")} s (sur ${memo.lire("biaisYT", []).length} calage${memo.lire("biaisYT", []).length > 1 ? "s" : ""})` : "pas encore"}</span></label>
      <p class="discret">Avec cette clé, l'appli lit l'heure de début officielle de chaque direct FFSA TV et se cale toute seule. Elle affine ensuite le petit retard de démarrage à chaque correction.</p>
    </div>
    <h3>Affichage</h3>
    <div class="reglages">
      <label>Bandeau « Nouveau leader » <span><button class="bouton ${memo.lire("nouveauLeader", true) ? "fort" : ""}" id="r-leader">${memo.lire("nouveauLeader", true) ? "Affiché" : "Masqué"}</button></span></label>
      <label>Pilotes VHC dans la vidéo <span><button class="bouton ${memo.lire("vhcVideo", true) ? "fort" : ""}" id="r-vhc">${memo.lire("vhcVideo", true) ? "Affichés" : "Masqués"}</button></span></label>
      <label>Thème <span class="choix-theme">${[["auto", "Auto"], ["clair", "Clair"], ["sombre", "Sombre"]].map(([k, l]) => `<button class="bouton ${memo.lire("theme", "auto") === k ? "fort" : ""}" data-theme="${k}">${l}</button>`).join("")}</span></label>
      <p class="discret">Auto suit le réglage du téléphone ou de la tablette.</p>
    </div>
    <h3>Synchro téléphone ↔ tablette</h3>
    <div class="reglages">
      <label>Synchroniser <span><button class="bouton ${memo.lire("synchro.active", false) ? "fort" : ""}" id="r-synchro">${memo.lire("synchro.active", false) ? "Activée" : "Activer"}</button> <button class="bouton" id="r-synchro-go" ${memo.lire("synchro.active", false) ? "" : "hidden"}>Maintenant</button></span></label>
      <label>État <span id="r-synchro-etat">${memo.lire("synchro.erreur", null) ? `<b class="ko">${esc(memo.lire("synchro.erreur", ""))}</b>` : memo.lire("synchro.quand", null) ? `dernière synchro ${new Date(memo.lire("synchro.quand", 0)).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : "jamais"}</span></label>
      <p class="discret">Pilotes suivis, calages, réglages de chaque montée et reprise sont partagés entre tes appareils, via un Gist privé de ton compte GitHub. Le jeton GitHub de chaque appareil doit avoir l'autorisation « Gists : lecture et écriture ». Les jetons et la clé YouTube restent sur chaque appareil.</p>
    </div>
    <h3>Surveillance</h3>
    <div class="reglages">
      ${controle ? `<label>Dernier contrôle <span>${new Date(controle.quand).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} · <b class="${controle.ok ? "ok" : "ko"}">${controle.ok ? "tout fonctionne" : "problème"}</b></span></label>
      ${controle.verifs.map((v) => `<label class="verif"><span class="${v.ok ? "ok" : "ko"}">${v.ok ? "✓" : "✗"}</span> ${esc(v.nom)} <span>${esc(v.detail)}</span></label>`).join("")}` : `<p class="discret">Premier contrôle demain matin.</p>`}
      <p class="discret">Chaque matin, GitHub vérifie que PatrickSoft et FFSA TV se lisent toujours. En cas de panne, une alerte est envoyée sur l'appli <b>ntfy</b>, sujet <b>jkd-montagne-97dbe30be7</b>.</p>
      <a class="bouton" href="https://ntfy.sh/jkd-montagne-97dbe30be7" target="_blank" rel="noopener">S'abonner aux alertes</a>
    </div>
    <h3>Mes données</h3>
    <div class="reglages">
      <label>Pilotes suivis <span>${favoris.size}</span></label>
      <label>Courses aux résultats affichés <span>${resultatsVus.size} <button class="bouton" id="r-masquer" ${resultatsVus.size ? "" : "disabled"}>Tout masquer</button></span></label>
      <label>Reprise de la dernière vidéo <span><button class="bouton" id="r-reprise" ${memo.lire("reprise", null) ? "" : "disabled"}>Oublier</button></span></label>
    </div>
    <h3>Infos</h3>
    <div class="reglages infos">
      <label>Version de l'appli <span><b>${VERSION_APP}</b> · ${DATE_VERSION}</span></label>
      <label>Saisons disponibles <span>${annees.slice().sort().join(", ")}</span></label>
      <label>Courses avec heures exactes <span>${st.terminees != null ? `${st.exactes} / ${st.terminees}` : "—"}</span></label>
      <label>Vidéos FFSA TV trouvées <span>${st.videos ?? "—"}</span></label>
      <label>Sources <span>PatrickSoft · FFSA MONTAGNE OFFICIEL</span></label>
      <div id="r-version" class="discret">Vérification des mises à jour…</div>
      <button class="bouton fort" id="r-maj">Mettre à jour l'appli</button>
      <p class="discret">Recharge la dernière version publiée sur GitHub, sans toucher à tes réglages.</p>
    </div>`;
  $("#r-decal").oninput = (e) => memo.ecrire("decalageAffichage", parseFloat(e.target.value.replace(",", ".")) || 0);
  $("#r-duree").oninput = (e) => memo.ecrire("dureeResultat", Math.max(1, parseFloat(e.target.value) || 12));
  $("#r-jeton").onchange = (e) => memo.ecrire("jeton", e.target.value.trim());
  $("#r-cleyt").onchange = (e) => memo.ecrire("cleYouTube", e.target.value.trim());
  // Teste la clé sur un direct FFSA TV connu (Limonest 2026, Course 1)
  $("#r-cleyt-test").onclick = async () => {
    const cle = $("#r-cleyt").value.trim(); memo.ecrire("cleYouTube", cle);
    const out = $("#r-cleyt-res"); out.textContent = "…";
    try {
      const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=tlT4HtuLu7Y&key=${encodeURIComponent(cle)}`);
      const d = await r.json();
      const deb = d.items?.[0]?.liveStreamingDetails?.actualStartTime;
      out.innerHTML = r.ok && deb ? `<b class="ok">OK</b> · direct lancé à ${heureSec(Date.parse(deb))}` : `<b class="ko">${esc(d.error?.message?.slice(0, 60) || "clé refusée")}</b>`;
    } catch { out.innerHTML = `<b class="ko">pas de réseau</b>`; }
  };
  // Teste le jeton : GitHub renvoie le nombre de lectures autorisées par heure (60 sans jeton, 5 000 avec)
  // Afficher / copier le jeton et la clé (pour les recopier sur un autre appareil)
  vue.querySelectorAll("[data-voir]").forEach((b) => b.onclick = () => { const i = $("#" + b.dataset.voir); i.type = i.type === "password" ? "text" : "password"; b.textContent = i.type === "password" ? "👁" : "🙈"; });
  vue.querySelectorAll("[data-copier]").forEach((b) => b.onclick = async () => { const v = $("#" + b.dataset.copier).value.trim(); if (!v) return; try { await navigator.clipboard.writeText(v); b.textContent = "Copié ✓"; } catch { const i = $("#" + b.dataset.copier); i.type = "text"; i.select(); b.textContent = "Sélectionné"; } setTimeout(() => (b.textContent = "Copier"), 2000); });
  $("#r-tester").onclick = async () => {
    const j = $("#r-jeton").value.trim(); memo.ecrire("jeton", j);
    const out = $("#r-limite"); out.textContent = "…";
    try {
      const r = await fetch("https://api.github.com/rate_limit", { cache: "no-store", headers: j ? { Authorization: "Bearer " + j } : {} });
      if (r.status === 401) { out.innerHTML = `<b class="ko">jeton refusé</b>`; return; }
      const d = await r.json();
      out.innerHTML = `<b class="${d.rate.limit >= 5000 ? "ok" : "ko"}">${d.rate.limit.toLocaleString("fr-FR")}</b> (reste ${d.rate.remaining.toLocaleString("fr-FR")})`;
    } catch { out.innerHTML = `<b class="ko">pas de réseau</b>`; }
  };
  $("#r-masquer").onclick = () => { resultatsVus.clear(); memo.ecrire("resultatsVus", []); vueReglages(); };
  $("#r-reprise").onclick = () => { memo.ecrire("reprise", null); vueReglages(); };
  $("#r-leader").onclick = () => { memo.ecrire("nouveauLeader", !memo.lire("nouveauLeader", true)); vueReglages(); };
  $("#r-vhc").onclick = () => { memo.ecrire("vhcVideo", !memo.lire("vhcVideo", true)); vueReglages(); };
  vue.querySelectorAll("[data-theme]").forEach((b) => b.onclick = () => { memo.ecrire("theme", b.dataset.theme); appliquerTheme(); vueReglages(); });
  const lancerSynchro = async () => {
    $("#r-synchro-etat").textContent = "synchro…";
    try { const n = await synchroniser(); $("#r-synchro-etat").innerHTML = `<span class="ok">OK${n ? ` · ${n} élément${n > 1 ? "s" : ""} reçu${n > 1 ? "s" : ""}` : ""}</span>`; }
    catch (e) { $("#r-synchro-etat").innerHTML = `<b class="ko">${esc(e.message)}</b>`; }
  };
  $("#r-synchro").onclick = () => {
    const actif = !memo.lire("synchro.active", false);
    memo.ecrire("synchro.active", actif);
    $("#r-synchro").textContent = actif ? "Activée" : "Activer"; $("#r-synchro").classList.toggle("fort", actif); $("#r-synchro-go").hidden = !actif;
    if (actif) lancerSynchro();
  };
  $("#r-synchro-go").onclick = lancerSynchro;
  $("#r-maj").onclick = () => { $("#r-maj").textContent = "Mise à jour…"; mettreAJour(); };
  versionPubliee().then((v) => {
  const zone = $("#r-version");
  if (zone && v) zone.innerHTML = plusRecente(v.version, VERSION_APP)
    ? `<b class="ko">Version ${esc(v.version)} disponible</b><ul>${(v.nouveautes || []).map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`
    : `<span class="ok">Tu as la dernière version.</span>`;
  });
}

// ---------- Autocalage : heure de début officielle des directs YouTube ----------
// L'API YouTube (clé gratuite, saisie dans les Réglages) donne l'heure exacte de démarrage d'un direct :
// le 0:00 de la vidéo correspond à cette heure, à un petit retard de démarrage près (appris au fil des calages).
// Si FFSA TV a raccourci la vidéo après le direct (attente du début coupée), sa durée est plus courte
// que fin − début du direct : le début n'est alors plus fiable, la fin l'est en général.
const infoYouTube = (vid) => memo.lire("ytInfo." + vid, null);
const dureeIso = (x) => { const m = (x || "").match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (((+m[1] || 0) * 24 + (+m[2] || 0)) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) * 1000 : null; };
async function debutDirectYouTube(vid) {
  if (!vid) return null;
  const cache = memo.lire("ytInfo." + vid, undefined);
  if (cache !== undefined) return cache;
  const cle = memo.lire("cleYouTube", "");
  if (!cle) return null;
  try {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,contentDetails&id=${vid}&key=${encodeURIComponent(cle)}`);
    if (!r.ok) return null;
    const it = (await r.json()).items?.[0];
    const debut = Date.parse(it?.liveStreamingDetails?.actualStartTime || "") || null;
    const fin = Date.parse(it?.liveStreamingDetails?.actualEndTime || "") || null;
    const duree = dureeIso(it?.contentDetails?.duration);
    const info = debut ? { debut, fin, duree, fiable: !fin || !duree || Math.abs(fin - debut - duree) < 90000 } : null;
    memo.ecrire("ytInfo." + vid, info); // null = pas un direct : inutile de redemander
    return info;
  } catch { return null; }
}
// Retard de démarrage appris : médiane des écarts constatés lors des calages (10 derniers)
const biaisYouTube = () => { const b = [...memo.lire("biaisYT", [])].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
function apprendreBiais(ecart) {
  if (!Number.isFinite(ecart) || Math.abs(ecart) > 10 * 60000) return; // on ignore les écarts aberrants (> 10 min)
  memo.ecrire("biaisYT", [...memo.lire("biaisYT", []), Math.round(ecart)].slice(-10));
}
const heureSec = (ms) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(ms));

// ---------- Mise à jour dans l'appli ----------
// version.json est publié avec chaque nouvelle version ; l'appli le compare à sa propre version.
const plusRecente = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function versionPubliee() {
  try { const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function mettreAJour() {
  // Le navigateur garde une copie des fichiers jusqu'à 10 min (GitHub Pages) : on la remplace d'abord
  // par la dernière version, sinon le rechargement réafficherait l'ancienne.
  try { await Promise.all(["./", "index.html", "app.js", "style.css", "sw.js", "manifest.webmanifest"].map((u) => fetch(u, { cache: "reload" }))); } catch { }
  try { for (const r of (await navigator.serviceWorker?.getRegistrations?.()) || []) await r.unregister(); } catch { }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { }
  location.reload();
}
async function verifierMiseAJour() {
  const v = await versionPubliee();
  if (!v || !plusRecente(v.version, VERSION_APP) || memo.lire("majIgnoree", "") === v.version) return;
  const b = document.createElement("div");
  b.className = "bandeau-maj";
  b.innerHTML = `<span><b>Version ${esc(v.version)} disponible</b>${v.nouveautes?.[0] ? `<br><small>${esc(v.nouveautes[0])}</small>` : ""}</span>
    <button class="bouton fort" id="maj-ok">Mettre à jour</button><button class="maj-x" id="maj-x" aria-label="Plus tard">✕</button>`;
  document.body.appendChild(b);
  $("#maj-ok").onclick = () => { $("#maj-ok").textContent = "…"; mettreAJour(); };
  $("#maj-x").onclick = () => { memo.ecrire("majIgnoree", v.version); b.remove(); };
}

// ======================================================================
// Pilotes, comparateur, championnat, résumé de montée
// ======================================================================
const saisonsCache = {};
// Épreuves passées d'une saison (CFM, et VHC rattachées), dans l'ordre du calendrier
async function chargerSaison(annee) {
  if (saisonsCache[annee]) return saisonsCache[annee];
  const cal = await charger(`${annee}/calendrier.json`);
  const ids = (cal?.epreuves || []).filter((e) => e.debut <= auj()).flatMap((e) => (e.vhc ? [e.id, e.vhc] : [e.id]));
  const eps = (await Promise.all(ids.map((id) => charger(`${annee}/${id}.json`)))).filter((e) => e?.montees?.some((m) => m.lignes.length));
  return (saisonsCache[annee] = eps);
}
const anneesDispo = async () => ((await charger("index.json"))?.annees || []).filter((a) => String(a) <= auj().slice(0, 4)).sort((a, b) => b - a);
const estCourse = (m) => /course/i.test(m.court);
const sup = (n) => `<sup>${n === 1 ? "er" : "e"}</sup>`;
const lienPilote = (nom) => `#/p/${encodeURIComponent(nom)}`;
const placeGroupe = (m, l) => {
  const g = m.lignes.filter((x) => x.t && x.grp === l.grp && x.serie === l.serie).sort((a, b) => a.t - b.t);
  return { rg: g.findIndex((x) => x.num === l.num) + 1, tot: g.length };
};
// Ce qu'un pilote a fait sur une épreuve
function pilotePeut(ep, nom) {
  const montees = ep.montees.map((m) => ({ m, l: m.lignes.find((l) => l.pilote === nom) })).filter((x) => x.l);
  if (!montees.length) return null;
  return { ep, montees, final: ep.final?.lignes.find((l) => l.pilote === nom) || null, l: montees.at(-1).l };
}
const tousLesPilotes = (eps) => {
  const n = new Map();
  for (const ep of eps) for (const m of ep.montees) for (const l of m.lignes) if (!n.has(l.pilote)) n.set(l.pilote, { nom: l.pilote, grp: l.grp, voiture: l.voiture, vhc: !!ep.cfm });
  return [...n.values()];
};

// ---------- Fiche pilote ----------
async function vueFiche(nomEnc, anneeDemandee) {
  const nom = decodeURIComponent(nomEnc || "");
  marquerBarre("favoris");
  entete(esc(nom), "#/f");
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  const annees = await anneesDispo();
  const parAnnee = [];
  for (const a of annees) {
    const eps = await chargerSaison(a);
    const res = eps.map((ep) => pilotePeut(ep, nom)).filter(Boolean);
    if (res.length) parAnnee.push({ a, res });
  }
  if (!parAnnee.length) { vue.innerHTML = `<p class="vide-msg">Aucune course trouvée pour ce pilote.</p>`; return; }
  const sel = parAnnee.find((x) => String(x.a) === String(anneeDemandee)) || parAnnee[0];
  const der = sel.res.at(-1).l;
  titre.innerHTML = `${esc(nom)}<small class="sous-titre">${esc(der.voiture)} · groupe ${esc(der.grp)} · n°${der.num}</small>`;
  const visibles = sel.res.filter((r) => resultatsVisibles(r.ep.id));
  const places = visibles.map((r) => r.final?.pos).filter(Boolean);
  const pire = Math.max(...places, 1), mieux = Math.min(...places, pire);
  vue.innerHTML = `
    <div class="commandes"><button class="bouton fort" id="fp-cmp">⚖ Comparer avec…</button>
      <button class="bouton ${estFavori(nom) ? "fort" : ""}" id="fp-fav">${estFavori(nom) ? "★ Suivi" : "☆ Suivre"}</button></div>
    ${parAnnee.length > 1 ? `<div class="puces">${parAnnee.map((x) => `<a class="puce" href="${lienPilote(nom)}/${x.a}" ${x === sel ? 'aria-current="true"' : ""}>${x.a}</a>`).join("")}</div>` : ""}
    <div class="carte-fp"><h3>Saison ${sel.a}</h3>
      <p class="discret">${sel.res.length} course${sel.res.length > 1 ? "s" : ""}${places.length ? ` · meilleure place finale ${Math.min(...places)}<sup>e</sup>` : ""}${sel.res.length > visibles.length ? ` · ${sel.res.length - visibles.length} masquée${sel.res.length - visibles.length > 1 ? "s" : ""}` : ""}</p>
      ${places.length > 1 ? `<div class="fp-courbe">${visibles.map((r) => r.final?.pos ? `<i style="height:${Math.round(20 + 80 * (pire - r.final.pos) / Math.max(1, pire - mieux))}%" title="${esc(nomCourt(r.ep.titre))} : ${r.final.pos}e"></i>` : "").join("")}</div><p class="discret">Place finale, course par course (plus haut = mieux)</p>` : ""}
    </div>
    ${sel.res.slice().reverse().map((r) => {
      const ep = r.ep, idCfm = ep.cfm || ep.id, visible = resultatsVisibles(ep.id);
      return `<div class="carte-fp"><h3><a href="#/e/${sel.a}/${ep.id}">${esc(nomCourt(ep.titre))}</a>${ep.cfm ? ` <small class="tag-vhc">VHC</small>` : ""}</h3>
        <p class="discret">${jourMois(ep.debut).j} ${jourMois(ep.debut).m}${visible && r.final ? ` · final ${r.final.pos}<sup>e</sup> · ${chrono(r.final.t)}` : ""}</p>
        ${visible ? `<table class="fp-table"><tr><th>Montée</th><th>Temps</th><th>Groupe</th><th></th></tr>${r.montees.map(({ m, l }) => {
          const pg = l.t ? placeGroupe(m, l) : null;
          const lien = ep.cfm ? `#/v/${sel.a}/${idCfm}/vhc${m.es}` : `#/v/${sel.a}/${ep.id}/${m.es}`;
          return `<tr><td>${esc(m.court)}</td><td>${l.t ? chrono(l.t) : "—"}</td><td>${pg ? `${pg.rg}/${pg.tot}` : ""}</td><td>${l.t ? `<a class="saut" href="${lien}/p${l.num}" aria-label="Revoir l'arrivée">▶</a>` : ""}</td></tr>`;
        }).join("")}</table>` : `<p class="discret">Résultats masqués · <a href="#/e/${sel.a}/${ep.id}">ouvrir l'épreuve</a></p>`}</div>`;
    }).join("")}`;
  $("#fp-fav").onclick = () => { basculerFavori(nom); vueFiche(nomEnc, anneeDemandee); };
  $("#fp-cmp").onclick = () => choisirPilote(`Comparer ${esc(nom.split(" ")[0])} avec…`, sel.a, nom, (autre) => { location.hash = `#/cmp/${encodeURIComponent(nom)}/${encodeURIComponent(autre)}/${sel.a}`; });
}

// Volet de choix d'un pilote : recherche + suggestions (même groupe, souvent ensemble)
async function choisirPilote(titreVolet, annee, avec, choisi) {
  const eps = await chargerSaison(annee);
  const pilotes = tousLesPilotes(eps).filter((p) => p.nom !== avec);
  const ref = avec ? tousLesPilotes(eps).find((p) => p.nom === avec) : null;
  const ensemble = (n) => eps.filter((ep) => pilotePeut(ep, n) && (!avec || pilotePeut(ep, avec))).length;
  const sugg = (avec ? pilotes.filter((p) => p.grp === ref?.grp) : pilotes.filter((p) => estFavori(p.nom)))
    .map((p) => ({ ...p, n: ensemble(p.nom) })).filter((p) => p.n).sort((a, b) => b.n - a.n).slice(0, 8);
  const voile = document.createElement("div");
  voile.className = "volet-voile";
  voile.innerHTML = `<div class="volet" role="dialog" aria-label="${titreVolet}"><b>${titreVolet}</b>
    <input type="search" id="volet-q" placeholder="🔍 Nom du pilote" autocomplete="off">
    <div id="volet-liste"></div></div>`;
  document.body.appendChild(voile);
  const liste = (q) => {
    const x = q ? pilotes.filter((p) => p.nom.toLowerCase().includes(q.toLowerCase())).slice(0, 12) : sugg;
    $("#volet-liste").innerHTML = (q ? "" : `<p class="discret">${avec ? `Même groupe (${esc(ref?.grp || "")})` : "Tes pilotes"}</p>`) +
      (x.length ? x.map((p) => `<button class="volet-ligne" data-nom="${esc(p.nom)}"><span>${esc(p.nom)}${p.vhc ? ` <small class="tag-vhc">VHC</small>` : ""}</span><small>${p.n ? `${p.n} course${p.n > 1 ? "s" : ""} ensemble` : esc(p.grp)}</small></button>`).join("") : `<p class="discret">Aucun pilote.</p>`);
  };
  liste("");
  $("#volet-q").oninput = (e) => liste(e.target.value.trim());
  voile.onclick = (e) => {
    const b = e.target.closest("[data-nom]");
    if (b) { voile.remove(); choisi(b.dataset.nom); } else if (e.target === voile) voile.remove();
  };
  nettoyage.push(() => voile.remove());
}

// ---------- Comparateur ----------
async function vueComparer(aEnc, bEnc, anneeDemandee) {
  const A = decodeURIComponent(aEnc || ""), B = decodeURIComponent(bEnc || "");
  marquerBarre("favoris");
  entete("Comparer", "#/f");
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  const annees = await anneesDispo();
  const annee = anneeDemandee || annees[0];
  titre.innerHTML = `Comparer<small class="sous-titre">Saison ${annee}</small>`;
  const eps = (await chargerSaison(annee)).filter((ep) => resultatsVisibles(ep.id));
  const lignes = eps.map((ep) => ({ ep, a: pilotePeut(ep, A), b: pilotePeut(ep, B) })).filter((x) => x.a || x.b);
  let fa = 0, fb = 0, ma = 0, mb = 0;
  for (const x of lignes) {
    if (x.a?.final && x.b?.final) x.a.final.pos < x.b.final.pos ? fa++ : fb++;
    for (const m of x.ep.montees.filter(estCourse)) {
      const la = m.lignes.find((l) => l.pilote === A && l.t), lb = m.lignes.find((l) => l.pilote === B && l.t);
      if (la && lb) la.t < lb.t ? ma++ : mb++;
    }
  }
  const vehicule = (n) => { const p = lignes.map((x) => (n === A ? x.a : x.b)).filter(Boolean).at(-1)?.l; return p ? `${esc(p.voiture)} · ${esc(p.grp)}` : ""; };
  const barre = (x, y) => x + y ? `<div class="cmp-barre"><span style="flex:${x || 0.0001}">${x}</span><span style="flex:${y || 0.0001}">${y}</span></div>` : `<p class="discret">Aucune.</p>`;
  vue.innerHTML = `
    <div class="cmp-tete"><a href="${lienPilote(A)}"><b>${esc(A)}</b><small>${vehicule(A)}</small></a><span>vs</span><a href="${lienPilote(B)}"><b>${esc(B)}</b><small>${vehicule(B)}</small></a></div>
    <div class="carte-fp"><h3>Face-à-face</h3>
      <p class="discret">Classement final, épreuves courues ensemble</p>${barre(fa, fb)}
      <p class="discret">Montées de course gagnées l'un contre l'autre</p>${barre(ma, mb)}</div>
    <div class="carte-fp"><table class="fp-table"><tr><th>Course</th><th>${esc(A.split(" ")[0])}</th><th>${esc(B.split(" ")[0])}</th><th>Écart</th></tr>
      ${lignes.map((x) => {
        const pa = x.a?.final?.pos, pb = x.b?.final?.pos, ta = x.a?.final?.t, tb = x.b?.final?.t;
        const d = ta && tb ? ta - tb : null;
        return `<tr><td><a href="#/e/${annee}/${x.ep.id}">${esc(nomCourt(x.ep.titre))}</a></td><td class="${pa && pb && pa < pb ? "mieux" : ""}">${pa ? pa + sup(pa) : "—"}</td><td class="${pa && pb && pb < pa ? "mieux" : ""}">${pb ? pb + sup(pb) : "—"}</td><td>${d != null ? (d < 0 ? "−" : "+") + chrono(Math.abs(d)) : ""}</td></tr>`;
      }).join("")}</table>
      <p class="discret">Écart : temps final de ${esc(A.split(" ")[0])} moins celui de ${esc(B.split(" ")[0])}. Les épreuves dont tu as masqué les résultats ne sont pas comptées.</p></div>
    <div class="commandes"><button class="bouton" id="cmp-autre">Changer de pilote</button></div>`;
  $("#cmp-autre").onclick = () => choisirPilote("Comparer avec…", annee, A, (n) => { location.hash = `#/cmp/${encodeURIComponent(A)}/${encodeURIComponent(n)}/${annee}`; });
}
// « Comparer 2 pilotes » depuis Mes pilotes : on choisit l'un puis l'autre
async function comparerDeux() {
  const a = (await anneesDispo())[0];
  choisirPilote("Premier pilote", a, null, (A) => choisirPilote(`Comparer ${esc(A.split(" ")[0])} avec…`, a, A, (B) => { location.hash = `#/cmp/${encodeURIComponent(A)}/${encodeURIComponent(B)}/${a}`; }));
}

// ---------- Championnat ----------
// Estimation : scratch (30, 26, 22…) + groupe (10, 8, 6…) + classe (3, 2, 1) sur le classement final de chaque manche,
// par série. Les manches dont les résultats sont masqués ne comptent pas (sauf « Tout compter »).
const PTS_SCRATCH = [30, 26, 22, 18, 15, 12, 10, 8, 7, 6, 5, 4, 3, 2, 1], PTS_GROUPE = [10, 8, 6, 5, 4, 3, 2, 1], PTS_CLASSE = [3, 2, 1];
function pointsManche(ep, vhc) {
  const fl = (ep.final?.lignes || []).filter((l) => l.t);
  const series = vhc ? { VHC: fl } : fl.reduce((o, l) => ((o[l.serie] ||= []).push(l), o), {});
  const res = {};
  for (const [serie, ls] of Object.entries(series)) {
    const tri = [...ls].sort((a, b) => a.t - b.t);
    tri.forEach((l, i) => {
      const g = tri.filter((x) => x.grp === l.grp), c = g.filter((x) => x.cla === l.cla);
      const p = (PTS_SCRATCH[i] || 0) + (PTS_GROUPE[g.indexOf(l)] || 0) + (l.cla ? PTS_CLASSE[c.indexOf(l)] || 0 : 0);
      (res[serie] ||= []).push({ nom: l.pilote, voiture: l.voiture, grp: l.grp, pts: p, pos: i + 1 });
    });
  }
  return res;
}
async function vueChampionnat(anneeDemandee, serieDemandee) {
  marquerBarre("championnat");
  entete("Championnat");
  vue.innerHTML = `<p class="vide-msg">Chargement…</p>`;
  const annees = await anneesDispo();
  const annee = anneeDemandee || annees[0];
  const tout = memo.lire("champTout", false);
  const eps = await chargerSaison(annee);
  const cfm = eps.filter((e) => !e.cfm && e.final?.lignes?.length), vhc = eps.filter((e) => e.cfm && e.final?.lignes?.length);
  const comptees = (l) => l.filter((e) => tout || resultatsVisibles(e.id));
  const tables = {};
  for (const [liste, estVhc] of [[comptees(cfm), false], [comptees(vhc), true]]) {
    for (const ep of liste) for (const [serie, ls] of Object.entries(pointsManche(ep, estVhc))) {
      const t = (tables[serie] ||= new Map());
      for (const x of ls) { const p = t.get(x.nom) || { ...x, pts: 0, n: 0 }; p.pts += x.pts; p.n++; p.voiture = x.voiture; p.grp = x.grp; t.set(x.nom, p); }
    }
  }
  const series = ["Voitures de Sport", "Voitures de Production", "VHC"].filter((s) => tables[s]).concat(Object.keys(tables).filter((s) => !["Voitures de Sport", "Voitures de Production", "VHC"].includes(s)));
  const serie = series.find((s) => s === decodeURIComponent(serieDemandee || "")) || series[0];
  const nomSerie = (s) => s.replace("Voitures de ", "");
  titre.innerHTML = `Championnat ${annee}<small class="sous-titre">${comptees(cfm).length} manche${comptees(cfm).length > 1 ? "s" : ""} comptée${comptees(cfm).length > 1 ? "s" : ""} sur ${cfm.length}</small>`;
  const classement = serie ? [...tables[serie].values()].sort((a, b) => b.pts - a.pts) : [];
  const manches = serie === "VHC" ? comptees(vhc) : comptees(cfm);
  vue.innerHTML = `
    ${annees.length > 1 ? `<div class="puces">${annees.map((a) => `<a class="puce" href="#/c/${a}" ${String(a) === String(annee) ? 'aria-current="true"' : ""}>${a}</a>`).join("")}</div>` : ""}
    <div class="puces">${series.map((s) => `<a class="puce" href="#/c/${annee}/${encodeURIComponent(s)}" ${s === serie ? 'aria-current="true"' : ""}>${esc(nomSerie(s))}</a>`).join("")}</div>
    ${classement.length ? `<div class="carte-fp"><table class="fp-table champ">${classement.slice(0, 40).map((p, i) => `<tr><td>${i + 1}</td><td><a href="${lienPilote(p.nom)}/${annee}"><b>${esc(p.nom)}</b></a>${estFavori(p.nom) ? " ★" : ""}<small>${esc(p.voiture)} · ${esc(p.grp)}</small></td><td>${p.n}</td><td><b>${p.pts}</b></td></tr>`).join("")}</table>
      <p class="discret">Points calculés par l'appli : scratch (30, 26, 22…) + groupe (10, 8, 6…) + classe (3, 2, 1) sur le classement final de chaque manche. Estimation, sans les bonus ni la règle des meilleurs résultats retenus.</p></div>`
      : `<p class="vide-msg">Aucune manche comptée. Les manches dont tu n'as pas affiché les résultats ne comptent pas.</p>`}
    ${manches.length ? `<div class="carte-fp"><h3>Points par manche</h3>${manches.map((ep) => `<details><summary>${esc(nomCourt(ep.titre))}</summary><table class="fp-table">${(pointsManche(ep, serie === "VHC")[serie] || []).slice(0, 10).map((x) => `<tr><td>${x.pos}</td><td>${esc(x.nom)}</td><td>+${x.pts}</td></tr>`).join("")}</table></details>`).join("")}</div>` : ""}
    <div class="commandes"><button class="bouton" id="ch-tout">${tout ? "Ne compter que les manches affichées" : `Tout compter (${cfm.length} manches)`}</button></div>`;
  $("#ch-tout").onclick = () => { memo.ecrire("champTout", !tout); vueChampionnat(anneeDemandee, serieDemandee); };
}

// ---------- Résumé d'une montée ----------
async function vueResume(annee, id, esTxt) {
  marquerBarre("saison");
  const [ep, ch] = await Promise.all([charger(`${annee}/${id}.json`), charger(`${annee}/${id}-chrono.json`)]);
  const m = ep?.montees.find((x) => String(x.es) === String(esTxt));
  if (!m) { vue.innerHTML = `<p class="vide-msg">Montée introuvable.</p>`; return; }
  entete(`Résumé · ${esc(m.court)}`, `#/e/${annee}/${id}/${m.es}`);
  titre.innerHTML = `Résumé · ${esc(m.court)}<small class="sous-titre">${esc(ep.titre)}</small>`;
  if (!resultatsVisibles(id)) {
    vue.innerHTML = `<p class="vide-msg">Les résultats de cette épreuve sont masqués.</p><div class="commandes"><button class="bouton fort" id="rs-voir">Voir le résumé</button></div>`;
    $("#rs-voir").onclick = () => { montrerResultats(id); vueResume(annee, id, esTxt); };
    return;
  }
  const ls = m.lignes.filter((l) => l.t);
  const meilleurs = Object.values(ls.reduce((o, l) => ((!o[l.serie] || l.t < o[l.serie].t) && (o[l.serie] = l), o), {}));
  const groupes = Object.values(ls.reduce((o, l) => ((!o[l.grp] || l.t < o[l.grp].t) && (o[l.grp] = l), o), {})).sort((a, b) => a.t - b.t);
  // progrès : par rapport au meilleur temps du pilote sur les montées précédentes du week-end
  const avant = ep.montees.slice(0, ep.montees.indexOf(m));
  const progres = ls.map((l) => {
    const ts = avant.map((x) => x.lignes.find((y) => y.num === l.num)?.t).filter(Boolean);
    return ts.length ? { l, d: Math.min(...ts) - l.t } : null;
  }).filter((x) => x && x.d > 0).sort((a, b) => b.d - a.d).slice(0, 3);
  const cm = Object.values(ch?.montees || {}).find((x) => x.es === m.es || x.nom === m.nom);
  const abandons = (cm?.passages || []).filter((p) => p.abandon).length;
  const hs = (cm?.passages || []).filter((p) => p.heure).map((p) => p.heure).sort((a, b) => a - b);
  const iv = hs.slice(1).map((h, i) => h - hs[i]), med = [...iv].sort((a, b) => a - b)[Math.floor(iv.length / 2)] || 0;
  const arrets = iv.filter((x) => x > Math.max(180000, med * 5)).length;
  const ligneV = (l) => `<a href="${lienPilote(l.pilote)}/${annee}">${esc(l.pilote)}</a>`;
  vue.innerHTML = `
    <div class="carte-fp resume-tete">${meilleurs.map((l) => `<p class="discret">Meilleur temps · ${esc(l.serie)}</p><div class="resume-nom">${ligneV(l)}</div><p class="discret">${esc(l.voiture)} · <b>${chrono(l.t)}</b></p>`).join("")}</div>
    <div class="carte-fp"><h3>Vainqueurs de groupe</h3><table class="fp-table">${groupes.map((l) => `<tr><td>${esc(l.grp)}</td><td>${ligneV(l)}</td><td>${chrono(l.t)}</td></tr>`).join("")}</table></div>
    ${progres.length ? `<div class="carte-fp"><h3>Plus gros progrès</h3><p class="discret">Par rapport à leur meilleur temps des montées précédentes</p><table class="fp-table">${progres.map((x) => `<tr><td>${ligneV(x.l)}</td><td class="mieux">−${chrono(x.d)}</td></tr>`).join("")}</table></div>` : ""}
    <div class="carte-fp resume-chiffres"><div><b>${ls.length}</b><span>classés</span></div><div><b class="rouge">${abandons}</b><span>partis sans arriver</span></div>${hs.length > 5 ? `<div><b>${arrets}</b><span>arrêts de course</span></div>` : ""}</div>
    <div class="commandes"><button class="bouton fort" id="rs-partager">Partager</button><a class="bouton" href="#/v/${annee}/${ep.cfm || id}/${ep.cfm ? "vhc" : ""}${m.es}">▶ Regarder la montée</a></div>`;
  $("#rs-partager").onclick = async () => {
    const txt = `${ep.titre} · ${m.court}\n` + meilleurs.map((l) => `🏁 ${l.serie} : ${l.pilote} ${chrono(l.t)}`).join("\n") +
      `\n\nGroupes : ` + groupes.map((l) => `${l.grp} ${l.pilote.split(" ")[0]}`).join(", ") + (progres[0] ? `\n📈 Plus gros progrès : ${progres[0].l.pilote} (−${chrono(progres[0].d)})` : "") + `\n${ls.length} classés · ${abandons} partis sans arriver`;
    try { if (navigator.share) await navigator.share({ title: `${nomCourt(ep.titre)} · ${m.court}`, text: txt }); else { await navigator.clipboard.writeText(txt); $("#rs-partager").textContent = "Copié ✓"; } } catch { }
  };
}

// ---------- Thème clair / sombre ----------
const sombreSysteme = matchMedia("(prefers-color-scheme: dark)");
function appliquerTheme() {
  const t = memo.lire("theme", "auto");
  const sombre = t === "sombre" || (t === "auto" && sombreSysteme.matches);
  document.documentElement.dataset.theme = sombre ? "sombre" : "clair";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", sombre ? "#14181c" : "#262b31");
}
appliquerTheme();
sombreSysteme.addEventListener?.("change", appliquerTheme);

// ---------- Synchro téléphone ↔ tablette ----------
// Favoris, calages, réglages par montée, reprise… sont copiés dans un Gist privé de ton compte GitHub
// (fichier jkd-montagne-synchro.json). Chaque appareil garde, clé par clé, la version la plus récente.
// Le jeton GitHub doit avoir l'autorisation « Gists : lecture et écriture ».
const SYNC_FICHIER = "jkd-montagne-synchro.json";
let synchroMinuteur = null, synchroEnCours = null;
function planifierSynchro() {
  if (!memo.lire("synchro.active", false)) return;
  clearTimeout(synchroMinuteur);
  synchroMinuteur = setTimeout(() => synchroniser().catch(() => { }), 20000);
}
const brut = (k) => { try { return JSON.parse(localStorage.getItem("jkdm." + k)); } catch { return null; } };
const ecrireBrut = (k, v) => { try { localStorage.setItem("jkdm." + k, JSON.stringify(v)); } catch { } };
function synchroniser() {
  if (synchroEnCours) return synchroEnCours;
  synchroEnCours = (async () => {
    const jeton = memo.lire("jeton", "");
    if (!jeton) throw new Error("Pas de jeton GitHub (section Direct).");
    const h = { Authorization: "Bearer " + jeton, Accept: "application/vnd.github+json" };
    const api = async (chemin, opt = {}) => {
      const r = await fetch("https://api.github.com" + chemin, { cache: "no-store", ...opt, headers: { ...h, ...(opt.headers || {}) } });
      if (r.status === 401) throw new Error("Jeton GitHub refusé.");
      if (r.status === 403 || r.status === 404) throw new Error("Le jeton n'a pas l'autorisation Gists (lecture et écriture).");
      if (!r.ok) throw new Error("GitHub répond " + r.status + ".");
      return r.json();
    };
    let gid = brut("synchro.gist");
    if (!gid) {
      const liste = await api("/gists?per_page=100");
      gid = liste.find((g) => g.files?.[SYNC_FICHIER])?.id || null;
    }
    let distant = { maj: {}, donnees: {} };
    if (gid) {
      const g = await api("/gists/" + gid);
      const f = g.files?.[SYNC_FICHIER];
      let txt = f?.content || "";
      if (f?.truncated) txt = await (await fetch(f.raw_url, { cache: "no-store" })).text();
      try { distant = { maj: {}, donnees: {}, ...JSON.parse(txt || "{}") }; } catch { }
    }
    // première synchro de cet appareil : ses données existantes sont datées « très ancien »
    const local = brut("maj") || {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith("jkdm.") && !SYNC_LOCAL.test(k.slice(5)) && !(k.slice(5) in local)) local[k.slice(5)] = 1;
    }
    let recu = 0, aEnvoyer = !gid;
    for (const [k, t] of Object.entries(distant.maj)) {
      if ((local[k] || 0) < t) { ecrireBrut(k, distant.donnees[k] ?? null); local[k] = t; recu++; }
    }
    for (const [k, t] of Object.entries(local)) if ((distant.maj[k] || 0) < t) aEnvoyer = true;
    ecrireBrut("maj", local);
    if (aEnvoyer) {
      const donnees = Object.fromEntries(Object.keys(local).map((k) => [k, brut(k)]));
      const corps = JSON.stringify({ files: { [SYNC_FICHIER]: { content: JSON.stringify({ maj: local, donnees }) } }, ...(gid ? {} : { description: "JKD Montagne — synchro des appareils", public: false }) });
      const g = await api(gid ? "/gists/" + gid : "/gists", { method: gid ? "PATCH" : "POST", body: corps, headers: { "Content-Type": "application/json" } });
      gid = g.id;
    }
    ecrireBrut("synchro.gist", gid);
    ecrireBrut("synchro.quand", Date.now());
    ecrireBrut("synchro.erreur", null);
    if (recu) {
      favoris.clear(); memo.lire("favoris", []).forEach((x) => favoris.add(x));
      resultatsVus.clear(); memo.lire("resultatsVus", []).forEach((x) => resultatsVus.add(x));
      if (!location.hash.startsWith("#/v/")) router();
    }
    return recu;
  })().catch((e) => { ecrireBrut("synchro.erreur", e.message); throw e; }).finally(() => { synchroEnCours = null; });
  return synchroEnCours;
}
if (memo.lire("synchro.active", false)) {
  synchroniser().catch(() => { });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { clearTimeout(synchroMinuteur); synchroniser().catch(() => { }); } else synchroniser().catch(() => { }); });
}

// ---------- Démarrage ----------
router();
verifierMiseAJour();
// et de nouveau quand l'appli revient au premier plan (après être restée ouverte en arrière-plan)
document.addEventListener("visibilitychange", () => { if (!document.hidden && !document.querySelector(".bandeau-maj")) verifierMiseAJour(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => { });
