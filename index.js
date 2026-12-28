let fullPlayerData = [],
    rookiePlayerData = [],
    teamData = [],
    imageList = [],
    goalieData = [],
    currentStats = null,
    currentTeams = null;

// Stats table pagination (Miller's Law — avoid dumping 100+ rows at once)
const STATS_PAGE_SIZE = 25;
let statsVisibleCount = STATS_PAGE_SIZE;
let statsFullList = [];
const BASE_URL = window.location.hostname.includes("localhost") ? "http://localhost:3000" : window.location.origin;
const PROV_ABBR = {"Alberta":"AB","British Columbia":"BC","Manitoba":"MB","New Brunswick":"NB","Newfoundland and Labrador":"NL","Northwest Territories":"NT","Nova Scotia":"NS","Nunavut":"NU","Ontario":"ON","Prince Edward Island":"PE","Quebec":"QC","Québec":"QC","Saskatchewan":"SK","Yukon":"YT","Alabama":"AL","Alaska":"AK","Arizona":"AZ","Arkansas":"AR","California":"CA","Colorado":"CO","Connecticut":"CT","Delaware":"DE","Florida":"FL","Georgia":"GA","Hawaii":"HI","Idaho":"ID","Illinois":"IL","Indiana":"IN","Iowa":"IA","Kansas":"KS","Kentucky":"KY","Louisiana":"LA","Maine":"ME","Maryland":"MD","Massachusetts":"MA","Michigan":"MI","Minnesota":"MN","Mississippi":"MS","Missouri":"MO","Montana":"MT","Nebraska":"NE","Nevada":"NV","New Hampshire":"NH","New Jersey":"NJ","New Mexico":"NM","New York":"NY","North Carolina":"NC","North Dakota":"ND","Ohio":"OH","Oklahoma":"OK","Oregon":"OR","Pennsylvania":"PA","Rhode Island":"RI","South Carolina":"SC","South Dakota":"SD","Tennessee":"TN","Texas":"TX","Utah":"UT","Vermont":"VT","Virginia":"VA","Washington":"WA","West Virginia":"WV","Wisconsin":"WI","Wyoming":"WY","District of Columbia":"DC"};

function getCurrentPlayerStats(t, e) {
    if (!currentStats || !currentStats.players) return null;
    if (e) {
        const t = currentStats.players.find(t => t.playerId === e);
        if (t) return t
    }
    return currentStats.players.find(e => e.playerName === t)
}

function getCurrentTeamStats(t) {
    return currentTeams && currentTeams.teams ? currentTeams.teams.find(e => e.teamFullName === t) : null
}

/* ==================== TRI : UNE SEULE SAISON ====================
 *
 * Le tri lisait `stats ? stats[cle] : joueur[cle]` — deux saisons dans un
 * même classement. `joueur[cle]` vient de nhl_filtered_stats.json, la liste
 * de repêchage, qui garde volontairement les totaux de l'an passé. Un joueur
 * absent de /current-stats était donc comparé avec ses 100 points de la
 * saison écoulée à des coéquipiers notés sur la saison en cours : il montait
 * en tête d'un tableau par ailleurs à zéro. C'est ce qui rendait le tri par
 * points incompréhensible.
 *
 * La règle est maintenant tranchée une fois pour tout le tableau : si
 * /current-stats a répondu, il fait foi pour tout le monde (zéro compris) ;
 * sinon on retombe en bloc sur la liste locale. Jamais un mélange.
 *
 * Quelle saison /current-stats contient est décidé côté serveur par
 * statsSeasonId() (lib/season.js) : la dernière saison complétée tant que la
 * saison régulière n'a pas commencé. Rien à décider ici.
 */

/** Vrai dès que /current-stats a répondu avec des joueurs. */
function statsCourantesPretes() {
    return !!(currentStats && Array.isArray(currentStats.players) && currentStats.players.length);
}

/* ==================== SAISON AFFICHÉE : RÉELLE OU PROJETÉE ====================
 *
 * Le sélecteur « Saison » bascule tout le tableau d'une source à l'autre,
 * jamais un mélange des deux (même règle que le tri ci-dessus) :
 *   - « stats » : /current-stats, soit la dernière saison complétée tant que
 *     la saison régulière n'a pas commencé, puis la saison en cours dès son
 *     ouverture — le serveur en décide (statsSeasonId, lib/season.js). Le
 *     libellé suit `currentStats.season` : il nomme toujours la saison que
 *     le tableau affiche réellement, sans rien à changer ici chaque automne.
 *   - « projection » : les chiffres projetés de la trousse de repêchage
 *     (draftkitData.js), téléchargée au premier choix seulement — 1 Mo que
 *     la plupart des visites n'ont pas à payer.
 */
let statsMode = "stats";
let projectionPools = null;

function modeProjection() {
    return statsMode === "projection" && !!projectionPools;
}

/** « 2025-26 », depuis 20252026 comme depuis « 2025-2026 ». */
function libelleSaison(saison) {
    const chiffres = String(saison || "").replace(/\D/g, "");
    return chiffres.length === 8 && "function" == typeof seasonLabel ? seasonLabel(chiffres) : "";
}

function libellerModesSaison() {
    const reel = document.querySelector('#seasonMode option[value="stats"]'),
        projete = document.querySelector('#seasonMode option[value="projection"]');
    if (!reel || !projete) return;
    const saison = statsCourantesPretes() ? libelleSaison(currentStats.season) : "";
    // L'année d'abord : sur téléphone, le sélecteur tronque la fin du libellé.
    reel.textContent = saison ? `Stats ${saison}` : "Stats réelles";
    const kit = "undefined" != typeof FZDraftKit ? libelleSaison(FZDraftKit.saison) : "";
    projete.textContent = kit ? `Projetées ${kit}` : "Projections";
}

async function changerModeSaison() {
    const select = document.getElementById("seasonMode");
    statsMode = select.value;
    if ("projection" === statsMode && !projectionPools) {
        showSkeletonLoader();
        try {
            await FZDraftKit.charger();
            const pools = FZDraftKit.pools("projection");
            // La moitié des fiches de la trousse n'ont pas d'identifiant LNH :
            // sans lui, ni photo ni fiche du joueur.
            FZDraftKit.attacherIds([pools.skaters, pools.goalies],
                [...(statsCourantesPretes() ? currentStats.players : []), ...fullPlayerData, ...goalieData]);
            projectionPools = pools;
        } catch (err) {
            console.warn("⚠️ Projections indisponibles :", err);
            select.value = statsMode = "stats";
        }
    }
    libellerModesSaison();
    updateTable();
}

/** En projection, chaque colonne chiffrée le dit dans son infobulle. */
function colonnesDuMode(columns) {
    if (!modeProjection()) return columns;
    return columns.map(c => "rank-col" === c.cls || "player-col" === c.cls ? c : { ...c, title: `${c.title} (projection)` });
}

/** Un nombre, toujours : null, undefined, '' et NaN valent 0. */
function nombreStat(valeur) {
    const n = Number(valeur);
    return Number.isFinite(n) ? n : 0;
}

/**
 * Valeur de tri d'un joueur pour une colonne.
 *
 * `points` chez un gardien n'est pas la colonne `points` de la LNH mais son
 * pointage de pool — même formule que le classement et l'accueil, tirée de
 * lib/scoring.js plutôt que recopiée ici.
 */
function valeurDeTri(ligne, nom, playerId, cle, estGardien) {
    if (TRIS_POOL[cle]) return triPoolPossible() ? valeurTriPool(playerId || getCurrentPlayerStats(nom)?.playerId, cle) : 0;
    const source = !modeProjection() && statsCourantesPretes()
        ? getCurrentPlayerStats(nom, playerId)
        : ligne;
    if (!source) return 0;
    if (estGardien && cle === "points") {
        return "function" == typeof goaliePoolPoints
            ? nombreStat(goaliePoolPoints(source))
            : 5 * nombreStat(source.shutouts) + 2 * nombreStat(source.wins) + nombreStat(source.otLosses);
    }
    return nombreStat(source[cle]);
}

/**
 * Comparateur décroissant, à égalité le nom par ordre alphabétique.
 *
 * Sans départage, deux joueurs à égalité gardaient l'ordre du fichier de
 * repêchage : l'ordre changeait donc d'une colonne à l'autre sans raison
 * visible. En début de saison, où tout le monde est à zéro, c'était tout le
 * tableau qui paraissait aléatoire.
 */
