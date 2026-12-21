'use strict';

/**
 * La valeur au pool de la fiche du joueur (lib/detention.js) : moyenne de
 * FPts par match, rang au poste, pourcentage des pools qui l'ont.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../lib/detention.js');
const { checkIfDraftComplete } = require('../../lib/draft.js');
const { cle } = require('../../lib/choixAuto.js');

/** Un relevé : `n` joueurs du poste, du meilleur (moyenne haute) au moins bon. */
function releve({ attaquants = 40, defenseurs = 20, gardiens = 8, matchs = 30, pas = 0.05 } = {}) {
    const joueurs = [];
    let id = 1;
    const ajouter = (position, n, haut) => {
        for (let i = 0; i < n; i++) {
            const moyenne = haut - i * pas;
            joueurs.push({ playerId: id, playerName: `Joueur ${id}`, position, fpts: moyenne * matchs, fptsMatchs: matchs });
            id++;
        }
    };
    ajouter('C', attaquants, 5);
    ajouter('D', defenseurs, 4);
    ajouter('G', gardiens, 5.5);
    return joueurs;
}

describe('rangAuPoste', () => {
    test('la vraie moyenne, classée parmi son poste seulement', () => {
        const joueurs = releve();
        const r = D.rangAuPoste(joueurs, 3);
        assert.equal(r.groupe, 'F');
        assert.equal(r.libelle, 'attaquants');
        assert.equal(r.rang, 3);
        assert.equal(r.sur, 40);
        assert.ok(Math.abs(r.moyenne - 4.9) < 1e-9);
        const d = D.rangAuPoste(joueurs, 41);
        assert.equal(d.libelle, 'défenseurs');
        assert.equal(d.rang, 1);
        assert.equal(D.rangAuPoste(joueurs, 61).libelle, 'gardiens');
    });

    test('trop peu de matchs : pas de rang, le seuil est donné', () => {
        const joueurs = releve();
        joueurs.push({ playerId: 999, playerName: 'Recrue', position: 'L', fpts: 14, fptsMatchs: 2 });
        const r = D.rangAuPoste(joueurs, 999);
        assert.equal(r.rang, null);
        assert.equal(r.seuil, 8, 'le quart de 30 matchs, arrondi vers le haut');
        assert.equal(r.moyenne, 7);
        assert.equal(D.rangAuPoste(joueurs, 1).rang, 1, 'il ne passe pas devant les autres');
    });

    test('égalité signalée, relevé sans moyennes = null', () => {
        const joueurs = releve();
        joueurs[1].fpts = joueurs[0].fpts;
        const r = D.rangAuPoste(joueurs, 2);
        assert.equal(r.rang, 1);
        assert.equal(r.egalite, true);
        const vieux = joueurs.map(({ fpts: _f, fptsMatchs: _m, ...p }) => p);
        assert.equal(D.rangAuPoste(vieux, 2), null);
        assert.equal(D.rangAuPoste(joueurs, 12345), null);
    });
});

describe('rangAuPoste, recrues', () => {
    test('une recrue se classe parmi les recrues patineurs (attaquants et défenseurs)', () => {
        const joueurs = releve();
        for (const id of [5, 20, 45]) joueurs.find(p => p.playerId === id).isRookie = true;
        const r = D.rangAuPoste(joueurs, 20);
        assert.equal(r.recrue, true);
        assert.equal(r.libelle, 'recrues');
        assert.equal(r.sur, 3);
        assert.equal(r.rang, 2, 'derrière la recrue 5, devant le défenseur 45');
        assert.equal(D.rangAuPoste(joueurs, 3).libelle, 'attaquants', 'les autres gardent leur poste');
    });

    test('seule recrue de sa famille : rang à son poste', () => {
        const joueurs = releve();
        joueurs.find(p => p.playerId === 61).isRookie = true;
        joueurs.find(p => p.playerId === 5).isRookie = true;
        const g = D.rangAuPoste(joueurs, 61);
        assert.equal(g.recrue, false);
        assert.equal(g.libelle, 'gardiens');
    });
});

