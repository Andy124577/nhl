/* Shared player profile presentation. Page adapters retain their existing
 * career tables, game logs and draft confirmation flow. */

/**
 * L'équipe du pool qui a ce joueur, ou null : { nom, membres }.
 *
 * Les choix sont enregistrés par nom, sous la graphie du repêchage. La fiche
 * en connaît deux — celui que la page lui passe et celui de la LNH — et les
 * compare sans accents ni ponctuation, chacun ramené aussi à la graphie de la
 * trousse (FZDraftKit.nomCanonique) : un choix « Zack Bolduc » est bien le
 * « Zachary Bolduc » de la LNH. Le banc compte (fzNomsChoisis, activePool.js).
 */
function fzEquipeDuJoueur(poolData, noms) {
    const kit = window.FZDraftKit;
    const cle = nom => String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const cles = nom => [cle(nom), cle(kit ? kit.nomCanonique(nom) : nom)].filter(Boolean);
    const cherchees = new Set(noms.flatMap(cles));
    if (!cherchees.size || typeof window.fzNomsChoisis !== 'function') return null;
    for (const [nom, equipe] of Object.entries((poolData && poolData.teams) || {})) {
        if (window.fzNomsChoisis(equipe).some(choix => cles(choix).some(c => cherchees.has(c)))) {
            return { nom, membres: (equipe && equipe.members) || [] };
        }
    }
    return null;
}

