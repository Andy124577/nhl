/* ============================================================
   ACCUEIL DE SAISON — maquette « 6b Éditorial » (Fantazy Accueil Final)
   ------------------------------------------------------------
   De haut en bas : ma position (ou mon duel, en tête-à-tête), les tuiles Mon
   équipe et Échanges, mes vedettes ce soir et mes autres joueurs, les matchs
   ce soir, les meilleurs joueurs (7 jours, 14, 30 ou 6 mois), l'activité de la ligue, les meneurs de la ligue, les
   classements de la semaine par position, les alignements des 32 clubs et,
   tout en bas, À lire.

   Une colonne au téléphone, deux au bureau (accueil-season.css). Les deux
   thèmes passent par les mêmes jetons --s-*.

   Données : rien de neuf côté serveur. Le rang et le total viennent du
   pool (buildTeamScores), la soirée de /tonight-boxscores et du calendrier
   du jour (calData), le direct des matchs du bandeau d'histoires
   (storySlides, accueil.js), les meilleurs joueurs de /hot-players-lastNdays,
   les meneurs de /stats-leaders (déjà lus par accueil.js), la vie
   de la ligue de fzhChargerLigue (accueil-watch.js) et les actualités de
   renderHomeNews (accueil.js), dans l'emplacement « actualites ».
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
    crosse: '<path d="M14 3v11.5a2.5 2.5 0 0 1-2.5 2.5H5"/><path d="M4 21h7"/><circle cx="18.5" cy="19" r="1.6"/>',
    trophee: '<path d="M8 4h8v5a4 4 0 0 1-8 0Z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4"/>',
    fil: '<path d="M5 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-6l-4 3.5V15H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><path d="M21 9v8.5L18.5 15"/>',
    rangs: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 5l1.5-1v5M3.8 15.5a1.4 1.4 0 0 1 2.6.6c0 1-2.6 2-2.6 3h2.8"/>',
    trios: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M9.5 4v16M14.5 10v10"/>',
    duel: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M9.5 6.5 13 3h3v3l-3.5 3.5"/>',
    etoile: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z"/>',
    echange: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>'
};
function fzsIcone(nom, taille = 22) {
    return `<svg class="fzs-ico" width="${taille}" height="${taille}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${FZS_ICONES[nom] || ''}</svg>`;
}

/** L'en-tête d'une section : pictogramme, titre, et une pastille ou un lien à droite. */
function fzsTete(icone, titre, droite = '') {
    return `<header class="fzs-sh">${icone ? fzsIcone(icone) : ''}<h2>${titre}</h2>${droite}</header>`;
}
const fzsPastille = texte => `<span class="fzs-chip">${texte}</span>`;
/** Le lien pleine largeur qui ferme une section. */
const fzsPied = (href, libelle) => `<a class="fzs-foot" href="${escapeHTML(href)}">${libelle}</a>`;

/** « C », « AG », « AD », « D », « G » : la position telle que le site l'écrit. */
function fzsPosition(pos) {
    return { L: 'AG', R: 'AD', LW: 'AG', RW: 'AD', F: 'A' }[pos] || pos || '';
}

