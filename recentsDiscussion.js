/* ============================================================
   LA DISCUSSION DU POOL (recents.html, pastille « Discussion »)
   ------------------------------------------------------------
   Les messages des membres et, à leur date, les échanges conclus et la fin
   du repêchage, tirés du fil d'activité que la page a déjà lu.

   Une lecture à l'ouverture et au retour sur l'onglet ; ensuite chaque
   message arrive par la salle du pool (`poolMessage`), contenu compris
   (routes/messages.js). Rien ne sonde le serveur.

   Le dernier message vu se retient dans ce navigateur, par pool.
   ============================================================ */
(function () {
    'use strict';

    const GROUPE_MS = 5 * 60 * 1000;
    const PRES_DU_BAS = 200;

    const etat = {
        pool: null, user: null, change: () => {}, disponible: false, luUneFois: false,
        messages: [], organisateur: false, max: 300, evenements: [], ouvert: false, choisi: null, premierNonLu: null
    };

    const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const racine = () => document.getElementById('rcDiscussion');
    const base = () => `/api/pools/${encodeURIComponent(etat.pool)}/messages`;

    async function demander(chemin, options = {}) {
        const r = await fetch(chemin, { cache: 'no-store', credentials: 'same-origin', ...options });
        const corps = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(new Error(corps.message || 'Le serveur ne répond pas. Réessaie dans un instant.'), { status: r.status });
        return corps;
    }

    // ---------- lu / non lu ----------
    const cleVu = () => `fzDiscussionVu:${etat.pool}`;
    const vu = () => { try { return Number(localStorage.getItem(cleVu())) || 0; } catch (e) { return 0; } };
    const nonLus = () => etat.messages.filter(m => m.auteur !== etat.user && Number(m.id) > vu()).length;
    function marquerVu() {
        const dernier = etat.messages.at(-1);
        if (!dernier || Number(dernier.id) <= vu()) return;
        try { localStorage.setItem(cleVu(), dernier.id); } catch (e) { /* navigation privée */ }
    }
    /** À l'ouverture : le trait « Nouveaux messages » se pose au premier non lu, puis tout est lu. */
    function retenirNonLus() {
        const avant = vu();
        const premier = etat.messages.find(m => m.auteur !== etat.user && Number(m.id) > avant);
        etat.premierNonLu = premier && avant ? premier.id : null;
        marquerVu();
    }

    // ---------- lectures ----------
    async function charger() {
        if (!etat.pool) return;
        try {
            const d = await demander(base());
            etat.disponible = d.disponible !== false;
            etat.messages = d.messages || [];
            etat.organisateur = !!d.organisateur;
            etat.max = d.longueurMax || etat.max;
            etat.erreur = false;
        } catch (erreur) {
            etat.erreur = !etat.luUneFois;
        }
        const premiere = !etat.luUneFois;
        etat.luUneFois = true;
        if (premiere && etat.ouvert) retenirNonLus();
        actualiser({ suivre: premiere });
    }

    /** Un message arrivé par la salle, ou le mien au retour du serveur : une seule fois. */
    function recevoir(message) {
        if (!message || etat.messages.some(m => m.id === message.id)) return;
        etat.messages.push(message);
        etat.messages.sort((a, b) => Number(a.id) - Number(b.id));
        actualiser({ suivre: message.auteur === etat.user });
    }

    function retirer(id) {
        etat.messages = etat.messages.filter(m => m.id !== String(id));
        actualiser();
    }

    // ---------- rendu ----------
    const fuseau = 'America/Toronto';
    const fmtHeure = new Intl.DateTimeFormat('fr-CA', { timeZone: fuseau, hour: 'numeric', minute: '2-digit' });
    const fmtCle = new Intl.DateTimeFormat('en-CA', { timeZone: fuseau, year: 'numeric', month: '2-digit', day: '2-digit' });
    const fmtJour = new Intl.DateTimeFormat('fr-CA', { timeZone: fuseau, weekday: 'long', day: 'numeric', month: 'long' });
    const heure = d => fmtHeure.format(d).replace(':', ' h ');

    function titreJour(cle, date) {
        if (cle === fmtCle.format(new Date())) return 'Aujourd’hui';
        if (cle === fmtCle.format(new Date(Date.now() - 86400000))) return 'Hier';
        const t = fmtJour.format(date);
        return t.charAt(0).toUpperCase() + t.slice(1);
    }

    function messageHTML(m, suite) {
        const mien = m.auteur === etat.user;
        const choisi = etat.choisi === m.id;
        const actions = [];
        if (mien || etat.organisateur) actions.push(`<button type="button" class="rd-action" data-rd-retirer="${m.id}">${mien ? 'Supprimer' : 'Retirer'}</button>`);
        if (!mien) actions.push(`<button type="button" class="rd-action" data-rd-signaler="${m.id}">Signaler</button>`);
        const tete = `<span class="rd-qui"><b>${esc(m.auteur)}</b>${mien ? '<i>Toi</i>' : ''}<time datetime="${esc(m.moment)}">${heure(new Date(m.moment))}</time></span>`;
        return `<li class="rd-msg${suite ? ' is-suite' : ''}" data-rd-id="${m.id}">
            <span class="rd-face" data-rd-face="${esc(m.auteur)}" aria-hidden="true">${suite ? '' : esc(m.auteur.charAt(0).toUpperCase())}</span>
            <div class="rd-corps">
                ${suite ? '' : tete}
                <p>${esc(m.texte)}</p>
                ${m.signalements ? `<span class="rd-signale">Signalé par ${m.signalements} membre${m.signalements > 1 ? 's' : ''}</span>` : ''}
                ${choisi ? `<span class="rd-actions">${actions.join('')}</span>` : ''}
            </div>
            <button type="button" class="rd-plus" data-rd-plus="${m.id}" aria-expanded="${choisi}" aria-label="Options du message de ${esc(m.auteur)}"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button>
        </li>`;
    }

    const evenementHTML = e => `<li class="rd-evt"><span class="rc-tag ${esc(e.ton || '')}">${esc(e.tag)}</span><span>${e.texte}</span>${e.href ? `<a href="${esc(e.href)}">${esc(e.lien || 'Voir')}</a>` : ''}</li>`;

    function filHTML() {
        if (!etat.luUneFois) return '<li class="rd-vide">Chargement…</li>';
        if (etat.erreur) return '<li class="rd-vide">La discussion n’a pas pu se charger. <button type="button" class="rc-reessayer" data-rd-reessayer>Réessayer</button></li>';
        const suite = [
            ...etat.messages.map(m => ({ t: Date.parse(m.moment), message: m })),
            ...etat.evenements.map(e => ({ t: Date.parse(e.moment), evenement: e }))
        ].filter(x => Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
        const morceaux = [];
        let jour = null;
        let avant = null;
        for (const x of suite) {
            const date = new Date(x.t);
            const cle = fmtCle.format(date);
            if (cle !== jour) { morceaux.push(`<li class="rd-jour">${titreJour(cle, date)}</li>`); jour = cle; avant = null; }
            if (x.message && x.message.id === etat.premierNonLu) { morceaux.push('<li class="rd-neufs">Nouveaux messages</li>'); avant = null; }
            if (x.evenement) { morceaux.push(evenementHTML(x.evenement)); avant = null; continue; }
            const groupe = avant && avant.message.auteur === x.message.auteur && x.t - avant.t < GROUPE_MS;
            morceaux.push(messageHTML(x.message, groupe));
            avant = x;
        }
        if (!etat.messages.length) morceaux.push('<li class="rd-vide">Aucun message pour l’instant. Lance la discussion !</li>');
        return morceaux.join('');
    }

    /** Les photos de profil, par-dessus l'initiale, quand elles arrivent (avatars.js). */
    function poserPhotos(fil) {
        if (typeof window.getAvatarUrl !== 'function') return;
        fil.querySelectorAll('.rd-msg:not(.is-suite) [data-rd-face]').forEach(async face => {
            const adresse = await window.getAvatarUrl(face.dataset.rdFace);
            if (!adresse || !face.isConnected) return;
            const img = new Image();
            img.alt = '';
            img.setAttribute('data-no-lazy', '');
            img.onload = () => face.replaceChildren(img);
            img.src = adresse;
        });
    }

    const auBas = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - PRES_DU_BAS;
    const descendre = () => window.scrollTo(0, document.documentElement.scrollHeight);

    function dessiner({ suivre = false } = {}) {
        const fil = racine().querySelector('.rd-fil');
        const colle = suivre || auBas();
        fil.innerHTML = filHTML();
        poserPhotos(fil);
        if (colle) descendre();
    }

    function actualiser(options) {
        if (etat.ouvert && !document.hidden) marquerVu();
        if (etat.ouvert) dessiner(options);
        etat.change();
    }

    // ---------- ouvrir / fermer ----------
    function ouvrir(evenements) {
        const zone = racine();
        const deja = etat.ouvert;
        const memes = deja && JSON.stringify(evenements) === JSON.stringify(etat.evenements);
        etat.evenements = evenements;
        if (memes) return;
        if (!deja) {
            etat.ouvert = true;
            retenirNonLus();
            zone.hidden = false;
            zone.style.setProperty('--rd-bas', `${document.querySelector('.bottom-nav')?.offsetHeight || 0}px`);
            if (!zone.querySelector('.rd-fil')) {
                zone.innerHTML = `
                    <ol class="rd-fil" aria-live="polite" aria-label="Messages du pool"></ol>
                    <form class="rd-envoi">
                        <p class="rd-erreur" role="alert" hidden></p>
                        <textarea id="rdTexte" rows="1" maxlength="${etat.max}" placeholder="Écrire au pool" aria-label="Écrire au pool" enterkeyhint="send" autocomplete="off"></textarea>
                        <button type="submit" aria-label="Envoyer" disabled><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
                    </form>`;
                brancherEnvoi(zone.querySelector('form'));
            }
        }
        dessiner({ suivre: !deja });
    }

    function fermer() {
        if (!etat.ouvert) return;
        etat.ouvert = false;
        etat.choisi = null;
        racine().hidden = true;
    }

    // ---------- gestes ----------
    function direErreur(texte) {
        const p = racine().querySelector('.rd-erreur');
        p.textContent = texte || '';
        p.hidden = !texte;
    }

    function brancherEnvoi(form) {
        const champ = form.querySelector('textarea');
        const bouton = form.querySelector('button');
        let envoi = false;
        const ajuster = () => {
            bouton.disabled = envoi || !champ.value.trim();
            champ.style.height = 'auto';
            champ.style.height = `${Math.min(champ.scrollHeight, 120)}px`;
        };
        champ.addEventListener('input', () => { direErreur(''); ajuster(); });
        champ.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
        });
        form.addEventListener('submit', async e => {
            e.preventDefault();
            const texte = champ.value.trim();
            if (!texte || envoi) return;
            envoi = true;
            ajuster();
            try {
                const { message } = await demander(base(), {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texte })
                });
                champ.value = '';
                etat.premierNonLu = null;
                recevoir(message);
            } catch (erreur) {
                direErreur(erreur.status ? erreur.message : 'Ton message n’est pas parti. Vérifie ta connexion et réessaie.');
            }
            envoi = false;
            ajuster();
            champ.focus({ preventScroll: true });
        });
    }

    async function agir(id, geste) {
        const m = etat.messages.find(x => x.id === id);
        if (!m) return;
        try {
            if (geste === 'retirer') {
                const ok = !window.fzConfirm || await fzConfirm(m.auteur === etat.user ? 'Supprimer ton message ?' : `Retirer le message de ${m.auteur} ?`);
                if (!ok) return;
                await demander(`${base()}/${id}`, { method: 'DELETE' });
                retirer(id);
            } else {
                const { previent } = await demander(`${base()}/${id}/signaler`, { method: 'POST' });
                if (etat.organisateur) { charger(); return; }
                retirer(id);
                window.fzNotice?.('Message signalé', previent ? 'L’organisateur est averti, et tu ne verras plus ce message.' : 'Tu ne verras plus ce message.');
            }
        } catch (erreur) {
            if (erreur.status === 404) retirer(id); else direErreur(erreur.message);
        }
    }

    document.addEventListener('click', e => {
        const b = e.target.closest('#rcDiscussion button');
        if (!b) return;
        const d = b.dataset;
        if (d.rdPlus) {
            etat.choisi = etat.choisi === d.rdPlus ? null : d.rdPlus;
            dessiner();
            racine().querySelector(`[data-rd-plus="${d.rdPlus}"]`)?.focus({ preventScroll: true });
        } else if (d.rdRetirer) agir(d.rdRetirer, 'retirer');
        else if (d.rdSignaler) agir(d.rdSignaler, 'signaler');
        else if ('rdReessayer' in d) charger();
    });

    window.FZDiscussion = {
        demarrer({ pool, user, change }) { Object.assign(etat, { pool, user, change }); return charger(); },
        brancher(socket) {
            const duPool = f => charge => { if (charge && charge.poolName === etat.pool) f(charge); };
            socket.on('poolMessage', duPool(c => recevoir(c.message)));
            socket.on('poolMessageRetire', duPool(c => (etat.organisateur ? charger() : retirer(c.id))));
        },
        charger, ouvrir, fermer, nonLus,
        disponible: () => etat.disponible,
        dernier: () => etat.messages.at(-1) || null
    };
})();
