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
    // Le bandeau reste sur fond sombre dans les deux thèmes. Quatre crests sont
    // en bleu marine plein et s'y effacent : on prend la variante claire, celle
    // que teamLogos.css sert déjà aux <img> posées à même la page sombre.
    const crestsClairs = ['EDM', 'TBL', 'TOR', 'WSH'];
    const crest = code => crestsClairs.includes(code) ? `teams/dark/${code}.svg` : `teams/${code}.png`;
    const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"></path></svg>`;
    const positions = { C: ['C', 'Centre'], L: ['AG', 'Ailier gauche'], R: ['AD', 'Ailier droit'], D: ['D', 'Défenseur'], G: ['G', 'Gardien'] };
    // La LNH donne le pays de naissance en trois lettres ; le drapeau (emoji)
    // et le nom du pays (Intl.DisplayNames) se lisent avec les deux lettres.
    const pays2 = { CAN: 'CA', USA: 'US', SWE: 'SE', FIN: 'FI', RUS: 'RU', CZE: 'CZ', SVK: 'SK', CHE: 'CH', DEU: 'DE',
        AUT: 'AT', DNK: 'DK', NOR: 'NO', LVA: 'LV', BLR: 'BY', SVN: 'SI', FRA: 'FR', GBR: 'GB', AUS: 'AU', KAZ: 'KZ',
        UKR: 'UA', NLD: 'NL', ITA: 'IT', POL: 'PL', JPN: 'JP', KOR: 'KR', CHN: 'CN', HUN: 'HU', EST: 'EE', LTU: 'LT',
        BRA: 'BR', NGA: 'NG', JAM: 'JM', HTI: 'HT', BHS: 'BS', ZAF: 'ZA', VEN: 'VE', TWN: 'TW', BEL: 'BE', IRL: 'IE',
        SRB: 'RS', HRV: 'HR', BGR: 'BG', ROU: 'RO', ISR: 'IL', MEX: 'MX', UZB: 'UZ', TUR: 'TR', GRC: 'GR', ESP: 'ES',
        PRT: 'PT', ARG: 'AR', NZL: 'NZ', KGZ: 'KG', BRN: 'BN', IDN: 'ID', LBN: 'LB', GHA: 'GH', KEN: 'KE', SGP: 'SG' };
    let nomsPays = null;
    function nomPays(code2) {
        try { nomsPays = nomsPays || new Intl.DisplayNames(['fr'], { type: 'region' }); return nomsPays.of(code2) || code2; }
        catch (_) { return code2; }
    }
    /*
     * Petits drapeaux dessinés (30 × 20) : Windows n'affiche pas les drapeaux
     * emoji (il écrit « CA »). Les pays du hockey sont des bandes ou des
     * croix nordiques ; un pays sans dessin garde ses trois lettres.
     */
    const bandes = (sens, couleurs, poids = couleurs.map(() => 1)) => {
        const total = poids.reduce((a, b) => a + b, 0);
        let pos = 0;
        return couleurs.map((c, i) => {
            const debut = pos; pos += poids[i] / total;
            return sens === 'h' ? `<rect y="${debut * 20}" width="30" height="${(pos - debut) * 20}" fill="${c}"/>`
                : `<rect x="${debut * 30}" width="${(pos - debut) * 30}" height="20" fill="${c}"/>`;
        }).join('');
    };
    const croix = (fond, trait, epaisseur, interieur) => `<rect width="30" height="20" fill="${fond}"/>`
        + `<rect x="${11 - epaisseur / 2}" width="${epaisseur}" height="20" fill="${trait}"/><rect y="${10 - epaisseur / 2}" width="30" height="${epaisseur}" fill="${trait}"/>`
        + (interieur ? `<rect x="10" width="2" height="20" fill="${interieur}"/><rect y="9" width="30" height="2" fill="${interieur}"/>` : '');
    const ecusson = (couleur, x) => `<path d="M${x} 5.5h5.6v5q0 3.4-2.8 4.6-2.8-1.2-2.8-4.6z" fill="${couleur}" stroke="#fff" stroke-width=".7"/>`;
    const dessins = {
        CAN: '<rect width="30" height="20" fill="#fff"/><rect width="7.5" height="20" fill="#D52B1E"/><rect x="22.5" width="7.5" height="20" fill="#D52B1E"/><path transform="translate(0 2.5)" d="M15 3l1 2 1.6-.5-.6 2.6 1.6-1-.4 1.6 1.4.3-2.2 1.8.4 1.2-2.4-.4V12h-.8v-1.4l-2.4.4.4-1.2-2.2-1.8 1.4-.3-.4-1.6 1.6 1-.6-2.6 1.6.5z" fill="#D52B1E"/>',
        USA: '<rect width="30" height="20" fill="#fff"/>' + [0, 2, 4, 6, 8, 10, 12].map(i => `<rect y="${i * 20 / 13}" width="30" height="${20 / 13}" fill="#B22234"/>`).join('') + `<rect width="12" height="${140 / 13}" fill="#3C3B6E"/>`,
        SWE: croix('#006AA7', '#FECC02', 4), FIN: croix('#fff', '#002F6C', 5), DNK: croix('#C8102E', '#fff', 3.4), NOR: croix('#BA0C2F', '#fff', 5, '#00205B'),
        RUS: bandes('h', ['#fff', '#0039A6', '#D52B1E']), DEU: bandes('h', ['#000', '#DD0000', '#FFCE00']),
        AUT: bandes('h', ['#C8102E', '#fff', '#C8102E']), LVA: bandes('h', ['#9E3039', '#fff', '#9E3039'], [2, 1, 2]),
        NLD: bandes('h', ['#AE1C28', '#fff', '#21468B']), HUN: bandes('h', ['#CD2A3E', '#fff', '#436F4D']),
        EST: bandes('h', ['#0072CE', '#000', '#fff']), LTU: bandes('h', ['#FDB913', '#006A44', '#C1272D']),
        BGR: bandes('h', ['#fff', '#00966E', '#D62612']), POL: bandes('h', ['#fff', '#DC143C']), UKR: bandes('h', ['#0057B7', '#FFD700']),
        SVK: bandes('h', ['#fff', '#0B4EA2', '#EE1C25']) + ecusson('#EE1C25', 7), SVN: bandes('h', ['#fff', '#005DA4', '#ED1C24']) + ecusson('#005DA4', 5),
        BLR: bandes('h', ['#C8313E', '#4AA657'], [2, 1]) + '<rect width="3.5" height="20" fill="#fff"/><path d="M1.75 1v18" stroke="#C8313E" stroke-width="1.2" stroke-dasharray="1.4 1"/>',
        FRA: bandes('v', ['#0055A4', '#fff', '#EF4135']), ITA: bandes('v', ['#009246', '#fff', '#CE2B37']),
        IRL: bandes('v', ['#169B62', '#fff', '#FF883E']), BEL: bandes('v', ['#000', '#FDDA24', '#EF3340']), ROU: bandes('v', ['#002B7F', '#FCD116', '#CE1126']),
        CZE: '<rect width="30" height="20" fill="#fff"/><rect y="10" width="30" height="10" fill="#D7141A"/><path d="M0 0l15 10L0 20z" fill="#11457E"/>',
        CHE: '<rect width="30" height="20" fill="#DA291C"/><rect x="13" y="4" width="4" height="12" fill="#fff"/><rect x="9" y="8" width="12" height="4" fill="#fff"/>',
        GBR: '<rect width="30" height="20" fill="#012169"/><path d="M0 0l30 20M30 0L0 20" stroke="#fff" stroke-width="4"/><path d="M0 0l30 20M30 0L0 20" stroke="#C8102E" stroke-width="1.3"/><path d="M15 0v20M0 10h30" stroke="#fff" stroke-width="6"/><path d="M15 0v20M0 10h30" stroke="#C8102E" stroke-width="3.4"/>',
        JPN: '<rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#BC002D"/>',
        KAZ: '<rect width="30" height="20" fill="#00AFCA"/><circle cx="15" cy="9" r="4" fill="#FEC50C"/>'
    };
    function drapeau(code3) {
        const code2 = pays2[code3];
        const span = document.createElement('span');
        span.className = 'cmh-flag';
        const nom = code2 ? nomPays(code2) : code3;
        span.title = nom;
        if (dessins[code3]) {
            span.setAttribute('role', 'img');
            span.setAttribute('aria-label', nom);
            span.innerHTML = `<svg viewBox="0 0 30 20" preserveAspectRatio="none" aria-hidden="true">${dessins[code3]}</svg>`;
        } else {
            span.classList.add('is-code');
            span.textContent = code3;
            if (code2) span.setAttribute('aria-label', nom);
        }
        return span;
    }

    /**
     * Les tons du bandeau (design « Logo gravé ») : la couleur du club, très
     * foncée à gauche sous le texte (t0), puis de plus en plus vive vers la
     * droite (em2, em), là où le grand logo est creusé. Chaque ton vise une
     * luminance, pas une clarté : un vert et un bleu au même niveau ont alors
     * le même poids, et le texte blanc reste lisible pour les 32 clubs.
     *
     * Un club or ou bleu pâle sur noir (Boston, Pittsburgh, Utah, Vegas) part
     * de sa couleur sombre : l'or reste au trait et au logo, pas en fond.
     * Le trait sous la photo prend l'autre couleur du club ; trop sombre pour
     * le fond foncé de la fiche, il passe au blanc (Montréal, Toronto…) ; en
     * thème clair, un trait blanc disparaîtrait sur la page : il prend alors
     * le ton vif du bandeau.
     */
    function tonsDuBandeau(code) {
        const [primary, secondary] = getTeamColors(code);
        const surNoir = hexLuminance(primary) > .3 && hexLuminance(secondary) < .06;
        const base = surNoir ? secondary : primary, autre = surNoir ? primary : secondary;
        const [r, g, b] = [1, 3, 5].map(i => parseInt(base.slice(i, i + 2), 16) / 255);
        const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
        const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
        const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        const hsl = (sat, lig) => {
            const c = (1 - Math.abs(2 * lig - 1)) * sat, x = c * (1 - Math.abs(h % 2 - 1)), m = lig - c / 2;
            const [rr, gg, bb] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
            return '#' + [rr, gg, bb].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
        };
        const ton = (cible, satMax) => {
            let bas = 0, haut = 1;
            for (let i = 0; i < 18; i++) { const mi = (bas + haut) / 2; if (hexLuminance(hsl(Math.min(s, satMax), mi)) < cible) bas = mi; else haut = mi; }
            return hsl(Math.min(s, satMax), (bas + haut) / 2);
        };
        const em = ton(.11, .72);
        return { t0: ton(.007, .9), em2: ton(.036, .8), em,
            trait: hexLuminance(autre) >= .1 ? autre : '#FFFFFF',
            traitClair: hexLuminance(autre) < .6 ? autre : em };
    }
    const el = id => document.getElementById(id);
    let request = 0, active = null, previousFocus = null, previousOverflow = '';
    // La saison que montrent les tuiles (« 2026-27 »), et la séquence de
    // points du joueur ouvert, une fois lue.
    let saisonCourante = '', serieActive = 0;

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
            <button class="close-modal" type="button" aria-label="Fermer la fiche du joueur">×</button>
            <div class="cmh-scroll" id="careerScroll">
            <header class="cmh-hero" id="careerNameBanner">
                <svg class="cmh-defs" width="0" height="0" aria-hidden="true" focusable="false"><filter id="cmhGrave" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
                    <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  .3 .59 .11 0 0" result="lum"/>
                    <feComposite in="SourceAlpha" in2="lum" operator="arithmetic" k2="-.55" k3="-.45" k4="1" result="h0"/>
                    <feGaussianBlur in="h0" stdDeviation="1.3" result="h"/>
                    <feDiffuseLighting in="h" surfaceScale="6" diffuseConstant="1" lighting-color="#fff" result="d"><feDistantLight azimuth="225" elevation="42"/></feDiffuseLighting>
                    <feFlood id="cmhGraveFond" flood-color="#2A3140" result="fl"/><feComposite in="fl" in2="SourceAlpha" operator="in" result="base"/>
                    <feComposite in="base" in2="d" operator="arithmetic" k1="1.35" result="lit"/>
                    <feOffset in="SourceAlpha" dx="4" dy="5" result="o1"/><feComposite in="SourceAlpha" in2="o1" operator="out" result="r1"/><feGaussianBlur in="r1" stdDeviation="2.6" result="r1b"/>
                    <feFlood flood-color="#000" flood-opacity=".7"/><feComposite in2="r1b" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="ish"/>
                    <feOffset in="SourceAlpha" dx="-2" dy="-2" result="o2"/><feComposite in="SourceAlpha" in2="o2" operator="out" result="r2"/><feGaussianBlur in="r2" stdDeviation="1.1" result="r2b"/>
                    <feFlood flood-color="#fff" flood-opacity=".28"/><feComposite in2="r2b" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="ihl"/>
                    <feMerge><feMergeNode in="lit"/><feMergeNode in="ish"/><feMergeNode in="ihl"/></feMerge>
                </filter></svg>
                <div class="cmh-hero-art" aria-hidden="true"><i class="cmh-hero-sheen"></i><img class="cmh-hero-grave" id="careerBannerGrave" alt="" hidden><img class="cmh-hero-crest" id="careerBannerLogo" alt="" hidden></div>
                <div class="cmh-hero-name">
                    <h2 class="cmh-name" id="careerPlayerName"><span class="cmh-first" id="careerFirstName"></span> <span class="cmh-last" id="careerLastName">Fiche du joueur</span></h2>
                    <div class="cmh-meta" id="careerPlayerPosition"></div>
                    <p class="cmh-owner" id="careerOwner" hidden></p>
                </div>
                <div class="player-headshot-container" id="playerHeadshotContainer"></div>
            </header>
            <section class="cmh-season-highlight cmh-strip" id="careerSeasonHighlight" aria-label="Saison en cours"></section>
            <div class="cmh-sheet" id="careerSheet">
                <p id="careerLoading" class="cmh-sr" role="status"></p>
                <div class="cmh-tabs" id="careerTabs"><div class="cmh-tabs-track" role="tablist" aria-label="Sections de la fiche">
                    <button type="button" class="cmh-tab" role="tab" id="careerTabOv" data-panel="careerProfileBody" aria-controls="careerProfileBody" aria-selected="true">Aperçu</button><button type="button" class="cmh-tab" role="tab" id="careerTabGames" data-panel="careerPanelGames" aria-controls="careerPanelGames" aria-selected="false" tabindex="-1">Matchs</button><button type="button" class="cmh-tab" role="tab" id="careerTabBio" data-panel="careerPanelBio" aria-controls="careerPanelBio" aria-selected="false" tabindex="-1">Bio</button>
                </div></div>
                <div class="career-profile-body cmh-panel" id="careerProfileBody" role="tabpanel" aria-labelledby="careerTabOv">
                    <aside class="cmh-watch" id="careerWatchBanner" aria-label="Joueur à surveiller" hidden><span class="cmh-watch-label"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"></path><circle cx="12" cy="12" r="3"></circle></svg>À surveiller</span><p></p></aside>
                    <p class="no-stats-message" id="careerError" role="alert" hidden></p>
                    <div class="cmh-ov">
                        <div class="career-modal-header" id="careerModalHeader" hidden>
                            <div class="cmh-injury" id="careerInjuryBanner" hidden></div>
                            <section class="cmh-pool" id="careerPool" aria-label="Au pool" hidden></section>
                            <div class="cmh-actions" id="careerActions"><button type="button" class="cmh-action" id="careerFavorite" aria-pressed="false">${icon('star')}<span>Favoris</span></button><button type="button" class="cmh-action cmh-action-pick" id="careerPick">${icon('plus')}<span>Choisir ce joueur</span></button></div>
                        </div>
                        <section class="cmh-career" id="careerCareer" aria-labelledby="careerCareerTitle" hidden>
                            <div class="cmh-career-head"><h3 class="cmh-section-title" id="careerCareerTitle">Carrière</h3>
                                <div class="cm-seg" id="careerKinds" role="group" aria-label="Type de match"><button type="button" class="cm-seg-btn" id="careerKindRegular" data-kind="regular" aria-pressed="true">Saison</button><button type="button" class="cm-seg-btn" id="careerKindPlayoffs" data-kind="playoffs" aria-pressed="false">Séries</button></div>
                            </div>
                            <p class="cmh-career-empty" id="careerEmpty" hidden></p>
                            <div class="cmh-career-chart" id="careerChart" role="group" aria-label="Par saison : touchez une barre pour la voir"></div>
                            <div class="cmh-career-axis" id="careerAxis" aria-hidden="true"></div>
                            <div class="cmh-career-read" id="careerRead" aria-live="polite"></div>
                        </section>
                        <div class="cmh-career-more" id="careerMore" hidden>
                            <h3 class="cmh-section-title cmh-all-title" id="careerAllTitle">Toutes les saisons</h3>
                            <div class="cmh-career-all" id="careerAll" aria-labelledby="careerAllTitle">
                                <div class="career-filters" id="careerFilters"><div class="cm-pills" id="careerPills">
                                    <div class="filter-group-career"><label class="cmh-sr" for="leagueFilter">Ligue</label><select id="leagueFilter"><option value="nhl">NHL seulement</option><option value="all">Toutes les ligues</option><option value="other">Autres ligues</option></select></div>
                                    <div class="filter-group-career"><label class="cmh-sr" for="gameTypeFilter">Type de saison</label><select id="gameTypeFilter"><option value="regular">Saison régulière</option><option value="playoffs">Séries éliminatoires</option><option value="all">Tous</option></select></div>
                                </div></div>
                                <div class="stats-count-badge" id="statsCountBadge" role="status"></div>
                                <div id="careerStatsTable" tabindex="0" role="region" aria-label="Statistiques du joueur"></div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="cmh-panel" id="careerPanelGames" role="tabpanel" aria-labelledby="careerTabGames" hidden>
                    <div id="careerGames"></div>
                </div>
                <div class="cmh-panel" id="careerPanelBio" role="tabpanel" aria-labelledby="careerTabBio" hidden>
                    <div class="cmh-bio-tiles" id="careerBioTiles"></div>
                    <ul class="cmh-bio" id="careerBio"></ul>
                </div>
            </div>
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
        for (const id of ['careerKindRegular', 'careerKindPlayoffs']) el(id).addEventListener('click', event => choisirType(event.currentTarget.dataset.kind));
        // Les barres du graphique : une seule dans l'ordre de tabulation, les
        // flèches passent d'une saison à l'autre.
        el('careerChart').addEventListener('click', event => {
            const barre = event.target.closest('.cmh-bar[data-i]');
            if (barre) choisirSaison(Number(barre.dataset.i), false);
        });
        el('careerChart').addEventListener('keydown', event => {
            const barre = event.target.closest('.cmh-bar[data-i]');
            const pas = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[event.key];
            if (!barre || !pas) return;
            event.preventDefault();
            const n = el('careerChart').querySelectorAll('.cmh-bar[data-i]').length;
            choisirSaison(Math.max(0, Math.min(n - 1, Number(barre.dataset.i) + pas)), true);
        });
        el('careerGames').addEventListener('click', event => {
            if (!event.target.closest('#careerGamesMore')) return;
            matchs.tout = !matchs.tout;
            dessinerMatchs();
            el('careerGamesMore')?.focus();
        });
        el('careerFavorite').addEventListener('click', toggleFavorite);
        el('careerPick').addEventListener('click', () => {
            if (!active || !canPick()) return;
            const data = active;
            const record = typeof fzFindRecord === 'function' ? fzFindRecord(data.playerName) : null;
            const position = record && typeof fzPositionCode === 'function' ? fzPositionCode(record.rec, record.kind) : data.position;
            window.closeCareerModal();
            selectPlayer(data.playerName, position);
        });
        // Le tableau est toujours remplacé d'un bloc (innerHTML du conteneur) :
        // pas besoin de suivre chaque cellule, ce qui relançait l'observateur
        // à chaque logo posé.
        new MutationObserver(decorateTable).observe(el('careerStatsTable'), { childList: true });
        const onglets = [...modal.querySelectorAll('.cmh-tab')];
        onglets.forEach((onglet, i) => {
            onglet.addEventListener('click', () => montrerOnglet(onglet.id));
            onglet.addEventListener('keydown', event => {
                const pas = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
                if (!pas) return;
                event.preventDefault();
                const suivant = onglets[(i + pas + onglets.length) % onglets.length];
                montrerOnglet(suivant.id);
                suivant.focus();
            });
        });
        // Les onglets restent en haut quand on fait défiler ; collés, ils
        // laissent la place à la croix (voir .cmh-tabs.is-stuck) dès qu'ils
        // montent à sa hauteur, même si la fiche est trop courte pour les coller.
        const scroll = el('careerScroll'), barre = el('careerTabs');
        const croix = modal.querySelector('.close-modal');
        scroll.addEventListener('scroll', () => {
            const sousLaCroix = scroll.scrollTop > 0
                && barre.getBoundingClientRect().top < croix.getBoundingClientRect().bottom;
            barre.classList.toggle('is-stuck', sousLaCroix);
        }, { passive: true });
    }

    /**
     * Aperçu (saison, à qui il appartient, actions, carrière), Matchs (les
     * derniers matchs de la saison) ou Bio : la fiche n'en montre qu'un à la
     * fois (piste « F », andy). Si les onglets sont collés en haut, on garde
     * la nouvelle section en haut aussi. Les matchs se lisent à la première
     * visite de l'onglet, jamais à l'ouverture de la fiche.
     */
    function montrerOnglet(id) {
        for (const onglet of el('careerStatsModal').querySelectorAll('.cmh-tab')) {
            const choisi = onglet.id === id;
            onglet.setAttribute('aria-selected', String(choisi));
            onglet.tabIndex = choisi ? 0 : -1;
            el(onglet.dataset.panel).hidden = !choisi;
        }
        const scroll = el('careerScroll'), haut = el('careerSheet').offsetTop;
        if (scroll.scrollTop > haut) scroll.scrollTop = haut;
        if (id === 'careerTabGames') chargerMatchs();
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
            'team-edge': edge, 'team-trim': trim, 'team-rgb': rgb(primary), 'team-secondary-rgb': rgb(secondary) };
        Object.entries(vars).forEach(([key, value]) => card.style.setProperty(`--${key}`, value));
        card.dataset.team = code || 'neutral';
        // Les tons servent au bandeau et à la feuille du dessous (onglets,
        // fondu, tuile des points) : posés sur la fiche entière.
        const tons = tonsDuBandeau(code);
        for (const [key, value] of Object.entries({ 'hero-t0': tons.t0, 'hero-em2': tons.em2, 'hero-em': tons.em,
            'hero-em-rgb': rgb(tons.em), 'hero-trait': tons.trait, 'hero-trait-clair': tons.traitClair })) card.style.setProperty(`--${key}`, value);
        el('cmhGraveFond').setAttribute('flood-color', tons.em2);
        // Le grand logo creusé part du PNG d'origine (teamLogos.css ne le
        // remplace pas, voir .cmh-hero-grave) ; le vrai logo, posé par-dessus,
        // prend la variante claire des quatre crests marine.
        const connu = Boolean(code) && code !== 'ARI';
        for (const [id, src] of [['careerBannerGrave', `teams/${code}.png`], ['careerBannerLogo', crest(code)]]) {
            const img = el(id);
            img.hidden = !connu;
            img.onerror = () => { img.hidden = true; };
            if (connu) img.src = src; else img.removeAttribute('src');
        }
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
        // « Favoris » tient sur une ligne à côté de « Choisir ce joueur » ;
        // l'étoile dorée et aria-pressed disent si le joueur y est déjà.
        el('careerFavorite').setAttribute('aria-pressed', String(Boolean(selected)));
        el('careerFavorite').querySelector('span').textContent = 'Favoris';
        el('careerFavorite').title = selected ? 'Retirer des favoris' : 'Ajouter aux favoris';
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
     * À qui le joueur appartient dans le pool actif, en résumé sous la ligne
     * d'infos (andy, 2026-12-22) : l'avatar du membre et le nom de son
     * équipe. Un échange déplace le joueur : c'est l'équipe qui l'a
     * aujourd'hui, pas forcément celle qui l'a repêché.
     */
    function renderOwner(noms) {
        const owner = el('careerOwner');
        const pool = window.FZPool;
        const equipe = pool ? fzEquipeDuJoueur(pool.data(), noms) : null;
        owner.hidden = !equipe;
        owner.replaceChildren();
        if (!equipe) return;
        const moi = pool.team();
        const mienne = Boolean(moi) && moi.name === equipe.nom;
        const membre = equipe.membres[0] || '';
        const personnes = equipe.membres.join(' et ');
        // « Équipe 3 » est le nom donné d'office : le membre parle mieux.
        const nomChoisi = /^Équipe \d+$/.test(equipe.nom) ? '' : equipe.nom;
        const avatar = document.createElement('span');
        avatar.className = 'cmh-owner-av';
        avatar.textContent = (membre || equipe.nom || '?').charAt(0).toUpperCase();
        const nom = document.createElement('span');
        nom.className = 'cmh-owner-nom';
        nom.textContent = nomChoisi || personnes || equipe.nom;
        if (mienne) {
            const toi = document.createElement('span');
            toi.className = 'cmh-owner-toi';
            toi.textContent = 'toi';
            nom.append(toi);
        }
        owner.title = mienne ? 'Dans ton équipe' : `Dans l’équipe de ${personnes || equipe.nom}${nomChoisi && nomChoisi !== personnes ? ` (${nomChoisi})` : ''}`;
        const lu = document.createElement('span');
        lu.className = 'cmh-sr';
        lu.textContent = owner.title + ' : ';
        owner.append(lu, avatar, nom);
        const poser = url => {
            if (!url || !owner.contains(avatar)) return;
            const img = new Image();
            img.alt = '';
            img.onload = () => { avatar.textContent = ''; avatar.append(img); };
            img.src = url;
        };
        if (mienne && membre === localStorage.getItem('username')) poser(localStorage.getItem('avatarUrl'));
        else if (membre && typeof window.getAvatarUrl === 'function') window.getAvatarUrl(membre).then(poser).catch(() => {});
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
        // La tuile qui compte au pool est mise en avant : les points d'un
        // joueur, les victoires d'un gardien.
        const principale = data.isGoalie ? 'wins' : 'points';
        container.innerHTML = `<div class="cmh-season-head"><h3 class="cmh-section-title">Saison <span></span></h3><span class="cmh-season-meta">${stats?.season ? 'LNH · saison régulière' : 'Dernière saison LNH'}</span></div>`
            + '<div class="cmh-season-tiles">' + tiles.map(([label, key]) => {
                const value = values ? (values[key] ?? (key === 'gamesPlayed' ? values.gp : null) ?? '—') : '—';
                const ranked = current && Number.isFinite(current[key]) ? pool.filter(p => Number.isFinite(p[key])) : [];
                const rank = ranked.filter(p => p[key] > value).length + 1;
                const tied = ranked.filter(p => p[key] === value).length > 1;
                const rang = `${rank}${rank === 1 ? 'er' : 'e'}`;
                const rankHtml = ranked.length
                    ? `<span class="cmh-season-rank" title="Rang dans la LNH : ${rang}${tied ? ', à égalité' : ''}">${rang} LNH</span>` : '';
                return `<div class="cmh-season-tile${key === principale ? ' is-main' : ''}"><strong class="cmh-season-val">${value}</strong><span class="cmh-mini-lbl">${label}</span>${rankHtml}</div>`;
            }).join('') + '</div>';
        container.querySelector('.cmh-season-head h3 span').textContent = season || '—';
        // Pool tête-à-tête : les tuiles du pool restent après un redessin en direct.
        if (tuilesPool && tuilesPool.id === String(playerId)) {
            const grille = container.querySelector('.cmh-season-tiles');
            grille.innerHTML = tuilesPool.html;
            grille.classList.add('is-pool');
        }
        el('careerStatsTable').dataset.season = season;
        saisonCourante = season;
    }

    /*
     * Au pool (andy, 2026-12-21) : sa moyenne de FPts par match, son rang à
     * son poste pour cette moyenne, et le pourcentage des pools qui l'ont
     * (lib/detention.js : le vrai compte des pools du site, complété par son
     * rang tant qu'il y en a peu). Les moyennes viennent du relevé de minuit ;
     * une page sans relevé (Matchs, Calendrier) lit /current-stats une fois.
     * Sans moyennes (avant la saison, vieux relevé), la bande reste cachée.
     */
    let releveLu = null, detentionLue = null;
    const BASE = () => (typeof BASE_URL === 'string' ? BASE_URL : '');
    function lireJson(chemin) {
        return fetch(`${BASE()}${chemin}`).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
    }
    function joueursDuReleve() {
        const page = releveDeLaPage();
        if (page && Array.isArray(page.players) && page.players.length) return Promise.resolve(page.players);
        if (!releveLu) releveLu = lireJson('/current-stats').then(d => d.players || []).catch(() => { releveLu = null; return []; });
        return releveLu;
    }
    function lireDetention() {
        if (!detentionLue || Date.now() - detentionLue.le > 10 * 60 * 1000) {
            const lecture = lireJson('/players/detention').catch(() => { detentionLue = null; return null; });
            detentionLue = { lecture, le: Date.now() };
        }
        return detentionLue.lecture;
    }
    const virgule = n => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
    function casePool(valeur, libelle, lien) {
        return `<div${lien ? ` class="is-lien"${lien}` : ''}><strong>${valeur}</strong><span>${libelle}</span></div>`;
    }
    let tuilesPool = null;
    function poolTeteATete() {
        const data = window.FZPool && typeof FZPool.data === 'function' ? FZPool.data() : null;
        return Boolean(data && data.poolMode === 'head-to-head');
    }
    // Pool actif cumulatif (andy, 2026-12-22) : pas de FPts par match, de rang
    // au poste ni de % détenu sur la fiche ; ces chiffres servent au tête-à-tête.
    function poolCumulatif() {
        const data = window.FZPool && typeof FZPool.data === 'function' ? FZPool.data() : null;
        return Boolean(data && data.poolMode && data.poolMode !== 'head-to-head');
    }
    /*
     * Toucher une tuile du pool ouvre la liste complète (andy, 2026-12-21) :
     * la page Joueurs, filtrée sur son poste (ou les recrues pour son rang de
     * recrue), triée par FPts par match ou par % détenu, les meilleurs en haut.
     */
    const FILTRE_DU_GROUPE = { F: 'offensive', D: 'defensive', G: 'goalies' };
    const GROUPES_FICHE = { F: 'attaquants', D: 'défenseurs', G: 'gardiens' };
    function lienListe(filtre, tri, titre) {
        return ` data-liste="${filtre}|${tri}" role="link" tabindex="0" aria-label="${esc(titre)}"`;
    }
    function ouvrirListe(cible) {
        const [filtre, tri] = String(cible.dataset.liste || '').split('|');
        if (!filtre) return;
        if (typeof window.fzStatsAppliquer === 'function' && document.getElementById('playerTable')) {
            window.closeCareerModal();
            window.fzStatsAppliquer(filtre, tri);
            window.scrollTo({ top: 0 });
            return;
        }
        window.location.href = `stats.html?filtre=${encodeURIComponent(filtre)}&tri=${encodeURIComponent(tri)}`;
    }
    function brancherListes(boite) {
        if (!boite || boite.dataset.listes) return;
        boite.dataset.listes = '1';
        boite.addEventListener('click', e => {
            const cible = e.target.closest('[data-liste]');
            if (cible) ouvrirListe(cible);
        });
        boite.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const cible = e.target.closest('[data-liste]');
            if (!cible) return;
            e.preventDefault();
            ouvrirListe(cible);
        });
    }
    async function renderPool(playerId) {
        const boite = el('careerPool');
        tuilesPool = null;
        const D = window.FZDetention;
        boite.hidden = true;
        if (!D || poolCumulatif()) return;
        const joueurs = await joueursDuReleve();
        if (String(activeId) !== String(playerId) || poolCumulatif()) return;
        const rang = D.rangAuPoste(joueurs, playerId);
        if (!rang || rang.moyenne == null) return;
        const rangTexte = rang.rang ? `${rang.rang}<small>${rang.rang === 1 ? 'er' : 'e'}</small>` : '—';
        const rangLibelle = rang.rang ? `chez les ${rang.libelle}` : `min. ${rang.seuil} matchs`;
        const filtrePoste = FILTRE_DU_GROUPE[rang.groupe] || 'all';
        const filtreRang = rang.recrue && rang.groupe !== 'G' ? 'rookies' : filtrePoste;
        const lienRang = lienListe(filtreRang, 'fptsMoy', `Voir le classement des ${rang.libelle} aux FPts par match`);
        const lienFpts = lienListe(filtrePoste, 'fptsMoy', `Voir les ${GROUPES_FICHE[rang.groupe]} aux FPts par match`);
        const lienPct = lienListe(filtrePoste, 'detenu', `Voir les ${GROUPES_FICHE[rang.groupe]} par % détenu`);
        const titreRang = rang.rang ? `${rang.rang}${rang.rang === 1 ? 'er' : 'e'} sur ${rang.sur} ${rang.libelle}${rang.egalite ? ', à égalité' : ''} pour les FPts par match (au moins ${rang.seuil} matchs)` : '';
        // Pool tête-à-tête (andy, 2026-12-21) : ces chiffres remplacent les
        // tuiles Buts / Aides / Points de la saison : rang au poste, % détenu,
        // FPts par match (mis en avant). Pas de bande à part.
        if (poolTeteATete()) {
            const gp = Number((joueurs.find(p => String(p.playerId) === String(playerId)) || {}).fptsMatchs) || 0;
            const tuile = (valeur, libelle, pastille, principale, titre, lien) =>
                `<div class="cmh-season-tile${principale ? ' is-main' : ''}${lien ? ' is-lien' : ''}"${titre ? ` title="${esc(titre)}"` : ''}${lien || ''}><strong class="cmh-season-val">${valeur}</strong><span class="cmh-mini-lbl">${libelle}</span>${pastille ? `<span class="cmh-season-rank">${pastille}</span>` : ''}</div>`;
            const dessinerTuiles = pourcent => {
                const grille = el('careerSeasonHighlight').querySelector('.cmh-season-tiles');
                if (!grille) return;
                const pct = pourcent
                    ? tuile(`${pourcent.pct}<small>%</small>`, 'Détenu', pourcent.pools ? `${pourcent.pris}/${pourcent.pools} pools` : 'estimé', false,
                        pourcent.pools ? `Pris dans ${pourcent.pris} pool${pourcent.pris > 1 ? 's' : ''} sur ${pourcent.pools} · % ajusté selon son rang` : 'Estimé selon son rang', lienPct)
                    : `<div class="cmh-season-tile">${os('cm-sk-big')}<span class="cmh-mini-lbl">Détenu</span></div>`;
                const html = tuile(rang.rang ? `${rang.rang}<small>${rang.rang === 1 ? 'er' : 'e'}</small>` : '—',
                        rang.libelle.charAt(0).toUpperCase() + rang.libelle.slice(1),
                        rang.rang ? `sur ${rang.sur}` : `min. ${rang.seuil} matchs`, false, titreRang, lienRang)
                    + pct
                    + tuile(virgule(rang.moyenne), 'FPts par match', gp ? `${gp} PJ` : '', true, '', lienFpts);
                grille.innerHTML = html;
                grille.classList.add('is-pool');
                tuilesPool = { id: String(playerId), html };
                brancherListes(el('careerSeasonHighlight'));
            };
            dessinerTuiles(null);
            const resume = await lireDetention();
            if (String(activeId) !== String(playerId)) return;
            dessinerTuiles(D.pourcentageDetenu(joueurs, playerId, resume));
            return;
        }
        const dessiner = pourcent => {
            const note = !pourcent ? '' : pourcent.pools
                ? `${pourcent.pris ? `Pris dans ${pourcent.pris} pool${pourcent.pris > 1 ? 's' : ''} sur ${pourcent.pools}` : `Dans aucun des ${pourcent.pools} pools`} · % ajusté selon son rang`
                : 'Estimé selon son rang';
            boite.innerHTML = `<div class="cmh-career-sum is-three">`
                + casePool(virgule(rang.moyenne), 'FPts par match', lienFpts)
                + `<div class="is-lien"${titreRang ? ` title="${esc(titreRang)}"` : ''}${lienRang}><strong>${rangTexte}</strong><span>${rangLibelle}</span></div>`
                + (pourcent ? casePool(`${pourcent.pct}<small> %</small>`, 'détenu', lienPct) : `<div>${os('cm-sk-num')}<span>détenu</span></div>`)
                + '</div>'
                + (note ? `<p class="cmh-pool-note">${note}</p>` : '');
            boite.hidden = false;
            brancherListes(boite);
        };
        dessiner(null);
        const resume = await lireDetention();
        if (String(activeId) !== String(playerId)) return;
        dessiner(D.pourcentageDetenu(joueurs, playerId, resume));
    }

    /* La séquence de points (« 🔥 6 ») à côté de la position, comme dans Mon
       équipe : la même liste (/point-streaks), lue une fois par onglet. */
    function afficherSerie(playerId) {
        if (typeof window.fzSeriesPoints !== 'function') return;
        window.fzSeriesPoints().then(series => {
            if (!active || String(activeId) !== String(playerId)) return;
            serieActive = Number(series[playerId]) || 0;
            if (matchs.liste && matchs.id === String(playerId)) dessinerMatchs();
            const html = window.fzSerieHTML(series[playerId]);
            const ligne = el('careerPlayerPosition');
            if (html && ligne && !ligne.querySelector('.fz-serie')) ligne.insertAdjacentHTML('beforeend', html);
        });
    }

    /** Prénom en petit, nom en grand : « Connor » / « McDavid ». */
    function poserNom(nom) {
        const texte = String(nom || '').trim();
        const coupe = texte.indexOf(' ');
        const prenom = coupe > 0 ? texte.slice(0, coupe) : '';
        const famille = (prenom ? texte.slice(coupe + 1) : texte) || 'Fiche du joueur';
        el('careerFirstName').textContent = prenom;
        el('careerLastName').textContent = famille;
        el('careerPlayerName').classList.toggle('is-long', famille.length > 12);
    }

    function ageDe(dateNaissance) {
        const birth = new Date(dateNaissance + 'T12:00:00'), now = new Date();
        if (!dateNaissance || Number.isNaN(birth.getTime())) return null;
        let age = now.getFullYear() - birth.getFullYear();
        if (now.getMonth() < birth.getMonth() || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())) age--;
        return age;
    }

    /**
     * La ligne sous le nom : numéro, position, âge, taille, poids, drapeau
     * (plus de petit logo du club au début, andy 2026-12-22). Les points de séparation sont en CSS.
     */
    function poserMeta(data) {
        const meta = el('careerPlayerPosition');
        meta.replaceChildren();
        const ajouter = (texte, complet) => {
            const span = document.createElement('span');
            span.textContent = texte;
            if (complet) {
                span.setAttribute('aria-hidden', 'true');
                const lu = document.createElement('span');
                lu.className = 'cmh-sr';
                lu.textContent = complet;
                const groupe = document.createElement('span');
                groupe.append(span, lu);
                return meta.append(groupe);
            }
            meta.append(span);
        };
        const number = data.sweaterNumber ?? data.jerseyNumber;
        if (number != null) ajouter(`#${number}`, `Numéro ${number}`);
        const [abrev, role] = positions[data.position] || [data.position || '—', ''];
        ajouter(abrev, role || abrev);
        const age = ageDe(data.birthDate);
        if (age != null) ajouter(`${age} ans`);
        if (data.height) ajouter(data.height);
        if (data.weight) ajouter(`${data.weight} lb`);
        const pays = String(data.birthCountry || '').toUpperCase();
        if (/^[A-Z]{3}$/.test(pays)) meta.append(drapeau(pays));
    }

    const rang = n => `${n}${Number(n) === 1 ? 're' : 'e'}`;
    const nombre = n => Number(n || 0).toLocaleString('fr-CA').replace(/\s/g, '\u00A0');
    // Petits dessins de la Bio : un maillot qui porte le numéro, un fanion
    // (repêchage), un calendrier (saisons), une épingle (lieu sans drapeau).
    const pictos = {
        maillot: n => `<svg class="cmh-jersey" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3.2 3.8 5.3 1.6 10.6l3.2 1.5 1.1-2.2v10.8h12.2V9.9l1.1 2.2 3.2-1.5-2.2-5.3L16 3.2c-.9 1.3-2.4 2.1-4 2.1s-3.1-.8-4-2.1z" fill="currentColor"/>${n != null ? `<text x="12" y="16.4" text-anchor="middle">${esc(n)}</text>` : ''}</svg>`,
        fanion: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V3"/><path d="M5 4h13l-3.5 4.5L18 13H5"/></svg>',
        calendrier: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
        epingle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>'
    };
    /**
     * L'onglet Bio (andy) : les trois infos principales en tuiles (âge,
     * taille, poids, avec la date de naissance et le système métrique
     * dessous), puis quatre lignes à icône : le drapeau et le lieu de
     * naissance, le maillot (position, tir), le logo du club qui l'a
     * repêché, les saisons dans la LNH.
     */
    function renderBio(data) {
        const birth = new Date(data.birthDate + 'T12:00:00');
        const ok = data.birthDate && !Number.isNaN(birth.getTime());
        const age = ageDe(data.birthDate);
        const taille = /(\d+)\D+(\d+)/.exec(String(data.height || ''));
        const tuiles = [
            [age ?? '—', age != null ? 'ans' : 'Âge', ok ? birth.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' }) : '', 'playerBirthDate'],
            [data.height || '—', 'Taille', taille ? `${Math.round((Number(taille[1]) * 12 + Number(taille[2])) * 2.54)} cm` : ''],
            [data.weight || '—', data.weight ? 'livres' : 'Poids', data.weight ? `${Math.round(data.weight * .4536)} kg` : '']
        ];
        el('careerBioTiles').innerHTML = tuiles.map(([valeur, libelle, detail, id]) =>
            `<div class="cmh-bio-tile"><strong>${esc(valeur)}</strong><span class="cmh-mini-lbl">${libelle}</span>${detail ? `<em${id ? ` id="${id}"` : ''}>${esc(detail)}</em>` : ''}</div>`).join('');

        const lignes = [];
        const ligne = (picto, titre, detail, id) => {
            const li = document.createElement('li');
            li.innerHTML = `<span class="cmh-bio-ic"></span><span class="cmh-bio-txt"><strong${id ? ` id="${id}"` : ''}>${esc(titre)}</strong>${detail ? `<small>${esc(detail)}</small>` : ''}</span>`;
            const ic = li.firstChild;
            if (typeof picto === 'string') ic.innerHTML = picto; else ic.append(picto);
            lignes.push(li);
        };
        const code3 = String(data.birthCountry || '').toUpperCase();
        const code2 = pays2[code3];
        const pays = code2 ? nomPays(code2) : (data.birthCountry || '');
        const lieu = [data.birthCity, data.birthStateProvince].filter(Boolean).join(', ');
        if (lieu || pays) ligne(/^[A-Z]{3}$/.test(code3) ? drapeau(code3) : pictos.epingle, lieu || pays, lieu ? pays : '', 'playerBirthPlace');
        const [, role] = positions[data.position] || ['', data.position || ''];
        const number = data.sweaterNumber ?? data.jerseyNumber;
        const cote = { L: 'gauche', R: 'droite' }[data.shootsCatches];
        const jeu = [role, cote ? `${data.isGoalie ? 'attrape' : 'tire'} de la ${cote}` : ''].filter(Boolean).join(', ');
        if (jeu || number != null) ligne(pictos.maillot(number), jeu ? jeu.charAt(0).toUpperCase() + jeu.slice(1) : `Numéro ${number}`, jeu && number != null ? `Numéro ${number}` : '');
        const draft = data.draftInfo;
        if (draft) {
            const club = teams[draft.teamAbbrev] ? `<img src="teams/${draft.teamAbbrev}.png" alt="">` : pictos.fanion;
            const choix = draft.overallPick ? `${draft.overallPick === 1 ? '1er' : `${draft.overallPick}e`} au total` : `${draft.pickInRound === 1 ? '1er' : `${draft.pickInRound}e`} choix`;
            ligne(club, `Repêché ${choix} en ${draft.year}`, [draft.round ? `${rang(draft.round)} ronde` : '', teams[draft.teamAbbrev] || draft.teamAbbrev || ''].filter(Boolean).join(' · '), 'playerDraft');
        } else ligne(pictos.fanion, 'Jamais repêché', '', 'playerDraft');
        const saisons = saisonsLNH(data, 'regular');
        const total = saisons.reduce((n, s) => n + (data.isGoalie ? s.wins : s.points), 0);
        ligne(pictos.calendrier, saisons.length ? `${saisons.length} saison${saisons.length > 1 ? 's' : ''} dans la LNH` : 'Pas encore de match dans la LNH',
            saisons.length ? `Depuis ${saisons[0].season} · ${nombre(total)} ${data.isGoalie ? `victoire${total > 1 ? 's' : ''}` : `point${total > 1 ? 's' : ''}`}` : '');
        el('careerBio').replaceChildren(...lignes);
    }

    function renderProfile(data, playerId) {
        active = data;
        const code = teamCode(data.currentTeam), team = teams[code] || data.currentTeam || 'Sans équipe LNH';
        applyTeam(code);
        poserNom(data.playerName);
        poserMeta(data);
        if (!data.isGoalie) afficherSerie(playerId);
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
        renderBio(data);
        el('careerInjuryBanner').hidden = true;
        if (typeof renderInjuryBanner === 'function') renderInjuryBanner(data.playerName, code);
        if (typeof renderWatchBanner === 'function') renderWatchBanner(data.playerName, code);
        renderSeason(data, playerId);
        updateFavorite();
        el('careerPick').disabled = !canPick();
        el('careerPick').title = canPick() ? '' : 'Disponible pendant votre tour au repêchage, pour un joueur non sélectionné.';
    }

    /*
     * Carrière, dans l'Aperçu (piste « F », andy) : les totaux, un graphique
     * des points par saison (victoires pour un gardien) où l'on touche une
     * barre pour lire la saison, Saison / Séries, et le tableau complet de la
     * page (renderTableau, toutes les ligues) seulement si on le demande.
     */
    let renderTableau = null;
    /*
     * Le tableau complet n'est plus bâti pendant l'ouverture de la fiche :
     * fermé, on le prépare quand le navigateur n'a rien d'autre à faire
     * (requestIdleCallback), si bien que « Toutes les saisons » n'a plus
     * qu'à l'afficher. Ouvert, il se redessine tout de suite.
     */
    let tableauEnRetard = false, tableauPrevu = false;
    function dessinerTableau(meme) {
        if (!meme) {
            tableauEnRetard = true;
            if (!tableauPrevu) {
                tableauPrevu = true;
                const jeton = request;
                const prevoir = window.requestIdleCallback || (f => setTimeout(f, 200));
                prevoir(() => {
                    tableauPrevu = false;
                    if (jeton === request && tableauEnRetard && active) dessinerTableau(true);
                }, { timeout: 1500 });
            }
            return;
        }
        tableauEnRetard = false;
        (renderTableau || window.filterCareerStats)?.();
    }
    const carriere = { type: 'regular', choix: null };

    /** Les saisons LNH d'un type, une par année : un échange ne coupe pas la saison en deux. */
    function saisonsLNH(data, type) {
        const par = new Map();
        for (const s of (data && data.seasons) || []) {
            if (s.league !== 'NHL' || s.gameType !== type) continue;
            const r = par.get(s.season) || { season: s.season, clubs: [], gp: 0, goals: 0, assists: 0, points: 0, plusMinus: 0,
                wins: 0, losses: 0, otLosses: 0, shutouts: 0, arrets: 0, tirs: 0, moyPj: 0 };
            const code = teamCode(s.team);
            if (code && !r.clubs.includes(code)) r.clubs.push(code);
            for (const k of ['gp', 'goals', 'assists', 'points', 'plusMinus', 'wins', 'losses', 'otLosses', 'shutouts']) r[k] += s[k] || 0;
            if (s.savePct != null && s.shotsAgainst > 0) { r.arrets += s.savePct * s.shotsAgainst; r.tirs += s.shotsAgainst; }
            if (s.gaa && s.gp) r.moyPj += s.gaa * s.gp;
            par.set(s.season, r);
        }
        return [...par.values()].sort((a, b) => String(a.season).localeCompare(String(b.season)));
    }
    const pctArrets = r => (r.tirs ? (r.arrets / r.tirs).toFixed(3).replace(/^0/, '') : '—');
    const signe = n => (n > 0 ? `+${n}` : String(n));

    function dessinerCarriere() {
        const data = active;
        if (!data) return;
        const gardien = Boolean(data.isGoalie);
        const rows = saisonsLNH(data, carriere.type);
        el('careerKinds').hidden = !saisonsLNH(data, 'playoffs').length;
        for (const bouton of el('careerKinds').querySelectorAll('button')) bouton.setAttribute('aria-pressed', String(bouton.dataset.kind === carriere.type));
        const vide = !rows.length;
        for (const id of ['careerChart', 'careerAxis', 'careerRead']) el(id).hidden = vide;
        el('careerEmpty').hidden = !vide;
        if (vide) {
            el('careerEmpty').textContent = carriere.type === 'playoffs' ? 'Aucun match de séries dans la LNH.' : 'Pas encore de match dans la LNH.';
            return;
        }
        const valeur = r => (gardien ? r.wins : r.points);
        const courante0 = carriere.type === 'regular' ? rows.findIndex(r => r.season === saisonCourante) : -1;
        const rythme = courante0 >= 0 ? rythmeSaison(rows[courante0], valeur(rows[courante0]), data) : null;
        const max = Math.max(1, ...rows.map(valeur), rythme || 0);
        let record = 0;
        rows.forEach((r, i) => { if (valeur(r) >= valeur(rows[record])) record = i; });
        const courante = carriere.type === 'regular' ? rows.findIndex(r => r.season === saisonCourante) : -1;
        if (carriere.choix == null || carriere.choix >= rows.length) carriere.choix = courante >= 0 ? courante : rows.length - 1;
        const choix = carriere.choix;

        const unite = gardien ? 'victoires' : 'points';
        el('careerChart').innerHTML = rows.map((r, i) => {
            const classes = ['cmh-bar', i === record ? 'is-best' : '', i === courante ? 'is-current' : ''].filter(Boolean).join(' ');
            // Saison en cours : la part qui reste à faire à ce rythme, en pointillé au-dessus.
            const fantome = i === courante && rythme && valeur(r) > 0
                ? `<span class="cmh-pace" style="height:${Math.round((rythme - valeur(r)) / valeur(r) * 100)}%"><b>~${rythme}</b></span>` : '';
            const libelle = `${esc(r.season)} : ${valeur(r)} ${unite}${fantome ? `, rythme de ${rythme} ${unite}` : ''}`;
            return `<button type="button" class="${classes}${fantome ? ' has-pace' : ''}" data-i="${i}" data-v="${valeur(r)}" style="--h:${Math.max(4, Math.round(valeur(r) / max * 100))}%" aria-pressed="${i === choix}" tabindex="${i === choix ? 0 : -1}" aria-label="${libelle}">${fantome}</button>`;
        }).join('');
        el('careerAxis').innerHTML = rows.map(r => `<span>${esc(String(r.season).slice(2, 4))}</span>`).join('');

        const r = rows[choix];
        const logos = r.clubs.slice(-2).map(code => `<img src="teams/${code}.png" alt="${esc(teams[code] || code)}" title="${esc(teams[code] || code)}">`).join('');
        const etiquette = choix === courante ? 'en cours' : choix === record && rows.length > 1 ? 'record' : '';
        const detail = gardien
            ? `${r.gp} PJ · ${r.wins}-${r.losses}-${r.otLosses} · ${pctArrets(r)}${r.gp && r.moyPj ? ` · ${(r.moyPj / r.gp).toFixed(2)} moy.` : ''}`
            : `${r.gp} PJ · ${r.goals} B · ${r.assists} A · ${signe(r.plusMinus)}`;
        // À ce rythme : le total d'une saison de 82 matchs, et le record à battre.
        let pace = '';
        if (choix === courante && rythme) {
            const autres = rows.filter((_, i) => i !== courante).map(valeur);
            const recordAvant = autres.length ? Math.max(...autres) : 0;
            const verdict = !recordAvant ? '' : rythme > recordAvant ? ` · battrait son record (${recordAvant})`
                : rythme === recordAvant ? ` · égalerait son record (${recordAvant})` : ` · record : ${recordAvant}`;
            pace = `<span class="cmh-read-pace">À ce rythme : <b>~${rythme} ${gardien ? 'victoires' : 'points'}</b>${verdict}</span>`;
        }
        el('careerRead').innerHTML = `<span class="cmh-read-logos">${logos}</span><span class="cmh-read-s"><strong>${esc(r.season)}</strong>${etiquette ? `<em>${etiquette}</em>` : ''}<small>${detail}</small></span><span class="cmh-read-v"><strong>${valeur(r)}</strong><small>${gardien ? 'V' : 'PTS'}</small></span>${pace}`;
    }

    /**
     * Le total de la saison en cours s'il garde son rythme : ses points (ou
     * victoires) par match de son club × 82. Le club et ses matchs joués
     * viennent du relevé de la page (le plus de matchs joués d'un joueur du
     * club) ; à défaut, ses propres matchs. Rien avant 5 matchs ni après le
     * 82e.
     */
    function rythmeSaison(r, v, data) {
        if (!r || !(r.gp >= 5)) return null;
        const joueurs = (releveDeLaPage() || {}).players || [];
        const lui = joueurs.find(p => String(p.playerId) === String(activeId));
        const club = String((lui && lui.teamAbbrev) || teamCode(data.currentTeam) || '').split(',').pop().trim();
        const duClub = club ? joueurs.filter(p => String(p.teamAbbrev || '').split(',').pop().trim() === club)
            .reduce((m, p) => Math.max(m, Number(p.gamesPlayed) || 0), 0) : 0;
        const matchsClub = Math.max(duClub, r.gp);
        if (matchsClub >= 82) return null;
        const total = Math.round(v / matchsClub * 82);
        return total > v ? total : null;
    }

    function choisirSaison(i, focus) {
        carriere.choix = i;
        dessinerCarriere();
        if (focus) el('careerChart').querySelector(`[data-i="${i}"]`)?.focus();
    }

    /** Saison / Séries : le graphique et le tableau complet suivent ensemble. */
    function choisirType(type) {
        if (type === carriere.type) return;
        carriere.type = type;
        carriere.choix = null;
        el('gameTypeFilter').value = type;
        dessinerTableau();
        dessinerCarriere();
    }

    // Le tableau de toutes les saisons est toujours ouvert (andy, 2026-12-21) ;
    // il se dessine quand le navigateur souffle (dessinerTableau).
    function ouvrirTableau() {
        if (tableauEnRetard && active) dessinerTableau(true);
    }

    /*
     * Onglet Matchs : les 10 derniers matchs de la saison (/player-gamelog,
     * partagé par toutes les pages), lus à la première visite de l'onglet.
     * Le total récent en haut, puis un match par ligne ; « Toute la saison »
     * déplie le reste.
     */
    const matchs = { id: null, liste: null, gardien: false, erreur: false, tout: false, lecture: null };
    function oublierMatchs() {
        Object.assign(matchs, { id: null, liste: null, gardien: false, erreur: false, tout: false, lecture: null });
        el('careerGames').replaceChildren();
    }

    async function chargerMatchs() {
        const playerId = activeId;
        if (playerId == null) return;
        if (matchs.id === String(playerId) && (matchs.liste || matchs.lecture)) return;
        Object.assign(matchs, { id: String(playerId), liste: null, erreur: false, tout: false });
        el('careerGames').innerHTML = squeletteMatchs();
        el('careerGames').setAttribute('aria-busy', 'true');
        const lecture = fetch(`${typeof BASE_URL === 'string' ? BASE_URL : ''}/player-gamelog/${playerId}`)
            .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); });
        matchs.lecture = lecture;
        try {
            const data = await lecture;
            if (matchs.lecture !== lecture) return;
            matchs.liste = data.gameLog || [];
            matchs.gardien = Boolean(data.playerInfo ? data.playerInfo.isGoalie : active?.isGoalie);
        } catch (error) {
            if (matchs.lecture !== lecture) return;
            console.error('Historique de match :', error);
            matchs.erreur = true;
        }
        matchs.lecture = null;
        el('careerGames').removeAttribute('aria-busy');
        dessinerMatchs();
    }

    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
    // game_date est une DATE : le serveur la sérialise à minuit UTC. new Date()
    // la ramenait à la veille dans l'Est ; on lit le jour tel qu'il est écrit.
    const jourMatch = value => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || '')); return m ? [Number(m[3]), MOIS[Number(m[2]) - 1]] : ['—', '']; };
    const minutes = toi => { const m = /^(\d+):(\d{2})$/.exec(String(toi || '')); return m ? Number(m[1]) + Number(m[2]) / 60 : 0; };

    function ligneMatch(g, gardien) {
        const [jour, mois] = jourMatch(g.gameDate);
        const adv = String(g.opponentAbbrev || '');
        const logo = teams[adv] ? `<img src="teams/${adv}.png" alt="" loading="lazy">` : '';
        const toi = g.toi && g.toi !== '0:00' ? `${esc(g.toi)} de jeu` : '';
        let detail, droite, vide = false;
        if (gardien) {
            const sa = g.shotsAgainst || 0, ga = g.goalsAgainst || 0, sv = g.saves || (sa ? sa - ga : 0);
            const decision = { W: 'Victoire', L: 'Défaite', O: 'Défaite en prol.', OT: 'Défaite en prol.' }[g.decision] || '';
            // 60 minutes, c'est le match au complet : on ne l'écrit que s'il a été relevé.
            detail = [decision, minutes(g.toi) && minutes(g.toi) < 58 ? toi : ''].filter(Boolean).join(' · ');
            droite = `<strong>${sa ? (sv / sa).toFixed(3).replace(/^0/, '') : '—'}</strong><small>${sv} arrêt${sv > 1 ? 's' : ''} sur ${sa}</small>`;
        } else {
            const pts = g.points ?? ((g.goals || 0) + (g.assists || 0));
            vide = !pts;
            const an = g.powerPlayPoints ? `${g.powerPlayPoints} en AN` : '';
            detail = [toi, `${g.shots || 0} tir${(g.shots || 0) > 1 ? 's' : ''}`, an].filter(Boolean).join(' · ');
            droite = `<strong>${pts}<span>PTS</span></strong><small>${g.goals || 0} B · ${g.assists || 0} A · ${signe(g.plusMinus || 0)}</small>`;
        }
        return `<li class="cmh-game${vide ? ' is-zero' : ''}"><span class="cmh-game-date"><strong>${jour}</strong><small>${mois}</small></span>`
            + `<span class="cmh-game-opp">${logo}<span>${g.homeRoadFlag === 'H' ? 'vs' : '@'} ${esc(adv)}<small>${detail}</small></span></span>`
            + `<span class="cmh-game-pts">${droite}</span></li>`;
    }

    function dessinerMatchs() {
        const boite = el('careerGames');
        if (matchs.erreur) { boite.innerHTML = '<p class="no-stats-message" role="alert">Impossible de charger les matchs du joueur. Veuillez réessayer.</p>'; return; }
        const liste = matchs.liste;
        if (!liste) return;
        if (!liste.length) { boite.innerHTML = '<p class="no-stats-message">Aucun match joué cette saison.</p>'; return; }
        const gardien = matchs.gardien, dix = liste.slice(0, 10);
        const somme = k => dix.reduce((n, g) => n + (Number(g[k]) || 0), 0);
        let cases;
        if (gardien) {
            const fiche = ['W', 'L', 'O'].map(d => dix.filter(g => g.decision === d || (d === 'O' && g.decision === 'OT')).length).join('-');
            const sa = somme('shotsAgainst'), ga = somme('goalsAgainst'), mins = dix.reduce((n, g) => n + minutes(g.toi), 0);
            cases = [[fiche, 'V-D-DP'], [sa ? ((sa - ga) / sa).toFixed(3).replace(/^0/, '') : '—', '% arr.'], [mins ? (ga * 60 / mins).toFixed(2) : '—', 'Moy.'], [somme('shutouts'), 'BL']];
        } else {
            const buts = somme('goals'), aides = somme('assists');
            cases = [[buts, 'B'], [aides, 'A'], [somme('points') || buts + aides, 'PTS'], [`${dix.filter(g => (g.points ?? (g.goals || 0) + (g.assists || 0)) > 0).length}/${dix.length}`, 'avec un point']];
        }
        const serie = !gardien && typeof window.fzSerieHTML === 'function' ? window.fzSerieHTML(serieActive) : '';
        const titre = dix.length === 1 ? 'Dernier match' : `${dix.length} derniers matchs`;
        const montres = matchs.tout ? liste : dix;
        boite.innerHTML = `<div class="cmh-games-head"><h3 class="cmh-section-title">${titre}</h3>${serie}</div>`
            + `<div class="cmh-career-sum is-four">${cases.map(([v, l]) => `<div><strong>${v}</strong><span>${l}</span></div>`).join('')}</div>`
            + `<ol class="cmh-games">${montres.map(g => ligneMatch(g, gardien)).join('')}</ol>`
            + (liste.length > 10 ? `<button type="button" class="cmh-more" id="careerGamesMore" aria-expanded="${matchs.tout}"><span>${matchs.tout ? 'Seulement les 10 derniers' : `Toute la saison (${liste.length} matchs)`}</span><i aria-hidden="true"></i></button>` : '');
    }

    function squeletteMatchs() {
        const rangee = `<li class="cmh-game">${os('cm-sk-day')}<span class="cmh-game-opp">${os('cm-sk-logo')}${os('cm-sk-val', '7em')}</span>${os('cm-sk-num')}</li>`;
        return `<div class="cmh-games-head">${os('cm-sk-season')}</div><div class="cmh-career-sum is-four" aria-hidden="true">${Array.from({ length: 4 }, () => `<div>${os('cm-sk-num')}</div>`).join('')}</div>`
            + `<ol class="cmh-games" aria-hidden="true">${rangee.repeat(5)}</ol>`;
    }

    /**
     * La fiche telle qu'elle s'affichera, des os à la place des données, le
     * temps que /player-career réponde. Le nom est déjà connu ; les libellés
     * (Taille / Poids, Né le…), les boutons et les filtres sont les vrais,
     * désactivés jusqu'à la fiche. renderProfile() remplace chaque os par sa
     * valeur, au même endroit : rien ne bouge à l'arrivée. Os et reflet :
     * fzSquelette.css ; mesures : career-modal.css (.is-loading).
     */
    const CONTROLES = ['careerFavorite', 'careerPick', 'careerKindRegular', 'careerKindPlayoffs', 'leagueFilter', 'gameTypeFilter'];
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
        el('careerPlayerPosition').innerHTML = os('cm-sk-meta');
        const photo = el('playerHeadshotContainer');
        photo.classList.remove('has-photo');
        photo.innerHTML = `<div class="cm-sk-photo">${os('cm-sk-head')}${os('cm-sk-shoulders')}</div>`;
        el('careerBioTiles').innerHTML = ['ans', 'Taille', 'livres'].map(libelle =>
            `<div class="cmh-bio-tile">${os('cm-sk-num is-big')}<span class="cmh-mini-lbl">${libelle}</span>${os('cm-sk-mini')}</div>`).join('');
        el('careerBio').innerHTML = [9, 11, 12, 10].map(largeur =>
            `<li><span class="cmh-bio-ic">${os('cm-sk-ic')}</span><span class="cmh-bio-txt">${os('cm-sk-val', `${largeur}em`)}${os('cm-sk-mini')}</span></li>`).join('');
        // Carrière : les totaux et le graphique en os, aux mêmes places.
        el('careerCareer').hidden = false;
        el('careerMore').hidden = false;
        el('careerKinds').hidden = false;
        el('careerEmpty').hidden = true;
        for (const id of ['careerChart', 'careerAxis', 'careerRead']) el(id).hidden = false;
        el('careerChart').innerHTML = [38, 55, 62, 48, 70, 84, 66, 92, 74, 40].map(h => `<span class="fz-bone cmh-bar" style="--h:${h}%"></span>`).join('');
        el('careerAxis').replaceChildren();
        el('careerRead').innerHTML = `<span class="cmh-read-s">${os('cm-sk-val', '5em')}${os('cm-sk-mini is-long')}</span>${os('cm-sk-num')}`;
        el('careerGames').innerHTML = squeletteMatchs();
        el('careerSeasonHighlight').innerHTML =
            `<div class="cmh-season-head">${os('cm-sk-season')}${os('cm-sk-mini is-long')}</div><div class="cmh-season-tiles">`
            + Array.from({ length: 3 }, () =>
                `<div class="cmh-season-tile">${os('cm-sk-big')}${os('cm-sk-mini')}${os('cm-sk-mini is-rank')}</div>`).join('') + '</div>';
        el('careerInjuryBanner').hidden = true;
        el('careerStatsTable').innerHTML = tableauSquelette();
        CONTROLES.forEach(id => { el(id).disabled = true; });
        el('careerModalHeader').hidden = false;
        el('careerSeasonHighlight').hidden = false;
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
        renderTableau = adapter.renderStats;
        if (modal.style.display !== 'block') { previousFocus = document.activeElement; previousOverflow = document.body.style.overflow; }
        active = null; activeId = null; saisonCourante = ''; serieActive = 0; tableauEnRetard = false; tableauPrevu = false;
        oublierMatchs();
        carriere.type = 'regular'; carriere.choix = null;
        modal.style.display = 'block'; document.body.style.overflow = 'hidden';
        el('careerScroll').scrollTop = 0;
        el('careerTabs').hidden = false;
        el('careerError').hidden = true;
        montrerOnglet('careerTabOv');
        applyTeam('');
        poserNom(playerName);
        el('careerWatchBanner').hidden = true;
        el('careerOwner').hidden = true;
        el('careerPool').hidden = true;
        el('careerActions').hidden = repechageTermine();
        el('leagueFilter').value = 'nhl'; el('gameTypeFilter').value = 'regular';
        poserSquelette(playerName);
        modal.querySelector('.close-modal').focus();
        try {
            const data = await fzChargerCarriere(playerId, typeof BASE_URL === 'string' ? BASE_URL : '');
            if (token !== request) return;
            adapter.onData(data);
            activeId = playerId;
            renderProfile(data, playerId);
            renderPool(playerId);
            renderOwner([playerName, data.playerName]);
            retirerSquelette();
            dessinerCarriere();
            // Un espoir sans match dans la LNH : le tableau s'ouvre sur ses
            // autres ligues.
            if (!saisonsLNH(data, 'regular').length) { el('leagueFilter').value = 'all'; ouvrirTableau(); }
            suivreDirect();
            dessinerTableau();
            if (!el('careerPanelGames').hidden) chargerMatchs();
        } catch (error) {
            if (token !== request) return;
            retirerSquelette();
            el('careerModalHeader').hidden = true; el('careerSeasonHighlight').hidden = true; el('careerCareer').hidden = true; el('careerMore').hidden = true;
            el('careerPlayerPosition').replaceChildren();
            el('playerHeadshotContainer').replaceChildren();
            // Rien à montrer dans Matchs ni dans Bio : la fiche reste sur
            // Aperçu, sans onglets, avec le message.
            montrerOnglet('careerTabOv');
            el('careerTabs').hidden = true;
            el('careerError').textContent = error.fzMessage || 'Impossible d’afficher la fiche du joueur. Veuillez réessayer.';
            el('careerError').hidden = false;
            el('careerStatsTable').replaceChildren();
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