/** Une clé de nom qui ignore accents, casse et ponctuation. */
function fzsCle(nom) {
    return String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function fzsCouleurClub(abbrev) {
    return typeof getTeamColors === 'function' ? getTeamColors(abbrev)[0] : '#3A414D';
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
    const meta = [
        soirMoi ? `<span class="fzs-hero-live${neuf}"><i></i>+${fzsPts(soirMoi)} ce soir</span>` : '',
        delta ? `<span class="fzs-hero-move ${delta > 0 ? 'is-up' : 'is-down'}" title="Depuis ce matin">${delta > 0 ? '▲' : '▼'} ${fzsPluriel(ecart, 'place')}</span>` : ''
    ].join('');
    const cible = fzsCibleHTML(ranking, rank);
    const lu = rank < 0 ? 'Voir le classement' : [
        `${activeName} : ${rang}${rang === 1 ? 'er' : 'e'} sur ${ranking.length}, ${fzsPts(mine.score)} points`,
        cible.replace(/<[^>]+>/g, ''), soirMoi ? `+${fzsPts(soirMoi)} ce soir` : '', 'Voir le classement'
    ].filter(Boolean).join('. ');
    return `<a class="fzs-hero fzs-rang" style="--hero-t0:${fond.t0};--hero-em2:${fond.em2};--hero-em:${fond.em}" href="classement.html?pool=${encodeURIComponent(activeName)}" aria-label="${escapeHTML(lu)}">
            <span class="fzs-rang-art" aria-hidden="true">${fond.logo ? `<svg width="0" height="0">${filtreLogoGrave('fzsGrave')}</svg><img class="fzs-rang-grave" src="${escapeHTML(fond.grave)}" alt="" onerror="this.remove()">` : ''}<i></i>${fond.logo ? `<img class="fzs-rang-logo" src="${escapeHTML(fond.logo)}" alt="" onerror="this.remove()">` : ''}</span>
            <span class="fzs-hero-pool">${escapeHTML(equipe || activeName)}</span>
            <span class="fzs-rang-ligne">
                <span class="fzs-hero-rank${rank >= 0 && rang <= 3 ? ` is-${['or', 'argent', 'bronze'][rang - 1]}` : ''}">${rank >= 0 ? `<b>${rang}<sup>${rang === 1 ? 'er' : 'e'}</sup></b><small>sur ${ranking.length}</small>` : '<b>—</b>'}</span>
                <span class="fzs-hero-main">
                    <strong class="fzs-hero-pts${mine ? '' : ' is-vide'}">${mine ? `${Number(mine.score).toLocaleString('fr-CA')} <small>pts</small>` : 'Classement à venir'}</strong>
                    ${meta ? `<span class="fzs-hero-meta">${meta}</span>` : ''}
                </span>
            </span>
            <span class="fzs-rang-course">
                <span class="fzs-rang-cible"><span class="fzs-rang-texte">${cible}${fzsVoisineHTML(ranking, rank)}</span><span class="fzs-rang-go">Classement${fzsIcone('chevron', 16)}</span></span>
                ${fzsCourseHTML(ranking, rank)}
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

/* La prochaine marche : combien de points me séparent de l'équipe juste
   au-dessus (« À 3 pts du 2e »), ou, en tête, mon avance sur le 2e. Un
   petit écart donne envie de revenir ce soir ; il s'écrit en or quand il
   tient en dix points. Les points du soir y sont déjà comptés. */
function fzsCibleHTML(ranking, rank) {
    if (rank < 0 || ranking.length < 2) return '';
    const pts = n => `${fzsPts(n)} pt${n >= 2 ? 's' : ''}`;
    const moi = Number(ranking[rank].score) || 0;
    if (rank === 0) {
        const avance = moi - (Number(ranking[1].score) || 0);
        if (avance <= 0) return '<span class="fzs-hero-cible">À égalité au 1<sup>er</sup> rang</span>';
        return `<span class="fzs-hero-cible${avance <= 10 ? ' is-proche' : ''}" title="Ton avance sur le 2e">En tête par ${pts(avance)}</span>`;
    }
    const devant = ranking[rank - 1];
    const manque = (Number(devant.score) || 0) - moi;
    const place = rank === 1 ? '1<sup>er</sup>' : `${rank}<sup>e</sup>`;
    if (manque <= 0) return `<span class="fzs-hero-cible is-proche">À égalité avec le ${place}</span>`;
    return `<span class="fzs-hero-cible${manque <= 10 ? ' is-proche' : ''}" title="${escapeHTML(devant.teamName)}">À ${pts(manque)} du ${place}</span>`;
}

/* La menace, sous la cible : mon avance sur l'équipe juste derrière. En tête,
   la cible dit déjà l'écart et il reste à nommer l'équipe qui suit ; au
   dernier rang, celle à rattraper. */
function fzsVoisineHTML(ranking, rank) {
    if (rank < 0 || ranking.length < 2) return '';
    const nom = t => escapeHTML(t.teamName);
    const derriere = ranking[rank + 1];
    let texte;
    if (rank === 0) texte = `${nom(derriere)} te suit`;
    else if (!derriere) texte = `Derrière ${nom(ranking[rank - 1])}`;
    else {
        const avance = (Number(ranking[rank].score) || 0) - (Number(derriere.score) || 0);
        texte = avance > 0 ? `${fzsPts(avance)} pt${avance >= 2 ? 's' : ''} devant ${nom(derriere)}` : `À égalité avec ${nom(derriere)}`;
    }
    return `<small>${texte}</small>`;
}

/* La course : tout le pool sur une ligne, du dernier au premier, chaque
   équipe à sa place selon ses points, et moi en gros. L'échelle est celle du
   pool : dépasser quelqu'un avance toujours mon point vers la droite. Rien
   quand tout le monde est à égalité. */
function fzsCourseHTML(ranking, rank) {
    if (rank < 0 || ranking.length < 2) return '';
    const score = t => Number(t.score) || 0;
    const haut = score(ranking[0]);
    const bas = score(ranking[ranking.length - 1]);
    if (haut <= bas) return '';
    const place = t => Math.round((score(t) - bas) / (haut - bas) * 1000) / 10;
    const autres = ranking.filter((t, i) => i !== rank).map(t => `<i style="left:${place(t)}%"></i>`).join('');
    return `<span class="fzs-rang-piste" aria-hidden="true"><small>${ranking.length}<sup>e</sup></small><span>${autres}<i class="is-moi" style="left:${place(ranking[rank])}%"></i></span><small>1<sup>er</sup></small></span>`;
}

/* ---- Mon équipe et Échanges ----
   Les deux gestes les plus courants, sous la carte du rang (ou du duel) :
   mon alignement, avec qui joue ce soir, et les offres qui m'attendent. */
function fzsTuilesHTML(tonight, activeName) {
    const esc = escapeHTML;
    const effectif = activeRosterNames();
    const { lignes, ceSoir } = fzsLignesJoueurs(tonight);
    const statut = fzsStatutEquipe(ceSoir, effectif.length, fzsBlessesARemplacer(ceSoir));
    // Les vedettes ont leur photo juste dessous : ici, les visages des autres.
    const vues = new Set(fzsVedettes(lignes).vedettes.map(l => l.nom));
    const visages = [...effectif].sort((a, b) => vues.has(a) - vues.has(b)).slice(0, 3);
    const offres = (userData.pendingTrades || []).filter(t => t.draftName === activeName);
    const equipes = [...new Set(offres.map(t => t.fromTeam).filter(Boolean))];
    const attend = !offres.length ? 'Aucune offre'
        : equipes.length > 1 ? `${equipes.length} équipes attendent` : `${equipes[0] || 'Une équipe'} attend`;
    const hrefOffre = offres.length ? `trade.html?trade=${encodeURIComponent(offres[0].id)}` : 'trade.html';
    return `<nav class="fzs-tuiles" aria-label="Mon équipe et échanges">
            <a class="fzs-tuile" href="${esc(fzdMonEffectifHref(activeName, FZPool.team().name))}">
                <span class="fzs-tuile-haut"><strong>Mon équipe</strong><span class="fzs-visages" aria-hidden="true">${visages.map(n => offPlayerFaceHTML(n, getPlayerStats(n)?.teamAbbrev || '')).join('')}</span></span>
                <span class="fzs-tuile-sous${statut.alerte ? ' is-alerte' : ''}">${statut.texte}</span>
            </a>
            <a class="fzs-tuile" href="${esc(hrefOffre)}">
                <span class="fzs-tuile-haut"><strong>Échanges</strong>${offres.length ? `<span class="fzs-tuile-offre">${fzsPluriel(offres.length, 'offre')}</span>` : fzsIcone('echange', 20)}</span>
                <span class="fzs-tuile-sous">${esc(attend)}</span>
            </a>
        </nav>`;
}

/** La ligne de la tuile : ce qui demande un geste d'abord, sinon qui joue ce soir. */
function fzsStatutEquipe(ceSoir, effectif, blesses) {
    if (blesses) return { texte: `${fzsPluriel(blesses, 'blessé')} à remplacer`, alerte: true };
    const jouent = ceSoir.filter(l => !l.absent);
    if (!jouent.length) return { texte: 'Personne ce soir' };
    return { texte: `${jouent.length} sur ${effectif} ${jouent.every(l => l.rang === 2) ? 'ont joué' : 'ce soir'}` };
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
    const cle = actif && ['data-fzs-joueur', 'data-id', 'data-fzs-jour', 'data-fzs-mes-joueurs', 'href'].find(a => actif.hasAttribute(a));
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
    // Tête-à-tête : la carte Versus prend les points du soir sur place, et
    // relit la semaine au plus toutes les trois minutes.
    if (fzsRangContexte.h2h) {
        fzsRedessinerVersus(fzsRangContexte.activeName);
        if (Date.now() - fzsVersusLu.at > FZS_VS_FRAIS_MS) fzsChargerVersus(fzsRangContexte.activeName);
        return;
    }
    fzsRemplacer(bloc, fzsHeroHTML(fzsRangContexte.activeName, fzsRangContexte.movement));
}

/* ---- Matchs ce soir ----
   Sous « Ma position » : une carte par match (en direct, à venir, puis
   finis), le statut puis les deux clubs et leur pointage. Toucher une carte ouvre
   la « Zone de match » (fzsOuvrirZone) : pointage, tirs, avantage numérique
   et buts, lus sur /game/:id/boxscore, et le lien vers match.html.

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
        || (fzsMatchsDemain() || []).find(m => String(m.id) === cle);
}

/* ---- Filtre Tout / Hier / Aujourd'hui ----
   Avant midi (heure de l'Est, celle de la journée du pool), on montre d'abord
   les matchs finis d'hier ; à partir de midi, ceux d'aujourd'hui. Un jour
   sans match cède la place à l'autre. Le choix de la personne tient tant que
   la page reste ouverte ; sans choix, le défaut suit l'heure. */
const FZS_HEURE_EST = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: 'numeric', hourCycle: 'h23' });
const FZS_FILTRES = [['tout', 'Tout'], ['hier', 'Hier'], ['auj', 'Aujourd’hui'], ['demain', 'Demain']];
let fzsFiltreChoisi = null;

function fzsAvantMidi() { return Number(FZS_HEURE_EST.format(new Date())) < 12; }

function fzsFiltreDefaut(auj, hier) {
    const prefere = fzsAvantMidi() ? 'hier' : 'auj';
    if (prefere === 'hier' && hier && !hier.length && auj.length) return 'auj';
    if (prefere === 'auj' && !auj.length && hier && hier.length) return 'hier';
    return prefere;
}

/* Le squelette des cartes : la même case que celle d'un match, des os à la
   place du statut, des logos et des pointages. Rien ne bouge à l'arrivée. */
function fzsMatchsSqueletteHTML() {
    const ligne = '<span class="fzs-game-row"><span class="fz-bone is-round fzs-os-logo"></span><span class="fz-bone fzs-os-club"></span></span>';
    const carte = i => `<li class="fz-sk-rise" style="--i:${i}"><span class="fzs-game fzs-game-os" aria-hidden="true">
            <span class="fz-bone-flat fzs-os-st"></span>${ligne}${ligne}</span></li>`;
    return `<ul class="fzs-rail fzs-games-list" aria-busy="true" inert>${[0, 1, 2, 3, 4].map(carte).join('')}</ul>
            <span class="fz-sk-sr" role="status">Chargement des matchs…</span>`;
}

function fzsMatchsHTML(tonight) {
    fzsChargerJour(fzsHierISO());
    const auj = fzsMatchsDuJour(tonight);
    const hier = fzsMatchsHier();
    const filtre = fzsFiltreChoisi || fzsFiltreDefaut(auj, hier);
    // Le lendemain se lit d'avance, une fois l'accueil dessiné : toucher
    // « Demain » l'affiche alors sans attente.
    if (filtre === 'demain') fzsChargerJour(fzsDemainISO());
    else setTimeout(() => fzsChargerJour(fzsDemainISO()), 1500);
    const demain = filtre === 'demain' ? fzsMatchsDemain() : [];
    const titre = { hier: 'Matchs d’hier', auj: 'Matchs ce soir', demain: 'Matchs de demain' }[filtre] || 'Matchs';
    const marque = g => ({ ...g, _hier: true });
    let matchs;
    if (filtre === 'auj') matchs = auj;
    else if (filtre === 'hier') matchs = hier;
    else if (filtre === 'demain') matchs = demain && demain.map(g => ({ ...g, _demain: true }));
    else matchs = hier === null ? auj
        : fzsAvantMidi() ? [...hier.map(marque), ...auj] : [...auj, ...hier.map(marque)];
    const vide = { hier: 'Aucun match de la LNH hier.', auj: 'Aucun match de la LNH ce soir.', demain: 'Aucun match de la LNH demain.' }[filtre]
        || 'Aucun match hier ni aujourd’hui.';
    const onglets = FZS_FILTRES.map(([k, libelle]) =>
        `<button type="button" data-fzs-jour="${k}" aria-pressed="${k === filtre}">${libelle}</button>`).join('');
    return `<section class="fzs-sec fzs-games" aria-labelledby="fzsGamesTitre">
            <header class="fzs-sh is-plain"><h2 id="fzsGamesTitre">${titre}</h2><a class="fzs-sh-link" href="calendrier.html">Scores</a></header>
            <div class="fzs-jours" role="group" aria-label="Quels matchs">${onglets}</div>
            ${matchs === null
                ? fzsMatchsSqueletteHTML()
                : matchs.length
                ? `<ul class="fzs-rail fzs-games-list">${matchs.map(fzsMatchHTML).join('')}</ul>`
                : `<p class="fzs-empty">${vide}</p>`}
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

/** Le statut en toutes lettres, pour la Zone de match. */
function fzsStatutMatch(g) {
    if (FZS_EN_DIRECT(g)) return `En direct${fzsPeriode(g) ? ` · ${fzsPeriode(g)}` : ''}`;
    if (FZS_FINI(g)) return `${g._hier ? 'Hier · ' : ''}Final${g.periodType === 'OT' ? ' · Prol.' : g.periodType === 'SO' ? ' · TB' : ''}`;
    const quand = g._demain ? 'Demain' : 'Ce soir';
    return g.startTimeUTC ? `${quand} · ${gameTimeLabel(g.startTimeUTC)}` : quand;
}

function fzsMatchHTML(g) {
    const esc = escapeHTML;
    const live = FZS_EN_DIRECT(g);
    const fini = FZS_FINI(g);
    const joue = live || fini;
    const a = Number(g.away.score ?? 0);
    const h = Number(g.home.score ?? 0);
    const ligne = (club, score, perd) => `<span class="fzs-game-row${perd ? ' is-lose' : ''}">
                <img src="teams/${esc(club)}.png" alt="" width="24" height="24" loading="lazy" onerror="this.style.visibility='hidden'">
                <b>${esc(club)}</b>
                <em>${joue ? esc(score) : ''}</em>
            </span>`;
    const miens = fzsMesJoueursDuMatch(g);
    const aMoi = miens ? `${miens} de tes joueurs` : '';
    const etiquette = `${g.away.abbrev}${joue ? ` ${a}` : ''} contre ${g.home.abbrev}${joue ? ` ${h}` : ''}, ${fzsStatutMatch(g)}${aMoi ? `, ${aMoi}` : ''}`;
    return `<li><button type="button" class="fzs-game${live ? ' is-live' : fini ? ' is-final' : ' is-up'}" data-id="${esc(g.id ?? '')}" aria-label="${esc(etiquette)}" aria-haspopup="dialog">
            <span class="fzs-game-st">${live ? '<i></i>' : ''}<span>${esc(fzsStatutMatch(g))}</span></span>
            ${ligne(g.away.abbrev, a, fini && a < h)}
            ${ligne(g.home.abbrev, h, fini && h < a)}
            ${aMoi ? `<span class="fzs-game-miens"><i>★</i>${aMoi}</span>` : ''}
        </button></li>`;
}

/* Un jour pas encore lu (Hier, Demain) : les matchs affichés restent en
   place, atténués, et le bouton touché passe aussitôt à l'état pressé. Le
   nouveau jour les remplace à son arrivée (fzsChargerJour). Au lieu d'un
   squelette qui effaçait des matchs déjà là. Faux quand il n'y a rien à
   garder ou rien à attendre : le dessin habituel suit. */
let fzsDebutAuRetour = false;
function fzsPatienterSurPlace(bouton) {
    const filtre = fzsFiltreChoisi;
    if (filtre !== 'hier' && filtre !== 'demain') return false;
    const date = filtre === 'hier' ? fzsHierISO() : fzsDemainISO();
    fzsChargerJour(date);
    if (fzsJourBrut(date) !== null) return false;
    const rail = document.querySelector('#fzSeasonHome .fzs-games .fzs-rail:not([aria-busy])');
    if (!rail) return false;
    document.querySelectorAll('#fzSeasonHome [data-fzs-jour]')
        .forEach(b => b.setAttribute('aria-pressed', String(b === bouton)));
    fzsDernierHTML.delete(rail.closest('.fzs-games'));
    rail.classList.add('fz-patiente');
    rail.setAttribute('aria-busy', 'true');
    fzsDebutAuRetour = true;
    return true;
}

/** Redessine les cases sur place, sans perdre la position du défilement. */
function fzsActualiserMatchs() {
    const bloc = document.querySelector('#fzSeasonHome .fzs-games');
    if (!bloc) return;
    const defile = fzsDebutAuRetour ? 0 : (bloc.querySelector('.fzs-rail')?.scrollLeft || 0);
    fzsDebutAuRetour = false;
    fzsRemplacer(bloc, fzsMatchsHTML(calTonight));
    const rail = document.querySelector('#fzSeasonHome .fzs-games .fzs-rail');
    if (rail && defile) rail.scrollLeft = defile;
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
        const statut = carte.querySelector('.fzs-game-st span');
        const texte = g && fzsStatutMatch(g);
        if (statut && texte && statut.textContent !== texte) statut.textContent = texte;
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
        if (fzsPatienterSurPlace(jour)) return;
        fzsActualiserMatchs();
        document.querySelector('#fzSeasonHome .fzs-games .fzs-rail')?.scrollTo({ left: 0 });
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
    return { libelle, n: fzsJoueursDuJour(jour, names) };
}

/** « vs WPG » à domicile, « @ VGK » à l'étranger. */
const fzsContre = (club, away, home) => (home === club ? `vs ${away}` : `@ ${home}`);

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
                : g.away ? `Final · ${g.away.abbrev} ${g.away.score} – ${g.home.abbrev} ${g.home.score}` : 'Final',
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
            points: 0, saison: saison(a.name), moment: gameTimeLabel(a.depart), contre, absent,
            pos: fzsPosition(a.info.position !== 'N/A' ? a.info.position : ''),
            statut: absent ? `${absent} · ${contre}` : `${contre} · ${gameTimeLabel(a.depart)}`,
            stat: '', pts: '—', avenir: true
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
 * Une vedette : la photo sur le fond des « Meilleurs joueurs » (la couleur du
 * club qui se fond dans la carte), puis une bande foncée du club avec le nom,
 * la ligne du match et les points.
 */
function fzsVedetteHTML(l) {
    const esc = escapeHTML;
    const jetons = teamBannerTokens(l.club);
    const photo = offPlayerPhoto(l.nom, l.club);
    const nom = fzsNomFamille(l.nom);
    const taille = nom.length > 12 ? ' class="is-tres-long"' : nom.length > 9 ? ' class="is-long"' : '';
    return `<li class="fzs-vedette" style="--club:${esc(fzsCouleurClub(l.club))};--bande:${esc(shadeHex(jetons.surface, -0.45))}"${fzsAttrsJoueur(l.nom)}>
                <span class="fzs-vedette-img">
                    ${jetons.crest ? `<img class="fzs-vedette-logo" src="${esc(jetons.crest)}" alt="" onerror="this.remove()">` : ''}
                    ${photo ? `<img class="fzs-vedette-photo" src="${esc(photo)}" alt="" data-no-lazy onerror="this.remove()">` : ''}
                    <span class="fzs-vedette-quand">${l.live ? '<i class="fzs-dot"></i>' : ''}${esc(l.moment)}</span>
                </span>
                <span class="fzs-vedette-bande">
                    <strong${taille} title="${esc(l.nom)}">${esc(nom)}</strong>
                    <span><small>${esc(l.avenir ? l.contre : l.stat)}</small>${l.avenir ? '' : `<b class="${l.marque ? 'is-up' : ''}">${esc(l.pts)}</b>`}</span>
                </span>
            </li>`;
}

/* Au téléphone, au-delà de cinq autres joueurs, la liste s'arrête à quatre —
   ou au dernier qui a marqué. « Voir les autres » l'ouvre, et elle le reste
   quand la soirée se relit. Au bureau, tout est là (accueil-season.css). */
let fzsTousMesJoueurs = false;

function fzsJoueursHTML(tonight, activeName) {
    const esc = escapeHTML;
    const { lignes, total, names, joue, hier } = fzsLignesJoueurs(tonight);
    const titre = hier ? 'Mes vedettes d’hier' : 'Mes vedettes ce soir';
    const { vedettes, autres } = fzsVedettes(lignes);
    let corps;
    if (lignes.length) {
        const montres = autres.length > 5 ? Math.max(4, autres.filter(l => l.points > 0).length) : autres.length;
        const caches = autres.length - montres;
        corps = `${vedettes.length ? `<ul class="fzs-vedettes">${vedettes.map(fzsVedetteHTML).join('')}</ul>` : ''}${autres.length ? `
            <div class="fzs-autres${caches && !fzsTousMesJoueurs ? ' is-replie' : ''}"><ul class="fzs-list">${autres.map((l, i) => `
            <li class="fzs-row${i >= montres ? ' is-plus' : ''}"${fzsAttrsJoueur(l.nom)}>
                ${offPlayerFaceHTML(l.nom, l.club)}
                <span class="fzs-row-txt">
                    <span class="fzs-row-name">${esc(l.nom)} <small>${esc(l.pos)}</small></span>
                    <span class="fzs-row-sub${l.live ? ' is-live' : ''}${l.absent ? ' is-absent' : ''}">${l.live ? '<i class="fzs-dot"></i>' : ''}${esc(l.statut)}</span>
                </span>
                ${l.stat ? `<span class="fzs-row-stat">${esc(l.stat)}</span>` : ''}
                <span class="fzs-row-pts${l.avenir ? ' is-off' : ''}${l.marque ? ' is-up' : ''}">${esc(l.pts)}</span>
            </li>`).join('')}</ul>${caches ? `
            <button type="button" class="fzs-foot" data-fzs-mes-joueurs aria-expanded="${fzsTousMesJoueurs}">${fzsTousMesJoueurs ? 'Voir moins' : `Voir ${caches > 1 ? `les ${caches} autres` : 'le dernier'}`}</button>` : ''}</div>` : ''}`;
    } else {
        const prochain = fzsProchainSoir([...names]);
        corps = `<p class="fzs-empty">Aucun de tes joueurs ne joue ce soir.${prochain ? ` Prochain match ${esc(prochain.libelle)} · ${fzsPluriel(prochain.n, 'joueur')}.` : ''}</p>`;
    }
    const presents = lignes.filter(l => !l.absent).length;
    const pastille = joue ? fzsPastille(`${total > 0 ? '+' : ''}${fzsPts(total)} pts`)
        : presents ? fzsPastille(fzsPluriel(presents, 'joueur')) : '';
    return `<section class="fzs-sec fzs-mine" aria-label="${titre}">
            ${fzsTete('', titre, pastille)}
            ${corps}
        </section>`;
}

/* ---- Les offres d'échange ----
   Relues quand le serveur signale un échange, et au retour sur l'onglet
   après deux minutes : la tuile et l'activité suivent. */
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
    fzsRendreActivite(fzsRangContexte.activeName);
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
    fzsRemplacer(bloc, fzsJoueursHTML(tonight, fzsRangContexte.activeName));
    fzsActualiserTuiles();
    if (fzsRangContexte.h2h) fzsActualiserRang();
    fzsActualiserMatchs();
    fzsActualiserClassement();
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

/* ---- Les meilleurs joueurs et les classements par position ----
   /hot-players-lastNdays (en cache 15 min au serveur), la même lecture que
   la page Joueurs : 7 jours, 14, 30 ou 6 mois pour les meilleurs joueurs ;
   la semaine (7 jours) nourrit aussi les classements par position. Les
   points suivent le barème du pool : au cumulatif, buts + aides (et le
   barème des gardiens) ; en tête-à-tête, les points fantasy. */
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

const fzsChargerSemaine = () => fzsChargerFenetre(7);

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

/**
 * Une carte du carrousel, pour les meilleurs joueurs comme pour les meneurs :
 * la photo sur la couleur du club, le rang, « À TOI » si je l'ai, puis le
 * nom, une ligne de stats et le grand chiffre (`chiffre`, déjà échappé).
 */
function fzsCarteHTML(p, i, ligne, chiffre, mien) {
    const esc = escapeHTML;
    const club = fzsClubActuel(p.teamAbbrev);
    return `
        <li class="fzs-top-card" style="--club:${esc(fzsCouleurClub(club))}"${fzsAttrsJoueur(p.playerName, p.playerId)}>
            <span class="fzs-top-img">
                <img class="fzs-top-logo" src="teams/${esc(club)}.png" alt="" loading="lazy" onerror="this.remove()">
                <img class="fzs-top-mug" src="${esc(p.headshot || '')}" alt="" loading="lazy" data-no-lazy onerror="this.remove()">
                <span class="fzs-top-rank">${i + 1}</span>
                ${mien ? '<span class="fzs-top-mine">À TOI</span>' : ''}
            </span>
            <span class="fzs-top-body">
                <span class="fzs-top-name">${esc(p.playerName)} <small>${esc(fzsPosition(p.position))}</small></span>
                <span class="fzs-top-line">${esc(ligne)}</span>
                <strong>${chiffre}</strong>
            </span>
        </li>`;
}

const FZS_CARTES_OS = `<ul class="fzs-rail fzs-top-list" aria-busy="true">${'<li class="fzs-top-card is-bone"></li>'.repeat(3)}</ul>`;

/* ---- Meilleurs joueurs : 7 jours, 14, 30 ou 6 mois ----
   Les fenêtres de l'ancien onglet « Meneurs » de la page Joueurs. Sans choix
   de la personne, la plus courte qui a des joueurs (début de saison, pause
   des Fêtes) ; une fois choisie, la fenêtre tient tant que la page reste
   ouverte. */
const FZS_FENETRES = [[7, '7 jours'], [14, '14 jours'], [30, '30 jours'], [180, '6 mois']];
const fzsMeilleurs = { jours: null, montre: 7, jeton: 0 };

function fzsJoueursFenetre(data) {
    return fzsTrierSemaine(data && data.topPlayers).filter(p => p.pts > 0).slice(0, 10);
}

function fzsMeilleursHTML() {
    const jours = fzsMeilleurs.jours || fzsMeilleurs.montre;
    const onglets = FZS_FENETRES.map(([j, libelle]) =>
        `<button type="button" data-fzs-fenetre="${j}" aria-pressed="${j === jours}">${libelle}</button>`).join('');
    return `<section class="fzs-sec fzs-top" aria-labelledby="fzsTopTitre">
            <header class="fzs-sh">${fzsIcone('trophee')}<h2 id="fzsTopTitre">Meilleurs joueurs</h2></header>
            <div class="fzs-jours fzs-fenetres" role="group" aria-label="Période">${onglets}</div>
            <div class="fzs-top-zone">${FZS_CARTES_OS}</div>
            ${fzsPied('stats.html', 'Voir tous les joueurs')}
        </section>`;
}

/** Les cartes d'une fenêtre, ou une phrase quand elle n'a personne. */
function fzsMeilleursCartesHTML(joueurs, jours) {
    if (!joueurs.length) {
        const libelle = jours === 180 ? '6 derniers mois' : `${jours} derniers jours`;
        return `<p class="fzs-empty">Aucun joueur n’a marqué dans les ${libelle}.</p>`;
    }
    const proprios = fzsProprietaires();
    const moi = FZPool.team().name;
    return `<ul class="fzs-rail fzs-top-list">${joueurs.map((p, i) =>
        fzsCarteHTML(p, i, fzsLigneStats(p), fzsPts(p.pts), proprios.get(fzsCle(p.playerName)) === moi)).join('')}</ul>`;
}

function fzsRemplirMeilleurs(joueurs, jours) {
    const bloc = document.querySelector('#fzSeasonHome .fzs-top');
    if (!bloc) return;
    fzsMeilleurs.montre = jours;
    bloc.querySelectorAll('[data-fzs-fenetre]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.fzsFenetre) === jours)));
    const zone = bloc.querySelector('.fzs-top-zone');
    zone.classList.remove('fz-patiente');
    zone.innerHTML = fzsMeilleursCartesHTML(joueurs, jours);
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
        const joueurs = fzsJoueursFenetre(await fzsChargerFenetre(jours));
        if (jeton !== fzsMeilleurs.jeton) return;
        if (joueurs.length || choisi) { fzsRemplirMeilleurs(joueurs, jours); return; }
    }
    const bloc = document.querySelector('#fzSeasonHome .fzs-top');
    if (bloc) bloc.hidden = true;
}

/** Un onglet de période : la fenêtre déjà lue s'affiche tout de suite ; sinon la liste pâlit le temps de la lire. */
function fzsChoisirFenetre(jours) {
    fzsMeilleurs.jours = jours;
    const bloc = document.querySelector('#fzSeasonHome .fzs-top');
    const lue = fzsLue(jours);
    if (lue) fzsRemplirMeilleurs(fzsJoueursFenetre(lue), jours);
    else {
        bloc?.querySelectorAll('[data-fzs-fenetre]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.fzsFenetre) === jours)));
        bloc?.querySelector('.fzs-top-zone')?.classList.add('fz-patiente');
    }
    bloc?.querySelector('.fzs-rail')?.scrollTo({ left: 0 });
    // Relit au besoin (plus de 10 minutes) et redessine ; sans requête si la fenêtre est fraîche.
    fzsRendreMeilleurs();
}

/* ---- Meneurs de la ligue ----
   L'ancien onglet « Meneurs » de la page Joueurs, en carrousel sous
   « Activité de la ligue » : un onglet par position (et les buts, les
   aides), dix cartes au chiffre de la saison. « Tout », l'onglet de départ,
   réunit les pointeurs attaquants, défenseurs et recrues.
   /stats-leaders, qu'accueil.js lit déjà au chargement (userData.statsLeaders),
   relu au plus toutes les 10 minutes. */
const FZS_MENEURS = [
    ['tout', 'Tout', 'points', 'PTS'],
    ['forwardsPoints', 'Attaquants', 'points', 'PTS'],
    ['defensePoints', 'Défenseurs', 'points', 'PTS'],
    ['goalieWins', 'Gardiens', 'wins', 'V'],
    ['rookiePoints', 'Recrues', 'points', 'PTS'],
    ['goalsLeaders', 'Buts', 'goals', 'B'],
    ['assistsLeaders', 'Aides', 'assists', 'A']
];
const FZS_MENEURS_MS = 10 * 60 * 1000;
const fzsMeneurs = { cat: 'tout', data: null, lu: 0, requete: null };

function fzsChargerMeneurs() {
    if (fzsMeneurs.requete) return fzsMeneurs.requete;
    if (fzsMeneurs.lu && Date.now() - fzsMeneurs.lu < FZS_MENEURS_MS) return Promise.resolve(fzsMeneurs.data);
    const deja = typeof userData !== 'undefined' && userData.statsLeaders;
    if (!fzsMeneurs.lu && deja && Array.isArray(deja.forwardsPoints)) {
        fzsMeneurs.data = deja;
        fzsMeneurs.lu = Date.now();
        return Promise.resolve(deja);
    }
    fzsMeneurs.requete = fetch(`${BASE_URL}/stats-leaders`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null)
        .then(data => {
            if (data && Array.isArray(data.forwardsPoints)) fzsMeneurs.data = data;
            fzsMeneurs.lu = Date.now();
            fzsMeneurs.requete = null;
            return fzsMeneurs.data;
        });
    return fzsMeneurs.requete;
}

/** La ligne sous le nom : buts, aides et matchs ; les matchs seulement chez les gardiens. */
function fzsLigneMeneur(p) {
    const pj = `${p.gamesPlayed || 0} PJ`;
    return p.position === 'G' ? pj : `${p.goals || 0} B · ${p.assists || 0} A · ${pj}`;
}

/**
 * Les meneurs d'une catégorie. « Tout » : les pointeurs attaquants,
 * défenseurs et recrues réunis, sans doublon (une recrue est aussi un
 * attaquant ou un défenseur), les dix premiers aux points. Les dix meilleurs
 * de chaque liste suffisent : un des dix premiers patineurs de la ligue est
 * forcément parmi les dix premiers de sa position.
 */
function fzsMeneursListe(data, cle) {
    if (cle !== 'tout') return (data[cle] || []).filter(p => p && p.playerName);
    const parJoueur = new Map();
    ['forwardsPoints', 'defensePoints', 'rookiePoints'].forEach(c => (data[c] || []).forEach(p => {
        const id = p && p.playerName ? String(p.playerId || p.playerName) : null;
        if (id && !parJoueur.has(id)) parJoueur.set(id, p);
    }));
    return [...parJoueur.values()]
        .sort((a, b) => (b.points || 0) - (a.points || 0) || (b.goals || 0) - (a.goals || 0))
        .slice(0, 10);
}

function fzsMeneursCartesHTML() {
    const data = fzsMeneurs.data;
    if (!data) return fzsMeneurs.lu ? '<p class="fzs-empty">Les meneurs sont indisponibles pour le moment.</p>' : FZS_CARTES_OS;
    const [cle, , stat, unite] = FZS_MENEURS.find(([k]) => k === fzsMeneurs.cat) || FZS_MENEURS[0];
    const joueurs = fzsMeneursListe(data, cle);
    if (!joueurs.length) return '<p class="fzs-empty">Les meneurs apparaîtront après les premiers matchs de la saison.</p>';
    const proprios = fzsProprietaires();
    const moi = FZPool.team().name;
    return `<ul class="fzs-rail fzs-top-list">${joueurs.map((p, i) =>
        fzsCarteHTML(p, i, fzsLigneMeneur(p), `${fzsPts(p[stat])}<small>${unite}</small>`, proprios.get(fzsCle(p.playerName)) === moi)).join('')}</ul>`;
}

function fzsMeneursHTML() {
    const onglets = FZS_MENEURS.map(([cle, libelle]) =>
        `<button type="button" class="fzs-tab" data-fzs-meneur="${cle}" aria-pressed="${cle === fzsMeneurs.cat}">${libelle}</button>`).join('');
    return `<section class="fzs-sec fzs-leaders" aria-labelledby="fzsMeneursTitre">
            <header class="fzs-sh">${fzsIcone('etoile')}<h2 id="fzsMeneursTitre">Meneurs de la ligue</h2>${fzsPastille('Saison')}</header>
            <div class="fzs-tabs is-defile" role="group" aria-label="Catégorie">${onglets}</div>
            <div class="fzs-top-zone">${fzsMeneursCartesHTML()}</div>
        </section>`;
}

function fzsRemplirMeneurs() {
    const bloc = document.querySelector('#fzSeasonHome .fzs-leaders');
    if (!bloc) return;
    bloc.querySelectorAll('[data-fzs-meneur]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fzsMeneur === fzsMeneurs.cat)));
    bloc.querySelector('.fzs-top-zone').innerHTML = fzsMeneursCartesHTML();
}

async function fzsRendreMeneurs() {
    await fzsChargerMeneurs();
    fzsRemplirMeneurs();
}

/* Classements de la semaine : un onglet par position, et le filtre des
   joueurs libres. L'état survit aux redessins de la soirée. */
const FZS_POSITIONS = [['ATT', 'ATT', 'forwards'], ['DEF', 'DÉF', 'defensemen'], ['GAR', 'GAR', 'goalies']];
const fzsClassement = { pos: 'ATT', libres: false, plus: false };

/** Ce soir pour un club : en jeu, final, l'heure et l'adversaire, ou repos. */
function fzsCeSoirClub(club, matchs) {
    const g = matchs.find(m => m.away.abbrev === club || m.home.abbrev === club);
    if (!g) return 'Repos';
    if (FZS_EN_DIRECT(g)) return `${fzsContre(club, g.away.abbrev, g.home.abbrev)} · En jeu`;
    if (FZS_FINI(g)) return `${fzsContre(club, g.away.abbrev, g.home.abbrev)} · Final`;
    return `${fzsContre(club, g.away.abbrev, g.home.abbrev)} · ${g.startTimeUTC ? gameTimeLabel(g.startTimeUTC) : 'ce soir'}`;
}

function fzsClassementHTML() {
    const esc = escapeHTML;
    const etat = fzsClassement;
    const data = fzsLue(7);
    const [, , cle] = FZS_POSITIONS.find(([k]) => k === etat.pos);
    const proprios = fzsProprietaires();
    const moi = FZPool.team().name;
    let joueurs = fzsTrierSemaine(data && data[cle]).map(p => ({ ...p, proprio: proprios.get(fzsCle(p.playerName)) || null }));
    if (etat.libres) joueurs = joueurs.filter(p => !p.proprio);
    const visibles = joueurs.slice(0, etat.plus ? 10 : 5);
    const matchs = fzsMatchsDuJour(calTonight);
    const onglets = FZS_POSITIONS.map(([k, libelle]) =>
        `<button type="button" class="fzs-tab" data-fzs-pos="${k}" aria-pressed="${k === etat.pos}">${libelle}</button>`).join('');
    const lignes = !data ? '<p class="fzs-empty">Chargement…</p>'
        : visibles.length ? `<ul class="fzs-list">${visibles.map(p => {
            const mien = p.proprio === moi;
            const qui = p.proprio ? p.proprio : 'Libre';
            return `<li class="fzs-rank-row${mien ? ' is-me' : ''}"${fzsAttrsJoueur(p.playerName, p.playerId)}>
                <span class="fzs-rank-who">
                    <span class="fzd-off-face">${esc(p.playerName.charAt(0))}${p.headshot ? `<img src="${esc(p.headshot)}" alt="" loading="lazy" data-no-lazy onerror="this.remove()">` : ''}</span>
                    <span class="fzs-row-txt">
                        <span class="fzs-row-name">${esc(p.playerName)} <small>${esc(fzsPosition(p.position))}</small></span>
                        <span class="fzs-row-sub${mien ? ' is-me' : p.proprio ? '' : ' is-free'}">${esc(mien ? `${qui} · toi` : qui)}</span>
                    </span>
                </span>
                <span class="fzs-rank-tonight">${esc(fzsCeSoirClub(p.teamAbbrev, matchs))}</span>
                <span class="fzs-rank-pts">${fzsPts(p.pts)}</span>
            </li>`;
        }).join('')}</ul>`
        : `<p class="fzs-empty">${etat.libres ? 'Aucun joueur libre à cette position.' : 'Aucun match joué cette semaine.'}</p>`;
    const plus = joueurs.length > 5
        ? `<button type="button" class="fzs-foot" data-fzs-plus aria-expanded="${etat.plus}">${etat.plus ? 'Voir moins' : 'Voir plus'}</button>` : '';
    return `<section class="fzs-sec fzs-ranks" aria-label="Classements de la semaine">
            ${fzsTete('rangs', 'Classements de la semaine')}
            <div class="fzs-tabs" role="group" aria-label="Position">${onglets}</div>
            <button type="button" class="fzs-toggle" data-fzs-libres aria-pressed="${etat.libres}">Joueurs libres seulement<span class="fzs-switch" aria-hidden="true"><i></i></span></button>
            ${visibles.length ? '<div class="fzs-rank-head" aria-hidden="true"><span>Joueurs</span><span>Ce soir</span><span>Pts</span></div>' : ''}
            ${lignes}
            ${plus}
        </section>`;
}

function fzsActualiserClassement() {
    const bloc = document.querySelector('#fzSeasonHome .fzs-ranks');
    if (bloc) bloc.outerHTML = fzsClassementHTML();
}

async function fzsRendreSemaine() {
    fzsRendreMeilleurs();
    fzsRendreMeneurs();
    await fzsChargerSemaine();
    if (!document.getElementById('fzSeasonHome')) return;
    fzsActualiserClassement();
}

/* ---- Activité de la ligue ----
   Les offres reçues d'abord (userData.pendingTrades, déjà lues), puis le
   marché et le fil du pool (fzhChargerLigue, accueil-watch.js) : trois
   lignes, le reste dans Récents (recents.html). */
function fzsActiviteHTML() {
    return `<section class="fzs-sec fzs-activity" aria-label="Activité de la ligue">
            ${fzsTete('fil', 'Activité de la ligue')}
            <ul class="fzs-list" aria-busy="true">${'<li class="fzs-row is-bone"><span class="fzd-off-face"></span><span class="fzs-row-txt"><span></span><span></span></span></li>'.repeat(3)}</ul>
            ${fzsPied('recents.html', 'Tout voir dans Récents')}
        </section>`;
}

const FZS_FIL = {
    trade_completed: ['Échange conclu', 'is-green'],
    listing_activated: ['En vente', 'is-gold'],
    listing_removed: ['Marché', ''],
    h2h_week_finalized: ['Semaine', ''],
    draft_complete: ['Repêchage', '']
};

function fzsActiviteLigneHTML({ nom, tag, ton, quand, texte, cta, href }) {
    const esc = escapeHTML;
    const balise = href ? 'a' : 'div';
    return `<li><${balise} class="fzs-row fzs-act"${href ? ` href="${esc(href)}"` : ''}>
            ${nom ? offPlayerFaceHTML(nom, '') : `<span class="fzd-off-face is-icon">${fzsIcone('fil', 18)}</span>`}
            <span class="fzs-row-txt">
                <span class="fzs-act-tag ${ton || ''}">${esc(tag)}${quand ? ` · ${esc(quand)}` : ''}</span>
                <span class="fzs-act-text">${esc(texte)}</span>
            </span>
            ${cta ? `<span class="fzs-act-cta">${esc(cta)}</span>` : ''}
        </${balise}></li>`;
}

async function fzsRendreActivite(activeName) {
    const donnees = typeof fzhChargerLigue === 'function' ? await fzhChargerLigue(activeName) : null;
    const bloc = document.querySelector('#fzSeasonHome .fzs-activity');
    if (!bloc) return;
    const quand = iso => (iso && typeof relativeTimeFr === 'function' ? relativeTimeFr(iso) : '');
    const noms = liste => (liste || []).map(p => (typeof p === 'string' ? p : p?.name)).filter(Boolean);
    const offres = (userData.pendingTrades || []).filter(t => t.draftName === activeName).map(t => ({
        nom: noms(t.offering)[0], tag: 'Offre reçue', ton: 'is-ink', quand: quand(t.date),
        texte: `${t.fromTeam} t’offre ${noms(t.offering).join(', ')} pour ${noms(t.receiving).join(', ')}`,
        cta: 'Voir', href: `trade.html?trade=${encodeURIComponent(t.id)}`
    }));
    const marche = ((donnees && donnees.marche) || []).map(a => {
        const code = typeof fzhCodeCategorie === 'function' ? fzhCodeCategorie(a.category) : '';
        return {
            nom: code === 'T' ? '' : a.playerName, tag: 'En vente', ton: 'is-gold', quand: quand(a.createdAt),
            texte: a.mienne ? `Tu as mis ${a.playerName} sur le marché` : `${a.teamName} met ${a.playerName} sur le marché`,
            cta: a.mienne ? 'Voir' : 'Offrir',
            href: a.mienne ? 'trade.html'
                : `trade.html?withTeam=${encodeURIComponent(a.teamName)}&wantPlayer=${encodeURIComponent(a.playerName)}${code ? `&category=${code}` : ''}`
        };
    });
    // Une annonce ouverte est déjà une ligne « En vente » : son entrée de fil la répéterait.
    const fil = ((donnees && donnees.fil) || []).filter(e => e.type !== 'listing_activated').map(e => {
        const [tag, ton] = FZS_FIL[e.type] || ['Pool', ''];
        const sujet = e.sujet || {};
        return { nom: noms(sujet.offering)[0] || sujet.playerName || '', tag, ton, quand: quand(e.moment), texte: e.texte || '' };
    });
    const lignes = [...offres, ...marche, ...fil].slice(0, 3);
    const liste = bloc.querySelector('.fzs-list');
    if (!lignes.length) {
        liste.outerHTML = '<p class="fzs-empty">Rien de neuf dans la ligue. Mets un joueur en vente depuis ton alignement pour lancer les échanges.</p>';
        return;
    }
    liste.removeAttribute('aria-busy');
    liste.innerHTML = lignes.map(fzsActiviteLigneHTML).join('');
}

/* ---- Alignements des 32 clubs ----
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

/* ---- Clics délégués : onglets, filtre, « voir plus » et fiches ---- */
document.addEventListener('click', e => {
    const root = document.getElementById('fzSeasonHome');
    if (!root || !root.contains(e.target)) return;
    const fenetre = e.target.closest('[data-fzs-fenetre]');
    if (fenetre) { fzsChoisirFenetre(Number(fenetre.dataset.fzsFenetre)); return; }
    const meneur = e.target.closest('[data-fzs-meneur]');
    if (meneur) {
        fzsMeneurs.cat = meneur.dataset.fzsMeneur;
        fzsRemplirMeneurs();
        root.querySelector('.fzs-leaders .fzs-rail')?.scrollTo({ left: 0 });
        return;
    }
    if (e.target.closest('[data-fzs-mes-joueurs]')) {
        fzsTousMesJoueurs = !fzsTousMesJoueurs;
        fzsRemplacer(root.querySelector('.fzs-mine'), fzsJoueursHTML(calTonight, fzsRangContexte.activeName));
        if (!fzsTousMesJoueurs) root.querySelector('.fzs-mine')?.scrollIntoView({ block: 'nearest' });
        return;
    }
    const pos = e.target.closest('[data-fzs-pos]');
    if (pos) { fzsClassement.pos = pos.dataset.fzsPos; fzsClassement.plus = false; fzsActualiserClassement(); return; }
    if (e.target.closest('[data-fzs-libres]')) { fzsClassement.libres = !fzsClassement.libres; fzsActualiserClassement(); return; }
    if (e.target.closest('[data-fzs-plus]')) {
        fzsClassement.plus = !fzsClassement.plus;
        fzsActualiserClassement();
        if (!fzsClassement.plus) root.querySelector('.fzs-ranks')?.scrollIntoView({ block: 'nearest' });
        return;
    }
    const joueur = e.target.closest('[data-fzs-joueur]');
    if (joueur && !e.target.closest('a') && typeof fzhOpenPlayerCareer === 'function') {
        fzhOpenPlayerCareer(joueur.dataset.fzsJoueur, joueur.dataset.fzsNom);
    }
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
    // Au téléphone, une colonne dans l'ordre de la maquette ; au bureau, deux
    // colonnes (.fzs-col) que la feuille de style aplatit au téléphone. Le
    // bandeau d'histoires (« histoires ») reste caché ici : on ne lui prend
    // que son direct, pour les cartes de match. Le calendrier, lui, n'a pas
    // d'emplacement : son horaire du jour nourrit les matchs et mes joueurs.
    root.innerHTML = `
        <div class="fzs-col fzs-col-a">
            ${estH2H ? fzsVersusHTML(activeName) : fzsHeroHTML(activeName, movement)}
            ${fzsTuilesHTML(tonight, activeName)}
            ${fzsJoueursHTML(tonight, activeName)}
            ${fzsActiviteHTML()}
        </div>
        <div class="fzs-col fzs-col-b">
            ${fzsMatchsHTML(tonight)}
            ${fzsMeilleursHTML()}
            ${fzsMeneursHTML()}
            ${fzsClassementHTML()}
        </div>
        ${fzsAlignementsHTML()}
        <div class="fzs-slot fzs-read" data-fz-bloc="actualites"></div>
        <div class="fzs-slot" data-fz-bloc="histoires" hidden></div>`;
    fzdPlaceCalendar();
    if (estH2H) fzsChargerVersus(activeName);
    fzsChargerFeuilleHier();
    // Les absents quittent les vedettes dès que la liste des blessés est là.
    fzsChargerBlessures().then(() => { if (fzsRangContexte?.activeName === activeName) fzsActualiserSoiree(calTonight); });
    fzsRendreSemaine();
    fzsRendreActivite(activeName);
    fzsReglerSuiviSoiree(tonight);
    fzsReglerTic();
    return true;
}

/* ---- Versus (tête-à-tête) ----
   Dans un pool tête-à-tête, « Ma position » laisse la place au duel de la
   semaine : mon équipe à gauche, l'adversaire à droite, chacune avec son
   écusson (le club repêché), son bilan, ses points de la semaine, ses buts,
   aides et matchs joués. Le duel en cours, sinon le prochain, sinon le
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

/** Le club repêché d'une équipe du pool (son abréviation), ou null. */
function fzsClubEquipe(nom) {
    const td = (((window.FZPool && FZPool.data()) || {}).teams || {})[nom] || {};
    const club = (td.teams || [])[0];
    const utah = c => (c === 'utahmammoth' ? 'utahhockeyclub' : c === 'utahhockeyclub' ? 'utahmammoth' : c);
    const fiche = club && ((userData.teamsData && userData.teamsData.teams) || [])
        .find(t => [fzsCle(club), utah(fzsCle(club))].includes(fzsCle(t.teamFullName)));
    return (fiche && fiche.teamAbbrev) || null;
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
 * Les couleurs de la moitié d'une équipe : celles de son club repêché, le
 * même calcul que le tableau d'affichage d'un match (teamBannerTokens,
 * teamColors.js). Un gris neutre sans club.
 */
function fzsJetonsEquipe(nom, cote) {
    const abbr = fzsClubEquipe(nom);
    const j = abbr && typeof teamBannerTokens === 'function'
        ? teamBannerTokens(abbr)
        : { surface: '#2c2f36', edge: '#8995a8', trim: '#8995a8', crest: null };
    // Les lueurs du fond : la couleur principale, et la seconde dans le coin
    // du bas. Une couleur presque noire est éclaircie pour rester visible
    // sur le gris de la carte ; une seconde presque noire reprend la première.
    const lueur = hex => {
        let c = hex;
        for (let i = 0; i < 8 && typeof hexLuminance === 'function' && hexLuminance(c) < 0.05; i++) c = shadeHex(c, 0.14);
        return [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16)).join(', ');
    };
    const prim = j.primary || '#3A414D';
    const sec = j.secondary && typeof hexLuminance === 'function' && hexLuminance(j.secondary) >= 0.02 ? j.secondary : prim;
    return `--${cote}-surface:${j.surface};--${cote}-edge:${j.edge};--${cote}-trim:${j.trim};--${cote}-crest:${j.crest ? `url('${j.crest}')` : 'none'}`
        + `;--${cote}-g1:${abbr ? lueur(prim) : '90, 98, 110'};--${cote}-g2:${abbr ? lueur(sec) : '90, 98, 110'}`;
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
            const st = getPlayerStats(n);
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
 * Un côté du haut de la carte : l'écusson et les points de la semaine, avec
 * la projection de fin de semaine dessous. Le côté adverse est en miroir.
 */
function fzsVersusCoteHTML(cote, moi, opts) {
    const o = opts || {};
    const fleche = o.mene == null ? ''
        : o.mene ? '<i class="is-up" aria-hidden="true">▲</i>' : '<i class="is-down" aria-hidden="true">▼</i>';
    const proj = o.projete == null ? ''
        : `<span class="fzs-vs-proj" title="Points projetés à la fin de la semaine">${moi ? '' : fleche}Proj. ${fzsPts(o.projete)}${moi ? fleche : ''}</span>`;
    return `<span class="fzs-vs-side ${moi ? 'is-me' : 'is-opp'}">
            ${fzsEcussonEquipe(cote.nom)}
            <span class="fzs-vs-num">
                <b class="fzs-vs-score${o.derriere ? ' is-behind' : ''}">${o.score}</b>
                ${proj}
            </span>
        </span>`;
}

/** Le nom et le bilan d'une équipe, sous les barres. */
function fzsVersusNomHTML(cote, moi) {
    const esc = escapeHTML;
    const bilan = cote.bilan ? `${cote.bilan.wins || 0}-${cote.bilan.losses || 0}-${cote.bilan.ties || 0}` : '';
    return `<span class="fzs-vs-who ${moi ? 'is-me' : 'is-opp'}">
            <span class="fzs-vs-name" title="${esc(cote.nom)}"><span>${esc(cote.nom)}</span>${moi ? '<em>Toi</em>' : ''}</span>
            ${bilan ? `<span class="fzs-vs-rec" title="Bilan : victoires-défaites-nulles">${bilan}</span>` : ''}
        </span>`;
}

const FZS_VS_FLECHE = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l5 5-5 5"/></svg>';

/**
 * La carte Versus (maquette G2a d'andy, façon ESPN Fantasy) : de chaque côté
 * l'écusson du club repêché et le gros pointage de la semaine, la projection
 * dessous ; une barre verte de chances par équipe ; les noms et bilans ; un
 * pied « Voir le duel ». Les lueurs du fond viennent des couleurs des deux
 * clubs. Toute la carte est le bouton. Sombre dans les deux thèmes.
 * Tirée de la mémoire ; un squelette avant la première lecture.
 */
function fzsVersusHTML(activeName) {
    const href = `classement.html?pool=${encodeURIComponent(activeName)}&amp;h2h=duel`;
    const lu = window.FZMemo ? FZMemo.donnee(fzsVersusCle(activeName)) : null;
    const monNom = (FZPool.team() || {}).name || '';
    const pied = (statut) => `<span class="fzs-vs-foot">${statut ? `<span class="fzs-vs-when">${statut}</span>` : ''}<span class="fzs-vs-go">Voir le duel${FZS_VS_FLECHE}</span></span>`;
    if (!lu || !lu.duel) {
        const vide = lu && lu.vide;
        if (vide) {
            return `<a class="fzs-hero fzs-vs is-empty" href="${href}" aria-label="Voir les duels">
                <span class="fzs-vs-empty">Le calendrier des duels sera prêt une fois le repêchage terminé.</span>
            </a>`;
        }
        return `<a class="fzs-hero fzs-vs is-loading" href="${href}" aria-label="Voir le duel" style="${fzsJetonsEquipe(monNom, 'a')}">
            <span class="fzs-vs-body">
                <span class="fzs-vs-top">
                    <span class="fzs-vs-side is-me">${fzsEcussonEquipe(monNom)}<span class="fz-bone fzs-vs-bone"></span></span>
                    <span class="fzs-vs-side is-opp"><span class="fz-bone fzs-vs-bone"></span><span class="fzs-vs-logo fz-bone"></span></span>
                </span>
                <span class="fzs-vs-names">
                    <span class="fzs-vs-who is-me"><span class="fz-bone fzs-vs-bone is-name"></span></span>
                    <span class="fzs-vs-who is-opp"><span class="fz-bone fzs-vs-bone is-name"></span></span>
                </span>
            </span>
            ${pied('')}
        </a>`;
    }
    const duel = lu.duel;
    const direct = lu.direct || {};
    const bilans = lu.bilans || {};
    const enCours = duel.mode === 'encours';
    const avenir = duel.mode === 'avenir';
    const cote = (nom, points, joueurs) => ({
        nom, bilan: bilans[nom] || null,
        ...FZDuelAccueil.coteVersus(points, joueurs, enCours ? fzsSoirEquipe(nom) : [])
    });
    const moi = cote(duel.moi.nom, direct.moi != null ? direct.moi : duel.moi.points, direct.mesJoueurs);
    const lui = cote(duel.adversaire.nom, direct.adversaire != null ? direct.adversaire : duel.adversaire.points, direct.sesJoueurs);

    // Les chances et la projection viennent du même calcul (lib/duelAccueil.js).
    // Sans chances (semaine finie, horaire pas encore lu), ni barres ni projection.
    const chances = fzsChancesVersus(duel, moi.points, lui.points);
    const pj = chances && chances.projetes;
    const jeMene = pj ? pj.moi >= pj.lui : null;
    const perd = c => !avenir && c.points < (c === moi ? lui : moi).points;
    const score = c => (avenir ? '–' : fzsPts(c.points));

    const issue = { victoire: 'Victoire', defaite: 'Défaite', nulle: 'Nulle' }[duel.issue] || 'Terminé';
    const statut = enCours ? ''
        : avenir ? `Sem. ${duel.semaine} · dès le ${fzsJourCourt(duel.debut)}`
            : `Sem. ${duel.semaine} · <b class="${duel.issue === 'victoire' ? 'is-win' : ''}">${issue}</b>${duel.finalise ? '' : ' · provisoire'}`;
    const resume = avenir ? `Semaine ${duel.semaine} contre ${lui.nom}, à venir`
        : `Semaine ${duel.semaine} : ${fzsPts(moi.points)} à ${fzsPts(lui.points)} contre ${lui.nom}`
            + (chances ? `. Chances de gagner : ${chances.moi} %` : '');
    const barre = (pct, droite) => `<span class="fzs-vs-chance${droite ? ' is-opp' : ''}">
            ${droite ? '' : `<b>${pct}&nbsp;%</b>`}<span class="fzs-vs-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>${droite ? `<b>${pct}&nbsp;%</b>` : ''}
        </span>`;
    return `<a class="fzs-hero fzs-vs" href="${href}" aria-label="${escapeHTML(`${resume} · voir le duel`)}"
            style="${fzsJetonsEquipe(moi.nom, 'a')};${fzsJetonsEquipe(lui.nom, 'b')}">
            <span class="fzs-vs-body">
                <span class="fzs-vs-top">
                    ${fzsVersusCoteHTML(moi, true, { score: score(moi), derriere: perd(moi), projete: pj ? pj.moi : null, mene: jeMene })}
                    ${fzsVersusCoteHTML(lui, false, { score: score(lui), derriere: perd(lui), projete: pj ? pj.lui : null, mene: jeMene == null ? null : !jeMene })}
                </span>
                ${chances ? `<span class="fzs-vs-odds" title="Chances de gagner">${barre(chances.moi, false)}${barre(chances.lui, true)}</span>` : ''}
                <span class="fzs-vs-names">${fzsVersusNomHTML(moi, true)}${fzsVersusNomHTML(lui, false)}</span>
            </span>
            ${pied(statut)}
        </a>`;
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
        if (fzsRangContexte && fzsRangContexte.activeName === activeName) fzsRedessinerVersus(activeName);
    } finally {
        fzsVersusLu.enVol = false;
    }
}
