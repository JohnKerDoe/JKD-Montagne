# JKD Montagne

Appli web (installable sur téléphone) pour suivre le **Championnat de France de la Montagne** :
calendrier, classements de chaque montée, pilotes favoris, et vidéos **FFSA TV** avec un classement
qui se construit au rythme de la vidéo, même en différé.

## Données

Les résultats viennent de [PatrickSoft](https://5.pksoft.fr/) (catégorie « Courses de Côte Championnat de France »).

- `scripts/sync.mjs` : calendrier + classements, chaque nuit (workflow **Synchro résultats**).
  Relancer une saison : Actions → Synchro résultats → Run workflow → `2025 2026`.
- `scripts/direct.mjs` : pendant les week-ends de course, lit la page Direct toutes les 3 s et note
  l'heure d'arrivée de chaque pilote dans `data/<année>/<épreuve>-chrono.json` (workflow **Direct**).

## Synchro vidéo

- **Synchro auto** (courses enregistrées en direct) : on cale une fois sur une arrivée, puis le
  classement suit la vidéo, interruptions comprises.
- **Bouton** (archives) : l'appli affiche le prochain pilote au départ ; on appuie sur « Arrivé »
  quand il franchit la ligne.
