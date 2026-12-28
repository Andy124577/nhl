/**
 * Agents libres, liste IR et verrouillage du tête-à-tête (lib/agentsLibres.js),
 * leurs routes (routes/h2h.js) et la date des échanges (routes/trades.js).
 */

'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const agents = require('../../lib/agentsLibres.js');
const lineup = require('../../lib/lineup.js');
const { checkIfDraftComplete } = require('../../lib/draft.js');

const AUJ = '2026-12-21';
const HIER = '2026-12-20';
const DEMAIN = '2026-12-22';
const MAINTENANT = Date.parse('2026-12-21T23:30:00Z'); // 18 h 30 à Toronto

const RELEVE = [
    { playerName: 'Nick Suzuki', teamAbbrev: 'MTL', position: 'C' },
    { playerName: 'Cole Caufield', teamAbbrev: 'MTL', position: 'R' },
    { playerName: 'Lane Hutson', teamAbbrev: 'MTL', position: 'D', isRookie: false },
    { playerName: 'Ivan Demidov', teamAbbrev: 'MTL', position: 'R', isRookie: true },
    { playerName: 'Sam Montembeault', teamAbbrev: 'MTL', position: 'G' },
    { playerName: 'Libre Avant', teamAbbrev: 'BOS', position: 'C' },
    { playerName: 'Libre Déf', teamAbbrev: 'BOS', position: 'D' },
    { playerName: 'Libre Recrue', teamAbbrev: 'BOS', position: 'L', isRookie: true },
    { playerName: 'Libre Joue', teamAbbrev: 'TOR', position: 'C' },
    { playerName: 'Libre Fini', teamAbbrev: 'EDM', position: 'C' },
    { playerName: 'Blessé Long', teamAbbrev: 'MTL', position: 'C' },
    { playerName: 'Suspendu', teamAbbrev: 'MTL', position: 'C' },
    { playerName: 'Joueur B', teamAbbrev: 'SEA', position: 'C' }
];

// Ce soir : BOS joue à 19 h (pas commencé), TOR joue en ce moment, EDM a fini
// (l'après-midi), MTL joue à 19 h 30.
const MATCHS = [
    { gameState: 'FUT', startTimeUTC: '2026-12-22T00:00:00Z', awayTeam: { abbrev: 'BOS' }, homeTeam: { abbrev: 'NYR' } },
    { gameState: 'LIVE', startTimeUTC: '2026-12-21T23:00:00Z', awayTeam: { abbrev: 'TOR' }, homeTeam: { abbrev: 'OTT' } },
    { gameState: 'OFF', startTimeUTC: '2026-12-21T18:00:00Z', awayTeam: { abbrev: 'EDM' }, homeTeam: { abbrev: 'CGY' } },
    { gameState: 'FUT', startTimeUTC: '2026-12-22T00:30:00Z', awayTeam: { abbrev: 'MTL' }, homeTeam: { abbrev: 'PHI' } }
];

const BLESSES = [
    { playerName: 'Blessé Long', team: 'MTL', status: 'Injured Reserve' },
    { playerName: 'Nick Suzuki', team: 'MTL', status: 'Day-To-Day' },
    { playerName: 'Suspendu', team: 'MTL', status: 'Suspension' }
];

function contexte(extra = {}) {
    const index = new Map(RELEVE.map(l => [l.playerName, l]));
    const rapport = 'rapport' in extra ? extra.rapport : BLESSES;
    return {
        aujourdhui: AUJ, maintenant: MAINTENANT, par: 'alice',
        etats: agents.etatsDesClubs(extra.matchs || MATCHS, MAINTENANT),
        statsDe: nom => index.get(nom) || null,
        blessesConnus: Array.isArray(rapport),
        blessureDe: (nom, club) => agents.blessureDans(rapport, nom, club),
        ...extra
    };
}

function pool() {
    return {
        poolMode: 'head-to-head',
        config: { numOffensive: 2, numDefensive: 1, numGoalies: 1, numRookies: 1, numTeams: 0, numBench: 1 },
        teams: {
            A: {
                members: ['alice'],
                offensive: ['Nick Suzuki', 'Blessé Long'], defensive: ['Lane Hutson'], goalie: ['Sam Montembeault'],
                rookie: ['Ivan Demidov'], teams: [], bench: [{ nom: 'Cole Caufield', categorie: 'offensive' }]
            },
            B: {
                members: ['bob'],
                offensive: ['Joueur B', 'Suspendu'], defensive: ['Déf B'], goalie: ['Gardien B'],
                rookie: ['Recrue B'], teams: [], bench: [{ nom: 'Banc B', categorie: 'offensive' }]
            }
        }
    };
}