(function () {
    'use strict';

    const teams = {
        ANA: 'Anaheim Ducks', ARI: 'Arizona Coyotes', BOS: 'Boston Bruins', BUF: 'Buffalo Sabres',
        CAR: 'Carolina Hurricanes', CBJ: 'Columbus Blue Jackets', CGY: 'Calgary Flames', CHI: 'Chicago Blackhawks',
        COL: 'Colorado Avalanche', DAL: 'Dallas Stars', DET: 'Detroit Red Wings', EDM: 'Edmonton Oilers',
        FLA: 'Florida Panthers', LAK: 'Los Angeles Kings', MIN: 'Minnesota Wild', MTL: 'Montréal Canadiens',
        NJD: 'New Jersey Devils', NSH: 'Nashville Predators', NYI: 'New York Islanders', NYR: 'New York Rangers',
        OTT: 'Ottawa Senators', PHI: 'Philadelphia Flyers', PIT: 'Pittsburgh Penguins', SEA: 'Seattle Kraken',
        SJS: 'San Jose Sharks', STL: 'St. Louis Blues', TBL: 'Tampa Bay Lightning', TOR: 'Toronto Maple Leafs',
        UTA: 'Utah Mammoth', VAN: 'Vancouver Canucks', VGK: 'Vegas Golden Knights', WPG: 'Winnipeg Jets', WSH: 'Washington Capitals'
    };
    const paths = {
        star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
        plus: 'M12 4v16M4 12h16',
        person: 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 22v-3a8 8 0 0 1 16 0v3'
    };
    // Les filigranes du bandeau et du portrait restent sur fond sombre dans les
    // deux thèmes. Quatre crests sont en bleu marine plein et s'y effacent : on
    // prend la variante claire, celle que teamLogos.css sert déjà aux <img>.
    const crestsClairs = ['EDM', 'TBL', 'TOR', 'WSH'];
    const crest = code => crestsClairs.includes(code) ? `teams/dark/${code}.svg` : `teams/${code}.png`;
    const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"></path></svg>`;
    const el = id => document.getElementById(id);
    let request = 0, active = null, previousFocus = null, previousOverflow = '', vue = 'career';

    function teamCode(value) {
        const name = String(value || '').trim();
        if (teams[name.toUpperCase()]) return name.toUpperCase();
        return Object.keys(teams).find(code => teams[code].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
            === name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()) || '';
    }

    function mount() {
        const modal = el('careerStatsModal');
        if (!modal || el('careerProfileBody')) return;
        modal.innerHTML = `<div class="modal-content career-modal" role="dialog" aria-modal="true" aria-labelledby="careerPlayerName" tabindex="-1">
            <header class="cmh-name-banner" id="careerNameBanner">
                <img class="cmh-banner-logo" id="careerBannerLogo" alt="" hidden>
                <div class="cmh-banner-copy"><div id="careerBannerName">Fiche du joueur</div><div class="cmh-team-caption" id="careerBannerTeam"></div></div>
                <button class="close-modal" type="button" aria-label="Fermer la fiche du joueur">×</button>
            </header>
            <div class="career-profile-body" id="careerProfileBody">
                <p id="careerLoading" class="fz-sk-sr" role="status"></p>
                <aside class="cmh-watch" id="careerWatchBanner" aria-label="Joueur à surveiller" hidden><span class="cmh-watch-label"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"></path><circle cx="12" cy="12" r="3"></circle></svg>À surveiller</span><p></p></aside>
                <div class="career-modal-header" id="careerModalHeader" hidden>
                    <figure class="cmh-portrait"><div class="cmh-portrait-art" aria-hidden="true"></div><span class="cmh-portrait-number" id="careerArtNumber" aria-hidden="true"></span>
                        <div class="player-headshot-container" id="playerHeadshotContainer"></div>
                        <figcaption><b id="careerJerseyNumber"></b><span id="careerPortraitTeam"></span></figcaption>
                    </figure>
                    <div class="cmh-ident-text"><div class="cmh-position" id="careerPlayerPosition"></div><h2 id="careerPlayerName">Fiche du joueur</h2><span class="cmh-team-badge" id="careerPlayerTeam"></span>
                        <p class="cmh-owner" id="careerOwner" hidden></p></div>
                    <div class="cmh-actions" id="careerActions"><button type="button" class="cmh-action" id="careerFavorite">${icon('star')}<span>Ajouter aux favoris</span></button><button type="button" class="cmh-action cmh-action-pick" id="careerPick">${icon('plus')}<span>Choisir ce joueur</span></button></div>
                    <div class="cmh-stats">
                        <div class="cmh-stat-row"><span class="cmh-mini-lbl">Taille / Poids</span><span class="cmh-stat-val"><span id="playerHeight">—</span>, <span id="playerWeight">—</span></span></div>
                        <div class="cmh-stat-row"><span class="cmh-mini-lbl">Né le</span><span class="cmh-stat-val" id="playerBirthDate">—</span></div>
                        <div class="cmh-stat-row"><span class="cmh-mini-lbl">Lieu</span><span class="cmh-stat-val" id="playerBirthPlace">—</span></div>
                        <div class="cmh-stat-row"><span class="cmh-mini-lbl">Repêchage</span><span class="cmh-stat-val" id="playerDraft">—</span></div>
                    </div>
                    <div class="cmh-season-highlight" id="careerSeasonHighlight"></div>
                    <div class="cmh-injury" id="careerInjuryBanner" hidden></div>
                </div>
                <div class="career-filters" id="careerFilters" hidden>
                    <div class="cm-stats-head"><h3 class="cmh-section-title">Statistiques</h3>
                        <div class="cm-seg" role="group" aria-label="Vue"><button type="button" class="cm-seg-btn" id="careerViewCareer" data-vue="career" aria-pressed="true">Carrière</button><button type="button" class="cm-seg-btn" id="careerViewGames" data-vue="gamelog" aria-pressed="false">Par match</button></div>
                    </div>
                    <div class="cm-pills" id="careerPills">
                        <div class="filter-group-career"><label class="fz-sk-sr" for="leagueFilter">Ligue</label><select id="leagueFilter"><option value="nhl">NHL seulement</option><option value="all">Toutes les ligues</option><option value="other">Autres ligues</option></select></div>
                        <div class="filter-group-career"><label class="fz-sk-sr" for="gameTypeFilter">Type de saison</label><select id="gameTypeFilter"><option value="regular">Saison régulière</option><option value="playoffs">Séries éliminatoires</option><option value="all">Tous</option></select></div>
                    </div>
                </div>
                <div class="stats-count-badge" id="statsCountBadge" role="status"></div>
                <div id="careerStatsTable" tabindex="0" role="region" aria-label="Statistiques du joueur"></div>
            </div>
        </div>`;
        modal.querySelector('.close-modal').addEventListener('click', () => window.closeCareerModal());
        modal.addEventListener('click', event => {
            if (event.target === modal) { event.stopPropagation(); window.closeCareerModal(); }
        });
        modal.addEventListener('keydown', event => {
            if (event.key === 'Escape') { event.stopPropagation(); window.closeCareerModal(); }
            if (event.key !== 'Tab') return;
            const focusable = [...modal.querySelectorAll('button:not(:disabled), select, [tabindex="0"]')].filter(node => node.getClientRects().length);
            const first = focusable[0], last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        });
        el('leagueFilter').addEventListener('change', () => window.filterCareerStats());
        el('gameTypeFilter').addEventListener('change', () => window.filterCareerStats());
        for (const id of ['careerViewCareer', 'careerViewGames']) el(id).addEventListener('click', event => changerVue(event.currentTarget.dataset.vue));
        el('careerFavorite').addEventListener('click', toggleFavorite);
        el('careerPick').addEventListener('click', () => {
            if (!active || !canPick()) return;
            const data = active;
            const record = typeof fzFindRecord === 'function' ? fzFindRecord(data.playerName) : null;
            const position = record && typeof fzPositionCode === 'function' ? fzPositionCode(record.rec, record.kind) : data.position;
            window.closeCareerModal();
            selectPlayer(data.playerName, position);
        });
        new MutationObserver(decorateTable).observe(el('careerStatsTable'), { childList: true, subtree: true });
    }

    function applyTeam(code) {
        const card = el('careerStatsModal').querySelector('.career-modal');
        const [primary, secondary] = getTeamColors(code);
        // Darken only surfaces carrying white text; lift outline colors so navy
        // and black teams retain the same crisp edges as red and gold teams.
        let surface = shadeHex(primary, -.12);
        while (hexLuminance(surface) > .14) surface = shadeHex(surface, -.1);
        const channels = [1, 3, 5].map(i => parseInt(primary.slice(i, i + 2), 16));
        const boost = 255 / Math.max(...channels, 1);
        let edge = '#' + channels.map(v => Math.round(v * boost).toString(16).padStart(2, '0')).join('');
        while (hexLuminance(edge) < .23) edge = shadeHex(edge, .14);
        const trim = hexLuminance(secondary) < .08 ? edge : shadeHex(secondary, .2);
        const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ');
        const vars = { 'team-primary': primary, 'team-secondary': secondary, 'team-surface': surface,
            'team-edge': edge, 'team-trim': trim, 'team-rgb': rgb(primary), 'team-secondary-rgb': rgb(secondary),
            'team-logo': code && code !== 'ARI' ? `url("${crest(code)}")` : 'none' };
        Object.entries(vars).forEach(([key, value]) => card.style.setProperty(`--${key}`, value));
        card.dataset.team = code || 'neutral';
        const logo = el('careerBannerLogo');
        logo.hidden = !code || code === 'ARI';
        logo.onerror = () => { logo.hidden = true; };
        if (!logo.hidden) logo.src = `teams/${code}.png`;
        else logo.removeAttribute('src');
    }

    function favoriteKey() {
        if (typeof fzFavKey === 'function') return fzFavKey();
        const clan = typeof currentClan !== 'undefined' ? currentClan : (localStorage.getItem('activePool') || '');
        return 'fzFavoris_' + clan + '_' + (localStorage.getItem('username') || '');
    }
    function favorites() {
        try { const list = JSON.parse(localStorage.getItem(favoriteKey()) || '[]'); return Array.isArray(list) ? list : []; }
        catch (_) { return []; }
    }
    function updateFavorite() {
        const selected = active && (typeof fzIsFavorite === 'function' ? fzIsFavorite(active.playerName) : favorites().includes(active.playerName));
        el('careerFavorite').setAttribute('aria-pressed', String(Boolean(selected)));
        el('careerFavorite').querySelector('span').textContent = selected ? 'Retirer des favoris' : 'Ajouter aux favoris';
    }
    function toggleFavorite() {
        if (!active) return;
        if (typeof fzToggleFavorite === 'function') fzToggleFavorite(active.playerName);
        else {
            const list = favorites(), index = list.indexOf(active.playerName);
            if (index < 0) list.push(active.playerName); else list.splice(index, 1);
            try { localStorage.setItem(favoriteKey(), JSON.stringify(list)); }
            catch (_) { el('careerFavorite').querySelector('span').textContent = 'Stockage indisponible'; return; }
        }
        updateFavorite();
    }
    // Repêchage du pool actif terminé : plus rien à choisir ni à garder en
    // favori pour le repêcher, la fiche ne montre que le joueur.
    function repechageTermine() {
        const pool = window.FZPool;
        return Boolean(pool && pool.data() && pool.draftState(pool.data()).etat === 'termine');
    }
    function canPick() {
        return active && typeof selectPlayer === 'function' && typeof isUserTurn === 'function' && isUserTurn()
            && typeof checkIfUserTeamIsDone === 'function' && !checkIfUserTeamIsDone()
            && !(typeof fzPickedSet === 'function' && fzPickedSet().has(active.playerName));
    }

    /**
     * À qui le joueur appartient dans le pool actif : « Dans l'équipe de
     * Marie », et le nom de son équipe quand elle en a choisi un. Un échange
     * déplace le joueur : c'est l'équipe qui l'a aujourd'hui, pas forcément
     * celle qui l'a repêché.
     */
    function renderOwner(noms) {
        const owner = el('careerOwner');
        const pool = window.FZPool;
        const equipe = pool ? fzEquipeDuJoueur(pool.data(), noms) : null;
        owner.hidden = !equipe;
        if (!equipe) { owner.replaceChildren(); return; }
        const moi = pool.team();
        const mienne = Boolean(moi) && moi.name === equipe.nom;
        const personnes = equipe.membres.join(' et ');
        // « Équipe 3 » est le nom donné d'office : il n'apprend rien de plus.
        const nomChoisi = /^Équipe \d+$/.test(equipe.nom) ? '' : equipe.nom;
        const texte = document.createElement('span');
        texte.className = 'cmh-owner-txt';
        const libelle = document.createElement('span');
        libelle.className = 'cmh-mini-lbl';
        libelle.textContent = mienne ? 'Dans le pool' : 'Dans l’équipe de';
        const qui = document.createElement('strong');
        qui.textContent = mienne ? 'Ton équipe' : (personnes || equipe.nom);
        texte.append(libelle, qui);
        if (nomChoisi && qui.textContent !== nomChoisi) {
            const nomEquipe = document.createElement('span');
            nomEquipe.className = 'cmh-owner-team';
            nomEquipe.textContent = nomChoisi;
            texte.append(nomEquipe);
        }
        owner.innerHTML = icon('person');
        owner.append(texte);
    }

    function seasonDisplay(season) {
        const value = String(season || '');
        return value.length === 8 ? `${value.slice(0, 4)}-${value.slice(6)}` : value;
    }

    /**
     * Les totaux de minuit que la page a chargés (/current-stats), sous le
     * nom qu'elle leur donne. classement.js garde les siens dans
     * currentStatsBase, et dans currentStats leur copie augmentée du soir :
     * on part de la base, pour ne pas compter ce soir deux fois.
     */
    function releveDeLaPage() {
        if (typeof currentStatsBase !== 'undefined' && currentStatsBase) return currentStatsBase;
        if (typeof currentStats !== 'undefined' && currentStats) return currentStats;
        if (typeof userData !== 'undefined' && userData && userData.statsData) return userData.statsData;
        return null;
    }

    /** Les totaux de la page, avec les points du soir quand elle les suit (pointsDirect.js). */
    function statsDeSaison() {
        const base = releveDeLaPage();
        if (!base || !Array.isArray(base.players) || !window.FZPointsDirect || base.seasonStarted === false) return base;
        return { ...base, players: FZPointsDirect.joueurs(base.players) };
    }

    // Fiche ouverte : elle suit les points du soir, et ses tuiles de saison se
    // redessinent à chaque but. Fermée : elle rend la main (pointsDirect.js
    // compte les suivis, la page garde le sien).
    let activeId = null, suitDirect = false, directBranche = false;
    function suivreDirect() {
        const base = releveDeLaPage();
        if (suitDirect || !window.FZPointsDirect || !base || base.seasonStarted === false) return;
        if (!directBranche) {
            directBranche = true;
            FZPointsDirect.surChangement(() => {
                if (active && activeId != null) renderSeason(active, activeId);
            });
        }
        suitDirect = true;
        FZPointsDirect.suivre();
    }
    function arreterDirect() {
        if (!suitDirect) return;
        suitDirect = false;
        FZPointsDirect.arreter();
    }

    function renderSeason(data, playerId) {
        const stats = statsDeSaison();
        const pool = (stats?.players || []).filter(p => (p.position === 'G') === Boolean(data.isGoalie));
        const current = pool.find(p => String(p.playerId) === String(playerId));
        const latest = (data.seasons || []).filter(s => s.league === 'NHL' && s.gameType === 'regular')
            .sort((a, b) => b.season.localeCompare(a.season))[0];
        const season = seasonDisplay(stats?.season || latest?.season);
        const matching = (data.seasons || []).filter(s => s.league === 'NHL' && s.gameType === 'regular' && s.season === season);
        const fallback = matching.length ? matching.reduce((sum, s) => {
            for (const key of ['goals', 'assists', 'points', 'wins', 'shutouts', 'gp']) sum[key] = (sum[key] || 0) + (s[key] || 0);
            return sum;
        }, {}) : null;
        const values = current || fallback;
        const tiles = data.isGoalie ? [['Victoires', 'wins'], ['Blanchissages', 'shutouts'], ['Matchs joués', 'gamesPlayed']]
            : [['Buts', 'goals'], ['Aides', 'assists'], ['Points', 'points']];
        const container = el('careerSeasonHighlight');
        container.innerHTML = `<div class="cmh-season-head"><h3 class="cmh-section-title">Saison <span></span></h3><span class="cmh-season-meta">${stats?.season ? 'NHL · Saison régulière' : 'Dernière saison NHL'}</span></div>`
            + tiles.map(([label, key]) => {
                const value = values ? (values[key] ?? (key === 'gamesPlayed' ? values.gp : null) ?? '—') : '—';
                const ranked = current && Number.isFinite(current[key]) ? pool.filter(p => Number.isFinite(p[key])) : [];
                const rank = ranked.filter(p => p[key] > value).length + 1;
                const tied = ranked.filter(p => p[key] === value).length > 1;
                const rankText = ranked.length ? `${rank}${rank === 1 ? 'er' : 'e'}${tied ? ' (ég.)' : ''}` : '—';
                const rankLabel = ranked.length ? `Rang dans la NHL : ${rank}${rank === 1 ? 'er' : 'e'}${tied ? ', à égalité' : ''}` : 'Rang indisponible';
                return `<div class="cmh-season-tile"><strong class="cmh-season-val">${value}</strong><span class="cmh-mini-lbl">${label}</span><span class="cmh-season-rank" title="${rankLabel}">${rankText}</span></div>`;
            }).join('');
        container.querySelector('.cmh-season-head h3 span').textContent = season || '—';
        el('careerStatsTable').dataset.season = season;
    }

    /* La séquence de points (« 🔥 6 ») à côté de la position, comme dans Mon
       équipe : la même liste (/point-streaks), lue une fois par onglet. */
    function afficherSerie(playerId) {
        if (typeof window.fzSeriesPoints !== 'function') return;
        window.fzSeriesPoints().then(series => {
            if (!active || String(activeId) !== String(playerId)) return;
            const html = window.fzSerieHTML(series[playerId]);
            const ligne = el('careerPlayerPosition');
            if (html && ligne && !ligne.querySelector('.fz-serie')) ligne.insertAdjacentHTML('beforeend', html);
        });
    }

    function renderProfile(data, playerId) {
        active = data;
        const code = teamCode(data.currentTeam), team = teams[code] || data.currentTeam || 'Sans équipe NHL';
        applyTeam(code);
        for (const id of ['careerPlayerName', 'careerBannerName']) el(id).textContent = data.playerName;
        for (const id of ['careerPlayerTeam', 'careerBannerTeam', 'careerPortraitTeam']) el(id).textContent = team;
        const role = data.isGoalie ? 'Gardien' : data.position === 'D' ? 'Défenseur' : 'Attaquant';
        el('careerPlayerPosition').textContent = `${role}   |   ${data.position || '—'}`;
        if (!data.isGoalie) afficherSerie(playerId);
        const number = data.sweaterNumber ?? data.jerseyNumber;
        el('careerArtNumber').textContent = number ?? '';
        el('careerJerseyNumber').textContent = number != null ? `#${number}` : code;
        const photo = el('playerHeadshotContainer');
        photo.classList.remove('has-photo');
        photo.innerHTML = `<div class="no-photo" role="img" aria-label="Portrait indisponible">${icon('person')}</div>`;
        if (data.headshot) {
            const img = new Image(); img.alt = data.playerName;
            img.setAttribute('data-no-lazy', '');
            img.onload = () => { if (photo.contains(img)) photo.classList.add('has-photo'); };
            img.onerror = () => img.remove();
            photo.appendChild(img);
            img.src = data.headshot;
        }
        el('playerHeight').textContent = data.height || '—';
        el('playerWeight').textContent = data.weight ? `${data.weight} lb` : '—';
        const birth = new Date(data.birthDate + 'T12:00:00'), now = new Date();
        let age = now.getFullYear() - birth.getFullYear();
        if (now.getMonth() < birth.getMonth() || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())) age--;
        el('playerBirthDate').textContent = data.birthDate ? `${data.birthDate}${Number.isFinite(age) ? ` (${age})` : ''}` : '—';
        el('playerBirthPlace').textContent = [data.birthCity, data.birthStateProvince].filter(Boolean).join(', ') || '—';
        const draft = data.draftInfo;
        el('playerDraft').textContent = draft ? `${draft.year}: Rd ${draft.round}, Ch. ${draft.pickInRound} (${draft.teamAbbrev})` : 'Non repêché';
        el('careerInjuryBanner').hidden = true;
        if (typeof renderInjuryBanner === 'function') renderInjuryBanner(data.playerName, code);
        if (typeof renderWatchBanner === 'function') renderWatchBanner(data.playerName, code);
        renderSeason(data, playerId);
        updateFavorite();
        el('careerPick').disabled = !canPick();
        el('careerPick').title = canPick() ? '' : 'Disponible pendant votre tour au repêchage, pour un joueur non sélectionné.';
    }

    /*
     * Historique de match : partagé par toutes les pages qui ouvrent la fiche.
     * Il ne vivait que dans index.js, donc seule la page Stats l'offrait.
     * Lu à la demande (/player-gamelog), jamais à l'ouverture de la fiche.
     */
    let renderCarriere = null;
    function poserVue(next) {
        vue = next;
        for (const id of ['careerViewCareer', 'careerViewGames']) el(id).setAttribute('aria-pressed', String(el(id).dataset.vue === vue));
        el('careerPills').hidden = vue === 'gamelog';
    }
    function changerVue(next) {
        if (next === vue) return;
        poserVue(next);
        if (vue === 'gamelog') return afficherMatchs(activeId, id => active && String(activeId) === String(id) && vue === 'gamelog');
        (renderCarriere || window.filterCareerStats)();
    }

    async function afficherMatchs(playerId, toujoursLa) {
        if (playerId == null) return;
        const badge = el('statsCountBadge'), table = el('careerStatsTable');
        badge.style.display = 'block'; badge.textContent = 'Chargement…';
        table.innerHTML = tableauSquelette();
        try {
            const response = await fetch(`${typeof BASE_URL === 'string' ? BASE_URL : ''}/player-gamelog/${playerId}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            if (!toujoursLa(playerId)) return;
            const games = data.gameLog || [];
            badge.textContent = `${games.length} match${games.length > 1 ? 's' : ''}`;
            if (!games.length) { table.innerHTML = '<p class="no-stats-message">Aucun match joué cette saison.</p>'; return; }
            table.innerHTML = tableauMatchs(games, Boolean(data.playerInfo?.isGoalie));
        } catch (error) {
            if (!toujoursLa(playerId)) return;
            console.error('Historique de match :', error);
            badge.textContent = '';
            table.innerHTML = '<p class="no-stats-message" role="alert">Impossible de charger les matchs du joueur. Veuillez réessayer.</p>';
        }
    }

    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    // game_date est une DATE : le serveur la sérialise à minuit UTC. new Date()
    // la ramenait à la veille dans l'Est ; on lit le jour tel qu'il est écrit.
    const jourMatch = value => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || '')); return m ? `${m[3]}/${m[2]}` : '—'; };

    function tableauMatchs(games, isGoalie) {
        const heads = isGoalie ? ['Date', 'Adv.', 'Rés.', 'Déc.', 'GA', 'SA', 'SV', 'SV%', 'BL', 'PUN', 'TG']
            : ['Date', 'Adv.', 'Rés.', 'B', 'P', 'PTS', '+/-', 'PUN', 'TIR', 'TG', 'PP', 'SH'];
        const rows = games.map(g => {
            const cells = [jourMatch(g.gameDate), `${g.homeRoadFlag === 'H' ? 'vs' : '@'} ${esc(g.opponentAbbrev)}`, esc(g.gameResult || '—')];
            if (isGoalie) {
                const sa = g.shotsAgainst || 0, ga = g.goalsAgainst || 0, sv = g.saves || (sa ? sa - ga : 0);
                cells.push(esc(g.decision || '—'), ga, sa, sv, sa ? (sv / sa).toFixed(3) : '—', g.shutouts || 0, g.pim || 0, esc(g.toi || '0:00'));
            } else {
                const pm = g.plusMinus || 0;
                cells.push(g.goals || 0, g.assists || 0, g.points || 0, pm > 0 ? `+${pm}` : pm, g.pim || 0, g.shots || 0, esc(g.toi || '0:00'), g.powerPlayPoints || 0, g.shorthandedPoints || 0);
            }
            return `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
        }).join('');
        return `<table class="career-gamelog"><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
    }

    /**
     * La fiche telle qu'elle s'affichera, des os à la place des données, le
     * temps que /player-career réponde. Le nom est déjà connu ; les libellés
     * (Taille / Poids, Né le…), les boutons et les filtres sont les vrais,
     * désactivés jusqu'à la fiche. renderProfile() remplace chaque os par sa
     * valeur, au même endroit : rien ne bouge à l'arrivée. Os et reflet :
     * fzSquelette.css ; mesures : career-modal.css (.is-loading).
     */
    const CONTROLES = ['careerFavorite', 'careerPick', 'careerViewCareer', 'careerViewGames', 'leagueFilter', 'gameTypeFilter'];
    const os = (cls, largeur) => `<span class="fz-bone ${cls}"${largeur ? ` style="--w:${largeur}"` : ''}></span>`;

    function tableauSquelette() {
        const rangee = i => `<div class="cm-sk-row">
                ${os('cm-sk-cell is-season')}
                <span class="cm-sk-team">${os('cm-sk-logo')}${os('cm-sk-cell', `${[58, 64, 52, 70, 60, 66][i]}%`)}</span>
                ${Array.from({ length: 7 }, () => os('cm-sk-cell is-num')).join('')}
            </div>`;
        return `<div class="cm-sk-table" aria-hidden="true">
                <div class="cm-sk-row is-head">${Array.from({ length: 9 }, () => '<span class="fz-bone-flat cm-sk-th"></span>').join('')}</div>
                ${Array.from({ length: 6 }, (_, i) => rangee(i)).join('')}
            </div>`;
    }

    function poserSquelette(playerName) {
        const card = el('careerStatsModal').querySelector('.career-modal');
        card.classList.add('is-loading');
        card.setAttribute('aria-busy', 'true');
        el('careerLoading').textContent = `Chargement de la fiche de ${playerName || 'ce joueur'}…`;
        el('careerBannerTeam').innerHTML = os('cm-sk-caption');
        el('careerPlayerPosition').innerHTML = os('cm-sk-position');
        el('careerPlayerTeam').innerHTML = os('cm-sk-badge');
        el('careerArtNumber').textContent = '';
        el('careerJerseyNumber').innerHTML = os('cm-sk-jersey');
        el('careerPortraitTeam').innerHTML = os('cm-sk-caption is-short');
        const photo = el('playerHeadshotContainer');
        photo.classList.remove('has-photo');
        photo.innerHTML = `<div class="cm-sk-photo">${os('cm-sk-head')}${os('cm-sk-shoulders')}</div>`;
        [['playerHeight', '7em'], ['playerBirthDate', '8em'], ['playerBirthPlace', '9.5em'], ['playerDraft', '11em']]
            .forEach(([id, largeur]) => { el(id).innerHTML = os('cm-sk-val', largeur); });
        el('playerWeight').textContent = '';
        el('careerSeasonHighlight').innerHTML =
            `<div class="cmh-season-head">${os('cm-sk-season')}${os('cm-sk-mini is-long')}</div>`
            + Array.from({ length: 3 }, () =>
                `<div class="cmh-season-tile">${os('cm-sk-big')}${os('cm-sk-mini')}${os('cm-sk-mini is-rank')}</div>`).join('');
        el('careerInjuryBanner').hidden = true;
        el('careerStatsTable').innerHTML = tableauSquelette();
        CONTROLES.forEach(id => { el(id).disabled = true; });
        el('careerModalHeader').hidden = false;
        el('careerFilters').hidden = false;
    }

    function retirerSquelette() {
        const card = el('careerStatsModal').querySelector('.career-modal');
        card.classList.remove('is-loading');
        card.removeAttribute('aria-busy');
        el('careerLoading').textContent = '';
        CONTROLES.forEach(id => { if (id !== 'careerPick') el(id).disabled = false; });
    }

    function decorateTable() {
        const table = el('careerStatsTable').querySelector('table');
        if (!table || table.dataset.premium) return;
        table.dataset.premium = 'true';
        for (const [cls, label] of [['season-col', 'Saison'], ['league-col', 'Ligue'], ['team-col', 'Équipe']]) {
            const th = table.querySelector(`th.${cls}`); if (th) th.textContent = label;
        }
        table.querySelectorAll('th').forEach(th => th.setAttribute('scope', 'col'));
        const season = el('careerStatsTable').dataset.season;
        table.querySelectorAll('tbody tr').forEach(row => {
            row.classList.toggle('current-season', Boolean(season) && row.querySelector('.season-col')?.textContent === season);
        });
    }

    window.fzCareerTeamCode = teamCode;
    window.fzOpenCareerModal = async function (playerId, playerName, adapter) {
        mount();
        const token = ++request, modal = el('careerStatsModal');
        renderCarriere = adapter.renderStats;
        if (modal.style.display !== 'block') { previousFocus = document.activeElement; previousOverflow = document.body.style.overflow; }
        active = null;
        modal.style.display = 'block'; document.body.style.overflow = 'hidden';
        el('careerProfileBody').scrollTop = 0;
        applyTeam('');
        el('careerBannerName').textContent = playerName || 'Fiche du joueur';
        el('careerPlayerName').textContent = playerName || 'Fiche du joueur';
        el('careerWatchBanner').hidden = true;
        el('careerOwner').hidden = true;
        el('careerActions').hidden = repechageTermine();
        poserVue('career'); el('leagueFilter').value = 'nhl'; el('gameTypeFilter').value = 'regular';
        poserSquelette(playerName);
        modal.querySelector('.close-modal').focus();
        try {
            const data = await fzChargerCarriere(playerId, typeof BASE_URL === 'string' ? BASE_URL : '');
            if (token !== request) return;
            adapter.onData(data);
            activeId = playerId;
            renderProfile(data, playerId);
            renderOwner([playerName, data.playerName]);
            retirerSquelette();
            suivreDirect();
            adapter.renderStats();
        } catch (error) {
            if (token !== request) return;
            retirerSquelette();
            el('careerModalHeader').hidden = true; el('careerFilters').hidden = true;
            const message = document.createElement('p'); message.className = 'no-stats-message'; message.setAttribute('role', 'alert');
            message.textContent = error.fzMessage || 'Impossible d’afficher la fiche du joueur. Veuillez réessayer.';
            el('careerStatsTable').replaceChildren(message);
        }
    };
    /** Les rangées en os du tableau, pour un tableau qui se recharge (historique de match). */
    window.fzCareerTableSkeleton = tableauSquelette;
    window.fzCloseCareerModal = function () {
        ++request; active = null; activeId = null;
        arreterDirect();
        el('careerStatsModal').style.display = 'none';
        document.body.style.overflow = previousOverflow;
        if (previousFocus?.isConnected) previousFocus.focus();
    };
    // Defer scripts execute after the markup is parsed, before the existing
    // table-logo/totals observers attach on DOMContentLoaded.
    mount();
})();
