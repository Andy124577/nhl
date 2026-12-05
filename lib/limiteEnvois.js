/**
 * Combien de courriels on accepte d'envoyer, et à qui.
 *
 * « Mot de passe oublié », « Renvoyer le lien » et l'inscription envoient un
 * courriel à une adresse que la personne tape elle-même. Sans limite, le
 * formulaire servirait à inonder la boîte de quelqu'un d'autre, et à vider le
 * quota du service d'envoi (Resend gratuit : 100 par jour).
 *
 * Fenêtre glissante d'une heure, deux compteurs : par DESTINATION (adresse ou
 * compte visé) et par ADRESSE IP. En mémoire, comme lib/limiteTentatives.js :
 * une seule instance sert le site.
 */

'use strict';

const HEURE = 60 * 60 * 1000;

const REGLES = {
    /** Une même boîte ne reçoit pas plus de 3 liens à l'heure. */
    destination: 3,
    /** Une même adresse IP n'en déclenche pas plus de 10 à l'heure. */
    adresse: 10
};

function creerLimiteEnvois({ regles = REGLES, horloge = () => Date.now(), fenetreMs = HEURE, max = 20000 } = {}) {
    /** clé → horodatages des envois dans la fenêtre */
    const envois = new Map();

    function recents(cle) {
        const limite = horloge() - fenetreMs;
        const liste = (envois.get(cle) || []).filter(t => t > limite);
        if (liste.length) envois.set(cle, liste); else envois.delete(cle);
        return liste;
    }

    /**
     * Réserve un envoi s'il est permis. Renvoie true (compté) ou false (refusé,
     * rien n'est compté).
     */
    function reserver({ destination, adresse }) {
        const cles = [];
        if (destination) cles.push([`d|${String(destination).toLowerCase()}`, regles.destination]);
        if (adresse) cles.push([`a|${adresse}`, regles.adresse]);
        for (const [cle, plafond] of cles) {
            if (recents(cle).length >= plafond) return false;
        }
        const maintenant = horloge();
        for (const [cle] of cles) {
            const liste = recents(cle);
            liste.push(maintenant);
            envois.delete(cle);
            envois.set(cle, liste);
        }
        while (envois.size > max) envois.delete(envois.keys().next().value);
        return true;
    }

    return { reserver, taille: () => envois.size };
}

module.exports = { REGLES, creerLimiteEnvois };