describe('verrouillage', () => {
    test("l'état du match de chaque club : à venir, en cours (même si le flux tarde), terminé", () => {
        const etats = agents.etatsDesClubs([
            ...MATCHS,
            { gameState: 'FUT', startTimeUTC: '2026-12-21T23:15:00Z', awayTeam: { abbrev: 'SEA' }, homeTeam: { abbrev: 'VAN' } },
            { gameState: 'PPD', startTimeUTC: '2026-12-21T20:00:00Z', awayTeam: { abbrev: 'DAL' }, homeTeam: { abbrev: 'STL' } }
        ], MAINTENANT);
        assert.equal(etats.get('BOS'), 'a-venir');
        assert.equal(etats.get('TOR'), 'en-cours');
        assert.equal(etats.get('EDM'), 'termine');
        assert.equal(etats.get('SEA'), 'en-cours', "l'heure est passée : commencé, même si l'état dit FUT");
        assert.equal(etats.has('DAL'), false, 'un match reporté ne verrouille personne');
    });

    test('verrouillé : joue, a joué, ou a déjà un changement pour demain', () => {
        const etats = agents.etatsDesClubs(MATCHS, MAINTENANT);
        assert.equal(agents.verrouDe('X', { club: 'TOR', etats }).code, 'joue');
        assert.equal(agents.verrouDe('X', { club: 'EDM', etats }).code, 'a-joue');
        assert.equal(agents.verrouDe('X', { club: 'BOS', etats }), null);
        const equipe = { lineupChanges: [{ date: DEMAIN, entre: 'X', sort: 'Y', categorie: 'offensive' }] };
        assert.equal(agents.verrouDe('Y', { club: 'BOS', etats, equipe, aujourdhui: AUJ }).code, 'en-attente');
        assert.equal(agents.verrouDe('Z', { club: 'BOS', etats, equipe, aujourdhui: AUJ }), null);
    });
});

describe('prendre un agent libre', () => {
    test('à la place d’un partant : il entre aujourd’hui, l’autre est libéré, le pointage suit', () => {
        const p = pool();
        const r = agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', contexte: contexte() });
        assert.equal(r.ok, true, r.message);
        assert.deepEqual(p.teams.A.offensive, ['Libre Avant', 'Blessé Long']);
        assert.equal(p.teams.A.lineupChanges.length, 1);
        assert.deepEqual({ ...p.teams.A.lineupChanges[0], faitLe: null },
            { date: AUJ, entre: 'Libre Avant', sort: 'Nick Suzuki', categorie: 'offensive', type: 'agent-libre', par: 'alice', faitLe: null });
        assert.ok(lineup.partantsLe(p.teams.A, HIER).has('Nick Suzuki'), 'hier, ses points restent à A');
        assert.ok(lineup.partantsLe(p.teams.A, AUJ).has('Libre Avant'));
        assert.ok(!lineup.partantsLe(p.teams.A, AUJ).has('Nick Suzuki'));
        assert.ok(agents.estLibre(p, 'Nick Suzuki'), 'libéré : il redevient agent libre');
        assert.equal(checkIfDraftComplete(p), true, "l'alignement reste complet");
        assert.equal(p.mouvements.length, 1);
    });

    test('à la place d’un joueur de banc : au banc, sans changement de partant', () => {
        const p = pool();
        const r = agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Cole Caufield', contexte: contexte() });
        assert.equal(r.ok, true, r.message);
        assert.deepEqual(p.teams.A.bench, [{ nom: 'Libre Avant', categorie: 'offensive' }]);
        assert.equal((p.teams.A.lineupChanges || []).length, 0);
    });

    test('même catégorie seulement ; une recrue pour une recrue', () => {
        const p = pool();
        assert.equal(agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[6], retrait: 'Nick Suzuki', contexte: contexte() }).code, 400);
        assert.match(agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Ivan Demidov', contexte: contexte() }).message, /recrue/);
        assert.equal(agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[7], retrait: 'Ivan Demidov', contexte: contexte() }).ok, true);
        assert.equal(agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[6], retrait: 'Lane Hutson', contexte: contexte() }).ok, true);
    });

    test('un joueur pris ailleurs ne se prend pas', () => {
        const r = agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[12], retrait: 'Nick Suzuki', contexte: contexte() });
        assert.equal(r.code, 409);
        assert.match(r.message, /appartient déjà/);
    });

    test('verrouillé : ni un agent libre qui joue ou a joué, ni un joueur à moi qui a joué', () => {
        const joue = agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[8], retrait: 'Nick Suzuki', contexte: contexte() });
        assert.equal(joue.code, 409);
        assert.equal(joue.verrou, 'joue');
        assert.equal(agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[9], retrait: 'Nick Suzuki', contexte: contexte() }).verrou, 'a-joue');
        const bostonPlusTard = MATCHS.map(g => (g.awayTeam.abbrev === 'BOS' ? { ...g, startTimeUTC: '2026-12-22T03:00:00Z' } : g));
        const montrealCommence = contexte({ etats: agents.etatsDesClubs(bostonPlusTard, Date.parse('2026-12-22T00:45:00Z')) });
        const r = agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', contexte: montrealCommence });
        assert.equal(r.verrou, 'joue');
        assert.equal(r.joueur, 'Nick Suzuki');
    });

    test('rien ne bouge quand un refus tombe', () => {
        const p = pool();
        const avant = JSON.stringify(p);
        agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[8], retrait: 'Nick Suzuki', contexte: contexte() });
        assert.equal(JSON.stringify(p), avant);
    });
});

