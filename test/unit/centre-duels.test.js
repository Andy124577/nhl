/**
 * Le centre des duels du classement (classement.js) : une semaine close se lit
 * dans son résultat figé, joueur par joueur.
 */

'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { statsSelonBareme } = require('../../lib/scoring.js');

const { chargerFonctions } = require('../fixtures/helpers.js');

const allPoolsData = {
    Ligue: {
        teams: {
            'Équipe 2': { members: ['bruno'] },
            '<b>Rouge</b>': { members: ['alice'] }
        },
        h2hData: { currentWeek: 4, matchups: [[], [], [], [], []], standings: {} }
    }
};

function charger(extra = {}) {
    return chargerFonctions('classement.js', [
        'getDisplayName', 'escapeHtmlText', 'escapeAttr', 'fmtH2HPts',
        'h2hBornesSemaines', 'buildMatchupCardHTML',
        'H2H_POSTES', 'nomCourtJoueur', 'photoJoueurHTML', 'h2hCelluleJoueur', 'h2hPtsCelluleHTML', 'h2hMoyenneTexte', 'h2hRangeesFaceAFace',
        'H2H_SERIE_LABEL', 'cleDuel', 'h2hCoteCourt', 'h2hVignetteLignesHTML', 'h2hBandeauDuelsHTML', 'myTeamIn', 'seriesParEquipe'
    ], {
        allPoolsData,
        getTeamLogoHTML: () => '',
        initialsFromName: n => String(n).slice(0, 2),
        clubDuJoueur: j => j.teamAbbrev || null,
        getCurrentPlayerStats: () => null,
        getMatchingImage: () => null,
        clubShotStyle: () => '',
        h2hCotesSemaine: null,
        window: { FZSeries: require('../../lib/series.js') },
        localStorage: { getItem: () => 'alice' },
        ...extra
    });
}

describe('carte de duel', () => {
    const duel = (extra) => ({ team1: 'Équipe 2', team2: '<b>Rouge</b>', team1Points: 55.1, team2Points: 54.8, ...extra });

    test('chaque joueur : ses FPts seulement, et sa fiche au toucher', () => {
        const { buildMatchupCardHTML } = charger();
        const html = buildMatchupCardHTML(duel({
            team1Players: [{ name: 'Alex A', position: 'S', categorie: 'offensive', playerId: 8478402, matchs: 3, goals: 2, assists: 1, fantasyPoints: 14 }],
            team2Players: [{ name: 'Gus G', position: 'G', categorie: 'goalie', matchs: 2, wins: 1, fantasyPoints: 12 }]
        }), 'Ligue', false);

        assert.match(html, /data-roule>14<\/span><small> FPts<\/small><\/span>\s*<\/div>/, 'rien sous les FPts');
        assert.doesNotMatch(html, /fa-statsl|> PJ</, 'andy : plus de PJ, B, A');
        assert.match(html, /data-fiche-nom="Alex A" data-fiche-id="8478402"/);
        assert.match(html, /data-fiche-nom="Gus G" data-fiche-id=""\s*data-fiche-gardien/);
        assert.match(html, /role="button" tabindex="0"/);
    });

    test('une semaine figée montre ses meilleurs pointeurs et le dit', () => {
        const { buildMatchupCardHTML } = charger();
        const html = buildMatchupCardHTML(duel({
            team1Top: [{ name: 'Nikita Kucherov', fantasyPoints: 22, matchs: 3 }],
            team2Top: [{ name: 'Leon Draisaitl', fantasyPoints: 21.9, matchs: 3 }]
        }), 'Ligue', false);

        assert.match(html, /Nikita Kucherov/);
        assert.match(html, /data-roule>22<\/span><small> FPts/);
        assert.match(html, /Résultat final/);
        assert.doesNotMatch(html, /undefined/);
    });

    test('une semaine en cours garde l’alignement entier, sans la mention', () => {
        const { buildMatchupCardHTML } = charger();
        const html = buildMatchupCardHTML(duel({
            team1Players: [{ name: 'A', position: 'C', goals: 1, assists: 2, fantasyPoints: 5 }],
            team2Players: [{ name: 'G', position: 'G', wins: 1, saves: 30, shutouts: 0, fantasyPoints: 4 }]
        }), 'Ligue', false);

        // Les points sous le nom, plus de buts ni d'aides.
        assert.match(html, /data-roule>5<\/span><small> FPts<\/small>/);
        assert.match(html, /data-roule>4<\/span><small> FPts<\/small>/);
        assert.doesNotMatch(html, /B · |arr\./);
        assert.doesNotMatch(html, /Résultat final/);
    });

    test('face à face : mon équipe à gauche, les joueurs appariés par poste', () => {
        const { buildMatchupCardHTML } = charger();
        const html = buildMatchupCardHTML(duel({
            team1Players: [
                { name: 'Nick Suzuki', categorie: 'offensive', teamAbbrev: 'MTL', goals: 1, assists: 1, fantasyPoints: 8, enDirect: 3 },
                { name: 'Lane Hutson', categorie: 'defensive', teamAbbrev: 'MTL', goals: 0, assists: 2, fantasyPoints: 4 }
            ],
            team2Players: [
                { name: 'Cale Makar', categorie: 'defensive', teamAbbrev: 'COL', goals: 1, assists: 0, fantasyPoints: 5 },
                { name: 'Nathan MacKinnon', categorie: 'offensive', teamAbbrev: 'COL', goals: 2, assists: 0, fantasyPoints: 7 }
            ]
        }), 'Ligue', true);

        // alice (team2, « <b>Rouge</b> ») est à gauche : son pointage vient en premier.
        assert.ok(html.indexOf('54,8') < html.indexOf('55,1'), 'mon équipe est à gauche');
        const rangees = html.split('class="fa-rangee"').slice(1);
        assert.equal(rangees.length, 2);
        assert.match(rangees[0], /N\. MacKinnon[\s\S]*N\. Suzuki/);
        assert.match(html, /class="fa-groupe is-att"[^>]*>Attaquants<[\s\S]*class="fa-groupe is-def"[^>]*>Défenseurs</, 'une rangée-titre par poste');
        assert.doesNotMatch(html, /fa-poste|Gardiens/, 'pas de sigle au centre, pas de titre pour un poste vide');
        assert.match(rangees[1], /C\. Makar[\s\S]*L\. Hutson/);
        assert.doesNotMatch(html, /fa-direct/, "andy : plus de « ● +X » dans les rangées");
        assert.doesNotMatch(html, /fa-club/, 'andy : plus de logo de club à côté du nom');
        assert.match(html, /class="fa-badge" src="teams\/MTL\.png"/, 'le logo du club en coin de photo');
        assert.match(html, /class="fz-photo fz-shot fa-photo"/, 'la photo du joueur à côté de son nom');
        assert.match(html, /&lt;b&gt;Rouge&lt;\/b&gt;/, 'le nom saisi reste échappé');
    });

    test('un nom à un seul mot reste entier', () => {
        const { nomCourtJoueur } = charger();
        assert.equal(nomCourtJoueur('Nick Suzuki'), 'N. Suzuki');
        assert.equal(nomCourtJoueur('Pierre-Luc Dubois'), 'P. Dubois');
        assert.equal(nomCourtJoueur('Canadiens'), 'Canadiens');
    });
});

