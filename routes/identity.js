/**
 * Comptes et sessions.
 *
 * `/login` vérifiait un mot de passe puis renvoyait un nom d'utilisateur que
 * le navigateur rangeait dans localStorage : une identité que le client
 * fabriquait lui-même. `/admin-login` comparait à un mot de passe écrit dans
 * le code, et `/admin-users` s'ouvrait à quiconque envoyait
 * `?adminToken=admin`. Ces trois portes sont fermées ici.
 *
 * Ce qui remplace : une session serveur. `/login` en ouvre une, le navigateur
 * ne porte qu'un cookie opaque HttpOnly, et `req.auth` devient la seule source
 * d'identité. L'administration se décide sur la colonne `is_admin` de la base,
 * jamais sur un champ envoyé par le client.
 */

'use strict';

const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const { contientGrossierete } = require('../profanity.js');
const poolOps = require('../lib/poolOps.js');
const { erreurNom, erreurMotDePasse } = require('../lib/reglesCompte.js');
const { creerLimiteTentatives, adresseClient, refuserTropDeTentatives } = require('../lib/limiteTentatives.js');
const courrielLib = require('../lib/courriel.js');
const { creerLimiteEnvois } = require('../lib/limiteEnvois.js');
const { creerServiceCourriels, creerSite } = require('../services/courriels.js');
const { creerMagasinCourriels } = require('../services/magasinCourriels.js');

const { BUTS, normaliserCourriel, erreurCourriel } = courrielLib;

/**
 * Réponse de « mot de passe oublié », la même dans tous les cas : compte
 * trouvé ou non, adresse confirmée ou non, compte Google ou non. Sinon, le
 * formulaire dirait à n'importe qui quelles adresses sont inscrites.
 */
const REPONSE_OUBLI = "Si un compte correspond, un courriel vient d'être envoyé à son adresse confirmée. " +
    "Regarde aussi dans tes courriels indésirables. Le lien est valide 1 heure.";

/**
 * Réponse volontairement identique pour « compte inconnu » et « mot de passe
 * incorrect ». Distinguer les deux dit à un inconnu quels noms existent.
 */
const ECHEC_CONNEXION = "Identifiant ou mot de passe incorrect.";

/** Coût bcrypt des empreintes de comptes. */
const TOURS_BCRYPT = 10;

/**
 * Une vraie empreinte, au même coût que celles des comptes, à comparer quand
 * le compte n'existe pas. La constante qui en tenait lieu n'en était pas une
 * (66 caractères au lieu de 60) : bcrypt la rejetait sans rien calculer, et un
 * nom inconnu répondait des centaines de fois plus vite qu'un mot de passe
 * faux. Calculée au premier besoin, une fois par processus.
 */
let empreinteFictive = null;
function empreinteDeComparaison() {
    if (!empreinteFictive) empreinteFictive = bcrypt.hash(crypto.randomBytes(18).toString('base64'), TOURS_BCRYPT);
    return empreinteFictive;
}