describe('liste IR', () => {
    test('un blessé va sur la liste IR et l’agent libre prend sa place', () => {
        const p = pool();
        const r = agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Blessé Long', versIR: true, contexte: contexte() });
        assert.equal(r.ok, true, r.message);
        assert.deepEqual(p.teams.A.ir, [{ nom: 'Blessé Long', categorie: 'offensive', depuis: AUJ }]);
        assert.deepEqual(p.teams.A.offensive, ['Nick Suzuki', 'Libre Avant']);
        assert.equal(p.teams.A.lineupChanges[0].type, 'ir');
        assert.ok(!agents.estLibre(p, 'Blessé Long'), 'sur la liste IR, il reste à A');
        assert.equal(checkIfDraftComplete(p), true);
    });

    test('seulement les blessés : pas un joueur en santé, pas un suspendu', () => {
        const sain = agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[6], retrait: 'Lane Hutson', versIR: true, contexte: contexte() });
        assert.equal(sain.code, 400);
        assert.match(sain.message, /Seuls les joueurs blessés/);
        const p = pool();
        p.teams.A.offensive[1] = 'Suspendu';
        p.teams.B.offensive[1] = 'Autre';
        assert.equal(agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Suspendu', versIR: true, contexte: contexte() }).code, 400);
        assert.equal(agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', versIR: true, contexte: contexte() }).ok, true,
            'au jour le jour, c’est une blessure');
    });

    test('sans rapport des blessures, rien ne va sur la liste IR', () => {
        const r = agents.ajouterAgentLibre(pool(), 'A', { joueur: RELEVE[5], retrait: 'Blessé Long', versIR: true, contexte: contexte({ rapport: null }) });
        assert.equal(r.code, 503);
    });

    test('liste pleine', () => {
        const p = pool();
        p.config.numIR = 1;
        p.teams.A.ir = [{ nom: 'Déjà Là', categorie: 'offensive', depuis: HIER }];
        const r = agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Blessé Long', versIR: true,
            contexte: contexte({ rapport: [...BLESSES, { playerName: 'Déjà Là', team: 'MTL', status: 'Out' }] }) });
        assert.equal(r.code, 409);
        assert.match(r.message, /pleine \(1\/1\)/);
        assert.equal(agents.quotaIR({ poolMode: 'head-to-head', config: {} }), 2);
        assert.equal(agents.quotaIR({ poolMode: 'cumulative' }), 0);
    });

    test('un joueur rétabli sur la liste IR bloque les ajouts', () => {
        const p = pool();
        p.teams.A.ir = [{ nom: 'Cole Caufield', categorie: 'offensive', depuis: HIER }];
        p.teams.A.bench = [{ nom: 'Libre Fini', categorie: 'offensive' }];
        const r = agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', contexte: contexte() });
        assert.equal(r.code, 409);
        assert.equal(r.raison, 'ir_retabli');
        assert.equal(r.joueur, 'Cole Caufield');
    });

    test('réactiver : il reprend une place de sa catégorie, l’autre est libéré', () => {
        const p = pool();
        p.teams.A.ir = [{ nom: 'Cole Caufield', categorie: 'offensive', depuis: HIER }];
        p.teams.A.bench = [{ nom: 'Libre Avant', categorie: 'offensive' }];
        const r = agents.reactiverIR(p, 'A', { joueur: 'Cole Caufield', retrait: 'Nick Suzuki', contexte: contexte() });
        assert.equal(r.ok, true, r.message);
        assert.deepEqual(p.teams.A.offensive, ['Cole Caufield', 'Blessé Long']);
        assert.deepEqual(p.teams.A.ir, []);
        assert.equal(p.teams.A.lineupChanges[0].type, 'retour-ir');
        assert.ok(agents.estLibre(p, 'Nick Suzuki'));
        assert.equal(agents.reactiverIR(pool(), 'A', { joueur: 'Personne', retrait: 'Nick Suzuki', contexte: contexte() }).code, 404);
    });

    test('réactiver en envoyant un autre blessé sur la liste : la place se libère d’abord', () => {
        const p = pool();
        p.config.numIR = 1;
        p.teams.A.ir = [{ nom: 'Cole Caufield', categorie: 'offensive', depuis: HIER }];
        p.teams.A.bench = [{ nom: 'Libre Avant', categorie: 'offensive' }];
        const r = agents.reactiverIR(p, 'A', { joueur: 'Cole Caufield', retrait: 'Blessé Long', versIR: true, contexte: contexte() });
        assert.equal(r.ok, true, r.message);
        assert.deepEqual(p.teams.A.ir.map(x => x.nom), ['Blessé Long']);
    });

    test('libérer de la liste IR', () => {
        const p = pool();
        p.teams.A.ir = [{ nom: 'Cole Caufield', categorie: 'offensive', depuis: HIER }];
        p.teams.A.bench = [{ nom: 'Libre Avant', categorie: 'offensive' }];
        assert.equal(agents.libererIR(p, 'A', { joueur: 'Cole Caufield', contexte: contexte() }).ok, true);
        assert.deepEqual(p.teams.A.ir, []);
        assert.ok(agents.estLibre(p, 'Cole Caufield'));
    });
});

