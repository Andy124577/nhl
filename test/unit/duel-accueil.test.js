'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { duelAAfficher } = require('../../lib/duelAccueil.js');

const semaine = (n, status, duel) => ({
    weekNumber: n, status,
    weekStart: `2026-10-${String(5 + (n - 1) * 7).padStart(2, '0')}`,
    weekLastDay: `2026-10-${String(11 + (n - 1) * 7).padStart(2, '0')}`,
    matchups: [duel]
});

test('le duel en cours passe devant tout, avec le résultat de la semaine d’avant', () => {
    const semaines = [
        semaine(1, 'completed', { team1: 'A', team2: 'B', team1Points: 80, team2Points: 60, winner: 'A' }),
        semaine(2, 'ongoing', { team1: 'C', team2: 'A', team1Points: 0, team2Points: 0, winner: null }),
        semaine(3, 'upcoming', { team1: 'A', team2: 'D' })
    ];
    const duel = duelAAfficher(semaines, 'A');
    assert.equal(duel.mode, 'encours');
    assert.equal(duel.semaine, 2);
    assert.equal(duel.adversaire.nom, 'C', 'vu depuis son équipe, même inscrite en second');
    assert.equal(duel.precedent.semaine, 1);
    assert.equal(duel.precedent.issue, 'victoire');
});

test('sans duel en cours, le prochain ; sans prochain, le dernier joué', () => {
    const avantSaison = [semaine(1, 'upcoming', { team1: 'A', team2: 'B' })];
    assert.equal(duelAAfficher(avantSaison, 'A').mode, 'avenir');
    assert.equal(duelAAfficher(avantSaison, 'A').precedent, null);

    const finDeSaison = [
        semaine(1, 'completed', { team1: 'A', team2: 'B', team1Points: 50, team2Points: 70, winner: 'B' }),
        semaine(2, 'pending_finalization', { team1: 'B', team2: 'A', team1Points: 40, team2Points: 40, winner: null })
    ];
    const dernier = duelAAfficher(finDeSaison, 'A');
    assert.equal(dernier.mode, 'termine');
    assert.equal(dernier.semaine, 2);
    assert.equal(dernier.issue, 'nulle');
    assert.equal(dernier.finalise, false, 'une semaine pas encore finalisée le dit');
});

test('une égalité enregistrée « tie » se lit comme une nulle, pas comme une défaite', () => {
    const s = [semaine(1, 'completed', { team1: 'A', team2: 'B', team1Points: 30, team2Points: 30, winner: 'tie' })];
    assert.equal(duelAAfficher(s, 'A').issue, 'nulle');
});

test('une équipe absente du calendrier ne reçoit rien', () => {
    assert.equal(duelAAfficher([semaine(1, 'ongoing', { team1: 'A', team2: 'B' })], 'Z'), null);
    assert.equal(duelAAfficher(null, 'A'), null);
});

const { coteVersus } = require('../../lib/duelAccueil.js');

test('Versus : un match en cours s’ajoute au total, un match fini seulement à « ce soir »', () => {
    const joueurs = [
        { name: 'X', goals: 2, assists: 1, matchs: 3 },
        { name: 'Y', goals: 0, assists: 4, matchs: 2 }
    ];
    const soir = [
        { pts: 3.5, goals: 1, assists: 0, enCours: true },
        { pts: 2, goals: 0, assists: 1, enCours: false }
    ];
    const cote = coteVersus(40, joueurs, soir);
    assert.equal(cote.points, 43.5, 'le match fini est déjà en base (ou le sera dans le quart d’heure)');
    assert.equal(cote.ceSoir, 5.5);
    assert.deepEqual([cote.buts, cote.aides, cote.pj], [3, 5, 6]);
});

test('Versus : sans détail ni soirée, des zéros, jamais NaN', () => {
    assert.deepEqual(coteVersus(undefined, null, null), { points: 0, ceSoir: 0, buts: 0, aides: 0, pj: 0 });
});

const { rythmeJoueur, disponibilite, partRestante, chancesVersus } = require('../../lib/duelAccueil.js');

test('Chances : à égalité de tout, 50–50 ; plus de matchs restants, plus de chances', () => {
    const j = { moyenne: 3, variance: 7.6, matchs: 3 };
    assert.deepEqual([chancesVersus({ points: 20, joueurs: [j] }, { points: 20, joueurs: [j] }).moi], [50]);
    const plus = chancesVersus({ points: 20, joueurs: [{ ...j, matchs: 6 }] }, { points: 20, joueurs: [j] });
    assert.ok(plus.moi > 60 && plus.moi + plus.lui === 100);
});

test('Chances : la semaine finie tranche à 100–0, une avance jamais certaine avant', () => {
    assert.equal(chancesVersus({ points: 41, joueurs: [] }, { points: 40, joueurs: [] }).moi, 100);
    const serre = chancesVersus({ points: 60, joueurs: [] }, { points: 40, joueurs: [{ moyenne: 3, variance: 8, matchs: 2 }] });
    assert.ok(serre.moi >= 90 && serre.moi <= 99);
});