function comparerParStat(valeurA, valeurB, nomA, nomB) {
    if (valeurB !== valeurA) return valeurB - valeurA;
    return String(nomA || "").localeCompare(String(nomB || ""), "fr");
}
async function fetchPlayerData() {
    showSkeletonLoader();
    try {
        const t = await fetch("nhl_filtered_stats.json");
        if (!t.ok) throw new Error(`Error: ${t.status} - ${t.statusText}`);
        const e = await t.json();
        fullPlayerData = [...e.Top_50_Defenders, ...e.Top_100_Offensive_Players, ...e.Top_Rookies], rookiePlayerData = e.Top_Rookies || [], teamData = e.Teams, goalieData = e.Top_50_Goalies;
        try {
            const t = await fetch(`${BASE_URL}/current-stats`, {
                cache: "no-cache"
            });
            currentStats = await t.json(), console.log(`✅ Current stats loaded: ${currentStats.players.length} players, last updated: ${currentStats.lastUpdated}`)
        } catch (t) {
            console.warn("⚠️ Could not load current stats, using cached data:", t)
        }
        try {
            const t = await fetch(`${BASE_URL}/current-teams`, {
                cache: "no-cache"
            });
            currentTeams = await t.json(), console.log(`✅ Current team standings loaded: ${currentTeams.teams.length} teams, last updated: ${currentTeams.lastUpdated}`)
        } catch (t) {
            console.warn("⚠️ Could not load current team standings, using cached data:", t)
        }
        lireFiltreDeLAdresse(), libellerModesSaison(), updateTable()
    } catch (t) {
        console.error("Failed to fetch player data:", t), hideSkeletonLoader()
    }
}
async function fetchImageData() {
    // Les photos viennent du CDN de la LNH (voir headshots.js) : rien à charger.
}

function getMatchingImage(t) {
    return resolveHeadshotByName(t)
}

function getTeamLogoPath(t) {
    if (!t || "null" === t) return null;
    return `teams/${t.split(",").pop().trim()}.png`
}

/* ==================== FILTRES : POSITION, RECHERCHE ET TRI ====================
 *
 * Les pastilles de position (#playerFilter) et les en-têtes triables ont
 * remplacé les sélecteurs « Filtre » et « Trier par » : l'état vit ici
 * plutôt que dans deux <select>. Le tri est partagé entre les tableaux ; une
 * clé qu'un tableau n'a pas (les buts, chez les gardiens) y retombe sur les
 * points, sans être oubliée pour autant au retour aux patineurs.
 */
let statsFilter = "all";
let statsSort = "points";
// L'onglet « Agents libres » (stats.html, statsFiltres.js) : les joueurs que
// personne n'a dans le pool actif. La feuille de filtres : un club de la LNH.
let statsLibres = false;
let statsClub = "";

/** 'moi', 'pris', 'libre', ou null sans pool repêché (statsFiltres.js). */
function proprioJoueur(nom) {
    return "function" == typeof window.fzStatsProprio ? window.fzStatsProprio(nom) : null;
}
function estLibre(nom) {
    return !statsLibres || "libre" === proprioJoueur(nom);
}
/** Le club actuel : le dernier sigle d'un joueur échangé en cours de saison. */
function clubActuel(joueur) {
    return String(clubJoueur(joueur) || "").split(",").pop().trim();
}
function estDuClub(joueur) {
    return !statsClub || clubActuel(joueur) === statsClub;
}

/** La clé de tri d'un tableau : celle choisie si l'une de ses colonnes la porte. */
function cleDeTri(columns) {
    return columns.some(c => c.sort === statsSort) ? statsSort : "points";
}

