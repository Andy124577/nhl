/**
 * La discussion d'un pool : ce qu'on accepte, ce que chacun voit.
 *
 * Pur : ni base, ni réseau. routes/messages.js lit et écrit, ce module décide.
 */

'use strict';

const authz = require('./authz.js');
const { contientGrossiereteMessage } = require('../profanity.js');

const LONGUEUR_MAX = 300;
/** Messages gardés par pool ; aussi ce que la page affiche. */
const GARDES = 150;
/** Signalements qui cachent un message à tout le monde, sans attendre l'organisateur. */
const SIGNALEMENTS_MAX = 3;

/** Le texte tel qu'on le garde : fins de ligne et blancs superflus retirés. */
function nettoyer(texte) {
    return String(texte == null ? '' : texte)
        .replace(/\r\n?/g, '\n')
        // Caractères de contrôle et marques de sens d'écriture : invisibles,
        // ils servent surtout à déguiser un message.
        .replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B\u202A-\u202E\u2066-\u2069]/g, ' ')
        .replace(/[^\S\n]+/g, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** @returns {{ok: true, texte: string}|{ok: false, message: string}} */
function valider(brut) {
    if (typeof brut !== 'string') return { ok: false, message: 'Écris un message.' };
    const texte = nettoyer(brut);
    if (!texte) return { ok: false, message: 'Écris un message.' };
    if ([...texte].length > LONGUEUR_MAX) return { ok: false, message: `Ton message dépasse ${LONGUEUR_MAX} caractères.` };
    if (contientGrossiereteMessage(texte)) return { ok: false, message: 'Ton message contient un terme inapproprié. Reformule-le.' };
    return { ok: true, texte };
}

/**
 * Les messages tels qu'une personne les voit : ceux qu'elle a signalés
 * disparaissent pour elle, ceux que trois personnes ont signalés pour tous.
 * L'organisateur les voit encore, avec le nombre de signalements : c'est à lui
 * de trancher — sauf pour les siens, qu'il ne se remet pas lui-même.
 *
 * lignes : [{ id, auteur, texte, moment, signalePar: [username] }]
 */
function vuePour(lignes, { pool, username, isAdmin = false }) {
    const moderateur = authz.peutAdministrer(pool, { username, isAdmin });
    const sortie = [];
    for (const { signalePar = [], ...message } of lignes || []) {
        const n = signalePar.length;
        const mien = message.auteur === username;
        const cache = signalePar.includes(username) || n >= SIGNALEMENTS_MAX;
        if (cache && (mien || !moderateur)) continue;
        sortie.push({
            ...message,
            ...(moderateur && !mien && n ? { signalements: n } : {})
        });
    }
    return sortie;
}

/** Retirer un message : son auteur, ou qui organise le pool. */
function peutRetirer(message, { pool, username, isAdmin = false }) {
    return !!message && (message.auteur === username || authz.peutAdministrer(pool, { username, isAdmin }));
}

/** Qui prévenir d'un signalement : qui organise le pool, sauf l'auteur du message et qui signale. */
function aPrevenir(pool, message, username) {
    return authz.membresDuPool(pool).filter(m =>
        m !== message.auteur && m !== username && authz.peutAdministrer(pool, { username: m }));
}

module.exports = { LONGUEUR_MAX, GARDES, SIGNALEMENTS_MAX, nettoyer, valider, vuePour, peutRetirer, aPrevenir };