test('les bornes de navigation suivent le calendrier du pool', () => {
    const { h2hBornesSemaines } = charger();
    assert.deepEqual({ ...h2hBornesSemaines('Ligue') }, { enCours: 4, total: 5, terminee: false });
    assert.deepEqual({ ...h2hBornesSemaines('Inconnu') }, { enCours: 1, total: 1, terminee: false });

    const finie = charger({ allPoolsData: { Ligue: { teams: {}, h2hData: { currentWeek: 6, seasonWeeks: 5, matchups: [[], [], [], [], []] } } } });
    assert.deepEqual({ ...finie.h2hBornesSemaines('Ligue') }, { enCours: 5, total: 5, terminee: true }, 'après la dernière semaine, on reste sur elle');
});

describe('bandeau de tous les duels', () => {
    const duels = [
        { team1: 'Équipe 2', team2: '<b>Rouge</b>', team1Points: 10, team2Points: 12.5, serie: 'demi' },
        { team1: 'Autre', team2: 'Encore', team1Points: 0, team2Points: 3, serie: 'consolation' }
    ];

    test('une vignette par duel, mon équipe en haut du mien, celle qui est ouverte marquée', () => {
        const { h2hBandeauDuelsHTML } = charger();
        const html = h2hBandeauDuelsHTML(duels, 'Autre|Encore', 'Ligue');
        assert.equal((html.match(/class="fb-duel"/g) || []).length, 2);
        assert.match(html, /data-duel="Autre\|Encore" aria-pressed="true"/);
        assert.ok(html.indexOf('&lt;b&gt;Rouge') < html.indexOf('>bruno<') || html.indexOf('&lt;b&gt;Rouge') < html.indexOf('Équipe 2</span>'), 'mon équipe d’abord');
        assert.match(html, /is-devant[\s\S]*12,5/);
        assert.equal((html.match(/fb-serie/g) || []).length, 1, 'la demi-finale se dit, la consolation non');
    });

    test('un seul duel : pas de bandeau', () => {
        const { h2hBandeauDuelsHTML } = charger();
        assert.equal(h2hBandeauDuelsHTML(duels.slice(0, 1), 'x', 'Ligue'), '');
    });
});

