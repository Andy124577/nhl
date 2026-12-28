/**
 * Le vocabulaire de l'activité et des notifications.
 *
 * Deux choses vivent ici, et rien d'autre : les types d'événements qu'on sait
 * écrire, et la fabrication des clés de déduplication. Aucune écriture, aucune
 * base — c'est ce qui permet de vérifier en test qu'un réessai produit la même
 * clé, donc une seule ligne, sans monter un Postgres.
 *
 * La clé de déduplication est la pièce maîtresse. Une notification se crée
 * dans la transaction qui change l'état source ; si cette transaction est
 * rejouée (réseau incertain, double clic, redémarrage d'un travail de fond),
 * elle doit retrouver exactement la même clé. Une clé qui contiendrait
 * l'horodatage courant, ou un identifiant aléatoire, produirait une deuxième
 * ligne à chaque réessai — c'est-à-dire une deuxième alerte pour le même fait.
 *
 * Corollaire : la clé se dérive uniquement de faits stables — identifiant de
 * pool, saison, numéro de semaine, indice de choix, identifiant d'échange.
 * Jamais de `Date.now()`.
 */

'use strict';

/** Types d'activité de pool écrits en V1. */
const ACTIVITE = {
    CHOIX: 'pick',
    REPECHAGE_TERMINE: 'draft_complete',
    REPECHAGE_DEMARRE: 'draft_started',
    ANNONCE_OUVERTE: 'listing_activated',
    ANNONCE_RETIREE: 'listing_removed',
    ECHANGE_CONCLU: 'trade_completed',
    SEMAINE_FINALISEE: 'h2h_week_finalized'
};

/** Types de notification écrits en V1. */
const NOTIFICATION = {
    VOTRE_TOUR: 'turn_current',
    CHOIX_AUTO: 'pick_auto',
    REPECHAGE_DEMARRE: 'draft_started',
    REPECHAGE_PREVU: 'draft_scheduled',
    REPECHAGE_MANQUE: 'draft_schedule_missed',
    ECHANGE_RECU: 'trade_received',
    ECHANGE_RESULTAT: 'trade_result',
    NOUVELLE_SEMAINE: 'week_new',
    RELEVE: 'organizer_second',
    CHAMPION: 'playoffs_champion',
    MESSAGE_SIGNALE: 'message_reported'
};

/**
 * Durée de vie d'une alerte « c'est votre tour ».
 *
 * Une alerte de tour périmée doit cesser de paraître actionnable même si
 * personne ne l'a lue : la pastille ne doit pas réclamer indéfiniment une
 * action qui n'existe plus. Elle reste consultable dans l'historique, elle ne
 * compte simplement plus.
 */
const EXPIRATION_TOUR_MS = 24 * 60 * 60 * 1000;

/** Normalise un fragment de clé : pas d'espace, longueur bornée. */
function fragment(valeur) {
    return String(valeur == null ? '' : valeur)
        .normalize('NFKD')
        .replace(/\s+/g, '_')
        .slice(0, 60);
}

/** Assemble une clé de déduplication stable. */
function cle(...parties) {
    return parties.map(fragment).join(':');
}

/**
 * Clés d'activité. Chacune ne dépend que de faits qui ne bougent pas.
 *
 * Le choix est identifié par (pool, indice de tour) : au renversement du
 * serpentin, la même équipe choisit deux fois de suite, mais jamais sur le
 * même indice — c'est ce qui distingue « deuxième choix légitime » de
 * « requête rejouée ».
 */
const clesActivite = {
    choix: (poolId, pickIndex) => cle('pick', poolId, pickIndex),
    repechageTermine: (poolId) => cle('draft_done', poolId),
    repechageDemarre: (poolId) => cle('draft_start', poolId),
    annonceOuverte: (poolId, listingId) => cle('listing_on', poolId, listingId),
    annonceRetiree: (poolId, listingId) => cle('listing_off', poolId, listingId),
    echangeConclu: (poolId, tradeId) => cle('trade_done', poolId, tradeId),
    semaineFinalisee: (poolId, saison, semaine, revision = 1) =>
        cle('week', poolId, saison, semaine, `r${revision}`)
};

/**
 * Clés de notification. Portées par destinataire — la contrainte d'unicité de
 * la table est `(destinataire, clé)`, donc la même clé peut servir à plusieurs
 * personnes pour le même fait.
 */