/** Sans accents ni majuscules : « stutzle » trouve Stützle, « lafreniere » Lafrenière. */
function normaliserRecherche(texte) {
    return String(texte || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/**
 * Le nom contient la recherche, ou la recherche est le sigle exact du club
 * (« mtl »). `club` est une fonction : le sigle d'un joueur se cherche dans
 * /current-stats, inutile de le faire pour chaque frappe qui n'a pas trois lettres.
 */
function correspondRecherche(recherche, nom, club) {
    if (!recherche) return true;
    if (normaliserRecherche(nom).includes(recherche)) return true;
    if (3 !== recherche.length) return false;
    return String(club() || "").split(",").some(c => normaliserRecherche(c) === recherche);
}

/** Club et position tels que la rangée les affiche : /current-stats d'abord. */
function clubJoueur(joueur) {
    return getCurrentPlayerStats(joueur.skaterFullName || joueur.goalieFullName, joueur.playerId)?.teamAbbrev
        || joueur.teamAbbrevs;
}
function positionJoueur(joueur) {
    return getCurrentPlayerStats(joueur.skaterFullName, joueur.playerId)?.position || joueur.positionCode;
}

/**
 * Le sigle d'un club de la LNH. La trousse le porte ; la liste de la saison
 * n'a que le nom complet, que la fiche du joueur sait lire (careerModal.js)
 * — getTeamAbbreviation devinait « SLB » pour St. Louis.
 */
function sigleClub(club) {
    return club.teamAbbrev
        || ("function" == typeof fzCareerTeamCode && fzCareerTeamCode(club.teamFullName))
        || getTeamAbbreviation(club.teamFullName);
}

/* ==================== RECHERCHE : TOUTES LES POSITIONS ====================
 *
 * Sous « Tous », le tableau liste les patineurs, recrues comprises : les
 * gardiens et les clubs ont leurs propres colonnes. Une recherche, elle,
 * fouille tout — « Dobes » trouve le gardien, « Canadiens » le club, « MTL »
 * les trois — et ajoute sous les patineurs une section par sorte trouvée.
 * Chaque section garde six colonnes, celles du tableau, sous ses propres
 * libellés (SECTION_GARDIENS, SECTION_CLUBS).
 */
let statsAutres = null;

/** Les listes du tableau : la saison réelle, ou les projections de la trousse. */
function sourcesDuTableau() {
    const projete = modeProjection();
    return {
        patineurs: projete ? projectionPools.skaters : fullPlayerData,
        gardiens: projete ? projectionPools.goalies : goalieData,
        clubs: projete ? projectionPools.teams : teamData
    };
}

/** Les gardiens que la recherche et les filtres laissent, triés comme leur onglet. */
function gardiensTrouves(recherche, gardiens) {
    const e = cleDeTri(colonnesGardiens());
    return gardiens.filter(g => estLibre(g.goalieFullName) && estDuClub(g)
        && correspondRecherche(recherche, g.goalieFullName, () => clubJoueur(g)))
        .sort((t, a) => comparerParStat(
            valeurDeTri(t, t.goalieFullName, t.playerId, e, !0),
            valeurDeTri(a, a.goalieFullName, a.playerId, e, !0),
            t.goalieFullName, a.goalieFullName
        ));
}

/**
 * Vrai quand le classement des clubs se lit dans /current-teams. Les clubs
 * souffraient du même mélange que les joueurs : un club absent de
 * /current-teams était classé sur ses points de l'an passé.
 */
function clubsCourantsPrets() {
    return !modeProjection() && !!(currentTeams && currentTeams.teams && currentTeams.teams.length);
}

/** Les clubs que la recherche laisse, au classement de la LNH. */
function clubsTrouves(recherche, clubs) {
    const clubsPrets = clubsCourantsPrets();
    return clubs.filter(c => correspondRecherche(recherche, c.teamFullName, () => sigleClub(c))).sort((t, e) => {
        const a = clubsPrets ? getCurrentTeamStats(t.teamFullName) : t,
            n = clubsPrets ? getCurrentTeamStats(e.teamFullName) : e;
        return comparerParStat(nombreStat(a && a.points), nombreStat(n && n.points),
            t.teamFullName, e.teamFullName)
    });
}

/**
 * Ce qu'une recherche sous « Tous » trouve en plus des patineurs. Les filtres
 * affichés valent pour tout ce qui est listé : un club pris dans le pool
 * n'est pas un agent libre, et le filtre d'équipe ne garde que son club.
 */
function autresResultats(recherche, sources) {
    return {
        gardiens: gardiensTrouves(recherche, sources.gardiens),
        clubs: clubsTrouves(recherche, sources.clubs).filter(c => estLibre(c.teamFullName)
            && (!statsClub || sigleClub(c) === statsClub))
    };
}

function updateTable() {
    const t = statsFilter,
        a = normaliserRecherche(document.getElementById("searchInput").value);
    clearStatsPagination();
    const sources = sourcesDuTableau(),
        patineurs = sources.patineurs;
    statsAutres = null;
    if ("teams" === t) return void populateTeamTable(clubsTrouves(a, sources.clubs).filter(c => estLibre(c.teamFullName)));
    if ("goalies" === t) return void populateGoalieTable(gardiensTrouves(a, sources.gardiens));
    const e = cleDeTri(colonnesPatineurs());
    let n;
    if ("offensive" === t) n = patineurs.filter(j => ["C", "R", "L"].includes(j.positionCode));
    else if ("defensive" === t) n = patineurs.filter(j => "D" === j.positionCode);
    // Centres et ailiers : la position que la rangée affiche, pas celle de la trousse.
    else if (["C", "L", "R"].includes(t)) n = patineurs.filter(j => positionJoueur(j) === t);
    else if ("rookies" === t) n = patineurs.filter(estRecrue);
    else n = patineurs.slice();
    if (a) n = n.filter(j => correspondRecherche(a, j.skaterFullName, () => clubJoueur(j)));
    if (statsLibres) n = n.filter(j => estLibre(j.skaterFullName));
    if (statsClub) n = n.filter(estDuClub);
    if ("all" === t && a) statsAutres = autresResultats(a, sources);
    n.sort((t, a) => comparerParStat(
        valeurDeTri(t, t.skaterFullName, t.playerId, e, !1),
        valeurDeTri(a, a.skaterFullName, a.playerId, e, !1),
        t.skaterFullName, a.skaterFullName
    )), statsFullList = n, statsVisibleCount = STATS_PAGE_SIZE, populatePlayerTable(n)
}

/** Une pastille de position : la seule pressée, et visible dans sa rangée défilante. */
function choisirFiltre(valeur) {
    statsFilter = valeur;
    document.querySelectorAll("#playerFilter .st-chip").forEach(chip => {
        const actif = chip.dataset.filter === valeur;
        chip.setAttribute("aria-pressed", String(actif));
        if (actif) chip.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
}

/** Le ✕ de la recherche n'apparaît qu'avec quelque chose à effacer. */
function synchroniserEffacer() {
    const effacer = document.getElementById("searchClear");
    if (effacer) effacer.hidden = !document.getElementById("searchInput").value;
}

function viderRecherche() {
    document.getElementById("searchInput").value = "";
    synchroniserEffacer();
}

/**
 * Bouton de l'état vide : tout revient à l'ouverture de la page, sauf la
 * saison et l'onglet (« Agents libres » reste ouvert).
 */
function reinitialiserFiltres() {
    viderRecherche();
    choisirFiltre("all");
    statsSort = "points";
    statsClub = "";
    updateTable();
}

/** Une rangée de club mène à ses joueurs : le filtre d'équipe, sans la recherche qui l'a trouvée. */
function voirClub(sigle) {
    statsClub = sigle;
    viderRecherche();
    choisirFiltre("all");
    updateTable();
}

function initStatsFilters() {
    const recherche = document.getElementById("searchInput");
    recherche.addEventListener("input", () => { synchroniserEffacer(); updateTable(); });
    // Échap vide le champ, comme le ✕ ; il ne fait rien sur un champ déjà vide.
    recherche.addEventListener("keydown", e => {
        if ("Escape" !== e.key || !recherche.value) return;
        e.preventDefault();
        viderRecherche();
        updateTable();
    });
    document.getElementById("searchClear")?.addEventListener("click", () => {
        viderRecherche();
        updateTable();
        recherche.focus();
    });
    document.getElementById("playerFilter")?.addEventListener("click", e => {
        const chip = e.target.closest(".st-chip");
        if (!chip || chip.dataset.filter === statsFilter) return;
        choisirFiltre(chip.dataset.filter);
        updateTable();
    });
    synchroniserEffacer();
}
/**
 * Colonnes du tableau des patineurs.
 *
 * `sort` est la clé que l'en-tête écrit dans statsSort quand on le touche,
 * puis le rendu est relancé.
 *
 * Abréviations en français (PJ/B/A/PTS) plutôt qu'en anglais : le reste du
 * site est en français, et chacune porte une infobulle — l'utilisateur ne
 * devrait pas avoir à deviner ce que signifie une colonne.
 */
const SKATER_COLUMNS = [
    { label: '#', cls: 'rank-col', title: 'Rang', w: '6%' },
    { label: 'Joueur', cls: 'player-col', w: '50%' },
    { label: 'PJ', sort: 'gamesPlayed', title: 'Parties jouées', w: '11%' },
    { label: 'B', sort: 'goals', title: 'Buts', w: '11%' },
    { label: 'A', sort: 'assists', title: 'Passes décisives', w: '11%' },
    { label: 'PTS', sort: 'points', title: 'Points', cls: 'points-column', w: '11%' }
];

/** Gardiens : chaque colonne chiffrée se trie aussi, PTS étant le pointage de pool. */
const GOALIE_COLUMNS = [
    { label: '#', cls: 'rank-col', title: 'Rang', w: '6%' },
    { label: 'Gardien', cls: 'player-col', w: '38%' },
    { label: 'PJ', sort: 'gamesPlayed', title: 'Parties jouées', w: '8%' },
    { label: 'V', sort: 'wins', title: 'Victoires', w: '7%' },
    { label: 'D', sort: 'losses', title: 'Défaites', w: '7%' },
    { label: 'DP', sort: 'otLosses', title: 'Défaites en prolongation', w: '8%' },
    { label: '%ARR', sort: 'savePct', title: 'Pourcentage d\'arrêts', w: '10%' },
    { label: 'BL', sort: 'shutouts', title: 'Blanchissages', w: '7%' },
    { label: 'PTS', sort: 'points', title: 'Points', cls: 'points-column', w: '9%' }
];

/* ==================== FPTS PAR MATCH ET % DÉTENU ====================
 *
 * La fiche du joueur mène ici (andy, 2026-12-21) : ses tuiles « rang »,
 * « FPts par match » et « Détenu » ouvrent la liste de son poste (ou des
 * recrues), les meilleurs en haut — stats.html?filtre=offensive&tri=fptsMoy.
 * Deux tris de plus, chacun avec sa colonne, qui n'apparaît que quand il est
 * choisi. Mêmes règles que la fiche (lib/detention.js) : la vraie moyenne du
 * relevé de minuit, classée seulement à partir du seuil de matchs du poste
 * (les autres descendent en bas, « — ») ; le % mêle le compte des pools du
 * site et le modèle selon le rang.
 */
const TRIS_POOL = {
    fptsMoy: { label: 'FPts/m', title: 'FPts par match (classé à partir du quart des matchs du plus actif du poste)' },
    detenu: { label: '%DÉT', title: 'Pourcentage des pools qui l’ont (ajusté selon son rang)' }
};
let poolTriDe = null, poolTriFpts = null, poolTriPct = null, poolTriResume;

function triPoolPossible() {
    return !!window.FZDetention && !modeProjection() && statsCourantesPretes()
        && (currentStats.players || []).some(p => FZDetention.moyenneFpts(p) != null);
}

/** Les moyennes classées du relevé, par id : la moyenne, ou null sous le seuil. */
function moyennesClassees() {
    if (poolTriDe !== currentStats) { poolTriDe = currentStats; poolTriFpts = null; poolTriPct = null; }
    if (!poolTriFpts) {
        const D = FZDetention, joueurs = window.fzStatsDuPool ? fzStatsDuPool(currentStats.players || []) : currentStats.players || [];
        const avecMoy = joueurs.filter(p => D.moyenneFpts(p) != null);
        const seuils = {};
        for (const g of ['F', 'D', 'G']) seuils[g] = D.seuilDe(avecMoy.filter(p => D.groupeDe(p.position) === g));
        // Sous « Recrues », le seuil des recrues patineurs, comme la fiche.
        const seuilRecrues = D.seuilDe(avecMoy.filter(p => p.isRookie === true && D.groupeDe(p.position) !== 'G'));
        const classer = seuil => new Map(joueurs.map(p => {
            const moy = D.moyenneFpts(p);
            return [String(p.playerId), moy != null && Number(p.fptsMatchs) >= seuil(p) ? moy : null];
        }));
        poolTriFpts = {
            poste: classer(p => seuils[D.groupeDe(p.position)]),
            recrues: classer(() => seuilRecrues)
        };
    }
    return "rookies" === statsFilter ? poolTriFpts.recrues : poolTriFpts.poste;
}

/** Les % détenus, une fois le compte des pools lu (/players/detention). */
function pourcentagesClasses() {
    moyennesClassees();
    if (poolTriResume === undefined) {
        poolTriResume = null;
        fetch(`${BASE_URL}/players/detention`).then(r => r.ok ? r.json() : null).catch(() => null).then(resume => {
            poolTriResume = resume || { pools: 0, formats: [], detenus: {} };
            poolTriPct = null;
            if ("detenu" === statsSort) updateTable();
        });
    }
    if (!poolTriResume) return null;
    if (!poolTriPct) poolTriPct = FZDetention.pourcentagesDetenus(currentStats.players || [], poolTriResume);
    return poolTriPct;
}

/** La valeur d'un tri du pool : -1 sous le seuil ou sans relevé, pour finir en bas. */
function valeurTriPool(playerId, cle) {
    const id = String(playerId);
    if ("fptsMoy" === cle) { const v = moyennesClassees().get(id); return v == null ? -1 : v; }
    // À égalité de % (souvent 100 en haut), la meilleure moyenne d'abord :
    // un centième de la moyenne, qui ne change jamais le % entier.
    const pct = pourcentagesClasses();
    if (!pct || !pct.has(id)) return -1;
    const moy = FZDetention.moyenneFpts(getCurrentPlayerStats("", playerId) || {});
    return pct.get(id) + Math.min(0.99, Math.max(0, moy || 0) / 100);
}

/** La cellule de la colonne du tri du pool. */
function celluleTriPool(playerId) {
    if (!TRIS_POOL[statsSort] || !triPoolPossible()) return "";
    const v = valeurTriPool(playerId, statsSort);
    const texte = v < 0 ? "—" : "fptsMoy" === statsSort ? (Math.round(v * 10) / 10).toFixed(1).replace(".", ",") : `${Math.floor(v)}`;
    return `<td class="points-column">${texte}</td>`;
}

/**
 * Les colonnes, avec celle du tri du pool quand il est choisi : ajoutée au
 * bout chez les patineurs ; chez les gardiens, qui ont déjà neuf colonnes,
 * elle prend la place de PTS.
 */
function avecTriPool(columns, largeurJoueur, remplacer) {
    const extra = TRIS_POOL[statsSort];
    if (!extra || !triPoolPossible()) return columns;
    const colonne = { label: extra.label, sort: statsSort, title: extra.title, cls: 'points-column', w: '14%' };
    const autres = columns.map(c => "player-col" === c.cls ? { ...c, w: largeurJoueur }
        : "points-column" === c.cls ? (remplacer ? colonne : { ...c, cls: undefined }) : c);
    return remplacer ? autres : autres.concat(colonne);
}
function colonnesPatineurs() { return avecTriPool(SKATER_COLUMNS, '38%', false); }
function colonnesGardiens() { return avecTriPool(GOALIE_COLUMNS, '33%', true); }

/**
 * Ouvre la liste demandée : un filtre de position et un tri. La fiche du
 * joueur l'appelle sur cette page ; ailleurs, elle charge stats.html avec
 * les mêmes paramètres.
 */
function appliquerFiltreEtTri(filtre, tri) {
    if (filtre && document.querySelector(`#playerFilter .st-chip[data-filter="${filtre}"]`)) choisirFiltre(filtre);
    if (tri && (TRIS_POOL[tri] || [...SKATER_COLUMNS, ...GOALIE_COLUMNS].some(c => c.sort === tri))) statsSort = tri;
    // Les tris du pool parlent de la saison réelle.
    const select = document.getElementById("seasonMode");
    if (TRIS_POOL[tri] && "projection" === statsMode && select) {
        select.value = statsMode = "stats";
        select.dispatchEvent(new Event("change"));
    }
    viderRecherche();
    statsClub = "";
    if ("function" == typeof switchStatsTab) switchStatsTab("tous");
    updateTable();
}
window.fzStatsAppliquer = appliquerFiltreEtTri;

/** stats.html?filtre=…&tri=… (la fiche du joueur, ouverte d'une autre page). */
function lireFiltreDeLAdresse() {
    const params = new URLSearchParams(window.location.search);
    const filtre = params.get("filtre"), tri = params.get("tri");
    if (!filtre && !tri) return;
    if (filtre && document.querySelector(`#playerFilter .st-chip[data-filter="${filtre}"]`)) choisirFiltre(filtre);
    if (tri && (TRIS_POOL[tri] || [...SKATER_COLUMNS, ...GOALIE_COLUMNS].some(c => c.sort === tri))) statsSort = tri;
    params.delete("filtre");
    params.delete("tri");
    const reste = params.toString();
    history.replaceState(null, "", `${window.location.pathname}${reste ? `?${reste}` : ""}`);
}

/**
 * Construit <colgroup> + <thead>.
 *
 * Les largeurs passent par <colgroup> et non par des règles CSS en
 * nth-child : les précédentes avaient été écrites pour un tableau à six
 * colonnes et désignaient les mauvaises colonnes dès qu'on en ajoutait une.
 * Ici la largeur vit à côté du libellé, dans la même définition.
 * La colonne sans largeur absorbe l'espace restant.
 * `count`, s'il est donné, suit le libellé de la colonne joueur : « Joueur · 312 ».
 */
function buildTableHead(columns, activeSort, count) {
    const cells = columns.map(c => {
        const cls = [c.cls, c.sort ? 'sortable' : ''].filter(Boolean).join(' ');
        const actif = c.sort && c.sort === activeSort;
        const compte = 'player-col' === c.cls && null != count
            ? `<span class="th-count"> · ${count}</span>` : '';
        return `<th${cls ? ` class="${cls}${actif ? ' is-sorted' : ''}"` : ''}`
            + (c.title ? ` title="${c.title}"` : '')
            + (c.sort ? ` data-sort="${c.sort}" role="button" tabindex="0"` : '')
            + (actif ? ' aria-sort="descending"' : '')
            + `>${c.label}${compte}${actif ? '<span class="sort-caret" aria-hidden="true">▼</span>' : ''}</th>`;
    }).join('');
    return `${colgroupDe(columns)}<thead><tr>${cells}</tr></thead>`;
}

function colgroupDe(columns) {
    // La largeur passe par une variable CSS et non par `width` en ligne : un
    // style en ligne l'emporte sur toute feuille de style, ce qui rendait les
    // ajustements responsive impossibles sans !important.
    return `<colgroup>${columns.map(c => `<col${c.w ? ` style="--col-w:${c.w}"` : ''}>`).join('')}</colgroup>`;
}

/** Vrai dès que la recherche, un onglet de position ou un club restreint la liste. */
function filtresActifs() {
    return "all" !== statsFilter || !!statsClub || !!document.getElementById("searchInput")?.value.trim();
}

/**
 * Message d'état vide : une recherche infructueuse doit expliquer quoi faire,
 * et offrir la sortie d'un geste quand ce sont les filtres qui ont tout caché.
 * Une recherche faite sous une position peut viser un joueur d'une autre :
 * elle se relance alors sous « Tous », qui fouille tout.
 */
function buildEmptyState(colspan, message, hint) {
    // « Agents libres » sans pool repêché : personne n'est pris, rien à lister.
    if (statsLibres && null === proprioJoueur("")) {
        message = "Aucun pool repêché";
        hint = "Les agents libres sont les joueurs que personne n’a dans ton pool actif. Choisis un pool repêché pour les voir.";
    }
    const partout = "all" !== statsFilter && !!document.getElementById("searchInput")?.value.trim()
        ? '<button type="button" class="table-empty-reset" data-action="search-all">Chercher dans toutes les positions</button>'
        : '';
    const sortie = filtresActifs()
        ? '<button type="button" class="table-empty-reset" data-action="reset-filters">Réinitialiser les filtres</button>'
        : '';
    return `<tbody><tr class="table-empty-row"><td colspan="${colspan}">
        <div class="table-empty">
            <p class="table-empty-title">${message}</p>
            ${hint ? `<p class="table-empty-hint">${hint}</p>` : ''}
            ${partout || sortie ? `<div class="table-empty-actions">${partout}${sortie}</div>` : ''}
        </div>
    </td></tr></tbody>`;
}

/* Sections d'une recherche sous « Tous » : les six colonnes du tableau,
   relibellées. PTS est le pointage de pool, comme dans chaque onglet. */
const SECTION_GARDIENS = {
    titre: 'Gardiens',
    colonnes: [['PJ', 'Parties jouées'], ['V', 'Victoires'], ['BL', 'Blanchissages'], ['PTS', 'Points']]
};
const SECTION_CLUBS = {
    titre: 'Équipes',
    colonnes: [['PJ', 'Parties jouées'], ['V', 'Victoires'], ['D', 'Défaites'], ['PTS', 'Points']]
};

/** La ligne d'en-tête d'une section : « Gardiens · 2 » et ses colonnes. */
function enteteSection(section, compte) {
    const titre = colonnesDuMode(section.colonnes.map(([label, title]) => ({ label, title })));
    return `<tr><th class="rank-col" scope="col"></th>`
        + `<th class="player-col" scope="col">${section.titre}<span class="th-count"> · ${compte}</span></th>`
        + titre.map((c, i) => `<th scope="col" title="${c.title}"${i === titre.length - 1 ? ' class="points-column"' : ''}>${c.label}</th>`).join('')
        + `</tr>`;
}

/**
 * Ajoute au tableau les gardiens et les clubs trouvés. Chaque section a son
 * en-tête et son propre corps : les trois premiers rangs de chacune
 * ressortent (statsFiltres.css), comme dans un onglet. `enTete` : aucun
 * patineur trouvé, la première section prend l'en-tête du tableau.
 */
function ajouterSections(table, autres, enTete) {
    const sections = [
        [SECTION_GARDIENS, autres.gardiens, rangeeGardienSection],
        [SECTION_CLUBS, autres.clubs, rangeeClubSection]
    ].filter(([, liste]) => liste.length);
    sections.forEach(([section, liste, rangee], i) => {
        const tete = document.createElement(enTete && 0 === i ? "thead" : "tbody");
        if ("TBODY" === tete.tagName) tete.className = "sj-section";
        tete.innerHTML = enteteSection(section, liste.length);
        const corps = document.createElement("tbody");
        liste.forEach((ligne, index) => corps.appendChild(rangee(ligne, index)));
        table.append(tete, corps);
    });
}

/**
 * Chaque rendu le dit : la feuille de filtres et ses pastilles
 * (statsFiltres.js) suivent le tableau sans relire son contenu.
 */
function annoncerRendu(total, sorte) {
    document.dispatchEvent(new CustomEvent("fz:stats-rendu", { detail: { total, sorte } }));
}

/**
 * Recrue, pour le filtre « Recrues » et la pastille « R ».
 *
 * Le relevé /current-stats porte le drapeau du serveur, calculé selon les
 * règles du Calder depuis la carrière LNH du joueur (lib/recrueCalder.js).
 * Pour un joueur sans ce drapeau (relevé d'avant la règle, espoir de la
 * trousse que le relevé ne suit pas), l'ancienne liste sert de repli :
 * celle de la trousse en projections, Top_Rookies sinon.
 */
let recruesCalder = null, recruesCalderDe = null, recruesIds = null;
function drapeauxCalder() {
    if (recruesCalderDe !== currentStats) {
        recruesCalderDe = currentStats;
        const lignes = statsCourantesPretes() ? currentStats.players.filter(p => "boolean" == typeof p.isRookie) : [];
        recruesCalder = lignes.length ? new Map(lignes.map(p => [Number(p.playerId), p.isRookie])) : null;
    }
    return recruesCalder;
}
function estRecrue(joueur) {
    const calder = drapeauxCalder(), id = Number(joueur.playerId);
    if (calder && calder.has(id)) return calder.get(id);
    if (modeProjection()) return !!joueur.isRookie;
    if (!recruesIds) recruesIds = new Set(rookiePlayerData.map(r => r.playerId));
    return recruesIds.has(joueur.playerId);
}

/**
 * Pastilles après la position : « R » d'une recrue, puis TOI ou LIBRE dans
 * le pool actif. Sous l'onglet « Agents libres », tout le monde est libre :
 * la pastille LIBRE n'y dirait rien.
 */
function pastillesJoueur(nom, recrue) {
    const proprio = proprioJoueur(nom);
    return (recrue ? '<abbr class="sj-tag sj-tag-recrue" title="Recrue">R</abbr>' : "")
        + ("moi" === proprio ? '<span class="sj-tag sj-tag-moi" title="Dans ton équipe">TOI</span>'
            : "libre" === proprio && !statsLibres ? '<span class="sj-tag sj-tag-libre" title="Personne ne l’a dans ce pool">LIBRE</span>' : "");
}

async function populatePlayerTable(t) {
    const autres = statsAutres || { gardiens: [], clubs: [] },
        total = t.length + autres.gardiens.length + autres.clubs.length;
    annoncerRendu(total, statsAutres ? "résultats" : "joueurs");
    await fetchImageData();
    const e = document.getElementById("playerTable");
    const visible = t.slice(0, statsVisibleCount);
    const colonnes = colonnesPatineurs();
    const sortKey = cleDeTri(colonnes);

    if (!total) {
        const recherche = document.getElementById("searchInput").value.trim();
        e.innerHTML = buildTableHead(colonnesDuMode(colonnes), sortKey, 0)
            + buildEmptyState(colonnes.length, 'Aucun joueur trouvé',
                recherche ? 'Vérifie l\'orthographe, ou cherche le sigle d\'un club (MTL).' : '');
        renderStatsPagination(0);
        return;
    }

    if (!t.length) {
        // Seulement des gardiens ou des clubs : pas d'en-tête de patineurs vide.
        e.innerHTML = colgroupDe(colonnes);
        ajouterSections(e, autres, true);
        renderStatsPagination(0);
        return;
    }

    e.innerHTML = buildTableHead(colonnesDuMode(colonnes), sortKey, t.length);
    const tbody = document.createElement("tbody");
    e.appendChild(tbody);
    visible.forEach((t, index) => {
        const a = t.skaterFullName,
            n = getCurrentPlayerStats(a, t.playerId),
            s = getMatchingImage(a),
            l = n?.headshot,
            o = n?.teamAbbrev || t.teamAbbrevs?.split(",").pop().trim(),
            r = t.playerId && o ? buildHeadshotUrl(t.playerId, o) : null,
            d = s || l || r,
            i = n?.teamAbbrev ? `teams/${n.teamAbbrev}.png` : getTeamLogoPath(t.teamAbbrevs);
        // Même source que le tri : `n.gamesPlayed > 0` faisait retomber la
        // ligne sur la liste de repêchage dès qu'un joueur n'avait pas encore
        // joué, si bien que la colonne affichait les points de l'an passé
        // pendant que le tri, lui, comparait des zéros. Les deux lisent
        // désormais la même saison.
        const src = !modeProjection() && statsCourantesPretes() ? n : t;
        const c = nombreStat(src && src.gamesPlayed),
            u = nombreStat(src && src.goals),
            m = nombreStat(src && src.assists),
            h = nombreStat(src && src.points);
        const g = photoJoueur(d, o, a),
            p = n?.position || t.positionCode || "N/A",
            y = document.createElement("tr");
        if (t.playerId) y.dataset.pid = String(t.playerId);
        y.innerHTML = `\n            <td class="rank-col">${index + 1}</td>\n            <td class="player-col"><div class="player-cell">${g}<div class="player-ident"><span class="player-name">${nomJoueurHTML(a)}${injBadge(a, o)}${watchBadge(a, o)}</span>${metaJoueur(o, p, pastillesJoueur(a, estRecrue(t)) + serieStatsHTML(t.playerId, src === n))}</div></div></td>\n            <td>${c}</td>\n            <td>${u}</td>\n            <td>${m}</td>\n            <td${celluleTriPool(t.playerId) ? '' : ' class="points-column"'}>${h}</td>\n            ${celluleTriPool(t.playerId)}\n        `;
        // Une fiche de la trousse sans identifiant LNH n'a pas de fiche à ouvrir.
        t.playerId && makeRowInteractive(y, () => showCareerStats(t.playerId, t.skaterFullName, !1),
            `Voir la fiche de ${a}`);
        tbody.appendChild(y)
    });
    ajouterSections(e, autres, false);
    marquerColonneTriee(e);
    renderStatsPagination(t.length);
    chargerSeriesStats();
}

/*
 * La séquence de points (« 🔥 6 » : six matchs de suite avec au moins un
 * point), à côté du club et de la position. Elle se lit une fois par onglet
 * (/point-streaks, gardé dix minutes par FZMemo) ; les lignes déjà dessinées
 * la reçoivent à l'arrivée. Saison en cours seulement : en projection ou
 * avant les premiers matchs, la colonne parle d'une autre saison.
 */
let seriesStats = null;
function serieStatsHTML(playerId, saisonCourante) {
    if (!saisonCourante || !seriesStats || !playerId || typeof window.fzSerieHTML !== "function") return "";
    return window.fzSerieHTML(seriesStats[playerId]);
}
function chargerSeriesStats() {
    if (seriesStats || typeof window.fzSeriesPoints !== "function") return;
    if (modeProjection() || !statsCourantesPretes()) return;
    window.fzSeriesPoints().then(series => {
        seriesStats = series || {};
        if (modeProjection() || !statsCourantesPretes()) return;
        document.querySelectorAll("#playerTable tbody tr[data-pid] .player-meta").forEach(meta => {
            if (meta.querySelector(".fz-serie")) return;
            const pid = meta.closest("tr").dataset.pid;
            const html = window.fzSerieHTML(seriesStats[pid]);
            if (html) meta.insertAdjacentHTML("beforeend", html);
        });
    });
}

/**
 * Le nom, et sa forme courte « N. MacKinnon » que le téléphone affiche à la
 * place (stats-premium.css), comme le classement cumulatif.
 */
function nomJoueurHTML(nom) {
    const mots = String(nom || "").split(" ");
    if (mots.length < 2) return nom;
    return `<span class="pn-full">${nom}</span><span class="pn-short">${mots[0][0]}. ${mots.slice(1).join(" ")}</span>`;
}

/**
 * La photo d'une rangée, comme au classement cumulatif (.rr-avatar,
 * classement.css) : visage détouré dans un rond à la couleur du club
 * (.fz-shot, teamLogos.css), initiales dessous. Une photo qui ne charge pas
 * se retire et les découvre. Le club se lit déjà sous le nom : plus de logo
 * en médaillon. data-no-lazy : lazy-load.js poserait un carré gris opaque
 * par-dessus la couleur le temps du chargement.
 */
function photoJoueur(url, club, nom) {
    const couleur = typeof getTeamColors === "function" && club ? getTeamColors(club)[0] : "#3A414D";
    const initiales = String(nom || "").split(/\s+/).filter(Boolean).slice(0, 2).map(m => m[0]).join("").toUpperCase();
    const image = url ? `<img src="${url}" alt="" class="face" loading="lazy" data-no-lazy onerror="this.remove()">` : "";
    return `<span class="player-photo fz-shot" style="--fz-shot-team:${couleur}">${image}<span class="player-initials">${initiales}</span></span>`;
}

/**
 * Pastille de blessure, ou rien. injuries.js est une couche d'agrément :
 * si le script n'a pas chargé, le tableau doit s'afficher quand même
 * plutôt que d'échouer sur une fonction absente.
 */
function injBadge(playerName, teamAbbrev) {
    return typeof injuryBadgeHTML === 'function' ? injuryBadgeHTML(playerName, teamAbbrev) : '';
}

/** Pastille « À surveiller » de la trousse, même principe (draft-watch.js). */
function watchBadge(playerName, teamAbbrev) {
    return typeof watchBadgeHTML === 'function' ? watchBadgeHTML(playerName, teamAbbrev) : '';
}

/**
 * Ligne sous le nom : le club, puis la position en pastille. Mêmes libellés
 * que la salle de repêchage (draftDesk.js) — la LNH écrit « R », un pooler
 * lit « AD », et un même joueur doit se lire pareil d'une page à l'autre.
 */
const POSITIONS_FR = {
    C: ['C', 'Centre'], L: ['AG', 'Ailier gauche'], R: ['AD', 'Ailier droit'],
    D: ['D', 'Défenseur'], G: ['G', 'Gardien']
};

function metaJoueur(equipe, position, extra = "") {
    const pos = POSITIONS_FR[position];
    const club = equipe && "null" !== equipe ? `<span class="player-team">${equipe}</span>` : "";
    const pastille = pos ? `<abbr class="pos-tag" data-pos="${position}" title="${pos[1]}">${pos[0]}</abbr>` : "";
    return club || pastille || extra ? `<span class="player-meta">${club}${pastille}${extra}</span>` : "";
}

/**
 * Le tri se lit dans la colonne entière, pas seulement dans son en-tête —
 * celle du premier corps seulement : sous une recherche, les sections de
 * gardiens et de clubs ont d'autres colonnes à la même place.
 */
function marquerColonneTriee(table) {
    const th = table.querySelector("thead th.is-sorted");
    if (!th) return;
    [...(table.tBodies[0]?.rows || [])].forEach(tr => tr.cells[th.cellIndex]?.classList.add("is-sorted-col"));
}

/**
 * Rend une rangée activable à la souris ET au clavier.
 *
 * Un <tr> avec un simple onclick est invisible pour la navigation au
 * clavier : sans tabindex il n'est jamais atteignable, et sans gestion de
 * Entrée/Espace il reste inactivable.
 */
function makeRowInteractive(row, action, label) {
    row.classList.add('is-clickable');
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    if (label) row.setAttribute('aria-label', label);
    row.onclick = action;
    row.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action(); }
    };
}

/**
 * Tri par clic sur l'en-tête. Délégué sur le tableau parce que le contenu est
 * reconstruit à chaque rendu — un écouteur par <th> fuirait à chaque passe.
 */
function initStatsHeaderSorting() {
    const table = document.getElementById("playerTable");
    if (!table) return;

    const trier = (th) => {
        const key = th?.dataset?.sort;
        if (!key || key === statsSort) return;
        statsSort = key;
        updateTable();
    };

    table.addEventListener('click', e => {
        if (e.target.closest('[data-action="reset-filters"]')) { reinitialiserFiltres(); return; }
        if (e.target.closest('[data-action="search-all"]')) { choisirFiltre("all"); updateTable(); return; }
        trier(e.target.closest('th[data-sort]'));
    });
    table.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const th = e.target.closest('th[data-sort]');
        if (!th) return;
        e.preventDefault();
        trier(th);
    });
}
document.addEventListener('DOMContentLoaded', initStatsHeaderSorting);