test('Rythme : un blessé absent ne compte plus, au jour le jour à moitié', () => {
    assert.equal(disponibilite({ status: 'Out' }), 0);
    assert.equal(disponibilite({ status: 'Injured Reserve' }), 0);
    assert.equal(disponibilite({ status: 'Day-To-Day' }), 0.5);
    assert.equal(disponibilite(null), 1);
});

test('Rythme : un attaquant productif dépasse la moyenne, un gardien ne joue que sa part', () => {
    const vedette = rythmeJoueur({ position: 'C', gamesPlayed: 20, goals: 12, assists: 18 });
    const moyen = rythmeJoueur({ position: 'C', gamesPlayed: 0 });
    assert.ok(vedette.moyenne > moyen.moyenne);
    const partant = rythmeJoueur({ position: 'G', gamesPlayed: 15, wins: 10, shutouts: 1, savePct: 0.915 }, 18);
    const adjoint = rythmeJoueur({ position: 'G', gamesPlayed: 4, wins: 2, shutouts: 0, savePct: 0.9 }, 18);
    assert.ok(partant.moyenne > adjoint.moyenne);
});

test('Match en cours : seul le temps qui reste compte', () => {
    assert.equal(partRestante({ state: 'FUT' }), 1);
    assert.equal(partRestante({ state: 'OFF' }), 0);
    const mi = partRestante({ state: 'LIVE', period: 2, clock: { timeRemaining: '10:00' } });
    assert.ok(Math.abs(mi - 0.5) < 0.01);
});

/* ---- Estimation des points (andy, 2026-12-21 ; doc « Estimation des points : audit et options ») ---- */

