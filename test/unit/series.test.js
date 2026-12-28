'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const S = require('../../lib/series.js');
const { deltaDeSemaine } = require('../../services/h2h.js');
const { accorderCalendrier, generateSeasonSchedule } = require('../../lib/h2h.js');

const NOMS = ['A', 'B', 'C', 'D', 'E', 'F'];
/** Un pool de six équipes, dix semaines, classées A, B, C… à la semaine donnée. */
function pool({ semaine = 9, equipes = NOMS, series = true } = {}) {
    const teams = Object.fromEntries(equipes.map(n => [n, { members: [n.toLowerCase()] }]));
    const matchups = generateSeasonSchedule(equipes.map(n => ({ name: n, members: ['x'] })), 10);
    return {
        poolMode: 'head-to-head', series, teams, draftOrder: equipes,
        h2hData: {
            currentWeek: semaine, seasonWeeks: 10, matchups, matchupHistory: [],
            standings: Object.fromEntries(equipes.map((n, i) => [n, { wins: 8 - i, losses: i, ties: 0, pointsFor: 900 - i * 20, pointsAgainst: 800 }]))
        }
    };
}
const paires = duels => duels.map(d => `${d.team1}-${d.team2}:${d.serie}`);

describe('les séries', () => {
    test('il faut quatre équipes et une vraie saison', () => {
        assert.equal(S.actives(pool()), true);
        assert.equal(S.actives(pool({ series: false })), false);
        assert.equal(S.actives(pool({ equipes: ['A', 'B'] })), false);
        const court = pool(); court.h2hData.seasonWeeks = 5;
        assert.equal(S.actives(court), false);
        assert.deepEqual([8, 9, 10].map(n => S.etapeDeSemaine(pool(), n)), [null, 'demi', 'finale']);
    });

    test('demi-finales, finale, champion : le tableau se suit de semaine en semaine', () => {
        const p = pool();
        const h = p.h2hData;
        assert.equal(S.apresSemaine(p, 7), null);
        assert.equal(S.apresSemaine(p, 8), 'demi');
        assert.deepEqual(h.series.tetes, ['A', 'B', 'C', 'D']);
        assert.deepEqual(paires(h.matchups[8]), ['A-D:demi', 'B-C:demi', 'E-F:consolation']);

        h.matchups[8][0].winner = 'D';
        h.matchups[8][1].winner = 'tie';
        assert.equal(S.apresSemaine(p, 9), 'finale');
        assert.deepEqual(paires(h.matchups[9]), ['B-D:finale', 'A-C:troisieme', 'F-E:consolation'], 'égalité : la mieux classée passe');

        h.matchups[9][0].winner = 'D';
        assert.equal(S.apresSemaine(p, 10), 'champion');
        assert.deepEqual([h.series.champion, h.series.finaliste], ['D', 'B']);
    });

    test('un duel des séries ne touche pas au classement', () => {
        assert.deepEqual(deltaDeSemaine([{ team1: 'A', team2: 'D', team1Points: 9, team2Points: 4, winner: 'A', serie: 'demi' }]), {});
    });

    test('le calendrier suit le réglage, dans les deux sens', () => {
        const p = pool({ semaine: 3 });
        accorderCalendrier(p);
        assert.deepEqual(p.h2hData.matchups.map(s => s.length), [3, 3, 3, 3, 3, 3, 3, 3, 0, 0]);
        p.series = false;
        accorderCalendrier(p);
        assert.deepEqual(p.h2hData.matchups.map(s => s.length), new Array(10).fill(3));
        const tard = pool({ semaine: 9 });
        accorderCalendrier(tard);
        assert.equal(tard.h2hData.matchups[8].length, 3, 'séries déjà ouvertes : rien ne bouge');
    });
});

describe('les chances de faire les séries', () => {
    const avecHistorique = (p, semaines) => {
        p.h2hData.matchupHistory = Array.from({ length: semaines }, (_, i) => ({
            weekNumber: i + 1,
            matchups: [['A', 'F'], ['B', 'E'], ['C', 'D']].map(([a, b]) => ({ team1: a, team2: b, team1Points: 110 + i, team2Points: 90 - i }))
        }));
        return p;
    };

    test('rien avant la première semaine close, ni une fois les séries ouvertes', () => {
        assert.equal(S.chances(pool({ semaine: 1 })), null);
        assert.equal(S.chances(avecHistorique(pool({ semaine: 9 }), 8)), null);
    });

    test('elles suivent le classement, se répètent et totalisent quatre places', () => {
        const p = avecHistorique(pool({ semaine: 6 }), 5);
        const c = S.chances(p);
        assert.deepEqual(c, S.chances(p), 'mêmes chances à chaque lecture');
        assert.ok(c.A.pct >= c.D.pct && c.D.pct >= c.F.pct);
        const total = Object.values(c).reduce((n, x) => n + x.pct, 0);
        assert.ok(Math.abs(total - 400) <= 6, String(total));
    });

    test('assuré et éliminé se prouvent au compte des victoires', () => {
        const p = avecHistorique(pool({ semaine: 8 }), 7);
        const c = S.chances(p);
        assert.deepEqual([c.A.etat, c.F.etat], ['assure', 'elimine']);
        assert.deepEqual([c.A.pct, c.F.pct], [100, 0]);
        assert.equal(c.D.etat, null, 'E peut encore la rejoindre');
        assert.ok(c.D.pct < 100 && c.E.pct > 0);
    });
});
