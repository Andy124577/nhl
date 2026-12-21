/**
 * Le marché des échanges : proposer, accepter, refuser, annoncer.
 *
 * L'acceptation était la faille la plus grave du site. `/trade/accept` prenait
 * un identifiant d'échange et rien d'autre : personne ne vérifiait que celui
 * qui acceptait était bien le destinataire. N'importe qui pouvait donc accepter
 * l'échange de n'importe qui. Et l'exécution s'étalait sur quatre écritures
 * indépendantes — alignements, statut, propositions concurrentes, annonces —
 * de sorte qu'une panne au milieu laissait un joueur dans deux équipes, ou dans
 * aucune.
 *
 * Ici, une acceptation est UNE transaction : verrou de l'échange, verrou du
 * pool, revalidation complète sous verrou, échange des alignements, annulation
 * des propositions devenues impossibles, retrait des annonces devenues fausses,
 * écriture de l'activité — puis COMMIT, puis seulement la diffusion.
 *
 * Deux acceptations du même échange ne peuvent donc pas produire deux
 * transferts : la seconde trouve un statut qui n'est plus `pending` et
 * s'arrête.
 */

'use strict';

const authz = require('../lib/authz.js');
const evenements = require('../lib/events.js');
const {
    teamHasPlayer, removeFromTeam, addToTeam, getPositionLabel, refusEchangeDuMois, noterEchangeConclu
} = require('../lib/trades.js');
const { checkIfDraftComplete } = require('../lib/draft.js');
const dates = require('../lib/dates.js');
const lineup = require('../lib/lineup.js');
const agents = require('../lib/agentsLibres.js');
const { cle } = require('../lib/choixAuto.js');

/** Catégories échangeables. Un échange se fait toujours catégorie contre même catégorie. */
const CATEGORIES = new Set(['offensive', 'defensive', 'goalie', 'rookie', 'team']);

/**
 * Joueurs par côté dans UNE proposition. Une proposition réunit des paires :
 * `offering[i]` part contre `receiving[i]`, de la même catégorie, pour que les
 * deux alignements gardent leurs quotas. Trois paires font un seul « 3 pour 3 »
 * que le destinataire accepte ou refuse en bloc — pas trois offres séparées.
 */
const JOUEURS_MAX = 10;

