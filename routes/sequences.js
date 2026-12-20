/**
 * GET /point-streaks : les séquences de points en cours (lib/sequencesPoints.js).
 *
 * Public comme /hot-players : ce sont des statistiques de la LNH, pas celles
 * d'un pool. Une seule requête pour tous les joueurs, gardée en mémoire tant
 * que rien n'a été écrit en base (lib/memoireLectures.js) : une page ouverte
 * ne réveille pas Neon pour relire ce qu'elle a lu dix minutes plus tôt. La
 * collecte des feuilles de match, qui écrit, efface la mémoire.
 */

'use strict';

const { creerMemoireLectures } = require('../lib/memoireLectures.js');
const sequences = require('../lib/sequencesPoints.js');

function monter(app, ctx) {
    const { db, usePostgres, saisonCourante, confianceMs = 0, logger = console, horloge = () => new Date() } = ctx;

    const lectures = creerMemoireLectures({
        generation: typeof db?.generationDonnees === 'function' ? () => db.generationDonnees() : () => null,
        dureeMs: confianceMs,
        max: 4
    });

    async function lireSeries() {
        if (!usePostgres || !db || typeof db.query !== 'function') return {};
        const saison = saisonCourante();
        return lectures.obtenir(`series|${saison}`, async () => {
            const { text, values } = sequences.requeteSeries({ saison, depuis: sequences.debutFenetre(horloge()) });
            const resultat = await db.query(text, values);
            return sequences.seriesDepuisLignes(resultat.rows);
        });
    }

    app.get('/point-streaks', async (req, res) => {
        try {
            const series = await lireSeries();
            // Ça ne bouge qu'après un match : le navigateur la garde un quart d'heure.
            res.set('Cache-Control', 'public, max-age=900');
            res.json({ min: sequences.SERIE_MIN, series });
        } catch (erreur) {
            logger.error('❌ /point-streaks :', erreur.message);
            // Une séquence n'est qu'un repère : sans elle, les pages restent entières.
            res.set('Cache-Control', 'no-store');
            res.json({ min: sequences.SERIE_MIN, series: {} });
        }
    });

    return { lireSeries };
}

module.exports = { monter };
