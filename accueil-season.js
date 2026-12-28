/* ============================================================
   ACCUEIL DE SAISON — maquette « V19 »
   ------------------------------------------------------------
   Au téléphone, de haut en bas : ma position (ou mon duel, en tête-à-tête),
   les tuiles Mon équipe et Échanges, mes vedettes ce soir et mes autres
   joueurs, l'offre d'échange qui attend ma réponse, les matchs, le classement
   autour de moi, les meilleurs joueurs, les trios des 32 clubs, puis Créer et
   Rejoindre.

   Au bureau, le classement monte à côté de ma position et l'offre devient une
   rangée mince au-dessus des vedettes (accueil-season.css). Les deux thèmes
   passent par les mêmes jetons --s-*. L'activité de la ligue vit dans Récents,
   les meneurs de la saison dans Joueurs.

   Données : rien de neuf côté serveur. Le rang et le total viennent du
   pool (buildTeamScores), la soirée de /tonight-boxscores et du calendrier
   du jour (calData), le direct des matchs du bandeau d'histoires
   (storySlides, accueil.js), les meilleurs joueurs de /hot-players-lastNdays,
   les offres de userData.pendingTrades (accueil.js).
   ============================================================ */
function fzsReset() {
    fzdRestoreCalendar();
    document.getElementById('fzSeasonHome')?.remove();
    document.getElementById('fzDashSection')?.classList.remove('is-season');
    document.body.classList.remove('fz-season-page');
    clearTimeout(fzsDepartMinuteur);
    fzsDepartMinuteur = null;
    clearInterval(fzsTicMinuteur);
    fzsTicMinuteur = null;
    fzsFermerZone(false);
}

const fzsOrdinal = n => `${n}${n === 1 ? 're' : 'e'}`;
const fzsPts = n => Number(n || 0).toLocaleString('fr-CA', { maximumFractionDigits: 1 });
const fzsPluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/** Les pictogrammes des en-têtes : un trait, la couleur du texte d'accent. */
const FZS_ICONES = {
    trios: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M9.5 4v16M14.5 10v10"/>',
    chandail: '<path d="M8 4 3 7l2 5 2-1v9h10v-9l2 1 2-5-5-3c-1 1.6-2.4 2.3-4 2.3S9 5.6 8 4Z"/>',
    echange: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    bas: '<path d="m6 9 6 6 6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    entrer: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M3 12h11M10 8l4 4-4 4"/>'
};
function fzsIcone(nom, taille = 22) {
    return `<svg class="fzs-ico" width="${taille}" height="${taille}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${FZS_ICONES[nom] || ''}</svg>`;
}

const fzsPastille = texte => `<span class="fzs-chip">${texte}</span>`;
/** Le lien pleine largeur qui ferme une section. */
const fzsPied = (href, libelle) => `<a class="fzs-foot" href="${escapeHTML(href)}">${libelle}</a>`;

/* ---- Têtes et cartes des sections ----
   Chaque section : un titre à même la page, un lien ou un choix à droite, et
   une carte dessous. Le corps se replie avec « Voir les N autres ». */
function fzsEntete(titre, id, droite = '') {
    return `<header class="fzs-tete"><h2 id="${id}">${titre}</h2>${droite}</header>`;
}
const fzsLien = (href, libelle) => `<a class="fzs-lien" href="${escapeHTML(href)}">${libelle}${fzsIcone('chevron', 15)}</a>`;

/** Le bouton qui ouvre ou replie une liste ; `ou` : l'écran où il paraît (is-tel, is-pc). */
function fzsPlierHTML(cle, ouvert, caches, ou) {
    const libelle = ouvert ? 'Réduire la liste' : caches > 1 ? `Voir les ${caches} autres` : 'Voir le dernier';
    return `<button type="button" class="fzs-plier ${ou}${ouvert ? ' is-ouvert' : ''}" data-fzs-plier="${cle}" aria-expanded="${ouvert}">${libelle}${fzsIcone('bas', 15)}</button>`;
}

/** « +12,4 » : la décimale en petit, pour que l'entier se lise d'abord. */
const fzsDecimale = texte => escapeHTML(texte).replace(/(,\d+)$/, '<small>$1</small>');

/** « 19 h », « 22 h 30 » : l'heure sans ses zéros. */
const fzsHeure = iso => gameTimeLabel(iso).replace(/(\s?h)\s?00$/, '$1');

/** « C », « AG », « AD », « D », « G » : la position telle que le site l'écrit. */
function fzsPosition(pos) {
    return { L: 'AG', R: 'AD', LW: 'AG', RW: 'AD', F: 'A' }[pos] || pos || '';
}

/** Une clé de nom qui ignore accents, casse et ponctuation. */
function fzsCle(nom) {
    return String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/* ---- Ma position ----
   Le rang et le total vivent avec les points du soir (pointsDirect.js) :
   un but d'un de mes joueurs les fait bouger sur place (fzsActualiserRang).
   Le mouvement du jour vient des instantanés du matin (/pool-rank-movement). */
let fzsRangContexte = null;
function fzsHeroHTML(activeName, movement) {
    const pool = (userData.userPools || []).find(p => p.name === activeName);
    const scores = pool ? buildTeamScores(pool) : [];
    const claimed = scores.filter(t => t.memberCount > 0);
    const ranking = claimed.length ? claimed : scores;
    const rank = ranking.findIndex(t => t.isCurrentUser);
    const mine = ranking[rank];
    const change = movement?.teams?.find(t => t.teamName === FZPool.team().name);
    // Le rang « maintenant » du serveur ignore les points du soir : dès
    // qu'il y en a dans ce pool, c'est le rang affiché qui fait foi.
    const soir = ranking.some(t => t.live);
    const rangActuel = soir && rank >= 0 ? rank + 1 : change?.rankNow;
    const delta = movement?.hasSnapshot && change?.rankToday != null && rangActuel != null ? change.rankToday - rangActuel : null;
    // La pastille s'allume quand elle vient de monter — pas à chaque redessin.
    const avant = fzsRangContexte && fzsRangContexte.activeName === activeName ? fzsRangContexte.live : null;
    const soirMoi = (mine && mine.live) || 0;
    fzsRangContexte = { activeName, movement, live: soirMoi };
    const neuf = avant !== null && soirMoi > avant ? ' is-new' : '';
    const ecart = Math.abs(delta || 0);
    const rang = rank + 1;
    const equipe = (mine && mine.teamName) || FZPool.team().name || '';
    const fond = fzsFondRang(fzsClubEquipe(equipe));
    const total = mine ? Number(mine.score).toLocaleString('fr-CA') : '';
    const meta = [
        soirMoi ? `<span class="fzs-hero-live${neuf}"><i></i>+${fzsPts(soirMoi)} ce soir</span>` : '',
        delta ? `<span class="fzs-hero-move ${delta > 0 ? 'is-up' : 'is-down'}" title="Depuis ce matin">${delta > 0 ? '▲' : '▼'} ${fzsPluriel(ecart, 'place')}</span>` : ''
    ].join('');
    const lu = rank < 0 ? 'Voir le classement' : [
        `${activeName} : ${rang}${rang === 1 ? 'er' : 'e'} sur ${ranking.length}, ${fzsPts(mine.score)} points`,
        soirMoi ? `+${fzsPts(soirMoi)} ce soir` : '', 'Voir le classement'
    ].filter(Boolean).join('. ');
    return `<a class="fzs-hero fzs-rang${total.length > 5 ? ' is-tres-long' : total.length > 4 ? ' is-long' : ''}" style="--hero-t0:${fond.t0};--hero-em2:${fond.em2};--hero-em:${fond.em}" href="classement.html?pool=${encodeURIComponent(activeName)}" aria-label="${escapeHTML(lu)}">
            <span class="fzs-rang-art" aria-hidden="true">${fond.logo ? `<svg width="0" height="0">${filtreLogoGrave('fzsGrave')}</svg><img class="fzs-rang-grave" src="${escapeHTML(fond.grave)}" alt="" onerror="this.remove()">` : ''}<i></i>${fond.logo ? `<img class="fzs-rang-logo" src="${escapeHTML(fond.logo)}" alt="" onerror="this.remove()">` : ''}</span>
            <span class="fzs-hero-pool">${escapeHTML(equipe || activeName)}</span>
            ${mine ? `<span class="fzs-rang-ligne">
                <span class="fzs-hero-rank${rang <= 3 ? ` is-${['or', 'argent', 'bronze'][rang - 1]}` : ''}"><b>${rang}<sup>${rang === 1 ? 'er' : 'e'}</sup></b><small>sur ${ranking.length}</small></span>
                <span class="fzs-hero-pts"><b>${total}</b><small>${Number(mine.score) >= 2 ? 'points' : 'point'}</small></span>
            </span>` : '<strong class="fzs-hero-vide">Classement à venir</strong>'}
            <span class="fzs-rang-pied">
                <span class="fzs-hero-meta">${meta}</span>
                <span class="fzs-rang-go">Classement${fzsIcone('chevron', 16)}</span>
            </span>
        </a>`;
}

/**
 * Le fond de la carte du rang : celui du haut de la fiche joueur, « Logo
 * gravé », aux couleurs du club repêché par l'équipe. Le grand logo creusé
 * part du PNG d'origine, le vrai logo est posé dessus. Sans club repêché, les
 * mêmes tons tirés du rouge de la marque, sans logo.
 */
function fzsFondRang(club) {
    if (!club) return { ...tonsLogoGrave('#B3261E', '#FFFFFF'), grave: null, logo: null };
    const logo = teamBannerTokens(club).crest;
    return { ...tonsLogoGrave(...getTeamColors(club)), grave: logo && `teams/${club}.png`, logo };
}

/* ---- Mon équipe et Échanges ----
   Les deux gestes les plus courants, sous la carte du rang (ou du duel) :
   mon alignement, avec qui joue ce soir, et les offres qui m'attendent.
   Discrètes : une icône et l'info courte en haut, le nom en bas. La phrase
   complète (qui attend une réponse) est dite aux lecteurs d'écran. */
function fzsTuilesHTML(tonight, activeName) {
    const { ceSoir } = fzsLignesJoueurs(tonight);
    const statut = fzsStatutEquipe(ceSoir, activeRosterNames().length, fzsBlessesARemplacer(ceSoir));
    const offres = fzsMesOffres(activeName);
    const equipes = [...new Set(offres.map(t => t.fromTeam).filter(Boolean))];
    const attend = !offres.length ? 'Aucune offre'
        : equipes.length > 1 ? `${equipes.length} équipes attendent` : `${equipes[0] || 'Une équipe'} attend`;
    const hrefOffre = offres.length ? `trade.html?trade=${encodeURIComponent(offres[0].id)}` : 'trade.html';
    return `<nav class="fzs-tuiles" aria-label="Mon équipe et échanges">
            ${fzsTuileHTML('chandail', 'Mon équipe', statut, fzdMonEffectifHref(activeName, FZPool.team().name))}
            ${fzsTuileHTML('echange', 'Échanges', { texte: attend, court: offres.length ? fzsPluriel(offres.length, 'offre') : 'Aucune offre', alerte: offres.length > 0 }, hrefOffre)}
        </nav>`;
}

function fzsTuileHTML(icone, nom, { texte, court, alerte }, href) {
    return `<a class="fzs-tuile" href="${escapeHTML(href)}" aria-label="${escapeHTML(`${nom} : ${texte}`)}">
                <span class="fzs-tuile-haut">${fzsIcone(icone, 20)}<span class="fzs-tuile-info${alerte ? ' is-alerte' : ''}">${court}</span></span>
                <strong>${nom}</strong>
            </a>`;
}

/** Ce qui demande un geste d'abord, sinon qui joue ce soir : la phrase, et sa forme courte pour la tuile. */
function fzsStatutEquipe(ceSoir, effectif, blesses) {
    if (blesses) return { texte: `${fzsPluriel(blesses, 'blessé')} à remplacer`, court: fzsPluriel(blesses, 'blessé'), alerte: true };
    const jouent = ceSoir.filter(l => !l.absent);
    if (!jouent.length) return { texte: 'Personne ce soir', court: 'Aucun ce soir' };
    const n = jouent.length;
    if (jouent.every(l => l.rang === 2)) {
        const quand = n > 1 ? 'ont joué' : 'a joué';
        return { texte: `${n} sur ${effectif} ${quand}`, court: `${n} ${quand}` };
    }
    return { texte: `${n} sur ${effectif} ce soir`, court: `${n} ${n > 1 ? 'jouent' : 'joue'}` };
}

/**
 * En tête-à-tête : mes partants blessés dont le match est à venir, quand un
 * remplaçant de la même catégorie, en santé, joue lui aussi plus tard. Sans
 * remplaçant, il n'y a pas de geste à faire : rien n'est signalé.
 */
function fzsBlessesARemplacer(ceSoir) {
    if (!fzdPoolH2H()) return 0;
    const td = (FZPool.team() || {}).data || {};
    const categorie = nom => ['offensive', 'defensive', 'goalie', 'rookie'].find(c => (td[c] || []).includes(nom));
    const banc = (td.bench || []).map(b => (typeof b === 'string' ? { nom: b } : b)).filter(Boolean);
    const prets = fzsJoueursAvantMatch(banc.map(b => b.nom)).filter(a => !fzsAbsence(a.name, a.info.teamAbbrev)).map(a => a.name);
    const libres = banc.filter(b => prets.includes(b.nom));
    return ceSoir.filter(l => l.avenir && l.absent)
        .filter(l => libres.some(b => !b.categorie || b.categorie === categorie(l.nom))).length;
}

/* ---- Redessiner sans rien perdre ----
   La soirée se relit toutes les 30 s. Un bloc dont rien n'a changé reste en
   place ; sinon, le nouveau prend le focus que l'ancien portait. */
const fzsDernierHTML = new WeakMap();
function fzsRemplacer(bloc, html) {
    if (!bloc || fzsDernierHTML.get(bloc) === html) return bloc;
    const moule = document.createElement('template');
    moule.innerHTML = html.trim();
    const neuf = moule.content.firstElementChild;
    const actif = bloc.contains(document.activeElement) ? document.activeElement : null;
    const cle = actif && ['data-fzs-joueur', 'data-id', 'data-fzs-jour', 'data-fzs-plier', 'href'].find(a => actif.hasAttribute(a));
    bloc.replaceWith(neuf);
    fzsDernierHTML.set(neuf, html);
    if (actif) {
        const meme = actif === bloc ? neuf : cle && neuf.querySelector(`[${cle}="${CSS.escape(actif.getAttribute(cle))}"]`);
        if (meme) meme.focus({ preventScroll: true });
    }
    return neuf;
}

function fzsActualiserRang() {
    const bloc = document.querySelector('#fzSeasonHome .fzs-hero');
    if (!bloc || !fzsRangContexte) return;
    fzsActualiserRangs();
    // Tête-à-tête : la carte Versus prend les points du soir sur place, et
    // relit la semaine au plus toutes les trois minutes.
    if (fzsRangContexte.h2h) {
        fzsRedessinerVersus(fzsRangContexte.activeName);
        if (Date.now() - fzsVersusLu.at > FZS_VS_FRAIS_MS) fzsChargerVersus(fzsRangContexte.activeName);
        return;
    }
    fzsRemplacer(bloc, fzsHeroHTML(fzsRangContexte.activeName, fzsRangContexte.movement));
}

/* ---- Matchs ----
   Une rangée par match, ceux qui me rapportent en tête : les deux clubs et
   leur pointage, où en est le match et les points de mes joueurs. Toucher une
   rangée ouvre la « Zone de match » (fzsOuvrirZone) : pointage, tirs,
   avantage numérique et buts, lus sur /game/:id/boxscore, et le lien vers
   match.html.

   Le calendrier du jour donne tous les matchs, finis compris ; les feuilles
   du soir et le direct du bandeau d'histoires (storySlides, poussé par le
   socket) donnent les pointages les plus frais. */
const FZS_EN_DIRECT = g => g && ['LIVE', 'CRIT'].includes(g.state);
const FZS_FINI = g => g && ['FINAL', 'OFF'].includes(g.state);

/* Les matchs d'hier et de demain : la semaine du calendrier les a déjà,
   sauf aux bords de la semaine (hier un lundi, demain un dimanche) ; on lit
   alors /schedule une seule fois pour ce jour. Aucune requête à la base :
   l'horaire vient de la LNH. Un jour lu reste en mémoire dans l'onglet
   (FZMemo) : revenir à l'accueil le retrouve tout de suite. */
const fzsJoursLus = new Map(); // date → { games, requete }
const FZS_JOUR_FRAIS_MS = 10 * 60 * 1000;

function fzsHierISO() { return shiftISO(todayISO(), -1); }
function fzsDemainISO() { return shiftISO(todayISO(), 1); }

function fzsChargerJour(date) {
    if (calData?.days?.some(d => d.date === date)) return;
    const connu = fzsJoursLus.get(date);
    if (connu && (connu.games || connu.requete)) return;
    const memo = window.FZMemo ? FZMemo.donnee(`fzs:jour:${date}`, FZS_JOUR_FRAIS_MS) : null;
    if (memo) { fzsJoursLus.set(date, { games: memo, requete: null }); return; }
    const entree = { games: null, requete: null };
    fzsJoursLus.set(date, entree);
    entree.requete = fetchSchedule(date).then(h => {
        const jour = (h.days || []).find(d => d.date === date);
        entree.games = (jour && jour.games) || [];
        entree.requete = null;
        if (window.FZMemo && (h.days || []).length) FZMemo.ecrire(`fzs:jour:${date}`, entree.games);
        fzsActualiserMatchs();
    });
}

/** Les matchs bruts d'une date ; null tant qu'ils se chargent. */
function fzsJourBrut(date) {
    const jour = calData?.days?.find(d => d.date === date);
    if (jour) return jour.games || [];
    const connu = fzsJoursLus.get(date);
    return connu ? connu.games : null;
}

function fzsTrierParHeure(games) {
    return games.filter(g => g && g.away?.abbrev && g.home?.abbrev)
        .sort((a, b) => (Date.parse(a.startTimeUTC) || 0) - (Date.parse(b.startTimeUTC) || 0));
}

/** null tant que la veille se charge. */
function fzsMatchsHier() {
    const games = fzsJourBrut(fzsHierISO());
    if (!games) return null;
    // Un match d'hier qui joue encore passé minuit suit le direct du bandeau.
    const direct = new Map((typeof storySlides !== 'undefined' ? storySlides : [])
        .filter(s => s && s.game && s.type === 'live').map(s => [String(s.game.id), s.game]));
    return fzsTrierParHeure(games.map(g => (g && direct.has(String(g.id)) ? { ...g, ...direct.get(String(g.id)) } : g)));
}

/** null tant que le lendemain se charge. */
function fzsMatchsDemain() {
    const games = fzsJourBrut(fzsDemainISO());
    return games ? fzsTrierParHeure(games) : null;
}

function fzsMatchsDuJour(tonight) {
    const jour = calData?.days?.find(d => d.date === todayISO());
    const veille = new Set((calData?.days?.find(d => d.date === fzsHierISO())?.games || []).map(g => String(g.id)));
    const parId = new Map();
    const fondre = g => { if (g && g.id != null && !veille.has(String(g.id))) parId.set(String(g.id), { ...parId.get(String(g.id)), ...g }); };
    ((jour && jour.games) || []).forEach(fondre);
    ((tonight && tonight.games) || []).forEach(fondre);
    const direct = typeof storySlides !== 'undefined' ? storySlides : [];
    direct.forEach(s => {
        // Un match d'avant-match du bandeau n'ajoute rien de neuf ; un match
        // en direct apporte l'horloge et le pointage du dernier envoi.
        if (s && s.game && (s.type === 'live' || !parId.has(String(s.game.id)))) fondre(s.game);
    });
    // En direct, à venir, puis finis — l'heure départage.
    const rang = g => (FZS_EN_DIRECT(g) ? 0 : FZS_FINI(g) ? 2 : 1);
    return [...parId.values()]
        .filter(g => g.away?.abbrev && g.home?.abbrev)
        .sort((a, b) => rang(a) - rang(b) || (Date.parse(a.startTimeUTC) || 0) - (Date.parse(b.startTimeUTC) || 0));
}

/** Un match d'aujourd'hui ou d'hier, pour la Zone de match. */
function fzsTrouverMatch(id) {
    const cle = String(id);
    return fzsMatchsDuJour(calTonight).find(m => String(m.id) === cle)
        || (fzsMatchsHier() || []).find(m => String(m.id) === cle)
        || (fzsMatchsDemain() || []).filter(m => String(m.id) === cle).map(m => ({ ...m, _demain: true }))[0];
}

/* ---- Hier / Ce soir / Demain ----
   Avant midi (heure de l'Est, celle de la journée du pool), on montre d'abord
   les matchs finis d'hier ; à partir de midi, ceux du soir. Sans match ce
   soir, ceux de demain. Le choix de la personne tient tant que la page reste
   ouverte ; sans choix, le défaut suit l'heure. */
const FZS_HEURE_EST = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: 'numeric', hourCycle: 'h23' });
const FZS_FILTRES = [['hier', 'Hier'], ['auj', 'Ce soir'], ['demain', 'Demain']];
let fzsFiltreChoisi = null;

