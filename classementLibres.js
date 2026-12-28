/* ============================================================
   AGENTS LIBRES ET LISTE DES BLESSÉS (IR)
   ------------------------------------------------------------
   Au cumulatif, une option du pool (`agentsLibres.max`) : un nombre d'ajouts
   par équipe pour la saison, pas de liste IR, et les joueurs rangés d'après
   leurs points de la saison au lieu de l'estimation de la semaine.
   ------------------------------------------------------------
   andy (2026-12-21) : un onglet « Agents libres » à côté de Duels et
   Classement, pour prendre un joueur que personne n'a en laissant partir un
   des siens ; une liste IR où ne vont que les blessés, pour libérer leur
   place ; et aucun joueur qui a joué aujourd'hui, ou qui joue en ce moment,
   ne bouge.

   Les règles vivent sur le serveur (lib/agentsLibres.js) : la page en montre
   l'effet d'avance (verrous, catégories, liste pleine) pour ne proposer que
   ce qui passera, mais c'est le serveur qui tranche.

   Dépend de classement.js (chargé avant) : allPoolsData, currentStats,
   currentTeams, currentPoolName, getCurrentPlayerStats, photoJoueurHTML,
   nomCourtJoueur, escapeHtmlText, escapeAttr, fmtH2HPts, getDisplayName,
   chargerHoraireCotes, jourEstISO, h2hJourUTC, h2hJourPlus, h2hPartsGardiens, h2hMoyenneTexte, showCareerStats,
   switchH2HTab, showTeamRoster, RH_ICON ; et de lib/duelAccueil.js
   (FZDuelAccueil) pour l'estimation de la semaine.
   ============================================================ */

const LB_CATEGORIES = ['offensive', 'defensive', 'goalie', 'rookie'];
const LB_POSTE = { offensive: 'ATT', defensive: 'DÉF', goalie: 'GAR', rookie: 'REC' };
const LB_FILTRES = [['tous', 'Tous'], ['offensive', 'Attaquants'], ['defensive', 'Défenseurs'], ['goalie', 'Gardiens'], ['rookie', 'Recrues']];
const LB_LIBELLES = { offensive: 'attaquant', defensive: 'défenseur', goalie: 'gardien', rookie: 'recrue' };
const LB_IR_DEFAUT = 2;
const LB_PAGE = 40;
// Noms écrits autrement dans la trousse de repêchage (lib/choixAuto.js, ALIAS).
const LB_ALIAS = { 'mitchell marner': 'mitch marner', 'zack bolduc': 'zachary bolduc' };

/** État de l'onglet : filtre, recherche, joueur à remplacer (depuis Mon équipe), message. */
let libresEtat = { filtre: 'tous', recherche: '', remplacer: null, limite: LB_PAGE, message: '', erreur: false };

// ==================== RÈGLES, CÔTÉ PAGE ====================

function cleLibre(nom) {
    const c = String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return LB_ALIAS[c] || c;
}

const lbNom = p => (typeof p === 'string') ? p : (p && (p.nom || p.name || p.skaterFullName || p.goalieFullName)) || null;

/** Places IR du pool : deux par défaut (config.numIR), zéro hors tête-à-tête. */
function quotaIRPool(pool) {
    if (!pool || pool.poolMode !== 'head-to-head') return 0;
    const brut = pool.config && pool.config.numIR;
    const n = parseInt(brut, 10);
    if (brut == null || brut === '' || !Number.isFinite(n)) return LB_IR_DEFAUT;
    return Math.max(0, Math.min(3, n));
}

function listeIREquipe(equipe) {
    return ((equipe && equipe.ir) || []).map(x => (typeof x === 'string' ? { nom: x, categorie: null } : x)).filter(x => x && x.nom);
}

/** Les clés de tous les joueurs pris dans le pool : partants, banc, liste IR. */
function clesPrisesPool(pool) {
    const pris = new Set();
    Object.values((pool && pool.teams) || {}).forEach(equipe => {
        if (!equipe) return;
        LB_CATEGORIES.forEach(c => (equipe[c] || []).forEach(p => { const n = lbNom(p); if (n) pris.add(cleLibre(n)); }));
        (equipe.bench || []).forEach(b => { const n = lbNom(b); if (n) pris.add(cleLibre(n)); });
        listeIREquipe(equipe).forEach(x => pris.add(cleLibre(x.nom)));
    });
    return pris;
}

/** Catégories qu'un joueur peut occuper, d'après sa ligne du relevé (comme le serveur). */
function categoriesLibre(st) {
    if (!st) return [];
    const position = String(st.position || '').toUpperCase();
    const cats = [];
    if (position === 'G') cats.push('goalie');
    else if (position === 'D') cats.push('defensive');
    else if (['C', 'L', 'R', 'F', 'LW', 'RW'].includes(position)) cats.push('offensive');
    if (st.isRookie) cats.push('rookie');
    return cats;
}

