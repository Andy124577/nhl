/**
 * Agents libres, liste des blessés (IR) et verrouillage du tête-à-tête.
 *
 * andy (2026-12-21) : dans un pool tête-à-tête, on peut prendre un joueur que
 * personne n'a (un agent libre) en laissant partir un des siens, et mettre un
 * joueur BLESSÉ sur une liste à part (IR) pour aller chercher quelqu'un à sa
 * place. Aucun joueur qui a déjà joué aujourd'hui, ou qui joue en ce moment,
 * ne peut changer d'équipe.
 *
 * Les règles, toutes ici :
 *
 *   - L'alignement reste toujours complet. Un agent libre prend la place d'un
 *     joueur de l'équipe, de la même catégorie (un défenseur pour un
 *     défenseur, une recrue pour une recrue), au même endroit : partant s'il
 *     remplace un partant, au banc s'il remplace un joueur de banc. Le joueur
 *     remplacé est libéré, ou va sur la liste IR s'il est blessé. Rien ne
 *     laisse donc un trou : le repêchage reste « terminé » (lib/draft.js
 *     compte les places).
 *   - La liste IR (`equipe.ir`) s'ajoute à l'alignement : ses joueurs ne
 *     marquent pas et n'occupent aucune place. Seul un joueur blessé selon le
 *     rapport des blessures (ESPN, Rotowire) peut y aller ; une suspension
 *     n'est pas une blessure. Deux places par défaut (`config.numIR`, 0 à 3).
 *   - Un joueur rétabli qui reste sur la liste IR bloque les ajouts de son
 *     équipe : sans cela, la liste servirait de banc de plus. On le remet dans
 *     l'alignement (« Réactiver », en libérant quelqu'un) ou on le libère.
 *   - Verrouillage : dès que le match de son club commence aujourd'hui, et
 *     jusqu'à minuit (heure de Toronto, lib/dates.js), un joueur ne peut ni
 *     arriver ni partir. Un joueur qui a déjà un changement prévu pour demain
 *     (banc, échange) est verrouillé aussi : sa place d'aujourd'hui n'est pas
 *     celle de l'alignement affiché, et la déplacer encore fausserait le
 *     pointage d'aujourd'hui.
 *   - Un mouvement permis compte tout de suite : il est daté d'aujourd'hui
 *     dans `lineupChanges` quand il touche un partant, et le pointage
 *     (lib/lineup.js, partantsLe) rend à chaque équipe exactement les jours où
 *     le joueur était à elle. Comme ni l'un ni l'autre n'a joué aujourd'hui,
 *     aucun point ne change de main.
 *
 *   - Au cumulatif, les agents libres sont une option du pool
 *     (`pool.agentsLibres = { max }`) : chaque équipe a droit à `max` ajouts
 *     dans la saison, sans liste IR. Les points déjà marqués ne changent pas
 *     de main : `equipe.ajustement` retient ce que le partant avait donné et
 *     retire ce que l'arrivant avait déjà (lib/scoring.js, ajustementEquipe).
 *
 * Pur : les matchs du jour, le relevé des joueurs et le rapport des blessures
 * arrivent en argument. Testé dans test/unit/agents-libres.test.js.
 */

'use strict';

const lineup = require('./lineup.js');
const { cle } = require('./choixAuto.js');

const CATEGORIES = ['offensive', 'defensive', 'goalie', 'rookie'];
const IR_DEFAUT = 2;
const IR_MAX = 3;
/** Les derniers mouvements gardés dans le pool, pour l'onglet Agents libres. */
const MOUVEMENTS_GARDES = 60;

const LIBELLES = { offensive: 'attaquant', defensive: 'défenseur', goalie: 'gardien', rookie: 'recrue' };
const nomDe = lineup.nomDe;

const erreur = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });

/** Places sur la liste IR. Zéro hors tête-à-tête. */
function quotaIR(pool) {
    if (!pool || pool.poolMode !== 'head-to-head') return 0;
    const brut = pool.config && pool.config.numIR;
    const n = parseInt(brut, 10);
    if (brut == null || brut === '' || !Number.isFinite(n)) return IR_DEFAUT;
    return Math.max(0, Math.min(IR_MAX, n));
}

const estCumulatif = pool => (pool && pool.poolMode) !== 'head-to-head';

/** Le nombre d'ajouts permis par équipe pour la saison : null sans limite (tête-à-tête), 0 si fermés. */
function limiteAjouts(pool) {
    if (!estCumulatif(pool)) return null;
    const max = Number(pool && pool.agentsLibres && pool.agentsLibres.max);
    return Number.isInteger(max) && max > 0 ? max : 0;
}

/** La liste IR d'une équipe, normalisée : `[{ nom, categorie, depuis }]`. */
function listeIR(equipe) {
    return ((equipe && equipe.ir) || [])
        .map(x => (typeof x === 'string' ? { nom: x, categorie: null, depuis: null } : x))
        .filter(x => x && x.nom);
}

/** Les clés de tous les joueurs qui appartiennent à une équipe du pool : partants, banc, IR. */
function clesPrises(pool) {
    const pris = new Set();
    const prendre = nom => { if (nom) pris.add(cle(nom)); };
    for (const equipe of Object.values((pool && pool.teams) || {})) {
        if (!equipe) continue;
        for (const c of CATEGORIES) for (const p of equipe[c] || []) prendre(nomDe(p));
        for (const b of equipe.bench || []) prendre(nomDe(b));
        for (const x of listeIR(equipe)) prendre(x.nom);
    }
    return pris;
}

/** Ce joueur est-il libre dans ce pool ? */
function estLibre(pool, nom) {
    return !!nom && !clesPrises(pool).has(cle(nom));
}

/**
 * Les catégories qu'un joueur peut occuper, d'après sa ligne du relevé
 * (/current-stats) : sa position, et « recrue » s'il l'est au sens du Calder.
 */
function categoriesPossibles(stats) {
    if (!stats) return [];
    const position = String(stats.position || '').toUpperCase();
    const categories = [];
    if (position === 'G') categories.push('goalie');
    else if (position === 'D') categories.push('defensive');
    else if (['C', 'L', 'R', 'F', 'LW', 'RW'].includes(position)) categories.push('offensive');
    if (stats.isRookie) categories.push('rookie');
    return categories;
}

/** Le club d'un joueur : le dernier d'une liste « TOR, MTL » (échangé en cours de saison). */
function clubDe(stats) {
    const brut = stats && stats.teamAbbrev;
    if (!brut) return null;
    const club = String(brut).split(',').pop().trim().toUpperCase();
    return /^[A-Z]{2,3}$/.test(club) ? club : null;
}

/**
 * L'état du match d'aujourd'hui de chaque club, d'après les matchs bruts de
 * la LNH (/v1/score/{jour}) : 'a-venir', 'en-cours' ou 'termine'. Un match
 * dont l'heure est passée compte comme commencé, même si le flux tarde à le
 * dire ; un match reporté ne verrouille personne.
 */
function etatsDesClubs(matchs, maintenant = Date.now()) {
    const etats = new Map();
    const instant = maintenant instanceof Date ? maintenant.getTime() : Number(maintenant);
    for (const g of matchs || []) {
        const etat = g.gameState || g.state;
        if (etat === 'PPD' || etat === 'CNCL' || etat === 'SUSP') continue;
        let valeur;
        if (etat === 'FINAL' || etat === 'OFF') valeur = 'termine';
        else if (etat === 'LIVE' || etat === 'CRIT') valeur = 'en-cours';
        else {
            const debut = Date.parse(g.startTimeUTC);
            valeur = Number.isFinite(debut) && debut <= instant ? 'en-cours' : 'a-venir';
        }
        const clubs = [g.awayTeam, g.homeTeam, g.away, g.home].map(c => c && c.abbrev).filter(Boolean);
        for (const club of clubs) {
            // Deux matchs le même jour (rare) : le plus avancé l'emporte.
            const avant = etats.get(club);
            if (!avant || RANG[valeur] > RANG[avant]) etats.set(club, valeur);
        }
    }
    return etats;
}
const RANG = { 'a-venir': 0, 'en-cours': 1, termine: 2 };