test('la colonne « Séries » : absente sans séries, les qualifiés une fois lancées', () => {
    const { seriesParEquipe } = charger();
    const teams = Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map(n => [n, { members: [n] }]));
    const h2hData = { currentWeek: 1, seasonWeeks: 8, matchups: [], standings: {}, matchupHistory: [] };
    assert.equal(seriesParEquipe({ series: false, teams, h2hData }), null);
    assert.equal(seriesParEquipe({ series: true, teams, h2hData }).A.texte, '–', 'aucune semaine close');
    const lancees = seriesParEquipe({ series: true, teams, h2hData: { ...h2hData, series: { tetes: ['A', 'B', 'C', 'D'], champion: 'B' } } });
    assert.deepEqual([lancees.A.texte, lancees.B.texte, lancees.E.texte], ['✓', 'Champion', '–']);
});

describe('estimation avant le début de la période', () => {
    const D = require('../../lib/duelAccueil.js');
    const stats = {
        'Nick Suzuki': { playerId: 1, teamAbbrev: 'MTL', position: 'C', gamesPlayed: 30, goals: 12, assists: 20 },
        'Cale Makar': { playerId: 2, teamAbbrev: 'COL', position: 'D', gamesPlayed: 30, goals: 8, assists: 25 },
        'Blessé Out': { playerId: 3, teamAbbrev: 'MTL', position: 'C', gamesPlayed: 30, goals: 10, assists: 10 },
        // Ses droits sont à Montréal, mais il joue au junior : hors des 32 effectifs.
        'Espoir Junior': { playerId: 4, teamAbbrev: 'MTL', position: 'C', gamesPlayed: 0, goals: 0, assists: 0, horsLNH: true },
        'Cédé Laval': { playerId: 5, teamAbbrev: 'MTL', position: 'L', gamesPlayed: 12, goals: 3, assists: 4, fpts: 30, fptsMatchs: 12, horsLNH: true }
    };
    function chargerEstimation(extra = {}) {
        return chargerFonctions('classement.js', [
            'h2hJourUTC', 'h2hJourPlus', 'h2hPeriodeAVenir', 'h2hProjectionJoueur'
        ], {
            window: { FZDuelAccueil: D },
            statsSelonBareme, h2hBaremePool: () => 'complet',
            getCurrentPlayerStats: nom => stats[nom] || null,
            getPlayerInjury: nom => (nom === 'Blessé Out' ? { status: 'Out' } : null),
            jourEstISO: () => '2026-12-21',
            h2hPeriod: 'week',
            ...extra
        });
    }
    const jours = [
        { date: '2026-12-28', games: [{ away: { abbrev: 'MTL' }, home: { abbrev: 'TOR' } }, { away: { abbrev: 'COL' }, home: { abbrev: 'DAL' }, state: 'PPD' }] },
        { date: '2026-12-29', games: [{ awayTeam: { abbrev: 'BOS' }, homeTeam: { abbrev: 'MTL' } }] },
        { date: '2027-01-04', games: [{ away: { abbrev: 'MTL' }, home: { abbrev: 'COL' } }] }
    ];

    test('une semaine à venir, ou un jour qui vient, se projette ; pas une période commencée', () => {
        const semaine = chargerEstimation();
        assert.deepEqual({ ...semaine.h2hPeriodeAVenir({ weekStart: '2026-12-28', weekEnd: '2027-01-04', weekStatus: 'upcoming', today: '2026-12-21' }) },
            { debut: '2026-12-28', fin: '2027-01-04' });
        assert.equal(semaine.h2hPeriodeAVenir({ weekStart: '2026-12-21', weekEnd: '2026-12-28', weekStatus: 'ongoing', today: '2026-12-21' }), null);
        const jour = chargerEstimation({ h2hPeriod: 'today' });
        assert.deepEqual({ ...jour.h2hPeriodeAVenir({ date: '2026-12-23', today: '2026-12-21' }) }, { debut: '2026-12-23', fin: '2026-12-24' });
        assert.equal(jour.h2hPeriodeAVenir({ date: '2026-12-21', today: '2026-12-21' }), null, "aujourd'hui garde ses vrais points");
    });

    test('les matchs de chaque club se listent sur la période, sans les reportés', () => {
        const parClub = D.matchsDesClubs(jours, { debut: '2026-12-28', fin: '2027-01-04' });
        assert.deepEqual(Object.fromEntries(Object.entries(parClub).map(([c, l]) => [c, l.length])), { MTL: 2, TOR: 1, BOS: 1 });
        assert.deepEqual(parClub.MTL.map(m => [m.date, m.adv, m.domicile, m.veille]),
            [['2026-12-28', 'TOR', false, false], ['2026-12-29', 'BOS', true, true]], 'le 29 est le 2e soir d’un programme double');
        assert.deepEqual(Object.keys(D.matchsDesClubs(jours, { debut: '2026-12-29', fin: '2026-12-30' })).sort(), ['BOS', 'MTL']);
    });

    test('estimation = son rythme sur chaque match de son club ; un blessé absent ne compte pas', () => {
        const { h2hProjectionJoueur } = chargerEstimation();
        const matchs = D.matchsDesClubs(jours, { debut: '2026-12-28', fin: '2027-01-04' });
        const suzuki = h2hProjectionJoueur({ name: 'Nick Suzuki' }, matchs, new Map());
        assert.equal(suzuki.matchsPrevus, 2);
        assert.ok(Math.abs(suzuki.proj - 2 * D.rythmeJoueur(stats['Nick Suzuki']).moyenne) < 1e-9);
        assert.equal(suzuki.parMatch, null, 'sans relevé de FPts, pas de moyenne affichée');
        const makar = h2hProjectionJoueur({ name: 'Cale Makar' }, matchs, new Map());
        assert.deepEqual([makar.proj, makar.matchsPrevus], [0, 0], 'son club ne joue pas');
        assert.equal(h2hProjectionJoueur({ name: 'Blessé Out' }, matchs, new Map()).proj, 0);
        const inconnu = h2hProjectionJoueur({ name: 'Inconnu', teamAbbrev: 'MTL' }, matchs, new Map());
        assert.deepEqual([inconnu.proj, inconnu.matchsPrevus, inconnu.horsLNH], [0, 0, true], 'absent du relevé : pas de matchs prêtés');
    });

    test('hors des effectifs de la LNH (junior, Ligue américaine) : aucune estimation, même si son club joue', () => {
        const { h2hProjectionJoueur } = chargerEstimation();
        const matchs = D.matchsDesClubs(jours, { debut: '2026-12-28', fin: '2027-01-04' });
        for (const nom of ['Espoir Junior', 'Cédé Laval']) {
            const j = h2hProjectionJoueur({ name: nom }, matchs, new Map());
            assert.deepEqual([j.proj, j.matchsPrevus, j.parMatch, j.horsLNH], [0, 0, null, true], nom);
        }
        const e = D.estimerMatchs(stats['Cédé Laval'], matchs.MTL);
        assert.deepEqual([e.proj, e.matchs, e.compte, e.horsLNH], [0, 0, 0, true]);
    });

    test('avec le relevé de FPts : la vraie moyenne s’affiche et porte l’estimation', () => {
        const { h2hProjectionJoueur } = chargerEstimation({
            getCurrentPlayerStats: () => ({ playerId: 9, teamAbbrev: 'MTL', position: 'C', gamesPlayed: 30, fpts: 96, fptsMatchs: 30 })
        });
        const matchs = D.matchsDesClubs(jours, { debut: '2026-12-28', fin: '2027-01-04' });
        const j = h2hProjectionJoueur({ name: 'Quelqu’un' }, matchs, new Map());
        assert.equal(j.parMatch, 3.2);
        // 3,2 par match, à peine tiré vers la moyenne des attaquants (4 matchs de poids).
        assert.ok(Math.abs(j.proj - 2 * (30 * 3.2 + 4 * 2.6) / 34) < 1e-9);
    });

    test('la carte montre l’estimation à la place des zéros, et le total estimé', () => {
        const { buildMatchupCardHTML } = charger();
        const html = buildMatchupCardHTML({
            team1: 'Équipe 2', team2: '<b>Rouge</b>', team1Points: 0, team2Points: 0, team1Proj: 61.2, team2Proj: 58.4,
            team1Players: [{ name: 'Nick Suzuki', categorie: 'offensive', fantasyPoints: 0, proj: 8.44, matchsPrevus: 3, parMatch: 2.81 }],
            team2Players: [{ name: 'Cale Makar', categorie: 'defensive', fantasyPoints: 0, proj: 0, matchsPrevus: 0 },
                { name: 'Espoir Junior', categorie: 'rookie', fantasyPoints: 0, proj: 0, matchsPrevus: 0, horsLNH: true }]
        }, 'Ligue', false);
        assert.match(html, /8,4<small> proj\.<\/small><small class="fa-moy">2,8 \/ match<\/small>/);
        assert.match(html, /<span class="fa-pts is-proj is-repos" data-val="0" title="Pas de match">–<\/span>/);
        assert.doesNotMatch(html, /aucun match/);
        assert.match(html, /–<small> hors LNH<\/small>/);
        assert.match(html, /class="fa-score is-proj">58,4</);
        assert.match(html, /Estimation : /);
        assert.doesNotMatch(html, /data-roule>0<\/span><small> FPts/);
    });
});