const clesNotification = {
    votreTour: (poolId, pickIndex) => cle('turn', poolId, pickIndex),
    choixAuto: (poolId, pickIndex) => cle('pick_auto', poolId, pickIndex),
    repechageDemarre: (poolId) => cle('draft_start', poolId),
    // La date fait partie de la clé : la déplacer est un fait nouveau, qui
    // mérite sa propre alerte ; la réenregistrer telle quelle, non.
    repechagePrevu: (poolId, date) => cle('draft_sched', poolId, date),
    repechageManque: (poolId, date) => cle('draft_missed', poolId, date),
    echangeRecu: (tradeId) => cle('trade_in', tradeId),
    echangeResultat: (tradeId, statut) => cle('trade_res', tradeId, statut),
    // La date de la prise de relève : une autre, plus tard, est un autre fait.
    releve: (poolId, date) => cle('releve', poolId, date),
    champion: (poolId, saison) => cle('champion', poolId, saison),
    messageSignale: (messageId) => cle('msg_report', messageId),
    nouvelleSemaine: (poolId, saison, semaine) => cle('week_new', poolId, saison, semaine)
};

/**
 * Les alertes « c'est votre tour » de l'équipe qui a la main, prêtes pour
 * `journal.notifier()`.
 *
 * Une par membre de l'équipe. La clé porte l'indice du tour : au renversement
 * du serpentin la même équipe est alertée deux fois, mais pour deux tours
 * différents — ce qui est exact. Le même tour, lui, n'alerte qu'une fois, qu'il
 * s'ouvre au départ du repêchage ou après le choix précédent.
 */
function alertesTour({ data, poolId, poolName, maintenant = Date.now() }) {
    const pickIndex = (data && data.currentPickIndex) || 0;
    const equipe = data && Array.isArray(data.draftOrder) ? data.draftOrder[pickIndex] : null;
    const membres = (equipe && data.teams && data.teams[equipe] && data.teams[equipe].members) || [];
    const limiteMs = Number(data && data.pickTimeLimitMs) || 0;
    return membres.map(membre => ({
        recipient: membre,
        poolId,
        type: NOTIFICATION.VOTRE_TOUR,
        subject: { poolName, teamName: equipe, pickIndex, ...(limiteMs ? { limiteMs } : {}) },
        expiresAt: new Date(maintenant + EXPIRATION_TOUR_MS),
        dedupKey: clesNotification.votreTour(poolId, pickIndex)
    }));
}

/**
 * Destination d'une notification : où elle mène quand on clique.
 *
 * Une seule fonction, côté serveur, partagée par la cloche, le bandeau, la
 * page d'accueil et le fil d'activité. Avant, chaque surface recalculait son
 * lien à sa façon, et deux d'entre elles pouvaient donc mener ailleurs pour la
 * même alerte.
 *
 * Le pool est toujours dans la destination : changer de pool doit se faire
 * AVANT de viser un élément précis, sinon l'écran cible s'ouvre sur le pool
 * précédent.
 */
function destination(notification) {
    const sujet = (notification && notification.subject) || {};
    const pool = notification && notification.poolName;

    switch (notification && notification.type) {
        case NOTIFICATION.REPECHAGE_DEMARRE:
            // Un repêchage automatique est déjà joué : on va voir le
            // classement, ses choix par-dessus (classement.js, ?recap=1).
            if (sujet.auto) return { page: 'classement.html', pool, params: { recap: 1 } };
            return { page: 'draftActif.html', pool, params: {} };

        case NOTIFICATION.VOTRE_TOUR:
        case NOTIFICATION.CHOIX_AUTO:
            return { page: 'draftActif.html', pool, params: {} };

        case NOTIFICATION.REPECHAGE_PREVU:
        case NOTIFICATION.REPECHAGE_MANQUE:
            return { page: 'repechage.html', pool, params: {} };

        case NOTIFICATION.RELEVE:
            return { page: 'pool.html', pool, params: { onglet: 'regles' } };

        case NOTIFICATION.MESSAGE_SIGNALE:
            return { page: 'recents.html', pool, params: { vue: 'discussion' } };

        case NOTIFICATION.ECHANGE_RECU:
            return { page: 'trade.html', pool, params: { tradeId: sujet.tradeId, vue: 'recues' } };

        case NOTIFICATION.ECHANGE_RESULTAT:
            return { page: 'trade.html', pool, params: { tradeId: sujet.tradeId, vue: 'historique' } };

        // L'alerte annonce les résultats de la semaine qui vient de finir :
        // elle mène à cette semaine-là, figée, avec ses faits saillants.
        case NOTIFICATION.CHAMPION:
            return { page: 'classement.html', pool, params: { onglet: 'h2h', semaine: sujet.weekNumber || undefined } };

        case NOTIFICATION.NOUVELLE_SEMAINE: {
            const numero = Number(sujet.weekNumber);
            // Quand les séries s'ouvrent, on veut voir qui joue contre qui.
            const close = sujet.serie ? numero : numero > 1 ? numero - 1 : numero;
            return { page: 'classement.html', pool, params: { onglet: 'h2h', semaine: close || undefined } };
        }

        default:
            return { page: 'index.html', pool, params: {} };
    }
}

