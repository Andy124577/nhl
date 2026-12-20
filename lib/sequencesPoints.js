/**
 * Les séquences de points : combien de matchs de suite, jusqu'au dernier joué,
 * un patineur a marqué au moins un point.
 *
 * Idée tirée des notes vidéo d'andy (« UX video notes for the NHL pool »,
 * 2026-12-20, vidéo 9) : quelques compteurs, et surtout une séquence en cours,
 * rendent une liste de joueurs vivante. Une flamme et le nombre de matchs
 * (« 🔥 6 ») : au-dessus du nom dans Mon équipe, à côté du club dans Joueurs
 * et sur la fiche du joueur.
 *
 * Seules les séquences d'au moins SERIE_MIN matchs sont rendues (andy,
 * 2026-12-20 : cinq au minimum) : plus court, c'est trop commun pour être
 * remarqué.
 * Les gardiens n'en ont pas : leur point à eux, c'est une victoire.
 */

'use strict';

const SERIE_MIN = 5;
// Assez long pour une belle séquence, assez court pour que la requête reste
// légère : une soixantaine de jours, c'est une trentaine de matchs.
const FENETRE_JOURS = 60;

/** « 2026-10-21 » : le premier jour lu, `jours` avant `maintenant`. */
function debutFenetre(maintenant = new Date(), jours = FENETRE_JOURS) {
    const d = new Date(maintenant.getTime() - jours * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
}

/**
 * La requête : pour chaque patineur, ses matchs numérotés du plus récent au
 * plus ancien ; la séquence est le rang du premier match sans point, moins un
 * (ou tous ses matchs s'il a marqué à chacun). Une seule ligne par joueur en
 * séquence revient, pas ses feuilles de match.
 */
function requeteSeries({ saison, depuis, min = SERIE_MIN }) {
    return {
        text: `
            WITH g AS (
                SELECT player_id, COALESCE(points, 0) > 0 AS marque,
                       ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY game_date DESC, game_id DESC) AS n
                  FROM player_game_logs
                 WHERE season = $1 AND game_date >= $2 AND position <> 'G'
            )
            SELECT player_id,
                   COALESCE(MIN(n) FILTER (WHERE NOT marque), MAX(n) + 1) - 1 AS serie
              FROM g
             GROUP BY player_id
            HAVING COALESCE(MIN(n) FILTER (WHERE NOT marque), MAX(n) + 1) - 1 >= $3`,
        values: [String(saison), depuis, min]
    };
}

/** Les lignes de la requête en { [playerId]: matchs de suite }. */
function seriesDepuisLignes(lignes, min = SERIE_MIN) {
    const series = {};
    for (const ligne of lignes || []) {
        const id = Number(ligne.player_id);
        const serie = Number(ligne.serie);
        if (Number.isInteger(id) && id > 0 && Number.isInteger(serie) && serie >= min) series[id] = serie;
    }
    return series;
}

/**
 * La même règle sur un journal de matchs déjà en main (la fiche du joueur le
 * lit pour sa vue « Par match ») : les matchs du plus récent au plus ancien.
 */
function serieDuJournal(matchs) {
    let serie = 0;
    for (const m of matchs || []) {
        if ((Number(m && m.points) || 0) > 0) serie += 1;
        else break;
    }
    return serie;
}

module.exports = { SERIE_MIN, FENETRE_JOURS, debutFenetre, requeteSeries, seriesDepuisLignes, serieDuJournal };
