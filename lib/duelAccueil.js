/**
 * Le duel tête-à-tête à mettre en avant sur l'accueil.
 *
 * L'accueil ne montrait un duel qu'avant l'ouverture de la saison, sous forme
 * de compte à rebours. En saison, rien : il fallait aller au Classement pour
 * savoir contre qui l'on jouait. La règle est maintenant, dans cet ordre :
 *
 *   1. le duel EN COURS, s'il y en a un ;
 *   2. sinon le PROCHAIN (avant-saison, ou semaine pas encore ouverte) ;
 *   3. sinon le DERNIER joué (fin de saison).
 *
 * Et à côté du duel en cours ou à venir, le résultat du précédent, quand il
 * existe : c'est souvent la première chose qu'on veut savoir le lundi.
 *
 * Pur, sans réseau : reçoit les semaines telles que /h2h/season-schedule les
 * renvoie. Chargé tel quel par le navigateur (index.html) et par les tests.
 */

'use strict';

(function () {
    const JOUEES = new Set(['completed', 'pending_finalization']);

    function duelDe(semaine, equipe) {
        return ((semaine && semaine.matchups) || [])
            .find(m => m && (m.team1 === equipe || m.team2 === equipe)) || null;
    }

    /** Le duel vu depuis son équipe : moi d'abord, l'adversaire ensuite. */
    function orienter(semaine, duel, equipe) {
        const moiEnPremier = duel.team1 === equipe;
        const mesPoints = Number(moiEnPremier ? duel.team1Points : duel.team2Points) || 0;
        const sesPoints = Number(moiEnPremier ? duel.team2Points : duel.team1Points) || 0;
        const adversaire = moiEnPremier ? duel.team2 : duel.team1;
        let issue = null;
        if (JOUEES.has(semaine.status)) {
            if (duel.winner === equipe) issue = 'victoire';
            else if (duel.winner && duel.winner !== 'tie' && duel.winner !== 'égalité') issue = 'defaite';
            else if (duel.winner) issue = 'nulle';
            else issue = mesPoints > sesPoints ? 'victoire' : mesPoints < sesPoints ? 'defaite' : 'nulle';
        }
        return {
            semaine: semaine.weekNumber,
            debut: semaine.weekStart || null,
            fin: semaine.weekLastDay || semaine.weekEnd || null,
            statut: semaine.status,
            finalise: semaine.status === 'completed',
            moi: { nom: equipe, points: mesPoints },
            adversaire: { nom: adversaire, points: sesPoints },
            issue
        };
    }

    function duelAAfficher(semaines, equipe) {
        if (!equipe || !Array.isArray(semaines)) return null;
        const miens = semaines
            .map(s => ({ s, d: duelDe(s, equipe) }))
            .filter(x => x.d)
            .sort((a, b) => (a.s.weekNumber || 0) - (b.s.weekNumber || 0));
        if (!miens.length) return null;

        const joues = miens.filter(x => JOUEES.has(x.s.status));
        const dernier = joues.length ? joues[joues.length - 1] : null;
        const enCours = miens.find(x => x.s.status === 'ongoing');
        const prochain = miens.find(x => x.s.status === 'upcoming');

        const principal = enCours || prochain || dernier;
        if (!principal) return null;

        const mode = principal === enCours ? 'encours' : principal === prochain ? 'avenir' : 'termine';
        const precedent = mode !== 'termine' && dernier && dernier.s.weekNumber < principal.s.weekNumber
            ? orienter(dernier.s, dernier.d, equipe)
            : null;

        return { mode, ...orienter(principal.s, principal.d, equipe), precedent };
    }

    /**
     * Le côté d'une équipe dans la carte Versus : points de la semaine, buts,
     * aides et matchs joués de ses joueurs, plus ce soir.
     *
     *   joueurs : le détail de /h2h/current-week-scores (team1Players…), qui
     *             ne compte que les feuilles déjà en base ;
     *   soir    : les lignes de /tonight-boxscores de cette équipe, chacune
     *             avec `pts` (au barème du tête-à-tête) et `enCours` (match
     *             pas encore fini).
     *
     * Un match en cours n'est jamais en base : il s'ajoute au total. Un match
     * fini y entre dans le quart d'heure (collecte des soirs de match) ; il
     * n'est donc compté que dans « ce soir », pas deux fois dans le total.
     */
    function coteVersus(points, joueurs, soir) {
        const base = { buts: 0, aides: 0, pj: 0 };
        (joueurs || []).forEach(j => {
            base.buts += Number(j.goals) || 0;
            base.aides += Number(j.assists) || 0;
            base.pj += Number(j.matchs) || 0;
        });
        let enCours = 0;
        let ceSoir = 0;
        (soir || []).forEach(l => {
            const pts = Number(l.pts) || 0;
            ceSoir += pts;
            if (!l.enCours) return;
            enCours += pts;
            base.buts += Number(l.goals) || 0;
            base.aides += Number(l.assists) || 0;
            base.pj += 1;
        });
        const arrondi = n => Math.round(n * 10) / 10;
        return { points: arrondi((Number(points) || 0) + enCours), ceSoir: arrondi(ceSoir), ...base };
    }

    /* ---- Chances de gagner ----
       Une projection simple, refaite à chaque redessin de la carte :

         points d'aujourd'hui + ce que chaque joueur devrait encore marquer
         = son rythme par match × ses matchs restants cette semaine.

       Le rythme est sa vraie moyenne de FPts par match de la saison, au
       barème complet du tête-à-tête (relevé de nuit : fpts / fptsMatchs) ;
       sans elle, une approximation tirée de ses buts et passes. Tôt dans la
       saison, il est tiré vers la moyenne de sa position (quelques matchs ne
       disent pas grand-chose). Un blessé absent
       ne joue plus ; « au jour le jour » compte à moitié. Un gardien ne joue
       que sa part des matchs de son club. Un match en cours ne compte que
       pour le temps qu'il reste.

       L'écart final suit à peu près une courbe en cloche autour de l'écart
       projeté ; la chance de gagner est la part de la courbe du bon côté. */

    const TIRS_PAR_MATCH = { F: 2.3, D: 1.7 };   // ×0,5 pt ; repli sans relevé : la fiche n'a pas les tirs
    const RYTHME_POSITION = { F: 2.6, D: 2.0, G: 4.5 };
    const MATCHS_DE_POIDS = 8;                    // le poids de la moyenne de position

    /** Le poids de la moyenne de position quand la vraie moyenne est connue : elle est plus sûre. */
    const MATCHS_DE_POIDS_REELS = 4;

    /**
     * La vraie moyenne de FPts par match de la saison, au barème complet du
     * tête-à-tête (tirs, différentiel, bonus) : `fpts / fptsMatchs`, relevés
     * chaque nuit depuis le journal de matchs (lib/releveSaison.js). Null tant
     * que le relevé ne la donne pas : l'ancien calcul sert alors de repli.
     */
    function moyenneReelle(stats) {
        const pj = Number(stats && stats.fptsMatchs) || 0;
        const fpts = Number(stats && stats.fpts);
        return pj > 0 && Number.isFinite(fpts) ? fpts / pj : null;
    }

    /**
     * Points attendus par match de son club, et leur variance. `parMatch` :
     * sa vraie moyenne par match joué (null sans relevé), celle qu'on affiche.
     */
    function rythmeJoueur(stats, matchsDuClub) {
        if (!stats) return { moyenne: 0, variance: 0, parMatch: null };
        const reelle = moyenneReelle(stats);
        if (reelle != null) return rythmeReel(stats, reelle, matchsDuClub);
        const pj = Number(stats.gamesPlayed) || 0;
        if (stats.position === 'G') {
            const sv = Number(stats.savePct) > 0.5 ? Number(stats.savePct) : 0.9;
            const tirs = 27;
            const parDepart = pj
                ? 5 * (stats.wins || 0) / pj + 3 * (stats.shutouts || 0) / pj + 0.2 * tirs * sv - tirs * (1 - sv)
                : RYTHME_POSITION.G;
            const parDepartLisse = (pj * parDepart + MATCHS_DE_POIDS * RYTHME_POSITION.G) / (pj + MATCHS_DE_POIDS);
            const club = Number(matchsDuClub) || 0;
            const part = club > 0 ? Math.min(0.9, Math.max(0.15, pj / club)) : 0.55;
            const moyenne = part * parDepartLisse;
            // Un départ varie d'environ 6 points (la victoire, les buts accordés).
            const variance = part * (36 + parDepartLisse * parDepartLisse) - moyenne * moyenne;
            return { moyenne, variance: Math.max(variance, 1), parMatch: null, parDepart: parDepartLisse, part };
        }
        const pos = stats.position === 'D' ? 'D' : 'F';
        const parMatch = pj
            ? (3 * (stats.goals || 0) + 2 * (stats.assists || 0)) / pj * 1.1 + 0.5 * TIRS_PAR_MATCH[pos]
            : RYTHME_POSITION[pos];
        const moyenne = (pj * parMatch + MATCHS_DE_POIDS * RYTHME_POSITION[pos]) / (pj + MATCHS_DE_POIDS);
        // Un match varie beaucoup (0 à 15 points) ; les soirées d'une même équipe
        // se ressemblent un peu, d'où une variance plus large que le rythme seul.
        return { moyenne, variance: 3.5 * moyenne + 1, parMatch: null };
    }

    /**
     * Le rythme tiré de la vraie moyenne. Patineur : sa moyenne par match,
     * à peine tirée vers celle de sa position s'il a peu joué. Gardien : ses
     * FPts par départ × la part des matchs de son club qu'il commence.
     */
    function rythmeReel(stats, reelle, matchsDuClub) {
        const pj = Number(stats.fptsMatchs) || 0;
        if (stats.position === 'G') {
            const departs = Math.max(1, Number(stats.departs) || pj);
            const parDepart = (Number(stats.fpts) + MATCHS_DE_POIDS_REELS * RYTHME_POSITION.G) / (departs + MATCHS_DE_POIDS_REELS);
            const club = Number(matchsDuClub) || 0;
            const part = club > 0 ? Math.min(0.9, Math.max(0.15, departs / club)) : 0.55;
            const moyenne = part * parDepart;
            const variance = part * (36 + parDepart * parDepart) - moyenne * moyenne;
            return { moyenne, variance: Math.max(variance, 1), parMatch: reelle, parDepart, part };
        }
        const pos = stats.position === 'D' ? 'D' : 'F';
        const moyenne = Math.max(0, (pj * reelle + MATCHS_DE_POIDS_REELS * RYTHME_POSITION[pos]) / (pj + MATCHS_DE_POIDS_REELS));
        return { moyenne, variance: 3.5 * moyenne + 1, parMatch: reelle };
    }

    /** Ce qui compte d'une blessure : 0 (absent), 0,5 (au jour le jour) ou 1. */
    function disponibilite(blessure) {
        if (!blessure) return 1;
        const statut = String(blessure.status || '').toLowerCase();
        if (statut.includes('day')) return 0.5;
        return 0;
    }

    /** La part d'un match qu'il reste à jouer (1 avant, 0 fini). */
    function partRestante(match) {
        if (!match) return 0;
        if (['FUT', 'PRE'].includes(match.state)) return 1;
        if (!['LIVE', 'CRIT'].includes(match.state)) return 0;
        const periode = Number(match.period) || 1;
        if (periode > 3) return 0.05;
        const [m, s] = String((match.clock && match.clock.timeRemaining) || '20:00').split(':').map(Number);
        const reste = (match.clock && match.clock.inIntermission ? 0 : (m || 0) + (s || 0) / 60) + (3 - periode) * 20;
        return Math.max(0.03, Math.min(1, reste / 60));
    }

    /* ---- Estimation d'une période ----
       Étape 2 de l'audit « Estimation des points : audit et options »
       (andy, 2026-12-21). Par-dessus le rythme ci-dessus :

         - la forme : 70 % sa moyenne de la saison, 30 % celle de ses 10
           derniers matchs (5 au moins ; 3 départs pour un gardien) ;
         - l'adversaire de chaque match : ses buts accordés par match ÷ la
           moyenne de la ligue (patineur), ses buts marqués à l'inverse
           (gardien), à moitié, ±10 % au plus ;
         - les gardiens : la part des départs de chacun (saison et 10 derniers
           matchs), un absent laissant la sienne aux autres ; le 2e soir d'un
           programme double, le no 1 laisse souvent sa place ;
         - « au jour le jour » : moitié au premier match seulement ; absent : 0. */

    const POIDS_FORME = 0.3;
    const FORME_MIN = { patineur: 5, gardien: 3 };
    const ECART_ADVERSAIRE = 0.1;
    const PART_SECOND_SOIR = 0.45;

    /** Le rythme de base, forme comprise : par match (patineur) ou par départ (gardien). */
    function rythmeAvecForme(stats, rythme) {
        const r = stats && stats.recents;
        if (rythme.parMatch == null || !r) return rythme;
        if (stats.position === 'G') {
            const departs = Number(r.departs) || 0;
            if (departs < FORME_MIN.gardien || rythme.parDepart == null) return rythme;
            const parDepart = (1 - POIDS_FORME) * rythme.parDepart + POIDS_FORME * (Number(r.fpts) || 0) / departs;
            return { ...rythme, parDepart, moyenne: (rythme.part || 0) * parDepart };
        }
        const matchs = Number(r.matchs) || 0;
        if (matchs < FORME_MIN.patineur) return rythme;
        const moyenne = Math.max(0, (1 - POIDS_FORME) * rythme.moyenne + POIDS_FORME * (Number(r.fpts) || 0) / matchs);
        return { ...rythme, moyenne, variance: 3.5 * moyenne + 1 };
    }

    /** Buts pour et contre par match, en moyenne sur la ligue, gardés par carte de clubs. */
    const moyennesParClubs = new WeakMap();
    function moyennesDeLaLigue(clubs) {
        if (!clubs || typeof clubs.forEach !== 'function') return null;
        if (moyennesParClubs.has(clubs)) return moyennesParClubs.get(clubs);
        let bp = 0, bc = 0, n = 0;
        clubs.forEach(c => {
            const pour = Number(c && c.goalsForPerGame), contre = Number(c && c.goalsAgainstPerGame);
            if (pour > 0 && contre > 0) { bp += pour; bc += contre; n += 1; }
        });
        const ligue = n >= 8 ? { bp: bp / n, bc: bc / n } : null;
        moyennesParClubs.set(clubs, ligue);
        return ligue;
    }

    /** × l'adversaire : sa défensive pour un patineur, son attaque pour un gardien. 1 sans données. */
    function facteurAdversaire(adv, clubs, gardien) {
        const ligue = moyennesDeLaLigue(clubs);
        const c = ligue && adv && clubs.get(adv);
        if (!c) return 1;
        const ratio = gardien ? Number(c.goalsForPerGame) / ligue.bp : Number(c.goalsAgainstPerGame) / ligue.bc;
        if (!(ratio > 0)) return 1;
        const f = gardien ? 1 - (ratio - 1) / 2 : 1 + (ratio - 1) / 2;
        return Math.min(1 + ECART_ADVERSAIRE, Math.max(1 - ECART_ADVERSAIRE, f));
    }

    /**
     * La part des départs de chaque gardien d'un club, `{ part, partDouble }`
     * par ligne du relevé. `lignes` : les gardiens du club ; `estAbsent(l)` :
     * blessé, absent. La part : moitié saison (départs ÷ matchs du club),
     * moitié 10 derniers matchs (ses départs ÷ ceux du club), sans dépasser
     * 95 %. Un absent a 0 et ses départs vont aux autres, au prorata.
     * `partDouble` : le 2e soir d'un programme double, le no 1 (plus de la
     * moitié des départs) n'en garde que 45 % ; les autres prennent le reste.
     */
    function partsDesGardiens(lignes, matchsDuClub, estAbsent = () => false) {
        const club = Number(matchsDuClub) || 0;
        const departsRecents = l => Number(l && l.recents && l.recents.departs) || 0;
        const totalRecents = (lignes || []).reduce((n, l) => n + departsRecents(l), 0);
        const borne = x => Math.min(0.95, Math.max(0, x));
        const parts = (lignes || []).map(l => {
            const departs = Number(l.departs != null ? l.departs : l.gamesPlayed) || 0;
            const saison = club > 0 ? borne(departs / club) : null;
            const recente = totalRecents >= 5 ? departsRecents(l) / totalRecents : null;
            const part = saison != null && recente != null ? (saison + recente) / 2
                : saison != null ? saison : recente != null ? recente : 0.5;
            // Cédé à la Ligue américaine (horsLNH) : comme un blessé, sa part
            // revient aux gardiens restés avec le club.
            return { l, part, absent: !!(l && l.horsLNH) || !!estAbsent(l) };
        });
        const libre = parts.filter(p => p.absent).reduce((n, p) => n + p.part, 0);
        const presents = parts.filter(p => !p.absent);
        const somme = presents.reduce((n, p) => n + p.part, 0);
        parts.forEach(p => {
            if (p.absent) p.part = 0;
            else if (libre > 0 && somme > 0) p.part = borne(p.part * (1 + libre / somme));
        });
        const no1 = presents.slice().sort((a, b) => b.part - a.part)[0] || null;
        const autres = presents.reduce((n, p) => n + (p === no1 ? 0 : p.part), 0);
        // Le no 1 joue un peu moins de la moitié de ses seconds soirs.
        const cede = no1 && no1.part > 0.5 ? no1.part * (1 - PART_SECOND_SOIR) : 0;
        const resultat = new Map();
        parts.forEach(p => {
            let partDouble = p.part;
            if (cede > 0) {
                if (p === no1) partDouble = p.part * PART_SECOND_SOIR;
                else if (!p.absent && autres > 0) partDouble = p.part + cede * p.part / autres;
            }
            resultat.set(p.l, { part: borne(p.part), partDouble: borne(partDouble) });
        });
        return resultat;
    }

    /**
     * Les matchs de chaque club pendant `[debut, fin)` (fin exclue), d'après
     * l'horaire (/schedule : jours → games, away/home). Un match du jour
     * `aujourdhui` ne compte que pour ce qu'il en reste (partRestante, avec
     * l'état du direct que `etatDe(g)` donne) ; un jour passé ne compte plus ;
     * un match reporté ou annulé non plus. `veille` : le club a joué la veille.
     *   → { CODE: [{ date, adv, domicile, part, veille }] }
     */
    function matchsDesClubs(jours, { debut, fin, aujourdhui = null, etatDe = null } = {}) {
        const joue = new Set();
        const code = c => (typeof c === 'string' ? c : c && c.abbrev) || null;
        (jours || []).forEach(j => (j.games || []).forEach(g => {
            if (['PPD', 'CNCL'].includes(g.state || g.gameState)) return;
            [g.away || g.awayTeam, g.home || g.homeTeam].forEach(c => { if (code(c)) joue.add(`${code(c)}|${j.date}`); });
        }));
        const veilleDe = date => {
            const d = new Date(`${date}T12:00:00Z`);
            d.setUTCDate(d.getUTCDate() - 1);
            return d.toISOString().slice(0, 10);
        };
        const parClub = {};
        (jours || []).forEach(j => {
            if (!j || !j.date || (debut && j.date < debut) || (fin && j.date >= fin)) return;
            if (aujourdhui && j.date < aujourdhui) return;
            (j.games || []).forEach(g => {
                if (['PPD', 'CNCL'].includes(g.state || g.gameState)) return;
                const part = aujourdhui && j.date === aujourdhui ? partRestante((etatDe && etatDe(g)) || g) : 1;
                if (part <= 0) return;
                const away = code(g.away || g.awayTeam), home = code(g.home || g.homeTeam);
                [[away, home, false], [home, away, true]].forEach(([club, adv, domicile]) => {
                    if (!club) return;
                    (parClub[club] = parClub[club] || []).push({
                        date: j.date, adv, domicile, part, veille: joue.has(`${club}|${veilleDe(j.date)}`)
                    });
                });
            });
        });
        return parClub;
    }

    /**
     * L'estimation d'un joueur sur ses matchs de la période.
     *   stats  : sa ligne du relevé ;
     *   matchs : ceux de son club (matchsDesClubs), dans l'ordre ;
     *   ctx    : { clubs: Map(code → fiche du club), matchsDuClub, blessure,
     *              gardien: { part, partDouble } (partsDesGardiens) }.
     * → { proj, matchs (pondérés par le temps restant et la santé), moyenne
     *     (par match pondéré), variance, parMatch (sa vraie moyenne), compte
     *     (matchs à venir de son club) }. `moyenne` × `matchs` = `proj` :
     *     chancesVersus s'en sert tel quel.
     */
    function estimerMatchs(stats, matchs, ctx = {}) {
        // Hors des 32 effectifs (junior, Europe, Ligue américaine : marqué par
        // /current-stats) : aucun match de la LNH à lui prêter.
        if (stats && stats.horsLNH) {
            return { proj: 0, matchs: 0, moyenne: 0, variance: 0, parMatch: null, compte: 0, horsLNH: true };
        }
        const base = rythmeAvecForme(stats, rythmeJoueur(stats, ctx.matchsDuClub));
        const gardien = !!stats && stats.position === 'G';
        const dispo = disponibilite(ctx.blessure);
        let proj = 0, poids = 0, compte = 0;
        (matchs || []).forEach(m => {
            const part = m.part == null ? 1 : Number(m.part) || 0;
            if (part <= 0) return;
            const premier = compte === 0;
            compte += 1;
            // Au jour le jour : moitié au premier match, ensuite il joue.
            const sante = dispo === 0 ? 0 : dispo < 1 ? (premier ? dispo : 1) : 1;
            let attendu = base.moyenne;
            if (gardien) {
                const g = ctx.gardien;
                const depart = g ? (m.veille ? g.partDouble : g.part) : (base.part != null ? base.part : 0.55);
                attendu = (base.parDepart != null ? base.parDepart : base.moyenne) * depart;
            }
            const poidsMatch = part * sante;
            proj += poidsMatch * attendu * facteurAdversaire(m.adv, ctx.clubs, gardien);
            poids += poidsMatch;
        });
        const moyenne = poids > 0 ? proj / poids : base.moyenne;
        return {
            proj, matchs: poids, moyenne,
            variance: gardien ? base.variance : 3.5 * moyenne + 1,
            parMatch: base.parMatch != null ? base.parMatch : null,
            compte
        };
    }

    /** La fonction de répartition de la loi normale (approximation d'Abramowitz et Stegun). */
    function phi(z) {
        const t = 1 / (1 + 0.2316419 * Math.abs(z));
        const d = 0.3989423 * Math.exp(-z * z / 2);
        const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
        return z > 0 ? 1 - p : p;
    }

    /**
     * Les chances de chaque côté, en pourcentages entiers qui font 100.
     *   cote : { points, joueurs: [{ moyenne, variance, matchs }] }
     *          `matchs` : les matchs restants, déjà pondérés (blessure,
     *          match en cours).
     * Renvoie aussi les points projetés et les matchs restants de chacun.
     */
    function chancesVersus(moi, lui) {
        const projeter = cote => (cote.joueurs || []).reduce((acc, j) => {
            const n = Number(j.matchs) || 0;
            acc.attendu += n * (j.moyenne || 0);
            acc.variance += n * (j.variance || 0);
            acc.matchs += n;
            return acc;
        }, { attendu: 0, variance: 0, matchs: 0 });
        const a = projeter(moi);
        const b = projeter(lui);
        const ecart = (Number(moi.points) || 0) + a.attendu - (Number(lui.points) || 0) - b.attendu;
        const variance = a.variance + b.variance;
        let p;
        if (variance < 0.5) p = ecart > 0 ? 1 : ecart < 0 ? 0 : 0.5;  // plus rien à jouer
        else p = Math.min(0.99, Math.max(0.01, phi(ecart / Math.sqrt(variance))));
        const pct = Math.round(p * 100);
        return {
            moi: pct, lui: 100 - pct,
            projetes: { moi: (Number(moi.points) || 0) + a.attendu, lui: (Number(lui.points) || 0) + b.attendu },
            matchsRestants: { moi: a.matchs, lui: b.matchs }
        };
    }

    const api = {
        duelAAfficher, coteVersus, rythmeJoueur, moyenneReelle, disponibilite, partRestante, chancesVersus,
        partsDesGardiens, matchsDesClubs, estimerMatchs, facteurAdversaire
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else if (typeof window !== 'undefined') window.FZDuelAccueil = api;
})();