function monter(app, ctx) {
    const { auth, store, db, usePostgres, chargerUtilisateurs, sauvegarderUtilisateurs,
            photos, diffusion, logger = console } = ctx;
    // Partagé avec routes/google.js et routes/pools.js par server.js : un
    // compte visé par /login et par /auth/google/lier n'a qu'un compteur.
    const tentatives = ctx.tentatives || creerLimiteTentatives();
    const adresseDe = ctx.adresseClient || adresseClient;

    // Courriels : le service d'envoi (Resend), où vivent les adresses et les
    // liens, et le compteur d'envois. Tous remplaçables pour les tests.
    const envois = ctx.limiteEnvois || creerLimiteEnvois();
    const serviceCourriels = ctx.serviceCourriels || creerServiceCourriels({ logger });
    const magasinCourriels = ctx.magasinCourriels ||
        creerMagasinCourriels({ usePostgres, db, chargerUtilisateurs, sauvegarderUtilisateurs });
    const siteDe = ctx.siteDe || creerSite();

    /** Récupère un compte avec son empreinte, quel que soit le magasin. */
    async function lireCompte(username) {
        if (usePostgres) return db.getUserByUsername(username);
        const utilisateurs = await chargerUtilisateurs();
        return utilisateurs.find(u => u.username === username) || null;
    }

    /** Vérifie nom + mot de passe. Renvoie le compte, ou null. */
    async function verifier(username, password) {
        if (!username || !password) return null;
        const compte = await lireCompte(username);
        // Un compte ouvert par Google n'a pas de mot de passe : aucun mot de
        // passe ne doit l'ouvrir, pas même une chaîne vide.
        if (!compte || !compte.password) {
            // Comparaison malgré tout : sans elle, un compte inexistant
            // répondrait nettement plus vite qu'un mot de passe faux, ce qui
            // suffit à énumérer les comptes.
            await bcrypt.compare(String(password), await empreinteDeComparaison());
            return null;
        }
        const correspond = await bcrypt.compare(String(password), compte.password);
        return correspond ? compte : null;
    }

    /**
     * Le nom d'utilisateur derrière ce qui a été tapé. Un courriel inconnu
     * est rendu tel quel (en minuscules) : il échouera comme un nom inconnu,
     * avec le même message et le même temps de réponse.
     */
    async function nomDepuisIdentifiant(identifiant) {
        const brut = typeof identifiant === 'string' ? identifiant.trim() : '';
        if (!brut.includes('@')) return brut;
        const email = normaliserCourriel(brut);
        if (erreurCourriel(email)) return email;
        const compte = await magasinCourriels.compteParCourriel(email);
        return compte ? compte.username : email;
    }

    /**
     * `verifier`, derrière le compteur de tentatives (lib/limiteTentatives.js).
     *
     * Renvoie { compte } — null si refusé — ou { attenteMs } quand il faut
     * patienter : la vérification n'a alors même pas lieu. Un appel sans nom
     * ou sans mot de passe n'est pas un essai et ne compte pas.
     */
    async function verifierAvecLimite(req, identifiant, password) {
        // On se connecte avec son nom d'utilisateur OU son courriel CONFIRMÉ.
        // Une adresse seulement en attente n'ouvre rien : sinon, taper
        // l'adresse de quelqu'un sur son propre compte suffirait à se faire
        // passer pour lui ici. Le compteur suit le compte trouvé, pas ce qui
        // a été tapé : alterner nom et courriel ne double pas les essais.
        const username = await nomDepuisIdentifiant(identifiant);
        const qui = { compte: username, adresse: adresseDe(req) };
        const attenteMs = tentatives.attente('connexion', qui);
        if (attenteMs > 0) return { compte: null, attenteMs };

        const compte = await verifier(username, password);
        if (compte) tentatives.reussite('connexion', qui);
        else if (username && password) tentatives.echec('connexion', qui);
        return { compte, attenteMs: 0 };
    }

    /**
     * Confirme l'identité avant un geste lourd (export, suppression).
     *
     * Compte à mot de passe : le mot de passe. Compte ouvert par Google : il
     * n'y a rien à redemander, on exige alors le nom du compte retapé — une
     * barrière contre le geste réflexe, à défaut d'une preuve de possession.
     */
    async function confirmer(req) {
        const compte = await lireCompte(req.auth.username);
        if (compte && !compte.password) {
            const confirmation = typeof req.body?.confirmation === 'string' ? req.body.confirmation.trim() : '';
            return confirmation === compte.username
                ? { compte }
                : { message: "Le nom d'utilisateur saisi ne correspond pas." };
        }
        // Compté comme une connexion : une session volée ne doit pas servir à
        // deviner le mot de passe par l'export ou la suppression.
        const { compte: verifie, attenteMs } = await verifierAvecLimite(req, req.auth.username, req.body?.password);
        if (attenteMs) return { attenteMs };
        return verifie ? { compte: verifie } : { message: "Mot de passe incorrect." };
    }

    /** L'identifiant relationnel du compte, nécessaire aux nouvelles tables. */
    async function identifiantDe(username) {
        if (!usePostgres) return username;
        return db.getUserId(username);
    }

    /** L'identifiant d'un compte déjà lu : numérique en base, le nom en mode fichier. */
    const idDe = (compte) => (usePostgres ? compte.id : compte.username);

    /** Les liens portent le jeton après « # » : il n'apparaît ni dans les journaux du serveur, ni dans l'en-tête Referer. */
    const lienDe = (req, page, jeton) => `${siteDe(req)}/${page}${jeton ? `#jeton=${jeton}` : ''}`;

    /**
     * Envoie le lien de confirmation d'une adresse tapée par la personne.
     *
     * Si un AUTRE compte a déjà confirmé cette adresse, on n'envoie pas de
     * lien (il ne pourrait pas aboutir) mais un avis « tu as déjà un compte »,
     * à l'adresse elle-même. La réponse à l'écran reste la même : seul le
     * titulaire de la boîte apprend que l'adresse est prise.
     *
     * Renvoie false si la limite d'envois est atteinte.
     */
    async function envoyerConfirmation(req, compte, email) {
        if (!envois.reserver({ destination: email, adresse: adresseDe(req) })) return false;
        const titulaire = await magasinCourriels.compteParCourriel(email);
        if (titulaire && titulaire.username !== compte.username) {
            await serviceCourriels.envoyer(email, 'dejaInscrit', {
                username: titulaire.username,
                lienOubli: lienDe(req, 'motdepasse.html')
            });
            return true;
        }
        const { jeton, empreinte } = courrielLib.genererJetonLien();
        await magasinCourriels.creerJeton(idDe(compte), BUTS.CONFIRMER, empreinte, email,
            new Date(Date.now() + courrielLib.DUREE_CONFIRMATION_MS));
        await serviceCourriels.envoyer(email, 'confirmer', {
            username: compte.username,
            lien: lienDe(req, 'courriel.html', jeton)
        });
        return true;
    }

    /** Avis « ton mot de passe a été changé », si le compte a une adresse confirmée. */
    async function avisMotDePasseChange(req, compte) {
        if (!compte || !compte.email) return;
        await serviceCourriels.envoyer(compte.email, 'motDePasseChange', {
            username: compte.username,
            lienOubli: lienDe(req, 'motdepasse.html')
        });
    }

    /** Ce que /session et /account/email disent de l'adresse du compte. */
    const etatCourriel = (compte) => ({
        email: (compte && compte.email) || null,
        emailPending: (compte && compte.emailPending && compte.emailPending !== compte.email) ? compte.emailPending : null
    });

    // ───────────────────────────── Inscription ─────────────────────────────

    app.post('/signup', async (req, res) => {
        try {
            const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
            const password = req.body?.password;
            const email = normaliserCourriel(req.body?.email);

            if (!username || !password) {
                return res.status(400).json({ message: "Nom d'utilisateur et mot de passe requis." });
            }
            // Les contrôles vivent ici et pas seulement dans le formulaire : la
            // route est ouverte, un client n'est pas obligé d'y passer. Un nom
            // limité à lettres, chiffres et « _ » ne peut pas porter de HTML.
            const refusNom = erreurNom(username);
            if (refusNom) return res.status(400).json({ message: refusNom });
            if (contientGrossierete(username)) {
                return res.status(400).json({
                    message: "Ce nom d'utilisateur contient un terme inapproprié. Choisis-en un autre."
                });
            }
            // Le courriel est obligatoire : sans lui, un mot de passe oublié
            // veut dire un compte perdu.
            const refusCourriel = erreurCourriel(email);
            if (refusCourriel) return res.status(400).json({ message: refusCourriel });
            const refusMotDePasse = erreurMotDePasse(password, { username });
            if (refusMotDePasse) return res.status(400).json({ message: refusMotDePasse });

            const empreinte = await bcrypt.hash(password, TOURS_BCRYPT);

            // L'adresse part « en attente » : elle ne devient celle du compte
            // qu'une fois le lien ouvert. Même si un autre compte l'a déjà
            // confirmée, l'inscription se fait : refuser ici dirait à
            // n'importe qui que l'adresse est inscrite (envoyerConfirmation
            // prévient plutôt la boîte elle-même).
            let id;
            if (usePostgres) {
                if (await db.getUserByUsername(username)) {
                    return res.status(409).json({ message: "Ce nom d'utilisateur est déjà pris." });
                }
                const cree = await db.createUser(username, empreinte, false, null, { emailPending: email });
                id = cree && cree.id != null ? cree.id : await identifiantDe(username);
            } else {
                const utilisateurs = await chargerUtilisateurs();
                if (utilisateurs.some(u => u.username === username)) {
                    return res.status(409).json({ message: "Ce nom d'utilisateur est déjà pris." });
                }
                utilisateurs.push({ username, password: empreinte, isAdmin: false, email: null, emailPending: email });
                await sauvegarderUtilisateurs(utilisateurs);
                id = username;
            }

            // Inscription = connexion : demander de se reconnecter aussitôt
            // après avoir créé son compte n'apporte rien.
            const compte = { id, username, isAdmin: false, avatarUrl: '' };
            await auth.ouvrirSession(res, compte, req);

            try {
                await envoyerConfirmation(req, compte, email);
            } catch (erreur) {
                logger.error('Lien de confirmation impossible à préparer :', erreur.message);
            }

            logger.log(`✅ Compte créé : ${username}`);
            res.json({
                message: "Inscription réussie.",
                username, avatarUrl: '', isAdmin: false,
                emailPending: email
            });
        } catch (erreur) {
            if (erreur && erreur.message === 'Username already exists') {
                return res.status(409).json({ message: "Ce nom d'utilisateur est déjà pris." });
            }
            logger.error("Erreur à l'inscription :", erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    // ───────────────────────────── Connexion ─────────────────────────────

    app.post('/login', async (req, res) => {
        try {
            const { username, password } = req.body || {};
            const { compte, attenteMs } = await verifierAvecLimite(req, username, password);
            if (attenteMs) return refuserTropDeTentatives(res, attenteMs);
            if (!compte) return res.status(401).json({ message: ECHEC_CONNEXION });

            const identifiant = usePostgres ? await db.getUserId(compte.username) : compte.username;
            await auth.ouvrirSession(res, {
                id: identifiant,
                username: compte.username,
                isAdmin: !!compte.isAdmin,
                avatarUrl: compte.avatarUrl || ''
            }, req);

            res.json({
                message: "Connexion réussie.",
                username: compte.username,
                avatarUrl: compte.avatarUrl || '',
                isAdmin: !!compte.isAdmin
            });
        } catch (erreur) {
            logger.error('Erreur à la connexion :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /**
     * Connexion d'administration.
     *
     * Même vérification que tout le monde, plus la colonne `is_admin`. Le mot
     * de passe codé en dur qui vivait ici acceptait n'importe qui le
     * connaissait — et il était lisible dans le dépôt.
     */
    app.post('/admin-login', async (req, res) => {
        try {
            const { username, password } = req.body || {};
            const { compte, attenteMs } = await verifierAvecLimite(req, username, password);
            if (attenteMs) return refuserTropDeTentatives(res, attenteMs);
            if (!compte || !compte.isAdmin) {
                return res.status(401).json({ message: "Identifiants d'administration invalides." });
            }

            const identifiant = usePostgres ? await db.getUserId(compte.username) : compte.username;
            await auth.ouvrirSession(res, {
                id: identifiant,
                username: compte.username,
                isAdmin: true,
                avatarUrl: compte.avatarUrl || ''
            }, req);

            res.json({ message: "Connexion d'administration réussie.", username: compte.username, isAdmin: true });
        } catch (erreur) {
            logger.error("Erreur à la connexion d'administration :", erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /** Déconnexion : la session est révoquée côté serveur, pas seulement oubliée. */
    app.post('/logout', async (req, res) => {
        try {
            await auth.fermerSession(req, res);
            res.json({ message: "Déconnecté." });
        } catch (erreur) {
            logger.error('Erreur à la déconnexion :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /**
     * Qui suis-je ?
     *
     * La page appelle cette route au chargement au lieu de croire son propre
     * localStorage. Une session expirée ou révoquée renvoie donc immédiatement
     * un état déconnecté, au lieu d'un écran qui se croit connecté jusqu'au
     * premier refus.
     */
    app.get('/session', async (req, res) => {
        if (!req.auth) return res.json({ authenticated: false });

        let avatarUrl = req.auth.avatarUrl || '';
        let hasPassword = true;
        let courriel = { email: null, emailPending: null };
        let courrielConnu = false;
        try {
            const compte = await lireCompte(req.auth.username);
            if (compte) {
                avatarUrl = compte.avatarUrl || '';
                hasPassword = !!compte.password;
                courriel = etatCourriel(compte);
                courrielConnu = true;
            }
        } catch { /* l'avatar est cosmétique : son échec n'invalide pas la session */ }

        res.json({
            authenticated: true,
            username: req.auth.username,
            isAdmin: req.auth.isAdmin,
            avatarUrl,
            // Faux pour un compte ouvert par Google : l'export et la
            // suppression demandent alors le nom du compte, pas un mot de passe.
            hasPassword,
            // L'adresse confirmée, et celle qui attend son lien. La fenêtre
            // « Ajoute ton courriel » ne s'ouvre que si `emailKnown` est vrai :
            // une lecture ratée ne doit pas la faire apparaître à tort.
            email: courriel.email,
            emailPending: courriel.emailPending,
            emailKnown: courrielConnu,
            // Non nul quand une administration est en train de dépanner sous
            // cette identité : c'est ce qui permet à la page de garder le menu
            // de bascule et d'offrir le retour.
            impersonatedBy: req.auth.impersonatorUsername || null
        });
    });

    // ───────────────────────────── Mot de passe ─────────────────────────────

    /**
     * Changer son mot de passe.
     *
     * Le mot de passe actuel est exigé, et compté comme une tentative de
     * connexion : une session volée ne doit ni suffire à le changer, ni servir
     * à le deviner. Le changement ferme toutes les sessions du compte — c'est
     * ce qu'on attend en changeant un mot de passe qu'on croit connu d'autrui —
     * puis rouvre celle de ce navigateur.
     *
     * Refusé pendant une bascule d'administration : dépanner un compte n'est
     * pas en prendre possession.
     */
    app.post('/account/password', auth.requireAuth, async (req, res) => {
        try {
            if (req.auth.impersonatedBy) {
                return res.status(403).json({
                    message: "Impossible de changer le mot de passe d'un compte pendant une bascule d'administration.",
                    code: 'bascule'
                });
            }
            const username = req.auth.username;
            const actuel = req.body?.currentPassword;
            const nouveau = req.body?.newPassword;

            const existant = await lireCompte(username);
            if (!existant) return res.status(404).json({ message: "Compte introuvable." });
            if (!existant.password) {
                return res.status(400).json({
                    message: "Ce compte se connecte avec Google : il n'a pas de mot de passe à changer.",
                    code: 'compte_google'
                });
            }
            if (typeof actuel !== 'string' || !actuel) {
                return res.status(400).json({ message: "Saisis ton mot de passe actuel." });
            }

            // Le nouveau d'abord : une faute de frappe dans le nouveau mot de
            // passe ne doit pas coûter un essai sur l'actuel.
            const refus = erreurMotDePasse(nouveau, { username });
            if (refus) return res.status(400).json({ message: refus });
            if (nouveau === actuel) {
                return res.status(400).json({ message: "Le nouveau mot de passe doit être différent de l'actuel." });
            }

            const { compte, attenteMs } = await verifierAvecLimite(req, username, actuel);
            if (attenteMs) return refuserTropDeTentatives(res, attenteMs);
            if (!compte) return res.status(401).json({ message: "Mot de passe actuel incorrect." });

            const empreinte = await bcrypt.hash(nouveau, TOURS_BCRYPT);
            let ecrit = false;
            if (usePostgres) {
                ecrit = await db.updateUserPassword(username, empreinte);
            } else {
                const utilisateurs = await chargerUtilisateurs();
                const ligne = utilisateurs.find(u => u.username === username);
                if (ligne && ligne.password) {
                    ligne.password = empreinte;
                    await sauvegarderUtilisateurs(utilisateurs);
                    ecrit = true;
                }
            }
            if (!ecrit) return res.status(404).json({ message: "Compte introuvable." });

            // Toutes les sessions tombent, celle-ci comprise, puis celle-ci est
            // rouverte : ce navigateur reste connecté, les autres non.
            await auth.revoquerTout(req.auth.userId);
            await auth.ouvrirSession(res, {
                id: req.auth.userId,
                username,
                isAdmin: !!compte.isAdmin,
                avatarUrl: compte.avatarUrl || ''
            }, req);

            // Un lien « mot de passe oublié » encore valable ne doit pas
            // survivre au changement.
            try {
                await magasinCourriels.effacerJetons(idDe(existant), BUTS.REINITIALISER);
                await avisMotDePasseChange(req, existant);
            } catch (erreur) {
                logger.error('Suites du changement de mot de passe :', erreur.message);
            }

            logger.log(`🔑 Mot de passe changé : ${username}`);
            res.json({ message: "Mot de passe changé. Tes autres appareils ont été déconnectés." });
        } catch (erreur) {
            logger.error('Erreur au changement de mot de passe :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    // ───────────────────────────── Courriel ─────────────────────────────

    /**
     * Ajouter ou changer son adresse courriel.
     *
     * Exige le mot de passe (ou, pour un compte Google, le nom retapé) : une
     * session volée ne doit pas suffire à poser l'adresse d'un attaquant,
     * qui recevrait ensuite les liens « mot de passe oublié ». L'adresse
     * attend son lien de confirmation ; l'ancienne reste celle du compte
     * jusque-là, et sera prévenue du changement.
     */
    app.post('/account/email', auth.requireAuth, async (req, res) => {
        try {
            if (req.auth.impersonatedBy) {
                return res.status(403).json({
                    message: "Impossible de changer le courriel d'un compte pendant une bascule d'administration.",
                    code: 'bascule'
                });
            }
            const email = normaliserCourriel(req.body?.email);
            const refus = erreurCourriel(email);
            if (refus) return res.status(400).json({ message: refus });

            const { compte, message, attenteMs } = await confirmer(req);
            if (attenteMs) return refuserTropDeTentatives(res, attenteMs);
            if (!compte) return res.status(401).json({ message });

            if (compte.email === email) {
                return res.status(400).json({ message: "C'est déjà l'adresse confirmée de ton compte." });
            }
            if (!(await envoyerConfirmation(req, compte, email))) {
                return res.status(429).json({ message: "Trop de courriels envoyés. Réessaie dans une heure.", code: 'trop_envois' });
            }
            await magasinCourriels.poserEnAttente(idDe(compte), email);
            logger.log(`✉️ Courriel en attente de confirmation : ${compte.username}`);
            res.json({
                message: `Un lien de confirmation a été envoyé à ${email}.`,
                email: compte.email || null,
                emailPending: email
            });
        } catch (erreur) {
            logger.error("Erreur à l'ajout du courriel :", erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /** Renvoyer le lien de confirmation de l'adresse en attente. */
    app.post('/account/email/renvoyer', auth.requireAuth, async (req, res) => {
        try {
            const compte = await lireCompte(req.auth.username);
            const enAttente = compte && etatCourriel(compte).emailPending;
            if (!enAttente) return res.status(400).json({ message: "Aucune adresse n'attend de confirmation." });
            if (!(await envoyerConfirmation(req, compte, enAttente))) {
                return res.status(429).json({ message: "Trop de courriels envoyés. Réessaie dans une heure.", code: 'trop_envois' });
            }
            res.json({ message: `Nouveau lien envoyé à ${enAttente}.`, emailPending: enAttente });
        } catch (erreur) {
            logger.error('Erreur au renvoi du lien :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /**
     * Le lien de confirmation a été ouvert (courriel.html le poste).
     *
     * Pas de session exigée : le lien peut s'ouvrir sur le téléphone alors
     * que le compte a été créé sur l'ordinateur. C'est le jeton, reçu dans la
     * boîte, qui prouve qu'elle appartient à la personne.
     */
    app.post('/account/email/confirmer', async (req, res) => {
        try {
            const jeton = courrielLib.jetonRecu(req.body?.jeton);
            const ligne = jeton
                ? await magasinCourriels.consommerJeton(BUTS.CONFIRMER, courrielLib.empreinteJetonLien(jeton))
                : null;
            if (!ligne || !ligne.email) {
                return res.status(400).json({
                    message: "Ce lien n'est plus valide. Demande un nouveau lien depuis le menu de ton compte.",
                    code: 'lien_invalide'
                });
            }
            let resultat;
            try {
                resultat = await magasinCourriels.confirmer(ligne.userId, ligne.email);
            } catch (erreur) {
                if (erreur && erreur.code === 'courriel_pris') {
                    return res.status(409).json({
                        message: "Cette adresse a été confirmée sur un autre compte entre-temps.",
                        code: 'courriel_pris'
                    });
                }
                throw erreur;
            }
            if (resultat && resultat.ancien && resultat.ancien !== ligne.email) {
                await serviceCourriels.envoyer(resultat.ancien, 'courrielChange', {
                    username: ligne.username,
                    nouveau: courrielLib.masquerCourriel(ligne.email)
                });
            }
            logger.log(`✉️ Courriel confirmé : ${ligne.username}`);
            res.json({ message: 'Courriel confirmé.', email: ligne.email, username: ligne.username });
        } catch (erreur) {
            logger.error('Erreur à la confirmation du courriel :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    // ───────────────────────── Mot de passe oublié ─────────────────────────

    /** Prépare et envoie le lien de réinitialisation d'un compte. */
    async function envoyerReinitialisation(req, compte, { dureeMs = courrielLib.DUREE_REINITIALISATION_MS } = {}) {
        const { jeton, empreinte } = courrielLib.genererJetonLien();
        await magasinCourriels.creerJeton(idDe(compte), BUTS.REINITIALISER, empreinte, compte.email || null,
            new Date(Date.now() + dureeMs));
        return lienDe(req, 'motdepasse.html', jeton);
    }

    /**
     * Le travail de « mot de passe oublié », après la réponse. Les cas où
     * rien ne part (compte inconnu, adresse jamais confirmée, limite
     * atteinte) prennent ainsi le même temps, vus du formulaire, que ceux où
     * un courriel part.
     */
    async function traiterOubli(req, identifiant) {
        if (!identifiant || identifiant.length > 254) return;
        const parCourriel = identifiant.includes('@');
        if (!envois.reserver({ destination: identifiant.toLowerCase(), adresse: adresseDe(req) })) {
            logger.warn('🔑 Mot de passe oublié : limite d’envois atteinte, demande ignorée.');
            return;
        }
        const compte = parCourriel
            ? await magasinCourriels.compteParCourriel(normaliserCourriel(identifiant))
            : await lireCompte(identifiant);
        // Seule une adresse CONFIRMÉE reçoit un lien.
        if (!compte || !compte.email) return;

        if (!compte.password) {
            await serviceCourriels.envoyer(compte.email, 'compteGoogle', {
                username: compte.username,
                lienConnexion: lienDe(req, 'login.html')
            });
            return;
        }
        const lien = await envoyerReinitialisation(req, compte);
        await serviceCourriels.envoyer(compte.email, 'reinitialiser', { username: compte.username, lien });
        logger.log(`🔑 Lien de réinitialisation envoyé : ${compte.username}`);
    }

    app.post('/account/mot-de-passe-oublie', async (req, res) => {
        const identifiant = typeof req.body?.identifiant === 'string' ? req.body.identifiant.trim() : '';
        if (!identifiant) return res.status(400).json({ message: "Entre ton courriel ou ton nom d'utilisateur." });
        res.json({ message: REPONSE_OUBLI });
        try {
            await traiterOubli(req, identifiant);
        } catch (erreur) {
            logger.error('Erreur « mot de passe oublié » :', erreur);
        }
    });

    /** Le lien est-il encore bon ? motdepasse.html le demande avant d'afficher le formulaire. */
    app.post('/account/reinitialiser/etat', async (req, res) => {
        try {
            const jeton = courrielLib.jetonRecu(req.body?.jeton);
            const ligne = jeton
                ? await magasinCourriels.lireJeton(BUTS.REINITIALISER, courrielLib.empreinteJetonLien(jeton))
                : null;
            if (!ligne || !ligne.password) return res.json({ valide: false });
            res.json({ valide: true, username: ligne.username });
        } catch (erreur) {
            logger.error('Erreur à la lecture du lien :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /**
     * Choisir un nouveau mot de passe avec le lien reçu.
     *
     * Le lien ne sert qu'une fois. Toutes les sessions du compte tombent
     * (celle d'un éventuel intrus comprise), puis celle de ce navigateur
     * s'ouvre, et l'adresse confirmée reçoit l'avis « mot de passe changé ».
     */
    app.post('/account/reinitialiser', async (req, res) => {
        try {
            const jeton = courrielLib.jetonRecu(req.body?.jeton);
            const empreinte = courrielLib.empreinteJetonLien(jeton);
            const invalide = () => res.status(400).json({
                message: "Ce lien n'est plus valide. Demande un nouveau lien.",
                code: 'lien_invalide'
            });
            if (!jeton) return invalide();

            // Lu d'abord sans le consommer : une faute dans le nouveau mot de
            // passe ne doit pas brûler le lien.
            const apercu = await magasinCourriels.lireJeton(BUTS.REINITIALISER, empreinte);
            if (!apercu || !apercu.password) return invalide();
            const nouveau = req.body?.password;
            const refus = erreurMotDePasse(nouveau, { username: apercu.username });
            if (refus) return res.status(400).json({ message: refus });

            const ligne = await magasinCourriels.consommerJeton(BUTS.REINITIALISER, empreinte);
            if (!ligne || !ligne.password) return invalide();

            const hash = await bcrypt.hash(nouveau, TOURS_BCRYPT);
            let ecrit = false;
            if (usePostgres) {
                ecrit = await db.updateUserPassword(ligne.username, hash);
            } else {
                const utilisateurs = await chargerUtilisateurs();
                const fiche = utilisateurs.find(u => u.username === ligne.username);
                if (fiche && fiche.password) {
                    fiche.password = hash;
                    await sauvegarderUtilisateurs(utilisateurs);
                    ecrit = true;
                }
            }
            if (!ecrit) return invalide();

            await auth.revoquerTout(ligne.userId);
            await magasinCourriels.effacerJetons(ligne.userId, BUTS.REINITIALISER);
            // Le compte a prouvé qui il est : ses essais ratés sont oubliés.
            tentatives.reussite('connexion', { compte: ligne.username });
            await auth.ouvrirSession(res, {
                id: ligne.userId,
                username: ligne.username,
                isAdmin: !!ligne.isAdmin,
                avatarUrl: ligne.avatarUrl || ''
            }, req);
            await avisMotDePasseChange(req, { username: ligne.username, email: ligne.emailCompte });

            logger.log(`🔑 Mot de passe réinitialisé : ${ligne.username}`);
            res.json({
                message: 'Mot de passe changé. Tes autres appareils ont été déconnectés.',
                username: ligne.username,
                avatarUrl: ligne.avatarUrl || '',
                isAdmin: !!ligne.isAdmin
            });
        } catch (erreur) {
            logger.error('Erreur à la réinitialisation :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /**
     * L'administration crée un lien de réinitialisation à la main, pour un
     * membre qui n'a pas (encore) de courriel confirmé. Le lien est montré à
     * l'administration, qui le transmet elle-même ; il vaut 24 heures et ne
     * sert qu'une fois. Journalisé.
     *
     * `requireAdmin` et pas `requireBascule` : une session de bascule n'est
     * pas une session d'administration.
     */
    app.post('/admin/lien-reinitialisation', auth.requireAdmin, async (req, res) => {
        try {
            if (req.auth.impersonatedBy) {
                return res.status(403).json({ message: "Reviens à ton compte d'administration d'abord.", code: 'bascule' });
            }
            const cible = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
            const compte = cible ? await lireCompte(cible) : null;
            if (!compte) return res.status(404).json({ message: "Compte introuvable." });
            if (!compte.password) {
                return res.status(400).json({ message: "Ce compte se connecte avec Google : il n'a pas de mot de passe.", code: 'compte_google' });
            }
            const lien = await envoyerReinitialisation(req, compte, { dureeMs: courrielLib.DUREE_REINITIALISATION_ADMIN_MS });
            logger.warn(`🔐 Lien de réinitialisation créé par ${req.auth.username} pour ${compte.username}`);
            res.json({ lien, username: compte.username, expireDans: '24 heures' });
        } catch (erreur) {
            logger.error('Erreur au lien de réinitialisation :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    // ───────────────────── Droits Loi 25 : export, suppression ─────────────────────

    /**
     * Portabilité. Exige la session ET le mot de passe : une session volée ne
     * doit pas suffire à télécharger l'ensemble des données d'une personne.
     */
    app.post('/account/export', auth.requireAuth, async (req, res) => {
        try {
            const { compte, message, attenteMs } = await confirmer(req);
            if (attenteMs) return refuserTropDeTentatives(res, attenteMs);
            if (!compte) return res.status(401).json({ message });

            const username = req.auth.username;
            const tousLesPools = await store.lireTous();

            const pools = [];
            for (const [nomPool, enveloppe] of Object.entries(tousLesPools)) {
                for (const [nomEquipe, equipe] of Object.entries(enveloppe.data.teams || {})) {
                    if ((equipe.members || []).includes(username)) {
                        pools.push({
                            pool: nomPool,
                            equipe: nomEquipe,
                            membres: equipe.members,
                            offensive: equipe.offensive || [],
                            defensive: equipe.defensive || [],
                            goalie: equipe.goalie || [],
                            rookie: equipe.rookie || [],
                            teams: equipe.teams || []
                        });
                    }
                }
            }

            let notifications = [];
            // Les navigateurs abonnés aux alertes : lequel, et depuis quand.
            // Pas leurs clés, qui ne servent qu'à chiffrer pour eux.
            let appareilsAlertes = [];
            let messages = [];
            if (usePostgres) {
                try {
                    const identifiant = await db.getUserId(username);
                    if (identifiant) {
                        notifications = await db.exportNotificationsForUser(identifiant);
                        if (typeof db.exportPushSubscriptionsForUser === 'function') {
                            appareilsAlertes = (await db.exportPushSubscriptionsForUser(identifiant))
                                .map(a => ({ navigateur: a.user_agent || null, depuis: a.created_at }));
                        }
                        if (typeof db.exportPoolMessagesForUser === 'function') {
                            messages = await db.exportPoolMessagesForUser(identifiant);
                        }
                    }
                } catch (erreur) {
                    logger.error('Export des notifications impossible :', erreur.message);
                }
            }

            res.json({
                genereLe: new Date().toISOString(),
                compte: {
                    username,
                    avatarUrl: compte.avatarUrl || '',
                    connexionGoogle: !!compte.googleSub,
                    courriel: compte.email || null,
                    courrielEnAttente: compte.emailPending || null
                },
                pools,
                notifications,
                appareilsAlertes,
                messages
            });
        } catch (erreur) {
            logger.error("Erreur à l'export du compte :", erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /**
     * Suppression de compte.
     *
     * L'ordre compte : on dissocie des pools DANS une transaction par pool
     * (donc sans écraser les modifications d'autrui), puis on supprime le
     * compte, puis on révoque les sessions. Les lignes rattachées à
     * `users.id` — sessions, notifications — partent par cascade ; l'activité
     * garde ses événements mais perd son acteur (`ON DELETE SET NULL`), ce qui
     * conserve l'historique de compétition sans conserver de profil.
     */
    app.post('/account/delete', auth.requireAuth, async (req, res) => {
        try {
            const { compte, message, attenteMs } = await confirmer(req);
            if (attenteMs) return refuserTropDeTentatives(res, attenteMs);
            if (!compte) return res.status(401).json({ message });

            const username = req.auth.username;
            const identifiant = usePostgres ? await db.getUserId(username) : username;

            const tousLesPools = await store.lireTous();
            // Une invitation en attente porte aussi le nom de la personne :
            // elle part avec le compte, comme l'appartenance.
            const concernes = Object.entries(tousLesPools)
                .filter(([, enveloppe]) => poolOps.estMembre(enveloppe.data, username) ||
                    !!poolOps.invitationPour(enveloppe.data, username))
                .map(([nom]) => nom);

            for (const nomPool of concernes) {
                try {
                    await store.muterPool(nomPool, {
                        scope: 'compte:suppression',
                        appliquer: async ({ data }) => {
                            if (poolOps.estMembre(data, username)) poolOps.quitterEquipe(data, username);
                            poolOps.retirerInvitation(data, username);
                            return { valeur: { pool: nomPool } };
                        }
                    });
                } catch (erreur) {
                    logger.error(`Dissociation impossible pour ${nomPool} :`, erreur.message);
                }
            }

            if (compte.avatarUrl) await photos.supprimer(compte.avatarUrl);

            if (usePostgres) {
                await db.deleteUser(username);
            } else {
                const utilisateurs = await chargerUtilisateurs();
                await sauvegarderUtilisateurs(utilisateurs.filter(u => u.username !== username));
            }

            await auth.revoquerTout(identifiant);
            await auth.fermerSession(req, res);

            for (const nomPool of concernes) {
                try {
                    const frais = await store.lire(nomPool);
                    if (frais) diffusion.poolMisAJour(nomPool, frais.data, frais.revision);
                    await diffusion.resynchroniserPool(nomPool);
                } catch { /* diffusion : le prochain rafraîchissement rattrape */ }
            }
            await diffusion.resynchroniserUtilisateur(username);

            logger.log(`🗑️ Compte supprimé : ${username} (dissocié de ${concernes.length} pool(s))`);
            res.json({ message: "Compte supprimé définitivement.", poolsTouches: concernes.length });
        } catch (erreur) {
            logger.error('Erreur à la suppression du compte :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    // ───────────────────────────── Administration ─────────────────────────────

    /**
     * Le pilote d'une session de bascule est-il encore administrateur ?
     *
     * `requireBascule` ne lit que la session, et la session porte l'identité
     * du pilote telle qu'elle était à l'ouverture. Si ses droits lui ont été
     * retirés depuis, la session de bascule continuerait sinon de circuler
     * d'un compte à l'autre jusqu'à son expiration. On relit donc la colonne,
     * comme partout ailleurs : `is_admin` vient de la base, jamais d'un
     * souvenir.
     *
     * Une session d'administration ordinaire ne coûte aucune lecture : son
     * `isAdmin` sort déjà de la jointure sur `users`.
     */
    async function piloteEncoreAdmin(req) {
        if (!req.auth || !req.auth.impersonatedBy) return true;
        const pilote = await lireCompte(req.auth.impersonatorUsername);
        return !!(pilote && pilote.isAdmin);
    }

    /** Refus commun aux deux routes de bascule. */
    async function refuserPiloteDechu(req, res) {
        if (await piloteEncoreAdmin(req)) return false;
        res.status(403).json({
            message: "La session d'administration qui a ouvert cette bascule n'est plus valable. Reconnecte-toi.",
            code: 'bascule_perimee'
        });
        return true;
    }

    app.get('/admin-users', auth.requireBascule, async (req, res) => {
        if (await refuserPiloteDechu(req, res)) return;
        try {
            const utilisateurs = await chargerUtilisateurs();
            res.json({ users: utilisateurs.map(u => u.username) });
        } catch (erreur) {
            logger.error('Erreur à la lecture des comptes :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /**
     * Basculer vers un autre compte, pour le dépannage.
     *
     * Ouvre réellement une session AU NOM de la personne visée : avant, la
     * route renvoyait simplement le nom demandé et le client le recopiait dans
     * localStorage — autant dire que n'importe qui pouvait « basculer » sans
     * rien demander à personne. Le basculement est journalisé : usurper une
     * identité, même pour aider, doit laisser une trace.
     */
    app.post('/admin-switch-user', auth.requireBascule, async (req, res) => {
        try {
            if (await refuserPiloteDechu(req, res)) return;

            const cible = typeof req.body?.targetUsername === 'string' ? req.body.targetUsername.trim() : '';
            if (!cible) return res.status(400).json({ message: "Compte cible requis." });

            const compte = await lireCompte(cible);
            if (!compte) return res.status(404).json({ message: "Compte introuvable." });

            // La racine de la chaîne, pas le maillon précédent. Sur
            // admin → fza → fzb, c'est toujours `admin` qui pilote : retenir
            // `fza` ferait d'une bascule un moyen de se donner un billet de
            // retour vers un compte qu'on n'a jamais possédé.
            const pilote = req.auth.impersonatedBy
                ? { id: req.auth.impersonatedBy, username: req.auth.impersonatorUsername }
                : { id: req.auth.userId, username: req.auth.username };

            // Revenir chez soi n'est pas une bascule : la session redevient
            // pleinement celle de l'administration, sans billet de retour.
            const retourChezSoi = compte.username === pilote.username;

            const identifiant = usePostgres ? await db.getUserId(cible) : cible;
            await auth.ouvrirSession(res, {
                id: identifiant,
                username: compte.username,
                isAdmin: !!compte.isAdmin,
                avatarUrl: compte.avatarUrl || ''
            }, req, retourChezSoi ? null : { impersonatedBy: pilote.id, impersonatorUsername: pilote.username });

            logger.warn(
                retourChezSoi
                    ? `🔐 Fin de bascule : ${req.auth.username} → ${cible} (retour)`
                    : `🔐 Bascule d'administration : ${pilote.username} → ${cible}`
            );
            res.json({
                message: retourChezSoi ? `Retour au compte ${cible}.` : `Basculé vers ${cible}.`,
                username: cible,
                isAdmin: !!compte.isAdmin,
                impersonatedBy: retourChezSoi ? null : pilote.username
            });
        } catch (erreur) {
            logger.error('Erreur au changement de compte :', erreur);
            res.status(500).json({ message: "Erreur interne du serveur." });
        }
    });

    /** Profil public : le nom et l'avatar, rien d'autre. */
    app.get('/user-profile/:username', async (req, res) => {
        try {
            const compte = await lireCompte(req.params.username);
            if (!compte) return res.status(404).json({ message: "Utilisateur non trouvé." });
            res.json({ username: compte.username, avatarUrl: compte.avatarUrl || '' });
        } catch (erreur) {
            logger.error('Erreur /user-profile :', erreur);
            res.status(500).json({ message: "Erreur interne." });
        }
    });

    return {
        verifier, verifierAvecLimite, lireCompte, identifiantDe,
        // Pour routes/google.js : l'adresse vérifiée par Google.
        courriels: { magasin: magasinCourriels, service: serviceCourriels, idDe }
    };
}

module.exports = { monter, ECHEC_CONNEXION, REPONSE_OUBLI };