/** La destination sous forme d'URL relative, prête à poser dans un lien. */
function urlDestination(notification) {
    const cible = destination(notification);
    const params = new URLSearchParams();
    if (cible.pool) params.set('pool', cible.pool);
    for (const [nom, valeur] of Object.entries(cible.params || {})) {
        if (valeur !== undefined && valeur !== null && valeur !== '') params.set(nom, String(valeur));
    }
    const requete = params.toString();
    return requete ? `${cible.page}?${requete}` : cible.page;
}


/* ────────────────────────────────────────────────────────────────────────
 * PRÉSENTATION
 *
 * Un seul endroit décide de ce qu'une notification DIT et de l'endroit où elle
 * MÈNE. Avant, la cloche, le bandeau, l'accueil et le fil d'activité
 * composaient chacun leur texte et leur lien : deux surfaces pouvaient donc
 * annoncer le même fait différemment, ou mener ailleurs.
 *
 * Pur, donc testable, et partagé par le serveur et le navigateur.
 * ──────────────────────────────────────────────────────────────────────── */

/**
 * Identifiant stable côté client.
 *
 * Volontairement identique au schéma que la cloche utilisait déjà
 * (`trade:<id>`, `draft:<pool>`, `turn:<pool>:<tour>`). C'est ce qui permet à
 * l'historique local existant de reconnaître ses propres entrées et d'en
 * conserver l'état de lecture, au lieu de faire apparaître un doublon non lu
 * pour chaque notification déjà vue.
 */
function idClient(notification) {
    const sujet = (notification && notification.subject) || {};
    const pool = (notification && notification.poolName) || sujet.poolName || '';

    switch (notification && notification.type) {
        case NOTIFICATION.ECHANGE_RECU:      return `trade:${sujet.tradeId}`;
        case NOTIFICATION.ECHANGE_RESULTAT:  return `traderes:${sujet.tradeId}:${sujet.resultat || ''}`;
        case NOTIFICATION.REPECHAGE_DEMARRE: return `draft:${pool}`;
        case NOTIFICATION.REPECHAGE_PREVU:   return `draftsched:${pool}:${sujet.date || ''}`;
        case NOTIFICATION.REPECHAGE_MANQUE:  return `draftmissed:${pool}:${sujet.date || ''}`;
        case NOTIFICATION.RELEVE:            return `releve:${pool}:${sujet.date || ''}`;
        case NOTIFICATION.MESSAGE_SIGNALE:   return `msgreport:${pool}:${sujet.messageId}`;
        case NOTIFICATION.VOTRE_TOUR:        return `turn:${pool}:${sujet.pickIndex}`;
        case NOTIFICATION.CHOIX_AUTO:        return `autopick:${pool}:${sujet.pickIndex}`;
        case NOTIFICATION.CHAMPION:          return `champion:${pool}:${sujet.season || ''}`;
        case NOTIFICATION.NOUVELLE_SEMAINE:  return `week:${pool}:${sujet.weekNumber}`;
        default:                             return `notif:${notification && notification.id}`;
    }
}

/** Catégorie d'affichage, pour l'icône et le regroupement. */
function categorie(type) {
    if (type === NOTIFICATION.ECHANGE_RECU || type === NOTIFICATION.ECHANGE_RESULTAT) return 'echange';
    if (type === NOTIFICATION.NOUVELLE_SEMAINE || type === NOTIFICATION.CHAMPION) return 'semaine';
    return 'repechage';
}

/**
 * « samedi 4 octobre à 20 h » : la date d'un repêchage, lue à l'heure du
 * pool (lib/dates.js). Le texte d'une alerte se compose côté serveur, qui
 * ignore le fuseau de chacun ; celui des partisans est le seul qu'on puisse
 * annoncer sans se tromper pour la plupart.
 */
const FORMAT_DATE_REPECHAGE = new Intl.DateTimeFormat('fr-CA', {
    timeZone: 'America/Toronto', weekday: 'long', day: 'numeric', month: 'long',
    hour: 'numeric', minute: '2-digit'
});