function fzsAvantMidi() { return Number(FZS_HEURE_EST.format(new Date())) < 12; }

/** `auj` ou `hier` à null : le jour n'est pas encore lu, on ne le croit pas vide. */
function fzsFiltreDefaut(auj, hier) {
    if (fzsAvantMidi() && !(hier && !hier.length)) return 'hier';
    return auj && !auj.length ? 'demain' : 'auj';
}

/* Le squelette des matchs : la même rangée que celle d'un match, des os à la
   place des logos, des noms et du statut. Rien ne bouge à l'arrivée. */
function fzsMatchsSqueletteHTML() {
    const club = '<span class="fzs-game-row"><span class="fz-bone is-round fzs-os-logo"></span><span class="fz-bone fzs-os-club"></span></span>';
    const rangee = i => `<li class="fz-sk-rise" style="--i:${i}"><span class="fzs-game" aria-hidden="true">
            <span class="fzs-game-clubs">${club}${club}</span><span class="fzs-game-cote"><span class="fz-bone-flat fzs-os-st"></span></span></span></li>`;
    return `<div class="fzs-carte"><ul class="fzs-matchs" aria-busy="true" inert>${[0, 1].map(rangee).join('')}</ul></div>
            <span class="fz-sk-sr" role="status">Chargement des matchs…</span>`;
}

/** Les points de mes joueurs, match par match, d'après la feuille du soir et celle d'hier. */
function fzsPointsParMatch(tonight) {
    const noms = new Set(activeRosterNames());
    const points = new Map();
    const vus = new Set();
    [tonight, fzsFeuilleHier.feuille].forEach(feuille => {
        ((feuille && feuille.games) || []).forEach(g => { if (!points.has(String(g.id))) points.set(String(g.id), 0); });
        ((feuille && feuille.players) || []).forEach(p => {
            const cle = `${p.gameId}|${p.playerName}`;
            if (!noms.has(p.playerName) || vus.has(cle)) return;
            vus.add(cle);
            points.set(String(p.gameId), (points.get(String(p.gameId)) || 0) + fzdPointsCeSoir(p));
        });
    });
    return points;
}

/**
 * Les matchs qui me rapportent d'abord, puis ceux où j'ai des joueurs : en
 * direct, à venir, finis ; à égalité, plus de joueurs, puis l'heure.
 */
function fzsTrierMatchs(liste) {
    const moment = m => (FZS_EN_DIRECT(m.g) ? 0 : FZS_FINI(m.g) ? 2 : 1);
    return [...liste].sort((a, b) => (b.pts || 0) - (a.pts || 0)
        || (b.miens > 0) - (a.miens > 0)
        || moment(a) - moment(b)
        || b.miens - a.miens
        || (Date.parse(a.g.startTimeUTC) || 0) - (Date.parse(b.g.startTimeUTC) || 0));
}

/** Combien de matchs montrer avant « N autres matchs » : ceux qui rapportent, de deux à quatre ; jamais un seul de caché. */
function fzsMatchsEnVue(total, payants) {
    const n = Math.min(4, Math.max(2, payants));
    return total - n <= 1 ? total : n;
}

/* Au bureau, cinq matchs et la case des scores ferment la grille. */
const FZS_MATCHS_PC = 5;
let fzsTousMatchs = false;

/** « 4 joueurs · dès 22 h » : ce qu'il y a dans les matchs repliés. */
function fzsResteMatchs(reste) {
    const miens = reste.reduce((n, m) => n + m.miens, 0);
    const pts = reste.reduce((n, m) => n + (m.pts || 0), 0);
    const aVenir = reste.every(m => !FZS_EN_DIRECT(m.g) && !FZS_FINI(m.g));
    const heures = reste.map(m => m.g.startTimeUTC).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b));
    return [miens ? fzsPluriel(miens, 'joueur') : '',
        pts > 0 ? `+${fzsPts(pts)} ${pts >= 2 ? 'pts' : 'pt'}` : aVenir && heures.length ? `dès ${fzsHeure(heures[0])}` : ''].filter(Boolean).join(' · ');
}

function fzsMatchsHTML(tonight) {
    fzsChargerJour(fzsHierISO());
    const auj = fzsMatchsDuJour(tonight);
    const hier = fzsMatchsHier();
    const filtre = fzsFiltreChoisi || fzsFiltreDefaut(auj.length || fzsJourBrut(todayISO()) !== null ? auj : null, hier);
    // Le lendemain se lit d'avance, une fois l'accueil dessiné : toucher
    // « Demain » l'affiche alors sans attente.
    if (filtre === 'demain') fzsChargerJour(fzsDemainISO());
    else setTimeout(() => fzsChargerJour(fzsDemainISO()), 1500);
    const matchs = { hier: () => hier, auj: () => auj, demain: fzsMatchsDemain }[filtre]();
    const vide = { hier: 'Aucun match de la LNH hier.', auj: 'Aucun match de la LNH ce soir.', demain: 'Aucun match de la LNH demain.' }[filtre];
    const onglets = FZS_FILTRES.map(([k, libelle]) =>
        `<button type="button" data-fzs-jour="${k}" aria-pressed="${k === filtre}"><span>${libelle}</span></button>`).join('');
    let corps;
    if (matchs === null) corps = fzsMatchsSqueletteHTML();
    else if (!matchs.length) corps = `<div class="fzs-carte"><p class="fzs-rien">${vide}</p></div>`;
    else {
        const points = fzsPointsParMatch(tonight);
        const liste = fzsTrierMatchs(matchs.map(g => ({ g, miens: fzsMesJoueursDuMatch(g), pts: points.get(String(g.id)) })));
        const tel = fzsMatchsEnVue(liste.length, liste.filter(m => m.pts > 0).length);
        const pc = liste.length <= FZS_MATCHS_PC + 1 ? liste.length : FZS_MATCHS_PC;
        const reste = liste.slice(tel);
        const enVue = fzsTousMatchs ? liste.length : pc;
        // La dernière case du bureau remplit ce qui reste de sa rangée.
        const fin = `<li class="fzs-matchs-fin" style="--s2:${2 - enVue % 2};--s3:${3 - enVue % 3}">${pc < liste.length
            ? `<button type="button" data-fzs-plier="matchs" aria-expanded="${fzsTousMatchs}" class="${fzsTousMatchs ? 'is-ouvert' : ''}">${fzsTousMatchs ? 'Réduire la liste' : `${liste.length - pc} autres matchs`}${fzsIcone('bas', 15)}</button>` : ''}<a href="calendrier.html">Tous les scores${fzsIcone('chevron', 15)}</a></li>`;
        corps = `<div class="fzs-carte${fzsTousMatchs ? ' is-ouvert' : ''}">
                <ul class="fzs-matchs">${liste.map((m, i) => fzsMatchHTML(m, `${i >= tel ? 'is-plus-tel' : ''}${i >= pc ? ' is-plus-pc' : ''}`.trim())).join('')}${fin}</ul>
                ${!reste.length ? '' : fzsTousMatchs ? fzsPlierHTML('matchs', true, 0, 'is-tel')
                    : `<button type="button" class="fzs-suite" data-fzs-plier="matchs" aria-expanded="false"><b>${reste.length} autres matchs</b><span>${fzsResteMatchs(reste)}</span>${fzsIcone('bas', 16)}</button>`}
            </div>`;
    }
    return `<section class="fzs-part fzs-games" aria-labelledby="fzsGamesTitre">
            ${fzsEntete('Matchs', 'fzsGamesTitre', `<div class="fzs-soirs" role="group" aria-label="Quels matchs">${onglets}</div>`)}
            ${corps}
        </section>`;
}

/** « 2e · 12:41 », « Entracte », « Prol. · 3:10 ». */
function fzsPeriode(g) {
    if (g.clock && g.clock.inIntermission) return 'Entracte';
    const p = g.periodType === 'OT' ? 'Prol.' : g.periodType === 'SO' ? 'TB' : g.period ? fzsOrdinal(g.period) : '';
    // L'horloge du bandeau d'histoires avance entre deux envois du direct.
    const horloge = g.periodType === 'SO' ? ''
        : g._recuLe && typeof storyClockLabel === 'function' ? storyClockLabel(g)
        : (g.clock && g.clock.timeRemaining) || '';
    return [p, horloge].filter(Boolean).join(' · ');
}

/** Le statut en toutes lettres : la Zone de match et le lecteur d'écran. */
function fzsStatutMatch(g) {
    if (FZS_EN_DIRECT(g)) return `En direct${fzsPeriode(g) ? ` · ${fzsPeriode(g)}` : ''}`;
    if (FZS_FINI(g)) return `${g._hier ? 'Hier · ' : ''}Final${g.periodType === 'OT' ? ' · Prol.' : g.periodType === 'SO' ? ' · TB' : ''}`;
    const quand = g._demain ? 'Demain' : 'Ce soir';
    return g.startTimeUTC ? `${quand} · ${gameTimeLabel(g.startTimeUTC)}` : quand;
}