// Stats pagination controls (Miller's Law)
function renderStatsPagination(total) {
    const container = document.getElementById("statsPagination");
    if (!container) return;
    const shown = Math.min(statsVisibleCount, total);
    if (total <= STATS_PAGE_SIZE) {
        container.innerHTML = total > 0
            ? `<div class="stats-page-info">${total} joueur${total > 1 ? 's' : ''}</div>`
            : '';
        return;
    }
    const moreBtn = shown < total
        ? `<button class="stats-show-more" onclick="showMorePlayers()">Voir plus (${total - shown} restant${total - shown > 1 ? 's' : ''})</button>`
        : '';
    container.innerHTML = `
        <div class="stats-page-info">${shown} sur ${total} joueurs</div>
        ${moreBtn}
    `;
}

function showMorePlayers() {
    statsVisibleCount += STATS_PAGE_SIZE;
    populatePlayerTable(statsFullList);
}

function clearStatsPagination() {
    const container = document.getElementById("statsPagination");
    if (container) container.innerHTML = '';
}

function populateGoalieTable(t) {
    annoncerRendu(t.length, "gardiens");
    const e = document.getElementById("playerTable");
    const colonnes = colonnesGardiens();
    const sortKey = cleDeTri(colonnes);
    if (!t.length) {
        e.innerHTML = buildTableHead(colonnesDuMode(colonnes), sortKey, 0)
            + buildEmptyState(colonnes.length, 'Aucun gardien trouvé');
        return;
    }
    e.innerHTML = buildTableHead(colonnesDuMode(colonnes), sortKey, t.length);
    const tbody = document.createElement("tbody");
    e.appendChild(tbody);
    t.forEach((t, index) => {
        const { stats: srcG, identite } = ficheGardien(t);
        let o, r, d, i, c, u, m;
        o = nombreStat(srcG && srcG.gamesPlayed), r = nombreStat(srcG && srcG.wins),
        d = nombreStat(srcG && srcG.losses), i = nombreStat(srcG && srcG.otLosses),
        // Sans partie jouée, ou sans pourcentage connu (0 = donnée absente,
        // voir lib/savePct.js), pas de pourcentage : « — », pas 0.000.
        c = o > 0 && nombreStat(srcG && srcG.savePct) > 0 ? nombreStat(srcG.savePct) : null, u = nombreStat(srcG && srcG.shutouts),
        m = valeurDeTri(t, t.goalieFullName, t.playerId, "points", !0);
        const g = document.createElement("tr");
        g.innerHTML = `\n            <td class="rank-col">${index + 1}</td>\n            <td class="player-col">${identite}</td>\n            <td>${o}</td>\n            <td>${r}</td>\n            <td>${d}</td>\n            <td>${i}</td>\n            <td>${c != null ? c.toFixed(3) : "—"}</td>\n            <td>${u}</td>\n            ${celluleTriPool(t.playerId) || `<td class="points-column">${m}</td>`}\n        `;
        rendreGardienActivable(g, t);
        tbody.appendChild(g)
    });
    marquerColonneTriee(e)
}

