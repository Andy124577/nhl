/** Le repêchage d'essai (lib/repechageEssai.js) : mêmes règles que la vraie salle. */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const essai = require('../../lib/repechageEssai.js');
const { generateSnakeOrder } = require('../../lib/draft.js');

const CONFIG = { numOffensive: 2, numDefensive: 1, numGoalies: 1, numRookies: 1, numTeams: 1 };
const bassin = () => ['offensive', 'defensive', 'goalie', 'rookie', 'teams'].flatMap((categorie, k) =>
    Array.from({ length: 40 }, (_, i) => ({ nom: `${categorie}-${i}`, categorie, valeur: 100 + k * 5 - i * 2 })));

test('l’ordre est celui du serveur', () => {
    for (const n of [2, 3, 8]) {
        const noms = Array.from({ length: n }, (_, i) => i);
        assert.deepEqual(essai.ordreSerpentin(n, 7), generateSnakeOrder(noms, 7));
    }
});

test('un essai complet remplit chaque équipe, banc compris, sans prendre un joueur deux fois', () => {
    const e = essai.ouvrir({ config: CONFIG, banc: 2, equipes: 4, maPlace: 1, bassin: bassin() });
    let graine = 1;
    const alea = () => (graine = (graine * 16807) % 2147483647) / 2147483647;
    while (!essai.fini(e)) essai.choisirAuto(e, alea);
    assert.equal(e.choix.length, 4 * 8);
    assert.equal(new Set(e.choix.map(c => c.fiche.nom)).size, 32);
    e.equipes.forEach(q => assert.deepEqual(
        [q.offensive.length, q.defensive.length, q.goalie.length, q.rookie.length, q.teams.length, q.bench.length], [2, 1, 1, 1, 1, 2]));
    assert.deepEqual(essai.bilan(e).map(l => l.rang), [1, 2, 3, 4]);
});

test('une catégorie pleine se refuse, sauf au banc pour un patineur', () => {
    const e = essai.ouvrir({ config: { ...CONFIG, numOffensive: 1 }, banc: 1, equipes: 2, maPlace: 0, bassin: bassin() });
    const passer = () => essai.choisir(e, e.libres.find(f => f.categorie === 'teams' || f.categorie === 'defensive').nom);
    assert.ok(essai.monTour(e));
    essai.choisir(e, 'offensive-0'); passer();
    assert.equal(essai.choisir(e, 'offensive-1').auBanc, true); passer();
    assert.equal(essai.choisir(e, 'offensive-2'), null, 'ni place ni banc');
    assert.equal(essai.choisir(e, 'inconnu'), null);
    essai.choisir(e, 'goalie-0');
    assert.equal(essai.ouvertes(e, 0).goalie, false);
});
