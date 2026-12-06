/**
 * Les adresses courriel d'un compte, et les jetons qu'on leur envoie.
 *
 * Pur : ni base, ni réseau. Utilisé par routes/courriels.js (inscription,
 * confirmation, mot de passe oublié), routes/identity.js et routes/google.js.
 *
 * Le courriel ne sert qu'à deux choses (politique de confidentialité) :
 * retrouver l'accès au compte, et les avis de sécurité (« ton mot de passe a
 * été changé »). Il n'est jamais montré aux autres membres d'un pool.
 */

'use strict';

const crypto = require('crypto');

/** RFC 5321 : 254 caractères au plus pour une adresse utilisable. */
const COURRIEL_MAX = 254;

/**
 * Volontairement simple : un « @ », quelque chose de chaque côté, un point
 * dans le domaine, aucun espace. La seule vraie vérification d'une adresse,
 * c'est le lien de confirmation qu'on y envoie.
 */
const MOTIF_COURRIEL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:.]{2,}$/;

/** Une heure pour le lien « mot de passe oublié ». */
const DUREE_REINITIALISATION_MS = 60 * 60 * 1000;
/** Le lien que l'administration crée à la main : un jour, le temps de le transmettre. */
const DUREE_REINITIALISATION_ADMIN_MS = 24 * 60 * 60 * 1000;
/** Deux jours pour confirmer une adresse. */
const DUREE_CONFIRMATION_MS = 48 * 60 * 60 * 1000;

const BUTS = Object.freeze({ CONFIRMER: 'verify_email', REINITIALISER: 'reset_password' });

/**
 * L'adresse telle qu'on l'enregistre : sans espaces autour, en minuscules.
 * « Andy@Gmail.com » et « andy@gmail.com » sont la même boîte en pratique, et
 * un seul compte doit pouvoir la porter.
 */
function normaliserCourriel(valeur) {
    return typeof valeur === 'string' ? valeur.trim().toLowerCase() : '';
}

/** Message d'erreur pour une adresse refusée, ou null si elle convient. */
function erreurCourriel(valeur) {
    const courriel = normaliserCourriel(valeur);
    if (!courriel) return 'Entre ton adresse courriel.';
    if (courriel.length > COURRIEL_MAX || !MOTIF_COURRIEL.test(courriel)) {
        return "Cette adresse courriel ne semble pas valide.";
    }
    return null;
}

/**
 * « a•••@gmail.com » : assez pour se reconnaître, pas assez pour qu'un
 * passant lise l'adresse par-dessus l'épaule. Le domaine reste entier.
 */
function masquerCourriel(valeur) {
    const courriel = normaliserCourriel(valeur);
    const arobase = courriel.lastIndexOf('@');
    if (arobase < 1) return '';
    const local = courriel.slice(0, arobase);
    return `${local[0]}${'•'.repeat(Math.min(6, Math.max(2, local.length - 1)))}${courriel.slice(arobase)}`;
}

/**
 * Un jeton de lien : 32 octets de hasard. Seule son empreinte SHA-256 va en
 * base, comme pour les sessions : une copie de la table ne permet de
 * réinitialiser aucun mot de passe.
 */
function genererJetonLien() {
    const jeton = crypto.randomBytes(32).toString('base64url');
    return { jeton, empreinte: empreinteJetonLien(jeton) };
}

function empreinteJetonLien(jeton) {
    return crypto.createHash('sha256').update(String(jeton || ''), 'utf8').digest('hex');
}

/** Un jeton reçu d'un formulaire : base64url, longueur attendue, sinon rien. */
function jetonRecu(valeur) {
    return typeof valeur === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(valeur) ? valeur : '';
}

module.exports = {
    COURRIEL_MAX,
    BUTS,
    DUREE_REINITIALISATION_MS,
    DUREE_REINITIALISATION_ADMIN_MS,
    DUREE_CONFIRMATION_MS,
    normaliserCourriel,
    erreurCourriel,
    masquerCourriel,
    genererJetonLien,
    empreinteJetonLien,
    jetonRecu
};