/**
 * Ce qu'une rangée de gardien affiche, onglet ou section : la ligne de
 * statistiques de la saison montrée, et la cellule « Gardien » — photo, nom,
 * pastilles, club.
 */
function ficheGardien(t) {
    const a = t.goalieFullName,
        n = getCurrentPlayerStats(a, t.playerId),
        club = n?.teamAbbrev || t.teamAbbrevs?.split(",").pop().trim(),
        photo = photoJoueur(getMatchingImage(a) || (t.playerId && club ? buildHeadshotUrl(t.playerId, club) : null), club, a);
    return {
        stats: !modeProjection() && statsCourantesPretes() ? n : t,
        identite: `<div class="player-cell">${photo}<div class="player-ident"><span class="player-name">${nomJoueurHTML(a)}${injBadge(a, club)}${watchBadge(a, club)}</span>${metaJoueur(club, "G", pastillesJoueur(a, !1))}</div></div>`
    };
}

function rendreGardienActivable(rangee, t) {
    t.playerId && makeRowInteractive(rangee, () => showCareerStats(t.playerId, t.goalieFullName, !0),
        `Voir la fiche de ${t.goalieFullName}`);
}

/** Un gardien trouvé par la recherche : PJ, V, BL et son pointage de pool (SECTION_GARDIENS). */
function rangeeGardienSection(t, index) {
    const { stats, identite } = ficheGardien(t),
        rangee = document.createElement("tr");
    rangee.innerHTML = `<td class="rank-col">${index + 1}</td><td class="player-col">${identite}</td>`
        + `<td>${nombreStat(stats && stats.gamesPlayed)}</td><td>${nombreStat(stats && stats.wins)}</td>`
        + `<td>${nombreStat(stats && stats.shutouts)}</td>`
        + `<td class="points-column">${valeurDeTri(t, t.goalieFullName, t.playerId, "points", !0)}</td>`;
    rendreGardienActivable(rangee, t);
    return rangee;
}