function monter(app, ctx) {
    const { auth, store, db, diffusion, usePostgres, logger = console,
            matchsDuJour = null, statsJoueurs = null } = ctx;

    /**
     * Pour dater un échange du tête-à-tête : l'état des matchs du jour de
     * chaque club et le club de chaque joueur, lus AVANT la transaction.
     * `etats` null si la LNH ne répond pas : l'échange comptera demain.
     */
    async function lireContexteEchange() {
        const aujourdhui = dates.journeeLocale();
        const maintenant = Date.now();
        const lire = (f, ...a) => (typeof f === 'function'
            ? Promise.resolve().then(() => f(...a)).catch(() => null) : Promise.resolve(null));
        const [matchs, releve] = await Promise.all([lire(matchsDuJour, aujourdhui), lire(statsJoueurs)]);
        const index = new Map();
        for (const l of (Array.isArray(releve) ? releve : [])) {
            if (l && l.playerName && !index.has(cle(l.playerName))) index.set(cle(l.playerName), l);
        }
        return {
            aujourdhui, maintenant,
            etats: Array.isArray(matchs) ? agents.etatsDesClubs(matchs, maintenant) : null,
            statsDe: nom => index.get(cle(nom)) || null
        };
    }

    /**
     * Un échange de joueurs, dans un pool tête-à-tête, est un changement
     * d'alignement daté pour chaque équipe (lib/lineup.js) : sans lui, le
     * joueur reçu jeudi apportait à sa nouvelle équipe ses points du lundi
     * au mercredi, et l'ancienne les perdait. Il compte aujourd'hui si aucun
     * joueur échangé n'a commencé à jouer aujourd'hui, demain sinon. Les
     * clubs de la LNH ne comptent pas en tête-à-tête (services/scoring.js).
     */
    function noterEchangeDansAlignements(data, trade, contexte, par) {
        if (data.poolMode !== 'head-to-head') return null;
        const paires = trade.offering.map((item, i) => ({ donne: item, recu: trade.receiving[i] }))
            .filter(p => p.donne && p.recu && lineup.CATEGORIES_BANC.includes(p.donne.type));
        if (!paires.length) return null;
        const date = agents.dateEffetEchange(data, [
            ...paires.map(p => ({ nom: p.donne.name, equipe: trade.fromTeam })),
            ...paires.map(p => ({ nom: p.recu.name, equipe: trade.toTeam }))
        ], contexte);
        for (const p of paires) {
            lineup.noterChangement(data.teams[trade.fromTeam], {
                date, entre: p.recu.name, sort: p.donne.name, categorie: p.donne.type, type: 'echange', par, maintenant: contexte.maintenant
            });
            lineup.noterChangement(data.teams[trade.toTeam], {
                date, entre: p.donne.name, sort: p.recu.name, categorie: p.donne.type, type: 'echange', par, maintenant: contexte.maintenant
            });
        }
        return date;
    }
    const { ErreurMetier } = store;

    function repondreErreur(res, erreur, contexte) {
        if (erreur.name === 'ErreurMetier' || erreur.name === 'ErreurConflit') {
            return res.status(erreur.code || 400).json({ message: erreur.message, ...(erreur.extra || {}) });
        }
        logger.error(`Erreur ${contexte} :`, erreur);
        return res.status(500).json({ message: "Erreur interne du serveur." });
    }

    /** Les échanges exigent PostgreSQL : ils vivent dans des tables relationnelles. */
    function exigerPostgres() {
        if (!usePostgres) {
            throw new ErreurMetier(503,
                "Les échanges ne sont pas disponibles en mode fichier : ils exigent PostgreSQL.",
                { code: 'postgres_requis' });
        }
    }

    /** Les membres d'une équipe du pool. */
    const membresDe = (data, nomEquipe) => (data?.teams?.[nomEquipe]?.members || []);

    // ───────────────────────────── Lectures ─────────────────────────────
    //
    // L'ordre de déclaration compte : Express prend la PREMIÈRE route qui
    // correspond. `/trades/:draftName` déclaré avant `/trades/all` capturait
    // « all » comme un nom de pool, et `/trades/all` n'était jamais atteint.
    // Les chemins fixes passent donc devant le paramètre.

    /** Historique complet, limité aux pools dont on est membre. */
    app.get('/trades/all', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const pools = await store.lireTous();
            const miens = Object.entries(pools)
                .filter(([, e]) => req.auth.isAdmin || authz.estMembre(e.data, req.auth.username))
                .map(([nom]) => nom);

            const echanges = await db.getTradesForPools(miens);
            res.json(echanges.map(t => ({
                id: t.id,
                draftName: t.poolName,
                ...t.data,
                status: t.status
            })));
        } catch (erreur) {
            repondreErreur(res, erreur, '/trades/all');
        }
    });

    /**
     * Les propositions reçues et en attente de la personne connectée.
     *
     * Le nom d'utilisateur reste dans l'URL pour ne pas casser les appels
     * existants, mais il n'est plus cru : c'est la session qui décide. Demander
     * la liste de quelqu'un d'autre est refusé plutôt qu'ignoré.
     */
    app.get('/trades/pending/:username', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const identite = auth.identite(req, req.params.username);
            if (!identite.ok) return res.status(identite.code).json({ message: identite.message });
            const username = req.params.username || req.auth.username;

            const pools = await store.lireTous();
            const miens = Object.entries(pools)
                .filter(([, e]) => authz.estMembre(e.data, username))
                .map(([nom]) => nom);

            // Une seule requête pour tous les pools : la version précédente
            // interrogeait la base une fois par échange trouvé.
            const echanges = await db.getTradesForPools(miens, ['pending']);

            const recues = echanges
                .filter(t => membresDe(pools[t.poolName]?.data, t.data.toTeam).includes(username))
                .map(t => ({
                    id: t.id,
                    draftName: t.poolName,
                    fromTeam: t.data.fromTeam,
                    toTeam: t.data.toTeam,
                    offering: t.data.offering,
                    receiving: t.data.receiving,
                    status: 'pending',
                    date: t.data.date
                }));

            res.json(recues);
        } catch (erreur) {
            repondreErreur(res, erreur, '/trades/pending');
        }
    });

    /** Propositions résolues où la personne est impliquée, d'un côté ou de l'autre. */
    app.get('/trades/completed/:username', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const identite = auth.identite(req, req.params.username);
            if (!identite.ok) return res.status(identite.code).json({ message: identite.message });
            const username = req.params.username || req.auth.username;

            const pools = await store.lireTous();
            const miens = Object.entries(pools)
                .filter(([, e]) => authz.estMembre(e.data, username))
                .map(([nom]) => nom);

            const echanges = await db.getTradesForPools(miens, ['completed', 'declined', 'cancelled']);

            const siennes = echanges
                .filter(t => {
                    const data = pools[t.poolName]?.data;
                    return membresDe(data, t.data.fromTeam).includes(username) ||
                           membresDe(data, t.data.toTeam).includes(username);
                })
                .map(t => ({
                    id: t.id,
                    draftName: t.poolName,
                    fromTeam: t.data.fromTeam,
                    toTeam: t.data.toTeam,
                    offering: t.data.offering,
                    receiving: t.data.receiving,
                    status: t.status,
                    date: t.data.date,
                    completedDate: t.data.completedDate || t.updatedAt || t.createdAt
                }));

            res.json(siennes);
        } catch (erreur) {
            repondreErreur(res, erreur, '/trades/completed');
        }
    });

    /**
     * L'historique d'un pool, tel que l'onglet « Historique » le montre :
     * les échanges conclus de TOUTES les équipes, plus les propositions
     * refusées ou annulées qui concernent la personne connectée.
     *
     * Un refus entre deux autres équipes reste entre elles : c'est une
     * négociation, pas un mouvement d'alignement. Un seul pool est lu.
     */
    app.get('/trades/history/:draftName', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const nom = req.params.draftName;
            const enveloppe = await store.lire(nom);
            if (!enveloppe) return res.status(404).json({ message: "Pool introuvable." });
            if (!req.auth.isAdmin && !authz.estMembre(enveloppe.data, req.auth.username)) {
                return res.status(403).json({ message: "Vous n'êtes pas membre de ce pool." });
            }

            const username = req.auth.username;
            const echanges = await db.getTradesForPools([nom], ['completed', 'declined', 'cancelled']);

            const visibles = echanges
                .filter(t => t.status === 'completed' ||
                             membresDe(enveloppe.data, t.data.fromTeam).includes(username) ||
                             membresDe(enveloppe.data, t.data.toTeam).includes(username))
                .map(t => ({
                    id: t.id,
                    draftName: t.poolName,
                    fromTeam: t.data.fromTeam,
                    toTeam: t.data.toTeam,
                    offering: t.data.offering,
                    receiving: t.data.receiving,
                    status: t.status,
                    date: t.data.date,
                    completedDate: t.data.completedDate || t.updatedAt || t.createdAt
                }));

            res.json(visibles);
        } catch (erreur) {
            repondreErreur(res, erreur, '/trades/history');
        }
    });

    /** Échanges conclus d'un pool. Réservé à ses membres. */
    app.get('/trades/:draftName', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const nom = req.params.draftName;
            const enveloppe = await store.lire(nom);
            if (!enveloppe) return res.status(404).json({ message: "Pool introuvable." });
            if (!req.auth.isAdmin && !authz.estMembre(enveloppe.data, req.auth.username)) {
                return res.status(403).json({ message: "Vous n'êtes pas membre de ce pool." });
            }

            const echanges = await db.getTradesForPools([nom], ['completed']);
            res.json(echanges.map(t => ({ id: t.id, draftName: t.poolName, ...t.data, status: t.status })));
        } catch (erreur) {
            repondreErreur(res, erreur, '/trades/:draftName');
        }
    });

    // ───────────────────────────── Proposer ─────────────────────────────

    app.post('/trade/propose', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const { draftName, fromTeam, toTeam, offering, receiving } = req.body || {};
            if (!draftName || !fromTeam || !toTeam || !Array.isArray(offering) || !Array.isArray(receiving)) {
                return res.status(400).json({ message: "Données incomplètes." });
            }
            // Contre-offre : la proposition reçue à laquelle celle-ci répond.
            // Elle est refusée dans la même transaction — on ne laisse pas deux
            // versions de la même négociation en attente.
            const counterOf = req.body?.counterOf != null && req.body.counterOf !== ''
                ? Number(req.body.counterOf) : null;
            if (counterOf !== null && !Number.isInteger(counterOf)) {
                return res.status(400).json({ message: "Identifiant de contre-offre invalide." });
            }
            if (offering.length === 0 || offering.length !== receiving.length) {
                return res.status(400).json({
                    message: "Un échange se fait joueur pour joueur : autant de joueurs offerts que reçus."
                });
            }
            if (offering.length > JOUEURS_MAX) {
                return res.status(400).json({ message: `Au plus ${JOUEURS_MAX} joueurs de chaque côté par proposition.` });
            }
            const nomValide = item => item && typeof item.name === 'string' && item.name.trim() !== '';
            if (![...offering, ...receiving].every(nomValide)) {
                return res.status(400).json({ message: "Données incomplètes." });
            }
            for (let i = 0; i < offering.length; i++) {
                const offert = offering[i];
                const recu = receiving[i];
                if (!CATEGORIES.has(offert.type) || offert.type !== recu.type) {
                    return res.status(400).json({
                        message: `Chaque joueur doit être échangé contre un joueur de la même catégorie. ` +
                                 `${offert.name} : ${getPositionLabel(offert.type)}, ${recu.name} : ${getPositionLabel(recu.type)}.`
                    });
                }
            }
            const enDouble = liste => new Set(liste.map(item => item.name)).size !== liste.length;
            if (enDouble(offering) || enDouble(receiving)) {
                return res.status(400).json({ message: "Un même joueur ne peut figurer qu'une fois dans la proposition." });
            }
            const nomsOfferts = offering.map(item => item.name).join(', ');
            const nomsRecus = receiving.map(item => item.name).join(', ');
            if (fromTeam === toTeam) {
                return res.status(400).json({ message: "Une équipe ne peut pas échanger avec elle-même." });
            }

            const { valeur } = await store.transaction(async (tx) => {
                // Même ordre de verrous que /trade/decline : l'échange, puis le pool.
                const original = counterOf !== null ? await db.lockTradeInTx(tx.client, counterOf) : null;
                if (counterOf !== null) {
                    if (!original || original.poolName !== draftName) {
                        throw new ErreurMetier(404, "La proposition d'origine est introuvable.");
                    }
                    if (original.status !== 'pending') {
                        throw new ErreurMetier(409, "La proposition d'origine n'est plus en attente.", { statut: original.status });
                    }
                    if (original.data.toTeam !== fromTeam || original.data.fromTeam !== toTeam) {
                        throw new ErreurMetier(400, "Une contre-offre répond à la personne qui vous a fait la proposition.");
                    }
                }

                const verrouille = await tx.verrouillerPool(draftName);
                if (!verrouille) throw new ErreurMetier(404, "Pool introuvable.");
                const data = verrouille.data;

                if (data.allowTrades === false) {
                    throw new ErreurMetier(403, "Les échanges ne sont pas autorisés dans ce pool.");
                }
                // Le repêchage doit être fini pour TOUT LE MONDE : sinon on
                // négocierait des joueurs qu'un choix à venir peut encore
                // rendre indisponibles.
                if (!checkIfDraftComplete(data)) {
                    throw new ErreurMetier(403,
                        "Le repêchage de ce pool n'est pas terminé. Les échanges ouvrent une fois tous les choix faits.");
                }
                if (!membresDe(data, fromTeam).includes(req.auth.username)) {
                    throw new ErreurMetier(403, "Vous ne pouvez proposer un échange que depuis votre propre équipe.");
                }
                if (!data.teams[toTeam]) throw new ErreurMetier(404, "Équipe destinataire introuvable.");
                if (membresDe(data, toTeam).length === 0) {
                    throw new ErreurMetier(400, "Cette équipe n'a aucun participant : elle ne peut rien accepter.");
                }
                // Un échange conclu par équipe et par mois : inutile de
                // proposer ce qui ne pourrait pas être accepté.
                const limite = refusEchangeDuMois(data, { fromTeam, toTeam, moi: fromTeam });
                if (limite) throw new ErreurMetier(409, limite, { code: 'echange_du_mois' });

                // Propriété revérifiée sous verrou : l'écran a pu rester ouvert
                // pendant qu'un autre échange changeait ces alignements.
                const pasAMoi = offering.filter(item => !teamHasPlayer(data.teams[fromTeam], item)).map(i => i.name);
                if (pasAMoi.length > 0) {
                    throw new ErreurMetier(409, `Vous ne possédez pas ${pasAMoi.join(', ')}.`);
                }
                const pasALui = receiving.filter(item => !teamHasPlayer(data.teams[toTeam], item)).map(i => i.name);
                if (pasALui.length > 0) {
                    throw new ErreurMetier(409, `${toTeam} ne possède pas ${pasALui.join(', ')}.`);
                }

                const tradeData = {
                    fromTeam, toTeam, offering, receiving,
                    proposedBy: req.auth.username,
                    date: new Date().toISOString(),
                    ...(original ? { counterOf } : {})
                };
                const tradeId = await db.createTradeInTx(tx.client, draftName, tradeData);

                if (original) {
                    await db.updateTradeInTx(tx.client, counterOf, 'declined', {
                        ...original.data,
                        status: 'declined',
                        declinedBy: req.auth.username,
                        declinedDate: new Date().toISOString(),
                        counteredBy: tradeId
                    });
                    await db.resolveNotificationsInTx(tx.client, {
                        type: evenements.NOTIFICATION.ECHANGE_RECU,
                        subjectKey: 'tradeId',
                        subjectValue: counterOf
                    });
                }

                // Les destinataires sont prévenus dans la MÊME transaction :
                // une notification ne doit pas survivre à un ROLLBACK.
                for (const membre of membresDe(data, toTeam)) {
                    tx.journal.notifier({
                        recipient: membre,
                        poolId: verrouille.id,
                        type: evenements.NOTIFICATION.ECHANGE_RECU,
                        subject: { tradeId, poolName: draftName, fromTeam, toTeam,
                                   offering: nomsOfferts, receiving: nomsRecus },
                        dedupKey: evenements.clesNotification.echangeRecu(tradeId)
                    });
                }

                return { tradeId, destinataires: membresDe(data, toTeam) };
            }, { scope: 'echange:proposer', userId: req.auth.userId, operationId: req.body?.operationId,
                 requete: { draftName, fromTeam, toTeam, offert: nomsOfferts, recu: nomsRecus } });

            for (const membre of valeur.destinataires) {
                diffusion.versUtilisateur(membre, 'tradePending', { tradeId: valeur.tradeId, poolName: draftName });
            }
            diffusion.versPool(draftName, 'tradePending', { poolName: draftName });

            if (counterOf !== null) diffusion.versPool(draftName, 'tradeUpdated', { poolName: draftName, tradeId: counterOf });

            logger.log(`📤 Échange proposé : ${fromTeam} → ${toTeam} (${nomsOfferts} ↔ ${nomsRecus})${counterOf !== null ? ` — contre-offre à #${counterOf}` : ''}`);
            res.json({
                message: counterOf !== null
                    ? "Contre-offre envoyée. La proposition d'origine a été refusée."
                    : "Proposition envoyée.",
                tradeId: valeur.tradeId
            });
        } catch (erreur) {
            repondreErreur(res, erreur, '/trade/propose');
        }
    });

    // ───────────────────────────── Accepter ─────────────────────────────

    /**
     * Accepter un échange.
     *
     * Une seule transaction pour : vérifier que celui qui accepte EST le
     * destinataire, que la proposition est encore en attente, que les deux
     * équipes possèdent encore leurs joueurs, échanger les alignements,
     * annuler les propositions devenues impossibles, retirer les annonces
     * devenues fausses, et écrire l'activité.
     *
     * L'ordre des verrous est fixe — l'échange, puis le pool, puis les autres
     * propositions par identifiant croissant — pour que deux acceptations
     * simultanées attendent au lieu de se bloquer mutuellement.
     */
    app.post('/trade/accept', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const tradeId = Number(req.body?.tradeId);
            if (!Number.isInteger(tradeId)) return res.status(400).json({ message: "Identifiant d'échange invalide." });
            const contexteEchange = await lireContexteEchange();

            const { valeur } = await store.transaction(async (tx) => {
                const echange = await db.lockTradeInTx(tx.client, tradeId);
                if (!echange) throw new ErreurMetier(404, "Proposition introuvable.");
                if (echange.status !== 'pending') {
                    // Réessai d'une acceptation déjà passée : on le dit, on ne
                    // rejoue pas le transfert.
                    throw new ErreurMetier(409, "Cette proposition n'est plus en attente.", { statut: echange.status });
                }

                const verrouille = await tx.verrouillerPool(echange.poolName);
                if (!verrouille) throw new ErreurMetier(404, "Pool introuvable.");
                const data = verrouille.data;
                const trade = echange.data;

                if (data.allowTrades === false) {
                    throw new ErreurMetier(403, "Les échanges ne sont pas autorisés dans ce pool.");
                }

                // LA vérification qui manquait : seul le destinataire accepte.
                if (!membresDe(data, trade.toTeam).includes(req.auth.username) && !req.auth.isAdmin) {
                    throw new ErreurMetier(403, "Seule l'équipe destinataire peut accepter cette proposition.");
                }

                // Un échange conclu par équipe et par mois, revérifié sous le
                // verrou du pool : deux acceptations simultanées ne passent pas.
                const limite = refusEchangeDuMois(data, {
                    fromTeam: trade.fromTeam, toTeam: trade.toTeam, moi: authz.equipeDe(data, req.auth.username)
                });
                if (limite) throw new ErreurMetier(409, limite, { code: 'echange_du_mois' });

                const equipeA = data.teams[trade.fromTeam];
                const equipeB = data.teams[trade.toTeam];
                if (!equipeA || !equipeB) throw new ErreurMetier(404, "Une des équipes n'existe plus.");

                const manquantsA = trade.offering.filter(item => !teamHasPlayer(equipeA, item)).map(i => i.name);
                if (manquantsA.length > 0) {
                    throw new ErreurMetier(409, `${trade.fromTeam} ne possède plus : ${manquantsA.join(', ')}.`);
                }
                const manquantsB = trade.receiving.filter(item => !teamHasPlayer(equipeB, item)).map(i => i.name);
                if (manquantsB.length > 0) {
                    throw new ErreurMetier(409, `${trade.toTeam} ne possède plus : ${manquantsB.join(', ')}.`);
                }
                // Catégorie revérifiée à l'acceptation : la proposition peut
                // dater d'avant un changement de configuration du pool.
                for (let i = 0; i < trade.offering.length; i++) {
                    if (trade.offering[i].type !== trade.receiving[i].type) {
                        throw new ErreurMetier(409, "Les catégories de cette proposition ne correspondent plus.");
                    }
                }

                // La date se décide avant que les alignements ne changent : un
                // changement en attente se lit dans les changements d'avant.
                const dateEffet = noterEchangeDansAlignements(data, trade, contexteEchange, req.auth.username);
                trade.offering.forEach(item => { removeFromTeam(equipeA, item); addToTeam(equipeB, item); });
                trade.receiving.forEach(item => { removeFromTeam(equipeB, item); addToTeam(equipeA, item); });
                noterEchangeConclu(data, { fromTeam: trade.fromTeam, toTeam: trade.toTeam });

                const conclu = {
                    ...trade,
                    status: 'accepted',
                    acceptedBy: req.auth.username,
                    completedDate: new Date().toISOString(),
                    ...(dateEffet ? { effectiveDate: dateEffet } : {})
                };
                await db.updateTradeInTx(tx.client, tradeId, 'completed', conclu);

                // Les propositions qui portaient sur un des joueurs échangés
                // ne peuvent plus aboutir : on les annule au lieu de les
                // laisser échouer plus tard, une par une, chez leurs auteurs.
                const joueursTouches = new Set([...trade.offering, ...trade.receiving].map(i => i.name));
                const concurrentes = await db.lockPendingTradesInTx(tx.client, echange.poolName, tradeId);
                let annulees = 0;
                for (const autre of concurrentes) {
                    const noms = [...(autre.data.offering || []), ...(autre.data.receiving || [])].map(i => i.name);
                    if (noms.some(n => joueursTouches.has(n))) {
                        await db.updateTradeInTx(tx.client, autre.id, 'cancelled');
                        annulees++;
                    }
                }

                // Une annonce « disponible » sur un joueur qui vient de changer
                // d'équipe serait activement trompeuse.
                for (const nomJoueur of joueursTouches) {
                    await db.removeListingsByPlayerInTx(tx.client, echange.poolName, nomJoueur);
                }

                await tx.sauvegarderPool(echange.poolName, data);

                tx.journal.evenement({
                    poolId: verrouille.id,
                    type: evenements.ACTIVITE.ECHANGE_CONCLU,
                    actorUserId: req.auth.userId,
                    subject: {
                        tradeId,
                        fromTeam: trade.fromTeam,
                        toTeam: trade.toTeam,
                        offering: trade.offering.map(i => i.name),
                        receiving: trade.receiving.map(i => i.name)
                    },
                    dedupKey: evenements.clesActivite.echangeConclu(verrouille.id, tradeId)
                });

                const impliques = new Set([...membresDe(data, trade.fromTeam), ...membresDe(data, trade.toTeam)]);
                for (const membre of impliques) {
                    tx.journal.notifier({
                        recipient: membre,
                        poolId: verrouille.id,
                        type: evenements.NOTIFICATION.ECHANGE_RESULTAT,
                        subject: { tradeId, poolName: echange.poolName, resultat: 'accepte',
                                   fromTeam: trade.fromTeam, toTeam: trade.toTeam,
                                   par: req.auth.username },
                        lieA: evenements.clesActivite.echangeConclu(verrouille.id, tradeId),
                        dedupKey: evenements.clesNotification.echangeResultat(tradeId, 'accepte')
                    });
                }

                // L'offre n'est plus en attente : sa notification cesse de
                // réclamer une action — ce qui est différent de « lue ».
                await db.resolveNotificationsInTx(tx.client, {
                    type: evenements.NOTIFICATION.ECHANGE_RECU,
                    subjectKey: 'tradeId',
                    subjectValue: tradeId
                });

                return { poolName: echange.poolName, annulees, impliques: [...impliques], dateEffet };
            }, { scope: 'echange:accepter', userId: req.auth.userId,
                 operationId: req.body?.operationId, requete: { tradeId, par: req.auth.username } });

            const frais = await store.lire(valeur.poolName);
            if (frais) diffusion.poolMisAJour(valeur.poolName, frais.data, frais.revision);
            diffusion.versPool(valeur.poolName, 'tradeUpdated', { poolName: valeur.poolName, tradeId });
            diffusion.versPool(valeur.poolName, 'tradeListingsUpdated', { poolName: valeur.poolName });

            logger.log(`✅ Échange accepté (#${tradeId}) — ${valeur.annulees} proposition(s) concurrente(s) annulée(s)`);
            const effet = !valeur.dateEffet ? ''
                : valeur.dateEffet === contexteEchange.aujourdhui ? " Il compte dès aujourd'hui." : ' Il compte à partir de demain.';
            res.json({ message: `Échange accepté.${effet}`, cancelledConflictingTrades: valeur.annulees, effectiveDate: valeur.dateEffet || null });
        } catch (erreur) {
            repondreErreur(res, erreur, '/trade/accept');
        }
    });

    // ───────────────────────────── Refuser ─────────────────────────────

    app.post('/trade/decline', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const tradeId = Number(req.body?.tradeId);
            if (!Number.isInteger(tradeId)) return res.status(400).json({ message: "Identifiant d'échange invalide." });

            const { valeur } = await store.transaction(async (tx) => {
                const echange = await db.lockTradeInTx(tx.client, tradeId);
                if (!echange) throw new ErreurMetier(404, "Proposition introuvable.");
                if (echange.status !== 'pending') {
                    throw new ErreurMetier(409, "Cette proposition n'est plus en attente.", { statut: echange.status });
                }

                const verrouille = await tx.verrouillerPool(echange.poolName);
                if (!verrouille) throw new ErreurMetier(404, "Pool introuvable.");
                const trade = echange.data;

                // Le destinataire refuse ; celui qui a proposé retire. Les deux
                // aboutissent au même état, et personne d'autre ne peut le faire.
                const estDestinataire = membresDe(verrouille.data, trade.toTeam).includes(req.auth.username);
                const estAuteur = membresDe(verrouille.data, trade.fromTeam).includes(req.auth.username);
                if (!estDestinataire && !estAuteur && !req.auth.isAdmin) {
                    throw new ErreurMetier(403, "Cette proposition ne vous concerne pas.");
                }

                await db.updateTradeInTx(tx.client, tradeId, 'declined', {
                    ...trade,
                    status: 'declined',
                    declinedBy: req.auth.username,
                    declinedDate: new Date().toISOString()
                });

                const impliques = new Set([
                    ...membresDe(verrouille.data, trade.fromTeam),
                    ...membresDe(verrouille.data, trade.toTeam)
                ]);
                for (const membre of impliques) {
                    tx.journal.notifier({
                        recipient: membre,
                        poolId: verrouille.id,
                        type: evenements.NOTIFICATION.ECHANGE_RESULTAT,
                        subject: { tradeId, poolName: echange.poolName, resultat: 'refuse',
                                   fromTeam: trade.fromTeam, toTeam: trade.toTeam,
                                   par: req.auth.username },
                        dedupKey: evenements.clesNotification.echangeResultat(tradeId, 'refuse')
                    });
                }

                await db.resolveNotificationsInTx(tx.client, {
                    type: evenements.NOTIFICATION.ECHANGE_RECU,
                    subjectKey: 'tradeId',
                    subjectValue: tradeId
                });

                return { poolName: echange.poolName, retire: estAuteur && !estDestinataire };
            }, { scope: 'echange:refuser', userId: req.auth.userId });

            diffusion.versPool(valeur.poolName, 'tradeUpdated', { poolName: valeur.poolName, tradeId });
            res.json({ message: valeur.retire ? "Proposition retirée." : "Proposition refusée." });
        } catch (erreur) {
            repondreErreur(res, erreur, '/trade/decline');
        }
    });

    // ───────────────────────────── Annonces ─────────────────────────────

    /**
     * Le marché d'un pool : qui est disponible, chez qui, dans quelle catégorie.
     *
     * Réservé aux membres. Les annonces disent quels joueurs d'un pool sont
     * ouverts aux offres : c'est de l'information de pool, pas de la découverte
     * publique.
     */
    app.get('/trade-listings/:poolName', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const nom = req.params.poolName;
            const enveloppe = await store.lire(nom);
            if (!enveloppe) return res.status(404).json({ message: "Pool introuvable." });
            if (!req.auth.isAdmin && !authz.estMembre(enveloppe.data, req.auth.username)) {
                return res.status(403).json({ message: "Vous n'êtes pas membre de ce pool." });
            }

            const annonces = await db.getActiveListingsForPool(nom);
            const monEquipe = authz.equipeDe(enveloppe.data, req.auth.username);

            // Chaque annonce dit si on peut y répondre, et sinon pourquoi.
            // Ouvrir un sélecteur vide et laisser la personne chercher ce qui
            // cloche est la pire des réponses possibles.
            const enrichies = annonces.map(annonce => {
                const mienne = annonce.teamName === monEquipe;
                const echangeables = mienne ? [] : joueursEchangeables(enveloppe.data, monEquipe, annonce.category);
                return {
                    ...annonce,
                    mienne,
                    peutOffrir: !mienne && echangeables.length > 0,
                    raison: mienne ? 'propre_equipe'
                          : echangeables.length === 0 ? 'aucun_joueur_compatible' : null,
                    monOffre: echangeables
                };
            });

            res.json(enrichies);
        } catch (erreur) {
            repondreErreur(res, erreur, '/trade-listings');
        }
    });

    /** Les joueurs d'une équipe dans une catégorie donnée — ce qu'elle peut offrir. */
    function joueursEchangeables(data, nomEquipe, categorie) {
        const cles = { offensive: 'offensive', defensive: 'defensive', goalie: 'goalie', rookie: 'rookie', team: 'teams' };
        const cle = cles[categorie];
        if (!cle || !nomEquipe) return [];
        const equipe = data?.teams?.[nomEquipe];
        if (!equipe) return [];
        return (equipe[cle] || []).map(p =>
            (typeof p === 'string') ? p : (p.skaterFullName || p.goalieFullName || p.teamFullName || String(p))
        );
    }

    app.post('/trade-listings', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const { poolName, teamName, playerName, category } = req.body || {};
            if (!poolName || !teamName || !playerName || !category) {
                return res.status(400).json({ message: "Données incomplètes." });
            }
            if (!CATEGORIES.has(category)) return res.status(400).json({ message: "Catégorie invalide." });

            const { valeur } = await store.transaction(async (tx) => {
                const verrouille = await tx.verrouillerPool(poolName);
                if (!verrouille) throw new ErreurMetier(404, "Pool introuvable.");
                const data = verrouille.data;

                if (data.allowTrades === false) {
                    throw new ErreurMetier(403, "Les échanges ne sont pas autorisés dans ce pool.");
                }
                if (!checkIfDraftComplete(data)) {
                    throw new ErreurMetier(403, "Le repêchage de ce pool n'est pas encore terminé.");
                }
                if (!membresDe(data, teamName).includes(req.auth.username)) {
                    throw new ErreurMetier(403, "Vous ne faites pas partie de cette équipe.");
                }
                if (!teamHasPlayer(data.teams[teamName], { type: category, name: playerName })) {
                    throw new ErreurMetier(409, "Vous ne possédez pas ce joueur.");
                }

                const id = await db.createListingInTx(tx.client, poolName, teamName, playerName, category, req.auth.username);
                if (id === null) throw new ErreurMetier(409, "Ce joueur est déjà annoncé.");

                tx.journal.evenement({
                    poolId: verrouille.id,
                    type: evenements.ACTIVITE.ANNONCE_OUVERTE,
                    actorUserId: req.auth.userId,
                    subject: { listingId: id, teamName, playerName, category },
                    dedupKey: evenements.clesActivite.annonceOuverte(verrouille.id, id)
                });

                return { id };
            }, { scope: 'annonce:ouvrir', userId: req.auth.userId });

            diffusion.versPool(poolName, 'tradeListingsUpdated', { poolName });
            res.json({ id: valeur.id, message: "Joueur annoncé comme disponible." });
        } catch (erreur) {
            repondreErreur(res, erreur, '/trade-listings');
        }
    });

    app.post('/trade-listings/:id/remove', auth.requireAuth, async (req, res) => {
        try {
            exigerPostgres();
            const id = Number(req.params.id);
            if (!Number.isInteger(id)) return res.status(400).json({ message: "Identifiant invalide." });

            const annonce = await db.getTradeListingById(id);
            if (!annonce || annonce.status !== 'active') {
                return res.status(404).json({ message: "Annonce introuvable." });
            }

            const { valeur } = await store.transaction(async (tx) => {
                const verrouille = await tx.verrouillerPool(annonce.poolName);
                if (!verrouille) throw new ErreurMetier(404, "Pool introuvable.");
                if (!membresDe(verrouille.data, annonce.teamName).includes(req.auth.username) && !req.auth.isAdmin) {
                    throw new ErreurMetier(403, "Vous ne faites pas partie de cette équipe.");
                }

                const retiree = await db.removeListingInTx(tx.client, id, annonce.poolName, annonce.teamName);
                if (!retiree) throw new ErreurMetier(409, "Annonce déjà retirée.");

                tx.journal.evenement({
                    poolId: verrouille.id,
                    type: evenements.ACTIVITE.ANNONCE_RETIREE,
                    actorUserId: req.auth.userId,
                    subject: { listingId: id, teamName: annonce.teamName, playerName: annonce.playerName },
                    dedupKey: evenements.clesActivite.annonceRetiree(verrouille.id, id)
                });

                return { poolName: annonce.poolName };
            }, { scope: 'annonce:retirer', userId: req.auth.userId });

            diffusion.versPool(valeur.poolName, 'tradeListingsUpdated', { poolName: valeur.poolName });
            res.json({ message: "Joueur retiré du marché." });
        } catch (erreur) {
            repondreErreur(res, erreur, '/trade-listings/remove');
        }
    });

    return { joueursEchangeables, CATEGORIES };
}

module.exports = { monter, CATEGORIES };
