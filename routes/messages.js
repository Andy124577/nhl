/**
 * La discussion d'un pool.
 *
 *   GET    /api/pools/:poolName/messages
 *   POST   /api/pools/:poolName/messages              { texte }
 *   DELETE /api/pools/:poolName/messages/:id
 *   POST   /api/pools/:poolName/messages/:id/signaler
 *
 * Une lecture en base par pool, gardée tant que rien n'a été écrit
 * (lib/memoireLectures.js). Un nouveau message part aux membres connectés par
 * la salle du pool (`poolMessage`), contenu compris : personne ne relit la
 * base, et aucune page ne sonde le serveur.
 *
 * Exige PostgreSQL, comme les notifications : en mode fichier, la lecture
 * répond « indisponible » et la page n'offre pas la discussion.
 */

'use strict';

const authz = require('../lib/authz.js');
const discussion = require('../lib/discussion.js');
const evenements = require('../lib/events.js');
const { creerMemoireLectures } = require('../lib/memoireLectures.js');
const { creerLimiteEnvois } = require('../lib/limiteEnvois.js');

/** Au plus 10 messages par minute et par personne. */
const PAR_MINUTE = 10;

function monter(app, ctx) {
    const { auth, store, db, usePostgres, diffusion, confianceMs = 0, logger = console, horloge = () => Date.now() } = ctx;

    const lectures = creerMemoireLectures({
        generation: typeof db?.generationDonnees === 'function' ? () => db.generationDonnees() : () => null,
        dureeMs: confianceMs,
        max: 200
    });
    const debit = creerLimiteEnvois({ regles: { destination: PAR_MINUTE }, fenetreMs: 60 * 1000, horloge });

    const lireMessages = poolId => lectures.obtenir(`messages|${poolId}`, () => db.getPoolMessages(poolId, discussion.GARDES));

    /** Une route de la discussion : le pool existe, la personne en est membre. */
    function route(nom, gestionnaire) {
        return async (req, res) => {
            res.set('Cache-Control', 'no-store');
            try {
                const enveloppe = await store.lire(req.params.poolName);
                if (!enveloppe) return res.status(404).json({ message: 'Pool introuvable.' });
                const pool = enveloppe.data;
                if (!req.auth.isAdmin && !authz.estMembre(pool, req.auth.username)) {
                    return res.status(403).json({ message: "Tu n'es pas membre de ce pool." });
                }
                const qui = { pool, username: req.auth.username, isAdmin: req.auth.isAdmin };
                if (!usePostgres || typeof db?.getPoolMessages !== 'function') {
                    return req.method === 'GET' ? res.json({ disponible: false, messages: [] })
                        : res.status(503).json({ message: "La discussion n'est pas disponible sur ce serveur." });
                }
                await gestionnaire(req, res, { nom: req.params.poolName, poolId: enveloppe.id, pool, qui });
            } catch (erreur) {
                logger.error(`Erreur ${nom} :`, erreur);
                res.status(500).json({ message: 'Erreur interne du serveur.' });
            }
        };
    }

    /** Le message visé, s'il est encore là. */
    async function trouver(req, res, { poolId }) {
        const id = String(req.params.id || '');
        const message = /^\d{1,18}$/.test(id) ? (await db.getPoolMessages(poolId, discussion.GARDES)).find(m => m.id === id) : null;
        if (!message) res.status(404).json({ message: "Ce message n'existe plus." });
        return message;
    }

    app.get('/api/pools/:poolName/messages', auth.requireAuth, route('/messages', async (req, res, { poolId, pool, qui }) => {
        res.json({
            disponible: true,
            organisateur: authz.peutAdministrer(pool, qui),
            longueurMax: discussion.LONGUEUR_MAX,
            messages: discussion.vuePour(await lireMessages(poolId), qui)
        });
    }));

    app.post('/api/pools/:poolName/messages', auth.requireAuth, route('/messages (envoi)', async (req, res, { nom, poolId, pool, qui }) => {
        // Un administrateur du site lit un pool, il n'y parle pas sans en être.
        if (!authz.estMembre(pool, qui.username)) return res.status(403).json({ message: "Tu n'es pas membre de ce pool." });
        const verdict = discussion.valider(req.body?.texte);
        if (!verdict.ok) return res.status(400).json({ message: verdict.message });
        if (!debit.reserver({ destination: qui.username })) {
            return res.status(429).json({ message: 'Doucement ! Attends une minute avant d’écrire encore.' });
        }
        const userId = await db.getUserId(qui.username);
        if (!userId) return res.status(401).json({ message: 'Reconnecte-toi pour écrire.' });
        const ligne = await db.insertPoolMessage({ poolId, userId, texte: verdict.texte, garder: discussion.GARDES });
        const message = { id: ligne.id, auteur: qui.username, texte: verdict.texte, moment: ligne.moment };
        diffusion.versPool(nom, 'poolMessage', { poolName: nom, message });
        res.status(201).json({ message });
    }));

    app.delete('/api/pools/:poolName/messages/:id', auth.requireAuth, route('/messages (retrait)', async (req, res, contexte) => {
        const message = await trouver(req, res, contexte);
        if (!message) return;
        if (!discussion.peutRetirer(message, contexte.qui)) {
            return res.status(403).json({ message: "Seuls l'auteur et l'organisateur peuvent retirer ce message." });
        }
        await db.deletePoolMessage(contexte.poolId, message.id);
        diffusion.versPool(contexte.nom, 'poolMessageRetire', { poolName: contexte.nom, id: message.id });
        res.json({ message: 'Message retiré.' });
    }));

    app.post('/api/pools/:poolName/messages/:id/signaler', auth.requireAuth, route('/messages (signalement)', async (req, res, { nom, poolId, pool, qui }) => {
        const message = await trouver(req, res, { poolId });
        if (!message) return;
        if (message.auteur === qui.username) return res.status(400).json({ message: 'Tu peux supprimer ton message.' });
        const userId = await db.getUserId(qui.username);
        const nouveau = await db.reportPoolMessage(message.id, userId);
        const total = message.signalePar.length + (nouveau ? 1 : 0);

        // Le premier signalement prévient qui organise le pool ; les suivants
        // montent le compte sur le message, sans nouvelle alerte.
        const destinataires = nouveau && total === 1 ? discussion.aPrevenir(pool, message, qui.username) : [];
        if (destinataires.length) {
            await store.muterPool(nom, {
                scope: 'pool:message-signale',
                userId: req.auth.userId,
                appliquer: async ({ journal }) => {
                    for (const recipient of destinataires) {
                        journal.notifier({
                            recipient, poolId, type: evenements.NOTIFICATION.MESSAGE_SIGNALE,
                            subject: { poolName: nom, messageId: message.id, auteur: message.auteur },
                            dedupKey: evenements.clesNotification.messageSignale(message.id)
                        });
                    }
                    return { valeur: null };
                }
            });
        }
        if (total >= discussion.SIGNALEMENTS_MAX) {
            diffusion.versPool(nom, 'poolMessageRetire', { poolName: nom, id: message.id });
        }
        logger.log?.(`🚩 Message ${message.id} signalé dans ${nom} (${total})`);
        res.json({ message: 'Merci, le message est signalé.', previent: destinataires.length > 0 });
    }));
}

module.exports = { monter, PAR_MINUTE };
