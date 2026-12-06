/**
 * Envoi des courriels du compte : confirmation d'adresse, mot de passe
 * oublié, avis de sécurité.
 *
 * Par Resend (resend.com, plan gratuit : 100 courriels par jour, 3 000 par
 * mois), avec une seule requête HTTPS : aucune bibliothèque de plus.
 *
 *   RESEND_API_KEY       la clé d'API (Render → Environment)
 *   COURRIEL_EXPEDITEUR  « Fantazy <noreply@fantazy.ca> » par défaut ; le
 *                        domaine doit être vérifié chez Resend
 *   SITE_URL             l'adresse publique du site, pour les liens
 *                        (https://fantazy.ca par défaut en production)
 *
 * Sans clé : rien ne part. Hors production, le courriel est écrit dans le
 * journal (lien compris) pour pouvoir tester ; en production, seul un
 * avertissement l'est — un lien de réinitialisation n'a rien à faire dans
 * des journaux.
 *
 * Un envoi qui échoue ne fait jamais échouer la requête qui l'a demandé : il
 * est journalisé, et la personne peut redemander le lien.
 */

'use strict';

const URL_RESEND = 'https://api.resend.com/emails';
const EXPEDITEUR_DEFAUT = 'Fantazy <noreply@fantazy.ca>';
const SITE_DEFAUT = 'https://fantazy.ca';