/* Le statut court, dans la rangée d'un match : la période et l'horloge, l'heure
   de la mise au jeu, ou « Terminé ». Le sélecteur dit déjà le jour. */
function fzsStatutCarte(g) {
    if (FZS_EN_DIRECT(g)) return fzsPeriode(g) || 'En direct';
    if (FZS_FINI(g)) return g.periodType === 'OT' ? 'Fin prol.' : g.periodType === 'SO' ? 'Fin TB' : 'Terminé';
    return g.startTimeUTC ? fzsHeure(g.startTimeUTC) : 'Ce soir';
}

/** « <b>2e</b> 08:14 » : la période se lit d'abord, l'horloge suit en gris. */
function fzsStatutCarteHTML(g) {
    const [moment, ...horloge] = escapeHTML(fzsStatutCarte(g)).split(' · ');
    return `<b>${moment}</b>${horloge.length ? ` ${horloge.join(' ')}` : ''}`;
}

/** Le surnom d'un club (« Canadiens »), son sigle à défaut. */
const fzsNomClub = abbrev => (typeof NHL_TEAM_SHORT !== 'undefined' && NHL_TEAM_SHORT[abbrev]) || abbrev;

/**
 * Un match : les deux clubs et leur pointage, puis derrière un filet où il en
 * est et ce qu'il me rapporte. Le perdant ne pâlit qu'une fois le match fini.
 * Toucher la rangée ouvre la Zone de match.
 */
function fzsMatchHTML({ g, miens, pts }, classe = '') {
    const esc = escapeHTML;
    const live = FZS_EN_DIRECT(g);
    const fini = FZS_FINI(g);
    const joue = live || fini;
    const a = Number(g.away.score ?? 0);
    const h = Number(g.home.score ?? 0);
    const ligne = (club, score, autre) => `<span class="fzs-game-row${fini && score < autre ? ' is-lose' : fini && score > autre ? ' is-win' : ''}">
                <img src="teams/${esc(club)}.png" alt="" width="32" height="32" loading="lazy" onerror="this.style.visibility='hidden'">
                <span>${esc(fzsNomClub(club))}</span>
                <em>${joue ? esc(score) : ''}</em>
            </span>`;
    const compte = !miens ? '' : joue && pts !== undefined
        ? `<span class="fzs-game-moi${pts > 0 ? ' is-up' : ''}">${pts > 0 ? '+' : ''}${fzsPts(pts)} ${pts >= 2 ? 'pts' : 'pt'}</span>`
        : `<span class="fzs-game-moi">${fzsPluriel(miens, 'joueur')}</span>`;
    const aMoi = miens ? `, ${miens} de tes joueurs${joue && pts !== undefined ? `, ${fzsPts(pts)} ${pts >= 2 ? 'points' : 'point'}` : ''}` : '';
    const etiquette = `${fzsNomClub(g.away.abbrev)}${joue ? ` ${a}` : ''} contre ${fzsNomClub(g.home.abbrev)}${joue ? ` ${h}` : ''}, ${fzsStatutCarte(g)}${aMoi}. Ouvrir la zone de match`;
    return `<li${classe ? ` class="${classe}"` : ''}><button type="button" class="fzs-game${live ? ' is-live' : fini ? ' is-final' : ' is-up'}" data-id="${esc(g.id ?? '')}" aria-label="${esc(etiquette)}" aria-haspopup="dialog">
            <span class="fzs-game-clubs">${ligne(g.away.abbrev, a, h)}${ligne(g.home.abbrev, h, a)}</span>
            <span class="fzs-game-cote"><span class="fzs-game-st">${fzsStatutCarteHTML(g)}</span>${compte}</span>
        </button></li>`;
}

/* Un jour pas encore lu (Hier, Demain) : les matchs affichés restent en
   place, atténués, et le bouton touché passe aussitôt à l'état pressé. Le
   nouveau jour les remplace à son arrivée (fzsChargerJour). Au lieu d'un
   squelette qui effaçait des matchs déjà là. Faux quand il n'y a rien à
   garder ou rien à attendre : le dessin habituel suit. */
function fzsPatienterSurPlace(bouton) {
    const filtre = fzsFiltreChoisi;
    if (filtre !== 'hier' && filtre !== 'demain') return false;
    const date = filtre === 'hier' ? fzsHierISO() : fzsDemainISO();
    fzsChargerJour(date);
    if (fzsJourBrut(date) !== null) return false;
    const liste = document.querySelector('#fzSeasonHome .fzs-matchs:not([aria-busy])');
    if (!liste) return false;
    document.querySelectorAll('#fzSeasonHome [data-fzs-jour]')
        .forEach(b => b.setAttribute('aria-pressed', String(b === bouton)));
    fzsDernierHTML.delete(liste.closest('.fzs-games'));
    liste.classList.add('fz-patiente');
    liste.setAttribute('aria-busy', 'true');
    return true;
}

/** Redessine les matchs sur place. */
function fzsActualiserMatchs() {
    const bloc = document.querySelector('#fzSeasonHome .fzs-games');
    if (!bloc) return;
    fzsRemplacer(bloc, fzsMatchsHTML(calTonight));
    fzsActualiserZone();
    // Un match qui commence pendant que l'accueil est ouvert : la soirée se
    // met à se relire seule.
    fzsReglerSuiviSoiree(calTonight);
    fzsReglerTic();
}

/* L'horloge des matchs en direct, à la seconde : seul le statut change. */
let fzsTicMinuteur = null;
function fzsReglerTic() {
    const live = !!document.querySelector('#fzSeasonHome .fzs-game.is-live');
    if (live && !fzsTicMinuteur) fzsTicMinuteur = setInterval(fzsTic, 1000);
    else if (!live && fzsTicMinuteur) { clearInterval(fzsTicMinuteur); fzsTicMinuteur = null; }
}

function fzsTic() {
    if (document.hidden) return;
    const cartes = document.querySelectorAll('#fzSeasonHome .fzs-game.is-live[data-id]');
    if (!cartes.length) { fzsReglerTic(); return; }
    const parId = new Map([...(fzsMatchsHier() || []), ...fzsMatchsDuJour(calTonight)].map(g => [String(g.id), g]));
    cartes.forEach(carte => {
        const g = parId.get(carte.dataset.id);
        const statut = carte.querySelector('.fzs-game-st');
        const html = g && fzsStatutCarteHTML(g);
        if (statut && html && statut.innerHTML !== html) statut.innerHTML = html;
    });
    const zone = document.getElementById('fzsZone');
    const g = zone && parId.get(zone.dataset.id);
    const pastille = zone && zone.querySelector('.fzs-zone-st');
    if (g && pastille && pastille.textContent !== fzsStatutMatch(g)) pastille.textContent = fzsStatutMatch(g);
}

/* ---- Zone de match ----
   Une feuille qui monte du bas au téléphone, une fenêtre centrée au bureau.
   L'en-tête (clubs, pointage, statut) vient des matchs du soir et suit le
   direct ; le corps (tirs, avantage numérique, buts) est lu une fois sur
   /game/:id/boxscore, la feuille que match.html lit aussi. */
let fzsZoneRetour = null;
let fzsZoneLecture = 0;

function fzsZoneTeteHTML(g, feuille) {
    const esc = escapeHTML;
    const joue = FZS_EN_DIRECT(g) || FZS_FINI(g);
    const club = (cote, t) => `<span class="fzs-zone-club">
            <img src="teams/${esc(t.abbrev)}.png" alt="" width="54" height="54" onerror="this.style.visibility='hidden'">
            <b>${esc(t.abbrev)}</b>
            <small>${esc(feuille?.[cote]?.name || '')}</small>
        </span>`;
    return `<div class="fzs-zone-score">
            ${club('away', g.away)}
            <span class="fzs-zone-mid">
                <span class="fzs-zone-pts">${joue ? `<b>${esc(g.away.score ?? 0)}</b><i>–</i><b>${esc(g.home.score ?? 0)}</b>` : '<i>@</i>'}</span>
                <span class="fzs-zone-st${FZS_EN_DIRECT(g) ? ' is-live' : ''}">${esc(fzsStatutMatch(g))}</span>
            </span>
            ${club('home', g.home)}
        </div>`;
}

/** Combien de mes joueurs jouent dans ce match. */
function fzsMesJoueursDuMatch(g) {
    const clubs = new Set([g.away.abbrev, g.home.abbrev]);
    return activeRosterNames().filter(n => clubs.has(getPlayerStats(n)?.teamAbbrev)).length;
}

const FZS_MON_JOUEUR = '<i class="fzs-mine-star" title="Dans ton équipe" aria-label="Dans ton équipe">★</i>';

function fzsZoneCorpsHTML(g, feuille) {
    const esc = escapeHTML;
    if (!FZS_EN_DIRECT(g) && !FZS_FINI(g)) {
        const n = fzsMesJoueursDuMatch(g);
        const heure = g.startTimeUTC ? `Mise au jeu à ${gameTimeLabel(g.startTimeUTC)}` : 'Mise au jeu ce soir';
        return `<p class="fzs-zone-note">${esc(heure)} · ${n ? `${n} de tes joueurs` : 'aucun de tes joueurs'}</p>`;
    }
    if (feuille === undefined) return '<p class="fzs-zone-note">Chargement de la feuille…</p>';
    if (!feuille) return '<p class="fzs-zone-note">La feuille de match est indisponible pour le moment.</p>';
    const stat = cle => (feuille.teamStats || []).find(s => s.key === cle);
    const barre = (libelle, a, h, pa, ph) => {
        const pct = pa + ph > 0 ? Math.round(pa / (pa + ph) * 100) : 50;
        return `<li class="fzs-zone-stat"><b>${esc(a)}</b><span><small>${libelle}</small><i><i style="width:${pct}%"></i></i></span><b>${esc(h)}</b></li>`;
    };
    const lignes = [];
    const tirs = stat('sog');
    const sogA = tirs ? tirs.away : feuille.away?.sog;
    const sogH = tirs ? tirs.home : feuille.home?.sog;
    if (sogA != null && sogH != null) lignes.push(barre('Tirs', sogA, sogH, sogA, sogH));
    const an = stat('powerPlayPct');
    if (an && an.detail) {
        const buts = s => Number(String(s).split('/')[0]) || 0;
        lignes.push(barre('Avantage numérique', an.detail.away, an.detail.home, buts(an.detail.away), buts(an.detail.home)));
    }
    // Mes joueurs du pool : une étoile rouge, comme au résumé de la feuille
    // de match (match.js). Par numéro LNH, sinon par nom. Chaque joueur,
    // buteur ou passeur, ouvre sa fiche par-dessus la zone (fzsZoneJoueur).
    const mes = activeRosterNames();
    const mesIds = new Set(mes.map(n => Number(getPlayerStats(n)?.playerId)).filter(Boolean));
    const mesNoms = new Set(mes);
    const nom = j => {
        const etoile = mesIds.has(Number(j.playerId)) || mesNoms.has(j.name) ? FZS_MON_JOUEUR : '';
        if (!j.playerId) return `${esc(j.name)}${etoile}`;
        return `<button type="button" class="fzs-zone-joueur" data-fzs-zone-joueur="${esc(j.playerId)}" data-fzs-nom="${esc(j.name)}" aria-label="Voir la fiche de ${esc(j.name)}">${esc(j.name)}</button>${etoile}`;
    };
    // Le logo du club qui marque ; son sigle si le logo manque.
    const logo = club => `<img src="teams/${esc(club)}.png" alt="${esc(club)}" title="${esc(club)}" width="24" height="24" loading="lazy" onerror="this.replaceWith(this.alt)">`;
    const buts = [];
    (feuille.scoring || []).forEach(p => {
        const per = p.type === 'OT' ? 'Prol.' : p.number ? fzsOrdinal(p.number) : '';
        (p.goals || []).forEach(b => buts.push({ t: `${per} ${b.timeInPeriod}`.trim(), club: b.teamAbbrev, qui: nom(b), aides: (b.assists || []).map(nom).join(', ') }));
    });
    return `${lignes.length ? `<ul class="fzs-zone-stats">${lignes.join('')}</ul>` : ''}
        ${buts.length ? `<h3 class="fzs-zone-h">Buts</h3><ol class="fzs-zone-goals">${buts.map(b => `
            <li><time>${esc(b.t)}</time><span class="fzs-zone-goal-club">${b.club ? logo(b.club) : ''}</span><span>${b.qui}${b.aides ? `<small>${b.aides}</small>` : ''}</span></li>`).join('')}</ol>`
            : '<p class="fzs-zone-note">Aucun but pour l’instant.</p>'}`;
}

function fzsOuvrirZone(id, declencheur) {
    const g = fzsTrouverMatch(id);
    if (!g) return;
    fzsFermerZone(false);
    fzsZoneRetour = declencheur || null;
    const zone = document.createElement('div');
    zone.id = 'fzsZone';
    zone.className = 'fzs-zone';
    zone.dataset.id = String(g.id);
    zone.innerHTML = `
        <div class="fzs-zone-fond" data-fzs-fermer></div>
        <div class="fzs-zone-feuille" role="dialog" aria-modal="true" aria-labelledby="fzsZoneTitre">
            <span class="fzs-zone-poignee" aria-hidden="true"></span>
            <header class="fzs-zone-tete"><h2 id="fzsZoneTitre">Zone de match</h2><button type="button" class="fzs-zone-x" data-fzs-fermer aria-label="Fermer">×</button></header>
            <div class="fzs-zone-haut">${fzsZoneTeteHTML(g, null)}</div>
            <div class="fzs-zone-corps">${fzsZoneCorpsHTML(g, undefined)}</div>
            <p class="fzs-zone-trios">Voir les trios${[g.away, g.home].filter(t => t && t.abbrev).map(t =>
                ` <a href="stats.html?onglet=alignements&amp;equipe=${encodeURIComponent(t.abbrev)}">${escapeHTML(t.abbrev)}</a>`).join('')}</p>
            <a class="fzs-btn fzs-zone-lien" href="match.html?id=${encodeURIComponent(g.id)}">Ouvrir la feuille de match</a>
        </div>`;
    // Le thème suit les jetons de la page : la feuille vit dans le corps.
    document.body.appendChild(zone);
    document.documentElement.classList.add('fzs-zone-ouverte');
    requestAnimationFrame(() => zone.classList.add('is-open'));
    zone.querySelector('.fzs-zone-x').focus({ preventScroll: true });
    if (!FZS_EN_DIRECT(g) && !FZS_FINI(g)) return;
    const jeton = ++fzsZoneLecture;
    fetch(`${BASE_URL}/game/${encodeURIComponent(g.id)}/boxscore`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null)).catch(() => null)
        .then(feuille => {
            if (jeton !== fzsZoneLecture || !zone.isConnected) return;
            zone._feuille = feuille;
            const frais = fzsTrouverMatch(g.id) || g;
            zone.querySelector('.fzs-zone-haut').innerHTML = fzsZoneTeteHTML(frais, feuille);
            zone.querySelector('.fzs-zone-corps').innerHTML = fzsZoneCorpsHTML(frais, feuille);
        });
}