const D = require('../../lib/duelAccueil.js');
const proche = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} ≠ ${b}`);

test('Vraie moyenne : FPts ÷ matchs du relevé, à peine tirée vers la position (4 matchs)', () => {
    const r = D.rythmeJoueur({ position: 'C', gamesPlayed: 31, fpts: 96, fptsMatchs: 30 });
    assert.equal(r.parMatch, 3.2, 'fptsMatchs fait foi, pas gamesPlayed');
    proche(r.moyenne, (96 + 4 * 2.6) / 34);
    assert.equal(D.moyenneReelle({ fpts: 10 }), null, 'sans fptsMatchs, pas de moyenne');
    // Le tireur de l'audit : 3,4 à l'ancien calcul, 4,6 au vrai barème.
    const tireur = D.rythmeJoueur({ position: 'L', gamesPlayed: 30, goals: 14, assists: 12, fpts: 138.5, fptsMatchs: 30 });
    assert.ok(tireur.moyenne > 4.3);
});

test('Vraie moyenne d’un gardien : FPts par départ × sa part des départs du club', () => {
    const r = D.rythmeJoueur({ position: 'G', gamesPlayed: 21, departs: 20, fpts: 110, fptsMatchs: 21 }, 30);
    proche(r.parDepart, (110 + 4 * 4.5) / 24);
    proche(r.part, 20 / 30);
    proche(r.moyenne, r.part * r.parDepart);
});

test('Forme : 30 % des 10 derniers matchs, à partir de 5 matchs', () => {
    const jours = [{ date: '2026-12-28', games: [{ away: 'MTL', home: 'TOR' }] }];
    const matchs = D.matchsDesClubs(jours, { debut: '2026-12-28', fin: '2026-12-29' }).MTL;
    const base = { position: 'C', fpts: 90, fptsMatchs: 30 };
    const sans = D.estimerMatchs(base, matchs);
    const chaud = D.estimerMatchs({ ...base, recents: { matchs: 10, fpts: 50 } }, matchs);
    proche(chaud.proj, 0.7 * sans.proj + 0.3 * 5);
    const peu = D.estimerMatchs({ ...base, recents: { matchs: 3, fpts: 30 } }, matchs);
    proche(peu.proj, sans.proj, 'trop peu de matchs récents');
});

test('Adversaire : une passoire aide un patineur et nuit à son gardien, ±10 % au plus', () => {
    const clubs = new Map();
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach(c => clubs.set(c, { goalsForPerGame: 3, goalsAgainstPerGame: 3 }));
    clubs.set('PASSOIRE', { goalsForPerGame: 3, goalsAgainstPerGame: 3.6 });
    clubs.set('MUR', { goalsForPerGame: 3, goalsAgainstPerGame: 2.2 });
    clubs.set('CANON', { goalsForPerGame: 3.9, goalsAgainstPerGame: 3 });
    const f = D.facteurAdversaire;
    assert.ok(f('PASSOIRE', clubs, false) > 1);
    assert.ok(f('MUR', clubs, false) < 1);
    assert.equal(f('MUR', clubs, false), 0.9, 'plafonné à −10 %');
    assert.ok(f('CANON', clubs, true) < 1, 'une grosse attaque nuit au gardien');
    assert.equal(f('INCONNU', clubs, false), 1);
    assert.equal(f('PASSOIRE', new Map(), false), 1, 'sans classement, pas d’effet');
});

test('Gardiens : part des départs, un blessé laisse les siens, le 2e soir va surtout au no 2', () => {
    const no1 = { position: 'G', departs: 24, recents: { departs: 9 } };
    const no2 = { position: 'G', departs: 6, recents: { departs: 1 } };
    const parts = D.partsDesGardiens([no1, no2], 30);
    proche(parts.get(no1).part, (24 / 30 + 9 / 10) / 2);
    proche(parts.get(no2).part, (6 / 30 + 1 / 10) / 2);
    proche(parts.get(no1).partDouble, parts.get(no1).part * 0.45);
    proche(parts.get(no1).partDouble + parts.get(no2).partDouble, parts.get(no1).part + parts.get(no2).part, 'les départs du 2e soir se répartissent');
    const sansNo1 = D.partsDesGardiens([no1, no2], 30, l => l === no1);
    assert.equal(sansNo1.get(no1).part, 0);
    assert.equal(sansNo1.get(no2).part, 0.95, 'le no 2 prend les départs du no 1 blessé');
    // Un gardien cédé à la Ligue américaine (horsLNH) laisse ses départs comme un blessé.
    const cede = { ...no1, horsLNH: true };
    const sansCede = D.partsDesGardiens([cede, no2], 30);
    assert.equal(sansCede.get(cede).part, 0);
    assert.equal(sansCede.get(no2).part, 0.95);
});

test('Estimation : au jour le jour, moitié au 1er match seulement ; absent, rien ; un gardien selon le soir', () => {
    const jours = [
        { date: '2026-12-28', games: [{ away: 'MTL', home: 'TOR' }] },
        { date: '2026-12-29', games: [{ away: 'BOS', home: 'MTL' }] },
        { date: '2026-12-31', games: [{ away: 'MTL', home: 'OTT', state: 'PPD' }] }
    ];
    const matchs = D.matchsDesClubs(jours, { debut: '2026-12-28', fin: '2027-01-04' }).MTL;
    assert.equal(matchs.length, 2, 'le match reporté ne compte pas');
    const st = { position: 'C', fpts: 90, fptsMatchs: 30 };
    const sain = D.estimerMatchs(st, matchs);
    const incertain = D.estimerMatchs(st, matchs, { blessure: { status: 'Day-To-Day' } });
    proche(incertain.proj, sain.proj * 0.75);
    assert.equal(D.estimerMatchs(st, matchs, { blessure: { status: 'Out' } }).proj, 0);
    assert.equal(sain.compte, 2);

    const g = { position: 'G', departs: 20, fpts: 100, fptsMatchs: 20 };
    const e = D.estimerMatchs(g, matchs, { gardien: { part: 0.8, partDouble: 0.3 } });
    const parDepart = D.rythmeJoueur(g, 30).parDepart;
    proche(e.proj, parDepart * (0.8 + 0.3), 'le 29 est le 2e soir d’un programme double');
});

test('Matchs du jour : seul ce qui reste d’un match en cours, rien d’un match fini ni d’hier', () => {
    const jours = [
        { date: '2026-12-20', games: [{ away: 'MTL', home: 'TOR' }] },
        { date: '2026-12-21', games: [
            { id: 1, away: 'MTL', home: 'BOS', state: 'LIVE', period: 2, clock: { timeRemaining: '10:00' } },
            { id: 2, away: 'TOR', home: 'OTT', state: 'OFF' }
        ] },
        { date: '2026-12-22', games: [{ away: 'TOR', home: 'MTL' }] }
    ];
    const r = D.matchsDesClubs(jours, { debut: '2026-12-21', fin: '2026-12-28', aujourdhui: '2026-12-21' });
    assert.deepEqual(r.MTL.map(m => m.date), ['2026-12-21', '2026-12-22']);
    assert.ok(Math.abs(r.MTL[0].part - 0.5) < 0.01);
    assert.equal(r.MTL[0].veille, true, 'MTL a joué la veille');
    assert.deepEqual(r.TOR.map(m => m.date), ['2026-12-22'], 'le match fini de TOR ne compte plus');
    const etatDe = g => (g.id === 1 ? { ...g, state: 'FINAL' } : g);
    assert.deepEqual(D.matchsDesClubs(jours, { debut: '2026-12-21', fin: '2026-12-28', aujourdhui: '2026-12-21', etatDe }).MTL.map(m => m.date),
        ['2026-12-22'], 'l’état du direct passe avant celui de l’horaire');
});