describe('pourcentagesDetenus', () => {
    test('le même % que la fiche, pour chaque joueur, d’un coup', () => {
        const joueurs = releve();
        const resume = { pools: 3, formats: [{ equipes: 10, F: 6, D: 4, G: 1, R: 1, banc: 0 }], detenus: { 3: 3, 41: 1 } };
        const tous = D.pourcentagesDetenus(joueurs, resume);
        assert.equal(tous.size, joueurs.length);
        for (const id of [1, 3, 30, 41, 61]) assert.equal(tous.get(String(id)), D.pourcentageDetenu(joueurs, id, resume).pct);
        assert.equal(D.pourcentagesDetenus(joueurs.map(({ fpts: _f, fptsMatchs: _m, ...p }) => p), resume).size, 0);
    });
});

describe('pourcentageDetenu', () => {
    const format = { equipes: 10, F: 2, D: 1, G: 1, R: 0, banc: 0 };

    test('sans pool, le modèle seul : un vedette pris, un réserviste non', () => {
        // Le pool ordinaire : 10 équipes × 6 attaquants = 60 places.
        const joueurs = releve({ attaquants: 100 });
        const haut = D.pourcentageDetenu(joueurs, 1, null);
        const bas = D.pourcentageDetenu(joueurs, 95, null);
        assert.equal(haut.pools, 0);
        assert.ok(haut.pct >= 95, `vedette ${haut.pct}`);
        assert.ok(bas.pct <= 5, `réserviste ${bas.pct}`);
    });

    test('le vrai compte se mêle au modèle comme POIDS_MODELE pools', () => {
        const joueurs = releve();
        const resume = { pools: 8, formats: Array(8).fill(format), detenus: { 1: 8, 18: 8 } };
        const vedette = D.pourcentageDetenu(joueurs, 1, resume);
        assert.equal(vedette.pris, 8);
        assert.ok(vedette.pct >= 98);
        // Le 18e attaquant : 20 places, le modèle le donne à peu près à moitié…
        const milieu = D.pourcentageDetenu(joueurs, 18, resume);
        const attendu = Math.round(100 * (8 + D.POIDS_MODELE * milieu.modele) / (8 + D.POIDS_MODELE));
        assert.equal(milieu.pct, attendu);
        // … et sans aucun pool qui l'a, il descend.
        const oublie = D.pourcentageDetenu(joueurs, 18, { ...resume, detenus: {} });
        assert.ok(oublie.pct < milieu.pct);
        assert.equal(oublie.pris, 0);
    });

    test('le banc se partage entre les postes, une recrue a aussi sa place de recrue', () => {
        const joueurs = releve();
        const sansBanc = D.pourcentageDetenu(joueurs, 25, { pools: 1, formats: [format], detenus: {} });
        const avecBanc = D.pourcentageDetenu(joueurs, 25, { pools: 1, formats: [{ ...format, banc: 3 }], detenus: {} });
        assert.ok(avecBanc.modele > sansBanc.modele);
        joueurs[34].isRookie = true;
        const recrue = D.pourcentageDetenu(joueurs, 35, { pools: 1, formats: [{ ...format, R: 1 }], detenus: {} });
        const pasRecrue = D.pourcentageDetenu(joueurs, 36, { pools: 1, formats: [{ ...format, R: 1 }], detenus: {} });
        assert.ok(recrue.modele > 0.9, 'meilleure recrue, 10 places de recrue');
        assert.ok(pasRecrue.modele < 0.1);
    });

    test('deux matchs brillants ne valent pas une saison', () => {
        // Un écart réaliste : de 5 à 1,1 FPts par match chez les attaquants.
        const joueurs = releve({ pas: 0.1 });
        joueurs.push({ playerId: 999, playerName: 'Éclair', position: 'C', fpts: 16, fptsMatchs: 2 });
        // 2 équipes × 2 attaquants : 4 places. Sans lissage, il serait 1er.
        const petit = { pools: 1, formats: [{ ...format, equipes: 2 }], detenus: {} };
        const eclair = D.pourcentageDetenu(joueurs, 999, petit);
        assert.ok(eclair.modele < 0.5, `modèle ${eclair.modele}`);
        assert.ok(D.pourcentageDetenu(joueurs, 1, petit).modele > 0.95);
    });

    test('pris ne dépasse jamais le nombre de pools', () => {
        const r = D.pourcentageDetenu(releve(), 1, { pools: 2, formats: [format], detenus: { 1: 5 } });
        assert.equal(r.pris, 2);
        assert.ok(r.pct <= 100);
    });
});