function getTeamAbbreviation(t) {
    const e = {
            Florida: "FLA",
            Calgary: "CGY",
            "Montréal": "MTL",
            Nashville: "NSH",
            Louis: "STL",
            Washington: "WSH",
            Toronto: "TOR",
            Winnipeg: "WPG",
            Utah: "UTA",
            Detroit: "DET"
        },
        a = t.split(" ");
    return e[a[0]] ? e[a[0]] : 3 === a.length ? a.map(t => t[0]).join("").toUpperCase() : a[0].substring(0, 3).toUpperCase()
}

function populateTeamTable(t) {
    annoncerRendu(t.length, "équipes");
    const e = document.getElementById("playerTable");
    const TEAM_COLUMNS = [
        { label: '#', cls: 'rank-col', title: 'Rang', w: '6%' },
        { label: 'Équipe', cls: 'player-col', w: '44%' },
        { label: 'PJ', title: 'Parties jouées', w: '12%' },
        { label: 'V', title: 'Victoires', w: '12%' },
        { label: 'D', title: 'Défaites', w: '10%' },
        { label: 'DP', title: 'Défaites en prolongation', w: '8%' },
        { label: 'PTS', title: 'Points', cls: 'points-column', w: '8%' }
    ];
    if (!t.length) {
        e.innerHTML = buildTableHead(colonnesDuMode(TEAM_COLUMNS), null, 0)
            + buildEmptyState(TEAM_COLUMNS.length, 'Aucune équipe trouvée');
        return;
    }
    e.innerHTML = buildTableHead(colonnesDuMode(TEAM_COLUMNS), null, t.length);
    const tbody = document.createElement("tbody");
    e.appendChild(tbody);
    t.forEach((t, index) => {
        const { stats: srcT, identite } = ficheClub(t);
        let s, l, o, r, d;
        s = nombreStat(srcT && srcT.gamesPlayed), l = nombreStat(srcT && srcT.wins),
        o = nombreStat(srcT && srcT.losses), r = nombreStat(srcT && srcT.otLosses),
        d = nombreStat(srcT && srcT.points) || 2 * l + 1 * r;
        const i = document.createElement("tr");
        i.innerHTML = `\n            <td class="rank-col">${index + 1}</td>\n            <td class="player-col">${identite}</td>\n            <td>${s}</td>\n            <td>${l}</td>\n            <td>${o}</td>\n            <td>${r}</td>\n            <td class="points-column">${d}</td>\n        `;
        rendreClubActivable(i, t);
        tbody.appendChild(i)
    })
}

