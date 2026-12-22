'use strict';

/**
 * L'accueil de saison (accueil-season.js) n'a plus deux blocs qui en
 * doublaient d'autres :
 *   - « Matchs du soir » — le Calendrier, juste dessous, donne les mêmes
 *     matchs avec leur état ;
 *   - « Actualités NHL » — le bandeau d'histoires du haut de page les porte
 *     déjà (accueil.js).
 * Le haut de page et le calendrier restent ; l'avant-saison (renderMobileHome,
 * accueil-mobile.js) garde sa disposition. Faute de DOM ici, on lit les
 * fichiers tels que le navigateur les reçoit.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '../..');
const lire = f => fs.readFileSync(path.join(racine, f), 'utf8');
const SAISON = lire('accueil-season.js');

/** Le corps de renderSeasonHome, commentaires retirés : ce qui est rendu. */
function corpsRendu() {
    const debut = SAISON.indexOf('function renderSeasonHome(');
    const fin = SAISON.indexOf('\n}\n', debut);
    return SAISON.slice(debut, fin).split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
}

describe('accueil de saison', () => {
    test('ni « Matchs du soir » ni « Actualités NHL »', () => {
        const rendu = corpsRendu();
        assert.doesNotMatch(rendu, /Actualités NHL/);
        assert.doesNotMatch(rendu, /Matchs du soir|Matchs en direct/);
        assert.doesNotMatch(SAISON, /class="fzs-(scores|news)/);
        assert.doesNotMatch(SAISON, /fzsLoadNews|fzmNewsWrap/);
    });

    test('de haut en bas, comme la maquette « E copie » : position, tuiles, mes vedettes, activité ; matchs, meilleurs, meneurs, classements ; alignements, À lire', () => {
        const rendu = corpsRendu();
        const ordre = ['fzsHeroHTML', 'fzsTuilesHTML', 'fzsJoueursHTML', 'fzsActiviteHTML', 'fzsMatchsHTML', 'fzsMeilleursHTML', 'fzsMeneursHTML', 'fzsClassementHTML', 'fzsAlignementsHTML', 'data-fz-bloc="actualites"']
            .map(cle => rendu.indexOf(cle));
        ordre.forEach((pos, i) => assert.ok(pos >= 0, `bloc ${i} absent`));
        assert.deepEqual([...ordre].sort((x, y) => x - y), ordre, 'les blocs doivent suivre cet ordre');
        // Au téléphone, une seule colonne dans l'ordre de la maquette.
        const css = lire('accueil-season.css');
        const rang = cls => Number(css.match(new RegExp(`\\.fzs \\.${cls} \\{ order: (\\d+); \\}`))[1]);
        const telephone = ['fzs-hero', 'fzs-tuiles', 'fzs-mine', 'fzs-games', 'fzs-top', 'fzs-activity', 'fzs-leaders', 'fzs-ranks', 'fzs-lines', 'fzs-read'].map(rang);
        // Les meneurs juste sous « Activité de la ligue », au téléphone aussi.
        assert.equal(rang('fzs-leaders') - rang('fzs-activity'), 1);
        assert.deepEqual([...telephone].sort((x, y) => x - y), telephone);
        // Les alignements des 32 clubs juste avant À lire.
        assert.equal(rang('fzs-read') - rang('fzs-lines'), 1);
        // Le bandeau d'histoires reste caché : on ne lui prend que son direct.
        assert.match(rendu, /data-fz-bloc="histoires" hidden/);
        assert.doesNotMatch(rendu, /data-fz-bloc="(calendrier|mouvements|meilleurs|surveiller)"/);
        assert.match(lire('accueil.js'), /fetchNhlNews/, 'le bandeau d’histoires lit toujours les actualités');
        assert.doesNotMatch(lire('accueil.js'), /type: 'news', article/);
        assert.match(lire('accueil.js'), /renderHomeNews\(news\)/);
        assert.match(lire('index.html'), /id="fzHomeNewsTitle">À lire</);
    });

    test('le sélecteur d’histoires précède la carte', () => {
        const index = lire('index.html');
        assert.ok(index.indexOf('id="storiesPicker"') < index.indexOf('id="storiesCard"'));
    });

    test('les buts d’une histoire passent par la carte de but du calendrier', () => {
        const accueil = lire('accueil.js');
        assert.match(accueil, /function storyGoalsBlocHTML/);
        assert.match(accueil, /goalCardHTML\(but, equipes\)/);
        assert.match(accueil, /const buts = storyGoalsBlocHTML\(g\);/);
    });

    test('« Joueurs en jeu » a quitté l’accueil ; les joueurs au match à venir y figurent avec leur heure', () => {
        assert.doesNotMatch(SAISON, /Joueurs en jeu|fzs-playing|soiree\.enJeu/);
        assert.match(SAISON, /fzsJoueursAvantMatch/);
        assert.match(SAISON, /gameTimeLabel\(a\.depart\)/);
    });

    test('l’avant-saison garde ses actualités', () => {
        assert.match(lire('accueil-mobile.js'), /id="fzmNewsWrap"/);
    });

    test('les points du soir passent par le barème du pool, jamais par fantasyPointsTonight directement', () => {
        for (const f of ['accueil-season.js', 'accueil-mobile.js']) {
            assert.doesNotMatch(lire(f), /fantasyPointsTonight/, f);
        }
        const dash = lire('accueil-dash.js');
        assert.equal(dash.split('fantasyPointsTonight').length - 1, 1, 'seul fzdPointsCeSoir choisit le barème');
    });
});

describe('les sections de la maquette', () => {
    const { chargerFonctions } = require('../fixtures/helpers.js');
    const AUJ = '2026-10-21';

    test('statut d’un match : en direct avec la période, final, ou l’heure', () => {
        const { fzsStatutMatch } = chargerFonctions('accueil-season.js',
            ['fzsOrdinal', 'FZS_EN_DIRECT', 'FZS_FINI', 'fzsPeriode', 'fzsStatutMatch'], { gameTimeLabel: () => '19 h 00' });
        assert.equal(fzsStatutMatch({ state: 'LIVE', period: 2, periodType: 'REG', clock: { timeRemaining: '12:41' } }), 'En direct · 2e · 12:41');
        assert.equal(fzsStatutMatch({ state: 'CRIT', period: 1, clock: { timeRemaining: '00:00', inIntermission: true } }), 'En direct · Entracte');
        assert.equal(fzsStatutMatch({ state: 'LIVE', period: 4, periodType: 'OT', clock: { timeRemaining: '3:10' } }), 'En direct · Prol. · 3:10');
        assert.equal(fzsStatutMatch({ state: 'FINAL', periodType: 'SO' }), 'Final · TB');
        assert.equal(fzsStatutMatch({ state: 'OFF', periodType: 'REG' }), 'Final');
        assert.equal(fzsStatutMatch({ state: 'FUT', startTimeUTC: '2026-10-21T23:00:00Z' }), 'Ce soir · 19 h 00');
    });

    test('les matchs du jour : le calendrier, mis à jour par les feuilles et le direct ; en direct, à venir, puis finis', () => {
        const g = (id, state, start, extra = {}) => ({ id, state, startTimeUTC: start, away: { abbrev: `A${id}`, score: 0 }, home: { abbrev: `H${id}`, score: 0 }, ...extra });
        const storySlides = [{ type: 'live', game: { id: 2, state: 'LIVE', away: { abbrev: 'A2', score: 3 }, home: { abbrev: 'H2', score: 1 } } }];
        const { fzsMatchsDuJour } = chargerFonctions('accueil-season.js', ['FZS_EN_DIRECT', 'FZS_FINI', 'fzsHierISO', 'fzsMatchsDuJour'], {
            todayISO: () => AUJ, shiftISO: () => '2026-10-20', storySlides,
            calData: { days: [{ date: AUJ, games: [g(1, 'FINAL', '2026-10-21T17:00:00Z'), g(2, 'FUT', '2026-10-21T23:00:00Z'), g(3, 'FUT', '2026-10-22T01:00:00Z'), g(4, 'FUT', '2026-10-21T23:30:00Z')] }] }
        });
        const matchs = fzsMatchsDuJour({ games: [g(1, 'FINAL', undefined, { away: { abbrev: 'A1', score: 2 }, home: { abbrev: 'H1', score: 5 } })] });
        assert.deepEqual(Array.from(matchs, m => m.id), [2, 4, 3, 1]);
        assert.equal(matchs[0].away.score, 3, 'le direct l’emporte sur le calendrier');
        assert.equal(matchs[0].startTimeUTC, '2026-10-21T23:00:00Z', 'l’heure du calendrier reste');
        assert.equal(matchs[3].home.score, 5, 'les feuilles du soir donnent le pointage final');
    });

    test('Tout / Hier / Aujourd’hui : avant midi les matchs d’hier, après midi ceux du soir ; un jour vide cède sa place', () => {
        const avec = heure => chargerFonctions('accueil-season.js', ['FZS_HEURE_EST', 'fzsAvantMidi', 'fzsFiltreDefaut'], {
            Intl: { DateTimeFormat: function () { return { format: () => String(heure) }; } }
        }).fzsFiltreDefaut;
        const un = [{}];
        assert.equal(avec(9)(un, un), 'hier');
        assert.equal(avec(11)(un, un), 'hier');
        assert.equal(avec(12)(un, un), 'auj');
        assert.equal(avec(20)(un, un), 'auj');
        assert.equal(avec(9)(un, []), 'auj', 'pas de match hier : ceux du jour');
        assert.equal(avec(9)(un, null), 'hier', 'hier se charge encore');
        assert.equal(avec(20)([], un), 'hier', 'pas de match ce soir : les résultats d’hier');
    });

    test('mes vedettes : les points d’abord, puis la glace, puis les meilleurs de la saison à venir ; les autres gardent leur ordre', () => {
        const { fzsVedettes } = chargerFonctions('accueil-season.js', ['fzsVedettes']);
        const l = (nom, rang, points, extra = {}) => ({ nom, rang, points, ...extra });
        const noms = liste => Array.from(liste, x => x.nom);
        const lignes = [l('Glace', 0, 0), l('Direct1', 0, 1), l('Tôt', 1, 0, { avenir: true, saison: 10 }), l('Tard', 1, 0, { avenir: true, saison: 40 }), l('Final3', 2, 3), l('Final0', 2, 0)];
        const r = fzsVedettes(lignes);
        assert.deepEqual(noms(r.vedettes), ['Final3', 'Direct1', 'Glace']);
        assert.deepEqual(noms(r.autres), ['Tôt', 'Tard', 'Final0']);
        // Avant les matchs : la saison décide, pas l'heure.
        assert.deepEqual(noms(fzsVedettes(lignes.filter(x => x.avenir)).vedettes), ['Tard', 'Tôt']);
        // À points égaux, celui qui joue encore passe devant.
        assert.deepEqual(noms(fzsVedettes([l('Fini', 2, 1), l('Joue', 0, 1)]).vedettes), ['Joue', 'Fini']);
        assert.deepEqual(noms(fzsVedettes([]).vedettes), []);
    });

    test('nom de famille : tout ce qui suit le prénom', () => {
        const { fzsNomFamille } = chargerFonctions('accueil-season.js', ['fzsNomFamille']);
        assert.equal(fzsNomFamille('James van Riemsdyk'), 'van Riemsdyk');
        assert.equal(fzsNomFamille('Ryan Nugent-Hopkins'), 'Nugent-Hopkins');
        assert.equal(fzsNomFamille('Cher'), 'Cher');
    });

    test('mes vedettes : jamais un absent ; à la mise au jeu, la saison départage ; aucun marqueur caché plus bas', () => {
        const { fzsVedettes } = chargerFonctions('accueil-season.js', ['fzsVedettes']);
        const l = (nom, rang, points, extra = {}) => ({ nom, rang, points, saison: 0, ...extra });
        const noms = liste => Array.from(liste, x => x.nom);
        const zero = [l('Quatrième trio', 0, 0, { saison: 4 }), l('Vedette', 0, 0, { saison: 50 }), l('Blessé', 3, 0, { saison: 90, avenir: true, absent: 'Absent' })];
        assert.deepEqual(noms(fzsVedettes(zero).vedettes), ['Vedette', 'Quatrième trio']);
        assert.deepEqual(noms(fzsVedettes(zero).autres), ['Blessé']);
        const soir = [l('Direct0', 0, 0), l('Plus tard', 1, 0, { avenir: true }), l('F1', 2, 4), l('F2', 2, 3), l('F3', 2, 3), l('F4', 2, 2)];
        assert.deepEqual(noms(fzsVedettes(soir).autres), ['F4', 'Direct0', 'Plus tard']);
    });

    test('la course : chaque équipe à sa place entre le dernier et le premier, et moi en grand', () => {
        const { fzsCourseHTML } = chargerFonctions('accueil-season.js', ['fzsCourseHTML']);
        const t = (teamName, score) => ({ teamName, score });
        const rangs = [t('A', 200), t('B', 195), t('C', 180)];
        assert.match(fzsCourseHTML(rangs, 1), /class="is-moi" style="left:75%"/);
        assert.match(fzsCourseHTML(rangs, 0), /class="is-moi" style="left:100%"/, 'le premier garde sa ligne');
        assert.match(fzsCourseHTML(rangs, 2), /class="is-moi" style="left:0%"/, 'le dernier aussi');
        assert.equal(fzsCourseHTML([t('A', 0), t('B', 0)], 1), '', 'toutes à égalité : pas de division par zéro');
        assert.equal(fzsCourseHTML([t('A', 5)], 0), '');
    });

    test('sous la cible : mon avance, l’équipe qui suit le premier, celle devant le dernier', () => {
        const { fzsVoisineHTML } = chargerFonctions('accueil-season.js', ['fzsPts', 'fzsVoisineHTML'], { escapeHTML: String });
        const t = (teamName, score) => ({ teamName, score });
        const rangs = [t('A', 200), t('B', 195), t('C', 194), t('D', 194)];
        assert.equal(fzsVoisineHTML(rangs, 0), '<small>B te suit</small>');
        assert.equal(fzsVoisineHTML(rangs, 1), '<small>1 pt devant C</small>');
        assert.equal(fzsVoisineHTML(rangs, 2), '<small>À égalité avec D</small>');
        assert.equal(fzsVoisineHTML(rangs, 3), '<small>Derrière C</small>');
    });

    describe('quelle soirée raconter', () => {
        const HIER = 1, AUJOURDHUI = 2;
        const charger = ({ matin = true, calendrier = [{ id: AUJOURDHUI, state: 'FUT', startTimeUTC: '2026-10-22T00:00:00Z', away: { abbrev: 'MTL' }, home: { abbrev: 'TOR' } }], blessures = {} } = {}) =>
            chargerFonctions('accueil-season.js', ['FZS_EN_DIRECT', 'FZS_SANS_FEUILLE', 'fzsPts', 'fzsPeriode', 'fzsPosition', 'fzsContre', 'fzsLignesDuSoir',
                'fzsParJournee', 'fzsSoireeARaconter', 'fzsAbsence', 'fzsJoueursAvantMatch', 'fzsLignesJoueurs'], {
                fzsFeuilleHier: { jour: null, feuille: null }, todayISO: () => AUJ, fzsHierISO: () => '2026-10-20', fzsAvantMidi: () => matin, gameTimeLabel: () => '19 h 00',
                calData: { days: [{ date: AUJ, games: calendrier }] },
                activeRosterNames: () => ['Suzuki', 'Hutson'], getPlayerStats: n => ({ teamAbbrev: 'MTL', position: 'C', points: n === 'Hutson' ? 9 : 5 }),
                fzdPointsCeSoir: p => p.pts, goaliePoolPoints: () => 0,
                getPlayerInjury: n => blessures[n] || null, injStatusFr: b => b.status,
                window: { FZDuelAccueil: require('../../lib/duelAccueil.js') }, FZDuelAccueil: require('../../lib/duelAccueil.js')
            }).fzsLignesJoueurs;
        const match = (id, state) => ({ id, state, away: { abbrev: 'MTL', score: 3 }, home: { abbrev: 'BOS', score: 1 } });
        const ligne = (id, pts) => ({ gameId: id, playerName: 'Suzuki', teamAbbrev: 'MTL', position: 'F', goals: pts, assists: 0, pts });

        test('le matin : hier, et « ce soir » ne compte que le calendrier du jour, même deux soirs de suite', () => {
            const r = charger()({ games: [match(HIER, 'OFF')], players: [ligne(HIER, 2)] });
            assert.equal(r.hier, true);
            assert.equal(r.total, 2);
            assert.deepEqual(Array.from(r.lignes, l => l.nom), ['Suzuki']);
            assert.deepEqual(Array.from(r.ceSoir, l => l.nom).sort(), ['Hutson', 'Suzuki'], 'Suzuki a joué hier et joue encore ce soir');
        });
        test('l’après-midi, place à ce soir ; mais un soir sans match garde hier', () => {
            const feuille = { games: [match(HIER, 'OFF')], players: [ligne(HIER, 2)] };
            assert.equal(charger({ matin: false })(feuille).hier, false);
            assert.equal(charger({ matin: false, calendrier: [] })(feuille).hier, true);
        });
        test('passé minuit, un match d’hier encore en jeu reste la soirée en cours', () => {
            const r = charger()({ games: [match(HIER, 'LIVE')], players: [ligne(HIER, 1)] });
            assert.equal(r.hier, false);
            assert.deepEqual(Array.from(r.lignes, l => l.nom), ['Suzuki']);
        });
        test('un match du jour commencé : ce soir, sans les points d’hier', () => {
            const r = charger()({ games: [match(HIER, 'OFF'), match(AUJOURDHUI, 'LIVE')], players: [ligne(HIER, 5), ligne(AUJOURDHUI, 1)] });
            assert.equal(r.hier, false);
            assert.equal(r.total, 1);
        });
        test('un absent passe en bas avec son statut ; au jour le jour, il peut jouer', () => {
            const r = charger({ matin: false, blessures: { Hutson: { status: 'Out' }, Suzuki: { status: 'Day-To-Day' } } })({ games: [], players: [] });
            assert.deepEqual(Array.from(r.lignes, l => [l.nom, l.absent]), [['Suzuki', null], ['Hutson', 'Out']]);
        });
    });

    test('la tuile Mon équipe : le geste à faire d’abord, sinon qui joue', () => {
        const { fzsStatutEquipe } = chargerFonctions('accueil-season.js', ['fzsPluriel', 'fzsStatutEquipe']);
        const l = (rang, absent = null) => ({ rang, absent });
        assert.equal(fzsStatutEquipe([l(1), l(1), l(3, 'Absent')], 12, 0).texte, '2 sur 12 ce soir');
        assert.equal(fzsStatutEquipe([l(2), l(2)], 12, 0).texte, '2 sur 12 ont joué');
        assert.equal(fzsStatutEquipe([l(3, 'Absent')], 12, 0).texte, 'Personne ce soir');
        assert.deepEqual({ ...fzsStatutEquipe([l(1)], 12, 2) }, { texte: '2 blessés à remplacer', alerte: true });
    });

    test('blessés à remplacer : seulement en tête-à-tête, et si un remplaçant du même poste joue ce soir', () => {
        const compte = ({ h2h = true, banc }) => chargerFonctions('accueil-season.js', ['fzsBlessesARemplacer'], {
            fzdPoolH2H: () => h2h, FZPool: { team: () => ({ data: { offensive: ['Suzuki'], bench: banc } }) },
            fzsJoueursAvantMatch: noms => noms.filter(n => n !== 'Repos').map(name => ({ name, info: { teamAbbrev: 'MTL' } })),
            fzsAbsence: n => (n === 'Blessé' ? 'Absent' : null)
        }).fzsBlessesARemplacer([{ nom: 'Suzuki', avenir: true, absent: 'Absent' }]);
        assert.equal(compte({ banc: [{ nom: 'Caufield', categorie: 'offensive' }] }), 1);
        assert.equal(compte({ banc: [{ nom: 'Caufield', categorie: 'offensive' }], h2h: false }), 0);
        for (const banc of [[], ['Repos'], ['Blessé'], [{ nom: 'Hutson', categorie: 'defensive' }]]) assert.equal(compte({ banc }), 0);
    });

    test('le fond de la carte du rang : foncé sous le texte, vif à droite, lisible pour chaque club', () => {
        const couleurs = require('../../teamColors.js');
        const { fzsFondRang } = chargerFonctions('accueil-season.js', ['fzsFondRang'], couleurs);
        const contraste = fond => 1.05 / (couleurs.hexLuminance(fond) + 0.05);
        for (const club of [...Object.keys(couleurs.NHL_TEAM_COLORS), null]) {
            const f = fzsFondRang(club);
            assert.ok(couleurs.hexLuminance(f.t0) < couleurs.hexLuminance(f.em2) && couleurs.hexLuminance(f.em2) < couleurs.hexLuminance(f.em), `${club} : du foncé au vif`);
            assert.ok(contraste(f.em) >= 4.5, `${club} : texte blanc sur le ton le plus vif`);
        }
        // Le creux garde le PNG d'origine ; le vrai logo prend la variante claire.
        assert.deepEqual([fzsFondRang('TOR').grave, fzsFondRang('TOR').logo], ['teams/TOR.png', 'teams/dark/TOR.svg']);
        assert.equal(fzsFondRang(null).logo, null);
        assert.equal(fzsFondRang('ARI').grave, null, 'club historique : pas de logo');
    });

    test('les photos de l’accueil évitent le carré gris de lazy-load.js', () => {
        assert.match(SAISON, /fzs-vedette-photo" src="[^"]+" alt="" data-no-lazy/);
        assert.match(SAISON, /fzs-top-mug" src="[^"]+" alt="" loading="lazy" data-no-lazy/);
        assert.match(lire('accueil-dash.js'), /src="\$\{escapeHTML\(src\)\}" alt="" loading="lazy" data-no-lazy/);
    });

    test('ce soir pour un club : en jeu, final, l’heure contre l’adversaire, ou repos', () => {
        const { fzsCeSoirClub } = chargerFonctions('accueil-season.js', ['FZS_EN_DIRECT', 'FZS_FINI', 'fzsContre', 'fzsCeSoirClub'], { gameTimeLabel: () => '22 h 30' });
        const matchs = [
            { state: 'LIVE', away: { abbrev: 'TOR' }, home: { abbrev: 'MTL' } },
            { state: 'FUT', startTimeUTC: 'x', away: { abbrev: 'COL' }, home: { abbrev: 'EDM' } },
            { state: 'OFF', away: { abbrev: 'BOS' }, home: { abbrev: 'FLA' } }
        ];
        assert.equal(fzsCeSoirClub('MTL', matchs), 'vs TOR · En jeu');
        assert.equal(fzsCeSoirClub('COL', matchs), '@ EDM · 22 h 30');
        assert.equal(fzsCeSoirClub('EDM', matchs), 'vs COL · 22 h 30');
        assert.equal(fzsCeSoirClub('BOS', matchs), '@ FLA · Final');
        assert.equal(fzsCeSoirClub('TBL', matchs), 'Repos');
    });

    test('la semaine suit le barème du pool : buts + aides au cumulatif, points fantasy en tête-à-tête', () => {
        const joueurs = [
            { playerName: 'A', position: 'C', points: 5, totalFantasyPoints: 20 },
            { playerName: 'B', position: 'C', points: 7, totalFantasyPoints: 18.6 },
            { playerName: 'G', position: 'G', wins: 3, shutouts: 1, totalFantasyPoints: 30 }
        ];
        const charger = h2h => chargerFonctions('accueil-season.js', ['fzsPointsSemaine', 'fzsTrierSemaine'], {
            fzdPoolH2H: () => h2h,
            goaliePoolPoints: g => (g.shutouts || 0) * 5 + ((g.wins || 0) - (g.shutouts || 0)) * 2
        });
        assert.deepEqual(Array.from(charger(false).fzsTrierSemaine(joueurs), p => `${p.playerName}:${p.pts}`), ['G:9', 'B:7', 'A:5']);
        assert.deepEqual(Array.from(charger(true).fzsTrierSemaine(joueurs), p => `${p.playerName}:${p.pts}`), ['G:30', 'A:20', 'B:19']);
    });

    test('meilleurs joueurs : 7 jours, 14, 30 ou 6 mois ; meneurs : une catégorie par onglet', () => {
        assert.match(SAISON, /const FZS_FENETRES = \[\[7, '7 jours'\], \[14, '14 jours'\], \[30, '30 jours'\], \[180, '6 mois'\]\]/);
        assert.match(SAISON, /hot-players-last\$\{jours\}days/);
        for (const cle of ['tout', 'forwardsPoints', 'defensePoints', 'goalieWins', 'rookiePoints', 'goalsLeaders', 'assistsLeaders']) {
            assert.match(SAISON, new RegExp(`\\['${cle}', `), `onglet ${cle}`);
        }
        // « Tout » est l'onglet de départ.
        assert.match(SAISON, /const fzsMeneurs = \{ cat: 'tout',/);
        // Plus de lien vers l'ancien onglet « Meneurs » de la page Joueurs, ni de pied.
        assert.doesNotMatch(SAISON, /onglet=meneurs|Voir les agents libres/);
    });

    test('meneurs « Tout » : attaquants, défenseurs et recrues réunis aux points, sans doublon ni gardien', () => {
        const { fzsMeneursListe } = chargerFonctions('accueil-season.js', ['fzsMeneursListe']);
        const j = (playerId, points, goals = 0) => ({ playerId, playerName: `J${playerId}`, points, goals });
        const data = {
            forwardsPoints: [j(1, 40, 20), j(2, 30), j(3, 12)],
            defensePoints: [j(10, 35), j(11, 12, 5)],
            rookiePoints: [j(3, 12), j(20, 25)], // 3 : une recrue déjà parmi les attaquants
            goalieWins: [{ playerId: 99, playerName: 'G', wins: 30 }]
        };
        const ids = liste => Array.from(liste, p => p.playerId);
        assert.deepEqual(ids(fzsMeneursListe(data, 'tout')), [1, 10, 2, 20, 11, 3], 'aux points ; à égalité, aux buts');
        assert.deepEqual(ids(fzsMeneursListe(data, 'defensePoints')), [10, 11]);
        const beaucoup = { forwardsPoints: Array.from({ length: 10 }, (_, i) => j(i + 1, 50 - i)), defensePoints: Array.from({ length: 10 }, (_, i) => j(i + 100, 45 - i)) };
        assert.equal(fzsMeneursListe(beaucoup, 'tout').length, 10, 'dix au plus');
        assert.deepEqual(ids(fzsMeneursListe({}, 'tout')), []);
    });

    test('meneurs : buts, aides et matchs sous le nom ; les matchs seuls chez un gardien ; le club actuel d’un joueur échangé', () => {
        const { fzsLigneMeneur, fzsClubActuel } = chargerFonctions('accueil-season.js', ['fzsLigneMeneur', 'fzsClubActuel']);
        assert.equal(fzsLigneMeneur({ position: 'C', goals: 12, assists: 20, gamesPlayed: 22 }), '12 B · 20 A · 22 PJ');
        assert.equal(fzsLigneMeneur({ position: 'G', wins: 14, gamesPlayed: 18 }), '18 PJ');
        assert.equal(fzsClubActuel('BOS,TOR'), 'TOR');
        assert.equal(fzsClubActuel('MTL'), 'MTL');
        assert.equal(fzsClubActuel(undefined), '');
    });

    test('zone de match : le logo du club qui marque, et chaque joueur ouvre sa fiche', () => {
        const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const { fzsZoneCorpsHTML } = chargerFonctions('accueil-season.js',
            ['fzsOrdinal', 'FZS_EN_DIRECT', 'FZS_FINI', 'FZS_MON_JOUEUR', 'fzsZoneCorpsHTML'], {
                escapeHTML: esc,
                activeRosterNames: () => ['Kirill Kaprizov'],
                getPlayerStats: () => ({ playerId: 8478864 })
            });
        const feuille = {
            scoring: [{ number: 1, type: 'REG', goals: [{
                playerId: 8478864, name: 'Kirill Kaprizov', teamAbbrev: 'MIN', timeInPeriod: '07:37',
                assists: [{ playerId: 8481542, name: 'Matt Boldy' }, { playerId: null, name: 'Inconnu' }]
            }] }]
        };
        const html = fzsZoneCorpsHTML({ state: 'FINAL' }, feuille);
        assert.match(html, /<img src="teams\/MIN\.png" alt="MIN"/, 'le logo, plus le sigle seul');
        assert.match(html, /data-fzs-zone-joueur="8478864" data-fzs-nom="Kirill Kaprizov"/, 'le buteur ouvre sa fiche');
        assert.match(html, /data-fzs-zone-joueur="8481542" data-fzs-nom="Matt Boldy"/, 'un passeur aussi');
        assert.doesNotMatch(html, /data-fzs-nom="Inconnu"/, 'sans numéro LNH, pas de fiche à ouvrir');
        assert.match(html, /fzs-mine-star/, 'mon joueur garde son étoile');
    });

    test('zone de match : rien ne rétrécit dans la feuille, le bouton du bas garde sa hauteur', () => {
        assert.match(lire('accueil-season.css'), /\.fzs-zone-feuille > \* \{ flex-shrink: 0; \}/);
        assert.match(SAISON, /!fzsFicheOuverte\(\)\) fzsFermerZone\(\)/, 'Échap ferme la fiche, pas la zone dessous');
    });

    test('positions à la française et noms comparés sans accents', () => {
        const { fzsPosition, fzsCle } = chargerFonctions('accueil-season.js', ['fzsPosition', 'fzsCle']);
        assert.deepEqual(['C', 'L', 'R', 'D', 'G'].map(fzsPosition), ['C', 'AG', 'AD', 'D', 'G']);
        assert.equal(fzsCle('Alexis Lafrenière'), fzsCle('alexis lafreniere'));
    });
});