describe('resumerPools', () => {
    const equipe = (membre, alignement) => ({
        members: [membre], offensive: alignement.F || [], defensive: alignement.D || [],
        goalie: alignement.G || [], rookie: alignement.R || [], teams: [], bench: alignement.banc || [], ir: alignement.ir || []
    });
    const config = { numOffensive: 1, numDefensive: 1, numGoalies: 1, numRookies: 1, numTeams: 0, numBench: 1 };
    const joueurs = [
        { playerId: 1, playerName: 'Mitch Marner' }, { playerId: 2, playerName: 'Cale Makar' },
        { playerId: 3, playerName: 'Igor Shesterkin' }, { playerId: 4, playerName: 'Macklin Celebrini' },
        { playerId: 5, playerName: 'Connor McDavid' }, { playerId: 6, playerName: 'Quinn Hughes' }
    ];
    const complet = (extra = {}) => ({
        poolMode: 'cumulative', saisonRepechage: 20262027, config,
        teams: {
            A: equipe('a', { F: ['Mitchell Marner'], D: ['Cale Makar'], G: ['Igor Shesterkin'], R: ['Macklin Celebrini'], ir: [{ nom: 'Connor McDavid' }] }),
            B: equipe('b', { F: [{ skaterFullName: 'Connor McDavid' }], D: ['Quinn Hughes'], G: ['Juuse Saros'], R: ['Ivan Demidov'] }),
            vide: { members: [], offensive: [], defensive: [], goalie: [], rookie: [] }
        },
        ...extra
    });
    const options = { saison: '20262027', complet: checkIfDraftComplete, cle };

    test('compte chaque joueur une fois par pool, alias et liste des blessés compris', () => {
        const r = D.resumerPools({ un: complet(), deux: complet() }, joueurs, options);
        assert.equal(r.pools, 2);
        assert.deepEqual(r.formats[0], { equipes: 2, F: 1, D: 1, G: 1, R: 1, banc: 0 });
        assert.equal(r.detenus['1'], 2, 'Mitchell Marner = Mitch Marner');
        assert.equal(r.detenus['5'], 2, 'McDavid, sur l IR d une équipe et dans l autre : une fois par pool');
        assert.equal(r.detenus['4'], 2);
        assert.equal(Object.keys(r.detenus).length, 6);
    });

    test('ne compte ni un repêchage en cours, ni une autre saison, ni un pool sans saison, ni un pool solo', () => {
        const enCours = complet();
        enCours.teams.B.goalie = [];
        const solo = complet();
        delete solo.teams.B;
        const sansSaison = complet();
        delete sansSaison.saisonRepechage;
        const r = D.resumerPools({
            enCours, solo, sansSaison,
            vieux: complet({ saisonRepechage: 20252026 }),
            instantane: { ...complet({ season: '20262027' }), saisonRepechage: undefined }
        }, joueurs, options);
        assert.equal(r.pools, 1, 'seul le repêchage instantané de la saison compte');
    });

    test('le banc du tête-à-tête entre dans le format', () => {
        const h2h = complet({ poolMode: 'head-to-head' });
        h2h.teams.A.bench = ['Joueur X'];
        h2h.teams.B.bench = [{ nom: 'Cale Makar', categorie: 'defensive' }];
        h2h.teams.B.defensive = ['Joueur Y'];
        const r = D.resumerPools({ h2h }, joueurs, options);
        assert.equal(r.pools, 1);
        assert.equal(r.formats[0].banc, 1);
        assert.equal(r.detenus['2'], 1, 'Makar, partant chez A et au banc chez B : une fois');
    });
});

test('chancePris descend avec le rang', () => {
    assert.ok(D.chancePris(1, 20) > 0.95);
    assert.ok(Math.abs(D.chancePris(20, 20) - 0.5) < 0.1);
    assert.ok(D.chancePris(40, 20) < 0.05);
    assert.equal(D.chancePris(1, 0), 0);
});
