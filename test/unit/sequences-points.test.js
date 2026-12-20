'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const sequences = require('../../lib/sequencesPoints.js');
const routes = require('../../routes/sequences.js');

test('debutFenetre : 60 jours avant, en date du calendrier', () => {
    assert.equal(sequences.debutFenetre(new Date('2026-12-20T15:00:00Z')), '2026-10-21');
    assert.equal(sequences.debutFenetre(new Date('2026-12-20T15:00:00Z'), 7), '2026-12-13');
});

test('requeteSeries : saison en texte, sans gardiens, au moins 5 matchs', () => {
    const { text, values } = sequences.requeteSeries({ saison: 20262027, depuis: '2026-10-21' });
    assert.deepEqual(values, ['20262027', '2026-10-21', 5]);
    assert.match(text, /position <> 'G'/);
    assert.match(text, /ORDER BY game_date DESC/);
});

test('seriesDepuisLignes : garde les séquences valides, au seuil ou plus', () => {
    const series = sequences.seriesDepuisLignes([
        { player_id: '8478402', serie: '6' },
        { player_id: 8480018, serie: 5 },
        { player_id: 8477492, serie: 4 },
        { player_id: null, serie: 9 },
        { player_id: 8471675, serie: 'x' }
    ]);
    assert.deepEqual(series, { 8478402: 6, 8480018: 5 });
});

test('serieDuJournal : compte depuis le plus récent jusqu’au premier match blanc', () => {
    assert.equal(sequences.serieDuJournal([{ points: 2 }, { points: 1 }, { points: 1 }, { points: 0 }, { points: 3 }]), 3);
    assert.equal(sequences.serieDuJournal([{ points: 0 }, { points: 4 }]), 0);
    assert.equal(sequences.serieDuJournal([{ points: 1 }, { points: 1 }]), 2);
    assert.equal(sequences.serieDuJournal(null), 0);
});

function monterAvec(ctx) {
    const handlers = {};
    routes.monter({ get: (chemin, h) => { handlers[chemin] = h; } }, { logger: { error() {} }, ...ctx });
    return async () => {
        const res = { entetes: {}, corps: null, set(k, v) { this.entetes[k] = v; return this; }, json(c) { this.corps = c; return this; } };
        await handlers['/point-streaks']({}, res);
        return res;
    };
}

test('GET /point-streaks : une requête, puis la mémoire tant que rien n’est écrit', async () => {
    let requetes = 0;
    let generation = 1;
    const db = {
        generationDonnees: () => generation,
        query: async (texte, valeurs) => {
            requetes += 1;
            assert.equal(valeurs[0], '20262027');
            return { rows: [{ player_id: 8478402, serie: 6 }] };
        }
    };
    const appeler = monterAvec({ db, usePostgres: true, saisonCourante: () => '20262027', confianceMs: 60_000 });

    const premiere = await appeler();
    assert.deepEqual(premiere.corps, { min: 5, series: { 8478402: 6 } });
    assert.equal(premiere.entetes['Cache-Control'], 'public, max-age=900');
    await appeler();
    assert.equal(requetes, 1);

    generation = 2; // une écriture en base (la collecte des feuilles de match)
    await appeler();
    assert.equal(requetes, 2);
});

test('GET /point-streaks : sans base ou en panne, une liste vide', async () => {
    const sansBase = await monterAvec({ db: null, usePostgres: false, saisonCourante: () => '20262027' })();
    assert.deepEqual(sansBase.corps, { min: 5, series: {} });

    const enPanne = await monterAvec({
        db: { query: async () => { throw new Error('Neon endormi'); } },
        usePostgres: true, saisonCourante: () => '20262027'
    })();
    assert.deepEqual(enPanne.corps, { min: 5, series: {} });
    assert.equal(enPanne.entetes['Cache-Control'], 'no-store');
});
