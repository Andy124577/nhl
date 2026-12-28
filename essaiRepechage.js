/* ============================================================
   REPÊCHAGE D'ESSAI (essai-repechage.html)
   ------------------------------------------------------------
   Trois écrans dans la même page : le départ (combien d'équipes, quel
   rang), la salle (les joueurs, mon équipe, les derniers choix) et le
   bilan. Les règles viennent de lib/repechageEssai.js, les joueurs et leurs
   projections de la trousse (draftkitData.js), l'alignement du pool actif
   (activePool.js). Rien n'est envoyé au serveur ni gardé.
   ============================================================ */
(function () {
    'use strict';

    const page = document.getElementById('essai');
    if (!page) return;
    const E = window.FZEssai;

    const POSTES = {
        offensive: ['ATT', 'att', 'Attaquants'], defensive: ['DÉF', 'def', 'Défenseurs'], goalie: ['GAR', 'gar', 'Gardiens'],
        rookie: ['REC', 'rec', 'Recrues'], teams: ['ÉQ', 'eq', 'Équipes LNH'], bench: ['BANC', 'banc', 'Banc']
    };
    const PAUSE_MS = 280;
    const PAR_PAGE = 40;

    const echapper = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nombre = n => Math.round(n).toLocaleString('fr-CA');
    const ordinal = n => (n === 1 ? '1er' : `${n}e`);
    const cleNom = nom => String(nom || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

    let bassin = [];
    let essai = null;
    let minuteur = null;
    const vue = { onglet: 'joueurs', filtre: 'tous', recherche: '', limite: PAR_PAGE };

    /* ── Le pool et les joueurs ── */

    const pool = () => (window.FZPool && FZPool.data()) || null;
    const CONFIG_DEFAUT = { numOffensive: 6, numDefensive: 4, numGoalies: 1, numRookies: 1, numTeams: 1 };
    const configDuPool = () => (pool() || {}).config || CONFIG_DEFAUT;

    /** Les fiches de la trousse, une par joueur et par club, avec leurs points projetés. */
    function lireBassin() {
        const listes = FZDraftKit.pools('projection');
        return [
            ...listes.skaters.map(p => ({
                nom: p.skaterFullName, club: p.teamAbbrevs, position: p.positionCode, valeur: p.points || 0,
                categorie: p.isRookie ? 'rookie' : p.positionCode === 'D' ? 'defensive' : 'offensive'
            })),
            ...listes.goalies.map(p => ({ nom: p.goalieFullName, club: p.teamAbbrevs, position: 'G', valeur: p.points || 0, categorie: 'goalie' })),
            ...listes.teams.map(t => ({ nom: t.teamFullName, club: t.teamAbbrev, position: 'Équipe', valeur: t.points || 0, categorie: 'teams' }))
        ].filter(f => f.nom);
    }

    const nomEquipe = i => (i === essai.maPlace ? 'Toi' : `Équipe ${i + 1}`);
    const clubDe = f => String(f.club || '').split(',').pop().trim();
    const logo = f => (clubDe(f) ? `<img class="re-logo" src="teams/${echapper(clubDe(f))}.png" alt="" width="28" height="28" loading="lazy" onerror="this.style.visibility='hidden'">` : '<span class="re-logo"></span>');
    const pastille = c => `<span class="fzp-pos" data-pos="${POSTES[c][1]}">${POSTES[c][0]}</span>`;
    const lienPool = () => `pool.html${FZPool.get() ? `?pool=${encodeURIComponent(FZPool.get())}` : ''}`;

    function entete(sous) {
        return `
            <header class="fzp-intro">
                <span class="fzp-kicker">${echapper((window.FZPool && FZPool.get()) || 'Fantazy')}</span>
                <h1 class="fzp-titre">Repêchage d’essai</h1>
                ${sous ? `<p class="fzp-sub">${sous}</p>` : ''}
            </header>`;
    }

    /* ── Écran de départ ── */

    const depart = { equipes: 8, rang: 'hasard' };

    function rendreDepart() {
        clearTimeout(minuteur);
        essai = null;
        const c = configDuPool();
        const banc = window.fzQuotaBanc ? fzQuotaBanc(pool()) : 0;
        const cases = [['offensive', c.numOffensive], ['defensive', c.numDefensive], ['goalie', c.numGoalies], ['rookie', c.numRookies], ['teams', c.numTeams], ['bench', banc]]
            .filter(([, n]) => Number(n) > 0);
        const rangs = ['hasard', ...Array.from({ length: depart.equipes }, (_, i) => String(i))];
        if (!rangs.includes(depart.rang)) depart.rang = 'hasard';
        page.innerHTML = `
            ${entete('Pratique-toi seul, avec les règles de ton pool. Les autres équipes choisissent toutes seules, et rien n’est gardé.')}
            <section class="fzp-sec">
                <div class="fzp-card fzp-rows">
                    <div class="fzp-step-row">
                        <span class="fzp-step-label" id="reLabelEquipes">Équipes</span>
                        <span class="fzp-stepper">
                            <button type="button" class="fzp-step-btn" data-re-equipes="-1" aria-label="Une équipe de moins"${depart.equipes <= 2 ? ' disabled' : ''}>−</button>
                            <output class="fzp-step-val" aria-labelledby="reLabelEquipes">${depart.equipes}</output>
                            <button type="button" class="fzp-step-btn" data-re-equipes="1" aria-label="Une équipe de plus"${depart.equipes >= 16 ? ' disabled' : ''}>+</button>
                        </span>
                    </div>
                    <div class="fzp-step-row">
                        <label class="fzp-step-label" for="reRang">Ton rang</label>
                        <select class="re-choix" id="reRang">${rangs.map(r =>
                            `<option value="${r}"${r === depart.rang ? ' selected' : ''}>${r === 'hasard' ? 'Au hasard' : ordinal(Number(r) + 1)}</option>`).join('')}</select>
                    </div>
                    <div class="fzp-step-row">
                        <span class="fzp-step-label">Alignement</span>
                        <span class="re-cases">${cases.map(([cat, n]) => `<span title="${POSTES[cat][2]}">${n} ${POSTES[cat][0]}</span>`).join('')}</span>
                    </div>
                </div>
            </section>
            <div class="re-actions">
                <button type="button" class="re-btn is-principal" data-re-commencer>Commencer</button>
            </div>`;
    }

    function commencer() {
        const equipes = depart.equipes;
        essai = E.ouvrir({
            config: configDuPool(), banc: window.fzQuotaBanc ? fzQuotaBanc(pool()) : 0, equipes, bassin,
            maPlace: depart.rang === 'hasard' ? Math.floor(Math.random() * equipes) : Number(depart.rang)
        });
        Object.assign(vue, { onglet: 'joueurs', filtre: 'tous', recherche: '', limite: PAR_PAGE });
        rendreSalle();
        window.scrollTo(0, 0);
        avancer();
    }

    /* ── La salle ── */

    function rendreSalle() {
        page.innerHTML = `
            <div class="re-barre">
                <div class="re-etat" id="reEtat" role="status"></div>
                <button type="button" class="re-quitter" data-re-quitter>Quitter</button>
            </div>
            <ol class="re-derniers" id="reDerniers" aria-label="Derniers choix"></ol>
            <div class="re-onglets" role="tablist">
                <button type="button" role="tab" data-re-onglet="joueurs">Joueurs</button>
                <button type="button" role="tab" data-re-onglet="equipe">Mon équipe <span id="reCompte"></span></button>
            </div>
            <div id="reJoueurs">
                <div class="fzp-search">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                    <input type="search" id="reRecherche" autocomplete="off" placeholder="Chercher un joueur" aria-label="Chercher un joueur">
                </div>
                <div class="fzp-chips" id="reFiltres" role="group" aria-label="Position"></div>
                <ul class="re-liste" id="reListe"></ul>
                <button type="button" class="re-btn re-plus" data-re-plus hidden>Voir plus</button>
            </div>
            <div id="reEquipe" hidden></div>`;
        page.querySelector('#reRecherche').addEventListener('input', e => {
            vue.recherche = e.target.value;
            vue.limite = PAR_PAGE;
            majListe();
        });
        majSalle();
    }

    /** Combien de tours avant le mien, ou null s'il n'y en a plus. */
    function avantMonTour() {
        const i = essai.ordre.indexOf(essai.maPlace, essai.tour);
        return i < 0 ? null : i - essai.tour;
    }

    function majSalle() {
        const mien = E.monTour(essai);
        const total = essai.equipes.length;
        const attente = avantMonTour();
        document.getElementById('reEtat').innerHTML = `
            <b class="${mien ? 'is-moi' : ''}">${mien ? 'À toi de choisir' : `${nomEquipe(E.equipeAuTour(essai))} choisit…`}</b>
            <span>Ronde ${Math.floor(essai.tour / total) + 1} sur ${essai.rondes} · choix ${essai.tour + 1}${!mien && attente ? ` · à toi dans ${attente}` : ''}</span>`;
        document.getElementById('reDerniers').innerHTML = essai.choix.slice(-12).reverse().map(c => `
            <li class="${c.equipe === essai.maPlace ? 'is-moi' : ''}">${logo(c.fiche)}<span><b>${echapper(c.fiche.nom)}</b><small>${c.numero}. ${nomEquipe(c.equipe)}</small></span></li>`).join('');
        page.querySelectorAll('[data-re-onglet]').forEach(b => {
            const actif = b.dataset.reOnglet === vue.onglet;
            b.classList.toggle('is-on', actif);
            b.setAttribute('aria-selected', String(actif));
        });
        document.getElementById('reCompte').textContent = `${essai.choix.filter(c => c.equipe === essai.maPlace).length}/${essai.rondes}`;
        document.getElementById('reJoueurs').hidden = vue.onglet !== 'joueurs';
        const equipe = document.getElementById('reEquipe');
        equipe.hidden = vue.onglet !== 'equipe';
        if (!equipe.hidden) equipe.innerHTML = equipeHTML(essai.equipes[essai.maPlace]);
        else majListe();
    }

    function majListe() {
        const mien = E.monTour(essai);
        const permis = E.ouvertes(essai, essai.maPlace);
        document.getElementById('reFiltres').innerHTML = [['tous', 'Tous'], ...E.CATEGORIES.filter(([c]) => essai.quotas[c] > 0).map(([c]) => [c, POSTES[c][2]])].map(([c, nom]) =>
            `<button type="button" class="pool-filter-chip${vue.filtre === c ? ' is-active' : ''}" data-re-filtre="${c}" aria-pressed="${vue.filtre === c}">${nom}${c !== 'tous' && !permis[c] ? ' ✓' : ''}</button>`).join('');
        const cherche = cleNom(vue.recherche);
        const libres = essai.libres.filter(f => (vue.filtre === 'tous' ? essai.quotas[f.categorie] > 0 : f.categorie === vue.filtre) && (!cherche || cleNom(f.nom).includes(cherche)));
        document.getElementById('reListe').innerHTML = libres.length ? libres.slice(0, vue.limite).map(f => `
            <li>
                ${logo(f)}
                <span class="re-id"><b>${echapper(f.nom)}</b><small>${echapper([f.categorie === 'teams' ? null : clubDe(f), f.position].filter(Boolean).join(' · '))}</small></span>
                ${pastille(f.categorie)}
                <span class="re-pts"><b>${nombre(f.valeur)}</b><small>pts proj.</small></span>
                <button type="button" class="re-prendre" data-re-prendre="${echapper(f.nom)}" aria-label="Repêcher ${echapper(f.nom)}"${mien && permis[f.categorie] ? '' : ' disabled'}>
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
            </li>`).join('') : '<li class="re-vide">Aucun joueur à ce nom.</li>';
        page.querySelector('[data-re-plus]').hidden = libres.length <= vue.limite;
    }

    function equipeHTML(equipe) {
        const groupes = [...E.CATEGORIES.map(([c]) => [c, essai.quotas[c]]), ['bench', essai.banc]].filter(([, n]) => n > 0);
        return `<ul class="re-liste re-equipe">${groupes.map(([c, n]) => Array.from({ length: n }, (_, i) => {
            const f = equipe[c][i];
            return `<li class="${f ? '' : 'is-vide'}">${pastille(c)}${f ? logo(f) : ''}<span class="re-id"><b>${f ? echapper(f.nom) : 'Place libre'}</b>${f ? `<small>${echapper([clubDe(f), f.position].join(' · '))}</small>` : ''}</span>${f ? `<span class="re-pts"><b>${nombre(f.valeur)}</b><small>pts proj.</small></span>` : ''}</li>`;
        }).join('')).join('')}</ul>`;
    }

    /** Les autres équipes choisissent une à une, jusqu'à mon tour ou la fin. */
    function avancer() {
        clearTimeout(minuteur);
        if (!essai) return;
        if (E.fini(essai)) { rendreBilan(); return; }
        if (E.monTour(essai)) return;
        minuteur = setTimeout(() => {
            E.choisirAuto(essai);
            if (!E.fini(essai)) majSalle();
            avancer();
        }, PAUSE_MS);
    }

    /* ── Le bilan ── */

    function rendreBilan() {
        const lignes = E.bilan(essai);
        const moi = lignes.find(l => l.equipe === essai.maPlace);
        page.innerHTML = `
            ${entete(`Ton équipe finit <b>${ordinal(moi.rang)}</b> sur ${lignes.length} d’après les projections de la saison.`)}
            <section class="fzp-sec">
                <h2 class="fzp-sh">Classement projeté</h2>
                <ol class="re-liste re-rangs">${lignes.map(l => `
                    <li class="${l.equipe === essai.maPlace ? 'is-moi' : ''}"><span class="re-rang">${l.rang}</span><span class="re-id"><b>${nomEquipe(l.equipe)}</b></span><span class="re-pts"><b>${nombre(l.points)}</b><small>pts proj.</small></span></li>`).join('')}</ol>
            </section>
            <section class="fzp-sec">
                <h2 class="fzp-sh">Ton équipe</h2>
                ${equipeHTML(essai.equipes[essai.maPlace])}
            </section>
            <div class="re-actions">
                <button type="button" class="re-btn is-principal" data-re-quitter>Recommencer</button>
                <a class="re-btn" href="${echapper(lienPool())}">Retour au pool</a>
            </div>`;
        window.scrollTo(0, 0);
    }

    /* ── Gestes ── */

    page.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b || b.disabled) return;
        const d = b.dataset;
        if (d.reEquipes) { depart.equipes = Math.min(16, Math.max(2, depart.equipes + Number(d.reEquipes))); rendreDepart(); page.querySelector(`[data-re-equipes="${d.reEquipes}"]`)?.focus(); return; }
        if ('reCommencer' in d) { commencer(); return; }
        if ('reQuitter' in d) { rendreDepart(); window.scrollTo(0, 0); return; }
        if (!essai) return;
        if (d.reOnglet) { vue.onglet = d.reOnglet; majSalle(); return; }
        if (d.reFiltre) { vue.filtre = d.reFiltre; vue.limite = PAR_PAGE; majListe(); return; }
        if ('rePlus' in d) { vue.limite += PAR_PAGE; majListe(); return; }
        if (d.rePrendre && E.monTour(essai) && E.choisir(essai, d.rePrendre)) {
            vue.recherche = '';
            page.querySelector('#reRecherche').value = '';
            if (!E.fini(essai)) majSalle();
            avancer();
        }
    });
    page.addEventListener('change', e => { if (e.target.id === 'reRang') depart.rang = e.target.value; });

    /* ── Démarrage ── */

    Promise.all([Promise.resolve(window.FZPool && FZPool.ready()).catch(() => null), FZDraftKit.charger()]).then(() => {
        bassin = lireBassin();
        const p = pool();
        if (p) {
            const inscrits = Object.values(p.teams || {}).filter(t => (t.members || []).length).length;
            depart.equipes = Math.min(16, Math.max(2, inscrits > 2 ? inscrits : Number(p.maxPlayers) || 8));
        }
        page.removeAttribute('aria-busy');
        rendreDepart();
        // Un autre pool choisi pendant l'écran de départ : ses règles à lui.
        if (window.FZPool) FZPool.on(() => { if (!essai) rendreDepart(); });
    }).catch(() => {
        page.removeAttribute('aria-busy');
        page.innerHTML = `${entete('La liste des joueurs ne répond pas. Recharge la page dans un instant.')}`;
    });
})();