/** Le direct a bougé : l'en-tête de la Zone de match suit. */
function fzsActualiserZone() {
    const zone = document.getElementById('fzsZone');
    if (!zone) return;
    const g = fzsTrouverMatch(zone.dataset.id);
    if (g) zone.querySelector('.fzs-zone-haut').innerHTML = fzsZoneTeteHTML(g, zone._feuille);
}

function fzsFermerZone(rendreFocus = true) {
    const zone = document.getElementById('fzsZone');
    if (!zone) return;
    fzsZoneLecture++;
    zone.remove();
    document.documentElement.classList.remove('fzs-zone-ouverte');
    if (rendreFocus && fzsZoneRetour && fzsZoneRetour.isConnected) fzsZoneRetour.focus({ preventScroll: true });
    fzsZoneRetour = null;
}

/** La fiche d'un joueur de la Zone de match, ouverte par-dessus elle (careerModal.js). */
function fzsZoneJoueur(bouton) {
    const id = bouton.dataset.fzsZoneJoueur;
    if (typeof fzhOpenPlayerCareer === 'function') fzhOpenPlayerCareer(id, bouton.dataset.fzsNom);
    else window.location.href = `stats.html?viewPlayer=${encodeURIComponent(id)}`;
}

/** Vrai quand la fiche d'un joueur est ouverte : Échap la ferme, elle, pas la zone dessous. */
function fzsFicheOuverte() {
    return document.getElementById('careerStatsModal')?.style.display === 'block';
}

document.addEventListener('click', e => {
    const fermer = e.target.closest?.('#fzsZone [data-fzs-fermer]');
    if (fermer) { fzsFermerZone(); return; }
    const joueurZone = e.target.closest?.('#fzsZone [data-fzs-zone-joueur]');
    if (joueurZone) { fzsZoneJoueur(joueurZone); return; }
    const jour = e.target.closest?.('#fzSeasonHome [data-fzs-jour]');
    if (jour) {
        fzsFiltreChoisi = jour.dataset.fzsJour;
        fzsTousMatchs = false;
        if (fzsPatienterSurPlace(jour)) return;
        fzsActualiserMatchs();
        return;
    }
    const carte = e.target.closest?.('#fzSeasonHome .fzs-game[data-id]');
    if (carte && carte.dataset.id) fzsOuvrirZone(carte.dataset.id, carte);
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.getElementById('fzsZone') && !fzsFicheOuverte()) fzsFermerZone();
});

/* ---- Mes joueurs, ce soir ou hier ----
   /tonight-boxscores ne suit que les matchs commencés : on croise l'effectif
   avec le calendrier du jour pour ceux qui jouent plus tard. Les points du
   soir passent par le barème du pool (fzdPointsCeSoir, accueil-dash.js).

   Le relevé garde la soirée d'hier une partie de la matinée, puis passe au
   jour nouveau : le calendrier du jour dit à quelle journée chaque match
   appartient. */
const FZS_SANS_FEUILLE = { games: [], players: [] };
let fzsFeuilleHier = { jour: null, feuille: null };

/** Les lignes de mes joueurs dans une feuille, et leur total au barème du pool. */
function fzsLignesDuSoir(feuille) {
    const names = new Set(activeRosterNames());
    const games = feuille.games || [];
    const lines = (feuille.players || []).filter(p => names.has(p.playerName));
    const total = lines.reduce((n, p) => n + fzdPointsCeSoir(p), 0);
    return { names, games, lines, total };
}

/** La feuille du soir, partagée entre aujourd'hui et la veille. */
function fzsParJournee(tonight) {
    const feuille = tonight || FZS_SANS_FEUILLE;
    const jour = calData?.days?.find(d => d.date === todayISO());
    if (!jour) return { auj: feuille, veille: FZS_SANS_FEUILLE };
    const duJour = new Set((jour.games || []).map(g => String(g.id)));
    const part = garde => ({
        games: (feuille.games || []).filter(g => duJour.has(String(g.id)) === garde),
        players: (feuille.players || []).filter(p => duJour.has(String(p.gameId)) === garde)
    });
    return { auj: part(true), veille: part(false) };
}

/**
 * Quelle soirée raconter. Un match d'hier qui joue encore passé minuit : la
 * soirée n'est pas finie. Dès qu'un match du jour commence : ce soir. Avant,
 * le matin (jusqu'à midi, comme les matchs) ou quand personne ne joue ce
 * soir : ce que mes joueurs ont fait hier.
 */
function fzsSoireeARaconter(tonight, names) {
    const { auj, veille } = fzsParJournee(tonight);
    if (veille.games.some(FZS_EN_DIRECT)) return { hier: false, nuit: true, feuille: veille };
    if (auj.games.length) return { hier: false, feuille: auj };
    const passee = veille.games.length ? veille
        : fzsFeuilleHier.jour === fzsHierISO() && fzsFeuilleHier.feuille || FZS_SANS_FEUILLE;
    const joue = (passee.players || []).some(p => names.has(p.playerName));
    if (joue && (fzsAvantMidi() || !fzsJoueursAvantMatch([...names]).length)) return { hier: true, feuille: passee };
    return { hier: false, feuille: FZS_SANS_FEUILLE };
}

/** La soirée d'hier, lue une fois, quand le relevé est déjà passé au jour nouveau. */
async function fzsChargerFeuilleHier() {
    const { auj, veille } = fzsParJournee(calTonight);
    const jour = fzsHierISO();
    if (auj.games.length || veille.games.length || fzsFeuilleHier.jour === jour) return;
    if (!fzsAvantMidi() && fzsJoueursAvantMatch(activeRosterNames()).length) return;
    fzsFeuilleHier = { jour, feuille: null };
    const feuille = await fetchTonightBoxscores(true);
    if (!feuille.games?.length) return;
    fzsFeuilleHier = { jour, feuille };
    fzsActualiserSoiree(calTonight);
}

/** Pourquoi il ne jouera pas (« Absent », « Suspension »), ou null. Au jour le jour, il peut jouer. */
function fzsAbsence(nom, club) {
    const blessure = typeof getPlayerInjury === 'function' ? getPlayerInjury(nom, club) : null;
    return blessure && window.FZDuelAccueil && FZDuelAccueil.disponibilite(blessure) === 0 ? injStatusFr(blessure) : null;
}

/** Ceux dont le match du jour n'est pas commencé, le plus proche en tête. */
function fzsJoueursAvantMatch(noms) {
    const jour = calData?.days?.find(d => d.date === todayISO());
    const parEquipe = {};
    ((jour && jour.games) || []).filter(g => ['FUT', 'PRE'].includes(g.state)).forEach(g => {
        parEquipe[g.away.abbrev] = g;
        parEquipe[g.home.abbrev] = g;
    });
    const out = [];
    noms.forEach(name => {
        const info = getPlayerStats(name);
        const g = info && parEquipe[info.teamAbbrev];
        if (!g) return;
        out.push({ name, info, id: g.id, depart: g.startTimeUTC, away: g.away.abbrev, home: g.home.abbrev });
    });
    return out.sort((a, b) => Date.parse(a.depart) - Date.parse(b.depart));
}

/** Combien de mes joueurs jouent ce jour-là, d'après le calendrier de la semaine (calData). */
function fzsJoueursDuJour(jour, names) {
    const clubs = new Set();
    ((jour && jour.games) || []).forEach(g => { clubs.add(g.away.abbrev); clubs.add(g.home.abbrev); });
    return names.filter(n => clubs.has(getPlayerStats(n)?.teamAbbrev)).length;
}

/** Le prochain soir où l'un de mes joueurs joue, dans la semaine affichée. */
function fzsProchainSoir(names) {
    const auj = todayISO();
    const jour = (calData?.days || []).find(d => d.date > auj && fzsJoueursDuJour(d, names) > 0);
    if (!jour) return null;
    const libelle = jour.date === shiftISO(auj, 1) ? 'demain'
        : new Date(`${jour.date}T12:00:00Z`).toLocaleDateString('fr-CA', { weekday: 'long', timeZone: 'UTC' });
    const clubs = new Set(names.map(n => getPlayerStats(n)?.teamAbbrev));
    const debut = fzsTrierParHeure(jour.games || []).filter(g => clubs.has(g.away.abbrev) || clubs.has(g.home.abbrev))[0];
    return { libelle, n: fzsJoueursDuJour(jour, names), debut: debut && debut.startTimeUTC };
}

/** « contre WPG » à domicile, « @ VGK » à l'étranger. */
const fzsContre = (club, away, home) => (home === club ? `contre ${away}` : `@ ${home}`);

/**
 * Une ligne par joueur : ceux qui jouent, puis ceux dont le match approche —
 * le plus proche en tête —, puis ceux dont le match est fini, puis les
 * absents. `lignes` est la soirée à raconter (peut-être celle d'hier),
 * `ceSoir` toujours celle d'aujourd'hui.
 */
function fzsLignesJoueurs(tonight) {
    const soiree = fzsSoireeARaconter(tonight, new Set(activeRosterNames()));
    const { names, games, lines, total } = fzsLignesDuSoir(soiree.feuille);
    const saison = nom => {
        const s = getPlayerStats(nom);
        return !s ? 0 : s.position === 'G' ? goaliePoolPoints(s) : s.points || 0;
    };
    const lignes = lines.map(p => {
        const g = games.find(x => x.id === p.gameId) || {};
        const live = FZS_EN_DIRECT(g);
        const club = p.teamAbbrev;
        const gardien = p.position === 'G';
        const pts = fzdPointsCeSoir(p);
        const match = g.away ? `${g.away.abbrev} @ ${g.home.abbrev}` : club;
        return {
            rang: live ? 0 : 2, tri: -pts, live, nom: p.playerName, club, points: pts, saison: saison(p.playerName),
            moment: live ? fzsPeriode(g) || 'En direct' : 'Final',
            pos: fzsPosition(getPlayerStats(p.playerName)?.position || p.position),
            statut: live ? `${match}${fzsPeriode(g) ? ` · ${fzsPeriode(g)}` : ''}`
                : g.away ? `${g.away.abbrev} ${g.away.score} · ${g.home.abbrev} ${g.home.score} · terminé` : 'Terminé',
            stat: gardien ? `${p.saves || 0} ARR · ${p.goalsAgainst || 0} BA` : `${p.goals || 0} B · ${p.assists || 0} A`,
            pts: pts > 0 ? `+${fzsPts(pts)}` : '0', marque: pts > 0
        };
    });
    // Passé minuit, tant qu'un match d'hier joue, la soirée reste la sienne.
    const dejaLa = new Set(soiree.hier ? [] : lignes.map(l => l.nom));
    const avenir = (soiree.nuit ? [] : fzsJoueursAvantMatch([...names])).filter(a => !dejaLa.has(a.name)).map(a => {
        const absent = fzsAbsence(a.name, a.info.teamAbbrev);
        const contre = fzsContre(a.info.teamAbbrev, a.away, a.home);
        return {
            rang: absent ? 3 : 1, tri: Date.parse(a.depart) || 0, live: false, nom: a.name, club: a.info.teamAbbrev,
            points: 0, saison: saison(a.name), moment: fzsHeure(a.depart), contre, absent,
            pos: fzsPosition(a.info.position !== 'N/A' ? a.info.position : ''),
            statut: absent ? `${absent} · ${contre}` : `${contre} · ${fzsHeure(a.depart)}`,
            stat: '', pts: '–', avenir: true
        };
    });
    const ceSoir = soiree.hier ? avenir : [...lignes, ...avenir];
    const montrees = soiree.hier ? lignes : ceSoir;
    montrees.sort((x, y) => x.rang - y.rang || x.tri - y.tri || y.saison - x.saison);
    return { lignes: montrees, ceSoir, total, names, joue: lignes.length > 0, hier: soiree.hier };
}

/** Un joueur cliquable : sa fiche de carrière s'ouvre (fzhOpenPlayerCareer). */
function fzsAttrsJoueur(nom, id) {
    const pid = id || getPlayerStats(nom)?.playerId;
    return pid ? ` data-fzs-joueur="${escapeHTML(pid)}" data-fzs-nom="${escapeHTML(nom)}" role="button" tabindex="0"` : '';
}

/**
 * Mes trois vedettes de la soirée : ceux qui ont marqué, le plus de points en
 * tête, puis ceux qui sont sur la glace, puis ceux qui jouent plus tard ; à
 * égalité, la meilleure saison. Un absent n'en est jamais une. Dans la liste,
 * ceux qui ont marqué passent aussi devant : aucun point ne reste caché.
 */
function fzsVedettes(lignes) {
    const force = l => (l.points > 0 ? 0 : l.rang === 0 ? 1 : l.avenir ? 2 : 3);
    const vedettes = lignes.filter(l => !l.absent).sort((x, y) => force(x) - force(y)
        || y.points - x.points
        || x.rang - y.rang
        || (y.saison || 0) - (x.saison || 0)).slice(0, 3);
    const autres = lignes.filter(l => !vedettes.includes(l));
    return { vedettes, autres: [...autres.filter(l => l.points > 0).sort((x, y) => y.points - x.points), ...autres.filter(l => !(l.points > 0))] };
}

/** Le nom de famille, tout ce qui suit le prénom : « van Riemsdyk », « Nugent-Hopkins ». */
function fzsNomFamille(nom) {
    const mots = String(nom || '').trim().split(/\s+/);
    return mots.length > 1 ? mots.slice(1).join(' ') : mots[0];
}

/**
 * Une vedette : un bloc du club, dans son ton foncé, d'où la tête du joueur
 * dépasse par le haut ; à gauche les points en gros, dessous le nom et la ligne
 * du match ; le moment exact reste dit aux lecteurs d'écran. Sans photo, le logo du club, creusé, prend sa place.
 */