function dateRepechage(iso) {
    const instant = Date.parse(iso);
    if (!Number.isFinite(instant)) return null;
    return FORMAT_DATE_REPECHAGE.format(new Date(instant)).replace(/ h 00$/, ' h');
}

/**
 * Ce que la notification dit.
 *
 * `urgent` est réservé à ce qui attend vraiment une action de la personne : son
 * tour de repêchage, une offre à laquelle répondre. Un résultat ou une nouvelle
 * semaine s'annoncent, ils ne réclament rien — et une pastille qui crie pour
 * tout ne dit plus rien.
 */
function presenter(notification) {
    const sujet = (notification && notification.subject) || {};
    // Le pool n'entre pas dans les phrases : chaque surface le montre déjà à
    // côté, et le répéter allongeait chaque ligne pour rien.
    const expiree = !!(notification && notification.expiresAt &&
                       new Date(notification.expiresAt).getTime() <= Date.now());

    switch (notification && notification.type) {
        case NOTIFICATION.VOTRE_TOUR:
            return expiree
                ? {
                    titre: 'Ton tour de repêchage est passé',
                    detail: 'Le repêchage a avancé.',
                    action: 'Voir les choix',
                    urgent: false
                }
                : {
                    titre: "C'est à ton tour de choisir",
                    // Un repêchage chronométré le dit : l'absence a une suite.
                    detail: Number(sujet.limiteMs) > 0
                        ? `Tu as ${Math.round(sujet.limiteMs / 60000)} minutes, sinon Fantazy choisira pour toi.`
                        : 'Les autres équipes attendent ton choix.',
                    action: 'Choisir un joueur',
                    urgent: true
                };

        case NOTIFICATION.CHOIX_AUTO:
            return {
                titre: 'Fantazy a choisi pour toi',
                // parCreateur : la personne qui a créé le pool a débloqué un
                // tour qui traînait (repêchage sans limite de temps).
                detail: sujet.player
                    ? `${sujet.parCreateur ? 'Ton tour traînait' : 'Le temps était écoulé'} : ${sujet.player} rejoint ton équipe.`
                    : `${sujet.parCreateur ? 'Ton tour traînait' : 'Le temps était écoulé'} et il ne restait rien à prendre : ton tour est passé.`,
                action: 'Voir le repêchage',
                urgent: false
            };

        case NOTIFICATION.REPECHAGE_DEMARRE:
            if (sujet.auto) {
                return {
                    titre: 'Repêchage automatique terminé',
                    detail: 'Fantazy a choisi pour toutes les équipes. Ton alignement est prêt.',
                    action: 'Voir les sélections',
                    urgent: false
                };
            }
            return {
                titre: 'Repêchage commencé',
                detail: 'Les équipes choisissent leurs joueurs.',
                action: 'Rejoindre le repêchage',
                urgent: false
            };

        case NOTIFICATION.REPECHAGE_PREVU: {
            const quand = dateRepechage(sujet.date);
            return {
                titre: 'Date du repêchage fixée',
                detail: quand ? `Le repêchage commencera le ${quand}.` : 'Le repêchage a maintenant une date.',
                action: 'Voir le repêchage',
                urgent: false
            };
        }

        case NOTIFICATION.REPECHAGE_MANQUE:
            return {
                titre: "Le repêchage prévu n'a pas démarré",
                detail: `${sujet.raison || 'Il manquait des équipes.'} Lance-le quand vous serez prêts, ou choisis une autre date.`,
                action: 'Préparer le repêchage',
                urgent: false
            };

        case NOTIFICATION.MESSAGE_SIGNALE:
            return {
                titre: 'Un message signalé dans ton pool',
                detail: `Un message de ${sujet.auteur || 'un membre'} a été signalé. Tu peux le retirer.`,
                action: 'Voir la discussion',
                urgent: false
            };

        case NOTIFICATION.RELEVE:
            return {
                titre: 'Un deuxième organisateur dans ton pool',
                detail: `${sujet.username || 'Un membre'} peut maintenant gérer le pool, en l’absence de ${sujet.createur || 'l’organisateur'}.`,
                action: 'Voir le pool',
                urgent: false
            };

        case NOTIFICATION.ECHANGE_RECU: {
            if (notification && notification.resolvedAt) {
                return {
                    titre: 'Échange clôturé',
                    detail: 'Rien à faire de ton côté.',
                    action: 'Voir le suivi',
                    urgent: false
                };
            }
            const detail = (sujet.offering && sujet.receiving)
                ? `${sujet.fromTeam} t’offre ${sujet.offering} contre ${sujet.receiving}.`
                : `${sujet.fromTeam || 'Une équipe'} te propose un échange.`;
            return {
                titre: "Nouvelle offre d'échange",
                detail: `${detail} Ta réponse est attendue.`,
                action: "Voir l'offre",
                urgent: true
            };
        }

        case NOTIFICATION.ECHANGE_RESULTAT:
            return {
                titre: sujet.resultat === 'accepte' ? 'Échange accepté' : 'Échange refusé',
                detail: sujet.resultat === 'accepte'
                    ? `L'échange entre ${sujet.fromTeam} et ${sujet.toTeam} est conclu.`
                    : `La proposition entre ${sujet.fromTeam} et ${sujet.toTeam} n'a pas abouti.`,
                action: 'Voir le suivi',
                urgent: false
            };

        case NOTIFICATION.CHAMPION:
            return {
                titre: `${sujet.champion} gagne les séries`,
                detail: sujet.finaliste ? `La finale contre ${sujet.finaliste} est terminée.` : 'La finale est terminée.',
                action: 'Voir la finale',
                urgent: false
            };

        case NOTIFICATION.NOUVELLE_SEMAINE:
            if (sujet.serie === 'demi' || sujet.serie === 'finale') {
                return {
                    titre: sujet.serie === 'demi' ? 'Les séries commencent' : 'C’est la semaine de la finale',
                    detail: sujet.serie === 'demi'
                        ? 'Les 4 premiers du classement s’affrontent en demi-finale.'
                        : 'Les gagnants des demi-finales jouent pour le titre.',
                    action: 'Voir les duels',
                    urgent: false
                };
            }
            return {
                titre: `Semaine ${sujet.weekNumber} commencée`,
                detail: 'Les résultats de la semaine passée sont au classement.',
                action: 'Voir les résultats',
                urgent: false
            };

        default:
            return { titre: 'Nouvelle activité', detail: '', action: 'Ouvrir', urgent: false };
    }
}