/** La ligne de la saison montrée d'un club, et sa cellule « Équipe » : logo et nom. */
function ficheClub(t) {
    return {
        stats: clubsCourantsPrets() ? getCurrentTeamStats(t.teamFullName) : t,
        identite: `<div class="player-cell"><img src="teams/${sigleClub(t)}.png" alt="" class="team-logo-cell"><div class="player-ident"><span class="player-name">${t.teamFullName}</span></div></div>`
    };
}

/**
 * Une rangée de club mène à ses joueurs (voirClub). Elle ouvrait une fenêtre
 * de statistiques que stats.html ne contient plus : le clic levait une erreur.
 */
function rendreClubActivable(rangee, t) {
    makeRowInteractive(rangee, () => voirClub(sigleClub(t)), `Voir les joueurs de ${t.teamFullName}`);
}

/** Un club trouvé par la recherche : PJ, V, D et ses points (SECTION_CLUBS). */
function rangeeClubSection(t, index) {
    const { stats, identite } = ficheClub(t),
        victoires = nombreStat(stats && stats.wins),
        rangee = document.createElement("tr");
    rangee.innerHTML = `<td class="rank-col">${index + 1}</td><td class="player-col">${identite}</td>`
        + `<td>${nombreStat(stats && stats.gamesPlayed)}</td><td>${victoires}</td>`
        + `<td>${nombreStat(stats && stats.losses)}</td>`
        + `<td class="points-column">${nombreStat(stats && stats.points) || 2 * victoires + nombreStat(stats && stats.otLosses)}</td>`;
    rendreClubActivable(rangee, t);
    return rangee;
}

window.onclick = function(t) {
    t.target === document.getElementById("careerStatsModal") && closeCareerModal()
};
let currentCareerData = null;
async function showCareerStats(playerId, playerName, isGoalie = false) {
    currentCareerData = null;
    return fzOpenCareerModal(playerId, playerName, {
        onData(data) { currentCareerData = data; },
        renderStats: filterCareerStats
    });
}