function clubLibre(st) {
    const club = String((st && st.teamAbbrev) || '').split(',').pop().trim().toUpperCase();
    return /^[A-Z]{2,3}$/.test(club) ? club : null;
}

/** Les agents libres du pool : les lignes du relevé que personne n'a. */
function agentsLibresDe(pool, joueurs) {
    const pris = clesPrisesPool(pool);
    const vus = new Set();
    return (joueurs || []).filter(p => {
        if (!p || !p.playerName) return false;
        const c = cleLibre(p.playerName);
        if (pris.has(c) || vus.has(c)) return false;
        vus.add(c);
        return categoriesLibre(p).length > 0;
    });
}

/** État du match d'aujourd'hui de chaque club, d'après l'horaire : 'a-venir', 'en-cours', 'termine'. */
function etatsClubsDuJour(jours, auj, maintenant = Date.now()) {
    const rang = { 'a-venir': 0, 'en-cours': 1, termine: 2 };
    const etats = new Map();
    const jour = (jours || []).find(j => j.date === auj);
    ((jour && jour.games) || []).forEach(g => {
        const s = g.state || g.gameState;
        if (['PPD', 'CNCL', 'SUSP'].includes(s)) return;
        let v;
        if (s === 'FINAL' || s === 'OFF') v = 'termine';
        else if (s === 'LIVE' || s === 'CRIT') v = 'en-cours';
        else { const d = Date.parse(g.startTimeUTC); v = Number.isFinite(d) && d <= maintenant ? 'en-cours' : 'a-venir'; }
        [g.away, g.home, g.awayTeam, g.homeTeam].forEach(c => {
            const code = typeof c === 'string' ? c : c && c.abbrev;
            if (code && (!etats.has(code) || rang[v] > rang[etats.get(code)])) etats.set(code, v);
        });
    });
    return etats;
}

/** Pourquoi ce joueur ne peut pas bouger aujourd'hui, ou null : { code, texte }. */
function verrouLibre(nom, club, { etats, equipe = null, auj }) {
    const e = club && etats ? etats.get(club) : null;
    if (e === 'en-cours') return { code: 'joue', texte: 'Joue en ce moment' };
    if (e === 'termine') return { code: 'a-joue', texte: 'A joué aujourd’hui' };
    const prevu = ((equipe && equipe.lineupChanges) || []).some(c => c && c.date > auj && (c.entre === nom || c.sort === nom));
    if (prevu) return { code: 'en-attente', texte: 'Changement prévu demain' };
    return null;
}

/** Une vraie blessure (pas une suspension), selon injuries.js. */
function blessureLibre(nom, club) {
    const b = typeof getPlayerInjury === 'function' ? getPlayerInjury(nom, club) : null;
    if (!b) return null;
    return /suspen/i.test(String(b.status || '')) ? null : b;
}

/**
 * Les matchs qu'il reste à chaque club d'ici la fin de la semaine du pool
 * (lundi suivant exclu), un match en cours pour ce qu'il en reste
 * (FZDuelAccueil.matchsDesClubs) : `{ CODE: [{ date, adv, part, veille }] }`.
 */
function matchsRestantsSemaine(jours, auj) {
    const d = h2hJourUTC(auj);
    const D = window.FZDuelAccueil;
    if (!d || !D) return {};
    const fin = h2hJourPlus(auj, 7 - ((d.getUTCDay() + 6) % 7));
    return D.matchsDesClubs(jours, { debut: auj, fin, aujourdhui: auj });
}

// ==================== L'ONGLET « AGENTS LIBRES » ====================

function lbEquipeDe(poolName) {
    const equipes = (allPoolsData[poolName] && allPoolsData[poolName].teams) || {};
    const nom = Object.keys(equipes).find(n => estMonEquipe(poolName, n));
    return nom ? { nom, equipe: equipes[nom] } : null;
}

/** Les ajouts de la saison d'une équipe au cumulatif : { max, restants }, ou null au tête-à-tête. */
function lbAjouts(poolName) {
    if (estPoolH2H(poolName)) return null;
    const max = Number(((allPoolsData[poolName] || {}).agentsLibres || {}).max) || 0;
    const mienne = lbEquipeDe(poolName);
    return { max, restants: Math.max(0, max - (Number(mienne && mienne.equipe.ajouts) || 0)) };
}

/** Ce qu'un joueur vaut dans la liste : ses points au cumulatif, son estimation de la semaine sinon. */
function lbValeur(j, cumul) {
    return cumul ? j.pts : j.proj;
}

