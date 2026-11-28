// Synchronise le calendrier et les résultats du Championnat de France de la Montagne.
// Usage : node scripts/sync.mjs [annee ...]   (par défaut : année précédente, en cours et suivante)
//         node scripts/sync.mjs --epreuve 2312 [--base 1]
import fs from "node:fs";
import path from "node:path";
import { DATA, ecrireJson, synchroEpreuve, synchroSaison } from "./sync-lib.mjs";

// ---------- Programme principal ----------
const args = process.argv.slice(2);
if (args[0] === "--epreuve") {
  const id = +args[1];
  const base = args.includes("--base") ? +args[args.indexOf("--base") + 1] : 1;
  await synchroEpreuve(base, id, { forcer: true });
} else {
  const an = new Date().getFullYear();
  const annees = args.length ? args : [an - 1, an, an + 1].map(String);
  for (const a of annees) await synchroSaison(String(a));
  const existantes = fs.existsSync(DATA) ? fs.readdirSync(DATA).filter((d) => /^\d{4}$/.test(d) && fs.existsSync(path.join(DATA, d, "calendrier.json"))) : [];
  ecrireJson(path.join(DATA, "index.json"), { annees: existantes.map(Number).sort((a, b) => b - a) });
}
