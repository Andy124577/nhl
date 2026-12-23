/* ============================================================
   RÉACTIVITÉ — le geste répond tout de suite, partout
   ------------------------------------------------------------
   Chargé sur chaque page de l'application, juste après activePool.js.

   1. Le toucher s'allume au doigt. Sur iPhone, :active ne s'applique
      qu'aux pages qui écoutent `touchstart` : sans cette écoute, un bouton
      ne réagissait qu'au relâchement. Les styles d'appui sont dans
      fzReactif.css.

   2. La page suivante part au toucher. Un lien vers une autre page du site
      est préchargé dès que le doigt se pose (ou que la souris s'attarde) :
      le HTML est déjà là au relâchement. Seulement le HTML, statique et
      gardé cinq minutes par le navigateur (server.js) — aucune requête à
      la base, aucun script exécuté d'avance.

   3. Le retour arrière est instantané. Le navigateur garde la page
      précédente telle quelle (« back/forward cache »), mais une connexion
      Socket.IO ouverte l'en empêche : on la referme en quittant la page et
      on la rouvre au retour, avec une relecture du pool actif.

   4. FZMemo : la mémoire des données déjà vues. Un jour, une semaine, un
      club déjà affichés reviennent tout de suite au lieu de repasser par
      un squelette ; ils se relisent en arrière-plan quand ils ont vieilli.
      Gardée dans l'onglet (sessionStorage) : quitter une page et y revenir
      la retrouve. Toute écriture (POST, PUT, DELETE…) vide cette mémoire :
      après un échange accepté, rien de périmé ne revient.

   5. L'attente se dit. Un squelette qui reste à l'écran (la base
      gratuite dort, le réseau traîne) ou un contenu atténué qui attend sa
      relève (.fz-patiente) : après 2,5 s, une ligne calme au bas de
      l'écran, « Le serveur se réveille… » ; après 10 s, un bouton
      Réessayer. Des pools montrés de mémoire (activePool.js, visite
      précédente) : après 1 s sans réponse du serveur, leur heure,
      « Données de 22 h 14 · mise à jour… ». Rien sous ces seuils : une
      attente courte ne mérite pas de message.
   ============================================================ */