/** Les agents libres affichables, chacun avec son club, ses catégories, son estimation et son verrou. */
function lbJoueurs(poolName) {
    const pool = allPoolsData[poolName];
    const D = window.FZDuelAccueil;
    const auj = jourEstISO();
    const jours = (h2hHoraireCotes && h2hHoraireCotes.jours) || null;
    const etats = jours ? etatsClubsDuJour(jours, auj) : new Map();
    const restants = jours ? matchsRestantsSemaine(jours, auj) : {};
    const clubs = new Map(((currentTeams && currentTeams.teams) || []).filter(t => t.teamAbbrev).map(t => [t.teamAbbrev, t]));
    const partDe = D ? h2hPartsGardiens(clubs) : () => null;
    return agentsLibresDe(pool, (currentStats && currentStats.players) || []).map(st => {
        const club = clubLibre(st);
        // Même estimation que les Duels : vraie moyenne, forme, adversaires, départs d'un gardien.
        const estimation = D
            ? D.estimerMatchs(statsSelonBareme(st, pool && pool.bareme), (club && restants[club]) || [], {
                clubs, matchsDuClub: (clubs.get(club) || {}).gamesPlayed,
                blessure: blessureLibre(st.playerName, club), gardien: partDe(st)
            })
            : { proj: 0, compte: 0, moyenne: 0, parMatch: null };
        return {
            st, nom: st.playerName, club, categories: categoriesLibre(st),
            matchs: estimation.compte, proj: estimation.proj, rythme: estimation.moyenne,
            pts: String(st.position || '').toUpperCase() === 'G' ? goaliePoolPoints(st) : Number(st.points) || 0,
            parMatch: estimation.parMatch, horsLNH: Boolean(st.horsLNH),
            verrou: jours ? verrouLibre(st.playerName, club, { etats, auj }) : null
        };
    });
}

/** Les catégories que peut prendre l'agent libre qui remplace `remplacer` : celle de sa place. */
function lbCategorieVisee(poolName) {
    const r = libresEtat.remplacer;
    return r && r.poolName === poolName ? r.categorie : null;
}

function renderAgentsLibres(poolName) {
    const vue = document.getElementById('h2hLibresView');
    if (!vue || !poolName) return;
    // Le message du dernier mouvement ne survit pas à un changement d'onglet.
    libresEtat.message = '';
    if (!vue.dataset.monte) {
        vue.dataset.monte = '1';
        vue.innerHTML = `
            <div class="lb-barre">
                <label class="lb-cherche"><span class="lb-loupe" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg></span>
                    <input type="search" id="lbRecherche" placeholder="Chercher un joueur" autocomplete="off" aria-label="Chercher un agent libre"></label>
                <div class="lb-filtres" role="group" aria-label="Position">${LB_FILTRES.map(([cle, lib]) =>
                    `<button type="button" class="lb-filtre" data-lb-filtre="${cle}">${lib}</button>`).join('')}</div>
            </div>
            <div class="lb-remplace" id="lbRemplace" hidden></div>
            <p class="lb-msg" id="lbMsg" role="status" hidden></p>
            <p class="lb-compte" id="lbCompte" hidden></p>
            <div class="lb-entete"><span>Agent libre</span><span id="lbColonne">Proj. sem.</span></div>
            <ul class="lb-liste" id="lbListe"></ul>
            <button type="button" class="lb-plus" id="lbPlus" hidden>Voir plus</button>
            <section class="lb-mvts" id="lbMouvements" hidden></section>`;
        vue.querySelector('#lbRecherche').addEventListener('input', e => {
            libresEtat.recherche = e.target.value;
            libresEtat.limite = LB_PAGE;
            dessinerListeLibres(currentPoolName);
        });
        vue.addEventListener('click', e => {
            const filtre = e.target.closest('[data-lb-filtre]');
            if (filtre) {
                libresEtat.filtre = filtre.dataset.lbFiltre;
                libresEtat.limite = LB_PAGE;
                dessinerListeLibres(currentPoolName);
                return;
            }
            if (e.target.closest('#lbPlus')) { libresEtat.limite += LB_PAGE; dessinerListeLibres(currentPoolName); return; }
            if (e.target.closest('[data-lb-annuler]')) { libresEtat.remplacer = null; dessinerListeLibres(currentPoolName); return; }
            const ajout = e.target.closest('[data-lb-ajout]');
            if (ajout && !ajout.disabled) { ouvrirAjoutLibre(currentPoolName, ajout.dataset.lbAjout); return; }
            const fiche = e.target.closest('[data-lb-fiche]');
            if (fiche) showCareerStats(fiche.dataset.lbId || null, fiche.dataset.lbFiche, 'lbGardien' in fiche.dataset);
        });
    }
    dessinerListeLibres(poolName);
    // L'horaire du jour (verrous, matchs de la semaine) et les blessés arrivent après.
    Promise.all([
        chargerHoraireCotes().catch(() => null),
        typeof loadInjuries === 'function' ? Promise.resolve(loadInjuries()).catch(() => null) : null
    ]).then(() => { if (currentPoolName === poolName && currentH2HTab === 'libres') dessinerListeLibres(poolName); });
}