/**
 * Les deux équipes d'un échange encore d'actualité, dans l'ordre de l'offre.
 *
 * La cloche les pose face à face (« A ⇄ B ») à la place d'une phrase : c'est
 * plus court à lire et dit l'essentiel. Une offre traitée n'en a plus besoin —
 * elle n'attend plus rien, et sa ligne le dit simplement.
 */
function equipesEchange(notification) {
    const sujet = notification.subject || {};
    const actuel = notification.type === NOTIFICATION.ECHANGE_RESULTAT
        || (notification.type === NOTIFICATION.ECHANGE_RECU && !notification.resolvedAt);
    return actuel && sujet.fromTeam && sujet.toTeam ? [sujet.fromTeam, sujet.toTeam] : null;
}

/**
 * La notification telle que la cloche, le bandeau et l'accueil la consomment.
 *
 * `read` et `resolue` sont deux choses distinctes, et le restent : lire une
 * offre ne la fait pas disparaître de la liste des choses à faire. Une alerte
 * expirée cesse d'être `urgent` même jamais lue — la pastille ne doit pas
 * réclamer indéfiniment une action qui n'existe plus.
 */
function vueNotification(notification) {
    const texte = presenter(notification);
    const expiree = !!(notification.expiresAt &&
                       new Date(notification.expiresAt).getTime() <= Date.now());
    return {
        id: idClient(notification),
        serverId: notification.id ? String(notification.id) : null,
        type: categorie(notification.type),
        kind: notification.type,
        pool: notification.poolName || (notification.subject || {}).poolName || null,
        titre: texte.titre,
        detail: texte.detail,
        action: texte.action,
        equipes: equipesEchange(notification),
        urgent: texte.urgent && !expiree,
        expiree,
        resolue: !!notification.resolvedAt,
        read: !!notification.readAt,
        date: notification.occurredAt ? new Date(notification.occurredAt).getTime() : Date.now(),
        href: urlDestination(notification)
    };
}

/** Une notification compte-t-elle encore dans la pastille ? */
function compteDansPastille(notification) {
    if (notification.readAt) return false;
    if (notification.expiresAt && new Date(notification.expiresAt).getTime() <= Date.now()) return false;
    return true;
}

module.exports = {
    ACTIVITE,
    NOTIFICATION,
    EXPIRATION_TOUR_MS,
    fragment,
    cle,
    clesActivite,
    clesNotification,
    alertesTour,
    destination,
    urlDestination,
    idClient,
    categorie,
    dateRepechage,
    presenter,
    equipesEchange,
    vueNotification,
    compteDansPastille
};