(function () {
    'use strict';
    if (window.FZMemo) return;

    // ---------- 1. Le toucher s'allume au doigt ----------
    document.addEventListener('touchstart', function () {}, { passive: true });

    // ---------- 4. FZMemo ----------
    const PREFIXE = 'fzMemo:';
    const PLAFOND = 400 * 1024; // une entrée plus grosse reste en mémoire de page seulement
    const page = new Map();     // cle → { data, at }
    const enVol = new Map();    // cle → promesse

    function lireSession(cle) {
        try {
            const brut = sessionStorage.getItem(PREFIXE + cle);
            return brut ? JSON.parse(brut) : null;
        } catch (e) { return null; }
    }

    function ecrireSession(cle, entree) {
        try {
            const brut = JSON.stringify(entree);
            if (brut.length > PLAFOND) return;
            sessionStorage.setItem(PREFIXE + cle, brut);
        } catch (e) {
            // Mémoire de l'onglet pleine : on fait de la place et on oublie.
            vider();
        }
    }

    function vider() {
        page.clear();
        try {
            // L'instantané des pools (activePool.js) suit la même règle.
            sessionStorage.removeItem('fzDraftInstantane');
            for (let i = sessionStorage.length - 1; i >= 0; i--) {
                const k = sessionStorage.key(i);
                if (k && k.indexOf(PREFIXE) === 0) sessionStorage.removeItem(k);
            }
        } catch (e) { /* stockage indisponible */ }
    }

    const FZMemo = {
        /** { data, at } ou null. */
        lire(cle) {
            if (page.has(cle)) return page.get(cle);
            const s = lireSession(cle);
            if (s && 'data' in s) { page.set(cle, s); return s; }
            return null;
        },

        /** La donnée seule, si elle a moins de `ageMax` ms (Infinity par défaut). */
        donnee(cle, ageMax) {
            const e = FZMemo.lire(cle);
            if (!e) return null;
            if (ageMax != null && Date.now() - e.at > ageMax) return null;
            return e.data;
        },

        ecrire(cle, data, { session = true } = {}) {
            const entree = { data, at: Date.now() };
            page.set(cle, entree);
            if (session) ecrireSession(cle, entree);
            return data;
        },

        oublier(cle) {
            page.delete(cle);
            try { sessionStorage.removeItem(PREFIXE + cle); } catch (e) { /* rien */ }
        },

        vider,

        /**
         * Lit `cle` : la mémoire si elle a moins de `fraisMs`, sinon
         * `chargeur()`. Deux demandes de la même clé en même temps n'en font
         * qu'une. Une donnée `undefined` ou `null` n'est pas mémorisée.
         */
        charger(cle, chargeur, { fraisMs = 60000, session = true } = {}) {
            const e = FZMemo.lire(cle);
            if (e && Date.now() - e.at < fraisMs) return Promise.resolve(e.data);
            if (enVol.has(cle)) return enVol.get(cle);
            const p = Promise.resolve().then(chargeur).then(data => {
                enVol.delete(cle);
                if (data != null) FZMemo.ecrire(cle, data, { session });
                return data;
            }, err => { enVol.delete(cle); throw err; });
            enVol.set(cle, p);
            return p;
        },

        /** GET JSON mémorisé ; rejette si la réponse n'est pas 2xx. */
        json(url, options) {
            return FZMemo.charger(url, async () => {
                const r = await fetch(url, { cache: 'no-cache', credentials: 'same-origin' });
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.json();
            }, options);
        }
    };
    window.FZMemo = FZMemo;

    // Une écriture vers le serveur rend la mémoire suspecte : on l'oublie.
    if (typeof window.fetch === 'function' && !window.fetch.__fzMemo) {
        const origine = window.fetch;
        const enveloppe = function (entree, init) {
            const methode = String((init && init.method) || (entree && entree.method) || 'GET').toUpperCase();
            const p = origine.apply(this, arguments);
            if (methode !== 'GET' && methode !== 'HEAD') {
                vider();
                // Et une deuxième fois à la réponse : une lecture partie
                // pendant l'écriture ne doit pas laisser l'état d'avant.
                p.then(vider, vider);
            }
            return p;
        };
        enveloppe.__fzMemo = true;
        window.fetch = enveloppe;
    }

    // ---------- 2. Préchargement des pages au toucher ----------
    const prechargees = new Set();
    const supporte = (function () {
        try { return document.createElement('link').relList.supports('prefetch'); } catch (e) { return false; }
    })();

    function cibleDe(lien) {
        if (!lien || !lien.href || lien.target === '_blank' || lien.hasAttribute('download')) return null;
        let url;
        try { url = new URL(lien.href, location.href); } catch (e) { return null; }
        if (url.origin !== location.origin) return null;
        if (!/\.html$/i.test(url.pathname)) return null;
        if (url.pathname === location.pathname) return null;
        url.hash = '';
        return url.href;
    }

    function precharger(lien) {
        if (!supporte) return;
        const conn = navigator.connection;
        if (conn && (conn.saveData || /2g/.test(conn.effectiveType || ''))) return;
        const href = cibleDe(lien);
        if (!href || prechargees.has(href)) return;
        prechargees.add(href);
        const l = document.createElement('link');
        l.rel = 'prefetch';
        l.href = href;
        l.as = 'document';
        document.head.appendChild(l);
    }

    document.addEventListener('touchstart', e => {
        precharger(e.target.closest && e.target.closest('a[href]'));
    }, { passive: true, capture: true });
    document.addEventListener('mousedown', e => {
        precharger(e.target.closest && e.target.closest('a[href]'));
    }, { capture: true });
    let survol = null;
    document.addEventListener('mouseover', e => {
        const lien = e.target.closest && e.target.closest('a[href]');
        clearTimeout(survol);
        if (lien) survol = setTimeout(() => precharger(lien), 65);
    }, { passive: true });

    /*
     * Les onglets de la barre du bas, préparés d'avance. Le HTML seul ne
     * suffit pas à la première visite d'une page lourde : elle n'affiche rien
     * tant que ses feuilles de style et ses scripts sans `defer` ne sont pas
     * arrivés. On les met en cache :
     *   — au repos, une fois par visite et par onglet, ce qui retient le
     *     premier affichage seulement (de 0 à 60 Ko, déjà en cache ensuite) ;
     *   — au toucher, tout le reste aussi, pendant que le bouton s'anime
     *     (navbar.js, initToucherBas) : la page l'aurait demandé de toute façon.
     */
    const chauffees = new Map(); // adresse → 1 (l'essentiel) ou 2 (tout)
    function chauffer(lien, tout) {
        const conn = navigator.connection;
        if (conn && (conn.saveData || /2g/.test(conn.effectiveType || ''))) return Promise.resolve();
        const href = cibleDe(lien);
        const niveau = tout ? 2 : 1;
        if (!href || (chauffees.get(href) || 0) >= niveau) return Promise.resolve();
        chauffees.set(href, niveau);
        const priority = tout ? 'high' : 'low';
        const lire = url => fetch(url, { priority }).then(r => r.text());
        return lire(href).then(html => {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const urls = [...doc.querySelectorAll('link[rel="stylesheet"][href], script[src]')]
                .filter(el => tout || el.tagName === 'LINK' || !(el.defer || el.async))
                .map(el => new URL(el.getAttribute('href') || el.getAttribute('src'), href))
                .filter(u => u.origin === location.origin)
                .map(u => u.href);
            return Promise.all(urls.map(u => lire(u).catch(() => {})));
        }).catch(() => { chauffees.delete(href); });
    }

    document.addEventListener('pointerdown', e => {
        const onglet = e.target.closest && e.target.closest('.bottom-nav-item');
        if (onglet) chauffer(onglet, true);
    }, { passive: true, capture: true });

    window.addEventListener('load', () => setTimeout(() => {
        if (document.visibilityState === 'hidden') return;
        const auRepos = window.requestIdleCallback || (f => setTimeout(f, 200));
        const suite = [...document.querySelectorAll('.bottom-nav-item')].filter(o => o.offsetParent !== null);
        const prochain = () => {
            const onglet = suite.shift();
            if (!onglet) return;
            const cle = 'fzChauffe:' + onglet.dataset.page;
            try {
                if (sessionStorage.getItem(cle)) return prochain();
                sessionStorage.setItem(cle, '1');
            } catch (e) { return; }
            auRepos(() => chauffer(onglet, false).then(prochain));
        };
        prochain();
    }, 1500));

    // ---------- 3. Retour arrière instantané ----------
    window.addEventListener('pagehide', e => {
        if (!e.persisted) return;
        const s = window.__fzSocketPool;
        if (s && s.connected) {
            try { s.disconnect(); s.__fzRelancer = true; } catch (err) { /* rien */ }
        }
    });
    window.addEventListener('pageshow', e => {
        if (!e.persisted) return;
        const s = window.__fzSocketPool;
        if (s && s.__fzRelancer) {
            s.__fzRelancer = false;
            // La reconnexion relit les pools (activePool.js, 'connect').
            try { s.connect(); } catch (err) { /* rien */ }
        } else if (window.FZPool && typeof FZPool.refresh === 'function') {
            FZPool.refresh();
        }
    });

    // ---------- 5. L'attente se dit ----------
    // Hors d'une vraie page (tests, travailleur), rien à dire.
    if (typeof setInterval !== 'function' || !document.documentElement) return;
    const SEUIL_MEMOIRE_MS = 1000;
    const SEUIL_REVEIL_MS = 2500;
    const SEUIL_BOUTON_MS = 10000;
    let attenteDepuis = 0;      // début de l'attente visible en cours, 0 sinon
    let attenteGenre = null;    // 'reveil' | 'memoire'
    let barre = null;

    /** Un élément réellement à l'écran (ni caché, ni hors de la fenêtre). */
    function aLEcran(el) {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
    }

    function attendVisiblement() {
        if (document.documentElement.classList.contains('fz-home-pending')) return true;
        const liste = document.querySelectorAll('.fz-bone, .fz-patiente');
        for (let i = 0; i < liste.length && i < 60; i++) {
            if (aLEcran(liste[i])) return true;
        }
        return false;
    }

    function heureDe(ms) {
        const d = new Date(ms);
        const heure = `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
        const auj = new Date();
        if (d.toDateString() === auj.toDateString()) return `de ${heure}`;
        const hier = new Date(auj); hier.setDate(auj.getDate() - 1);
        if (d.toDateString() === hier.toDateString()) return `d’hier, ${heure}`;
        return `du ${d.getDate()} ${['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'][d.getMonth()]}, ${heure}`;
    }

    function creerBarre() {
        barre = document.createElement('div');
        barre.className = 'fz-attente';
        barre.setAttribute('role', 'status');
        barre.hidden = true;
        barre.innerHTML = '<span class="fz-attente-point" aria-hidden="true"></span>'
            + '<span class="fz-attente-texte"></span>'
            + '<button type="button" class="fz-attente-bouton" hidden>Réessayer</button>';
        barre.querySelector('button').addEventListener('click', () => {
            if (attenteGenre === 'memoire' && window.FZPool && typeof FZPool.refresh === 'function') {
                FZPool.refresh();
                attenteDepuis = Date.now();
                majBarre();
                return;
            }
            window.location.reload();
        });
        document.body.appendChild(barre);
    }

    function afficher(texte, bouton) {
        if (!barre) creerBarre();
        const t = barre.querySelector('.fz-attente-texte');
        if (t.textContent !== texte) t.textContent = texte;
        barre.querySelector('button').hidden = !bouton;
        barre.hidden = false;
    }

    function cacher() {
        if (barre && !barre.hidden) barre.hidden = true;
    }

    function majBarre() {
        if (document.hidden || !document.body) { attenteDepuis = 0; return; }
        const memoire = window.FZPool && typeof FZPool.since === 'function' ? FZPool.since() : null;
        // Un squelette l'emporte : c'est lui qu'on regarde attendre.
        const genre = attendVisiblement() ? 'reveil' : (memoire ? 'memoire' : null);
        if (!genre) { attenteDepuis = 0; attenteGenre = null; cacher(); return; }
        if (genre !== attenteGenre) { attenteGenre = genre; attenteDepuis = attenteDepuis || Date.now(); }
        if (!attenteDepuis) attenteDepuis = Date.now();
        const duree = Date.now() - attenteDepuis;
        const long = duree >= SEUIL_BOUTON_MS;
        if (navigator.onLine === false) {
            afficher('Pas de connexion internet.', long);
        } else if (genre === 'memoire') {
            if (duree < SEUIL_MEMOIRE_MS) return cacher();
            afficher(`Données ${heureDe(memoire)} · mise à jour…`, long);
        } else {
            if (duree < SEUIL_REVEIL_MS) return cacher();
            afficher(long ? 'C’est plus long que d’habitude.' : 'Le serveur se réveille…', long);
        }
    }

    // La région « status » existe avant son premier message : un lecteur
    // d'écran n'annonce pas une région qui apparaît avec son texte.
    if (document.body) creerBarre();
    else document.addEventListener('DOMContentLoaded', () => { if (!barre) creerBarre(); });

    // Une page cachée n'attend personne : l'attente repart à son retour.
    document.addEventListener('visibilitychange', () => { attenteDepuis = 0; majBarre(); });
    // Un demi-tour de cadran suffit : la ligne n'apparaît qu'après 1 s.
    setInterval(majBarre, 500);
})();

/* ============================================================
   6. Les séquences de points — « 🔥 6 », cinq matchs de suite ou plus
   ------------------------------------------------------------
   Notes vidéo d'andy (2026-12-20, vidéo 9) : un compteur en cours rend une
   liste de joueurs vivante. /point-streaks (routes/sequences.js) donne les
   patineurs qui ont marqué au moins un point dans chacun de leurs 3 derniers
   matchs ou plus ; la liste ne bouge qu'après un match, elle est gardée dix
   minutes dans l'onglet (FZMemo). Une panne rend une liste vide : la
   séquence n'est qu'un repère, jamais une raison d'attendre.
   ============================================================ */
(function () {
    'use strict';
    if (window.fzSeriesPoints) return;

    const FLAMME = '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true" focusable="false"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>';

    /** { [playerId]: matchs de suite } ; {} si le serveur ne répond pas. */
    window.fzSeriesPoints = function () {
        const url = ((window.FZPool && FZPool.BASE_URL) || '') + '/point-streaks';
        const lecture = window.FZMemo
            ? FZMemo.json(url, { fraisMs: 10 * 60 * 1000 })
            : fetch(url).then(r => (r.ok ? r.json() : null));
        return lecture.then(r => (r && r.series) || {}, () => ({}));
    };

    /**
     * La pastille : une flamme et le nombre de matchs, rien d'autre (andy,
     * 2026-12-20), à partir de cinq matchs de suite (SERIE_MIN,
     * lib/sequencesPoints.js ; le serveur ne renvoie déjà que celles-là).
     */
    const SERIE_MIN = 5;
    window.fzSerieHTML = function (n) {
        const matchs = Number(n) || 0;
        if (matchs < SERIE_MIN) return '';
        const titre = `Au moins un point dans chacun de ses ${matchs} derniers matchs`;
        return `<span class="fz-serie" title="${titre}" aria-label="${titre}">${FLAMME}<b>${matchs}</b></span>`;
    };
})();