function lbRangeeHTML(j, peutAjouter, cumul = false) {
    const esc = escapeHtmlText;
    const gardien = j.categories.includes('goalie');
    const poste = String(j.st.position || '').toUpperCase() === 'G' ? 'G' : (j.st.position || '');
    const meta = j.verrou
        ? `<span class="lb-verrou">${esc(j.verrou.texte)}</span>`
        : `${esc([poste, j.club].filter(Boolean).join(' · '))}${j.categories.includes('rookie') ? ' · Recrue' : ''}`
            + (j.horsLNH ? ' · Hors LNH'
                : cumul ? ` · ${j.st.gamesPlayed || 0} PJ · ${j.matchs} à venir cette semaine`
                    : `${j.parMatch != null ? ` · ${h2hMoyenneTexte(j.parMatch)} / match` : ''} · ${j.matchs} match${j.matchs > 1 ? 's' : ''}`);
    const badge = j.club ? `<img class="lb-badge" src="teams/${j.club}.png" alt="" onerror="this.remove()">` : '';
    const blessure = typeof injBadge === 'function' ? injBadge(j.nom, j.club) : '';
    return `
        <li class="lb-rangee${j.verrou ? ' is-verrou' : ''}">
            <button type="button" class="lb-qui" data-lb-fiche="${escapeAttr(j.nom)}" data-lb-id="${escapeAttr(j.st.playerId || '')}"${gardien ? ' data-lb-gardien' : ''}
                aria-label="Voir la fiche de ${escapeAttr(j.nom)}">
                <span class="lb-photo">${photoJoueurHTML(j.nom, j.st.playerId, j.club, 'lb-photo-img')}${badge}</span>
                <span class="lb-id">
                    <span class="lb-nom"><b>${esc(j.nom)}</b>${blessure}</span>
                    <span class="lb-meta">${meta}</span>
                </span>
                <span class="lb-proj"><b>${j.horsLNH ? '–' : cumul ? j.pts : fmtH2HPts(j.proj).replace('.', ',')}</b><small>${cumul ? 'pts' : 'proj.'}</small></span>
            </button>
            <button type="button" class="lb-ajout" data-lb-ajout="${escapeAttr(j.nom)}"${peutAjouter && !j.verrou ? '' : ' disabled'}
                aria-label="${j.verrou ? `${escapeAttr(j.nom)} : ${escapeAttr(j.verrou.texte)}` : `Ajouter ${escapeAttr(j.nom)}`}">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            </button>
        </li>`;
}

function dessinerListeLibres(poolName) {
    const vue = document.getElementById('h2hLibresView');
    if (!vue || !vue.dataset.monte || !poolName) return;
    const mienne = lbEquipeDe(poolName);
    const visee = lbCategorieVisee(poolName);
    const filtre = visee || libresEtat.filtre;

    vue.querySelectorAll('[data-lb-filtre]').forEach(b => {
        const actif = b.dataset.lbFiltre === filtre;
        b.classList.toggle('is-on', actif);
        b.setAttribute('aria-pressed', actif ? 'true' : 'false');
        b.disabled = !!visee && !actif;
    });

    const bandeau = vue.querySelector('#lbRemplace');
    const r = libresEtat.remplacer;
    if (r && r.poolName === poolName) {
        bandeau.hidden = false;
        bandeau.innerHTML = `<span>${r.versIR
            ? `Choisis qui prend la place de <b>${escapeHtmlText(r.nom)}</b>, qui ira sur la liste IR.`
            : `Choisis qui prend la place de <b>${escapeHtmlText(r.nom)}</b>, qui sera libéré.`}</span>
            <button type="button" class="lb-annuler" data-lb-annuler>Annuler</button>`;
    } else {
        bandeau.hidden = true;
        bandeau.innerHTML = '';
    }

    const msg = vue.querySelector('#lbMsg');
    msg.hidden = !libresEtat.message;
    msg.textContent = libresEtat.message;
    msg.classList.toggle('is-error', !!libresEtat.erreur);

    const liste = vue.querySelector('#lbListe');
    const plus = vue.querySelector('#lbPlus');
    if (!currentStats || !Array.isArray(currentStats.players) || !currentStats.players.length) {
        liste.innerHTML = '<li class="lb-vide">Les statistiques des joueurs ne sont pas encore chargées.</li>';
        plus.hidden = true;
        return;
    }
    const ajouts = lbAjouts(poolName);
    const cumul = !!ajouts;
    vue.querySelector('#lbColonne').textContent = cumul ? 'Points' : 'Proj. sem.';
    const compte = vue.querySelector('#lbCompte');
    compte.hidden = !cumul || !mienne;
    if (cumul) {
        compte.innerHTML = ajouts.restants
            ? `<b>${ajouts.restants}</b> ajout${ajouts.restants > 1 ? 's' : ''} sur ${ajouts.max} d’ici la fin de la saison`
            : `Tes ${ajouts.max} ajouts de la saison sont faits`;
    }
    const cherche = cleLibre(libresEtat.recherche);
    const tous = lbJoueurs(poolName)
        .filter(j => filtre === 'tous' || j.categories.includes(filtre))
        .filter(j => !cherche || cleLibre(j.nom).includes(cherche))
        .sort((a, b) => (lbValeur(b, cumul) - lbValeur(a, cumul)) || (b.rythme - a.rythme));
    const affiches = tous.slice(0, libresEtat.limite);
    liste.innerHTML = affiches.length
        ? affiches.map(j => lbRangeeHTML(j, !!mienne && (!cumul || ajouts.restants > 0), cumul)).join('')
        : `<li class="lb-vide">${cherche ? 'Aucun agent libre à ce nom.' : 'Aucun agent libre à cette position.'}</li>`;
    plus.hidden = tous.length <= affiches.length;
    dessinerMouvements(poolName);
}

