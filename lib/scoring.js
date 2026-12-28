/**
 * Barème de pointage et totaux d'équipe.
 *
 * Toute la conversion « statistiques LNH → points de pool » vit ici : le
 * barème quotidien (FANTASY_SCORING) et les deux agrégats de saison.
 *
 * Extrait de server.js — le corps des fonctions est inchangé. Le serveur les
 * réimporte en haut de server.js ; les tests unitaires (test/unit/) les
 * chargent directement, ce qui était impossible depuis server.js : le
 * require déclenchait Express, Socket.IO, les tâches cron et le pool
 * Postgres.
 */

'use strict';

// Fantasy scoring rules
const FANTASY_SCORING = {
    goal: 3,
    assist: 2,
    shot: 0.5,
    powerPlayGoal: 1,  // Bonus on top of goal
    powerPlayPoint: 0.5,
    shorthandedGoal: 2, // Bonus on top of goal
    shorthandedPoint: 1,
    gameWinningGoal: 1,
    plusMinus: 0.5,
    // Goalie stats
    win: 5,
    shutout: 3,
    save: 0.2,
    goalsAgainst: -1
};

/**
 * Les barèmes offerts à la création d'un pool tête-à-tête (`pool.bareme`),
 * figés au départ du repêchage. Un pool sans barème joue « Complet », celui
 * de toujours. Les pools cumulatifs comptent les vrais points du hockey et
 * n'ont pas de barème.
 */
const BAREMES = {
    complet: {
        nom: 'Complet',
        detail: 'Buts, passes, tirs, différentiel, avantages numériques, arrêts.',
        valeurs: FANTASY_SCORING
    },
    simple: {
        nom: 'Simple',
        detail: 'Buts et passes pour les patineurs, victoires et blanchissages pour les gardiens.',
        valeurs: {
            goal: 3, assist: 2, shot: 0, plusMinus: 0,
            powerPlayGoal: 0, powerPlayPoint: 0, shorthandedGoal: 0, shorthandedPoint: 0, gameWinningGoal: 0,
            win: 5, shutout: 3, save: 0, goalsAgainst: 0
        }
    },
    buteurs: {
        nom: 'Buteurs',
        detail: 'Le but vaut plus, le but gagnant paie double, le différentiel ne compte pas.',
        valeurs: {
            goal: 5, assist: 2, shot: 0.5, plusMinus: 0,
            powerPlayGoal: 1, powerPlayPoint: 0.5, shorthandedGoal: 2, shorthandedPoint: 1, gameWinningGoal: 2,
            win: 5, shutout: 3, save: 0.2, goalsAgainst: -1
        }
    }
};
const BAREME_PAR_DEFAUT = 'complet';

/** La clé du barème d'un pool (ou d'une clé déjà lue) ; inconnue : « complet ». */
function cleBareme(poolOuCle) {
    const cle = typeof poolOuCle === 'string' ? poolOuCle : poolOuCle && poolOuCle.bareme;
    return Object.prototype.hasOwnProperty.call(BAREMES, cle || '') ? cle : BAREME_PAR_DEFAUT;
}

/** Les points de chaque geste pour ce pool. */
function valeursBareme(poolOuCle) {
    return BAREMES[cleBareme(poolOuCle)].valeurs;
}

/**
 * Pointage de pool d'un gardien : victoire ×2, défaite en prolongation ×1,
 * et une victoire par blanchissage vaut 5 en tout — pas 2 + 5 = 7. Le
 * blanchissage REMPLACE la victoire du même match (un blanchissage est
 * toujours une victoire). `Math.max` : une ligne où les blanchissages
 * dépasseraient les victoires ne retire rien aux blanchissages.
 *
 * Source unique. Cette formule vivait recopiée à QUATRE endroits — le
 * constructeur du cache de statistiques (server.js), le classement de saison
 * ci-dessous, calculateTeamPoints() dans classement.js et buildTeamScores()
 * dans accueil.js. Les quatre s'accordaient par entretien, pas par
 * construction : changer un poids à un seul endroit faisait diverger le total
 * affiché du rang enregistré, sans que rien ne le signale.
 *
 * Ce fichier est maintenant chargé aussi par le navigateur (voir le pied
 * d'export), pour que les quatre appelants lisent la même ligne.
 */
