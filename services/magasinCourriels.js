/**
 * Où vivent les adresses courriel et les liens à usage unique.
 *
 * PostgreSQL en service (db.js, migration 0013). En mode fichier
 * (développement, tests), les adresses vont sur les fiches de users.json et
 * les liens restent en mémoire : un redémarrage les perd, et il suffit d'en
 * redemander un.
 *
 * `userId` : l'identifiant numérique en base, le nom d'utilisateur en mode
 * fichier (comme partout ailleurs dans routes/identity.js).
 */

'use strict';

function erreurCourrielPris() {
    return Object.assign(new Error('Email already exists'), { code: 'courriel_pris' });
}

function magasinPostgres(db) {
    return {
        compteParCourriel: (email) => db.getUserByEmail(email),
        poserEnAttente: (userId, email) => db.setPendingEmail(userId, email),
        async confirmer(userId, email) {
            try {
                return await db.confirmEmail(userId, email);
            } catch (erreur) {
                if (erreur && erreur.code === '23505') throw erreurCourrielPris();
                throw erreur;
            }
        },
        poserVerifieSiLibre: async (userId, email) => {
            try { return await db.setVerifiedEmailIfFree(userId, email); } catch (e) {
                if (e && e.code === '23505') return false;
                throw e;
            }
        },
        creerJeton: (userId, but, empreinte, email, expireLe) =>
            db.createAccountToken(userId, but, empreinte, email, expireLe),
        lireJeton: (but, empreinte) => db.peekAccountToken(but, empreinte),
        consommerJeton: (but, empreinte) => db.consumeAccountToken(but, empreinte),
        effacerJetons: (userId, but) => db.deleteAccountTokens(userId, but)
    };
}

function magasinFichier({ chargerUtilisateurs, sauvegarderUtilisateurs, horloge = () => Date.now() }) {
    /** empreinte → { userId, but, email, expireLe, utilise } */
    const jetons = new Map();

    async function fiche(userId) {
        const liste = await chargerUtilisateurs();
        return { liste, ligne: liste.find(u => u.username === userId) || null };
    }

    async function vue(entree) {
        const { ligne } = await fiche(entree.userId);
        if (!ligne) return null;
        return {
            userId: entree.userId,
            email: entree.email || null,
            username: ligne.username,
            password: ligne.password || null,
            isAdmin: !!ligne.isAdmin,
            avatarUrl: ligne.avatarUrl || '',
            emailCompte: ligne.email || null,
            emailPending: ligne.emailPending || null
        };
    }

    function valable(entree, but) {
        return entree && entree.but === but && !entree.utilise && entree.expireLe > horloge();
    }

    return {
        async compteParCourriel(email) {
            const liste = await chargerUtilisateurs();
            const ligne = liste.find(u => u.email === email);
            return ligne ? { ...ligne, id: ligne.username } : null;
        },
        async poserEnAttente(userId, email) {
            const { liste, ligne } = await fiche(userId);
            if (!ligne) return;
            ligne.emailPending = email;
            await sauvegarderUtilisateurs(liste);
        },
        async confirmer(userId, email) {
            const { liste, ligne } = await fiche(userId);
            if (!ligne) return null;
            if (liste.some(u => u !== ligne && u.email === email)) throw erreurCourrielPris();
            const ancien = ligne.email || null;
            ligne.email = email;
            if (ligne.emailPending === email) ligne.emailPending = null;
            await sauvegarderUtilisateurs(liste);
            return { ancien };
        },
        async poserVerifieSiLibre(userId, email) {
            const { liste, ligne } = await fiche(userId);
            if (!ligne || ligne.email || liste.some(u => u.email === email)) return false;
            ligne.email = email;
            if (ligne.emailPending === email) ligne.emailPending = null;
            await sauvegarderUtilisateurs(liste);
            return true;
        },
        async creerJeton(userId, but, empreinte, email, expireLe) {
            for (const [cle, entree] of jetons) {
                if (entree.userId === userId && entree.but === but) jetons.delete(cle);
            }
            jetons.set(empreinte, { userId, but, email, expireLe: new Date(expireLe).getTime(), utilise: false });
        },
        async lireJeton(but, empreinte) {
            const entree = jetons.get(empreinte);
            return valable(entree, but) ? vue(entree) : null;
        },
        async consommerJeton(but, empreinte) {
            const entree = jetons.get(empreinte);
            if (!valable(entree, but)) return null;
            entree.utilise = true;
            return vue(entree);
        },
        async effacerJetons(userId, but) {
            for (const [cle, entree] of jetons) {
                if (entree.userId === userId && entree.but === but) jetons.delete(cle);
            }
        }
    };
}

function creerMagasinCourriels({ usePostgres, db, chargerUtilisateurs, sauvegarderUtilisateurs, horloge }) {
    return usePostgres ? magasinPostgres(db) : magasinFichier({ chargerUtilisateurs, sauvegarderUtilisateurs, horloge });
}

module.exports = { creerMagasinCourriels };