/** Les derniers mouvements du pool (ajouts, liste IR, libérations), du plus récent au plus ancien. */
function dessinerMouvements(poolName) {
    const zone = document.getElementById('lbMouvements');
    const pool = allPoolsData[poolName];
    const mvts = ((pool && pool.mouvements) || []).slice(-8).reverse();
    if (!zone) return;
    zone.hidden = !mvts.length;
    if (!mvts.length) { zone.innerHTML = ''; return; }
    const esc = escapeHtmlText;
    const jour = iso => (h2hJourUTC(iso) || new Date()).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    zone.innerHTML = `<h3 class="lb-mvts-titre">Derniers mouvements</h3><ul>${mvts.map(m => {
        const equipe = getDisplayName(m.equipe, ((pool.teams[m.equipe] || {}).members) || []);
        const quoi = m.type === 'liberation'
            ? `libère <b>${esc(m.retrait)}</b> de la liste IR`
            : `${m.type === 'retour-ir' ? 'réactive' : 'ajoute'} <b>${esc(m.ajout)}</b>, ${m.versIR ? `<b>${esc(m.retrait)}</b> va sur la liste IR` : `libère <b>${esc(m.retrait)}</b>`}`;
        return `<li><span class="lb-mvt-date">${esc(jour(m.date))}</span><span>${esc(equipe)} ${quoi}</span></li>`;
    }).join('')}</ul>`;
}

// ==================== « QUI LAISSE SA PLACE ? » ====================

/** Les places de mon équipe qu'un joueur de ces catégories peut prendre : partants puis banc. */
function lbPlacesPossibles(equipe, categories) {
    const places = [];
    LB_CATEGORIES.forEach(c => {
        if (!categories.includes(c)) return;
        (equipe[c] || []).forEach(p => { const n = lbNom(p); if (n) places.push({ nom: n, categorie: c, banc: false }); });
    });
    (equipe.bench || []).forEach(b => {
        const n = lbNom(b);
        const c = b && b.categorie;
        if (n && categories.includes(c)) places.push({ nom: n, categorie: c, banc: true });
    });
    return places;
}

/**
 * La feuille « Qui laisse sa place ? » : les joueurs de mon équipe que
 * l'arrivant peut remplacer. On en touche un, puis on confirme : le libérer,
 * ou le mettre sur la liste IR s'il est blessé et qu'il reste de la place.
 */