/** Ce joueur a-t-il un changement d'alignement qui ne compte qu'à partir de demain ou plus tard ? */
function changementEnAttente(equipe, nom, aujourdhui) {
    return ((equipe && equipe.lineupChanges) || [])
        .some(c => c && c.date > aujourdhui && (c.entre === nom || c.sort === nom));
}

/**
 * Pourquoi ce joueur ne peut pas bouger aujourd'hui, ou null.
 *   { code: 'joue' | 'a-joue' | 'en-attente', message }
 */
function verrouDe(nom, { club = null, etats = new Map(), equipe = null, aujourdhui = null } = {}) {
    const etat = club ? etats.get(club) : null;
    if (etat === 'en-cours') {
        return { code: 'joue', message: `${nom} joue en ce moment : il est verrouillé jusqu'à demain.` };
    }
    if (etat === 'termine') {
        return { code: 'a-joue', message: `${nom} a déjà joué aujourd'hui : il est verrouillé jusqu'à demain.` };
    }
    if (equipe && aujourdhui && changementEnAttente(equipe, nom, aujourdhui)) {
        return { code: 'en-attente', message: `${nom} a déjà un changement qui compte demain : réessaie demain.` };
    }
    return null;
}

/** Clé d'un nom du rapport des blessures (comme injuryNameKey, server.js). */
function cleBlessure(nom) {
    return String(nom || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z]+/g, ' ')
        .replace(/\b(jr|sr|ii|iii|iv)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * La blessure d'un joueur dans le rapport, ou null. Le rapport ne porte aucun
 * identifiant LNH : on rapproche par le nom, et par le club quand les deux le
 * disent (deux Sebastian Aho jouent dans la LNH).
 */
function blessureDans(rapport, nom, club = null) {
    const voulu = cleBlessure(nom);
    if (!voulu) return null;
    const candidats = (rapport || []).filter(b => b && cleBlessure(b.playerName) === voulu);
    if (!candidats.length) return null;
    return candidats.find(b => !club || !b.team || b.team === club) || null;
}

/** Une blessure, pas une suspension. */
function estBlesse(blessure) {
    if (!blessure) return false;
    return !/suspen/i.test(String(blessure.status || '')) && !/suspen/i.test(String(blessure.injuryType || ''));
}

/** Où est ce joueur dans l'équipe : partant, banc ou IR, avec sa catégorie ; null s'il n'y est pas. */
function placeDe(equipe, nom) {
    if (!equipe || !nom) return null;
    for (const categorie of CATEGORIES) {
        const indice = (equipe[categorie] || []).findIndex(p => nomDe(p) === nom);
        if (indice >= 0) return { zone: 'partant', categorie, indice };
    }
    const indiceBanc = lineup.banc(equipe).findIndex(b => b.nom === nom);
    if (indiceBanc >= 0) return { zone: 'banc', categorie: lineup.banc(equipe)[indiceBanc].categorie, indice: indiceBanc };
    const indiceIR = listeIR(equipe).findIndex(x => x.nom === nom);
    if (indiceIR >= 0) return { zone: 'ir', categorie: listeIR(equipe)[indiceIR].categorie, indice: indiceIR };
    return null;
}

/** Les joueurs de la liste IR qui ne sont plus blessés (vide si le rapport manque). */
function retablisSurIR(equipe, contexte) {
    if (!contexte.blessesConnus) return [];
    return listeIR(equipe).filter(x => {
        const club = clubDe(contexte.statsDe(x.nom));
        return !estBlesse(contexte.blessureDe(x.nom, club));
    }).map(x => x.nom);
}

/** Le verrou d'un joueur de l'équipe (ou libre), avec son club tiré du relevé. */
function verrouJoueur(nom, equipe, contexte) {
    return verrouDe(nom, {
        club: clubDe(contexte.statsDe(nom)),
        etats: contexte.etats,
        equipe,
        aujourdhui: contexte.aujourdhui
    });
}

/** Le joueur peut-il occuper cette catégorie ? Sa ligne du relevé décide ; sans elle, sa catégorie d'origine. */
function peutOccuper(stats, categorieOrigine, categorie) {
    const possibles = categoriesPossibles(stats);
    if (possibles.length) return possibles.includes(categorie);
    return categorieOrigine === categorie;
}

function refusCategorie(nom, categorie) {
    return categorie === 'rookie'
        ? erreur(400, `Seule une recrue peut prendre la place d'une recrue : ${nom} n'en est pas une.`)
        : erreur(400, `${nom} ne peut pas prendre la place d'un ${LIBELLES[categorie] || 'joueur de cette catégorie'}.`);
}

/** Met `nom` à la place `place` de l'équipe (partant ou banc, même catégorie). */
function occuper(equipe, place, nom) {
    if (place.zone === 'partant') {
        equipe[place.categorie][place.indice] = nom;
    } else {
        equipe.bench[place.indice] = { nom, categorie: place.categorie };
    }
}

/** Garde la trace d'un mouvement dans le pool (les plus récents d'abord à l'affichage). */
function noterMouvement(pool, mouvement) {
    if (!Array.isArray(pool.mouvements)) pool.mouvements = [];
    pool.mouvements.push(mouvement);
    if (pool.mouvements.length > MOUVEMENTS_GARDES) pool.mouvements.splice(0, pool.mouvements.length - MOUVEMENTS_GARDES);
}

/** Les contrôles communs avant de laisser partir `retrait` pour la liste IR. */
function refusVersIR(pool, equipe, retrait, contexte, { libereUnePlace = false } = {}) {
    if (!contexte.blessesConnus) {
        return erreur(503, "Le rapport des blessures est indisponible : réessaie dans quelques minutes.");
    }
    const club = clubDe(contexte.statsDe(retrait));
    if (!estBlesse(contexte.blessureDe(retrait, club))) {
        return erreur(400, `Seuls les joueurs blessés peuvent aller sur la liste IR : ${retrait} ne l'est pas.`);
    }
    const quota = quotaIR(pool);
    const occupees = listeIR(equipe).length - (libereUnePlace ? 1 : 0);
    if (occupees >= quota) {
        return erreur(409, quota
            ? `Ta liste IR est pleine (${listeIR(equipe).length}/${quota}).`
            : "Ce pool n'a pas de liste IR.");
    }
    return null;
}

/**
 * Prendre un agent libre à la place d'un joueur de l'équipe.
 *
 *   joueur   : la ligne du relevé de l'agent libre (/current-stats)
 *   retrait  : le nom du joueur de l'équipe qui lui laisse sa place
 *   versIR   : le joueur remplacé va sur la liste IR au lieu d'être libéré
 *   contexte : { aujourdhui, maintenant, etats, statsDe, blessureDe, blessesConnus, par,
 *                pointsDe } — `pointsDe` (nom → points de la saison) sert au cumulatif seulement
 *
 * Modifie le pool. Renvoie { ok, ajout, retrait, versIR, categorie, place, date } ou { ok: false, code, message }.
 */
function ajouterAgentLibre(pool, nomEquipe, { joueur, retrait, versIR = false, contexte }) {
    const equipe = pool && pool.teams && pool.teams[nomEquipe];
    if (!equipe) return erreur(404, "Équipe introuvable.");
    const ajout = joueur && joueur.playerName;
    if (!ajout) return erreur(404, "Joueur introuvable dans les statistiques de la saison.");
    const limite = limiteAjouts(pool);
    if (limite === 0) return erreur(400, "Les agents libres sont fermés dans ce pool.");
    const faits = Number(equipe.ajouts) || 0;
    if (limite && faits >= limite) {
        return erreur(409, `Tu as fait tes ${limite} ajouts de la saison.`, { raison: 'limite' });
    }
    if (limite && typeof contexte.pointsDe !== 'function') {
        return erreur(503, "Les points de la saison sont indisponibles : réessaie dans un instant.");
    }
    if (!estLibre(pool, ajout)) return erreur(409, `${ajout} appartient déjà à une équipe de ce pool.`);

    const place = placeDe(equipe, retrait);
    if (!place) return erreur(404, `${retrait} n'est pas dans ton équipe.`);
    if (place.zone === 'ir') {
        return erreur(400, `${retrait} est sur la liste IR : libère-le, ou réactive-le, depuis Mon équipe.`);
    }
    if (!CATEGORIES.includes(place.categorie)) return erreur(400, `La place de ${retrait} n'a pas de position connue.`);
    if (!peutOccuper(joueur, null, place.categorie)) return refusCategorie(ajout, place.categorie);

    if (versIR) {
        const refus = refusVersIR(pool, equipe, retrait, contexte);
        if (refus) return refus;
    }
    const retablis = retablisSurIR(equipe, contexte);
    if (retablis.length) {
        return erreur(409, `${retablis[0]} n'est plus blessé : remets-le dans ton alignement, ou libère-le, avant d'ajouter un agent libre.`,
            { raison: 'ir_retabli', joueur: retablis[0] });
    }

    const verrouAjout = verrouDe(ajout, { club: clubDe(joueur), etats: contexte.etats });
    if (verrouAjout) return erreur(409, verrouAjout.message, { verrou: verrouAjout.code, joueur: ajout });
    const verrouRetrait = verrouJoueur(retrait, equipe, contexte);
    if (verrouRetrait) return erreur(409, verrouRetrait.message, { verrou: verrouRetrait.code, joueur: retrait });

    const date = contexte.aujourdhui;
    if (limite) {
        equipe.ajouts = faits + 1;
        equipe.ajustement = (Number(equipe.ajustement) || 0) + contexte.pointsDe(retrait) - contexte.pointsDe(ajout);
    }
    occuper(equipe, place, ajout);
    if (versIR) {
        if (!Array.isArray(equipe.ir)) equipe.ir = [];
        equipe.ir.push({ nom: retrait, categorie: place.categorie, depuis: date });
    }
    if (place.zone === 'partant') {
        lineup.noterChangement(equipe, {
            date, entre: ajout, sort: retrait, categorie: place.categorie,
            type: versIR ? 'ir' : 'agent-libre', par: contexte.par, maintenant: contexte.maintenant
        });
    }
    noterMouvement(pool, {
        date, faitLe: new Date(contexte.maintenant || Date.now()).toISOString(),
        equipe: nomEquipe, type: 'ajout', ajout, retrait, versIR: !!versIR, categorie: place.categorie, par: contexte.par || null
    });
    return {
        ok: true, ajout, retrait, versIR: !!versIR, categorie: place.categorie, place: place.zone, date,
        ...(limite ? { restants: limite - faits - 1 } : {})
    };
}

/**
 * Remettre un joueur de la liste IR dans l'alignement, à la place d'un joueur
 * de la même catégorie, qui est libéré (ou va à son tour sur la liste IR s'il
 * est blessé).
 */
function reactiverIR(pool, nomEquipe, { joueur, retrait, versIR = false, contexte }) {
    const equipe = pool && pool.teams && pool.teams[nomEquipe];
    if (!equipe) return erreur(404, "Équipe introuvable.");
    const surIR = placeDe(equipe, joueur);
    if (!surIR || surIR.zone !== 'ir') return erreur(404, `${joueur} n'est pas sur ta liste IR.`);

    const place = placeDe(equipe, retrait);
    if (!place || place.zone === 'ir') return erreur(404, `${retrait} n'est pas dans ton alignement.`);
    if (!CATEGORIES.includes(place.categorie)) return erreur(400, `La place de ${retrait} n'a pas de position connue.`);
    if (!peutOccuper(contexte.statsDe(joueur), surIR.categorie, place.categorie)) return refusCategorie(joueur, place.categorie);

    if (versIR) {
        const refus = refusVersIR(pool, equipe, retrait, contexte, { libereUnePlace: true });
        if (refus) return refus;
    }

    for (const nom of [joueur, retrait]) {
        const verrou = verrouJoueur(nom, equipe, contexte);
        if (verrou) return erreur(409, verrou.message, { verrou: verrou.code, joueur: nom });
    }

    const date = contexte.aujourdhui;
    equipe.ir = listeIR(equipe).filter(x => x.nom !== joueur);
    occuper(equipe, place, joueur);
    if (versIR) equipe.ir.push({ nom: retrait, categorie: place.categorie, depuis: date });
    if (place.zone === 'partant') {
        lineup.noterChangement(equipe, {
            date, entre: joueur, sort: retrait, categorie: place.categorie,
            type: 'retour-ir', par: contexte.par, maintenant: contexte.maintenant
        });
    }
    noterMouvement(pool, {
        date, faitLe: new Date(contexte.maintenant || Date.now()).toISOString(),
        equipe: nomEquipe, type: 'retour-ir', ajout: joueur, retrait, versIR: !!versIR, categorie: place.categorie, par: contexte.par || null
    });
    return { ok: true, ajout: joueur, retrait, versIR: !!versIR, categorie: place.categorie, place: place.zone, date };
}

/** Libérer un joueur de la liste IR : il redevient agent libre. Il ne marquait pas : rien d'autre ne bouge. */
function libererIR(pool, nomEquipe, { joueur, contexte }) {
    const equipe = pool && pool.teams && pool.teams[nomEquipe];
    if (!equipe) return erreur(404, "Équipe introuvable.");
    if (!listeIR(equipe).some(x => x.nom === joueur)) return erreur(404, `${joueur} n'est pas sur ta liste IR.`);
    equipe.ir = listeIR(equipe).filter(x => x.nom !== joueur);
    noterMouvement(pool, {
        date: contexte.aujourdhui, faitLe: new Date(contexte.maintenant || Date.now()).toISOString(),
        equipe: nomEquipe, type: 'liberation', ajout: null, retrait: joueur, versIR: false, categorie: null, par: contexte.par || null
    });
    return { ok: true, retrait: joueur };
}

/**
 * La date à laquelle un échange de joueurs compte : aujourd'hui si aucun des
 * joueurs échangés n'a commencé à jouer aujourd'hui ni n'a de changement en
 * attente ; demain sinon. Sans état des matchs (flux muet), demain : c'est
 * toujours juste, au pire un jour plus tard.
 */
function dateEffetEchange(pool, paires, contexte) {
    const demain = require('./dates.js').ajouterJours(contexte.aujourdhui, 1);
    if (!contexte.etats) return demain;
    for (const { nom, equipe } of paires) {
        if (verrouJoueur(nom, pool.teams[equipe], contexte)) return demain;
    }
    return contexte.aujourdhui;
}

module.exports = {
    CATEGORIES,
    IR_DEFAUT,
    IR_MAX,
    MOUVEMENTS_GARDES,
    quotaIR,
    limiteAjouts,
    listeIR,
    clesPrises,
    estLibre,
    categoriesPossibles,
    clubDe,
    etatsDesClubs,
    changementEnAttente,
    verrouDe,
    cleBlessure,
    blessureDans,
    estBlesse,
    placeDe,
    retablisSurIR,
    ajouterAgentLibre,
    reactiverIR,
    libererIR,
    dateEffetEchange
};
