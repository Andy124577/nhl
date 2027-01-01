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

    test('de haut en bas, comme la maquette V19 : position, tuiles, mes vedettes, offre, matchs, classement, meilleurs joueurs', () => {
        const rendu = corpsRendu();
        const ordre = ['fzsHeroHTML', 'fzsTuilesHTML', 'fzsJoueursHTML', 'fzsOffreHTML', 'fzsMatchsHTML', 'fzsRangsHTML', 'fzsMeilleursHTML']
            .map(cle => rendu.indexOf(cle));
        ordre.forEach((pos, i) => assert.ok(pos >= 0, `bloc ${i} absent`));
        assert.deepEqual([...ordre].sort((x, y) => x - y), ordre, 'les blocs doivent suivre cet ordre');
        // Les trios vivent à la page Joueurs ; Créer et Rejoindre, au menu.
        assert.doesNotMatch(rendu, /fzsTriosHTML|fzsAutresPoolsHTML/);
        // Au bureau, le classement monte à droite de ma position et des tuiles.
        assert.match(lire('accueil-season.css'), /#fzSeasonHome > \.fzs-rangs \{ grid-area: 1 \/ 2 \/ span 2;/);
        // Le bandeau d'histoires reste caché : on ne lui prend que son direct.
        assert.match(rendu, /data-fz-bloc="histoires" hidden/);
        assert.doesNotMatch(rendu, /data-fz-bloc="(calendrier|mouvements|meilleurs|surveiller|actualites)"/);
        assert.doesNotMatch(lire('accueil.js'), /type: 'news', article/);
    });

    test('les règles de DESIGN.md : tailles de l’échelle, trois graisses, deux arrondis, pas d’italique', () => {
        const css = lire('accueil-season.css').replace(/\/\*[\s\S]*?\*\//g, '');
        const fontes = [...css.matchAll(/font(?:-size)?:\s*([^;}]+)/g)].map(m => m[1]);
        // Hors échelle : le rang (--rang-corps) et le pointage du duel au bureau.
        assert.deepEqual(fontes.filter(f => /^(?:\w+ )?(?:\d{3} )?[\d.]+px/.test(f)), ['54px']);
        assert.ok(!fontes.some(f => /^italic|\b(?:500|700)\b|Inter/.test(f)));
        const rayons = [...css.matchAll(/border-radius:\s*([^;}]+)/g)].flatMap(m => m[1].trim().split(/\s+/));
        assert.deepEqual([...new Set(rayons)].filter(r => !/^(0|2px|50%|999px|var\(--r-(card|small)\))$/.test(r)), []);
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
        assert.match(SAISON, /fzsHeure\(a\.depart\)/);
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

    test('statut court d’un match : sans « En direct » ni « Ce soir », et l’heure sans ses zéros', () => {
        const { fzsStatutCarte, fzsStatutCarteHTML } = chargerFonctions('accueil-season.js',
            ['fzsOrdinal', 'FZS_EN_DIRECT', 'FZS_FINI', 'fzsHeure', 'fzsPeriode', 'fzsStatutCarte', 'fzsStatutCarteHTML'], { gameTimeLabel: () => '19 h 00', escapeHTML: s => s });
        assert.equal(fzsStatutCarte({ state: 'LIVE', period: 2, periodType: 'REG', clock: { timeRemaining: '12:41' } }), '2e · 12:41');
        assert.equal(fzsStatutCarte({ state: 'LIVE' }), 'En direct');
        assert.equal(fzsStatutCarte({ state: 'FINAL', periodType: 'OT' }), 'Fin prol.');
        assert.equal(fzsStatutCarte({ state: 'FINAL', periodType: 'SO' }), 'Fin TB');
        assert.equal(fzsStatutCarte({ state: 'OFF', periodType: 'REG' }), 'Terminé');
        assert.equal(fzsStatutCarte({ state: 'FUT', startTimeUTC: '2026-10-21T23:00:00Z' }), '19 h');
        assert.equal(fzsStatutCarteHTML({ state: 'LIVE', period: 2, clock: { timeRemaining: '12:41' } }), '<b>2e</b> 12:41');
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

    test('Hier / Ce soir / Demain : avant midi les matchs d’hier, après midi ceux du soir ; un jour vide cède sa place', () => {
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
        assert.equal(avec(20)(null, un), 'auj', 'le jour se charge encore');
        assert.equal(avec(20)([], un), 'demain', 'pas de match ce soir : ceux de demain');
    });

    test('les matchs : ceux qui me rapportent d’abord, puis ceux où j’ai des joueurs ; jamais un seul de caché', () => {
        const { fzsTrierMatchs, fzsMatchsEnVue } = chargerFonctions('accueil-season.js', ['FZS_EN_DIRECT', 'FZS_FINI', 'fzsTrierMatchs', 'fzsMatchsEnVue']);
        const m = (id, state, miens, pts, h = '2026-10-21T23:00:00Z') => ({ g: { id, state, startTimeUTC: h }, miens, pts });
        const tri = fzsTrierMatchs([m('sans', 'LIVE', 0, 0), m('tard', 'FUT', 1, 0, '2026-10-22T02:00:00Z'), m('tôt', 'FUT', 1, 0), m('fini', 'OFF', 2, 6), m('direct', 'LIVE', 1, 0), m('direct3', 'LIVE', 1, 3)]);
        assert.deepEqual(Array.from(tri, x => x.g.id), ['fini', 'direct3', 'direct', 'tôt', 'tard', 'sans']);
        assert.equal(fzsMatchsEnVue(10, 6), 4, 'quatre au plus');
        assert.equal(fzsMatchsEnVue(10, 0), 2, 'deux au moins');
        assert.equal(fzsMatchsEnVue(3, 1), 3, 'un seul de caché : on le montre');
        assert.equal(fzsMatchsEnVue(1, 0), 1);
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

    describe('quelle soirée raconter', () => {
        const HIER = 1, AUJOURDHUI = 2;
        const charger = ({ matin = true, calendrier = [{ id: AUJOURDHUI, state: 'FUT', startTimeUTC: '2026-10-22T00:00:00Z', away: { abbrev: 'MTL' }, home: { abbrev: 'TOR' } }], blessures = {} } = {}) =>
            chargerFonctions('accueil-season.js', ['FZS_EN_DIRECT', 'FZS_SANS_FEUILLE', 'fzsPts', 'fzsPeriode', 'fzsPosition', 'fzsHeure', 'fzsContre', 'fzsLignesDuSoir',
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
        assert.equal(fzsStatutEquipe([l(1), l(1), l(3, 'Absent')], 12, 0).court, '2 jouent');
        assert.equal(fzsStatutEquipe([l(1)], 12, 0).court, '1 joue');
        assert.equal(fzsStatutEquipe([l(2), l(2)], 12, 0).texte, '2 sur 12 ont joué');
        assert.equal(fzsStatutEquipe([l(2)], 12, 0).court, '1 a joué');
        assert.equal(fzsStatutEquipe([l(3, 'Absent')], 12, 0).court, 'Aucun ce soir');
        assert.deepEqual({ ...fzsStatutEquipe([l(1)], 12, 2) }, { texte: '2 blessés à remplacer', court: '2 blessés', alerte: true });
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
        // Un seul motif « cartes photo » : les meilleurs joueurs sont une liste.
        assert.doesNotMatch(SAISON, /fzs-podium|fzs-top-card/);
        assert.match(lire('accueil-dash.js'), /src="\$\{escapeHTML\(src\)\}" alt="" loading="lazy" data-no-lazy/);
    });

    test('mon classement : ma rangée au milieu, sans déborder du haut ni du bas', () => {
        const { fzsFenetreRang } = chargerFonctions('accueil-season.js', ['fzsFenetreRang']);
        const f = (...a) => Array.from(fzsFenetreRang(...a));
        assert.deepEqual(f(10, 5, 3), [4, 7]);
        assert.deepEqual(f(10, 0, 5), [0, 5]);
        assert.deepEqual(f(10, 9, 5), [5, 10]);
        assert.deepEqual(f(4, 3, 5), [0, 4]);
        assert.deepEqual(f(10, -1, 3), [0, 3], 'sans mon équipe : le haut');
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

    test('meilleurs joueurs : 7 jours, 14, 30 ou 6 mois ; un filtre par position, les libres et les recrues', () => {
        assert.match(SAISON, /const FZS_FENETRES = \[\[7, '7 jours'\], \[14, '14 jours'\], \[30, '30 jours'\], \[180, '6 mois'\]\]/);
        assert.match(SAISON, /hot-players-last\$\{jours\}days/);
        assert.doesNotMatch(SAISON, /onglet=meneurs/);
        const { fzsJoueursFenetre } = chargerFonctions('accueil-season.js',
            ['fzsCle', 'fzsReserve', 'fzsPointsSemaine', 'fzsTrierSemaine', 'fzsProprietaires', 'fzsJoueursFenetre'], {
                fzdPoolH2H: () => false, goaliePoolPoints: g => (g.wins || 0) * 2,
                FZPool: { data: () => ({ teams: { Goon: { offensive: ['Suzuki'], defensive: ['Hutson'] } } }) },
                getPlayerStats: n => ({ isRookie: n === 'Demidov' }), fzsMeilleurs: { filtre: 'tous' }
            });
        const j = (playerId, playerName, position, points) => ({ playerId, playerName, position, points });
        const data = {
            topPlayers: [j(1, 'Suzuki', 'C', 9)],
            tous: [j(1, 'Suzuki', 'C', 9), j(2, 'Hutson', 'D', 7), j(3, 'Demidov', 'R', 5), j(4, 'Muet', 'L', 0), { playerId: 5, playerName: 'Dobes', position: 'G', wins: 3 }]
        };
        const noms = filtre => Array.from(fzsJoueursFenetre(data, filtre), p => p.playerName);
        assert.deepEqual(noms('tous'), ['Suzuki', 'Hutson', 'Dobes', 'Demidov'], 'aucun doublon, personne à zéro');
        assert.deepEqual(noms('libres'), ['Dobes', 'Demidov']);
        assert.deepEqual(noms('att'), ['Suzuki', 'Demidov']);
        assert.deepEqual(noms('def'), ['Hutson']);
        assert.deepEqual(noms('gar'), ['Dobes']);
        assert.deepEqual(noms('rec'), ['Demidov']);
        // Un serveur pas encore à jour n'envoie pas « tous » : les tableaux courts suffisent.
        assert.deepEqual(Array.from(fzsJoueursFenetre({ topPlayers: data.topPlayers }, 'tous'), p => p.playerName), ['Suzuki']);
    });

    test('le club actuel d’un joueur échangé en cours de saison', () => {
        const { fzsClubActuel } = chargerFonctions('accueil-season.js', ['fzsClubActuel']);
        assert.equal(fzsClubActuel('BOS,TOR'), 'TOR');
        assert.equal(fzsClubActuel('MTL'), 'MTL');
        assert.equal(fzsClubActuel(undefined), '');
    });

    test('le duel : deux couleurs qui se distinguent sur la carte sombre, même entre clubs rouges', () => {
        const couleurs = require('../../teamColors.js');
        const { fzsCouleursDuel } = chargerFonctions('accueil-season.js', ['fzsCouleursDuel'], couleurs);
        const rvb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
        const clubs = [...Object.keys(couleurs.NHL_TEAM_COLORS), null];
        const ecarts = [];
        for (const moi of clubs) for (const lui of clubs) {
            if (moi === lui) continue;
            const [a, b] = fzsCouleursDuel(moi, lui);
            ecarts.push([Math.hypot(...rvb(a).map((v, i) => v - rvb(b)[i])), `${moi}-${lui}`]);
        }
        const [pire, duel] = ecarts.sort((x, y) => x[0] - y[0])[0];
        assert.ok(pire > 25, `${duel} : ${pire}`);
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