function ouvrirChoixPlace({ poolName, titre, arrivant, categories, preselection = null, confirmer }) {
    const mienne = lbEquipeDe(poolName);
    if (!mienne || document.querySelector('.ss-overlay')) return;
    const { equipe } = mienne;
    const pool = allPoolsData[poolName];
    const auj = jourEstISO();
    const jours = (h2hHoraireCotes && h2hHoraireCotes.jours) || null;
    const etats = jours ? etatsClubsDuJour(jours, auj) : new Map();
    const quota = quotaIRPool(pool);
    const surIR = listeIREquipe(equipe);
    const esc = escapeHtmlText;
    const retour = document.activeElement;

    // Un joueur rétabli sur la liste IR bloque les ajouts (lib/agentsLibres.js).
    const ready = typeof injState !== 'undefined' && injState.ready;
    const retabli = arrivant.depuisIR ? null : (ready ? surIR.find(x => {
        const st = getCurrentPlayerStats(x.nom, null);
        return !blessureLibre(x.nom, clubLibre(st));
    }) : null);

    const places = lbPlacesPossibles(equipe, categories).map(p => {
        const st = getCurrentPlayerStats(p.nom, null);
        const club = clubLibre(st);
        return { ...p, st, club, blessure: blessureLibre(p.nom, club), verrou: verrouLibre(p.nom, club, { etats, equipe, auj }) };
    });
    const ligne = p => {
        const etat = p.verrou ? `<em class="lb-verrou">${esc(p.verrou.texte)}</em>`
            : p.blessure ? `<em class="lb-blesse">${esc(p.blessure.statusFr || p.blessure.status || 'Blessé')}</em>` : '';
        const meta = [p.banc ? 'Banc' : 'Partant', p.club].filter(Boolean).join(' · ');
        return `<li><button type="button" class="ss-row al-row lb-place" data-lb-place="${escapeAttr(p.nom)}"${p.verrou || retabli ? ' disabled' : ''}>
            <span class="al-pastille${p.banc ? ' is-banc' : ''}">${p.banc ? 'BANC' : LB_POSTE[p.categorie]}</span>
            ${photoJoueurHTML(p.nom, p.st && p.st.playerId, p.club, 'lb-place-photo')}
            <span class="ss-id"><span class="ss-name">${esc(p.nom)}</span><span class="ss-meta">${esc(meta)}${etat ? ` · ${etat}` : ''}</span></span>
        </button></li>`;
    };
    const partants = places.filter(p => !p.banc);
    const banc = places.filter(p => p.banc);

    const overlay = document.createElement('div');
    overlay.className = 'ss-overlay al-overlay lb-overlay';
    overlay.innerHTML = `
        <div class="ss-sheet al-sheet" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="lbTitre" aria-describedby="lbAide">
            <div class="ss-head">
                <h2 class="ss-title" id="lbTitre">${esc(titre)}</h2>
                <button type="button" class="ss-close" data-ss-close aria-label="Fermer">${RH_ICON.close}</button>
                <p class="ss-hint" id="lbAide">${retabli
                    ? `${esc(retabli.nom)} n’est plus blessé : remets-le dans ton alignement, ou libère-le, depuis Mon équipe avant d’ajouter un agent libre.`
                    : lbAjouts(poolName) ? 'Qui lui laisse sa place ? Tu gardes les points du joueur libéré ; le nouveau compte à partir d’aujourd’hui. Un joueur qui a joué aujourd’hui, ou qui joue, est verrouillé jusqu’à demain.'
                    : 'Qui lui laisse sa place ? Le changement compte tout de suite. Un joueur qui a joué aujourd’hui, ou qui joue, est verrouillé jusqu’à demain.'}</p>
            </div>
            <div class="al-corps">
                ${partants.length ? `<div class="al-section"><span>Partants</span></div><ul class="ss-list al-list">${partants.map(ligne).join('')}</ul>` : ''}
                ${banc.length ? `<div class="al-section"><span>Banc</span></div><ul class="ss-list al-list">${banc.map(ligne).join('')}</ul>` : ''}
                ${places.length ? '' : `<p class="al-vide">Aucun joueur de ton équipe à cette position.</p>`}
            </div>
            <p class="al-msg" role="status" hidden></p>
            <div class="ss-foot lb-foot"><p class="lb-foot-aide">Touche le joueur qui laisse sa place.</p></div>
        </div>`;

    const sheet = overlay.querySelector('.ss-sheet');
    const pied = overlay.querySelector('.lb-foot');
    const message = overlay.querySelector('.al-msg');
    let choisi = null;
    let occupe = false;
    let ferme = false;

    function fermer() {
        if (ferme) return;
        ferme = true;
        document.documentElement.classList.remove('ss-lock');
        overlay.classList.add('is-leaving');
        const retirer = () => overlay.remove();
        overlay.addEventListener('animationend', e => { if (e.target === sheet) retirer(); });
        setTimeout(retirer, 260);
        if (retour && document.contains(retour) && retour.focus) retour.focus({ preventScroll: true });
    }

    function choisir(nom) {
        const p = places.find(x => x.nom === nom);
        if (!p || p.verrou || retabli) return;
        choisi = p;
        sheet.querySelectorAll('[data-lb-place]').forEach(b => b.classList.toggle('is-choisi', b.dataset.lbPlace === nom));
        const court = esc(nomCourtJoueur(p.nom));
        const placeIR = arrivant.depuisIR ? surIR.length - 1 < quota : surIR.length < quota;
        const versIR = !!p.blessure && quota > 0 && placeIR;
        pied.innerHTML = `
            ${versIR ? `<button type="button" class="ss-done" data-lb-confirmer="ir">Mettre ${court} sur la liste IR</button>` : ''}
            <button type="button" class="${versIR ? 'al-fiche' : 'ss-done'}" data-lb-confirmer="liberer">Libérer ${court}</button>
            ${p.blessure && quota > 0 && !placeIR ? `<p class="lb-foot-aide">Ta liste IR est pleine (${surIR.length}/${quota}).</p>` : ''}`;
    }

    overlay.addEventListener('click', async e => {
        if (e.target === overlay || e.target.closest('[data-ss-close]')) { fermer(); return; }
        const place = e.target.closest('[data-lb-place]');
        if (place && !place.disabled && !occupe) { choisir(place.dataset.lbPlace); return; }
        const bouton = e.target.closest('[data-lb-confirmer]');
        if (!bouton || !choisi || occupe) return;
        occupe = true;
        sheet.querySelectorAll('button').forEach(b => { if (!b.matches('[data-ss-close]')) b.disabled = true; });
        message.hidden = false;
        message.classList.remove('is-error');
        message.textContent = 'Changement en cours…';
        const resultat = await confirmer(choisi.nom, bouton.dataset.lbConfirmer === 'ir');
        if (resultat.ok) { fermer(); return; }
        occupe = false;
        sheet.querySelectorAll('button').forEach(b => {
            const p = b.dataset.lbPlace ? places.find(x => x.nom === b.dataset.lbPlace) : null;
            b.disabled = !!(p && (p.verrou || retabli));
        });
        message.classList.add('is-error');
        message.textContent = resultat.message;
    });
    overlay.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); fermer(); }
    });

    document.documentElement.classList.add('ss-lock');
    document.body.appendChild(overlay);
    requestAnimationFrame(() => sheet.focus({ preventScroll: true }));
    if (preselection) choisir(preselection);
}