function goaliePoolPoints(g) {
    const blanchissages = g?.shutouts || 0;
    const victoires = Math.max(0, (g?.wins || 0) - blanchissages);
    return blanchissages * 5 + victoires * 2 + (g?.otLosses || 0) * 1;
}

/**
 * Pointage de pool d'un club de la LNH repêché : victoires ×2, défaites en
 * prolongation ×1 — le barème de la LNH elle-même, sans les défaites.
 */
function clubPoolPoints(t) {
    return (t?.wins || 0) * 2 + (t?.otLosses || 0) * 1;
}

/**
 * Clé de rapprochement d'un nom : sans accent, sans ponctuation, sans casse.
 * Le repêchage écrit les noms comme la trousse, le relevé comme la LNH.
 */
function cleDeNom(nom) {
    return String(nom || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Les clubs renommés, par clé : la trousse dit « Utah Mammoth », le
 * classement des clubs de la LNH (updateTeamStandings) « Utah Hockey Club ».
 */
const CLUBS_RENOMMES = { 'utah mammoth': 'utah hockey club', 'utah hockey club': 'utah mammoth' };

/**
 * Ce que les agents libres ajoutent ou retirent au total d'une équipe
 * (cumulatif seulement). Un joueur pris en cours de saison ne compte que
 * depuis son arrivée, et celui qu'il remplace garde ce qu'il a marqué :
 * l'ajustement vaut, à chaque mouvement, les points de celui qui part moins
 * ceux de celui qui arrive (lib/agentsLibres.js).
 */
function ajustementEquipe(equipe) {
    const n = Number(equipe && equipe.ajustement);
    return Number.isFinite(n) ? n : 0;
}

/** `nom → points de la saison` au cumulatif, d'après le relevé des joueurs. */
function lecteurPointsJoueur(statsPlayers) {
    // Le nom exact d'abord ; sinon la clé sans accent (« Tim Stützle »
    // repêché, « Tim Stutzle » au relevé).
    const playerPts = new Map();
    const playerPtsParCle = new Map();
    (statsPlayers || []).forEach(p => {
        const name = p.playerName;
        if (!name) return;
        const pts = p.position === 'G' ? goaliePoolPoints(p) : (p.points || 0);
        playerPts.set(name, pts);
        playerPtsParCle.set(cleDeNom(name), pts);
    });
    return n => (playerPts.has(n) ? playerPts.get(n) : (playerPtsParCle.get(cleDeNom(n)) || 0));
}

/**
 * Classement cumulatif d'un pool. Jumeau serveur de buildTeamScores()
 * (accueil.js) et de calculateTeamPoints() (classement.js) : même formule de
 * saison, pour qu'un rang calculé ici corresponde à ce que les deux pages
 * affichent. C'est avec lui que sont calculés l'instantané quotidien
 * (pool_rank_snapshots) et le côté « en direct » de /pool-rank-movement.
 *
 * `teamStandings` porte les fiches de clubs (current_teams.json). Sans lui, le
 * club repêché par chaque équipe compte pour 0 — ce qui était le cas avant :
 * le total affiché par classement.js incluait le club, le rang calculé ici ne
 * l'incluait pas, et les flèches d'évolution, posées sur cette même ligne,
 * pouvaient donc annoncer un mouvement qui n'avait pas eu lieu.
 */
function computeTeamSeasonScores(poolData, statsPlayers, teamStandings = []) {
    const ptsJoueur = lecteurPointsJoueur(statsPlayers);

    const clubPts = new Map();
    (teamStandings || []).forEach(t => {
        const name = t?.teamFullName;
        if (!name) return;
        clubPts.set(cleDeNom(name), clubPoolPoints(t));
    });

    const ptsClub = n => {
        const cle = cleDeNom(n);
        return clubPts.get(cle) ?? clubPts.get(CLUBS_RENOMMES[cle]) ?? 0;
    };

    const nomDe = p => (typeof p === 'string') ? p : (p?.skaterFullName || p?.goalieFullName || p?.teamFullName || p);

    const rows = Object.entries(poolData.teams || {})
        .filter(([, td]) => (td.members || []).length > 0)
        .map(([teamName, td]) => {
            const names = [
                ...(td.offensive || []),
                ...(td.defensive || []),
                ...(td.goalie || []),
                ...(td.rookie || [])
            ].map(nomDe);
            const clubs = (td.teams || []).map(nomDe);

            const score = names.reduce((s, n) => s + ptsJoueur(n), 0)
                + clubs.reduce((s, n) => s + ptsClub(n), 0)
                + ajustementEquipe(td);
            return { teamName, score };
        });

    rows.sort((a, b) => b.score - a.score);
    rows.forEach((r, i) => { r.rank = i + 1; });
    return rows;
}

// Calculate total points for a team for a given week
function getTeamWeeklyPoints(teamData, currentStats) {
    if (!teamData) return 0;
    let totalPoints = 0;

    // Helper function to get current player stats
    function getPlayerPoints(playerData) {
        if (!currentStats || !currentStats.players) return 0;

        // `?.` : un roster peut contenir un trou (null) après un échange mal
        // appliqué. Sans la garde, un seul trou faisait échouer le calcul de
        // toute la semaine — alors qu'une chaîne vide, elle, passait déjà.
        const playerName = playerData?.skaterFullName || playerData?.goalieFullName || playerData;
        if (!playerName) return 0;

        const stats = currentStats.players.find(p => p.playerName === playerName);
        return stats ? (stats.points || 0) : 0;
    }

    // Sum points from all positions (use correct pool key names)
    ['offensive', 'defensive', 'rookie', 'goalie'].forEach(position => {
        if (teamData[position]) {
            teamData[position].forEach(player => {
                totalPoints += getPlayerPoints(player);
            });
        }
    });

    return totalPoints;
}

/**
 * Pointage « en direct » d'un patineur, a partir d'un sommaire de match.
 *
 * Meme bareme que les feuilles de match : la fonction delegue a
 * pointsFeuillePatineur(). Les sommaires en direct ne portent pas toujours les
 * bonus — bonusManquants() dit lesquels — et le total est alors PROVISOIRE.
 * Il bouge pendant la soiree et sert a suivre un match ; ce n'est pas le total
 * hebdomadaire exact, et rien ne doit le presenter comme tel.
 */
function skaterFantasyPointsTonight(s, bareme) {
    return pointsFeuillePatineur(s || {}, bareme);
}

/** Pointage « en direct » d'un gardien. Meme bareme, meme fonction. */
function goalieFantasyPointsTonight(s, bareme) {
    return pointsFeuilleGardien(s || {}, bareme);
}

/* ════════════════════════════════════════════════════════════════════════
 * POINTAGE CANONIQUE D'UNE FEUILLE DE MATCH
 *
 * Le même barème était appliqué à trois endroits : la finalisation
 * hebdomadaire, le détail par joueur, et le tableau de bord. Les trois
 * recopiaient la formule, et les trois ne l'appliquaient pas tout à fait
 * pareil — le pointage « en direct » d'un patineur oubliait les bonus
 * d'avantage numérique, d'infériorité et de but gagnant, que le pointage
 * issu des feuilles de match, lui, comptait. Deux surfaces affichaient donc
 * deux totaux pour la même semaine, sans que rien ne le signale.
 *
 * Une seule fonction désormais. Elle accepte les deux nommages qui circulent
 * dans le projet : les colonnes de la base (`power_play_goals`) et les champs
 * de l'API (`powerPlayGoals`).
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Version du barème.
 *
 * Un résultat de pointage doit dire selon quelles règles il a été calculé :
 * sans cela, une correction du barème réécrirait l'histoire en silence, et
 * personne ne saurait qu'un total de novembre et un total de mars ne sont
 * plus comparables. Elle est écrite sur chaque résultat finalisé.
 */
const VERSION_BAREME = '1.0.0';

/**
 * États de complétude d'un résultat.
 *
 * Zéro n'est une réponse valable que si les données confirment zéro. L'absence
 * de lignes ne distingue pas « n'a pas joué » de « pas encore ingéré » : c'est
 * exactement la confusion qui faisait finaliser des semaines sur des feuilles
 * manquantes.
 */
const COMPLETUDE = {
    DISPONIBLE: 'available',
    PARTIEL: 'partial',
    INDISPONIBLE: 'unavailable',
    SANS_OBJET: 'not_applicable'
};

/** Arrondi à la décimale, une seule fois, au même endroit pour tout le monde. */
function arrondi(valeur) {
    return Math.round((Number(valeur) || 0) * 10) / 10;
}

/** Lit un champ quel que soit son nommage (colonne de base ou champ d'API). */
function champ(ligne, ...noms) {
    for (const nom of noms) {
        if (ligne && ligne[nom] != null) return ligne[nom];
    }
    return 0;
}

/**
 * Une feuille de match de gardien, ou de patineur ?
 *
 * La position fait foi quand elle est là, et elle l'est toujours en base.
 * C'est important : les colonnes de gardien ont un DÉFAUT À ZÉRO, pas à NULL.
 * Une ligne de patineur porte donc `saves: 0`, et « a-t-il un champ d'arrêts ? »
 * répondrait oui pour tout le monde — chaque patineur serait pointé comme un
 * gardien, donc à 0 point plus 0,2 par arrêt inexistant.
 *
 * Le repli ne sert que si la position manque, et il exige alors un signe
 * POSITIF de gardien : une décision, des arrêts, ou des tirs reçus.
 */
function estGardien(ligne) {
    if (!ligne) return false;

    const position = ligne.position ?? ligne.positionCode;
    if (position != null && position !== '') return String(position).toUpperCase() === 'G';

    const decision = ligne.decision;
    const arrets = Number(ligne.saves) || 0;
    const tirsRecus = Number(ligne.shots_against ?? ligne.shotsAgainst) || 0;
    return (decision === 'W' || decision === 'L' || decision === 'O') || arrets > 0 || tirsRecus > 0;
}

/**
 * Points d'une feuille de match de patineur — bonus compris.
 *
 * L'avantage numérique, l'infériorité et le but gagnant s'ajoutent au but
 * lui-même : ce sont des bonus, pas des catégories séparées. Les oublier
 * sous-évaluait les patineurs les plus utilisés, et seulement sur certaines
 * surfaces.
 */
function pointsFeuillePatineur(ligne, bareme) {
    const B = valeursBareme(bareme);
    return arrondi(
        champ(ligne, 'goals') * B.goal +
        champ(ligne, 'assists') * B.assist +
        champ(ligne, 'shots') * B.shot +
        champ(ligne, 'plus_minus', 'plusMinus') * B.plusMinus +
        champ(ligne, 'power_play_goals', 'powerPlayGoals') * B.powerPlayGoal +
        champ(ligne, 'power_play_points', 'powerPlayPoints') * B.powerPlayPoint +
        champ(ligne, 'shorthanded_goals', 'shorthandedGoals') * B.shorthandedGoal +
        champ(ligne, 'shorthanded_points', 'shorthandedPoints') * B.shorthandedPoint +
        champ(ligne, 'game_winning_goals', 'gameWinningGoals') * B.gameWinningGoal
    );
}

/** Points d'une feuille de match de gardien. */
function pointsFeuilleGardien(ligne, bareme) {
    const B = valeursBareme(bareme);
    const decision = champ(ligne, 'decision');
    const blanchissages = champ(ligne, 'shutouts', 'shutout');
    return arrondi(
        (decision === 'W' ? B.win : 0) +
        (blanchissages ? Number(blanchissages) : 0) * B.shutout +
        champ(ligne, 'saves') * B.save +
        champ(ligne, 'goals_against', 'goalsAgainst') * B.goalsAgainst
    );
}

/** Points d'une feuille de match, quel que soit le poste. */
function pointsFeuilleDeMatch(ligne, bareme) {
    return estGardien(ligne) ? pointsFeuilleGardien(ligne, bareme) : pointsFeuillePatineur(ligne, bareme);
}

/**
 * Les moyennes de FPts d'un joueur, au barème de ce pool. Le relevé de nuit
 * (lib/releveSaison.js) garde sa saison sous chaque barème : `fpts` au
 * complet, `fptsSimple` et `fptsButeurs` aux deux autres. Tout ce qui lit
 * `fpts` (moyenne, rang, estimations) reçoit ainsi le bon total ; la forme
 * des 10 derniers matchs suit la même proportion. Un relevé d'avant les
 * barèmes est rendu tel quel.
 */
function statsSelonBareme(stats, bareme) {
    const cle = cleBareme(bareme);
    if (cle === BAREME_PAR_DEFAUT || !stats) return stats;
    const total = Number(stats[champFpts(cle)]);
    const complet = Number(stats.fpts);
    if (stats[champFpts(cle)] == null || !Number.isFinite(total)) return stats;
    const rapport = complet > 0 ? Math.max(0, total) / complet : 0;
    return {
        ...stats,
        fpts: total,
        ...(stats.recents ? { recents: { ...stats.recents, fpts: (Number(stats.recents.fpts) || 0) * rapport } } : {})
    };
}

/** Le champ du relevé qui porte les FPts de saison sous ce barème. */
function champFpts(cle) {
    return cle === BAREME_PAR_DEFAUT ? 'fpts' : `fpts${cle[0].toUpperCase()}${cle.slice(1)}`;
}



/* ════════════════════════════════════════════════════════════════════════
 * POINTAGE CUMULATIF D'UNE FEUILLE DE MATCH
 *
 * Un pool cumulatif compte les VRAIS points du hockey : un but, un point ;
 * une aide, un point. Evan Bouchard, 3 buts et 2 aides : 5 points — pas les
 * 17 du barème ci-dessus (tirs et différentiel compris), qui est celui du
 * tête-à-tête. L'accueil, le classement et ses colonnes 24 h / 7 j / 30 j
 * appliquaient pourtant ce barème-là aux pools cumulatifs, alors que leur
 * Total, lui, additionnait des buts et des aides : deux unités sur la même
 * ligne.
 *
 * Un gardien suit le barème de saison du cumulatif (goaliePoolPoints) :
 * c'est ce que le Total compte pour lui, match après match.
 * ════════════════════════════════════════════════════════════════════════ */

/** Les deux modes de pool, tels que `poolMode` les écrit. */
const MODES = { CUMULATIF: 'cumulative', H2H: 'head-to-head' };

/**
 * Buts + aides d'une ligne de patineur. Le champ `points` fait foi quand la
 * source le porte (feuille de la LNH, colonne de la base) ; sinon on le
 * dérive — il vaut buts + aides par définition.
 */
function pointsReelsPatineur(ligne) {
    if (!ligne) return 0;
    const points = Number(ligne.points);
    if (ligne.points != null && Number.isFinite(points)) return points;
    return (Number(champ(ligne, 'goals')) || 0) + (Number(champ(ligne, 'assists')) || 0);
}

/**
 * Points de pool cumulatif d'un gardien pour UN match : victoire 2,
 * victoire par blanchissage 5 (pas 7), défaite en prolongation 1. `shutouts` (colonne, journal de
 * la LNH) ou `shutout` (ligne du soir) — un blanchissage ne vaut qu'une fois.
 */
function pointsCumulatifsGardien(ligne) {
    if (!ligne) return 0;
    const decision = ligne.decision;
    return goaliePoolPoints({
        wins: decision === 'W' ? 1 : 0,
        otLosses: decision === 'O' || decision === 'OTL' ? 1 : 0,
        shutouts: Number(champ(ligne, 'shutouts', 'shutout')) > 0 ? 1 : 0
    });
}

/** Points de pool cumulatif d'une feuille de match, quel que soit le poste. */
function pointsCumulatifsFeuille(ligne) {
    return estGardien(ligne) ? pointsCumulatifsGardien(ligne) : pointsReelsPatineur(ligne);
}

/**
 * Le barème du mode : les vrais points pour un pool cumulatif (le mode par
 * défaut d'un pool), les points fantasy pour un tête-à-tête — inchangé.
 */
function pointsFeuilleSelonMode(ligne, mode, bareme) {
    return mode === MODES.H2H ? pointsFeuilleDeMatch(ligne, bareme) : pointsCumulatifsFeuille(ligne);
}

/**
 * Les champs de bonus absents d'une ligne de patineur.
 *
 * Le tableau de bord « ce soir » lit des sommaires de match qui ne portent pas
 * toujours les bonus. Le total reste utile — il bouge en direct — mais il n'est
 * pas le total hebdomadaire exact, et doit être annoncé comme provisoire
 * plutôt que présenté comme définitif.
 */
function bonusManquants(ligne) {
    const attendus = [
        ['power_play_goals', 'powerPlayGoals'],
        ['power_play_points', 'powerPlayPoints'],
        ['shorthanded_goals', 'shorthandedGoals'],
        ['shorthanded_points', 'shorthandedPoints'],
        ['game_winning_goals', 'gameWinningGoals']
    ];
    return attendus
        .filter(noms => noms.every(nom => !ligne || ligne[nom] == null))
        .map(noms => noms[0]);
}

/**
 * Assemble un résultat de pointage avec tout ce qui permet de le comparer.
 *
 * Un nombre seul ne veut rien dire : 42 points, sur quelle saison, quel mode,
 * quelle période, quel alignement, et sur des données complètes ou non ? Deux
 * chiffres identiques calculés sur deux bases différentes ne sont pas égaux,
 * et deux chiffres différents calculés sur la même base sont comparables.
 */
function resultatPointage({
    points, saison, mode, periode, baseAlignement,
    completude = COMPLETUDE.DISPONIBLE, sourceLe = null, detail = null,
    matchsAttendus = null, matchsRecus = null
}) {
    return {
        points: points == null ? null : arrondi(points),
        saison: saison || null,
        mode: mode || null,
        versionBareme: VERSION_BAREME,
        periode: periode || null,
        baseAlignement: baseAlignement || null,
        completude,
        matchsAttendus,
        matchsRecus,
        sourceLe: sourceLe || null,
        detail
    };
}

/**
 * Décide de l'état de complétude à partir de ce qu'on attendait et de ce qu'on
 * a reçu.
 *
 * `attendus` vient du calendrier de la LNH, pas des lignes reçues : compter
 * les lignes reçues pour décider si elles sont toutes là serait circulaire.
 * Sans calendrier connu, on ne prétend pas savoir — `unavailable` plutôt qu'un
 * zéro qui aurait l'air d'un résultat.
 */
function completudeDe({ attendus, recus }) {
    if (attendus === 0) return COMPLETUDE.SANS_OBJET;
    if (attendus == null) return recus > 0 ? COMPLETUDE.PARTIEL : COMPLETUDE.INDISPONIBLE;
    if (recus >= attendus) return COMPLETUDE.DISPONIBLE;
    if (recus > 0) return COMPLETUDE.PARTIEL;
    return COMPLETUDE.INDISPONIBLE;
}

/** Un résultat peut-il servir de base à une finalisation ? */
function finalisable(resultat) {
    return !!resultat && (resultat.completude === COMPLETUDE.DISPONIBLE ||
                          resultat.completude === COMPLETUDE.SANS_OBJET);
}

/* ────────────────────────────────────────────────────────────────────────
 * Export double — même motif que profanity.js. Le serveur fait un require(),
 * le navigateur reçoit les fonctions sur window : classement.js et accueil.js
 * appellent goaliePoolPoints() / clubPoolPoints() au lieu de recopier les
 * formules. Aucun de ces noms n'existait déjà côté client (vérifié).
 * ──────────────────────────────────────────────────────────────────────── */
(function () {
    const api = {
        FANTASY_SCORING,
        BAREMES,
        BAREME_PAR_DEFAUT,
        cleBareme,
        valeursBareme,
        statsSelonBareme,
        champFpts,
        VERSION_BAREME,
        COMPLETUDE,
        arrondi,
        estGardien,
        pointsFeuillePatineur,
        pointsFeuilleGardien,
        pointsFeuilleDeMatch,
        MODES,
        pointsReelsPatineur,
        pointsCumulatifsGardien,
        pointsCumulatifsFeuille,
        pointsFeuilleSelonMode,
        bonusManquants,
        resultatPointage,
        completudeDe,
        finalisable,
        goaliePoolPoints,
        clubPoolPoints,
        cleDeNom,
        CLUBS_RENOMMES,
        computeTeamSeasonScores,
        ajustementEquipe,
        lecteurPointsJoueur,
        getTeamWeeklyPoints,
        skaterFantasyPointsTonight,
        goalieFantasyPointsTonight
    };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;                 // serveur + tests (CommonJS)
    } else if (typeof window !== 'undefined') {
        Object.assign(window, api);           // navigateur
    }
})();
