'use strict';

/**
 * Les points du soir (lib/pointsEnDirect.js, services/pointsEnDirect.js) :
 * un but d'un joueur du pool compte tout de suite, une victoire au final, et
 * rien n'est jamais compté deux fois — ni avec le relevé de minuit, ni d'un
 * passage à l'autre.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const {
    calculerPointsEnDirect, appliquerAuxJoueurs, appliquerAuxClubs,
    dernierMatchDeFiche, signature, matchAdmissible
} = require('../../lib/pointsEnDirect.js');
const {
    creerPointsEnDirect, versionDesReleves, SALLE, SALLE_DUELS, FEUILLE_MAX_MS, FEUILLE_DUELS_MS
} = require('../../services/pointsEnDirect.js');

const SAISON = 20262027;
const MCDAVID = 8478402, DRAISAITL = 8477934, SKINNER = 8479973, DEMKO = 8477967, BOESER = 8478444;

function match(id, { etat = 'LIVE', type = 2, away = 0, home = 0, fin = 'REG', debut = '2026-10-15T23:00:00Z', saison = SAISON } = {}) {
    return {
        id, season: saison, gameType: type, gameState: etat, startTimeUTC: debut,
        awayTeam: { abbrev: 'VAN', score: away },
        homeTeam: { abbrev: 'EDM', score: home },
        periodDescriptor: { periodType: fin },
        ...(etat === 'FINAL' || etat === 'OFF' ? { gameOutcome: { lastPeriodType: fin } } : {})
    };
}

function feuille({ away = 0, home = 0, edm = [], van = [], gardiensEdm = [], gardiensVan = [] } = {}) {
    return {
        awayTeam: { abbrev: 'VAN', score: away },
        homeTeam: { abbrev: 'EDM', score: home },
        playerByGameStats: {
            awayTeam: { forwards: van, defense: [], goalies: gardiensVan },
            homeTeam: { forwards: edm, defense: [], goalies: gardiensEdm }
        }
    };
}

const patineur = (playerId, goals = 0, assists = 0) => ({ playerId, goals, assists });
const gardien = (playerId, decision, goalsAgainst, toi = '60:00') => ({ playerId, decision, goalsAgainst, toi });

function releve(derniersMatchs) {
    return {
        season: SAISON, seasonStarted: true, lastUpdated: '2026-10-15T04:00:00Z',
        players: [
            { playerId: MCDAVID, playerName: 'Connor McDavid', position: 'C', goals: 5, assists: 10, points: 15, lastUpdated: '2026-10-15T04:00:00Z' },
            { playerId: DRAISAITL, playerName: 'Leon Draisaitl', position: 'C', goals: 6, assists: 4, points: 10, lastUpdated: '2026-10-15T04:00:00Z' },
            { playerId: BOESER, playerName: 'Brock Boeser', position: 'R', goals: 2, assists: 2, points: 4, lastUpdated: '2026-10-15T04:00:00Z' },
            { playerId: SKINNER, playerName: 'Stuart Skinner', position: 'G', wins: 3, shutouts: 0, otLosses: 1, goals: 3, assists: 0, points: 7, lastUpdated: '2026-10-15T04:00:00Z' },
            { playerId: DEMKO, playerName: 'Thatcher Demko', position: 'G', wins: 2, shutouts: 1, otLosses: 0, goals: 2, assists: 1, points: 9, lastUpdated: '2026-10-15T04:00:00Z' }
        ],
        ...(derniersMatchs ? { derniersMatchs } : {})
    };
}

const DERNIERS = { [MCDAVID]: 2026020010, [DRAISAITL]: 2026020010, [BOESER]: 2026020011, [SKINNER]: 2026020010, [DEMKO]: null };
const CLUBS = { lastUpdated: '2026-10-15T04:00:00Z', matchsComptes: [2026020010, 2026020011] };

describe('ce qui compte ce soir', () => {
    test('un but et une aide comptent dès qu’ils sont inscrits, match en cours', () => {
        const m = match(2026020050, { home: 1 });
        const f = feuille({ home: 1, edm: [patineur(MCDAVID, 0, 1), patineur(DRAISAITL, 1, 0)] });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map([[m.id, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, { [MCDAVID]: { p: 1 }, [DRAISAITL]: { b: 1 } });
        assert.deepEqual(r.clubs, {}, 'un club ne gagne qu’au final');
    });

    test('la victoire et le blanchissage d’un gardien attendent le final', () => {
        const f = feuille({ home: 2, gardiensEdm: [gardien(SKINNER, null, 0)] });
        const enCours = calculerPointsEnDirect({ matchs: [match(2026020050, { home: 2 })], feuilles: new Map([[2026020050, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(enCours.joueurs, {});

        const fini = feuille({ home: 2, gardiensEdm: [gardien(SKINNER, 'W', 0)], gardiensVan: [gardien(DEMKO, 'L', 2)] });
        const r = calculerPointsEnDirect({ matchs: [match(2026020050, { etat: 'FINAL', home: 2 })], feuilles: new Map([[2026020050, fini]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, { [SKINNER]: { v: 1, bl: 1 } });
        assert.deepEqual(r.clubs, { EDM: { v: 1 } });
    });

    test('défaite en prolongation : un point au gardien et au club perdants', () => {
        const m = match(2026020050, { etat: 'OFF', away: 3, home: 2, fin: 'OT' });
        const f = feuille({ away: 3, home: 2, gardiensEdm: [gardien(SKINNER, 'O', 3)], gardiensVan: [gardien(DEMKO, 'W', 2)] });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map([[m.id, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, { [SKINNER]: { dp: 1 }, [DEMKO]: { v: 1 } });
        assert.deepEqual(r.clubs, { VAN: { v: 1 }, EDM: { dp: 1 } });
    });

    test('un blanchissage partagé entre deux gardiens n’est crédité à personne', () => {
        const m = match(2026020050, { etat: 'FINAL', home: 3 });
        const f = feuille({ home: 3, gardiensEdm: [gardien(SKINNER, 'W', 0, '40:00'), gardien(9999999, null, 0, '20:00')] });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map([[m.id, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, { [SKINNER]: { v: 1 } });
    });

    test('le réserviste à 00:00 n’empêche pas le blanchissage', () => {
        const m = match(2026020050, { etat: 'FINAL', home: 1 });
        const f = feuille({ home: 1, gardiensEdm: [gardien(SKINNER, 'W', 0), gardien(9999999, null, 0, '00:00')] });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map([[m.id, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, { [SKINNER]: { v: 1, bl: 1 } });
    });

    test('présaison, séries d’une autre saison ou saison pas commencée : rien', () => {
        const f = feuille({ home: 1, edm: [patineur(MCDAVID, 1, 0)] });
        const feuilles = new Map([[2026010050, f], [2025020050, f]]);
        const preSaison = calculerPointsEnDirect({ matchs: [match(2026010050, { type: 1, home: 1 })], feuilles, stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(preSaison, { joueurs: {}, clubs: {} });
        const autreSaison = calculerPointsEnDirect({ matchs: [match(2025020050, { saison: 20252026, home: 1 })], feuilles, stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(autreSaison.joueurs, {});
        const pasCommencee = calculerPointsEnDirect({ matchs: [match(2026020050, { home: 1 })], feuilles: new Map([[2026020050, f]]), stats: { ...releve(DERNIERS), seasonStarted: false }, clubs: CLUBS });
        assert.deepEqual(pasCommencee.joueurs, {});
    });

    test('un match à venir ne compte pas, même avec une feuille', () => {
        assert.equal(matchAdmissible(match(1, { etat: 'FUT' }), SAISON), false);
        assert.equal(matchAdmissible(match(1, { etat: 'PRE' }), SAISON), false);
        assert.equal(matchAdmissible(match(1, { etat: 'CRIT' }), SAISON), true);
    });

    test('un joueur absent du relevé est ignoré : aucun pool ne peut le compter', () => {
        const m = match(2026020050, { home: 1 });
        const f = feuille({ home: 1, edm: [patineur(1234567, 1, 0)] });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map([[m.id, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, {});
    });
});

describe('jamais deux fois', () => {
    test('un match déjà au dernier relevé du joueur n’ajoute rien', () => {
        const m = match(2026020011, { etat: 'OFF', away: 1 });
        const f = feuille({ away: 1, van: [patineur(BOESER, 1, 0)], edm: [patineur(MCDAVID, 0, 0)] });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map([[m.id, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, {}, 'Boeser : 2026020011 est son dernier match au relevé');
        assert.deepEqual(r.clubs, {}, 'et le classement des clubs le comprend déjà');
    });

    test('un joueur sans aucun match au relevé : tout ce soir compte', () => {
        const m = match(2026020050, { etat: 'FINAL', away: 1 });
        const f = feuille({ away: 1, gardiensVan: [gardien(DEMKO, 'W', 0)] });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map([[m.id, f]]), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.joueurs, { [DEMKO]: { v: 1, bl: 1 } });
    });

    test('relevé d’avant la note : un match commencé avant le relevé est réputé compté', () => {
        const avant = match(2026020050, { home: 1, debut: '2026-10-15T02:00:00Z' });
        const apres = match(2026020051, { home: 1, debut: '2026-10-15T23:00:00Z' });
        const f = feuille({ home: 1, edm: [patineur(MCDAVID, 1, 0)] });
        const feuilles = new Map([[avant.id, f], [apres.id, f]]);
        const r = calculerPointsEnDirect({ matchs: [avant, apres], feuilles, stats: releve(null), clubs: { lastUpdated: '2026-10-15T04:00:00Z' } });
        assert.deepEqual(r.joueurs, { [MCDAVID]: { b: 1 } }, 'seul le match d’après le relevé compte');
    });

    test('un match fini après le relevé des clubs compte, même commencé avant', () => {
        // Match de la côte Ouest, en cours à minuit : le relevé ne le note pas
        // parmi les matchs terminés.
        const m = match(2026020012, { etat: 'OFF', away: 4, home: 1, debut: '2026-10-15T02:00:00Z' });
        const r = calculerPointsEnDirect({ matchs: [m], feuilles: new Map(), stats: releve(DERNIERS), clubs: CLUBS });
        assert.deepEqual(r.clubs, { VAN: { v: 1 } });
    });
});

describe('dernierMatchDeFiche', () => {
    test('le plus récent des cinq derniers matchs de saison régulière', () => {
        assert.equal(dernierMatchDeFiche({ last5Games: [
            { gameId: 2026020031, gameTypeId: 2 }, { gameId: 2026020044, gameTypeId: 2 }, { gameId: 2026010099, gameTypeId: 1 }
        ] }), 2026020044);
    });
    test('aucun match : null', () => {
        assert.equal(dernierMatchDeFiche({ last5Games: [] }), null);
        assert.equal(dernierMatchDeFiche({}), null);
        assert.equal(dernierMatchDeFiche({ last5Games: [{ gameId: 2026010001, gameTypeId: 1 }] }), null);
    });
});

describe('côté page', () => {
    test('un patineur : buts, aides et points montent, pointsEnDirect dit de combien', () => {
        const lignes = releve().players;
        const [mcd, drai] = appliquerAuxJoueurs(lignes, { joueurs: { [MCDAVID]: { b: 1, p: 2 } } });
        assert.deepEqual([mcd.goals, mcd.assists, mcd.points, mcd.pointsEnDirect], [6, 12, 18, 3]);
        assert.equal(drai, lignes[1], 'une ligne intacte reste le même objet');
        assert.equal(lignes[0].points, 15, 'les lignes reçues ne sont pas modifiées');
    });

    test('un gardien : barème des gardiens, et le miroir goals/assists du relevé', () => {
        const lignes = releve().players;
        const skinner = appliquerAuxJoueurs(lignes, { joueurs: { [SKINNER]: { v: 1, bl: 1 } } })[3];
        assert.deepEqual([skinner.wins, skinner.shutouts, skinner.goals, skinner.assists], [4, 1, 4, 1]);
        // La victoire par blanchissage du soir vaut 5, pas 2 + 5.
        assert.equal(skinner.points, 1 * 5 + (4 - 1) * 2 + 1);
        assert.equal(skinner.pointsEnDirect, 5);
    });

    test('un club : victoires et défaites en prolongation', () => {
        const fiches = [{ teamAbbrev: 'EDM', teamFullName: 'Edmonton Oilers', wins: 5, otLosses: 1, gamesPlayed: 8 },
                        { teamAbbrev: 'VAN', teamFullName: 'Vancouver Canucks', wins: 4, otLosses: 0, gamesPlayed: 8 }];
        const [edm, van] = appliquerAuxClubs(fiches, { clubs: { EDM: { dp: 1 } } });
        assert.deepEqual([edm.wins, edm.otLosses, edm.gamesPlayed, edm.pointsEnDirect], [5, 2, 9, 1]);
        assert.equal(van, fiches[1]);
    });

    test('sans direct : les lignes telles quelles', () => {
        const lignes = releve().players;
        assert.equal(appliquerAuxJoueurs(lignes, null), lignes);
        assert.deepEqual(appliquerAuxClubs(null, { clubs: {} }), []);
    });

    test('la signature ne dépend pas de l’ordre des clés', () => {
        assert.equal(
            signature({ joueurs: { 1: { b: 1 }, 2: { p: 1 } }, clubs: {} }),
            signature({ joueurs: { 2: { p: 1 }, 1: { b: 1 } }, clubs: {}, generatedAt: 'autre' })
        );
        assert.notEqual(signature({ joueurs: { 1: { b: 1 } } }), signature({ joueurs: { 1: { b: 2 } } }));
    });

    test('de nouveaux relevés de minuit changent la signature, même sans point de plus', () => {
        const soir = { joueurs: { 1: { b: 1 } }, clubs: {} };
        assert.notEqual(signature({ ...soir, releve: 'a' }), signature({ ...soir, releve: 'b' }));
        assert.equal(signature({ ...soir, releve: 'a' }), signature({ ...soir, releve: 'a', generatedAt: 'x' }));
    });
});

describe('la version des relevés', () => {
    test('date, saison et nombre de joueurs du relevé, date des clubs', () => {
        assert.equal(versionDesReleves(releve(), CLUBS), `2026-10-15T04:00:00Z|${SAISON}|5|2026-10-15T04:00:00Z`);
        assert.equal(versionDesReleves(null, null), null);
        assert.equal(versionDesReleves(null, CLUBS), '|||2026-10-15T04:00:00Z');
    });

    test('un repêché ajouté au relevé en cours de journée change la version', () => {
        const avant = releve();
        const apres = { ...avant, players: [...avant.players, { playerId: 1, playerName: 'Nouveau' }] };
        assert.notEqual(versionDesReleves(avant, CLUBS), versionDesReleves(apres, CLUBS));
    });

    test('la collecte de minuit est poussée aux pages ouvertes, même quand le soir n’ajoute rien', async () => {
        let t = 1_000_000;
        let stats = releve(DERNIERS);
        const envois = [];
        const salle = new Set(['a']);
        const io = {
            sockets: { adapter: { rooms: { get: nom => (nom === SALLE && salle.size ? salle : undefined) } } },
            to: () => ({ emit: (evt, charge) => envois.push(charge) })
        };
        const service = creerPointsEnDirect({
            io, intervalleMs: 10000, horloge: () => t, logger: { warn() {}, error() {} },
            minuterie: { repeter: () => ({}), arreter() {} },
            lireMatchs: async () => [],
            lireFeuille: async () => null,
            lireReleves: () => ({ stats, clubs: CLUBS })
        });

        await service.tic();
        assert.equal(envois.length, 1);
        assert.equal(envois[0].releve, versionDesReleves(stats, CLUBS));

        t += 10000;
        await service.tic();
        assert.equal(envois.length, 1, 'rien n’a changé : rien ne part');

        stats = { ...stats, lastUpdated: '2026-10-16T04:10:00Z' };
        t += 10000;
        await service.tic();
        assert.equal(envois.length, 2, 'nouveau relevé : la page doit relire le sien');
        assert.equal(envois[1].releve, versionDesReleves(stats, CLUBS));
        assert.deepEqual(envois[1].joueurs, {});
    });
});

describe('le service', () => {
    function fauxIo() {
        const salle = new Set();
        const salleDuels = new Set();
        const salles = { [SALLE]: salle, [SALLE_DUELS]: salleDuels };
        const envois = [];
        return {
            salle, salleDuels, salles, envois,
            sockets: { adapter: { rooms: { get: (nom) => (salles[nom] && salles[nom].size ? salles[nom] : undefined) } } },
            to: (nom) => ({ emit: (evt, charge) => envois.push({ nom, evt, charge }) })
        };
    }
    function fauxSocket(io, id) {
        const ecoutes = new Map();
        const recus = [];
        return {
            recus,
            on: (evt, fn) => ecoutes.set(evt, fn),
            emit: (evt, charge) => recus.push({ evt, charge }),
            join: (nom) => io.salles[nom].add(id),
            leave: (nom) => io.salles[nom].delete(id),
            declencher: (evt, ...args) => ecoutes.get(evt)(...args)
        };
    }
    function fausseMinuterie() {
        const poses = [];
        return { poses, repeter: (fn, ms) => { const p = { fn, ms, arrete: false }; poses.push(p); return p; }, arreter: (p) => { p.arrete = true; } };
    }

    function monter({ io = fauxIo(), matchs, feuilles }) {
        let t = 1_000_000;
        const lectures = [];
        const minuterie = fausseMinuterie();
        const service = creerPointsEnDirect({
            io, minuterie, intervalleMs: 10000, horloge: () => t, logger: { warn() {}, error() {} },
            lireMatchs: async () => matchs(),
            lireFeuille: async (id) => { lectures.push(id); return feuilles(id); },
            lireReleves: () => ({ stats: releve(DERNIERS), clubs: CLUBS })
        });
        return { io, service, minuterie, lectures, avancer: ms => { t += ms; } };
    }

    test('personne ne suit : aucun relevé de la LNH', async () => {
        let releves = 0;
        const { service, minuterie } = monter({ matchs: () => { releves += 1; return []; }, feuilles: () => null });
        await service.tic();
        assert.equal(releves, 0);
        assert.equal(minuterie.poses.length, 0);
    });

    test('suivre : l’état tout de suite, puis seulement quand un point tombe', async () => {
        let jeu = { home: 0, edm: [patineur(MCDAVID)] };
        const m = () => [match(2026020050, { home: jeu.home })];
        const { io, service, minuterie, avancer } = monter({ matchs: m, feuilles: () => feuille(jeu) });
        const socket = fauxSocket(io, 'a');
        service.brancher(socket);
        await socket.declencher('points:suivre');
        assert.equal(socket.recus[0].evt, 'points:direct');
        assert.deepEqual(socket.recus[0].charge.joueurs, {});
        assert.equal(minuterie.poses.length, 1);

        avancer(10000);
        await service.tic();
        assert.deepEqual(io.envois, [], 'rien n’a changé : rien ne part');

        jeu = { home: 1, edm: [patineur(MCDAVID, 1, 0)] };
        avancer(10000);
        await service.tic();
        assert.equal(io.envois.length, 1);
        assert.deepEqual(io.envois[0].charge.joueurs, { [MCDAVID]: { b: 1 } });

        socket.declencher('points:arreter');
        await service.tic();
        assert.equal(minuterie.poses[0].arrete, true, 'plus personne : le relevé s’arrête');
    });

    test('une feuille n’est relue que quand le pointage bouge, ou après FEUILLE_MAX_MS', async () => {
        let home = 0;
        const { io, service, lectures, avancer } = monter({
            matchs: () => [match(2026020050, { home })],
            feuilles: () => feuille({ home, edm: [patineur(MCDAVID, home, 0)] })
        });
        io.salle.add('a');
        await service.tic();
        avancer(10000); await service.tic();
        avancer(10000); await service.tic();
        assert.equal(lectures.length, 1, 'même pointage : la feuille gardée sert');

        home = 1;
        avancer(10000); await service.tic();
        assert.equal(lectures.length, 2, 'un but : la feuille est relue');

        avancer(FEUILLE_MAX_MS); await service.tic();
        assert.equal(lectures.length, 3, 'relue de temps en temps, pour les corrections de la LNH');
    });

    test('une feuille en retard sur le pointage est relue au passage suivant', async () => {
        let feuilleHome = 0;
        const { io, service, lectures, avancer } = monter({
            matchs: () => [match(2026020050, { home: 1 })],
            feuilles: () => feuille({ home: feuilleHome, edm: [patineur(MCDAVID, feuilleHome, 0)] })
        });
        io.salle.add('a');
        await service.tic();
        assert.deepEqual(io.envois[0].charge.joueurs, {}, 'le but n’est pas encore à la feuille');
        feuilleHome = 1;
        avancer(10000); await service.tic();
        assert.equal(lectures.length, 2);
        assert.deepEqual(io.envois.at(-1).charge.joueurs, { [MCDAVID]: { b: 1 } });
    });

    test('une LNH muette ne pousse rien et ne casse rien', async () => {
        const { io, service } = monter({ matchs: () => { throw new Error('LNH indisponible'); }, feuilles: () => null });
        io.salle.add('a');
        await service.tic();
        assert.deepEqual(io.envois, []);
        assert.equal(await service.lire(), null);
    });
});

describe('l’inclusion du relevé (lib/releveSaison.js)', () => {
    const { dejaInclus, joursASuivre, JOURS_MAX } = require('../../lib/pointsEnDirect.js');
    const m = (id, gameDate) => ({ id, gameDate });

    test('avant `depuis` : compté ; à partir de là, la liste fait foi', () => {
        const inclusion = { depuis: '2026-09-29', matchs: [2026020001] };
        assert.equal(dejaInclus(m(2026019999, '2026-09-28'), inclusion), true);
        assert.equal(dejaInclus(m(2026020001, '2026-09-29'), inclusion), true);
        assert.equal(dejaInclus(m(2026020004, '2026-09-29'), inclusion), false);
        assert.equal(dejaInclus({ id: 2026020001 }, inclusion), true, 'sans date : la liste seule');
    });

    test('un club absent d’un relevé à inclusion : rien de compté dans la fenêtre', () => {
        const clubs = { inclusion: {}, depuis: '2026-09-29' };
        const stats = { ...releve(), inclusion: {} };
        const fini = { ...match(2026020004, { etat: 'OFF', away: 6, home: 5, fin: 'OT' }), gameDate: '2026-09-29' };
        const r = calculerPointsEnDirect({ matchs: [fini], feuilles: new Map(), stats, clubs });
        assert.deepEqual(r.clubs, { VAN: { v: 1 }, EDM: { dp: 1 } });
        const avant = { ...fini, id: 2026019990, gameDate: '2026-09-27' };
        assert.deepEqual(calculerPointsEnDirect({ matchs: [avant], feuilles: new Map(), stats, clubs }).clubs, {},
            'un match d’avant la fenêtre est dans la fiche');
    });

    test('les journées à relire : la veille et le jour, ou plus loin si un relevé est plus ancien', () => {
        assert.deepEqual(joursASuivre({ aujourdhui: '2026-09-30' }), ['2026-09-29', '2026-09-30']);
        assert.deepEqual(joursASuivre({ aujourdhui: '2026-10-02', stats: { inclusion: { 1: { depuis: '2026-09-30' } } } }),
            ['2026-09-30', '2026-10-01', '2026-10-02']);
        assert.equal(joursASuivre({ aujourdhui: '2026-10-02', clubs: { inclusion: { EDM: { depuis: '2026-09-01' } } } }).length, JOURS_MAX,
            'au plus JOURS_MAX journées');
        assert.deepEqual(joursASuivre({}), []);
    });
});

describe('le service, sur plusieurs journées', () => {
    const { apportsDuMatch } = require('../../lib/pointsEnDirect.js');
    const { FEUILLE_OFF_MS } = require('../../services/pointsEnDirect.js');
    const HIER = '2026-10-14', AUJ = '2026-10-15';

    function monterJours({ maintenant, hier, feuilleDe = () => null, releves }) {
        let t = 5_000_000;
        const lectures = [];
        const jours = [];
        const io = { sockets: { adapter: { rooms: { get: () => undefined } } }, to: () => ({ emit() {} }) };
        const service = creerPointsEnDirect({
            io, intervalleMs: 10000, horloge: () => t, logger: { warn() {}, error() {} },
            minuterie: { repeter: () => ({}), arreter() {} },
            aujourdhui: () => AUJ,
            lireMatchs: async () => maintenant(),
            lireMatchsDuJour: async (jour) => { jours.push(jour); return jour === HIER ? hier() : []; },
            lireFeuille: async (id) => { lectures.push(id); return feuilleDe(id); },
            lireReleves: () => releves
        });
        return { service, lectures, jours, avancer: ms => { t += ms; } };
    }

    // Relevé de minuit : aucun match de la veille compté.
    const releves = {
        stats: { ...releve(), inclusion: { [MCDAVID]: { depuis: HIER, matchs: [] }, [SKINNER]: { depuis: HIER, matchs: [] } } },
        clubs: { format: 2, depuis: HIER, inclusion: {} }
    };
    const matchHier = etat => ({ ...match(2026020012, { etat, away: 1, home: 3, debut: '2026-10-15T02:00:00Z' }), gameDate: HIER });
    const feuilleHier = () => feuille({ away: 1, home: 3, edm: [patineur(MCDAVID, 1, 2)], gardiensEdm: [gardien(SKINNER, 'W', 1)] });

    test('le match de la veille, fini après minuit, compte encore le lendemain matin — une seule fois', async () => {
        // /score/now est passé au jour suivant : il ne montre plus le match de la veille.
        const { service, jours } = monterJours({ maintenant: () => [], hier: () => [matchHier('OFF')], feuilleDe: feuilleHier, releves });
        const charge = await service.lire();
        assert.deepEqual(jours, [HIER, AUJ]);
        assert.deepEqual(charge.joueurs, { [MCDAVID]: { b: 1, p: 2 }, [SKINNER]: { v: 1 } });
        assert.deepEqual(charge.clubs, { EDM: { v: 1 } });
    });

    test('vu par /score/now ET par la journée : compté une fois, à l’état le plus avancé', async () => {
        const { service } = monterJours({
            maintenant: () => [matchHier('LIVE')], hier: () => [matchHier('OFF')], feuilleDe: feuilleHier, releves
        });
        const charge = await service.lire();
        assert.deepEqual(charge.joueurs[MCDAVID], { b: 1, p: 2 });
        assert.deepEqual(charge.joueurs[SKINNER], { v: 1 }, 'OFF l’emporte sur LIVE : la victoire compte');
    });

    test('lireParMatch : ce que chaque match apporte, relevé ou non', async () => {
        const { service } = monterJours({ maintenant: () => [], hier: () => [matchHier('OFF')], feuilleDe: feuilleHier, releves });
        const parMatch = await service.lireParMatch();
        assert.equal(parMatch.length, 1);
        assert.deepEqual(parMatch[0], { id: 2026020012, jour: HIER, etat: 'OFF', ...apportsDuMatch(matchHier('OFF'), feuilleHier()) });
    });

    test('une feuille officielle se relit toutes les demi-heures, pour les corrections tardives', async () => {
        const { service, lectures, avancer } = monterJours({ maintenant: () => [], hier: () => [matchHier('OFF')], feuilleDe: feuilleHier, releves });
        await service.lire();
        avancer(60 * 1000); await service.lire();
        assert.equal(lectures.length, 1, 'une minute plus tard : la feuille gardée sert');
        avancer(FEUILLE_OFF_MS); await service.lire();
        assert.equal(lectures.length, 2);
    });

    test('une journée muette ne fait pas tomber les autres', async () => {
        let t = 0;
        const service = creerPointsEnDirect({
            io: { sockets: { adapter: { rooms: { get: () => undefined } } } }, horloge: () => (t += 20000),
            logger: { warn() {}, error() {} }, minuterie: { repeter: () => ({}), arreter() {} },
            aujourdhui: () => AUJ,
            lireMatchs: async () => [{ ...match(2026020050, { home: 1 }), gameDate: AUJ }],
            lireMatchsDuJour: async () => { throw new Error('HTTP 500'); },
            lireFeuille: async () => feuille({ home: 1, edm: [patineur(MCDAVID, 1, 0)] }),
            lireReleves: () => releves
        });
        assert.deepEqual((await service.lire()).joueurs, { [MCDAVID]: { b: 1 } });
    });

    test('reconnexion : l’état complet à nouveau, jamais cumulé', async () => {
        const salle = new Set();
        const io = { sockets: { adapter: { rooms: { get: () => (salle.size ? salle : undefined) } } }, to: () => ({ emit() {} }) };
        const recus = [];
        const ecoutes = new Map();
        const socket = { on: (e, f) => ecoutes.set(e, f), emit: (e, c) => recus.push(c), join: () => salle.add('a'), leave: () => salle.delete('a') };
        let t = 0;
        const service = creerPointsEnDirect({
            io, horloge: () => (t += 20000), logger: { warn() {}, error() {} },
            minuterie: { repeter: () => ({}), arreter() {} }, aujourdhui: () => AUJ,
            lireMatchs: async () => [], lireMatchsDuJour: async (j) => (j === HIER ? [matchHier('OFF')] : []),
            lireFeuille: async () => feuilleHier(), lireReleves: () => releves
        });
        service.brancher(socket);
        await ecoutes.get('points:suivre')();
        ecoutes.get('points:arreter')();
        await ecoutes.get('points:suivre')();
        await ecoutes.get('points:suivre')();
        assert.equal(recus.length, 3);
        recus.forEach(c => assert.deepEqual(c.joueurs[MCDAVID], { b: 1, p: 2 }));
    });
});

describe('la soirée de chacun (fiche d’équipe du classement)', () => {
    const { soireesDuJour, enUniforme, etatDeLaJournee } = require('../../lib/pointsEnDirect.js');
    const HIER = '2026-10-14', AUJ = '2026-10-15';
    const BOUCHARD = 8480803, PICKARD = 8475717;
    const DEBUT = '2026-10-15T23:00:00Z';

    // Relevé de minuit pris le 15 au matin : la veille comprise.
    const stats = {
        season: SAISON, seasonStarted: true, lastUpdated: '2026-10-15T04:00:00Z',
        players: [
            { playerId: MCDAVID, playerName: 'Connor McDavid', position: 'C', teamAbbrev: 'EDM', points: 15 },
            { playerId: BOUCHARD, playerName: 'Evan Bouchard', position: 'D', teamAbbrev: 'EDM', points: 9 },
            { playerId: SKINNER, playerName: 'Stuart Skinner', position: 'G', teamAbbrev: 'EDM', points: 7 },
            { playerId: PICKARD, playerName: 'Calvin Pickard', position: 'G', teamAbbrev: 'EDM', points: 2 },
            { playerId: BOESER, playerName: 'Brock Boeser', position: 'R', teamAbbrev: 'VAN', points: 4 },
            { playerId: DEMKO, playerName: 'Thatcher Demko', position: 'G', teamAbbrev: 'VAN', points: 9 }
        ],
        inclusion: Object.fromEntries([MCDAVID, BOUCHARD, SKINNER, PICKARD, BOESER, DEMKO]
            .map(id => [id, { depuis: AUJ, matchs: [] }]))
    };
    const clubs = { format: 2, depuis: AUJ, inclusion: { EDM: { depuis: AUJ, matchs: [] }, VAN: { depuis: AUJ, matchs: [] } } };

    const hier = { ...match(2026020012, { etat: 'OFF', away: 1, home: 3, debut: '2026-10-14T23:00:00Z' }), gameDate: HIER };
    const feuilleHier = feuille({
        away: 1, home: 3, edm: [patineur(MCDAVID, 1, 2), patineur(BOUCHARD)],
        gardiensEdm: [gardien(SKINNER, 'W', 1), gardien(PICKARD, null, 0, '00:00')], van: [patineur(BOESER, 1, 0)]
    });
    const ce = (etat, score = {}) => ({ ...match(2026020050, { etat, debut: DEBUT, ...score }), gameDate: AUJ });

    const soirees = (matchs, feuilles = {}) => soireesDuJour({
        matchs, feuilles: new Map(Object.entries(feuilles).map(([id, f]) => [Number(id), f])),
        stats, clubs, aujourdhui: AUJ
    });

    test('pas de match aujourd’hui : la pastille garde les points de la veille, PJ ne bouge pas', () => {
        const s = soirees([hier], { 2026020012: feuilleHier });
        assert.deepEqual(s.joueurs[MCDAVID], { ppa: 3 });
        assert.deepEqual(s.joueurs[SKINNER], { ppa: 2 }, 'la victoire du gardien, au barème du pool');
        assert.equal(s.joueurs[BOUCHARD], undefined, 'en uniforme sans point : rien à dire');
        assert.deepEqual(s.clubs.EDM, { ppa: 2 });
        assert.equal(s.clubs.VAN, undefined);
    });

    test('il joue plus tard aujourd’hui : horloge, et la veille reste affichée jusqu’au premier match du jour', () => {
        const s = soirees([hier, ce('FUT')], { 2026020012: feuilleHier });
        assert.deepEqual(s.joueurs[MCDAVID], { etat: 'FUT', debut: DEBUT, ppa: 3 });
        assert.deepEqual(s.joueurs[BOESER], { etat: 'FUT', debut: DEBUT, ppa: 1 });
        assert.equal(s.clubs.EDM.etat, 'FUT');
        assert.equal(s.bascule, DEBUT, 'la page se relit à la première mise au jeu');
    });

    test('le premier match du jour commence ailleurs : les points de la veille s’effacent pour tous', () => {
        const ailleurs = { ...match(2026020049, { etat: 'LIVE', debut: '2026-10-15T17:00:00Z' }), gameDate: AUJ,
            awayTeam: { abbrev: 'NYR', score: 0 }, homeTeam: { abbrev: 'BOS', score: 0 } };
        const s = soirees([hier, ailleurs, ce('FUT')], { 2026020012: feuilleHier });
        assert.deepEqual(s.joueurs[MCDAVID], { etat: 'FUT', debut: DEBUT }, 'il joue plus tard : plus rien de la veille');
        assert.deepEqual(s.joueurs[SKINNER], { etat: 'FUT', debut: DEBUT });
        assert.deepEqual(s.clubs.EDM, { etat: 'FUT', debut: DEBUT });
        assert.equal(s.bascule, undefined, 'la journée est entamée');
    });

    test('mise au jeu : il est en jeu, PJ prend un match, la pastille repart des points de ce soir', () => {
        const s = soirees([hier, ce('LIVE', { home: 1 })], {
            2026020012: feuilleHier,
            2026020050: feuille({
                home: 1, edm: [patineur(MCDAVID, 0, 1), patineur(BOUCHARD)],
                gardiensEdm: [gardien(SKINNER, null, 0, '12:00'), gardien(PICKARD, null, 0, '00:00')], van: [patineur(BOESER)]
            })
        });
        assert.deepEqual(s.joueurs[MCDAVID], { etat: 'LIVE', debut: DEBUT, mj: 1, ppa: 1 });
        assert.deepEqual(s.joueurs[BOUCHARD], { etat: 'LIVE', debut: DEBUT, mj: 1 });
        assert.deepEqual(s.joueurs[BOESER], { etat: 'LIVE', debut: DEBUT, mj: 1 }, 'son but d’hier ne compte plus');
        assert.deepEqual(s.joueurs[SKINNER], { etat: 'LIVE', debut: DEBUT, mj: 1 }, 'la victoire attend le final');
        assert.equal(s.joueurs[PICKARD], undefined, 'le réserviste ne joue pas');
        assert.equal(s.joueurs[DEMKO], undefined, 'pas sur la feuille : laissé de côté');
        assert.deepEqual(s.clubs.EDM, { etat: 'LIVE', debut: DEBUT, mj: 1 });
    });

    test('match fini : plus en jeu, mais PJ et la pastille restent jusqu’au relevé', () => {
        const s = soirees([ce('FINAL', { home: 2, away: 1 })], {
            2026020050: feuille({ home: 2, away: 1, edm: [patineur(MCDAVID, 1, 1)], gardiensEdm: [gardien(SKINNER, 'W', 1)] })
        });
        assert.deepEqual(s.joueurs[MCDAVID], { etat: 'FINAL', debut: DEBUT, mj: 1, ppa: 2 });
        assert.deepEqual(s.joueurs[SKINNER], { etat: 'FINAL', debut: DEBUT, mj: 1, ppa: 2 });
        assert.deepEqual(s.clubs.EDM, { etat: 'FINAL', debut: DEBUT, mj: 1, ppa: 2 });
        assert.deepEqual(s.clubs.VAN, { etat: 'FINAL', debut: DEBUT, mj: 1 });
    });

    test('un match déjà compté au relevé n’ajoute pas de PJ', () => {
        const s = soireesDuJour({
            matchs: [ce('OFF')], aujourdhui: AUJ,
            stats: { ...stats, inclusion: { [MCDAVID]: { depuis: AUJ, matchs: [2026020050] } } },
            clubs: { ...clubs, inclusion: { EDM: { depuis: AUJ, matchs: [2026020050] } } },
            feuilles: new Map([[2026020050, feuille({ edm: [patineur(MCDAVID)] })]])
        });
        assert.equal(s.joueurs[MCDAVID].mj, undefined);
        assert.equal(s.clubs.EDM.mj, undefined);
    });

    test('feuille pas encore lue : le club décide qui est en jeu, sans PJ deviné', () => {
        const s = soirees([ce('LIVE')]);
        assert.deepEqual(s.joueurs[MCDAVID], { etat: 'LIVE', debut: DEBUT });
        assert.equal(s.clubs.EDM.mj, 1, 'un club est toujours en uniforme');
    });

    test('présaison, autre saison, saison pas commencée ou journée inconnue : rien', () => {
        const rien = { joueurs: {}, clubs: {} };
        assert.deepEqual(soirees([{ ...ce('LIVE'), gameType: 1 }]), rien);
        assert.deepEqual(soirees([{ ...ce('LIVE'), season: 20252026 }]), rien);
        assert.deepEqual(soireesDuJour({ matchs: [ce('LIVE')], stats: { ...stats, seasonStarted: false }, aujourdhui: AUJ }), rien);
        assert.deepEqual(soireesDuJour({ matchs: [ce('LIVE')], stats }), rien);
    });

    test('la journée : entamée au premier match commencé, sinon la mise au jeu du premier à venir', () => {
        const tot = { ...match(2026020049, { etat: 'FUT', debut: '2026-10-15T17:00:00Z' }), gameDate: AUJ };
        const reporte = { ...match(2026020048, { etat: 'PPD', debut: '2026-10-15T16:00:00Z' }), gameDate: AUJ };
        assert.deepEqual(etatDeLaJournee([hier, ce('FUT'), tot, reporte], AUJ, SAISON),
            { entamee: false, bascule: '2026-10-15T17:00:00Z' }, 'le plus tôt, sans le match reporté');
        assert.deepEqual(etatDeLaJournee([hier, ce('LIVE'), tot], AUJ, SAISON), { entamee: true, bascule: null });
        assert.deepEqual(etatDeLaJournee([hier], AUJ, SAISON), { entamee: false, bascule: null }, 'pas de match aujourd’hui');
        assert.deepEqual(etatDeLaJournee([{ ...ce('LIVE'), gameType: 1 }], AUJ, SAISON), { entamee: false, bascule: null },
            'un match préparatoire ne compte pas');
        assert.deepEqual(etatDeLaJournee(null, AUJ, SAISON), { entamee: false, bascule: null });
    });

    test('en uniforme : tous les patineurs, les gardiens qui ont joué', () => {
        assert.deepEqual([...enUniforme(feuilleHier)].sort(), [BOESER, MCDAVID, BOUCHARD, SKINNER].sort());
        assert.equal(enUniforme(null), null);
    });

    test('le service les tire du même calcul que le direct', async () => {
        const service = creerPointsEnDirect({
            io: { sockets: { adapter: { rooms: { get: () => undefined } } }, to: () => ({ emit() {} }) },
            intervalleMs: 10000, horloge: () => 1, logger: { warn() {}, error() {} },
            minuterie: { repeter: () => ({}), arreter() {} },
            aujourdhui: () => AUJ,
            lireMatchs: async () => [ce('LIVE', { home: 1 })],
            lireMatchsDuJour: async () => [],
            lireFeuille: async () => feuille({ home: 1, edm: [patineur(MCDAVID, 1, 0)] }),
            lireReleves: () => ({ stats, clubs })
        });
        const s = await service.lireSoirees();
        assert.deepEqual(s.joueurs[MCDAVID], { etat: 'LIVE', debut: DEBUT, mj: 1, ppa: 1 });
        assert.deepEqual(await service.lireJournee(), { entamee: true, bascule: null });
    });
});

/* ── Les Duels du tête-à-tête en direct ─────────────────────────────── */