/** Un mouvement envoyé au serveur ; la page se redessine avec son message. */
async function envoyerMouvement(chemin, corps) {
    try {
        const reponse = await fetch(`${BASE_URL}${chemin}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ poolName: currentPoolName, ...corps })
        });
        const resultat = await reponse.json().catch(() => ({}));
        if (!reponse.ok) return { ok: false, message: resultat.message || 'Changement impossible.' };
        if (window.FZPool) {
            await FZPool.refresh();
            allPoolsData = FZPool.all();
        }
        return { ok: true, message: resultat.message || 'Équipe mise à jour.' };
    } catch (erreur) {
        console.error(`Erreur ${chemin} :`, erreur);
        return { ok: false, message: 'Erreur de connexion au serveur.' };
    }
}

/** Le « + » d'un agent libre : qui lui laisse sa place ? */
function ouvrirAjoutLibre(poolName, nom) {
    const j = lbJoueurs(poolName).find(x => x.nom === nom);
    if (!j) return;
    const r = libresEtat.remplacer && libresEtat.remplacer.poolName === poolName ? libresEtat.remplacer : null;
    ouvrirChoixPlace({
        poolName,
        titre: `Ajouter ${j.nom}`,
        arrivant: { nom: j.nom },
        categories: j.categories,
        preselection: r ? r.nom : null,
        confirmer: async (retrait, versIR) => {
            const resultat = await envoyerMouvement('/h2h/agents-libres/ajouter', { ajout: j.nom, retrait, versIR });
            if (resultat.ok) {
                libresEtat = { ...libresEtat, remplacer: null, message: resultat.message, erreur: false };
                dessinerListeLibres(poolName);
            }
            return resultat;
        }
    });
}

/**
 * Depuis « Modifier l'alignement » : ouvrir les agents libres pour remplacer
 * ce joueur (libéré, ou sur la liste IR s'il est blessé).
 */
function remplacerParAgentLibre(nom, categorie, versIR) {
    libresEtat = { ...libresEtat, remplacer: { poolName: currentPoolName, nom, categorie, versIR: !!versIR }, message: '', erreur: false, limite: LB_PAGE };
    switchH2HTab('libres');
    window.scrollTo(0, 0);
}

// ==================== LA LISTE IR, DANS « MON ÉQUIPE » ====================

/** Le bloc « Liste des blessés (IR) » sous le banc de la fiche d'équipe. */
function renderIRFiche(rosterList, roster, { mienne }) {
    const pool = allPoolsData[currentPoolName];
    const quota = quotaIRPool(pool);
    const surIR = listeIREquipe(roster);
    if (!quota || (!mienne && !surIR.length)) return;
    const esc = escapeHtmlText;
    const ready = typeof injState !== 'undefined' && injState.ready;
    const jour = iso => (h2hJourUTC(iso) || new Date()).toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', timeZone: 'UTC' });

    const bloc = document.createElement('section');
    bloc.className = 'roster-block bench-block ir-block';
    bloc.setAttribute('aria-labelledby', 'irTitre');
    const rangees = surIR.map(x => {
        const st = getCurrentPlayerStats(x.nom, null);
        const club = clubLibre(st);
        const retabli = ready && !blessureLibre(x.nom, club);
        const blessure = typeof injBadge === 'function' ? injBadge(x.nom, club) : '';
        return `
            <li class="ir-rangee${retabli ? ' is-retabli' : ''}">
                ${photoJoueurHTML(x.nom, st && st.playerId, club, 'ir-photo')}
                <span class="ss-id">
                    <span class="ss-name">${esc(x.nom)}${blessure}</span>
                    <span class="ss-meta">${esc([LB_POSTE[x.categorie], club].filter(Boolean).join(' · '))}${x.depuis ? ` · depuis le ${esc(jour(x.depuis))}` : ''}${retabli ? ' · <em>Rétabli</em>' : ''}</span>
                </span>
                ${mienne ? `<span class="ir-actions">
                    <button type="button" class="ir-btn is-plein" data-ir-reactiver="${escapeAttr(x.nom)}">Réactiver</button>
                    <button type="button" class="ir-btn" data-ir-liberer="${escapeAttr(x.nom)}">Libérer</button>
                </span>` : ''}
            </li>`;
    }).join('');
    const retablis = ready ? surIR.filter(x => !blessureLibre(x.nom, clubLibre(getCurrentPlayerStats(x.nom, null)))) : [];
    bloc.innerHTML = `
        <header class="bench-head">
            <h3 class="bench-title" id="irTitre">Liste des blessés (IR) <span>${surIR.length}/${quota}</span></h3>
            <p class="bench-hint">${mienne
                ? 'Seul un joueur blessé peut y aller : il ne marque pas et libère sa place pour un agent libre. Touche un joueur blessé de ton alignement pour l’y mettre.'
                : 'Les joueurs blessés mis de côté par cette équipe. Ils ne marquent pas.'}</p>
        </header>
        ${benchMessageEnAttente ? `<p class="bench-msg" role="status">${esc(benchMessageEnAttente)}</p>` : ''}
        ${mienne && retablis.length ? `<p class="bench-msg is-alerte" role="status">${esc(retablis[0].nom)} n’est plus blessé : réactive-le ou libère-le avant d’ajouter un agent libre.</p>` : ''}
        ${surIR.length ? `<ul class="ir-liste">${rangees}</ul>` : '<p class="bench-empty">Aucun joueur sur la liste IR.</p>'}`;
    // Sans banc, le message du dernier mouvement s'affiche ici (renderBancFiche l'a sinon déjà montré).
    benchMessageEnAttente = '';
    if (mienne) {
        bloc.addEventListener('click', async e => {
            const reactiver = e.target.closest('[data-ir-reactiver]');
            if (reactiver) { reactiverDepuisIR(reactiver.dataset.irReactiver); return; }
            const liberer = e.target.closest('[data-ir-liberer]');
            if (liberer) libererDepuisIR(liberer.dataset.irLiberer);
        });
    }
    rosterList.appendChild(bloc);
}

/** Réactiver : il reprend la place d'un joueur de sa catégorie, qui est libéré (ou va sur la liste IR). */
function reactiverDepuisIR(nom) {
    const poolName = currentPoolName;
    const mienne = lbEquipeDe(poolName);
    const x = mienne && listeIREquipe(mienne.equipe).find(y => y.nom === nom);
    if (!x) return;
    const st = getCurrentPlayerStats(nom, null);
    const categories = categoriesLibre(st).length ? categoriesLibre(st) : [x.categorie];
    ouvrirChoixPlace({
        poolName,
        titre: `Réactiver ${nom}`,
        arrivant: { nom, depuisIR: true },
        categories,
        confirmer: async (retrait, versIR) => {
            const resultat = await envoyerMouvement('/h2h/ir/reactiver', { joueur: nom, retrait, versIR });
            if (resultat.ok) { benchMessageEnAttente = resultat.message; showTeamRoster(poolName, currentTeamName); }
            return resultat;
        }
    });
}

async function libererDepuisIR(nom) {
    const ok = await fzConfirm({ title: `Libérer ${nom} ?`, message: 'Il quitte ta liste IR et devient agent libre : une autre équipe pourra le prendre.', confirmLabel: 'Libérer', danger: true });
    if (!ok) return;
    const resultat = await envoyerMouvement('/h2h/ir/liberer', { joueur: nom });
    benchMessageEnAttente = resultat.message;
    showTeamRoster(currentPoolName, currentTeamName);
}