describe('banc et échanges : même règle', () => {
    test('le banc compte aujourd’hui si personne n’est verrouillé, demain sinon', () => {
        const equipe = pool().teams.A;
        const maintenant = new Date(MAINTENANT);
        const aujourdhui = lineup.echangerBanc(equipe, { entre: 'Cole Caufield', sort: 'Nick Suzuki', maintenant, verrouille: () => false });
        assert.equal(aujourdhui.date, AUJ);
        assert.equal(aujourdhui.immediat, true);
        const equipe2 = pool().teams.A;
        const demain = lineup.echangerBanc(equipe2, { entre: 'Cole Caufield', sort: 'Nick Suzuki', maintenant, verrouille: nom => nom === 'Nick Suzuki' });
        assert.equal(demain.date, DEMAIN);
        const sansHoraire = lineup.echangerBanc(pool().teams.A, { entre: 'Cole Caufield', sort: 'Nick Suzuki', maintenant });
        assert.equal(sansHoraire.date, DEMAIN, 'sans état des matchs : demain, comme avant');
    });

    test('un échange compte aujourd’hui, ou demain si un joueur échangé a commencé à jouer', () => {
        const p = pool();
        const paires = [{ nom: 'Nick Suzuki', equipe: 'A' }, { nom: 'Joueur B', equipe: 'B' }];
        assert.equal(agents.dateEffetEchange(p, paires, contexte()), AUJ);
        const seattleJoue = contexte({ matchs: [...MATCHS, { gameState: 'LIVE', awayTeam: { abbrev: 'SEA' }, homeTeam: { abbrev: 'VAN' } }] });
        assert.equal(agents.dateEffetEchange(p, paires, seattleJoue), DEMAIN);
        assert.equal(agents.dateEffetEchange(p, paires, contexte({ etats: null })), DEMAIN);
    });
});

