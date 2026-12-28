/**
 * La relève de l'organisateur.
 *
 * Un pool dépend de la personne qui l'a créé : elle seule lance le repêchage,
 * règle le pool, ouvre la saison suivante. Quand elle ne vient plus, un autre
 * membre peut devenir le deuxième organisateur (`pool.releve`). La personne
 * qui a créé le pool garde tous ses droits ; à son retour, elle peut mettre
 * fin à la relève.
 *
 * L'absence se lit à la dernière visite de ses sessions (db.derniereVisite) :
 * deux semaines, la durée après laquelle une session inactive expire aussi
 * (lib/session.js).
 */

'use strict';

const authz = require('./authz.js');

const ABSENCE_JOURS = 14;
const JOUR_MS = 24 * 60 * 60 * 1000;

/** Depuis combien de jours ce compte n'est pas venu ; Infinity s'il n'existe plus. */
function joursAbsence(visite, maintenant = Date.now()) {
    if (!visite || !visite.existe || !visite.vuLe) return Infinity;
    const vu = new Date(visite.vuLe).getTime();
    return Number.isFinite(vu) ? Math.max(0, Math.floor((maintenant - vu) / JOUR_MS)) : Infinity;
}

const absent = (visite, maintenant) => joursAbsence(visite, maintenant) >= ABSENCE_JOURS;

/**
 * Ce membre peut-il prendre la relève ? `visites` : celle du créateur et, s'il
 * y en a déjà un, celle du deuxième organisateur — un pool ne se retrouve pas
 * bloqué parce que la relève est partie à son tour.
 */
function peutPrendre(pool, { username, visites = {}, maintenant = Date.now() } = {}) {
    if (!authz.estMembre(pool, username)) return { ok: false, code: 403, message: "Tu n'es pas dans ce pool." };
    if (authz.peutAdministrer(pool, { username })) {
        return { ok: false, code: 409, message: 'Tu organises déjà ce pool.' };
    }
    const createur = authz.createurDuPool(pool);
    if (createur && !absent(visites[createur], maintenant)) {
        return { ok: false, code: 409, message: "L'organisateur est encore actif." };
    }
    const releve = authz.organisateurDeReleve(pool);
    if (releve && !absent(visites[releve], maintenant)) {
        return { ok: false, code: 409, message: `${releve} a déjà pris la relève.` };
    }
    return { ok: true, createur, jours: createur ? joursAbsence(visites[createur], maintenant) : Infinity };
}

module.exports = { ABSENCE_JOURS, joursAbsence, absent, peutPrendre };