describe('les Duels en direct : les FPts du tête-à-tête, match par match', () => {
    const { fptsDuMatch, duelsEnDirect, signatureDuels, bonusDesButs } = require('../../lib/pointsEnDirect.js');
    const scoring = require('../../lib/scoring.js');
    const vrai = require('../fixtures/vanEdm20260929.js');

    /** La ligne que la base écrira (fetchAndSavePlayerLog), pointée comme le pointage. */
    const pointsDuJournal = (journal, position) => scoring.pointsFeuilleDeMatch({
        position,
        goals: journal.goals || 0, assists: journal.assists || 0, shots: journal.shots || 0,
        plus_minus: journal.plusMinus || 0,
        power_play_goals: journal.powerPlayGoals || 0, power_play_points: journal.powerPlayPoints || 0,
        shorthanded_goals: journal.shorthandedGoals || 0, shorthanded_points: journal.shorthandedPoints || 0,
        game_winning_goals: journal.gameWinningGoals || 0,
        decision: journal.decision || null,
        saves: (journal.shotsAgainst || 0) - (journal.goalsAgainst || 0),
        goals_against: journal.goalsAgainst || 0, shutouts: journal.shutouts || 0
    });

    // Le but en avantage numérique d'Edmonton (Podkolzin), avec une aide de
    // Bouchard : son « 1 point en avantage » du journal de la LNH.
    const butsDuMatch = [
        { playerId: 8481617, teamAbbrev: 'EDM', strength: 'pp', awayScore: 1, homeScore: 2,
          assists: [{ playerId: vrai.BOUCHARD }], periodDescriptor: { periodType: 'REG' } }
    ];

    test('sur le vrai match : le même chiffre que la base comptera au final', () => {
        const fpts = fptsDuMatch({ ...vrai.match, goals: butsDuMatch }, vrai.boxscore);
        assert.equal(fpts[vrai.BOUCHARD], pointsDuJournal(vrai.journaux[vrai.BOUCHARD][0], 'D'));
        assert.equal(fpts[vrai.BOUCHARD], 17.5, '3 B, 2 A, 6 tirs, +2, 1 point en avantage');
        assert.equal(fpts[vrai.LANKINEN], pointsDuJournal(vrai.journaux[vrai.LANKINEN][0], 'G'));
        assert.equal(fpts[vrai.JARRY], pointsDuJournal(vrai.journaux[vrai.JARRY][0], 'G'));
        assert.equal(fpts[vrai.MCDAVID], 4.5);
    });

    test('sans liste de buts : la feuille seule (buts en avantage compris)', () => {
        const fpts = fptsDuMatch(vrai.match, vrai.boxscore);
        assert.equal(fpts[vrai.BOUCHARD], 17);
        assert.equal(fpts[8481617], scoring.pointsFeuillePatineur({ goals: 2, shots: 7, plusMinus: -2, powerPlayGoals: 1 }));
    });

    test('le réserviste n’y est pas ; un patineur en uniforme à 0, si', () => {
        const fpts = fptsDuMatch(vrai.match, vrai.boxscore);
        assert.equal(8482447 in fpts, false, 'Meriläinen, 00:00');
        assert.equal(fpts[8475848], 0.5, 'Gallagher : un tir');
        assert.ok(Object.values(fpts).every(Number.isFinite));
    });

    test('un gardien en jeu : ses arrêts et ses buts accordés, la victoire au final seulement', () => {
        const box = feuille({ home: 2, gardiensEdm: [{ playerId: SKINNER, goalsAgainst: 0, saveShotsAgainst: '20/20', toi: '40:00' }] });
        assert.equal(fptsDuMatch(match(1, { etat: 'LIVE', home: 2 }), box)[SKINNER], 4);
        const fini = feuille({ home: 2, gardiensEdm: [{ playerId: SKINNER, decision: 'W', goalsAgainst: 0, saves: 30, toi: '60:00' }] });
        assert.equal(fptsDuMatch(match(1, { etat: 'FINAL', home: 2 }), fini)[SKINNER], 5 + 3 + 6, 'victoire, blanchissage, 30 arrêts');
    });

    test('but gagnant au final, aucun après une fusillade ; infériorité : but et point', () => {
        const buts = [
            { playerId: MCDAVID, teamAbbrev: 'EDM', strength: 'ev', awayScore: 0, homeScore: 1, assists: [] },
            { playerId: BOESER, teamAbbrev: 'VAN', strength: 'sh', awayScore: 1, homeScore: 1, assists: [{ playerId: 1 }] },
            { playerId: DRAISAITL, teamAbbrev: 'EDM', strength: 'ev', awayScore: 1, homeScore: 2, assists: [{ playerId: MCDAVID }] },
            { playerId: MCDAVID, teamAbbrev: 'EDM', strength: 'ev', awayScore: 1, homeScore: 3, assists: [] }
        ];
        const enJeu = bonusDesButs({ ...match(1, { etat: 'LIVE', away: 1, home: 3 }), goals: buts });
        assert.equal(enJeu.get(DRAISAITL), undefined, 'pas de but gagnant avant la fin');
        assert.deepEqual(enJeu.get(BOESER), { ppg: 0, ppp: 0, shg: 1, shp: 1, gwg: 0 });
        assert.equal(enJeu.get(1).shp, 1, 'une aide en infériorité');

        const fini = bonusDesButs({ ...match(1, { etat: 'FINAL', away: 1, home: 3 }), goals: buts });
        assert.equal(fini.get(DRAISAITL).gwg, 1, 'le 2e but d’Edmonton : un de plus que le total de Vancouver');

        const fusillade = bonusDesButs({ ...match(1, { etat: 'FINAL', away: 1, home: 2, fin: 'SO' }), goals: buts.slice(0, 2) });
        assert.equal([...fusillade.values()].some(b => b.gwg), false);
    });

    test('les matchs des journées : l’heure des matchs à venir, les FPts des commencés', () => {
        const feuilles = new Map([[2, feuille({ home: 1, edm: [{ playerId: MCDAVID, goals: 1, sog: 2 }] })]]);
        const matchs = [
            { ...match(3, { etat: 'FUT', debut: '2026-10-16T00:00:00Z' }), gameDate: '2026-10-15' },
            { ...match(2, { etat: 'LIVE', home: 1 }), gameDate: '2026-10-15' },
            { ...match(9, { etat: 'LIVE', type: 1 }), gameDate: '2026-10-15' }
        ];
        const duels = duelsEnDirect({ matchs, feuilles, saison: SAISON });
        assert.deepEqual(duels.map(d => d.id), [2, 3], 'présaison exclue, triés');
        assert.deepEqual(duels[0], { id: 2, jour: '2026-10-15', etat: 'LIVE', debut: '2026-10-15T23:00:00Z', clubs: ['VAN', 'EDM'], joueurs: { [MCDAVID]: 4 }, baremes: { simple: { [MCDAVID]: 3 }, buteurs: { [MCDAVID]: 6 } } });
        assert.equal('joueurs' in duels[1], false);
        assert.equal(duels[1].debut, '2026-10-16T00:00:00Z');
        assert.notEqual(signatureDuels(duels), signatureDuels([{ ...duels[0], joueurs: { [MCDAVID]: 4.5 } }, duels[1]]));
    });

    test('les buts : marqueur, passeurs et moment, sans la fusillade ; un but de plus se pousse', () => {
        const but = { period: 2, periodDescriptor: { number: 2, periodType: 'REG' }, timeInPeriod: '11:03', playerId: MCDAVID, teamAbbrev: 'EDM', assists: [{ playerId: DRAISAITL }] };
        const m = goals => ({ ...match(2, { etat: 'LIVE', home: 1 }), gameDate: '2026-10-15', goals });
        const de = goals => duelsEnDirect({ matchs: [m(goals)], feuilles: new Map(), saison: SAISON });
        const [d] = de([but, { ...but, periodDescriptor: { number: 5, periodType: 'SO' } }]);
        assert.deepEqual(d.buts, [{ periode: 2, type: 'REG', temps: '11:03', club: 'EDM', marqueur: MCDAVID, passeurs: [DRAISAITL] }]);
        assert.notEqual(signatureDuels(de([but])), signatureDuels(de([but, but])));
    });
});