function fzsVedetteHTML(l) {
    const esc = escapeHTML;
    const logo = teamBannerTokens(l.club).crest;
    const ton = tonsLogoGrave(...getTeamColors(l.club)).em2;
    const photo = offPlayerPhoto(l.nom, l.club);
    const nom = fzsNomFamille(l.nom);
    const taille = nom.length > 12 ? ' class="is-tres-long"' : nom.length > 9 ? ' class="is-long"' : '';
    // « +12,4 » d'un pool tête-à-tête ne doit pas monter sur le visage.
    const pts = ['fzs-vedette-pts', l.marque && 'is-up', l.pts.length > 4 ? 'is-tres-long' : l.pts.length > 3 && 'is-long'].filter(Boolean).join(' ');
    return `<li class="fzs-vedette" style="--club:${ton};--bande:${shadeHex(ton, -0.4)}"${fzsAttrsJoueur(l.nom)}>
                ${logo ? `<img class="fzs-vedette-logo" src="teams/${esc(l.club)}.png" alt="" onerror="this.remove()">` : ''}
                ${photo ? `<img class="fzs-vedette-photo" src="${esc(photo)}" alt="" data-no-lazy onerror="this.remove()">` : ''}
                ${l.avenir ? '' : `<b class="${pts}" data-roule="${esc(l.nom)}">${fzsDecimale(l.pts)}</b>`}
                <span class="fzs-vedette-bas">
                    <strong${taille} title="${esc(l.nom)}">${esc(nom)}</strong>
                    <small>${esc(l.avenir ? `${l.moment} · ${l.contre.replace('contre', 'vs')}` : l.stat)}${l.avenir ? '' : `<span class="nav-sr-only">, ${esc(l.moment)}</span>`}</small>
                </span>
            </li>`;
}

/* Les autres joueurs, repliés : quatre rangées au téléphone, six au bureau, ou
   jusqu'au dernier qui a marqué. « Voir les autres » ouvre la liste, et elle le
   reste quand la soirée se relit. Au grand écran, tout est là (accueil-season.css). */
let fzsTousMesJoueurs = false;
const fzsEnVue = (total, marqueurs, base, marge) => (total > base + marge ? Math.max(base, marqueurs) : total);

/** Une rangée de joueur : mes autres joueurs et les meilleurs de la ligue. */
function fzsJoueurHTML({ rang, nom, id, visage, pos, sous, ton, stat, pts, marque, attend }, classe = '') {
    const esc = escapeHTML;
    return `<li class="fzs-joueur${classe ? ` ${classe}` : ''}"${fzsAttrsJoueur(nom, id)}>
                ${rang ? `<span class="fzs-joueur-rang${rang <= 3 ? ' is-podium' : ''}">${rang}</span>` : ''}${visage}
                <span class="fzs-joueur-txt">
                    <span class="fzs-joueur-nom">${esc(nom)} <small>${esc(pos)}</small></span>
                    <span class="fzs-joueur-sous${ton ? ` ${ton}` : ''}">${esc(sous)}</span>
                </span>
                ${stat ? `<span class="fzs-joueur-stat">${esc(stat).replace(/( · \d+ ARR)$/, '<i>$1</i>')}</span>` : ''}
                <span class="fzs-joueur-pts${attend ? ' is-off' : pts === '0' ? ' is-zero' : ''}${marque ? ' is-up' : ''}"${rang ? '' : ` data-roule="${esc(nom)}"`}>${fzsDecimale(pts)}</span>
            </li>`;
}

/** Personne ce soir : une phrase, et le prochain soir où l'un d'eux joue. */
function fzsPersonneHTML(names, activeName) {
    const p = fzsProchainSoir(names);
    const suite = p ? `${p.libelle.charAt(0).toUpperCase()}${p.libelle.slice(1)} : ${fzsPluriel(p.n, 'joueur')}${p.debut ? `, dès ${fzsHeure(p.debut)}` : ''}` : 'Aucun match pour eux dans les prochains jours';
    return `<a class="fzs-carte fzs-personne" href="${escapeHTML(fzdMonEffectifHref(activeName, FZPool.team().name))}">
                <span><b>Aucun de tes joueurs ce soir</b><small>${escapeHTML(suite)}</small></span>${fzsIcone('chevron', 16)}
            </a>`;
}

function fzsJoueursHTML(tonight, activeName) {
    const { lignes, total, names, joue, hier } = fzsLignesJoueurs(tonight);
    const titre = !lignes.length ? 'Mes vedettes' : hier ? 'Mes vedettes d’hier' : 'Mes vedettes ce soir';
    const { vedettes, autres } = fzsVedettes(lignes);
    let corps;
    if (lignes.length) {
        const marqueurs = autres.filter(l => l.points > 0).length;
        const tel = fzsEnVue(autres.length, marqueurs, 4, 1);
        const pc = fzsEnVue(autres.length, marqueurs, 6, 2);
        const ouvert = fzsTousMesJoueurs;
        corps = `${vedettes.length ? `<ul class="fzs-vedettes">${vedettes.map(fzsVedetteHTML).join('')}</ul>` : ''}${autres.length ? `
            <div class="fzs-carte fzs-autres${ouvert ? ' is-ouvert' : ''}"><ul class="fzs-joueurs">${autres.map((l, i) => fzsJoueurHTML({
                nom: l.nom, visage: offPlayerFaceHTML(l.nom, l.club), pos: l.pos, sous: l.statut, ton: l.absent ? 'is-absent' : '',
                stat: l.stat, pts: l.pts, marque: l.marque, attend: l.avenir
            }, `${i >= tel ? 'is-plus-tel' : ''}${i >= pc ? ' is-plus-pc' : ''}`.trim())).join('')}</ul>
            ${autres.length > tel ? fzsPlierHTML('joueurs', ouvert, autres.length - tel, 'is-tel') : ''}${autres.length > pc ? fzsPlierHTML('joueurs', ouvert, autres.length - pc, 'is-pc') : ''}</div>` : ''}`;
    } else corps = fzsPersonneHTML([...names], activeName);
    const presents = lignes.filter(l => !l.absent).length;
    const pastille = joue ? fzsPastille(`${total > 0 ? '+' : ''}${fzsPts(total)} ${total >= 2 ? 'pts' : 'pt'}`)
        : presents ? fzsPastille(fzsPluriel(presents, 'joueur')) : '';
    return `<section class="fzs-part fzs-mine" aria-labelledby="fzsMineTitre">
            ${fzsEntete(titre, 'fzsMineTitre', pastille)}
            ${corps}
        </section>`;
}

/* ---- À toi de répondre ----
   L'offre d'échange la plus récente, seulement quand il y en a une : ce que je
   reçois, ce que je donne, qui me l'offre. Une grande carte au téléphone, une
   rangée mince au bureau ; toute la carte mène à l'offre (trade.html). */
function fzsMesOffres(activeName) {
    return (userData.pendingTrades || []).filter(t => t.draftName === activeName)
        .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
}

/** Un joueur ou un club échangé : son nom, son club, sa photo et ses points de la saison. */
function fzsPiece(item) {
    const nom = String((typeof item === 'string' ? item : item && item.name) || '');
    const s = getPlayerStats(nom);
    if (s && s.teamAbbrev && s.position !== 'T') {
        const club = fzsClubActuel(s.teamAbbrev);
        return { nom, court: fzsNomFamille(nom), club, pos: fzsPosition(s.position), photo: offPlayerPhoto(nom, club, s.playerId),
            pts: s.position === 'G' ? goaliePoolPoints(s) : s.points || 0 };
    }
    const fiche = fzsFicheClub(nom);
    if (fiche) return { nom, court: fzsNomClub(fiche.teamAbbrev), club: fiche.teamAbbrev, pos: 'Club', photo: '', pts: clubPoolPoints(fiche) };
    return { nom, court: fzsNomFamille(nom), club: '', pos: '', photo: '', pts: 0 };
}

const fzsTonClub = club => tonsLogoGrave(...(club ? getTeamColors(club) : ['#3A414D', '#FFFFFF'])).em2;

/** Une moitié de la carte : la photo du premier joueur, puis un nom, deux noms, ou « + N autres ». */
function fzsOffreCoteHTML(pieces, titre, cote) {
    const esc = escapeHTML;
    const p = pieces[0];
    const ton = fzsTonClub(p.club);
    const total = pieces.reduce((n, x) => n + x.pts, 0);
    const pts = `${fzsPts(total)} ${total >= 2 ? 'pts' : 'pt'}`;
    // Un long nom composé se coupe à son trait d'union.
    const nom = x => (pieces.length > 1 ? `<span${x.court.length > 10 ? ' class="is-serre"' : ''}>${esc(x.court)}</span>`
        : esc(x.court).replace(/^(.{3,})-(.{3,})$/, (tout, a, b) => (tout.length > 9 ? `${a}-<br>${b}` : tout)));
    const image = (x, i) => (x.photo ? `<img class="fzs-offre-photo${i ? ' is-second' : ''}" src="${esc(x.photo)}" alt="" loading="lazy" data-no-lazy onerror="this.remove()">`
        : x.club ? `<img class="fzs-offre-logo" src="teams/${esc(x.club)}.png" alt="" loading="lazy" onerror="this.remove()">` : '');
    return `<span class="fzs-offre-cote ${cote}${pieces.length > 1 ? ' is-plusieurs' : ''}" style="--club:${ton};--bande:${shadeHex(ton, -0.4)}">
                ${pieces.slice(0, 2).map(image).reverse().join('')}
                <span class="fzs-offre-txt"><small>${titre}</small>
                    <strong${p.court.length > 10 && !(pieces.length === 1 && p.court.includes('-')) ? ' class="is-long"' : ''}>${nom(p)}${pieces.length === 2 ? `<br>${nom(pieces[1])}` : ''}</strong>
                    ${pieces.length > 2 ? `<span>+ ${pieces.length - 1} autres</span>` : ''}<small>${pieces.length === 1 && p.pos ? `${esc(p.pos)} · ` : ''}${pts}</small></span>
            </span>`;
}

/** Le même côté dans la rangée du bureau : un visage, le nom, « Tu reçois · D · 11 pts ». */
function fzsOffreMinceHTML(pieces, titre) {
    const p = pieces[0];
    const reste = pieces.length - 1;
    const total = pieces.reduce((n, x) => n + x.pts, 0);
    return `<span class="fzs-offre-mince">${offPlayerFaceHTML(p.nom, p.club)}<span><b>${escapeHTML(p.nom)}${reste ? ` + ${reste}` : ''}</b><small>${titre}${reste || !p.pos ? '' : ` · ${p.pos}`} · ${fzsPts(total)} ${total >= 2 ? 'pts' : 'pt'}</small></span></span>`;
}

function fzsOffreHTML(activeName) {
    const esc = escapeHTML;
    const offres = fzsMesOffres(activeName);
    const t = offres[0];
    const recois = ((t && t.offering) || []).map(fzsPiece);
    const donnes = ((t && t.receiving) || []).map(fzsPiece);
    if (!recois.length || !donnes.length) return '<section class="fzs-part fzs-offre" hidden></section>';
    const age = t.date ? relativeTimeFr(t.date) : '';
    const quand = !age ? '' : /^\d/.test(age) ? `il y a ${age}` : age.toLowerCase();
    const noms = liste => liste.map(p => p.nom).join(', ');
    const n = offres.length;
    const compte = n > 1 ? `<span class="fzs-offre-n">${n} offres</span>` : '';
    const suite = n > 1 ? `<a class="fzs-offre-suite" href="trade.html?onglet=recus">${n > 2 ? `Voir les ${n - 1} autres offres` : 'Voir l’autre offre'}${fzsIcone('chevron', 15)}</a>` : '';
    return `<section class="fzs-part fzs-offre" aria-labelledby="fzsOffreTitre">
            ${fzsEntete('À toi de répondre', 'fzsOffreTitre', compte)}
            <div class="fzs-carte">
                <a class="fzs-offre-lien" href="trade.html?trade=${encodeURIComponent(t.id)}" aria-label="${esc(`Offre de ${t.fromTeam} : tu reçois ${noms(recois)}, tu donnes ${noms(donnes)}. Répondre`)}">
                    <span class="fzs-offre-haut">${fzsOffreCoteHTML(recois, 'Tu reçois', 'is-recu')}${fzsOffreCoteHTML(donnes, 'Tu donnes', 'is-donne')}<span class="fzs-offre-rond">${fzsIcone('echange', 17)}</span></span>
                    <span class="fzs-offre-bas">
                        <span class="fzs-offre-qui"><span class="fzs-offre-pc">À toi de répondre${compte}</span><b>${esc(t.fromTeam)}</b><small><span class="fzs-offre-tel">t’offre un échange${quand ? ', ' : ''}</span><span class="fzs-offre-pc">${esc(t.fromTeam)}${quand ? ' · ' : ''}</span>${esc(quand)}</small></span>
                        ${fzsOffreMinceHTML(recois, 'Tu reçois')}<span class="fzs-offre-fleche">${fzsIcone('echange', 18)}</span>${fzsOffreMinceHTML(donnes, 'Tu donnes')}
                        <span class="fzs-bouton">Répondre</span>
                    </span>
                </a>
                ${suite}
            </div>
        </section>`;
}

/* ---- Les offres d'échange ----
   Relues quand le serveur signale un échange, et au retour sur l'onglet
   après deux minutes : la tuile et la carte de l'offre suivent. */
const FZS_OFFRES_MS = 2 * 60 * 1000;
let fzsOffresLues = Date.now();
let fzsOffresMinuteur = null;

function fzsActualiserTuiles() {
    const bloc = document.querySelector('#fzSeasonHome .fzs-tuiles');
    if (bloc && fzsRangContexte) fzsRemplacer(bloc, fzsTuilesHTML(calTonight, fzsRangContexte.activeName));
}

async function fzsRelireOffres() {
    if (document.hidden || !fzsRangContexte || !document.getElementById('fzSeasonHome')) return;
    fzsOffresLues = Date.now();
    const cles = () => (userData.pendingTrades || []).map(t => t.id).join(',');
    const avant = cles();
    await loadPendingTrades();
    if (cles() === avant) return;
    fzsActualiserTuiles();
    fzsRemplacer(document.querySelector('#fzSeasonHome .fzs-offre'), fzsOffreHTML(fzsRangContexte.activeName));
}

(function fzsEcouterOffres(essai = 0) {
    const socket = window.fzSocketPartage && window.fzSocketPartage();
    if (!socket) {
        if (essai < 40) setTimeout(() => fzsEcouterOffres(essai + 1), 250);
        return;
    }
    ['tradePending', 'tradeUpdated'].forEach(nom => socket.on(nom, () => {
        clearTimeout(fzsOffresMinuteur);
        fzsOffresMinuteur = setTimeout(fzsRelireOffres, 600);
    }));
})();

/* La soirée se relit seule pendant les matchs : à chaque point qui tombe
   (pointsDirect.js le signale, voir fzdActualiserPointsDirect) et, tant
   qu'un match joue, toutes les 30 s. Onglet caché : rien. */
const FZS_SOIREE_MS = 30 * 1000;
let fzsSoireeMinuteur = null;
let fzsSoireeEnVol = false;
let fzsDepartMinuteur = null;

function fzsActualiserSoiree(tonight) {
    const root = document.getElementById('fzSeasonHome');
    if (!root || !fzsRangContexte) return;
    const bloc = root.querySelector('.fzs-mine');
    // Un joueur a marqué depuis le dernier passage : son chiffre roule (fzRoule.js).
    const avant = window.FZRoule ? FZRoule.releve(bloc) : null;
    const neuf = fzsRemplacer(bloc, fzsJoueursHTML(tonight, fzsRangContexte.activeName));
    if (avant && neuf !== bloc) FZRoule.depuis(avant, neuf);
    fzsActualiserTuiles();
    if (fzsRangContexte.h2h) fzsActualiserRang();
    fzsActualiserMatchs();
}

