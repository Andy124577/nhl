/* ============================================================
   INVITE TES AMIS — la feuille d'invitation d'un pool
   ------------------------------------------------------------
   Une seule feuille pour tout le site : après la création du pool
   (equipes.js), dans la salle d'attente (repechage.js), sur la page du
   pool (poolSettings.js) et à l'accueil (accueil-mobile.js).

     FZInvite.lien(nomPool)      -> l'adresse à envoyer
     FZInvite.ouvrir({ nom, inscrits, max, motDePasse, titre, intro,
                       confirmLabel }) -> promesse, à la fermeture

   Dans l'ordre où l'on s'en sert : le compteur de places, « Envoyer le
   lien » (la feuille de partage du téléphone, quand il en a une), le lien
   à copier, puis le code QR pour l'ami assis à côté.

   Le générateur de code QR (vendor/qrcode-generator, MIT) n'est chargé
   qu'à l'ouverture : aucune page ne le paie d'avance. S'il ne vient pas,
   le bloc du code reste caché et le lien fait le travail.
   ============================================================ */
(function () {
    'use strict';

    const GENERATEUR = 'vendor/qrcode-generator-1.4.4.min.js';
    const ICONE_PARTAGE = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m0 0L8 7m4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>`;

    const echapper = texte => (window.fzDialog ? fzDialog.escape(texte) : String(texte ?? ''));

    /** La page Rejoindre, déjà filtrée sur ce pool (?q=, lu par equipes.js). */
    function lien(nomPool) {
        return new URL(`rejoindre-pool.html?q=${encodeURIComponent(nomPool)}`, window.location.href).href;
    }

    let generateur = null;
    function chargerGenerateur() {
        if (window.qrcode) return Promise.resolve(window.qrcode);
        generateur = generateur || new Promise((resoudre, rejeter) => {
            const script = document.createElement('script');
            script.src = GENERATEUR;
            script.onload = () => (window.qrcode ? resoudre(window.qrcode) : rejeter(new Error('code QR indisponible')));
            script.onerror = () => { generateur = null; rejeter(new Error('code QR indisponible')); };
            document.head.appendChild(script);
        });
        return generateur;
    }

    /**
     * Le code en SVG : un seul tracé, net à toutes les tailles. Toujours
     * foncé sur blanc avec sa marge, même au thème sombre : beaucoup de
     * téléphones ne lisent pas un code inversé.
     */
    function dessinerCode(qrcode, texte) {
        const code = qrcode(0, 'M');
        code.addData(texte);
        code.make();
        const n = code.getModuleCount();
        const marge = 3;
        let trace = '';
        for (let y = 0; y < n; y++) {
            for (let x = 0; x < n; x++) {
                if (!code.isDark(y, x)) continue;
                let fin = x;
                while (fin + 1 < n && code.isDark(y, fin + 1)) fin++;
                trace += `M${x + marge} ${y + marge}h${fin - x + 1}v1h-${fin - x + 1}z`;
                x = fin;
            }
        }
        const cote = n + marge * 2;
        return `<svg viewBox="0 0 ${cote} ${cote}" role="img" aria-label="Code QR du lien d’invitation" shape-rendering="crispEdges">
            <rect width="${cote}" height="${cote}" fill="#fff"/><path d="${trace}" fill="#0F1316"/></svg>`;
    }

    /** « 1 / 10 » et une barre par place, comme dans le formulaire de création. */
    function compteurHTML(inscrits, max) {
        if (!(max > 0)) return '';
        const pris = Math.min(inscrits, max);
        const restantes = max - pris;
        const places = Array.from({ length: max }, (_, i) => `<i${i < pris ? ' class="is-on"' : ''}></i>`).join('');
        return `
            <div class="fzi-places">
                <p><strong>${pris}<span> / ${max}</span></strong>
                   ${restantes > 0 ? `${restantes} place${restantes > 1 ? 's' : ''} à remplir` : 'Pool complet'}</p>
                <div class="fzi-barre" aria-hidden="true">${places}</div>
            </div>`;
    }

    async function partager(nomPool) {
        try {
            await navigator.share({
                title: 'Fantazy',
                text: `Rejoins mon pool « ${nomPool} » sur Fantazy !`,
                url: lien(nomPool)
            });
        } catch (erreur) {
            // Feuille refermée sans envoyer : rien à dire. Un vrai refus
            // laisse le lien à copier, juste en dessous.
            if (erreur && erreur.name !== 'AbortError') console.warn('Partage impossible :', erreur.message);
        }
    }

    function ouvrir(options) {
        const { nom, inscrits = 1, max = 0, motDePasse = false, titre, intro, confirmLabel } = options || {};
        if (!nom || typeof fzModal !== 'function') return Promise.resolve(null);
        const peutPartager = typeof navigator.share === 'function';
        const adresse = lien(nom);
        const fermeture = fzModal({
            type: 'info',
            icon: 'users',
            title: titre || 'Invite tes amis',
            bodyHTML: `
                ${intro ? `<p>${echapper(intro)}</p>` : ''}
                ${compteurHTML(inscrits, max)}
                ${peutPartager ? `<button type="button" class="fzi-partager" data-fzi-partager>${ICONE_PARTAGE}<span>Envoyer le lien</span></button>` : ''}`,
            copyValue: adresse,
            copyLabel: 'Lien d’invitation',
            afterHTML: `
                ${motDePasse ? '<p class="fzi-note">Donne-leur aussi le mot de passe du pool : le lien ne le contient pas.</p>' : ''}
                <figure class="fzi-code" hidden>
                    <div data-fzi-code></div>
                    <figcaption>Ton ami est à côté ? Il vise ce code avec l’appareil photo de son téléphone.</figcaption>
                </figure>`,
            confirmLabel: confirmLabel || 'Fermer',
            cancelLabel: null
        });
        const feuille = [...document.querySelectorAll('.fzd-overlay')].pop();
        if (feuille) {
            feuille.classList.add('is-invitation');
            feuille.querySelector('[data-fzi-partager]')?.addEventListener('click', () => partager(nom));
            chargerGenerateur().then(qrcode => {
                const zone = feuille.querySelector('[data-fzi-code]');
                zone.innerHTML = dessinerCode(qrcode, adresse);
                zone.closest('figure').hidden = false;
            }).catch(erreur => console.warn(erreur.message));
        }
        return fermeture;
    }

    window.FZInvite = { lien, ouvrir };
})();