describe('le service : la salle des Duels', () => {
    function fauxIo() {
        const salles = { [SALLE]: new Set(), [SALLE_DUELS]: new Set() };
        const envois = [];
        return {
            salles, envois,
            sockets: { adapter: { rooms: { get: (nom) => (salles[nom] && salles[nom].size ? salles[nom] : undefined) } } },
            to: (nom) => ({ emit: (evt, charge) => envois.push({ nom, evt, charge }) })
        };
    }
    function fauxSocket(io, id) {
        const ecoutes = new Map();
        const recus = [];
        return {
            recus,
            on: (evt, fn) => ecoutes.set(evt, fn),
            emit: (evt, charge) => recus.push({ evt, charge }),
            join: (nom) => io.salles[nom].add(id),
            leave: (nom) => io.salles[nom].delete(id),
            declencher: (evt, ...args) => ecoutes.get(evt)(...args)
        };
    }
    function monter(jeu) {
        let t = 1_000_000;
        const io = fauxIo();
        const lectures = [];
        const service = creerPointsEnDirect({
            io, intervalleMs: 10000, horloge: () => t, logger: { warn() {}, error() {} },
            minuterie: { repeter: () => ({}), arreter() {} },
            lireMatchs: async () => [match(2026020050, { home: jeu.home })],
            lireFeuille: async (id) => { lectures.push(id); return feuille({ home: jeu.home, edm: jeu.edm }); },
            lireReleves: () => ({ stats: releve(DERNIERS), clubs: CLUBS })
        });
        return { io, service, lectures, avancer: ms => { t += ms; } };
    }

    test('sans { duels } : rien des Duels ; avec : l’état tout de suite', async () => {
        const jeu = { home: 0, edm: [{ playerId: MCDAVID, sog: 1 }] };
        const { io, service } = monter(jeu);
        const a = fauxSocket(io, 'a');
        service.brancher(a);
        await a.declencher('points:suivre');
        assert.deepEqual(a.recus.map(r => r.evt), ['points:direct']);
        assert.equal(io.salles[SALLE_DUELS].size, 0);

        const b = fauxSocket(io, 'b');
        service.brancher(b);
        await b.declencher('points:suivre', { duels: true });
        assert.deepEqual(b.recus.map(r => r.evt), ['points:direct', 'points:duels']);
        assert.deepEqual(b.recus[1].charge.matchs[0].joueurs, { [MCDAVID]: 0.5 });

        // Redemandé sans les Duels : il en sort, mais suit toujours le reste.
        await b.declencher('points:suivre', {});
        assert.equal(io.salles[SALLE_DUELS].size, 0);
        assert.ok(io.salles[SALLE].has('b'));
    });

    test('un tir change les FPts sans changer les points : seuls les Duels reçoivent', async () => {
        const jeu = { home: 0, edm: [{ playerId: MCDAVID, sog: 1 }] };
        const { io, service, avancer } = monter(jeu);
        const s = fauxSocket(io, 'a');
        service.brancher(s);
        await s.declencher('points:suivre', { duels: true });

        avancer(10000);
        await service.tic();
        assert.deepEqual(io.envois, [], 'rien n’a bougé');

        jeu.edm = [{ playerId: MCDAVID, sog: 2 }];
        avancer(FEUILLE_DUELS_MS);
        await service.tic();
        assert.deepEqual(io.envois.map(e => [e.nom, e.evt]), [[SALLE_DUELS, 'points:duels']]);
        assert.deepEqual(io.envois[0].charge.matchs[0].joueurs, { [MCDAVID]: 1 });
    });

    test('seulement les matchs qui ont bougé ; un nouveau match : l’état complet', async () => {
        let t = 1_000_000;
        const io = fauxIo();
        const jeu = { tirs: 1, matchs: [2026020050, 2026020051] };
        const service = creerPointsEnDirect({
            io, intervalleMs: 10000, horloge: () => t, logger: { warn() {}, error() {} },
            minuterie: { repeter: () => ({}), arreter() {} },
            lireMatchs: async () => jeu.matchs.map(id => match(id)),
            lireFeuille: async (id) => feuille({ edm: [id === 2026020050 ? { playerId: MCDAVID, sog: jeu.tirs } : { playerId: DRAISAITL, sog: 1 }] }),
            lireReleves: () => ({ stats: releve(DERNIERS), clubs: CLUBS })
        });
        const s = fauxSocket(io, 'a');
        service.brancher(s);
        await s.declencher('points:suivre', { duels: true });
        assert.equal(s.recus[1].charge.matchs.length, 2, 'à l’arrivée : tout');

        jeu.tirs = 2;
        t += FEUILLE_DUELS_MS;
        await service.tic();
        assert.equal(io.envois.length, 1);
        assert.equal(io.envois[0].charge.partiel, true);
        assert.deepEqual(io.envois[0].charge.matchs.map(m => m.id), [2026020050], 'l’autre match n’a pas bougé');

        jeu.matchs = [2026020050, 2026020051, 2026020052];
        t += 10000;
        await service.tic();
        assert.equal(io.envois[1].charge.partiel, undefined, 'un match de plus : l’état complet');
        assert.equal(io.envois[1].charge.matchs.length, 3);
    });

    test('une page de Duels ouverte : la feuille d’un match en jeu se relit toutes les 30 s', async () => {
        const jeu = { home: 0, edm: [] };
        const { io, service, lectures, avancer } = monter(jeu);
        io.salles[SALLE].add('a');
        await service.tic();
        avancer(FEUILLE_DUELS_MS); await service.tic();
        assert.equal(lectures.length, 1, 'sans Duels : gardée jusqu’à FEUILLE_MAX_MS');

        io.salles[SALLE_DUELS].add('a');
        avancer(FEUILLE_DUELS_MS); await service.tic();
        assert.equal(lectures.length, 2, 'avec Duels : relue');
        assert.ok(FEUILLE_DUELS_MS < FEUILLE_MAX_MS);
    });

    test('lireDuels : la même chose, pour /live-points?duels=1', async () => {
        const { service } = monter({ home: 1, edm: [{ playerId: MCDAVID, goals: 1 }] });
        const duels = await service.lireDuels();
        assert.deepEqual(duels.matchs[0].joueurs, { [MCDAVID]: 3 });
        assert.ok(duels.generatedAt);
    });
});