async function fzsRafraichirSoiree() {
    if (fzsSoireeEnVol || document.hidden || !document.getElementById('fzSeasonHome')) return;
    fzsSoireeEnVol = true;
    try {
        const tonight = await fetchTonightBoxscores();
        if (!document.getElementById('fzSeasonHome')) return;
        calTonight = tonight;
        fzsActualiserSoiree(tonight);
    } finally {
        fzsSoireeEnVol = false;
    }
}

/** Un match qui joue, ou qui devrait avoir commencé d'après le calendrier du jour. */
function fzsSoireeEnCours(tonight) {
    if ((tonight?.games || []).some(FZS_EN_DIRECT)) return true;
    const jour = calData?.days.find(d => d.date === todayISO());
    const maintenant = Date.now();
    return (jour?.games || []).some(g => ['FUT', 'PRE', 'LIVE', 'CRIT'].includes(g.state)
        && Date.parse(g.startTimeUTC) <= maintenant
        && !(tonight?.games || []).some(x => x.id === g.id && FZS_FINI(x)));
}

function fzsReglerSuiviSoiree(tonight) {
    const actif = fzsSoireeEnCours(tonight);
    if (actif && !fzsSoireeMinuteur) fzsSoireeMinuteur = setInterval(fzsRafraichirSoiree, FZS_SOIREE_MS);
    else if (!actif && fzsSoireeMinuteur) { clearInterval(fzsSoireeMinuteur); fzsSoireeMinuteur = null; }
    fzsPlanifierDepart();
}

/** À la prochaine mise au jeu, la soirée se relit et son suivi démarre. */
function fzsPlanifierDepart() {
    clearTimeout(fzsDepartMinuteur);
    fzsDepartMinuteur = null;
    const jour = calData?.days?.find(d => d.date === todayISO());
    const maintenant = Date.now();
    const prochain = ((jour && jour.games) || [])
        .map(g => Date.parse(g.startTimeUTC))
        .filter(t => Number.isFinite(t) && t > maintenant)
        .sort((a, b) => a - b)[0];
    if (!prochain) return;
    fzsDepartMinuteur = setTimeout(() => {
        fzsDepartMinuteur = null;
        fzsRafraichirSoiree().then(() => fzsReglerSuiviSoiree(calTonight));
    }, Math.min(prochain - maintenant + 5000, 6 * 60 * 60 * 1000));
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (fzsSoireeMinuteur) fzsRafraichirSoiree();
    if (Date.now() - fzsOffresLues > FZS_OFFRES_MS) fzsRelireOffres();
});

/* ---- Les meilleurs joueurs : la lecture ----
   /hot-players-lastNdays (en cache 15 min au serveur), la même lecture que
   la page Joueurs : 7 jours, 14, 30 ou 6 mois. Les points suivent le barème
   du pool : au cumulatif, buts + aides (et le barème des gardiens) ; en
   tête-à-tête, les points fantasy. */
const FZS_SEMAINE_MS = 10 * 60 * 1000;
const fzsLectures = new Map(); // jours → { data, lu, requete }

/** Les joueurs des N derniers jours : une lecture à la fois, gardée 10 minutes. */
function fzsChargerFenetre(jours) {
    const connu = fzsLectures.get(jours);
    if (connu && connu.requete) return connu.requete;
    if (connu && connu.lu && Date.now() - connu.lu < FZS_SEMAINE_MS) return Promise.resolve(connu.data);
    const entree = { data: connu ? connu.data : null, lu: connu ? connu.lu : 0, requete: null };
    fzsLectures.set(jours, entree);
    entree.requete = fetch(`${BASE_URL}/hot-players-last${jours}days`)
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null)
        .then(data => {
            // Un échec garde la lecture d'avant plutôt que de vider la section.
            if (data) entree.data = data;
            entree.lu = Date.now();
            entree.requete = null;
            return entree.data;
        });
    return entree.requete;
}

/** Ce qu'on a déjà lu d'une fenêtre, sans requête ; null avant la première lecture. */
function fzsLue(jours) {
    return (fzsLectures.get(jours) || {}).data || null;
}

function fzsPointsSemaine(p) {
    if (fzdPoolH2H()) return Math.round(p.totalFantasyPoints || 0);
    return p.position === 'G' ? goaliePoolPoints(p) : (p.points || 0);
}

/** Les joueurs triés au barème du pool, sans ceux qui n'ont rien marqué. */
function fzsTrierSemaine(liste) {
    return (liste || []).map(p => ({ ...p, pts: fzsPointsSemaine(p) }))
        .sort((a, b) => b.pts - a.pts || (b.totalFantasyPoints || 0) - (a.totalFantasyPoints || 0));
}

/** Qui possède quel joueur dans le pool actif : clé de nom → équipe. */
function fzsProprietaires() {
    const equipes = (FZPool.data() || {}).teams || {};
    const map = new Map();
    Object.entries(equipes).forEach(([equipe, td]) => {
        ['offensive', 'defensive', 'goalie', 'rookie'].forEach(cle => (td?.[cle] || []).forEach(nom => map.set(fzsCle(nom), equipe)));
    });
    return map;
}

function fzsLigneStats(p) {
    return p.position === 'G' ? `${p.wins || 0} V · ${p.saves || 0} ARR` : `${p.goals || 0} B · ${p.assists || 0} A`;
}

/** Le sigle du club actuel : le dernier d'un joueur échangé en cours de saison (« BOS,TOR »). */
function fzsClubActuel(abbrev) {
    return String(abbrev || '').split(',').pop().trim();
}

/* ---- Classement du pool ----
   Moi au milieu : trois équipes au téléphone, cinq au bureau, avec les points
   du soir et le total. En tête-à-tête, la fiche (victoires, défaites, nulles),
   dans l'ordre de la page Classement. */
/** Les `n` rangées autour de la mienne ; du haut si je n'y suis pas. */
function fzsFenetreRang(total, moi, n) {
    const debut = Math.max(0, Math.min((moi < 0 ? 0 : moi) - Math.floor(n / 2), total - n));
    return [debut, Math.min(total, debut + n)];
}

function fzsRangsLignes(activeName) {
    const pool = (userData.userPools || []).find(p => p.name === activeName);
    const scores = pool ? buildTeamScores(pool) : [];
    const prises = scores.filter(t => t.memberCount > 0);
    const equipes = prises.length ? prises : scores;
    if (!fzdPoolH2H()) {
        return equipes.map(t => ({ nom: t.teamName, moi: t.isCurrentUser, soir: t.live || 0, valeur: fzsPts(t.score) }));
    }
    const lu = window.FZMemo ? FZMemo.donnee(fzsVersusCle(activeName)) : null;
    const bilans = (lu && lu.bilans) || {};
    const diff = b => (b.pointsFor || 0) - (b.pointsAgainst || 0);
    return equipes.map(t => ({ nom: t.teamName, moi: t.isCurrentUser, soir: 0, b: bilans[t.teamName] || {} }))
        .sort((x, y) => (y.b.wins || 0) - (x.b.wins || 0) || diff(y.b) - diff(x.b))
        .map(t => ({ ...t, valeur: `${t.b.wins || 0}-${t.b.losses || 0}-${t.b.ties || 0}` }));
}

function fzsRangsHTML(activeName) {
    const esc = escapeHTML;
    const lignes = fzsRangsLignes(activeName);
    if (!lignes.length) return '<section class="fzs-part fzs-rangs" hidden></section>';
    const h2h = fzdPoolH2H();
    const moi = lignes.findIndex(l => l.moi);
    const [a, b] = fzsFenetreRang(lignes.length, moi, 5);
    const [ta, tb] = fzsFenetreRang(lignes.length, moi, 3);
    const soir = lignes.some(l => l.soir);
    const rangees = lignes.slice(a, b).map((l, i) => {
        const r = a + i;
        const club = fzsClubEquipe(l.nom);
        return `<li class="${[l.moi && 'is-moi', (r < ta || r >= tb) && 'is-loin'].filter(Boolean).join(' ')}"><a href="${esc(fzdMonEffectifHref(activeName, l.nom))}" aria-label="${esc(`${r + 1}. ${l.nom}${l.moi ? ', toi' : ''}, ${h2h ? `fiche ${l.valeur}` : `${l.valeur} points${l.soir ? `, +${fzsPts(l.soir)} ce soir` : ''}`}`)}">
                <span class="fzs-rangs-n">${r + 1}</span>
                <span class="fzs-rangs-logo">${club ? `<img src="teams/${esc(club)}.png" alt="" width="32" height="32" loading="lazy" onerror="this.remove()">` : ''}</span>
                <span class="fzs-rangs-nom">${esc(l.nom)}</span>
                ${soir ? `<span class="fzs-rangs-soir">${l.soir ? `+${fzsPts(l.soir)}` : ''}</span>` : ''}
                <b class="fzs-rangs-total">${esc(l.valeur)}</b>
            </a></li>`;
    }).join('');
    return `<section class="fzs-part fzs-rangs" aria-labelledby="fzsRangsTitre">
            ${fzsEntete('Classement', 'fzsRangsTitre', fzsLien(`classement.html?pool=${encodeURIComponent(activeName)}`, 'Tout voir'))}
            <div class="fzs-carte${h2h ? ' is-h2h' : ''}">
                <div class="fzs-rangs-tete" aria-hidden="true">${soir ? '<span>Ce soir</span>' : ''}<span>${h2h ? 'Fiche' : 'Total'}</span></div>
                <ol>${rangees}</ol>
            </div>
        </section>`;
}

function fzsActualiserRangs() {
    const bloc = document.querySelector('#fzSeasonHome .fzs-rangs');
    if (bloc && fzsRangContexte) fzsRemplacer(bloc, fzsRangsHTML(fzsRangContexte.activeName));
}

/* ---- Meilleurs joueurs ----
   Les fenêtres de l'ancien onglet « Meneurs » de la page Joueurs : 7 jours,
   14, 30 ou 6 mois. Sans choix de la personne, la plus courte qui a des
   joueurs (début de saison, pause des Fêtes) ; une fois choisie, elle tient
   tant que la page reste ouverte. Un filtre par position, les recrues et les
   joueurs libres du pool.

   Au téléphone, le podium en cartes aux couleurs des clubs, puis trois
   rangées ; au bureau, une liste calme de dix. */
const FZS_FENETRES = [[7, '7 jours'], [14, '14 jours'], [30, '30 jours'], [180, '6 mois']];
const FZS_FILTRES_JOUEURS = [
    ['tous', 'Tous'], ['libres', 'Libres'], ['att', 'Attaquants'], ['def', 'Défenseurs'], ['gar', 'Gardiens'], ['rec', 'Recrues']
];
const fzsMeilleurs = { jours: null, montre: 7, filtre: 'tous', jeton: 0 };

/** Tous les joueurs d'une fenêtre, sans doublon : la liste longue du serveur, ou ses quatre tableaux. */
function fzsReserve(data) {
    if (!data) return [];
    const parId = new Map();
    [data.tous, data.topPlayers, data.forwards, data.defensemen, data.goalies].forEach(liste =>
        (liste || []).forEach(p => { const id = String(p.playerId || p.playerName); if (!parId.has(id)) parId.set(id, p); }));
    return [...parId.values()];
}

/** Les dix meilleurs d'une fenêtre, au barème du pool, dans le filtre choisi. */
function fzsJoueursFenetre(data, filtre = fzsMeilleurs.filtre) {
    const proprios = fzsProprietaires();
    const garde = {
        libres: p => !proprios.has(fzsCle(p.playerName)),
        att: p => p.position !== 'D' && p.position !== 'G',
        def: p => p.position === 'D',
        gar: p => p.position === 'G',
        rec: p => !!(getPlayerStats(p.playerName) || {}).isRookie
    }[filtre];
    return fzsTrierSemaine(garde ? fzsReserve(data).filter(garde) : fzsReserve(data)).filter(p => p.pts > 0).slice(0, 10);
}

const FZS_MEILLEURS_OS = `<ul class="fzs-podium" aria-busy="true">${'<li class="fzs-top-card is-bone"></li>'.repeat(3)}</ul>
            <div class="fzs-carte"><ul class="fzs-joueurs">${'<li class="fzs-joueur is-bone"><span class="fzd-off-face"></span><span class="fzs-joueur-txt"><span></span><span></span></span></li>'.repeat(3)}</ul></div>`;

function fzsMeilleursHTML() {
    const jours = fzsMeilleurs.jours || fzsMeilleurs.montre;
    const puces = FZS_FILTRES_JOUEURS.map(([k, libelle]) =>
        `<button type="button" class="fzs-puce" data-fzs-filtre="${k}" aria-pressed="${k === fzsMeilleurs.filtre}"><span>${libelle}</span></button>`).join('');
    return `<section class="fzs-part fzs-top" aria-labelledby="fzsTopTitre">
            ${fzsEntete('Meilleurs joueurs', 'fzsTopTitre', fzsLien('stats.html', 'Tout voir'))}
            <div class="fzs-filtres" role="group" aria-label="Période et filtres">
                <span class="fzs-periode"><select data-fzs-fenetre aria-label="Période">${FZS_FENETRES.map(([j, libelle]) =>
                    `<option value="${j}"${j === jours ? ' selected' : ''}>${libelle}</option>`).join('')}</select>${fzsIcone('bas', 15)}</span>
                <i aria-hidden="true"></i>${puces}
            </div>
            <div class="fzs-top-zone">${FZS_MEILLEURS_OS}</div>
        </section>`;
}

/** Une carte du podium : le bloc du club, la photo qui dépasse, la médaille du rang et l'équipe qui a le joueur. */
function fzsPodiumHTML(p, i, proprio, mien) {
    const esc = escapeHTML;
    const club = fzsClubActuel(p.teamAbbrev);
    const ton = fzsTonClub(club);
    const nom = fzsNomFamille(p.playerName);
    const taille = nom.length > 12 ? ' class="is-tres-long"' : nom.length > 9 ? ' class="is-long"' : '';
    return `<li class="fzs-top-card" style="--club:${ton};--bande:${shadeHex(ton, -0.4)}"${fzsAttrsJoueur(p.playerName, p.playerId)}>
                <img class="fzs-top-mug" src="${esc(p.headshot || '')}" alt="" loading="lazy" data-no-lazy onerror="this.remove()">
                <span class="fzs-top-rank is-${['or', 'argent', 'bronze'][i]}">${i + 1}</span>
                <b class="fzs-top-pts">${fzsPts(p.pts)}</b>
                <span class="fzs-vedette-bas"><strong${taille} title="${esc(p.playerName)}">${esc(nom)}</strong><small>${esc(fzsLigneStats(p))}</small><small class="fzs-top-qui">${esc(mien ? 'À toi' : proprio || 'Libre')}</small></span>
            </li>`;
}