describe('au cumulatif : une option, une limite, et les points restent où ils ont été marqués', () => {
    const { computeTeamSeasonScores, lecteurPointsJoueur } = require('../../lib/scoring.js');
    const POINTS = { 'Nick Suzuki': 30, 'Cole Caufield': 25, 'Libre Avant': 42, 'Lane Hutson': 20, 'Libre Déf': 5 };
    const joueurs = RELEVE.map(l => ({ ...l, points: POINTS[l.playerName] || 0 }));
    const total = p => computeTeamSeasonScores(p, joueurs).find(t => t.teamName === 'A').score;
    const cumulatif = max => ({ ...pool(), poolMode: 'cumulative', agentsLibres: max ? { max } : null });
    const ctx = () => contexte({ pointsDe: lecteurPointsJoueur(joueurs) });

    test('le total ne bouge pas au moment du changement, puis suit le nouveau joueur', () => {
        const p = cumulatif(5);
        const avant = total(p);
        const r = agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', contexte: ctx() });
        assert.equal(r.ok, true, r.message);
        assert.equal(r.restants, 4);
        assert.equal(total(p), avant, 'les 42 points du nouveau ne sont pas à elle, les 30 de l’ancien le restent');
        const plusTard = joueurs.map(j => (j.playerName === 'Libre Avant' ? { ...j, points: 45 } : j.playerName === 'Nick Suzuki' ? { ...j, points: 40 } : j));
        assert.equal(computeTeamSeasonScores(p, plusTard).find(t => t.teamName === 'A').score, avant + 3);
    });

    test('la limite de la saison, l’option fermée, les points illisibles', () => {
        const p = cumulatif(1);
        assert.equal(agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', contexte: ctx() }).ok, true);
        const trop = agents.ajouterAgentLibre(p, 'A', { joueur: RELEVE[6], retrait: 'Lane Hutson', contexte: ctx() });
        assert.deepEqual([trop.code, trop.raison], [409, 'limite']);
        assert.equal(agents.ajouterAgentLibre(cumulatif(0), 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', contexte: ctx() }).code, 400);
        assert.equal(agents.ajouterAgentLibre(cumulatif(5), 'A', { joueur: RELEVE[5], retrait: 'Nick Suzuki', contexte: contexte() }).code, 503);
    });

    test('pas de liste IR', () => {
        const r = agents.ajouterAgentLibre(cumulatif(5), 'A', { joueur: RELEVE[5], retrait: 'Blessé Long', versIR: true, contexte: ctx() });
        assert.equal(r.code, 409);
    });
});

describe('routes', () => {
    const { monterRoutes } = require('../fixtures/routeHarness.js');
    const routesH2H = require('../../routes/h2h.js');
    const dates = require('../../lib/dates.js');
    const ALICE = { username: 'alice', userId: 'alice' };

    function harnais(ctxExtra = {}) {
        const p = pool();
        p.h2hData = { currentWeek: 1, matchups: [] };
        return monterRoutes([routesH2H], {
            pools: { Duels: p },
            ctxExtra: {
                matchsDuJour: async () => [],
                statsJoueurs: async () => RELEVE,
                rapportBlesses: async () => BLESSES,
                ...ctxExtra
            }
        });
    }

    test('ajouter : l’agent libre entre, le joueur libéré perd ses propositions d’échange', async () => {
        const h = harnais();
        const offre = await h.db.createTradeInTx(null, 'Duels', { fromTeam: 'B', toTeam: 'A', offering: [{ name: 'Joueur B', type: 'offensive' }], receiving: [{ name: 'Nick Suzuki', type: 'offensive' }] });
        const autre = await h.db.createTradeInTx(null, 'Duels', { fromTeam: 'B', toTeam: 'A', offering: [{ name: 'Joueur B', type: 'offensive' }], receiving: [{ name: 'Lane Hutson', type: 'defensive' }] });
        const res = await h.appeler('POST', '/h2h/agents-libres/ajouter', {
            auth: ALICE, body: { poolName: 'Duels', ajout: 'Libre Avant', retrait: 'Nick Suzuki' }
        });
        assert.equal(res.statusCode, 200, JSON.stringify(res.body));
        assert.match(res.body.message, /Libre Avant se joint à ton équipe\. Nick Suzuki est libéré\./);
        const apres = h.lirePool('Duels').teams.A;
        assert.deepEqual(apres.offensive, ['Libre Avant', 'Blessé Long']);
        assert.equal(apres.lineupChanges[0].date, dates.journeeLocale());
        assert.equal(h.etat.trades.find(t => t.id === offre).status, 'cancelled', 'Suzuki n’est plus à A');
        assert.equal(h.etat.trades.find(t => t.id === autre).status, 'pending');
        assert.equal(res.body.echangesAnnules, 1);
    });

    test('refus : agent libre inconnu, pris, ou matchs du jour illisibles', async () => {
        const h = harnais();
        const inconnu = await h.appeler('POST', '/h2h/agents-libres/ajouter', { auth: ALICE, body: { poolName: 'Duels', ajout: 'Personne', retrait: 'Nick Suzuki' } });
        assert.equal(inconnu.statusCode, 404);
        const pris = await h.appeler('POST', '/h2h/agents-libres/ajouter', { auth: ALICE, body: { poolName: 'Duels', ajout: 'Joueur B', retrait: 'Nick Suzuki' } });
        assert.equal(pris.statusCode, 409);
        const muet = harnais({ matchsDuJour: async () => { throw new Error('LNH'); } });
        const res = await muet.appeler('POST', '/h2h/agents-libres/ajouter', { auth: ALICE, body: { poolName: 'Duels', ajout: 'Libre Avant', retrait: 'Nick Suzuki' } });
        assert.equal(res.statusCode, 503);
    });

    test('cumulatif : ouvert par l’option, refusé sans elle', async () => {
        const corps = { auth: ALICE, body: { poolName: 'Cumul', ajout: 'Libre Avant', retrait: 'Nick Suzuki' } };
        const sansBanc = () => { const p = pool(); Object.values(p.teams).forEach(e => { e.bench = []; }); return p; };
        const monter = agentsLibres => monterRoutes([routesH2H], {
            pools: { Cumul: { ...sansBanc(), poolMode: 'cumulative', agentsLibres } },
            ctxExtra: { matchsDuJour: async () => [], statsJoueurs: async () => RELEVE, rapportBlesses: async () => BLESSES,
                relevesSaison: async () => ({ players: RELEVE.map(l => ({ ...l, points: 10 })), teams: [] }) }
        });
        const ouvert = monter({ max: 5 });
        const res = await ouvert.appeler('POST', '/h2h/agents-libres/ajouter', corps);
        assert.equal(res.statusCode, 200, JSON.stringify(res.body));
        assert.deepEqual([ouvert.lirePool('Cumul').teams.A.ajouts, ouvert.lirePool('Cumul').teams.A.ajustement], [1, 0]);
        assert.equal((await monter(null).appeler('POST', '/h2h/agents-libres/ajouter', corps)).statusCode, 400);
    });

    test('liste IR : un blessé y va, se réactive, se libère', async () => {
        const h = harnais();
        const ir = await h.appeler('POST', '/h2h/agents-libres/ajouter', {
            auth: ALICE, body: { poolName: 'Duels', ajout: 'Libre Avant', retrait: 'Blessé Long', versIR: true }
        });
        assert.equal(ir.statusCode, 200, JSON.stringify(ir.body));
        assert.deepEqual(h.lirePool('Duels').teams.A.ir.map(x => x.nom), ['Blessé Long']);
        const libere = await h.appeler('POST', '/h2h/ir/liberer', { auth: ALICE, body: { poolName: 'Duels', joueur: 'Blessé Long' } });
        assert.equal(libere.statusCode, 200, JSON.stringify(libere.body));
        assert.deepEqual(h.lirePool('Duels').teams.A.ir, []);
    });

    test('banc : sans match commencé, le changement compte dès aujourd’hui', async () => {
        const h = harnais();
        const res = await h.appeler('POST', '/h2h/lineup/swap', { auth: ALICE, body: { poolName: 'Duels', entre: 'Cole Caufield', sort: 'Nick Suzuki' } });
        assert.equal(res.statusCode, 200, JSON.stringify(res.body));
        assert.match(res.body.message, /dès aujourd'hui/);
        assert.equal(h.lirePool('Duels').teams.A.lineupChanges[0].date, dates.journeeLocale());
    });
});