function filterCareerStats() {
    if (!currentCareerData) return;
    const t = document.getElementById("leagueFilter").value,
        e = document.getElementById("gameTypeFilter").value,
        a = document.getElementById("careerStatsTable"),
        n = document.getElementById("statsCountBadge");
    let s = currentCareerData.seasons.filter(a => {
        const n = "all" === t || "nhl" === t && "NHL" === a.league || "other" === t && "NHL" !== a.league,
            s = "all" === e || "regular" === e && "regular" === a.gameType || "playoffs" === e && "playoffs" === a.gameType;
        return n && s
    });
    if (n.textContent = `${s.length} saison${s.length>1?"s":""} affichée${s.length>1?"s":""}`, 0 === s.length) return void(a.innerHTML = '<p class="no-stats-message">Aucune statistique correspondant aux filtres sélectionnés</p>');
    let l = "<table><thead><tr>";
    if (currentCareerData.isGoalie ? l += '\n            <th class="season-col">Season</th>\n            <th class="league-col">League</th>\n            <th class="team-col">Team</th>\n            <th>GP</th>\n            <th>W</th>\n            <th>L</th>\n            <th>OTL</th>\n            <th>SV%</th>\n            <th>GAA</th>\n            <th>SO</th>\n        ' : l += '\n            <th class="season-col">Season</th>\n            <th class="league-col">League</th>\n            <th class="team-col">Team</th>\n            <th>GP</th>\n            <th>G</th>\n            <th>A</th>\n            <th>PTS</th>\n            <th>+/-</th>\n            <th>PIM</th>\n            <th>SOG</th>\n        ', l += "</tr></thead><tbody>", s.forEach(t => {
            l += "<tr>", l += `<td class="season-col">${t.season}</td>`, l += `<td class="league-col">${t.league}</td>`, l += `<td class="team-col">${t.team||"-"}</td>`, l += `<td>${t.gp}</td>`, currentCareerData.isGoalie ? l += `\n                <td>${t.wins}</td>\n                <td>${t.losses}</td>\n                <td>${t.otLosses}</td>\n                <td>${t.savePct!=null?t.savePct.toFixed(3):"—"}</td>\n                <td>${t.gaa?t.gaa.toFixed(2):"0.00"}</td>\n                <td>${t.shutouts}</td>\n            ` : l += `\n                <td>${t.goals}</td>\n                <td>${t.assists}</td>\n                <td>${t.points}</td>\n                <td>${t.plusMinus>=0?"+"+t.plusMinus:t.plusMinus}</td>\n                <td>${t.pim}</td>\n                <td>${t.shots}</td>\n            `, l += "</tr>"
        }), "nhl" === t && s.length > 0) {
        const t = {
            gp: 0,
            goals: 0,
            assists: 0,
            points: 0,
            plusMinus: 0,
            pim: 0,
            shots: 0,
            wins: 0,
            losses: 0,
            otLosses: 0,
            shutouts: 0,
            gamesForAvg: 0,
            totalGAA: 0,
            // % d'arrêts de carrière : arrêts sur tirs, pas la moyenne des
            // saisons — une saison de 5 parties pesait autant qu'une de 60.
            svSaves: 0,
            svShots: 0
        };
        if (s.forEach(e => {
                t.gp += e.gp || 0, currentCareerData.isGoalie ? (t.wins += e.wins || 0, t.losses += e.losses || 0, t.otLosses += e.otLosses || 0, t.shutouts += e.shutouts || 0, e.gaa && e.gp > 0 && (t.totalGAA += e.gaa * e.gp, t.gamesForAvg += e.gp), e.savePct != null && e.shotsAgainst > 0 && (t.svShots += e.shotsAgainst, t.svSaves += e.savePct * e.shotsAgainst)) : (t.goals += e.goals || 0, t.assists += e.assists || 0, t.points += e.points || 0, t.plusMinus += e.plusMinus || 0, t.pim += e.pim || 0, t.shots += e.shots || 0)
            }), l += '<tr class="career-totals-row">', l += '<td colspan="3" class="career-totals-label">Carrière</td>', l += `<td>${t.gp}</td>`, currentCareerData.isGoalie) {
            const e = t.gamesForAvg > 0 ? (t.totalGAA / t.gamesForAvg).toFixed(2) : "0.00",
                a = t.svShots > 0 ? (t.svSaves / t.svShots).toFixed(3) : "—";
            l += `\n                <td>${t.wins}</td>\n                <td>${t.losses}</td>\n                <td>${t.otLosses}</td>\n                <td>${a}</td>\n                <td>${e}</td>\n                <td>${t.shutouts}</td>\n            `
        } else l += `\n                <td>${t.goals}</td>\n                <td>${t.assists}</td>\n                <td>${t.points}</td>\n                <td>${t.plusMinus>=0?"+"+t.plusMinus:t.plusMinus}</td>\n                <td>${t.pim}</td>\n                <td>${t.shots}</td>\n            `;
        l += "</tr>"
    }
    l += "</tbody></table>", a.innerHTML = l
}

function closeCareerModal() {
    fzCloseCareerModal();
    currentCareerData = null;
}
// Le tableau de stats.html tel qu'il arrive : son vrai en-tête et des rangées
// en os. Repris à chaque relecture (projections) ; le script est différé, la
// page est déjà lue. populatePlayerTable remplace tout le tableau.
const TABLEAU_SQUELETTE = document.getElementById("playerTable")?.innerHTML || "";

function showSkeletonLoader() {
    const table = document.getElementById("playerTable");
    if (table && TABLEAU_SQUELETTE) table.innerHTML = TABLEAU_SQUELETTE;
}

/** Lecture ratée : rien ne viendra remplacer les rangées en os. */
function hideSkeletonLoader() {
    document.querySelector("#playerTable tbody[data-fz-sk]")?.remove();
}

function showModalSkeleton() {
    const t = document.getElementById("modalSkeleton"),
        e = document.getElementById("careerModalHeader"),
        g = document.getElementById("careerNameBanner"),
        a = document.getElementById("careerFilters"),
        n = document.getElementById("careerStatsTable");
    t && (t.style.display = "block"), e && (e.style.display = "none"), g && (g.style.display = "none"), a && (a.style.display = "none"), n && (n.innerHTML = "")
}

function hideModalSkeleton() {
    const t = document.getElementById("modalSkeleton");
    t && (t.style.display = "none")
}

function toggleAdminDropdown(t) {
    t.preventDefault(), t.stopPropagation();
    document.getElementById("adminDropdown").classList.toggle("show")
}
async function loadAdminUsers() {
    try {
        const t = await fetch(`${BASE_URL}/admin-users?adminToken=admin`),
            e = await t.json();
        if (t.ok) {
            const t = e.users.filter(t => "admin" !== t).slice(0, 4),
                a = document.getElementById("adminUserList");
            0 === t.length ? a.innerHTML = '<div class="admin-no-users">Aucun utilisateur</div>' : a.innerHTML = t.map(t => `\n                    <a href="#" class="admin-dropdown-item" onclick="switchToUser(event, '${t}')">\n                        <span class="user-avatar">${t.charAt(0).toUpperCase()}</span>\n                        <span class="user-name">${t}</span>\n                    </a>\n                `).join("")
        }
    } catch (t) {
        console.error("Error loading users:", t), document.getElementById("adminUserList").innerHTML = '<div class="admin-no-users">Erreur</div>'
    }
}
async function switchToUser(t, e) {
    t.preventDefault(), t.stopPropagation();
    try {
        (await fetch(`${BASE_URL}/admin-switch-user`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                adminToken: "admin",
                targetUsername: e
            })
        })).ok ? (localStorage.setItem("username", e), localStorage.setItem("activeUser", e), window.location.reload()) : fzAlert({ type: 'error', title: 'Changement impossible', message: 'Le changement d’utilisateur a échoué.' })
    } catch (t) {
        console.error("Error switching user:", t), fzAlert({ type: 'error', icon: 'offline', title: 'Connexion impossible', message: 'Le serveur ne répond pas. Vérifie ta connexion et réessaie.' })
    }
}

function logout(t) {
    t && t.preventDefault(), localStorage.removeItem("isLoggedIn"), localStorage.removeItem("username"), localStorage.removeItem("isAdmin"), localStorage.removeItem("activeUser"), localStorage.removeItem("fzDraftMemoire"), location.reload()
}
initStatsFilters(), document.getElementById("seasonMode").addEventListener("change", changerModeSaison), "undefined" != typeof FZDraftKit && FZDraftKit.chargerWatchlist().then(libellerModesSaison, () => {}), fetchPlayerData(), $(document).ready(function() {
    const t = "true" === localStorage.getItem("isLoggedIn"),
        e = localStorage.getItem("username"),
        a = "true" === localStorage.getItem("isAdmin");
    t && (a ? ($("#admin-users-link").css("display", "block").html('\n                <div class="admin-dropdown-container">\n                    <a href="#" class="admin-dropdown-toggle" onclick="toggleAdminDropdown(event)">\n                        Utilisateur ▼\n                    </a>\n                    <div class="admin-dropdown-menu" id="adminDropdown">\n                        <div class="admin-dropdown-header">Changer d\'utilisateur</div>\n                        <div id="adminUserList" class="admin-user-list">Chargement...</div>\n                    </div>\n                </div>\n            '), $("#login-link").html(`<a href="#" onclick="logout(event)">Déconnexion (${e})</a>`), loadAdminUsers()) : $("#login-link").html(`<a href="#" onclick="logout(event)">Déconnexion (${e})</a>`))
}), document.addEventListener("click", function(t) {
    const e = document.getElementById("adminDropdown");
    e && !t.target.closest(".admin-dropdown-container") && e.classList.remove("show")
});
