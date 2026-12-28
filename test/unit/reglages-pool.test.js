'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const R = require('../../lib/reglagesPool.js');
const S = require('../../lib/scoring.js');
const releve = require('../../lib/releve.js');
const authz = require('../../lib/authz.js');
const routesPools = require('../../routes/pools.js');
const { monterRoutes, poolNeuf } = require('../fixtures/routeHarness.js');

const ALICE = { username: 'alice', userId: 'alice', isAdmin: false };
const BOB = { username: 'bob', userId: 'bob', isAdmin: false };
const JOUR = 24 * 60 * 60 * 1000;

const duels = (extra = {}) => ({
    poolMode: 'head-to-head', maxPlayers: 10, draftOrder: [], creator: 'alice', series: true,
    config: { numOffensive: 6, numDefensive: 4, numGoalies: 1, numRookies: 1, numTeams: 1, numBench: 2 },
    teams: { A: { members: ['alice'] }, B: { members: ['bob'] }, C: { members: ['carl'] } }, ...extra
});
const cumul = (extra = {}) => ({ ...duels(), poolMode: 'cumulative', series: undefined, config: {}, ...extra });
const cles = pool => R.resume(pool).map(l => l.cle);
const ligne = (pool, cle) => R.resume(pool).find(l => l.cle === cle);

describe('les barèmes de points', () => {
    const but = { position: 'C', goals: 1, assists: 1, shots: 3, plusMinus: 1, powerPlayGoals: 1, powerPlayPoints: 2, gameWinningGoals: 1 };

    test('le même match vaut autre chose selon le barème ; inconnu ou absent = complet', () => {
        assert.equal(S.pointsFeuilleDeMatch(but, 'simple'), 5);
        assert.equal(S.pointsFeuilleDeMatch(but, 'buteurs'), 5 + 2 + 1.5 + 1 + 1 + 2);
        assert.equal(S.pointsFeuilleDeMatch(but), S.pointsFeuilleDeMatch(but, 'complet'));
        assert.equal(S.pointsFeuilleDeMatch(but, 'constructor'), S.pointsFeuilleDeMatch(but));
        assert.equal(S.pointsFeuilleDeMatch({ position: 'G', decision: 'W', shutouts: 1, saves: 30, goalsAgainst: 0 }, 'simple'), 8);
    });

    test('les moyennes d’un joueur suivent le barème du pool', () => {
        const st = { fpts: 100, fptsSimple: 60, fptsButeurs: 120, fptsMatchs: 20, recents: { matchs: 10, fpts: 50 } };
        assert.equal(S.statsSelonBareme(st, 'complet'), st);
        assert.deepEqual(S.statsSelonBareme(st, 'simple'), { ...st, fpts: 60, recents: { matchs: 10, fpts: 30 } });
        assert.equal(S.statsSelonBareme({ fpts: 100 }, 'simple').fpts, 100, 'relevé d’avant les barèmes : tel quel');
    });
});

describe('la fiche des réglages', () => {
    test('chaque mode a ses lignes', () => {
        assert.deepEqual(cles(duels()), ['mode', 'participants', 'alignement', 'bareme', 'series', 'echanges', 'draftAuto']);
        assert.deepEqual(cles(cumul()), ['mode', 'participants', 'alignement', 'agentsLibres', 'echanges', 'draftAuto']);
    });

    test('ce qui s’écarte de la formule habituelle est marqué', () => {
        assert.ok(R.resume(duels()).every(l => l.standard));
        assert.equal(ligne(duels({ bareme: 'simple' }), 'bareme').standard, false);
        assert.equal(ligne(duels({ config: { numOffensive: 8, numBench: 2 } }), 'alignement').standard, false);
        assert.equal(ligne(cumul({ allowTrades: false }), 'echanges').standard, false);
    });

    test('chaque ligne dit jusqu’à quand elle change', () => {
        assert.equal(ligne(duels(), 'mode').echeance, 'Fixé à la création');
        assert.equal(ligne(duels(), 'bareme').echeance, 'Modifiable jusqu’au repêchage');
        const lance = duels({ draftOrder: ['A', 'B'] });
        assert.equal(ligne(lance, 'bareme').echeance, 'Fixé depuis le repêchage');
        assert.equal(ligne(lance, 'series').modifiable, true);
        assert.equal(ligne(lance, 'echanges').echeance, 'Modifiable en tout temps');
        assert.equal(R.modifiable({ ...lance, h2hData: { series: {} } }, 'series'), false);
    });
});

