/* ============================================================ */
/* CHIFFRES QUI ROULENT — un joueur marque en direct             */
/* ------------------------------------------------------------ */
/* Quand un relevé du direct apporte plus de points à un joueur, */
/* son chiffre se soulève, les caractères qui changent tournent  */
/* comme un compteur jusqu'au nouveau chiffre, et une zone verte */
/* s'ouvre d'un coup derrière eux, puis s'efface.                */
/*                                                              */
/* Le chiffre animé est un élément [data-roule] qui ne contient  */
/* que le texte du nombre (« 12,4 », « +2 », « 7 »), avec au      */
/* besoin sa décimale en petit (<small>), remise à la fin.       */
/*                                                              */
/*   FZRoule.animer(el, ancien)  → tourne de `ancien` au texte   */
/*                                 actuel de `el`, s'il monte.   */
/*   FZRoule.changer(el, neuf)   → pose `neuf` ; roule s'il monte. */
/*   FZRoule.releve(racine)      → Map clé → texte des chiffres. */
/*   FZRoule.depuis(releve, racine)                              */
/*                               → anime ceux qui ont monté      */
/*                                 depuis le relevé (bloc        */
/*                                 redessiné en entier).         */
/*                                                              */
/* Mouvement réduit : la zone verte seulement, sans rien qui     */
/* bouge. Styles dans fzRoule.css.                               */
/* ============================================================ */
(function () {
    const DUREE_MS = 2600;      // tout le spectacle, zone comprise
    const CHIFFRES = '0123456789';

    /** « +12,4 » → 12.4 ; « — », « – » ou rien → 0. */
    function valeur(texte) {
        const n = parseFloat(String(texte || '').replace(',', '.').replace(/[^\d.\-]/g, ''));
        return Number.isFinite(n) ? n : 0;
    }

    function esc(c) {
        return c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c;
    }

    /**
     * La colonne d'un caractère qui change : un chiffre fait au moins un tour
     * complet avant de s'arrêter sur le nouveau, toujours vers le haut ; un
     * signe ou un blanc passe simplement à l'autre.
     */
    function colonne(avant, apres) {
        if (CHIFFRES.includes(apres)) {
            const fin = Number(apres);
            // Sans chiffre au départ (« – », un blanc), un tour qui finit sur le nouveau.
            const depart = CHIFFRES.includes(avant) ? Number(avant) : fin;
            const suite = [avant === ' ' ? '' : avant];
            const pas = ((fin - depart + 10) % 10) + 10;
            for (let i = 1; i <= pas; i += 1) suite.push(String((depart + i) % 10));
            return suite;
        }
        return [avant === ' ' ? '' : avant, apres];
    }

    function animer(el, ancien) {
        if (!el || !el.isConnected) return;
        const neuf = el.textContent;
        const a = String(ancien == null ? '' : ancien).trim();
        if (!neuf || a === neuf || !(valeur(neuf) > valeur(a))) return;

        // Les deux textes alignés à droite : les unités sous les unités.
        const long = Math.max(a.length, neuf.length);
        const av = a.padStart(long, ' ');
        const ap = neuf.padStart(long, ' ');
        let premier = -1, dernier = -1;
        for (let i = 0; i < long; i += 1) {
            if (av[i] !== ap[i]) { if (premier < 0) premier = i; dernier = i; }
        }
        if (premier < 0) return;

        clearTimeout(el._fzRoule);
        const repos = el.innerHTML;     // ce que `el` montre au repos, décimale en petit comprise
        const reduit = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
        let html = '';
        let rang = 0;
        for (let i = 0; i < long; i += 1) {
            if (i === premier) html += '<span class="fzr-zone">';
            const c = ap[i];
            if (c === ' ') { /* place laissée par un chiffre plus court */ }
            else if (i < premier || i > dernier || av[i] === c || reduit) html += `<span class="fzr-c">${esc(c)}</span>`;
            else {
                const suite = colonne(av[i], c);
                html += `<span class="fzr-r" style="--n:${suite.length - 1};--i:${rang}"><span class="fzr-place">${esc(c)}</span>`
                    + `<span class="fzr-col">${suite.map(s => `<span>${s ? esc(s) : '&nbsp;'}</span>`).join('')}</span></span>`;
                rang += 1;
            }
            if (i === dernier) html += '</span>';
        }
        el.innerHTML = `<span class="fzr-tout" aria-hidden="true">${html}</span><span class="fzr-lu">${esc(neuf)}</span>`;
        el.classList.remove('is-roule');
        void el.offsetWidth;    // relance l'animation si un point suit de près
        el.classList.add('is-roule');
        el._fzRoule = setTimeout(() => {
            el.classList.remove('is-roule');
            if (el.isConnected && el.querySelector('.fzr-lu')?.textContent === neuf) el.innerHTML = repos;
        }, DUREE_MS);
    }

    /** Le chiffre que montre `el`, même en pleine animation. */
    function texte(el) {
        if (!el) return '';
        const lu = el.querySelector('.fzr-lu');
        return (lu || el).textContent;
    }

    /** Pose `neuf` dans `el` ; s'il est plus haut que l'ancien, il roule. */
    function changer(el, neuf) {
        if (!el) return;
        const ancien = texte(el);
        neuf = String(neuf);
        if (ancien === neuf) return;
        clearTimeout(el._fzRoule);
        el.classList.remove('is-roule');
        el.textContent = neuf;
        animer(el, ancien);
    }

    function releve(racine) {
        const m = new Map();
        if (!racine) return m;
        racine.querySelectorAll('[data-roule]').forEach(el => {
            m.set(el.dataset.roule, texte(el));
        });
        return m;
    }

    function depuis(avant, racine) {
        if (!avant || !avant.size || !racine) return;
        racine.querySelectorAll('[data-roule]').forEach(el => {
            if (avant.has(el.dataset.roule)) animer(el, avant.get(el.dataset.roule));
        });
    }

    window.FZRoule = { animer, changer, texte, releve, depuis, valeur };
})();