function echapper(texte) {
    return String(texte == null ? '' : texte)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Un gabarit : un titre, des paragraphes, au plus un bouton. Du HTML de
 * courriel classique (tableaux, styles en ligne), fond clair : la plupart
 * des messageries ignorent le reste.
 */
function composer({ titre, paragraphes = [], bouton = null, apres = [] }) {
    const p = (t) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#2E3332">${echapper(t)}</p>`;
    const petit = (t) => `<p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#6B706E">${echapper(t)}</p>`;
    const html = `<!DOCTYPE html><html lang="fr"><body style="margin:0;padding:0;background:#F2F1EE">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2F1EE;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:12px;padding:28px 24px;font-family:Segoe UI,Helvetica,Arial,sans-serif">
<tr><td>
<p style="margin:0 0 18px;font-size:13px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#C41A28">Fantazy</p>
<h1 style="margin:0 0 16px;font-size:21px;line-height:1.3;color:#151817">${echapper(titre)}</h1>
${paragraphes.map(p).join('')}
${bouton ? `<p style="margin:22px 0"><a href="${echapper(bouton.lien)}" style="display:inline-block;background:#E62030;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:10px">${echapper(bouton.libelle)}</a></p>
<p style="margin:0 0 14px;font-size:12px;line-height:1.5;color:#6B706E;word-break:break-all">Ou copie ce lien : ${echapper(bouton.lien)}</p>` : ''}
${apres.map(petit).join('')}
</td></tr></table>
<p style="margin:14px 0 0;font-size:11px;color:#8A8F8D;font-family:Segoe UI,Helvetica,Arial,sans-serif">Courriel automatique de fantazy.ca, envoyé pour la sécurité de ton compte.</p>
</td></tr></table></body></html>`;
    const texte = [
        titre, '',
        ...paragraphes, '',
        ...(bouton ? [`${bouton.libelle} : ${bouton.lien}`, ''] : []),
        ...apres
    ].join('\n');
    return { html, texte };
}

/** Les messages, en français. Chacun renvoie { sujet, html, texte }. */
const GABARITS = {
    confirmer: ({ username, lien }) => ({
        sujet: 'Confirme ton adresse courriel',
        ...composer({
            titre: `Salut ${username}, confirme ton courriel`,
            paragraphes: ["Un clic suffit pour confirmer que cette adresse est bien la tienne. Elle servira si tu oublies ton mot de passe."],
            bouton: { libelle: 'Confirmer mon courriel', lien },
            apres: ['Le lien est valide 48 heures.', "Tu n'as rien demandé ? Ignore ce message : rien ne sera changé."]
        })
    }),
    dejaInscrit: ({ username, lienOubli }) => ({
        sujet: 'Tu as déjà un compte Fantazy',
        ...composer({
            titre: 'Cette adresse a déjà un compte',
            paragraphes: [
                `Quelqu'un (probablement toi) a voulu utiliser cette adresse sur Fantazy. Elle est déjà liée au compte « ${username} ».`,
                'Tu as oublié ton mot de passe ? Tu peux le réinitialiser ici.'
            ],
            bouton: { libelle: 'Réinitialiser mon mot de passe', lien: lienOubli },
            apres: ["Ce n'était pas toi ? Ignore ce message : ton compte n'a pas changé."]
        })
    }),
    reinitialiser: ({ username, lien, dureeTexte = '1 heure' }) => ({
        sujet: 'Réinitialise ton mot de passe',
        ...composer({
            titre: `Nouveau mot de passe pour ${username}`,
            paragraphes: ['Tu as demandé à réinitialiser ton mot de passe Fantazy. Choisis-en un nouveau avec ce lien.'],
            bouton: { libelle: 'Choisir un nouveau mot de passe', lien },
            apres: [`Le lien est valide ${dureeTexte} et ne sert qu'une fois.`, "Tu n'as rien demandé ? Ignore ce message : ton mot de passe reste le même."]
        })
    }),
    compteGoogle: ({ username, lienConnexion }) => ({
        sujet: 'Ton compte Fantazy se connecte avec Google',
        ...composer({
            titre: "Pas de mot de passe à réinitialiser",
            paragraphes: [`Ton compte « ${username} » se connecte avec Google : il n'a pas de mot de passe Fantazy. Utilise le bouton « Continuer avec Google ».`],
            bouton: { libelle: 'Se connecter', lien: lienConnexion }
        })
    }),
    motDePasseChange: ({ username, lienOubli }) => ({
        sujet: 'Ton mot de passe a été changé',
        ...composer({
            titre: 'Mot de passe changé',
            paragraphes: [
                `Le mot de passe du compte « ${username} » vient d'être changé. Tes autres appareils ont été déconnectés.`,
                "Ce n'était pas toi ? Réinitialise-le tout de suite."
            ],
            bouton: { libelle: 'Réinitialiser mon mot de passe', lien: lienOubli }
        })
    }),
    courrielChange: ({ username, nouveau }) => ({
        sujet: 'Ton adresse courriel a été changée',
        ...composer({
            titre: 'Adresse courriel changée',
            paragraphes: [
                `Le compte « ${username} » utilise maintenant l'adresse ${nouveau}. Cette adresse-ci ne recevra plus rien.`,
                "Ce n'était pas toi ? Écris à l'administrateur de Fantazy : il peut t'aider à reprendre ton compte."
            ]
        })
    }),
    googleLie: ({ username }) => ({
        sujet: 'Google est maintenant lié à ton compte',
        ...composer({
            titre: 'Connexion avec Google ajoutée',
            paragraphes: [`Tu peux maintenant ouvrir le compte « ${username} » avec Google. Ton mot de passe fonctionne toujours.`]
        })
    })
};

/**
 * L'adresse publique du site, pour fabriquer les liens. En production, jamais
 * déduite de la requête : un en-tête Host falsifié enverrait sinon, dans un
 * vrai courriel, un lien de réinitialisation vers le site de quelqu'un d'autre.
 */
function creerSite({ env = process.env } = {}) {
    const fixe = (env.SITE_URL || '').trim().replace(/\/+$/, '');
    const production = env.NODE_ENV === 'production';
    return function siteDe(req) {
        if (fixe) return fixe;
        if (production || !req) return SITE_DEFAUT;
        const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
        return `${proto}://${req.headers.host}`;
    };
}

function creerServiceCourriels({ env = process.env, fetch: fetchHttp = globalThis.fetch, logger = console } = {}) {
    const cle = (env.RESEND_API_KEY || '').trim();
    const expediteur = (env.COURRIEL_EXPEDITEUR || '').trim() || EXPEDITEUR_DEFAUT;
    const production = env.NODE_ENV === 'production';
    let avertiSansCle = false;

    /**
     * Envoie un gabarit. Renvoie true si le service l'a accepté. Ne lance
     * jamais d'exception.
     */
    async function envoyer(destinataire, gabarit, donnees) {
        const fabrique = GABARITS[gabarit];
        if (!fabrique || !destinataire) return false;
        const { sujet, html, texte } = fabrique(donnees || {});

        if (!cle) {
            if (production) {
                if (!avertiSansCle) {
                    avertiSansCle = true;
                    logger.warn('✉️ RESEND_API_KEY absente : aucun courriel ne part (confirmation, mot de passe oublié).');
                }
            } else {
                logger.log(`✉️ [courriel non envoyé, pas de RESEND_API_KEY] À ${destinataire} — ${sujet}\n${texte}`);
            }
            return false;
        }

        try {
            const reponse = await fetchHttp(URL_RESEND, {
                method: 'POST',
                headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: expediteur, to: [destinataire], subject: sujet, html, text: texte }),
                signal: AbortSignal.timeout(10000)
            });
            if (!reponse.ok) {
                const corps = await reponse.text().catch(() => '');
                logger.error(`✉️ Resend a refusé « ${gabarit} » (${reponse.status}) : ${corps.slice(0, 200)}`);
                return false;
            }
            logger.log(`✉️ Courriel « ${gabarit} » envoyé.`);
            return true;
        } catch (erreur) {
            logger.error(`✉️ Envoi « ${gabarit} » impossible :`, erreur.message);
            return false;
        }
    }

    return { envoyer, actif: () => !!cle };
}

module.exports = { creerServiceCourriels, creerSite, GABARITS, composer };