describe('changer un réglage', () => {
    test('les participants restent pairs, et jamais sous les inscrits', () => {
        const pool = duels();
        assert.equal(R.appliquer(pool, { participants: 2 }).ok, true);
        assert.equal(pool.maxPlayers, 4, 'trois inscrits : 4 places');
        const c = cumul();
        R.appliquer(c, { participants: 2 });
        assert.equal(c.maxPlayers, 3);
    });

    test('un pool qui grandit ramène l’alignement à ce que la réserve permet', () => {
        const pool = cumul({ config: { numGoalies: 3 } });
        const { changes } = R.appliquer(pool, { participants: 20 });
        assert.equal(pool.config.numGoalies, 1);
        assert.deepEqual(changes.map(c => c.cle), ['participants', 'alignement']);
    });

    test('un réglage figé refuse toute la demande, sans rien changer', () => {
        const pool = duels({ draftOrder: ['A', 'B'] });
        const r = R.appliquer(pool, { echanges: false, bareme: 'simple' });
        assert.equal(r.code, 409);
        assert.equal(pool.allowTrades, undefined);
        assert.equal(R.appliquer(pool, { echanges: false }).ok, true);
        assert.equal(pool.allowTrades, false);
    });

    test('un réglage de l’autre mode est refusé', () => {
        assert.equal(R.appliquer(cumul(), { bareme: 'simple' }).ok, false);
        assert.equal(R.appliquer(duels(), { agentsLibres: 5 }).ok, false);
        const c = cumul();
        R.appliquer(c, { agentsLibres: 5 });
        assert.deepEqual(c.agentsLibres, { max: 5 });
        R.appliquer(c, { agentsLibres: 0 });
        assert.equal(c.agentsLibres, null);
    });

    test('la route : organisateur seulement', async () => {
        const h = monterRoutes([routesPools], { pools: { Ligue: poolNeuf({ maxPlayers: 10 }) } });
        const url = '/api/pools/Ligue/reglages';
        assert.equal((await h.appeler('POST', url, { auth: BOB, body: { echanges: false } })).statusCode, 403);
        const ok = await h.appeler('POST', url, { auth: ALICE, body: { echanges: false } });
        assert.equal(ok.statusCode, 200);
        assert.equal(ok.body.changes[0].valeur, 'Interdits');
        assert.equal(h.lirePool('Ligue').allowTrades, false);
    });

    test('la création garde le format du mode choisi', async () => {
        const h = monterRoutes([routesPools], { pools: {} });
        await h.appeler('POST', '/create-clan', { auth: ALICE, body: { name: 'Duels', teamName: 'A', poolMode: 'head-to-head', bareme: 'buteurs', series: true, agentsLibres: 5 } });
        const d = h.lirePool('Duels');
        assert.deepEqual([d.bareme, d.series, 'agentsLibres' in d], ['buteurs', true, false]);
        await h.appeler('POST', '/create-clan', { auth: ALICE, body: { name: 'Cumul', teamName: 'A', agentsLibres: 20, bareme: 'simple' } });
        const c = h.lirePool('Cumul');
        assert.deepEqual([c.agentsLibres, 'bareme' in c], [{ max: 20 }, false]);
    });
});

describe('la relève de l’organisateur absent', () => {
    const maintenant = Date.parse('2026-12-28T12:00:00Z');
    const vu = jours => ({ existe: true, vuLe: new Date(maintenant - jours * JOUR) });

    test('seulement après deux semaines, et seulement un membre', () => {
        const pool = duels();
        const essai = (username, jours) => releve.peutPrendre(pool, { username, visites: { alice: vu(jours) }, maintenant });
        assert.equal(essai('bob', 13).ok, false);
        assert.equal(essai('bob', 14).ok, true);
        assert.equal(essai('zoe', 40).code, 403);
        assert.equal(essai('alice', 40).ok, false);
        assert.equal(releve.peutPrendre(pool, { username: 'bob', visites: { alice: { existe: false } }, maintenant }).ok, true, 'compte supprimé');
    });

    test('la relève a les droits, sauf supprimer ; absente à son tour, elle se remplace', () => {
        const pool = duels({ releve: { username: 'bob' } });
        assert.equal(authz.peutAdministrer(pool, { username: 'bob' }), true);
        assert.equal(authz.peutAdministrer(pool, { username: 'alice' }), true);
        assert.equal(authz.peutSupprimer(pool, { username: 'bob' }), false);
        const essai = joursBob => releve.peutPrendre(pool, { username: 'carl', visites: { alice: vu(60), bob: vu(joursBob) }, maintenant }).ok;
        assert.deepEqual([essai(3), essai(20)], [false, true]);
        pool.teams.B.members = [];
        assert.equal(authz.peutAdministrer(pool, { username: 'bob' }), false, 'parti du pool');
    });

    test('la route avertit le pool, et l’organisateur revenu y met fin', async () => {
        const h = monterRoutes([routesPools], {
            pools: { Ligue: poolNeuf({ membres: { 'Équipe 1': ['alice'], 'Équipe 2': ['bob'] } }) },
            ctxExtra: { derniereVisite: async () => ({ existe: true, vuLe: new Date(Date.now() - 30 * JOUR) }) }
        });
        const url = '/api/pools/Ligue/releve';
        assert.deepEqual((await h.appeler('GET', url, { auth: BOB })).body, { possible: true, createur: 'alice', jours: 30 });
        assert.deepEqual((await h.appeler('GET', url, { auth: ALICE })).body, { possible: false });
        assert.equal((await h.appeler('POST', url, { auth: BOB })).statusCode, 200);
        assert.equal(h.lirePool('Ligue').releve.username, 'bob');
        assert.ok(h.etat.notifications.some(n => n.type === 'organizer_second' && (n.recipientUserId || n.recipient) === 'alice'));
        assert.equal((await h.appeler('POST', '/delete-clan', { auth: BOB, body: { clanName: 'Ligue' } })).statusCode, 403);
        assert.equal((await h.appeler('DELETE', url, { auth: ALICE })).statusCode, 200);
        assert.equal(h.lirePool('Ligue').releve, undefined);
    });
});