/** Le podium et la liste d'une fenêtre, ou une phrase quand elle n'a personne. */
function fzsMeilleursCorpsHTML(joueurs, jours) {
    if (!joueurs.length) {
        const libelle = jours === 180 ? '6 derniers mois' : `${jours} derniers jours`;
        const qui = { libres: 'Aucun joueur libre', att: 'Aucun attaquant', def: 'Aucun défenseur', gar: 'Aucun gardien', rec: 'Aucune recrue' }[fzsMeilleurs.filtre] || 'Aucun joueur';
        return `<div class="fzs-carte"><p class="fzs-rien">${qui} n’a marqué dans les ${libelle}.</p></div>`;
    }
    const proprios = fzsProprietaires();
    const moi = FZPool.team().name;
    const qui = p => proprios.get(fzsCle(p.playerName));
    return `<ul class="fzs-podium">${joueurs.slice(0, 3).map((p, i) => fzsPodiumHTML(p, i, qui(p), qui(p) === moi)).join('')}</ul>
            <div class="fzs-carte${joueurs.length <= 3 ? ' is-podium-seul' : ''}"><ul class="fzs-joueurs">${joueurs.map((p, i) => fzsJoueurHTML({
                rang: i + 1, nom: p.playerName, id: p.playerId, visage: offPlayerFaceHTML(p.playerName, fzsClubActuel(p.teamAbbrev), p.playerId, p.headshot),
                pos: fzsPosition(p.position), sous: qui(p) === moi ? 'À toi' : qui(p) || 'Libre', ton: qui(p) === moi ? 'is-moi' : '',
                stat: fzsLigneStats(p), pts: fzsPts(p.pts)
            }, i < 3 ? 'is-podium' : i > 5 ? 'is-plus-tel' : '')).join('')}</ul></div>`;
}

function fzsRemplirMeilleurs(joueurs, jours) {
    const bloc = document.querySelector('#fzSeasonHome .fzs-top');
    if (!bloc) return;
    fzsMeilleurs.montre = jours;
    bloc.querySelector('[data-fzs-fenetre]').value = String(jours);
    const zone = bloc.querySelector('.fzs-top-zone');
    zone.classList.remove('fz-patiente');
    zone.innerHTML = fzsMeilleursCorpsHTML(joueurs, jours);
}

/**
 * Lit puis dessine la fenêtre choisie. Sans choix, essaie les fenêtres dans
 * l'ordre jusqu'à la première qui a des joueurs ; aucune n'en a : la section
 * se cache, comme avant. Un clic pendant la lecture l'emporte (jeton).
 */
async function fzsRendreMeilleurs() {
    const jeton = ++fzsMeilleurs.jeton;
    const choisi = fzsMeilleurs.jours;
    const essais = choisi ? [choisi] : FZS_FENETRES.map(([j]) => j);
    for (const jours of essais) {
        const data = await fzsChargerFenetre(jours);
        if (jeton !== fzsMeilleurs.jeton) return;
        if (choisi || fzsJoueursFenetre(data, 'tous').length) { fzsRemplirMeilleurs(fzsJoueursFenetre(data), jours); return; }
    }
    const bloc = document.querySelector('#fzSeasonHome .fzs-top');
    if (bloc) bloc.hidden = true;
}

/** Une période : la fenêtre déjà lue s'affiche tout de suite ; sinon la liste pâlit le temps de la lire. */
function fzsChoisirFenetre(jours) {
    fzsMeilleurs.jours = jours;
    const lue = fzsLue(jours);
    if (lue) fzsRemplirMeilleurs(fzsJoueursFenetre(lue), jours);
    else document.querySelector('#fzSeasonHome .fzs-top-zone')?.classList.add('fz-patiente');
    // Relit au besoin (plus de 10 minutes) et redessine ; sans requête si la fenêtre est fraîche.
    fzsRendreMeilleurs();
}

/** Un filtre : la même fenêtre, d'autres joueurs, sans requête. */
function fzsChoisirFiltre(filtre) {
    fzsMeilleurs.filtre = filtre;
    document.querySelectorAll('#fzSeasonHome [data-fzs-filtre]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fzsFiltre === filtre)));
    const jours = fzsMeilleurs.jours || fzsMeilleurs.montre;
    const lue = fzsLue(jours);
    if (lue) fzsRemplirMeilleurs(fzsJoueursFenetre(lue), jours);
}

/* ---- Créer ou rejoindre un pool ----
   Deux boutons discrets, au style des tuiles Mon équipe / Échanges : on
   peut lancer ou joindre un autre pool sans passer par le menu. Au bureau,
   la barre « Mes pools » les porte déjà. */
function fzsAutresPoolsHTML() {
    return `<nav class="fzs-pools" aria-label="Créer ou rejoindre un pool">
            <a class="fzs-pool-btn" href="creer-pool.html">${fzsIcone('plus', 18)}<strong>Créer un pool</strong></a>
            <a class="fzs-pool-btn" href="rejoindre-pool.html">${fzsIcone('entrer', 18)}<strong>Rejoindre un pool</strong></a>
        </nav>`;
}

/* ---- Trios LNH ----
   Une tuile par club, vers son alignement (statsLineup.js) : mes clubs
   d'abord, ceux où j'ai le plus de joueurs en tête. Deux rangées qui glissent
   au téléphone, les 32 clubs d'un coup au bureau. */
function fzsTriosHTML() {
    const esc = escapeHTML;
    const clubs = typeof FZH_AL_CLUBS !== 'undefined' ? FZH_AL_CLUBS : [];
    const url = typeof FZH_LINES_URL !== 'undefined' ? FZH_LINES_URL : 'stats.html?onglet=alignements';
    const miens = new Map();
    activeRosterNames().forEach(n => { const c = fzsClubActuel(getPlayerStats(n)?.teamAbbrev); if (c) miens.set(c, (miens.get(c) || 0) + 1); });
    const ordre = [...clubs].sort((a, b) => (miens.get(b[0]) || 0) - (miens.get(a[0]) || 0) || a[0].localeCompare(b[0]));
    return `<section class="fzs-part fzs-trios" aria-labelledby="fzsTriosTitre">
            ${fzsEntete('Trios LNH', 'fzsTriosTitre', fzsLien(url, 'Paires et unités spéciales'))}
            <ul class="fzs-trios-liste" aria-label="Choisir un club">${ordre.map(([code, nom]) => `
                <li><a class="fzs-trio" href="${esc(url)}&amp;equipe=${esc(code)}" title="${esc(nom)}" aria-label="Trios : ${esc(nom)}">
                    <img src="teams/${esc(code)}.png" alt="" width="38" height="38" loading="lazy" onerror="this.style.visibility='hidden'"><span>${esc(code)}</span>
                </a></li>`).join('')}
            </ul>
        </section>`;
}

/* ---- Alignements des 32 clubs (accueil du repêchage, accueil-draft.js) ----
   Le choix d'un club ouvre son alignement à l'onglet Alignements des Stats
   (statsLineup.js) ; le dernier club consulté y est retenu, on le marque. */
function fzsAlignementsHTML() {
    const esc = escapeHTML;
    const clubs = typeof FZH_AL_CLUBS !== 'undefined' ? FZH_AL_CLUBS : [];
    const url = typeof FZH_LINES_URL !== 'undefined' ? FZH_LINES_URL : 'stats.html?onglet=alignements';
    let dernier = null;
    try { dernier = localStorage.getItem('fzLineupTeam'); } catch (e) { /* navigation privée */ }
    return `<section class="fzs-sec fzs-lines" aria-labelledby="fzsLinesTitre">
            <header class="fzs-sh">${fzsIcone('trios')}<h2 id="fzsLinesTitre">Trios LNH</h2>${fzsPastille('32 clubs')}</header>
            <ul class="fzs-lines-grid" aria-label="Choisir un club">${clubs.map(([code, nom]) => `
                <li><a class="fzs-club${code === dernier ? ' is-sel' : ''}" href="${esc(url)}&amp;equipe=${esc(code)}" title="${esc(nom)}" aria-label="Alignement : ${esc(nom)}">
                    <img src="teams/${esc(code)}.png" alt="" width="30" height="30" loading="lazy" onerror="this.style.visibility='hidden'"><span>${esc(code)}</span>
                </a></li>`).join('')}
            </ul>
            ${fzsPied(url, 'Trios, paires et unités spéciales')}
        </section>`;
}

/* ---- Clics délégués : filtres, listes repliées et fiches ---- */
document.addEventListener('click', e => {
    const root = document.getElementById('fzSeasonHome');
    if (!root || !root.contains(e.target)) return;
    const filtre = e.target.closest('[data-fzs-filtre]');
    if (filtre) { fzsChoisirFiltre(filtre.dataset.fzsFiltre); return; }
    const plier = e.target.closest('[data-fzs-plier]');
    if (plier) {
        const matchs = plier.dataset.fzsPlier === 'matchs';
        if (matchs) fzsTousMatchs = !fzsTousMatchs; else fzsTousMesJoueurs = !fzsTousMesJoueurs;
        const sel = matchs ? '.fzs-games' : '.fzs-mine';
        fzsRemplacer(root.querySelector(sel), matchs ? fzsMatchsHTML(calTonight) : fzsJoueursHTML(calTonight, fzsRangContexte.activeName));
        if (!(matchs ? fzsTousMatchs : fzsTousMesJoueurs)) root.querySelector(sel)?.scrollIntoView({ block: 'nearest' });
        return;
    }
    const joueur = e.target.closest('[data-fzs-joueur]');
    if (joueur && !e.target.closest('a') && typeof fzhOpenPlayerCareer === 'function') {
        fzhOpenPlayerCareer(joueur.dataset.fzsJoueur, joueur.dataset.fzsNom);
    }
});
document.addEventListener('change', e => {
    const periode = e.target.closest?.('#fzSeasonHome [data-fzs-fenetre]');
    if (periode) fzsChoisirFenetre(Number(periode.value));
});
document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const joueur = e.target.closest?.('#fzSeasonHome [data-fzs-joueur]');
    if (!joueur || typeof fzhOpenPlayerCareer !== 'function') return;
    e.preventDefault();
    fzhOpenPlayerCareer(joueur.dataset.fzsJoueur, joueur.dataset.fzsNom);
});

function renderSeasonHome({ tonight, movement, activeName }) {
    const state = fzdHeroState(tonight);
    if (!state || state.mode === 'draft' || fzdSeasonStarted() === false) {
        fzsReset();
        return false;
    }
    fzdRestoreCalendar();
    document.getElementById('fzMobileHome').innerHTML = '';
    fzdStopHeroTimer('fzDashHero');
    fzdStopHeroTimer('fzmHeroSlot');
    const section = document.getElementById('fzDashSection');
    section.classList.add('is-season');
    document.body.classList.add('fz-season-page');
    let root = document.getElementById('fzSeasonHome');
    if (!root) {
        root = document.createElement('div');
        root.id = 'fzSeasonHome';
        root.className = 'fzs';
        section.querySelector('.fz-dash').appendChild(root);
    }
    const estH2H = fzdPoolH2H();
    if (estH2H) fzsRangContexte = { activeName, movement, live: 0, h2h: true };
    // Au téléphone, une colonne dans l'ordre de la maquette V19 ; au bureau, une
    // grille : ma position et les tuiles à gauche, le classement à droite, puis
    // le reste sur toute la largeur (accueil-season.css). Le bandeau d'histoires
    // (« histoires ») reste caché ici : on ne lui prend que son direct, pour les
    // matchs. Le calendrier, lui, n'a pas d'emplacement : son horaire du jour
    // nourrit les matchs et mes joueurs.
    root.innerHTML = `
        ${estH2H ? fzsVersusHTML(activeName) : fzsHeroHTML(activeName, movement)}
        ${fzsTuilesHTML(tonight, activeName)}
        ${fzsJoueursHTML(tonight, activeName)}
        ${fzsOffreHTML(activeName)}
        ${fzsMatchsHTML(tonight)}
        ${fzsRangsHTML(activeName)}
        ${fzsMeilleursHTML()}
        ${fzsTriosHTML()}
        ${fzsAutresPoolsHTML()}
        <div class="fzs-slot" data-fz-bloc="histoires" hidden></div>`;
    fzdPlaceCalendar();
    if (estH2H) fzsChargerVersus(activeName);
    fzsChargerFeuilleHier();
    // Les absents quittent les vedettes dès que la liste des blessés est là.
    fzsChargerBlessures().then(() => { if (fzsRangContexte?.activeName === activeName) fzsActualiserSoiree(calTonight); });
    fzsRendreMeilleurs();
    fzsReglerSuiviSoiree(tonight);
    fzsReglerTic();
    return true;
}

/* ---- Versus (tête-à-tête) ----
   Dans un pool tête-à-tête, « Ma position » laisse la place au duel de la
   semaine : mon équipe à gauche, l'adversaire à droite, chacune avec son
   écusson (le club repêché) et ses points de la semaine. Le duel en cours, sinon le prochain, sinon le
   dernier joué — la règle vit dans lib/duelAccueil.js.

   Le calendrier (/h2h/season-schedule) donne l'adversaire et les bilans ;
   /h2h/current-week-scores, les points de la semaine en cours. Les deux
   restent en mémoire dans l'onglet (FZMemo) : revenir à l'accueil redessine
   la carte tout de suite, puis la relit. Les points du soir viennent du
   direct de l'accueil (calTonight), sans requête de plus. */
const FZS_MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
function fzsJourCourt(iso) {
    if (!iso) return '';
    const [a, m, j] = String(iso).slice(0, 10).split('-').map(Number);
    return a ? `${j} ${FZS_MOIS[m - 1]}` : '';
}

const FZS_VS_FRAIS_MS = 3 * 60 * 1000;
let fzsVersusLu = { pool: null, at: 0, enVol: false };

function fzsVersusCle(pool) { return `fzs:versus:${pool}`; }

/** La fiche d'un club nommé au long (« Montréal Canadiens »), ou null. */
function fzsFicheClub(club) {
    const utah = c => (c === 'utahmammoth' ? 'utahhockeyclub' : c === 'utahhockeyclub' ? 'utahmammoth' : c);
    return (club && ((userData.teamsData && userData.teamsData.teams) || [])
        .find(t => [fzsCle(club), utah(fzsCle(club))].includes(fzsCle(t.teamFullName)))) || null;
}

/** Le club repêché d'une équipe du pool (son abréviation), ou null. */
function fzsClubEquipe(nom) {
    const td = (((window.FZPool && FZPool.data()) || {}).teams || {})[nom] || {};
    return (fzsFicheClub((td.teams || [])[0]) || {}).teamAbbrev || null;
}

/** L'écusson d'une équipe : son club repêché, sinon ses initiales. */
function fzsEcussonEquipe(nom) {
    const abbr = fzsClubEquipe(nom);
    const initiales = String(nom || '?').trim().split(/\s+/).slice(0, 2).map(m => m.charAt(0)).join('').toUpperCase();
    // Les initiales s'affichent (::after) seulement sans image : un écusson
    // introuvable s'efface et les laisse paraître.
    return `<span class="fzs-vs-logo" data-i="${escapeHTML(initiales)}">${abbr
        ? `<img src="teams/${escapeHTML(abbr)}.png" alt="" onerror="this.remove()">` : ''}</span>`;
}

/**
 * Les deux couleurs du liseré : la première couleur de chaque club. Deux clubs
 * presque de la même couleur (Montréal et Colorado) : l'adversaire prend sa
 * seconde. Un gris sans club. Une couleur presque noire est éclaircie pour se
 * voir sur la carte sombre.
 */
function fzsCouleursDuel(monClub, sonClub) {
    const GRIS = ['#6B7378', '#8995A8'];
    const [a] = monClub ? getTeamColors(monClub) : GRIS;
    const [b1, b2] = sonClub ? getTeamColors(sonClub) : [GRIS[1], GRIS[0]];
    const rvb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const ecart = (x, y) => Math.hypot(...rvb(x).map((v, i) => v - rvb(y)[i]));
    const b = b2 && ecart(a, b1) < 90 && ecart(a, b2) > ecart(a, b1) ? b2 : b1;
    const visible = hex => {
        let c = hex;
        for (let i = 0; i < 8 && hexLuminance(c) < 0.05; i++) c = shadeHex(c, 0.14);
        return c;
    };
    return [visible(a), visible(b)];
}

/** Les lignes du soir d'une équipe, au barème du tête-à-tête. */
function fzsSoirEquipe(nom) {
    const td = (((window.FZPool && FZPool.data()) || {}).teams || {})[nom] || {};
    const noms = new Set([...(td.offensive || []), ...(td.defensive || []), ...(td.goalie || []), ...(td.rookie || [])]);
    const tonight = (typeof calTonight !== 'undefined' && calTonight) || {};
    const jeux = new Map((tonight.games || []).map(g => [g.id, g]));
    return (tonight.players || []).filter(p => noms.has(p.playerName)).map(p => ({
        pts: fzdPointsCeSoir(p), goals: p.goals, assists: p.assists,
        enCours: !FZS_FINI(jeux.get(p.gameId))
    }));
}

/* ---- Chances de gagner ----
   Refaites à chaque redessin : un but, un match qui avance, une blessure
   annoncée les font bouger. Le calcul vit dans lib/duelAccueil.js (le même
   que l'estimation des Duels) ; ici, on rassemble ses entrées : la ligne du
   relevé de chaque joueur (vraie moyenne de FPts, forme), les matchs restants
   de son club d'ici la fin de la semaine (horaire LNH, adversaires), sa
   blessure (injuries.js, chargé seulement pour un pool tête-à-tête) et, pour
   un gardien, sa part des départs. */
const FZS_VS_HORAIRE_MS = 30 * 60 * 1000;
function fzsHoraireVersus() {
    return window.FZMemo ? FZMemo.donnee(`fzs:vs:horaire:${todayISO()}`, FZS_VS_HORAIRE_MS) : null;
}

async function fzsChargerHoraireVersus() {
    if (fzsHoraireVersus()) return;
    const h = await fetch(`${BASE_URL}/schedule/${todayISO()}`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const jours = ((h && h.days) || []).map(d => ({ date: d.date, games: (d.games || []).map(g => ({
        id: g.id, state: g.state, away: g.away && g.away.abbrev, home: g.home && g.home.abbrev })) }));
    if (jours.length && window.FZMemo) FZMemo.ecrire(`fzs:vs:horaire:${todayISO()}`, jours);
}

/** La liste des blessés, une fois par page, et relue après 15 minutes. */
let fzsBlessuresLues = 0;
let fzsScriptBlessures = null;
function fzsChargerBlessures() {
    const relire = () => {
        if (typeof loadInjuries !== 'function') return Promise.resolve();
        if (Date.now() - fzsBlessuresLues > 15 * 60 * 1000 && window.injState) injState.promise = null;
        fzsBlessuresLues = Date.now();
        return loadInjuries();
    };
    if (typeof loadInjuries === 'function') return relire();
    // Une seule balise, même si la carte Versus et la page le demandent ensemble ;
    // après un échec, la demande suivante réessaie.
    fzsScriptBlessures ??= new Promise(resolve => {
        const script = document.createElement('script');
        script.src = 'injuries.js?v=20261117a';
        script.onload = resolve;
        script.onerror = () => { fzsScriptBlessures = null; resolve(); };
        document.head.appendChild(script);
    });
    return fzsScriptBlessures.then(relire);
}

/** Les chances de chaque côté, ou null s'il manque de quoi les calculer. */
function fzsChancesVersus(duel, mesPoints, sesPoints) {
    const horaire = fzsHoraireVersus();
    if (!horaire || !window.FZDuelAccueil || duel.mode === 'termine') return null;
    const D = FZDuelAccueil;
    const auj = todayISO();
    const fin = String(duel.fin || '').slice(0, 10);
    const debut = String(duel.debut || '').slice(0, 10);
    const direct = new Map((((typeof calTonight !== 'undefined' && calTonight) || {}).games || []).map(g => [g.id, g]));
    // Matchs restants de chaque club d'ici la fin de la semaine du duel (fin
    // comprise), un match en cours pour ce qu'il en reste.
    const lendemain = jour => { const d = new Date(`${jour}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
    const restants = D.matchsDesClubs(horaire, {
        debut: debut && debut > auj ? debut : auj,
        fin: fin ? lendemain(fin) : null,
        aujourdhui: auj,
        etatDe: g => { const vivant = direct.get(g.id); return vivant ? { ...vivant, state: vivant.state } : g; }
    });
    const clubs = new Map((((userData.teamsData && userData.teamsData.teams) || [])).map(t => [t.teamAbbrev, t]));
    const blessureDe = (n, club) => (typeof getPlayerInjury === 'function' ? getPlayerInjury(n, club) : null);
    // La part des départs de chaque gardien, par club : un blessé laisse les siens aux autres.
    const parts = new Map();
    const gardiens = new Map();
    ((userData.statsData && userData.statsData.players) || []).forEach(l => {
        if (String(l.position || '').toUpperCase() !== 'G' || !l.teamAbbrev) return;
        if (!gardiens.has(l.teamAbbrev)) gardiens.set(l.teamAbbrev, []);
        gardiens.get(l.teamAbbrev).push(l);
    });
    gardiens.forEach((lignes, club) => D.partsDesGardiens(lignes, (clubs.get(club) || {}).gamesPlayed,
        l => D.disponibilite(blessureDe(l.playerName, club)) === 0).forEach((v, l) => parts.set(l.playerName, v)));
    const equipe = nom => {
        const td = (((window.FZPool && FZPool.data()) || {}).teams || {})[nom] || {};
        return [...(td.offensive || []), ...(td.defensive || []), ...(td.goalie || []), ...(td.rookie || [])].map(n => {
            const st = statsSelonBareme(getPlayerStats(n), ((window.FZPool && FZPool.data()) || {}).bareme);
            if (!st || !st.teamAbbrev) return { moyenne: 0, variance: 0, matchs: 0 };
            // Même estimation que les Duels (lib/duelAccueil.js estimerMatchs).
            const e = D.estimerMatchs(st, restants[st.teamAbbrev] || [], {
                clubs, matchsDuClub: (clubs.get(st.teamAbbrev) || {}).gamesPlayed,
                blessure: blessureDe(n, st.teamAbbrev), gardien: parts.get(st.playerName) || null
            });
            return { moyenne: e.moyenne, variance: e.variance, matchs: e.matchs };
        });
    };
    return D.chancesVersus({ points: mesPoints, joueurs: equipe(duel.moi.nom) }, { points: sesPoints, joueurs: equipe(duel.adversaire.nom) });
}

/**
 * La carte du duel (maquette V22, 3E « Liseré ») : les écussons des clubs
 * repêchés en miroir, le pointage de la semaine au centre, mes chances de
 * gagner dans une pastille dessous, les noms en bas, et un filet aux couleurs
 * des deux clubs. Toute la carte est le bouton. Suit le thème de la page.
 * Tirée de la mémoire ; un squelette avant la première lecture.
 */
function fzsVersusHTML(activeName) {
    const esc = escapeHTML;
    const href = `classement.html?pool=${encodeURIComponent(activeName)}&amp;h2h=duel`;
    const lu = window.FZMemo ? FZMemo.donnee(fzsVersusCle(activeName)) : null;
    const monNom = (FZPool.team() || {}).name || '';
    const monClub = fzsClubEquipe(monNom);
    const carte = ({ classe = '', aria, sonClub = null, moi, centre, lui }) => {
        const [a, b] = fzsCouleursDuel(monClub, sonClub);
        return `<a class="fzs-hero fzs-vs${classe}" href="${href}" aria-label="${esc(aria)}" style="--vs-a:${a};--vs-b:${b}">
            <span class="fzs-vs-cote">${moi}</span>
            <span class="fzs-vs-centre">${centre}</span>
            <span class="fzs-vs-cote is-opp">${lui}</span>
        </a>`;
    };
    const nom = n => `<span class="fzs-vs-nom${n.length > 14 ? ' is-long' : ''}">${esc(n)}</span>`;
    if (!lu || !lu.duel) {
        if (lu && lu.vide) {
            return `<a class="fzs-hero fzs-vs is-empty" href="${href}" aria-label="Voir les duels">
                <span class="fzs-vs-empty">Le calendrier des duels sera prêt une fois le repêchage terminé.</span>
            </a>`;
        }
        return carte({
            classe: ' is-loading', aria: 'Voir le duel', moi: fzsEcussonEquipe(monNom) + nom(monNom),
            centre: '<span class="fz-bone fzs-vs-os"></span><span class="fz-bone fzs-vs-os is-puce"></span>',
            lui: '<span class="fzs-vs-logo fz-bone"></span><span class="fz-bone fzs-vs-os is-nom"></span>'
        });
    }
    const duel = lu.duel;
    const direct = lu.direct || {};
    const enCours = duel.mode === 'encours';
    const avenir = duel.mode === 'avenir';
    const cote = (n, points, joueurs) => ({ nom: n, ...FZDuelAccueil.coteVersus(points, joueurs, enCours ? fzsSoirEquipe(n) : []) });
    const moi = cote(duel.moi.nom, direct.moi != null ? direct.moi : duel.moi.points, direct.mesJoueurs);
    const lui = cote(duel.adversaire.nom, direct.adversaire != null ? direct.adversaire : duel.adversaire.points, direct.sesJoueurs);

    // La pastille : mes chances pendant la semaine ; avant, le jour où elle
    // commence ; après, son résultat.
    const chances = enCours ? fzsChancesVersus(duel, moi.points, lui.points) : null;
    const score = c => `<b class="${!avenir && c.points < (c === moi ? lui : moi).points ? 'is-behind' : ''}">${avenir ? '–' : fzsDecimale(fzsPts(c.points))}</b>`;
    const issue = { victoire: 'Victoire', defaite: 'Défaite', nulle: 'Nulle' }[duel.issue] || 'Terminé';
    const bon = chances ? chances.moi >= 50 : !avenir && !enCours && duel.issue === 'victoire';
    const texte = chances ? `${chances.moi}&nbsp;%` : avenir ? `dès le ${fzsJourCourt(duel.debut)}`
        : enCours ? `Sem. ${duel.semaine}` : `${issue}${duel.finalise ? '' : ' · provisoire'}`;
    const puce = `<span class="fzs-vs-puce${bon ? ' is-bon' : ''}"${chances ? ' title="Tes chances de gagner"' : ''}>${texte}</span>`;
    const resume = avenir ? `Semaine ${duel.semaine} contre ${lui.nom}, à venir`
        : `Semaine ${duel.semaine} : ${fzsPts(moi.points)} à ${fzsPts(lui.points)} contre ${lui.nom}`
            + (chances ? `. Chances de gagner : ${chances.moi} %` : enCours ? '' : `. ${issue}`);
    return carte({
        aria: `${resume}. Voir le duel`, sonClub: fzsClubEquipe(lui.nom),
        moi: fzsEcussonEquipe(moi.nom) + nom(moi.nom),
        centre: `<span class="fzs-vs-score">${score(moi)}<i>:</i>${score(lui)}</span>${puce}`,
        lui: fzsEcussonEquipe(lui.nom) + nom(lui.nom)
    });
}

function fzsRedessinerVersus(activeName) {
    const bloc = document.querySelector('#fzSeasonHome .fzs-hero');
    fzsRemplacer(bloc, fzsVersusHTML(activeName));
}

/** Relit le calendrier et les points de la semaine, puis redessine la carte. */
async function fzsChargerVersus(activeName) {
    if (!window.FZDuelAccueil || fzsVersusLu.enVol) return;
    fzsVersusLu = { pool: activeName, at: Date.now(), enVol: true };
    const lire = url => fetch(url, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const q = encodeURIComponent(activeName);
    // L'horaire et les blessés arrivent à leur rythme ; la carte se redessine
    // dès que chacun est là (les chances apparaissent alors).
    const redessiner = () => { if (fzsRangContexte && fzsRangContexte.activeName === activeName) fzsRedessinerVersus(activeName); };
    fzsChargerHoraireVersus().then(redessiner);
    fzsChargerBlessures().then(redessiner);
    try {
        const cal = await lire(`${BASE_URL}/h2h/season-schedule?poolName=${q}`);
        if (!cal) return; // réseau ou base en réveil : la carte garde ce qu'elle avait
        const equipe = cal.monEquipe || (FZPool.team() || {}).name;
        const duel = cal.status === 'ok' ? FZDuelAccueil.duelAAfficher(cal.weeks, equipe) : null;
        const bilans = {};
        (cal.teams || []).forEach(t => { if (t.record) bilans[t.name] = t.record; });
        let direct = null;
        if (duel && duel.mode === 'encours') {
            const sem = await lire(`${BASE_URL}/h2h/current-week-scores?poolName=${q}`);
            const carte = sem && (sem.matchups || []).find(m => m.team1 === equipe || m.team2 === equipe);
            if (carte) {
                const premier = carte.team1 === equipe;
                direct = {
                    moi: Number(premier ? carte.team1Points : carte.team2Points) || 0,
                    adversaire: Number(premier ? carte.team2Points : carte.team1Points) || 0,
                    // Seuls les chiffres utiles : la mémoire de l'onglet reste petite.
                    mesJoueurs: ((premier ? carte.team1Players : carte.team2Players) || []).map(j => ({ goals: j.goals, assists: j.assists, matchs: j.matchs })),
                    sesJoueurs: ((premier ? carte.team2Players : carte.team1Players) || []).map(j => ({ goals: j.goals, assists: j.assists, matchs: j.matchs }))
                };
            }
        }
        if (window.FZMemo) FZMemo.ecrire(fzsVersusCle(activeName), duel ? { duel, bilans, direct } : { vide: true });
        if (fzsRangContexte && fzsRangContexte.activeName === activeName) { fzsRedessinerVersus(activeName); fzsActualiserRangs(); }
    } finally {
        fzsVersusLu.enVol = false;
    }
}
