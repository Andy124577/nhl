// Must run before anything else — db.js reads process.env.DATABASE_URL as
// soon as it's required (line ~12 below), so .env has to be loaded first.
require("dotenv").config();

const express = require("express");
const http = require("http");
const socketIo = require("socket.io");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const bodyParser = require("body-parser");
const cors = require("cors");
const compression = require("compression");
const path = require("path"); // ✅ for static paths
const cron = require("node-cron");
const db = require("./db"); // ✅ PostgreSQL database module
const multer = require("multer");

// Logique métier pure, extraite de ce fichier vers lib/ pour être testable
// unitairement (voir UNIT_TESTS.md). Les corps de fonctions sont inchangés.
const { FANTASY_SCORING, goaliePoolPoints, clubPoolPoints, computeTeamSeasonScores } = require("./lib/scoring.js");
const { generateSeasonSchedule, ensureStandingsEntry, lundiDepartSaison } = require("./lib/h2h.js");
const instantDraft = require("./lib/instantDraft.js");
const feuillesJoueurs = require("./lib/feuillesJoueurs.js");
const { NHL_CLUB_FULLNAME, diffRosterSnapshots, trimTransactionLog, getTeamAbbreviationFromName } = require("./lib/roster.js");
const { savePctFromSeasons } = require("./lib/savePct.js");
const ficheCarriere = require("./lib/ficheCarriere.js");
// Fiches de carrière gardées : /player-career les sert, la collecte les range.
const fichesCarriere = ficheCarriere.creerMemoireFiches();
// Horaire de la semaine et calendriers des clubs : gardés, partagés, et
// servis depuis la dernière copie quand la LNH limite (lib/gardeLNH.js).
const gardeLNH = require("./lib/gardeLNH.js");
const { getStatsRefreshStatus } = require("./lib/statsCache.js");
const joueursRepeches = require("./lib/joueursRepeches.js");
const choixAuto = require("./lib/choixAuto.js");
// Le « % détenu » de la fiche du joueur : le compte des pools (/players/detention).
const detention = require("./lib/detention.js");
const { checkIfDraftComplete } = require("./lib/draft.js");
const { currentSeasonId, currentSeasonString, getSeasonWindow, seasonHasStarted,
    seasonPhase, statsSeasonId, statsSeasonString, cachedStatsSeasonString,
    getStatsSeason } = require("./lib/season.js");

// Identité, autorisation, écriture transactionnelle. Voir FANTAZY_EVOLUTION_PLAN
// section 4 : une session serveur remplace le nom d'utilisateur envoyé par le
// client, et toute écriture de pool passe par une transaction verrouillée.
const authz = require("./lib/authz.js");
const { noterAncienNom } = require("./lib/renommages.js");
const poolOps = require("./lib/poolOps.js");
const evenementsLib = require("./lib/events.js");
const { creerAuth } = require("./middleware/auth.js");
const { origineAutorisee } = require("./lib/session.js");
const { creerLimiteTentatives, adresseClient } = require("./lib/limiteTentatives.js");
const securite = require("./lib/securite.js");
const { creerGardeStatique } = require("./middleware/staticAssets.js");
const { creerPoolStore } = require("./services/poolStore.js");
const { creerDiffusion } = require("./services/diffusion.js");
const { creerPresence } = require("./services/presence.js");
const routesIdentite = require("./routes/identity.js");
const routesGoogle = require("./routes/google.js");
const routesPools = require("./routes/pools.js");
const series = require("./lib/series.js");
const routesRepechage = require("./routes/draft.js");
const routesInstantane = require("./routes/instantDraft.js");
const routesEchanges = require("./routes/trades.js");
const routesH2H = require("./routes/h2h.js");
const routesRecords = require("./routes/records.js");
const routesSequences = require("./routes/sequences.js");
const routesSoiree = require("./routes/soiree.js");
const routesRecents = require("./routes/recents.js");
const routesMessages = require("./routes/messages.js");
const routesNotifications = require("./routes/notifications.js");
const routesAujourdhui = require("./routes/today.js");
const routesInvitations = require("./routes/invitations.js");
const routesPhotos = require("./routes/photos.js");
const routesPush = require("./routes/push.js");
const { creerServiceAujourdhui } = require("./services/today.js");
const { creerServiceRecap } = require("./services/recap.js");
const { creerMinuteurChoix } = require("./services/minuteurChoix.js");
const { creerAgendaDeparts } = require("./services/agendaDeparts.js");
const { creerScoresEnDirect } = require("./services/scoresEnDirect.js");
const { creerPointsEnDirect } = require("./services/pointsEnDirect.js");
const { lignesDuSoir, appliquerAuxJoueurs, appliquerAuxClubs } = require("./lib/pointsEnDirect.js");
const releveSaison = require("./lib/releveSaison.js");
const { estRecrueCalder } = require("./lib/recrueCalder.js");
const horaireLNH = require("./lib/horaire.js");
const { apercuDeScore } = require("./lib/apercuMatchs.js");
const { creerServicePointage } = require("./services/scoring.js");
const { creerServiceH2H } = require("./services/h2h.js");
const { creerCalendrierLNH } = require("./services/calendrierLNH.js");
const { creerFeuillesDeMatch, MatchIntrouvable } = require("./services/feuilleMatch.js");
const { creerFeuillesBrutes, ageTolere } = require("./services/feuillesBrutes.js");
const { creerFormeClubs } = require("./services/formeClubs.js");
const { creerAlignements, EquipeInconnue } = require("./services/alignement.js");
const { creerModerateur } = require("./services/moderationImage.js");
const { creerMagasinPhotos } = require("./services/magasinPhotos.js");
const { creerServicePush } = require("./services/push.js");
const webPush = require("./lib/webPush.js");
const { creerCoffre, clesDepuisEnvironnement } = require("./lib/poolSecret.js");
const datesPool = require("./lib/dates.js");

const app = express();
const PORT = process.env.PORT || 3000; // ✅ Use Render's PORT

// Data directory - use persistent volume in production, local directory in development
const DATA_DIR = process.env.NODE_ENV === 'production' ? '/opt/render/project/src/data' : '.';
const USERS_FILE = `${DATA_DIR}/users.json`;
const DRAFT_FILE = `${DATA_DIR}/draft.json`;
const TRADES_FILE = `${DATA_DIR}/trades.json`;
const NHL_STATS_FILE = "./nhl_filtered_stats.json"; // Stats file stays in app directory
const CURRENT_STATS_FILE = `${DATA_DIR}/current_stats.json`;
const CURRENT_TEAMS_FILE = `${DATA_DIR}/current_teams.json`;
// Photo quotidienne des 32 alignements + journal des mouvements qu'on en
// déduit (voir la section « TRANSACTIONS LNH » plus bas).
const ROSTER_SNAPSHOT_FILE = `${DATA_DIR}/nhl_roster_snapshot.json`;
const TRANSACTIONS_FILE = `${DATA_DIR}/nhl_transactions.json`;

// Use PostgreSQL if DATABASE_URL is set, otherwise use JSON files
const USE_POSTGRES = !!process.env.DATABASE_URL;

/**
 * Combien de temps une lecture en mémoire ressert sans redemander à la base,
 * tant que ce processus n'a rien écrit (db.generationDonnees) : pools,
 * sessions, notifications, pointages des duels.
 *
 * Neon (plan gratuit) s'endort après cinq minutes sans requête et ne compte
 * que 100 heures de calcul par mois ; une page ouverte qui relisait la base à
 * chaque sondage l'empêchait de dormir. Avec une seule instance — Render
 * gratuit n'en permet pas d'autre —, toute écriture passe par ce processus et
 * se voit aussitôt. Ce délai ne borne que ce qui change par une autre porte :
 * un script, la console Neon.
 *
 * MEMOIRE_CONFIANCE_MIN=0 le coupe : à faire AVANT de lancer une deuxième
 * instance, dont les écritures ne passeraient pas par ce compteur.
 */
const CONFIANCE_MS = USE_POSTGRES
    ? Math.max(0, Number(process.env.MEMOIRE_CONFIANCE_MIN ?? 60)) * 60 * 1000
    : 0;

/**
 * Codes des 32 clubs de la LNH (alignements, transactions).
 * Reprend teamColors.js sans son entrée historique ARI —
 * l'Arizona n'existe plus, remplacée par l'Utah (UTA). Gardée statique
 * plutôt que lue depuis current_teams.json : la validation doit fonctionner
 * même avant le premier rafraîchissement des statistiques.
 */
const NHL_CLUB_CODES = new Set([
    'ANA', 'BOS', 'BUF', 'CAR', 'CBJ', 'CGY', 'CHI', 'COL', 'DAL', 'DET',
    'EDM', 'FLA', 'LAK', 'MIN', 'MTL', 'NJD', 'NSH', 'NYI', 'NYR', 'OTT',
    'PHI', 'PIT', 'SEA', 'SJS', 'STL', 'TBL', 'TOR', 'UTA', 'VAN', 'VGK',
    'WPG', 'WSH'
]);


console.log(`📁 Data directory: ${DATA_DIR}`);

const server = http.createServer(app);

/**
 * Origines autorisées à envoyer des requêtes authentifiées par cookie.
 *
 * `origin: "*"` acceptait n'importe quel site. Avec une session en cookie, ça
 * reviendrait à laisser n'importe quelle page du web agir au nom de la personne
 * connectée. La liste vient de l'environnement ; elle est vide en local, où
 * l'hôte servi suffit (voir origineAutorisee dans lib/session.js).
 *
 * Liste vide : en développement, toute origine est renvoyée (la page peut
 * être servie par un autre port que l'API). En production, AUCUNE : les pages
 * sont servies par ce serveur et lui parlent depuis la même origine, qui n'a
 * pas besoin de CORS. Renvoyer n'importe quelle origine avec
 * `credentials: true` laissait n'importe quel site lire nos réponses, pour
 * peu que le navigateur y joigne le cookie.
 */
const ORIGINES_AUTORISEES = (process.env.ALLOWED_ORIGINS || "")
    .split(",").map(o => o.trim()).filter(Boolean);
const EN_PRODUCTION = process.env.NODE_ENV === 'production';
const ORIGINE_CORS = ORIGINES_AUTORISEES.length > 0 ? ORIGINES_AUTORISEES : !EN_PRODUCTION;

const io = socketIo(server, {
    cors: {
        // `credentials: true` interdit le joker : le navigateur refuse
        // d'envoyer un cookie vers une origine « * ».
        origin: ORIGINE_CORS,
        credentials: true
    },
    // CORS ne s'applique pas à l'ouverture d'un WebSocket : une page d'un
    // autre site pourrait ouvrir une connexion au nom de la personne
    // connectée. En production, la poignée de main doit venir de chez nous,
    // comme les requêtes mutantes (csrfGuard).
    allowRequest: (req, rappel) => rappel(null, !EN_PRODUCTION || origineAutorisee({
        origin: req.headers.origin,
        referer: req.headers.referer,
        host: req.headers.host,
        autorisees: ORIGINES_AUTORISEES
    }))
});

// ✅ Gzip — AVANT tout ce qui écrit une réponse, sinon il n'a plus rien à
// comprimer.
//
// Rien ne l'était. L'accueil tirait 885 Ko de JS et de CSS en 49 requêtes,
// plus 211 Ko de /current-stats : du texte, qui se comprime à un dixième.
// Mesuré ici : 885 → 254 Ko pour les fichiers, 211 → 22 Ko pour les stats.
// Presque 800 Ko de moins par ouverture, et c'est la première ouverture —
// celle qui n'a rien en cache — qui en profite le plus.
//
// Le seuil par défaut (1 Ko) laisse passer les petites réponses en clair :
// sous cette taille, l'en-tête gzip coûte plus qu'il ne rend. Socket.io
// n'est pas concerné, il se branche sur le serveur HTTP sans passer par les
// intergiciels d'Express.
app.use(compression());

app.use(cors({
    origin: ORIGINE_CORS,
    credentials: true
}));
app.use(express.json());
app.use(bodyParser.json());

// ─── Identité, magasin de pools, diffusion ───────────────────────────────────
const auth = creerAuth({
    db,
    usePostgres: USE_POSTGRES,
    // Le cookie n'est marqué Secure qu'en production : en développement le
    // serveur répond en clair, et un cookie Secure n'y serait jamais renvoyé.
    secure: process.env.NODE_ENV === 'production',
    originesAutorisees: ORIGINES_AUTORISEES,
    // Tout ce qui change une session passe par ce magasin et l'efface : seul
    // un changement fait par la bande (un script qui promeut un compte) attend.
    memoireSessions: CONFIANCE_MS > 0 ? { dureeMs: CONFIANCE_MS } : {}
});

// Alertes sur l'appareil (Web Push) : « C'est à votre tour » même Fantazy
// fermé. Les abonnements vivent dans PostgreSQL ; la clé du serveur vient de
// VAPID_PRIVATE_KEY, sinon de DATABASE_URL (lib/webPush.js). Le magasin de
// pools lui passe, après chaque COMMIT, les notifications qu'il a créées.
const clesPush = USE_POSTGRES ? webPush.clesDepuisEnvironnement(process.env) : null;
const push = creerServicePush({ db, cles: clesPush, logger: console });
if (clesPush) console.log(`🔔 Alertes sur l'appareil actives (clé : ${clesPush.source})`);

const poolStore = creerPoolStore({
    db, usePostgres: USE_POSTGRES, draftFile: DRAFT_FILE, confianceMs: CONFIANCE_MS,
    apresCommit: (suite) => push.apresCommit(suite)
});
const presence = creerPresence();
// Départs de repêchage prévus, en mémoire : la passe de chaque minute ne lit
// la base que lorsqu'un départ est dû (services/agendaDeparts.js).
const agendaDeparts = creerAgendaDeparts({ lireDepartsPrevus: () => poolStore.lireDepartsPrevus() });

// CSP : appliquée par défaut ; CSP_MODE=report la passe en simple rapport,
// CSP_MODE=off la retire (voir lib/securite.js).
const MODE_CSP = securite.modeCsp(process.env.CSP_MODE);

// Cache control middleware (must come BEFORE static file serving)
app.use((req, res, next) => {
    const reqPath = req.path.toLowerCase();

    if (reqPath === '/sw.js') {
        // Le service worker des alertes (sw.js) : toujours revérifié, sinon une
        // correction mettrait une semaine à atteindre les navigateurs abonnés.
        res.setHeader("Cache-Control", "no-cache");
    } else if (reqPath.match(/\.(jpg|jpeg|png|gif|ico|svg|webp)$/)) {
        // Cache images for 1 year (immutable means never needs revalidation)
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else if (reqPath.match(/\.(woff|woff2|ttf|eot|otf)$/)) {
        // Cache fonts for 1 year
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else if (/^\/paquet-[0-9a-f]{12}\.(js|css)$/.test(reqPath)
        || reqPath.startsWith('/fonts/') || reqPath.startsWith('/vendor/')) {
        // Paquets nommés par leur contenu, polices et bibliothèques dont la
        // version est dans le nom : un nouveau contenu porte un nouveau nom.
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else if (reqPath.match(/\.(js|css)$/)) {
        // Cache JS/CSS for 1 week but allow revalidation
        res.setHeader("Cache-Control", "public, max-age=604800, must-revalidate");
    } else if (reqPath === '/' || reqPath.match(/\.(html|htm)$/)) {
        // HTML files: cache for 5 minutes with revalidation.
        // « / » est l'accueil (index.html) et la page de départ de l'app
        // installée (manifest.webmanifest) : même règle. Servi « no-store »,
        // il était exclu du cache du bouton Retour du navigateur.
        res.setHeader("Cache-Control", "public, max-age=300, must-revalidate");
    } else if (reqPath === '/draftkit.json' || reqPath === '/draftkit-watchlist.json') {
        // La trousse de repêchage (1 Mo, 134 Ko compressée) : chargée avec un
        // tampon ?v= par draftkitData.js, comme un script. Servie « no-store »,
        // elle repartait en entier à chaque ouverture de l'accueil et de la
        // salle de repêchage — le plus gros poste de la bande passante de
        // Render, dont le plan gratuit n'inclut que 5 Go par mois.
        res.setHeader("Cache-Control", "public, max-age=604800, must-revalidate");
    } else if (reqPath === '/nhl_filtered_stats.json') {
        // Réécrit chaque nuit : gardé par le navigateur, mais revérifié à
        // chaque fois — un 304 de quelques octets tant qu'il n'a pas changé.
        res.setHeader("Cache-Control", "no-cache");
    } else {
        // Default: no cache for dynamic content
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    }

    // Security headers
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    // CSP et HSTS (lib/securite.js). Le protocole d'origine vient de Render,
    // qui termine le HTTPS et transmet la requête en clair.
    const https = String(req.headers['x-forwarded-proto'] || req.protocol || '').split(',')[0].trim() === 'https';
    for (const [nom, valeur] of securite.entetesDeSecurite({ production: EN_PRODUCTION, https, mode: MODE_CSP })) {
        res.setHeader(nom, valeur);
    }

    next();
});

// ✅ Fichiers publics — liste explicite, pas la racine du dépôt
//
// `express.static(__dirname)` servait TOUT : server.js, db.js, users.json et
// ses empreintes de mots de passe, draft.json avec l'état de tous les pools,
// les scripts de migration, et .env s'il se trouve là. La garde ci-dessous
// laisse passer ce qui est public et répond 404 pour le reste — 404 et non
// 403, qui confirmerait l'existence du fichier.
// Photos téléversées, rangées en base (services/magasinPhotos.js). Avant la
// garde, qui ne connaît que les fichiers du dépôt, et avant la session : une
// image ne lit pas de compte.
const photos = creerMagasinPhotos({ db, usePostgres: USE_POSTGRES, racine: __dirname, logger: console });
app.get('/photos/:fichier', (req, res) => photos.servir(req, res));

// Sonde de disponibilité, pour UptimeRobot. Quelques octets au lieu de
// index.html (67 Ko) toutes les cinq minutes, et SURTOUT sans toucher la base :
// une requête toutes les cinq minutes empêcherait Neon de s'endormir, et son
// plan gratuit ne compte que 100 heures de calcul par mois.
app.get('/healthz', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, uptimeS: Math.round(process.uptime()) });
});

// Rapports de la CSP (lib/securite.js) : chaque ressource refusée par un
// navigateur, journalisée une fois par heure et par couple directive/source —
// une page ouverte cent fois ne doit pas noyer les journaux. Avant la session
// et la garde d'origine : un rapport ne porte ni compte ni origine fiable.
const rapportsCspVus = new Map();
app.post(securite.CHEMIN_RAPPORT,
    express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '20kb' }),
    (req, res) => {
        const maintenant = Date.now();
        for (const refus of securite.lireRapportCsp(req.body)) {
            const cle = `${refus.directive}|${refus.bloque}`;
            if (maintenant - (rapportsCspVus.get(cle) || 0) < 60 * 60 * 1000) continue;
            rapportsCspVus.set(cle, maintenant);
            if (rapportsCspVus.size > 500) rapportsCspVus.delete(rapportsCspVus.keys().next().value);
            console.warn(`🛡️ CSP : ${refus.directive} a refusé ${refus.bloque || '(en ligne)'} sur ${refus.page}`);
        }
        res.status(204).end();
    });

app.use(creerGardeStatique());

// Paquets de déploiement (tools/construire.js, lancé après `npm install`) :
// les pages de dist/ chargent quelques fichiers minifiés au lieu de dizaines
// de sources. Servis en production seulement, pour qu'un dist/ oublié en
// développement ne masque jamais une source modifiée. FZ_PAQUETS=1 les active
// hors production (pour les essayer), FZ_PAQUETS=0 les coupe en production.
const DOSSIER_PAQUETS = path.join(__dirname, 'dist');
const PAQUETS = (process.env.FZ_PAQUETS ? process.env.FZ_PAQUETS === '1' : EN_PRODUCTION)
    && fs.existsSync(path.join(DOSSIER_PAQUETS, 'index.html'));
if (PAQUETS) {
    console.log('📦 Pages servies depuis dist/ (paquets minifiés)');
    app.use(express.static(DOSSIER_PAQUETS, { maxAge: 0, etag: true, lastModified: true, dotfiles: 'deny', index: false }));
}

app.use(express.static(__dirname, {
    maxAge: 0, // le middleware de cache plus haut décide
    etag: true,
    lastModified: true,
    dotfiles: 'deny',
    index: false
}));

// ✅ Serve uploaded images (user avatars, pool images)
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// La session est résolue avant toute route : `req.auth` est la seule source
// d'identité que les routes ont le droit de lire.
//
// Après les fichiers statiques, pas avant : aucun fichier servi ne lit
// `req.auth`, et chaque script, feuille de style, photo ou logo d'une page
// coûtait une lecture de session en base (Neon facture ce qui en sort).
app.use((req, res, next) => auth.sessionMiddleware(req, res, next));
// Et une requête mutante authentifiée doit venir d'une origine connue.
app.use(auth.csrfGuard);

// ─── Image upload configuration ───────────────────────────────────────────────
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

function imgFilter(req, file, cb) {
    if (ALLOWED_MIME.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Type de fichier non autorisé. Utilise JPEG, PNG ou WebP.'), false);
    }
}

// En mémoire, pas sur le disque : l'image est optimisée puis rangée en base
// (services/magasinPhotos.js). 8 Mo acceptés — une photo de téléphone dépasse
// souvent 2 Mo, et ce qui est gardé n'en pèse plus que quelques dizaines de Ko.
const TAILLE_TELEVERSEMENT_MAX = 8 * 1024 * 1024;
const uploadAvatar = multer({ storage: multer.memoryStorage(), fileFilter: imgFilter, limits: { fileSize: TAILLE_TELEVERSEMENT_MAX } });
const uploadPool   = multer({ storage: multer.memoryStorage(), fileFilter: imgFilter, limits: { fileSize: TAILLE_TELEVERSEMENT_MAX } });

// Vérification du contenu des images (services/moderationImage.js) : signature
// du fichier toujours, analyse par Claude quand ANTHROPIC_API_KEY est définie.
const moderationImages = creerModerateur({ logger: console });
// ──────────────────────────────────────────────────────────────────────────────

// ✅ Optional: Force / to serve index.html
app.get('/', async (req, res) => {
  res.sendFile(path.join(PAQUETS ? DOSSIER_PAQUETS : __dirname, 'index.html'));
});

console.log(`🗄️  Database mode: ${USE_POSTGRES ? 'PostgreSQL' : 'JSON Files'}`);

// ✅ Function to Load & Save Draft Data (supports both PostgreSQL and JSON)
const loadDraftData = async () => {
    if (USE_POSTGRES) {
        try {
            return await db.getAllPools();
        } catch (error) {
            console.error("❌ Error loading from PostgreSQL:", error);
            return {};
        }
    } else {
        // Fallback to JSON file
        try {
            const raw = fs.readFileSync(DRAFT_FILE, "utf-8");
            const parsed = JSON.parse(raw);
            console.log("✅ Contenu de draft.json :", Object.keys(parsed));
            return parsed;
        } catch (error) {
            console.error("❌ Erreur de lecture du draft :", error);
            return {};
        }
    }
};



// ==============================================
// HEAD-TO-HEAD HELPER FUNCTIONS
// ==============================================


// Calculate team fantasy points for a specific date range using player_game_logs

// Returns per-player FPTS breakdown for a team over a date range


// ══════════════════════════════════════════════════════════════════════════
// COMPOSITION : diffusion, présence, routes
// ══════════════════════════════════════════════════════════════════════════
//
// server.js ne définit plus les routes de comptes, de pools, de repêchage,
// d'échanges ni de file instantanée : elles vivent dans routes/, au-dessus du
// contrat d'écriture de services/poolStore.js. Ce qui reste ici est ce qui n'a
// pas encore de domaine propre — statistiques LNH, caches, calendrier, tâches
// de fond — plus la composition ci-dessous.

/**
 * Les membres du pool, prévenus quand il change.
 *
 * Créée avant les routes : les crochets de présence du salon instantané s'y
 * branchent, et les routes s'en servent pour prévenir les membres d'un pool.
 */
const diffusion = creerDiffusion({
    io,
    auth,
    store: poolStore,
    crochets: {
        /**
         * Un pool a change : tout ce qui en decoule est perime.
         *
         * `aujourdhui` est cree plus bas, d'ou la lecture paresseuse : la
         * diffusion existe avant lui parce que les routes s'en servent toutes.
         */
        auPoolMisAJour(nomPool, membres, data) {
            if (typeof aujourdhui !== 'undefined' && aujourdhui) aujourdhui.oublierPool(membres);
            // Repêchage chronométré : le réveil du tour suit le pool. Même
            // lecture paresseuse, le minuteur est créé avec les routes.
            if (typeof minuteurChoix !== 'undefined' && minuteurChoix) minuteurChoix.armer(nomPool, data);
            // Départ à heure fixe : l'agenda suit la date du pool.
            agendaDeparts.noter(nomPool, data);
        },

        // Une personne arrive : si elle attend dans un salon instantané, sa
        // présence y compte, et le salon peut devenir prêt à démarrer.
        async auConnecte({ socket, username, pools }) {
            for (const nomPool of pools) {
                const enveloppe = await poolStore.lire(nomPool);
                if (!enveloppe || !instantDraft.estPoolInstantane(nomPool, enveloppe.data)) continue;
                if (instantDraft.repechageCommence(enveloppe.data)) continue;
                presence.arrive(nomPool, username, socket.id);
                if (contexteRoutes.armerDemarrageInstantane) {
                    contexteRoutes.armerDemarrageInstantane(nomPool, enveloppe.data);
                }
                diffusion.versPool(nomPool, 'salonMisAJour', {
                    pool: nomPool,
                    ...(contexteRoutes.vueSalonInstantane
                        ? contexteRoutes.vueSalonInstantane(nomPool, enveloppe.data)
                        : {})
                });
            }
        },
        // Une connexion part. La personne n'est absente que lorsque son dernier
        // onglet est parti, et le délai de grâce couvre une coupure brève.
        async auDeconnecte({ socket, username }) {
            const pools = await poolStore.lireTous();
            for (const [nomPool, enveloppe] of Object.entries(pools)) {
                if (!instantDraft.estPoolInstantane(nomPool, enveloppe.data)) continue;
                if (!authz.estMembre(enveloppe.data, username)) continue;
                if (instantDraft.repechageCommence(enveloppe.data)) continue;
                const restantes = presence.part(nomPool, username, socket.id);
                if (restantes === 0) {
                    // Le compte à rebours s'arrête : on ne lance pas un
                    // repêchage à quatre dont l'un vient de fermer son écran.
                    presence.annulerCompte(nomPool);
                    diffusion.versPool(nomPool, 'salonMisAJour', {
                        pool: nomPool,
                        ...(contexteRoutes.vueSalonInstantane
                            ? contexteRoutes.vueSalonInstantane(nomPool, enveloppe.data)
                            : {})
                    });
                }
            }
        }
    }
});

diffusion.enregistrer();

/**
 * Renomme un pool partout où son nom sert de clé.
 *
 * Le nom est la clé primaire de `pools` et la clé étrangère des échanges, des
 * annonces et des relevés de rang. Les cinq mises à jour tiennent dans une
 * seule transaction : un renommage à moitié fait laisserait ces lignes
 * orphelines, et l'historique d'échanges du pool disparaîtrait de la page
 * Échanges.
 */
async function renommerPoolPartout({ ancien, propose, auth: identite, reduire }) {
    const existants = await poolStore.lireTous();
    const collision = Object.keys(existants).some(
        nom => nom !== ancien && reduire(nom) === reduire(propose)
    );
    if (collision) throw new poolStore.ErreurMetier(409, "Un pool porte déjà ce nom.");

    const source = existants[ancien];
    if (!source) throw new poolStore.ErreurMetier(404, "Pool introuvable.");
    if (!authz.peutAdministrer(source.data, { username: identite.username, isAdmin: identite.isAdmin })) {
        throw new poolStore.ErreurMetier(403, "Seule la personne qui a créé le pool peut le renommer.");
    }

    const membres = authz.membresDuPool(source.data);

    if (USE_POSTGRES) {
        const resultat = await db.renamePool(ancien, propose);
        if (!resultat.ok) {
            throw new poolStore.ErreurMetier(
                resultat.raison === 'existe' ? 409 : 404,
                resultat.raison === 'existe' ? "Un pool porte déjà ce nom." : "Pool introuvable."
            );
        }
        return membres;
    }

    // Mode fichier : la même opération, sérialisée par la file du magasin.
    await poolStore.transaction(async (tx) => {
        const verrouille = await tx.verrouillerPool(ancien);
        if (!verrouille) throw new poolStore.ErreurMetier(404, "Pool introuvable.");
        verrouille.data.anciensNoms = noterAncienNom(verrouille.data.anciensNoms, ancien, propose);
        const cree = await tx.creerPool(propose, verrouille.data);
        if (!cree) throw new poolStore.ErreurMetier(409, "Un pool porte déjà ce nom.");
        await tx.supprimerPool(ancien);
        return { propose };
    }, { scope: 'pool:renommer' });

    return membres;
}

/**
 * Construit le calendrier de saison d'un pool tête-à-tête, après le repêchage.
 *
 * Dans sa propre transaction, et surtout pas dans celle du dernier choix : la
 * fenêtre de saison vient du réseau, et on ne tient jamais un verrou ouvert
 * pendant un appel réseau — tout le pool attendrait la LNH.
 */
async function construireCalendrierH2H(nomPool) {
    const fenetre = await getSeasonWindow();
    const finSaison = fenetre && fenetre.regularSeasonEndDate;
    const lundiDepart = lundiDepartSaison(fenetre);

    return poolStore.muterPool(nomPool, {
        scope: 'h2h:calendrier',
        appliquer: async ({ data }) => {
            if (data.poolMode !== 'head-to-head' || !data.h2hData) {
                return { sauvegarder: false, valeur: { ignore: true } };
            }
            // Déjà construit : un réessai ne doit pas retirer les duels joués.
            if (Array.isArray(data.h2hData.matchups) && data.h2hData.matchups.length > 0) {
                return { sauvegarder: false, valeur: { deja: true } };
            }

            const equipes = Object.entries(data.teams)
                .filter(([, td]) => (td.members || []).length > 0)
                .map(([nom, td]) => ({ name: nom, members: td.members }));

            // Le lundi vient du meme module que partout ailleurs : celui qui
            // decoupe les journees sur « America/Toronto » et ajoute des jours
            // de calendrier plutot que des multiples de 24 heures. Et il ne
            // precede jamais le premier match de la saison reguliere.
            const lundi = lundiDepart;
            const nbSemaines = datesPool.nombreDeSemaines(lundi, finSaison);
            const calendrier = generateSeasonSchedule(equipes, nbSemaines);

            data.h2hData.seasonStart = lundi;
            data.h2hData.seasonEnd = finSaison || null;
            data.h2hData.seasonWeeks = calendrier.length;
            data.h2hData.weekStart = lundi;
            data.h2hData.currentWeek = 1;
            data.h2hData.season = currentSeasonString();
            data.h2hData.matchups = calendrier;
            data.h2hData.standings = data.h2hData.standings || {};
            equipes.forEach(e => ensureStandingsEntry(data.h2hData.standings, e.name));
            // Avec les séries, les duels des dernières semaines dépendent du classement.
            series.viderSemaines(data);

            console.log(`📅 Calendrier bâti pour ${nomPool} : ${calendrier.length} semaines`);
            return { valeur: { semaines: calendrier.length } };
        }
    });
}

/**
 * Contexte partagé par les modules de routes.
 *
 * Les fonctions passées en flèche sont volontairement paresseuses : certaines
 * (`loadUsers`, `saveUsers`) sont déclarées plus bas dans ce fichier, et une
 * référence directe ici les lirait avant leur initialisation.
 */
/**
 * L'adresse d'un client pour le compteur de tentatives (lib/limiteTentatives.js)
 * — et, une fois par démarrage, d'où elle a été lue. Sur Render, ce doit être
 * CF-Connecting-IP : si le journal annonce autre chose, le compteur par
 * adresse se contourne, et seul celui par compte protège encore.
 */
let sourceAdresseAnnoncee = false;
function adresseDuClient(req) {
    if (!sourceAdresseAnnoncee) {
        sourceAdresseAnnoncee = true;
        const h = req.headers || {};
        const source = h['cf-connecting-ip'] ? 'CF-Connecting-IP'
            : h['x-forwarded-for'] ? 'X-Forwarded-For (début de liste, falsifiable)'
            : 'la connexion directe';
        console.log(`🔐 Tentatives de mot de passe : adresse des clients lue depuis ${source}`);
    }
    return adresseClient(req);
}

const contexteRoutes = {
    auth,
    db,
    // Un seul compteur pour tout le site : un compte visé par /login et par
    // /auth/google/lier n'a qu'un nombre d'essais.
    tentatives: creerLimiteTentatives(),
    adresseClient: adresseDuClient,
    store: poolStore,
    diffusion,
    presence,
    push,
    usePostgres: USE_POSTGRES,
    racine: __dirname,
    uploadPool,
    uploadAvatar,
    chargerUtilisateurs: (...args) => loadUsers(...args),
    sauvegarderUtilisateurs: (...args) => saveUsers(...args),
    renommerPool: (options) => renommerPoolPartout(options),
    // La dernière visite d'un compte, pour la relève de l'organisateur
    // (lib/releve.js). Sans base, personne n'est jamais tenu pour absent.
    derniereVisite: USE_POSTGRES ? db.derniereVisite : null,
    nettoyerDependances: (nomPool) => (USE_POSTGRES ? db.deletePoolDependencies(nomPool) : Promise.resolve()),
    // Renommer une équipe : les échanges, annonces, relevés, notifications et
    // bilans qui gardent une copie de son nom suivent, dans la même
    // transaction (db.renameTeamInTx). Sans base, il n'y a rien à suivre.
    renommerEquipeDependances: (client, options) => (USE_POSTGRES && client ? db.renameTeamInTx(client, options) : Promise.resolve(null)),
    construireCalendrierH2H,
    saisonCourante: () => currentSeasonString(),
    // Copie chiffrée du mot de passe d'un pool, relisible par la personne qui
    // l'a créé (lib/poolSecret.js). POOL_PASSWORD_KEY d'abord ; à défaut, une
    // clé dérivée de DATABASE_URL, ou un fichier local en mode fichier.
    coffre: creerCoffre(clesDepuisEnvironnement(process.env, {
        cheminFichier: `${DATA_DIR}/.pool-password.key`,
        lireFichier: (chemin) => (fs.existsSync(chemin) ? fs.readFileSync(chemin, 'utf8') : null),
        ecrireFichier: (chemin, contenu) => fs.writeFileSync(chemin, contenu, { mode: 0o600 })
    }))
};

/**
 * Combien de matchs la LNH a reellement joues chaque journee.
 *
 * C'est la reference exterieure sans laquelle « donnees completes » ne veut
 * rien dire : compter les feuilles recues pour decider si elles sont toutes la
 * serait circulaire.
 */
const calendrierLNH = creerCalendrierLNH({ db });

/** Le service de pointage : une seule porte vers « combien vaut cette equipe ». */
const pointage = creerServicePointage({
    db,
    calendrierDuJour: (journee) => calendrierLNH.matchsTermines(journee),
    confianceMs: CONFIANCE_MS,
    // Le cumulatif seulement (colonnes 24 h / 7 j / 30 j) : les matchs du
    // soir pas encore en base, et les résultats des clubs repêchés.
    apportsEnDirect: () => pointsEnDirect.lireParMatch(),
    resultatsClubs: (demande) => resultatsClubsLNH(demande),
    idDuJoueur: (nom) => {
        // Le nom du choix, ramené à celui du relevé : « Zack Bolduc » y est
        // « Zachary Bolduc » (ALIAS, lib/choixAuto.js).
        const joueurs = memStatsCache.players || [];
        const cle = choixAuto.cle(nom);
        const ligne = joueurs.find(p => p.playerName === nom) || joueurs.find(p => choixAuto.cle(p.playerName) === cle);
        return ligne ? ligne.playerId : null;
    }
});

/** Le service de finalisation, partage par la route manuelle et le travail de fond. */
const serviceH2H = creerServiceH2H({
    store: poolStore,
    db,
    pointage,
    diffusion,
    saisonCourante: () => currentSeasonString()
});

/**
 * « Fantazy Aujourd'hui » : une seule reponse, lue par les deux dispositions
 * de l'accueil. Chacune choisissait sa propre priorite auparavant, donc deux
 * ecrans cote a cote pouvaient annoncer deux actions differentes.
 */
const aujourdhui = creerServiceAujourdhui({
    store: poolStore,
    db,
    usePostgres: USE_POSTGRES,
    pointage,
    serviceH2H,
    saisonCourante: () => currentSeasonString(),
    calendrierLNH,
    confianceMs: CONFIANCE_MS
});

contexteRoutes.pointage = pointage;
contexteRoutes.serviceH2H = serviceH2H;
/**
 * Recapitulatifs : produits a partir des resultats FIGES, jamais des
 * alignements du jour. Idempotents et rattrapables : un redemarrage entre la
 * finalisation et la generation ne laisse pas de trou.
 */
const serviceRecap = creerServiceRecap({
    store: poolStore,
    db,
    usePostgres: USE_POSTGRES,
    diffusion,
    saisonCourante: () => currentSeasonString()
});

contexteRoutes.aujourdhui = aujourdhui;
contexteRoutes.serviceRecap = serviceRecap;
contexteRoutes.calendrierLNH = calendrierLNH;
contexteRoutes.fenetreSaison = () => getSeasonWindow();
contexteRoutes.moderationImages = moderationImages;
contexteRoutes.photos = photos;
// Classement cumulatif d'un pool avec les statistiques de saison en mémoire :
// le même calcul que l'instantané quotidien des rangs.
contexteRoutes.scoresSaison = async (poolData) => {
    const { players, teams } = await relevesAvecDirect();
    return computeTeamSeasonScores(poolData, players, teams);
};
contexteRoutes.saisonCommencee = (fenetre) => seasonHasStarted(fenetre);
contexteRoutes.resultatsClubs = (demande) => resultatsClubsLNH(demande);
// La journée entamée ou non : la tendance du classement garde la semaine qui
// finit hier jusqu'au premier match du jour (routes/records.js).
contexteRoutes.etatDeLaJournee = () => pointsEnDirect.lireJournee();
// Le bilan de la soirée (routes/soiree.js) : les matchs d'une journée, et
// l'identifiant et le club d'un joueur dont seul le direct connaît le match.
contexteRoutes.matchsDuJour = (jour) => lireScoreDuJourBrut(jour);
contexteRoutes.ficheReleve = (nom) => {
    const ligne = (memStatsCache.players || []).find(p => p.playerName === nom);
    return ligne ? { playerId: ligne.playerId, teamAbbrev: ligne.teamAbbrev } : null;
};

// Récents (routes/recents.js) : ce que ce processus garde déjà en mémoire.
contexteRoutes.blessesLNH = async () => ((await lireRapportBlesses()) || {}).injuries || [];
// Agents libres et liste IR (routes/h2h.js) : le relevé des joueurs (club,
// position, recrue), et le rapport des blessures — null s'il manque, ce qui
// n'est pas « personne n'est blessé ».
contexteRoutes.statsJoueurs = async () => (await loadCurrentStats()).players || [];
contexteRoutes.relevesSaison = () => relevesAvecDirect();
contexteRoutes.rapportBlesses = async () => {
    const rapport = await lireRapportBlesses();
    return rapport ? (rapport.injuries || []) : null;
};
contexteRoutes.journalLNH = () => loadNhlTransactions();
contexteRoutes.soireesEnDirect = () => pointsEnDirect.lireSoirees();
contexteRoutes.butDe = (id) => suiviButs.butDe(id);

const comptes = routesIdentite.monter(app, contexteRoutes);
// Connexion avec Google : inactive (bouton masqué) tant que les deux clés ne
// sont pas posées. Voir DEPLOY_RENDER.md pour la console Google Cloud.
routesGoogle.monter(app, {
    ...contexteRoutes,
    identite: comptes,
    secure: process.env.NODE_ENV === 'production',
    config: {
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        redirectUri: process.env.GOOGLE_REDIRECT_URI
    }
});
routesPools.monter(app, contexteRoutes);
routesRepechage.monter(app, contexteRoutes);
routesInstantane.monter(app, contexteRoutes);
routesEchanges.monter(app, contexteRoutes);
routesH2H.monter(app, contexteRoutes);
routesRecords.monter(app, contexteRoutes);
// Séquences de points (« 🔥 6 », cinq matchs ou plus) : Mon équipe, Joueurs, la fiche.
routesSequences.monter(app, { ...contexteRoutes, saisonCourante: () => currentSeasonString(), confianceMs: CONFIANCE_MS });
routesSoiree.monter(app, contexteRoutes);
contexteRoutes.decrireActivite = routesNotifications.monter(app, contexteRoutes).decrire;
routesRecents.monter(app, contexteRoutes);
routesMessages.monter(app, contexteRoutes);
routesInvitations.monter(app, contexteRoutes);
routesAujourdhui.monter(app, contexteRoutes);
routesPhotos.monter(app, contexteRoutes);
routesPush.monter(app, contexteRoutes);

/**
 * Repêchages à date fixe : trois minutes par choix, puis Fantazy choisit à la
 * place de l'équipe (services/minuteurChoix.js). Le réveil se pose à chaque
 * changement de pool (crochet auPoolMisAJour, plus haut) ; le rattrapage
 * relit au démarrage, puis chaque minute, les tours qui attendent.
 */
const minuteurChoix = creerMinuteurChoix({
    choisir: (nomPool, options) => contexteRoutes.choisirAutomatiquement(nomPool, options),
    lireEnCours: () => poolStore.lireChoixChronometres()
});



// ✅ Route to Join a Clan


// ✅ Route to Delete a Clan

// 📌 Route pour récupérer tous les pools et équipes

// 🔥 Route pour sélectionner un joueur pour une équipe





// 📌 Route pour récupérer l'ordre du draft d'un clan

// 📌 Charger et sauvegarder `users.json`
const loadUsers = async () => {
    if (USE_POSTGRES) {
        try {
            return await db.getAllUsers();
        } catch (error) {
            console.error("❌ Error loading users from PostgreSQL:", error);
            // Fallback to JSON file
            try {
                return JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
            } catch (fileError) {
                return [];
            }
        }
    } else {
        try {
            return JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
        } catch (error) {
            console.error("Erreur de lecture des utilisateurs :", error);
            return [];
        }
    }
};

const saveUsers = async (users) => {
    if (USE_POSTGRES) {
        // Note: With PostgreSQL, users are saved individually via createUser/deleteUser
        // This function is kept for compatibility but won't be used much
        console.warn("⚠️ await saveUsers() called with PostgreSQL - users should be created individually");
    } else {
        fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
    }
};

// 🔥 Route pour récupérer les drafts actifs

// 🔥 Route pour récupérer l'ordre du draft d'un clan


// 🔥 Route pour créer un clan






/**
 * Quitter la file.
 *
 * On entre dans un repêchage instantané en un clic ; il faut pouvoir en
 * sortir de la même façon, sinon le bouton devient un piège — trois joueurs
 * qui ne viennent jamais, et on reste accroché à un pool qu'on n'a pas choisi.
 *
 * Même verrou que l'entrée, pour la même raison : entre la lecture et
 * l'écriture, un arrivant peut remplir le pool et lancer le repêchage. Sans
 * le verrou, ce départ effacerait une équipe dont l'ordre de sélection vient
 * d'être tiré.
 */

// 🔥 Route pour rejoindre un clan

// ✏️ Rename a team (only the member of that team can rename it)

/* ✏️ Renommer un pool — réservé à la personne qui l'a créé.
 *
 * Le nom d'un pool n'est pas une étiquette posée à côté des données : c'est
 * la clé sous laquelle elles vivent, dans draftData comme en base. Le changer
 * demande donc de déplacer l'entrée entière, puis de suivre le nom partout
 * où il a été recopié — les échanges le portent dans `draftName`, les annonces
 * et les relevés de rang dans leur colonne `pool_name`. Un renommage à
 * moitié fait ferait disparaître l'historique d'échanges du pool.
 *
 * L'ordre des clés de draftData est reconstruit à l'identique : /draft le
 * diffuse tel quel et plusieurs écrans s'appuient sur cet ordre.
 */

// 🔒 Route d'inscription


// 🔑 Route de connexion

// 🔐 Admin login endpoint

// ─── Droits Loi 25 : portabilité et suppression de compte ─────────────────────
// La politique de confidentialité promet ces droits ; ils doivent être
// réellement exécutables. Les deux routes exigent le mot de passe : ce sont des
// opérations sensibles (l'une expose toutes les données, l'autre les détruit).


// POST /account/export — portabilité : toutes les données de l'utilisateur.

// POST /account/delete — droit à la suppression.

// ─── Profile picture endpoints ────────────────────────────────────────────────

// GET /user-profile/:username — public profile info (no password)

// POST /upload/user-avatar — multipart, field "avatar", body param "username"
app.post("/upload/user-avatar", (req, res, next) => auth.requireAuth(req, res, next),
    uploadAvatar.single('avatar'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: "Aucun fichier reçu." });
        // L'identité vient de la session : le champ du formulaire permettait de
        // remplacer la photo de profil de n'importe qui.
        const username = req.auth.username;

        // Optimisée d'abord (512 px, WebP, sans métadonnées) : c'est cette
        // version qui sera publiée, donc celle qu'on vérifie.
        const photo = await photos.preparer(req.file.buffer);
        if (!photo.ok) return res.status(photo.code).json({ message: photo.message });

        // Une photo de profil est vue par tous les membres de ses pools : elle
        // passe la vérification avant d'être publiée, et part sinon.
        const verification = await moderationImages.verifier({ tampon: photo.tampon, mimetype: photo.contentType });
        if (!verification.ok) return res.status(verification.code).json({ message: verification.message });

        let ancienne = null;
        let avatarUrl = null;
        if (USE_POSTGRES) {
            const existing = await db.getUserByUsername(username);
            if (!existing) return res.status(404).json({ message: "Utilisateur non trouvé." });
            ancienne = existing.avatarUrl || null;
            avatarUrl = await photos.enregistrer({ tampon: photo.tampon, dossier: 'avatars' });
            try {
                await db.updateUserAvatar(username, avatarUrl, verification.verifiee);
            } catch (erreur) {
                await photos.supprimer(avatarUrl);   // pas de photo orpheline
                throw erreur;
            }
            // La session en mémoire porte l'ancienne photo : /session doit
            // montrer la nouvelle tout de suite, pas dans une minute.
            auth.oublierUtilisateur(username);
        } else {
            const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
            const idx = users.findIndex(u => u.username === username);
            if (idx === -1) return res.status(404).json({ message: "Utilisateur non trouvé." });
            ancienne = users[idx].avatarUrl || null;
            avatarUrl = await photos.enregistrer({ tampon: photo.tampon, dossier: 'avatars' });
            users[idx].avatarUrl = avatarUrl;
            // Pour l'écran « Photos téléversées » (routes/photos.js).
            users[idx].avatarUploadedAt = new Date().toISOString();
            users[idx].avatarChecked = verification.verifiee;
            fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
        }

        // Après l'écriture seulement : l'ancienne photo ne part qu'une fois
        // la nouvelle en place.
        if (ancienne && ancienne !== avatarUrl) await photos.supprimer(ancienne);

        res.json({ avatarUrl });
    } catch (error) {
        console.error("Erreur upload avatar:", error);
        res.status(500).json({ message: error.message || "Erreur interne." });
    }
});

// POST /upload/pool-image — multipart, field "image", body params
// "poolName" et "username".
//
// L'image d'un pool n'appartient qu'à la personne qui l'a créé : sans ce
// contrôle, n'importe quel compte pouvait remplacer la vignette de n'importe
// quelle ligue. La création appelle cette route juste après /create-clan,
// donc le pool existe déjà et son créateur est connu.

// Multer error handler (file type / size rejections)
app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ message: "Cette image dépasse 8 Mo. Choisis-en une plus légère." });
    }
    if (err instanceof multer.MulterError || err.message?.includes('non autorisé')) {
        return res.status(400).json({ message: err.message });
    }
    next(err);
});

// ──────────────────────────────────────────────────────────────────────────────

// 🔐 Admin switch user endpoint

// 🔐 Get all users (admin only)



/* 🔥 Choisir l'identité LNH d'une équipe du pool — avant le repêchage.
 *
 * Chaque équipe du pool porte désormais les couleurs et l'écusson d'un vrai
 * club de la LNH sur toutes ses cartes de choix, du premier tour au dernier.
 * Ce choix doit donc être fait — et connu de tout le monde — avant que
 * l'ordre du repêchage existe : /start-draft refuse de démarrer tant qu'une
 * équipe éligible n'a pas choisi (voir plus bas).
 *
 * Changeable librement avant le début du repêchage ; verrouillé dès que
 * `draftOrder` existe, pour la même raison que les couleurs d'équipe sont
 * figées dans teamColors.js : deux personnes qui regardent la même bande
 * doivent voir la même chose.
 */





// ==================== NHL CURRENT STATS SYSTEM ====================

// Function to load all players from nhl_filtered_stats.json
function loadAllPlayers() {
    try {
        const data = JSON.parse(fs.readFileSync(NHL_STATS_FILE, "utf-8"));
        const allPlayers = [];

        // Combine all sections and mark goalies
        if (data.Top_50_Defenders) {
            allPlayers.push(...data.Top_50_Defenders.map(p => ({ ...p, isGoalie: false })));
        }
        if (data.Top_100_Offensive_Players) {
            allPlayers.push(...data.Top_100_Offensive_Players.map(p => ({ ...p, isGoalie: false })));
        }
        if (data.Top_Rookies) {
            allPlayers.push(...data.Top_Rookies.map(p => ({ ...p, isGoalie: false })));
        }
        if (data.Top_50_Goalies) {
            allPlayers.push(...data.Top_50_Goalies.map(p => ({ ...p, isGoalie: true })));
        }

        console.log(`✅ Loaded ${allPlayers.length} players from NHL stats file`);
        return allPlayers;
    } catch (error) {
        console.error("❌ Error loading NHL stats file:", error);
        return [];
    }
}

// ── Les repêchés hors de la liste de suivi ─────────────────────────────────
// Le repêchage puise dans draftkit.json (plus de mille joueurs), la collecte
// dans nhl_filtered_stats.json (≈ 550). Un choix hors de cette liste n'avait
// jamais de statistiques : absent du classement, zéro point. Voir
// lib/joueursRepeches.js.

// La trousse pèse 1 Mo : lue une fois, réduite à ce qui sert au rapprochement.
let trousseRepere = null;
function trousseDeRepere() {
    if (!trousseRepere) {
        try {
            const kit = JSON.parse(fs.readFileSync(path.join(__dirname, 'draftkit.json'), 'utf-8'));
            const garder = p => ({ fullName: p.fullName, playerId: p.playerId || null, team: p.team || null });
            trousseRepere = { skaters: (kit.skaters || []).map(garder), goalies: (kit.goalies || []).map(garder) };
        } catch (erreur) {
            console.error('⚠️ draftkit.json illisible :', erreur.message);
            return { skaters: [], goalies: [] };
        }
    }
    return trousseRepere;
}

// La photo des 32 effectifs ne change qu'une fois par jour : gardée six
// heures plutôt que relue en base à chaque vérification.
const EFFECTIFS_REPERE_MS = 6 * 60 * 60 * 1000;
let effectifsRepere = null;
async function effectifsDeRepere() {
    if (!effectifsRepere || Date.now() - effectifsRepere.le > EFFECTIFS_REPERE_MS) {
        effectifsRepere = { valeur: await loadRosterSnapshot(), le: Date.now() };
    }
    return effectifsRepere.valeur;
}

/**
 * Les repêchés absents de nhl_filtered_stats.json, dans la forme de
 * loadAllPlayers. Ne lève jamais : sans pools lisibles, aucun ajout.
 */
async function repechesHorsSuivi(suivis = loadAllPlayers()) {
    try {
        const [pools, effectifs] = await Promise.all([
            poolStore.lireDonneesBrutes(),
            effectifsDeRepere()
        ]);
        const { ajouts, introuvables } = joueursRepeches.joueursAAjouter(suivis, pools, {
            trousse: trousseDeRepere(), effectifs
        });
        if (introuvables.length) {
            console.log(`ℹ️ ${introuvables.length} repêché(s) sans identifiant LNH (hors des effectifs) : ${introuvables.slice(0, 10).join(', ')}${introuvables.length > 10 ? '…' : ''}`);
        }
        return ajouts;
    } catch (erreur) {
        console.error('⚠️ Repêchés hors suivi illisibles :', erreur.message);
        return [];
    }
}

/** Tous les joueurs à relever : la liste de suivi, plus les repêchés qu'elle n'a pas. */
async function joueursARelever() {
    const suivis = loadAllPlayers();
    return [...suivis, ...await repechesHorsSuivi(suivis)];
}

/** Un appel à la LNH, relancé une fois après trois secondes si elle limite (429). null si refusé. */
async function lireJsonLNH(url, etiquette) {
    let response = await fetch(url);
    if (!response.ok && response.status === 429) {
        console.log(`⏳ Rate limited on ${etiquette}, retrying in 3s...`);
        await new Promise(r => setTimeout(r, 3000));
        response = await fetch(url);
    }
    if (!response.ok) {
        console.log(`⚠️ Failed to fetch ${etiquette} — HTTP ${response.status}`);
        return null;
    }
    return response.json();
}

// Function to fetch current season stats from NHL API
//
// `fenetre` ({ depuis, etats }, saison commencée seulement) : les totaux
// viennent alors du journal de matchs du joueur, un match par ligne, et la
// ligne rendue porte son `inclusion` — la liste exacte des matchs récents
// qu'elle compte (lib/releveSaison.js). Sans journal lisible, la fiche
// (/landing) sert de repli.
//
// Rend null si la LNH ne répond pas : updateCurrentStats garde alors la
// ligne précédente. Elle rendait des zéros, qui remplaçaient les vrais
// totaux du joueur jusqu'au relevé suivant.
async function fetchCurrentStatsForPlayer(playerId, playerName, isGoalie = false, statsSeason = null, fenetre = null) {
    // Saison de référence : celle que la règle partagée désigne (voir
    // statsSeasonId dans lib/season.js). Le paramètre est résolu une seule
    // fois par updateCurrentStats plutôt qu'à chaque joueur — 547 appels au
    // calendrier de la LNH pour une réponse identique n'apporteraient rien.
    const SAISON_STATS = Number(statsSeason) || currentSeasonId();
    try {
        const data = await lireJsonLNH(`https://api-web.nhle.com/v1/player/${playerId}/landing`, `${playerName} (${playerId})`);
        if (!data) return null;
        // La page que /player-career demanderait : la fiche est prête pour
        // le jour où la LNH limitera notre adresse (lib/ficheCarriere.js).
        try {
            fichesCarriere.ranger(playerId, ficheCarriereDe(playerId, data));
        } catch (erreur) {
            console.error(`⚠️ Fiche de carrière de ${playerName} non gardée :`, erreur.message);
        }

        // Construct headshot URL - NHL API provides headshots at this URL format
        const headshotUrl = data.headshot || `https://assets.nhle.com/mugs/nhl/${SAISON_STATS}/${data.currentTeamAbbrev || 'NJD'}/${playerId}.png`;

        // Get the most recent NHL regular season — same approach as career modal which works correctly.
        // Never hardcode the season number; always derive it from the data to avoid type/year mismatches.
        const seasonTotals = data.seasonTotals || [];
        const nhlRegularSeasons = seasonTotals
            .filter(s => s.gameTypeId === 2 && s.leagueAbbrev === 'NHL')
            .sort((a, b) => Number(b.season) - Number(a.season));

        const latestSeason = nhlRegularSeasons[0] ? Number(nhlRegularSeasons[0].season) : null;
        console.log(`📋 ${playerName}: latest NHL season found = ${latestSeason}, entries = ${nhlRegularSeasons.length}`);

        // Only the CURRENT season is "current stats". A retired or inactive
        // player's most recent NHL season is an old one — accepting it here
        // wrote their last-active totals into the pool as if they were live
        // (this is how Dennis Wideman's 2016-17 line kept resurfacing).
        // Falls through to the featuredStats branch, then to zeros.
        const CURRENT_SEASON = SAISON_STATS;
        const nhlSeasonEntries = latestSeason === CURRENT_SEASON
            ? nhlRegularSeasons.filter(s => Number(s.season) === CURRENT_SEASON)
            : [];
        if (latestSeason && latestSeason !== CURRENT_SEASON) {
            console.log(`↩︎ ${playerName}: latest NHL season ${latestSeason} ≠ ${CURRENT_SEASON} — treating as no current stats`);
        }

        let seasonStats = null;

        if (nhlSeasonEntries.length > 0) {
            // Found NHL stats - combine all teams if player was traded
            if (nhlSeasonEntries.length > 1) {
                console.log(`✓ Found ${nhlSeasonEntries.length} NHL teams for ${playerName} (traded player) - combining stats`);
            } else {
                console.log(`✓ Found NHL stats for ${playerName} in seasonTotals`);
            }

            // Combine stats from all teams
            seasonStats = nhlSeasonEntries.reduce((combined, entry) => {
                return {
                    gamesPlayed: (combined.gamesPlayed || 0) + (entry.gamesPlayed || 0),
                    goals: (combined.goals || 0) + (entry.goals || 0),
                    assists: (combined.assists || 0) + (entry.assists || 0),
                    points: (combined.points || 0) + (entry.points || 0),
                    wins: (combined.wins || 0) + (entry.wins || 0),
                    losses: (combined.losses || 0) + (entry.losses || 0),
                    shutouts: (combined.shutouts || 0) + (entry.shutouts || 0),
                    otLosses: (combined.otLosses || 0) + (entry.otLosses || 0)
                };
            }, {});

            // Un gardien échangé a une ligne par club : pondérée par les tirs.
            seasonStats.savePct = savePctFromSeasons(nhlSeasonEntries) ?? 0;
        } else {
            // Fallback: try featuredStats (NHL API's explicit current-season stats)
            const featured = data.featuredStats;
            if (featured && Number(featured.season) === CURRENT_SEASON) {
                const sub = isGoalie
                    ? featured.regularSeason?.subSeason
                    : featured.regularSeason?.subSeason;
                if (sub && (sub.gamesPlayed || 0) > 0) {
                    console.log(`✓ Using featuredStats for ${playerName} (seasonTotals filter missed)`);
                    seasonStats = {
                        gamesPlayed: sub.gamesPlayed || 0,
                        goals: sub.goals || sub.wins || 0,
                        assists: sub.assists || sub.losses || 0,
                        points: sub.points || 0,
                        wins: sub.wins || 0,
                        losses: sub.losses || 0,
                        shutouts: sub.shutouts || 0,
                        otLosses: sub.otLosses || 0,
                        savePct: savePctFromSeasons([sub]) ?? 0
                    };
                }
            }

            if (!seasonStats) {
                // No stats found at all - return zeros
                console.log(`⚠️ ${playerName} has no NHL stats for ${CURRENT_SEASON} - returning zeros`);
                return {
                    playerId: playerId,
                    playerName: playerName,
                    teamAbbrev: data.currentTeamAbbrev || "N/A",
                    headshot: headshotUrl,
                    teamLogo: data.teamLogo || null,
                    position: data.position || "N/A",
                    gamesPlayed: 0,
                    goals: 0,
                    assists: 0,
                    wins: 0,
                    losses: 0,
                    shutouts: 0,
                    otLosses: 0,
                    savePct: 0,
                    points: 0,
                    isRookie: estRecrueCalder(data, SAISON_STATS),
                    // Aucun match compté : tout match de la fenêtre revient
                    // au direct, même celui que la fiche montre déjà.
                    ...(fenetre ? { inclusion: { depuis: fenetre.depuis, matchs: [] } } : {}),
                    lastUpdated: new Date().toISOString()
                };
            }
        }

        let calculatedPoints;
        let wins = 0;
        let shutouts = 0;
        let otLosses = 0;
        let losses = 0;
        let savePct = 0;

        if (isGoalie) {
            // Goalie scoring: shutouts = 5pts, wins = 2pts, OTL = 1pt
            wins = seasonStats.wins || 0;
            losses = seasonStats.losses || 0;
            shutouts = seasonStats.shutouts || 0;
            otLosses = seasonStats.otLosses || 0;
            savePct = seasonStats.savePct || 0;

            // Même ligne que le classement et les deux pages : la formule
            // vit dans lib/scoring.js, plus ici (voir goaliePoolPoints).
            calculatedPoints = goaliePoolPoints({ shutouts, wins, otLosses });
        } else {
            // Skater: use regular points (goals + assists)
            calculatedPoints = seasonStats.points || 0;
        }

        // Return structured stats
        const ligne = {
            playerId: playerId,
            playerName: playerName,
            teamAbbrev: data.currentTeamAbbrev || "N/A",
            headshot: headshotUrl,
            teamLogo: data.teamLogo || null,
            position: data.position || "N/A",
            gamesPlayed: seasonStats.gamesPlayed || 0,
            goals: isGoalie ? wins : (seasonStats.goals || 0),
            assists: isGoalie ? shutouts : (seasonStats.assists || 0),
            wins: wins,
            losses: losses,
            shutouts: shutouts,
            otLosses: otLosses,
            savePct: savePct,
            points: calculatedPoints,
            // Recrue au sens du Calder (lib/recrueCalder.js), depuis la même fiche.
            isRookie: estRecrueCalder(data, SAISON_STATS),
            lastUpdated: new Date().toISOString()
        };
        if (!fenetre) return ligne;

        // Saison en cours : le journal de matchs fait foi, match par match.
        // La fiche dit ses totaux sans dire quels matchs ils comptent — le
        // soir d'un match en cours, elle les montrait sans les compter.
        const journal = await lireJsonLNH(
            `https://api-web.nhle.com/v1/player/${playerId}/game-log/${SAISON_STATS}/2`,
            `journal de ${playerName} (${playerId})`
        ).catch(() => null);
        if (!journal || !Array.isArray(journal.gameLog)) {
            console.log(`↩︎ ${playerName} : journal illisible, totaux de la fiche`);
            return { ...ligne, inclusion: releveSaison.inclusionDeFiche(data, fenetre) };
        }
        const { totaux, inclusion } = releveSaison.totauxDuJournal(journal.gameLog, {
            depuis: fenetre.depuis, etats: fenetre.etats, gardien: isGoalie
        });
        return { ...ligne, ...totaux, inclusion };
    } catch (error) {
        console.error(`❌ Error fetching stats for ${playerName}:`, error.message);
        return null;
    }
}

/**
 * La fenêtre du relevé (lib/releveSaison.js) : la veille et le jour. Les
 * matchs d'avant sont tous finis et tous comptés ; ceux de la fenêtre ne le
 * sont que s'ils sont officiels au moment où le joueur est relevé. L'état est
 * relu à chaque paquet : la passe dure plusieurs minutes, et un match peut
 * finir pendant ce temps.
 */
function lecteurFenetreReleve(saison) {
    const journee = datesPool.journeeLocale();
    const depuis = releveSaison.debutFenetre(journee);
    return async () => {
        if (!saison.hasStarted) return null;
        const listes = await Promise.all([depuis, journee].map(j => lireScoreDuJourBrut(j).catch(() => null)));
        return { depuis, etats: releveSaison.etatsDesMatchs(listes) };
    };
}

// Function to fetch and cache all current stats
async function updateCurrentStats() {
    // Une seule résolution de la saison pour toute la passe : la règle
    // partagée décide si on collecte 2025-26 ou 2026-27 (lib/season.js).
    const saison = await getStatsSeason();
    console.log(`🔄 Starting NHL stats update — saison ${saison.label}` +
        `${saison.hasStarted ? '' : ' (saison régulière pas encore commencée)'}...`);

    // Load existing stats to preserve as "previous"
    const existingStats = await loadCurrentStats();
    const previousPlayers = existingStats.players || [];
    const precedents = new Map(previousPlayers.map(p => [Number(p.playerId), p]));
    // Une ligne précédente ne se garde que pour la même saison, et son
    // inclusion avec elle — sans quoi elle ne dirait plus ce qu'elle compte.
    const memeSaison = Number(existingStats.season) === Number(saison.seasonId);
    const inclusionsPrecedentes = (memeSaison && existingStats.inclusion) || {};

    const fenetreDuPaquet = lecteurFenetreReleve(saison);

    const allPlayers = await joueursARelever();
    const newPlayers = [];
    const inclusion = {};
    let gardes = 0;

    // Fetch stats 3 at a time with 2s between batches — NHL API rate-limits at ~50 req/burst
    const STATS_BATCH = 3;
    for (let i = 0; i < allPlayers.length; i += STATS_BATCH) {
        const batch = allPlayers.slice(i, i + STATS_BATCH);
        console.log(`Fetching ${i + 1}–${Math.min(i + STATS_BATCH, allPlayers.length)}/${allPlayers.length}`);
        const fenetre = await fenetreDuPaquet();

        const batchResults = await Promise.all(batch.map(async (player) => {
            const playerName = player.skaterFullName || player.goalieFullName;
            const stats = await fetchCurrentStatsForPlayer(
                player.playerId,
                playerName,
                player.isGoalie,
                saison.seasonId,
                fenetre
            );
            if (stats) {
                const previousStats = precedents.get(Number(stats.playerId));
                const previousPoints = previousStats ? previousStats.points : 0;
                stats.todayPoints = stats.points - previousPoints;
                return stats;
            }
            // La LNH n'a pas répondu pour ce joueur : sa ligne d'avant reste,
            // plutôt qu'un trou (le classement retombait alors sur les totaux
            // de la trousse de repêchage, ceux de l'an passé).
            const garde = memeSaison ? precedents.get(Number(player.playerId)) : null;
            if (!garde) return null;
            gardes += 1;
            const inclusionGardee = inclusionsPrecedentes[garde.playerId];
            return { ...garde, ...(inclusionGardee ? { inclusion: inclusionGardee } : {}) };
        }));

        for (const ligne of batchResults) {
            if (!ligne) continue;
            const { inclusion: inclusionLigne, dernierMatch: _ancien, ...publique } = ligne;
            if (inclusionLigne) inclusion[publique.playerId] = inclusionLigne;
            newPlayers.push(publique);
        }

        if (i + STATS_BATCH < allPlayers.length) {
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }
    if (gardes) console.log(`↩︎ ${gardes} joueur(s) sans réponse de la LNH : ligne précédente gardée`);

    const currentStats = {
        lastUpdated: new Date().toISOString(),
        season: saison.seasonId,
        // Ce que valent ces totaux : ceux d'une saison en cours, ou ceux de
        // la dernière saison complétée. Le classement et l'accueil s'en
        // servent pour ne pas compter les points de l'an passé dans un pool.
        seasonStarted: saison.hasStarted,
        players: newPlayers,
        // Ce que chaque total comprend, match par match (lib/releveSaison.js).
        // Seul le direct s'en sert ; /current-stats ne l'envoie pas aux pages.
        format: releveSaison.FORMAT_RELEVE,
        inclusion
    };

    // Save to database or file
    if (USE_POSTGRES) {
        await db.saveCachedStats('current-stats', currentStats);
    } else {
        fs.writeFileSync(CURRENT_STATS_FILE, JSON.stringify(currentStats, null, 2));
    }
    // Always update in-memory cache immediately
    memStatsCache = currentStats;
    console.log(`✅ NHL stats updated successfully! ${currentStats.players.length} players in memory.`);

    synchroniserStatsFiltrees(newPlayers);

    return currentStats;
}

/**
 * Recopie les totaux dans nhl_filtered_stats.json, que plusieurs pages lisent
 * directement (classement, équipes, échanges, statistiques).
 *
 * Séparé de la collecte : sur Render gratuit, le disque revient à la copie du
 * dépôt à chaque redémarrage. Le démarrage relance donc cette recopie depuis
 * le cache de la base — sans rappeler 547 fois la LNH comme il le faisait.
 */
function synchroniserStatsFiltrees(joueurs) {
    // Also write stats back into nhl_filtered_stats.json so the frontend fallback is always current.
    // This guarantees correct stats even if the cache system (Postgres/file) fails to load.
    try {
        const statsFileData = JSON.parse(fs.readFileSync(NHL_STATS_FILE, 'utf-8'));
        const statsById = {};
        for (const p of joueurs || []) {
            if (p.playerId) statsById[p.playerId] = p;
        }
        const updateSection = (arr, isGoalie) => arr.map(player => {
            const fresh = statsById[player.playerId];
            if (!fresh || fresh.gamesPlayed === 0) return player;
            if (isGoalie) {
                return { ...player, gamesPlayed: fresh.gamesPlayed, wins: fresh.wins, losses: fresh.losses, otLosses: fresh.otLosses, savePct: fresh.savePct, shutouts: fresh.shutouts, points: fresh.points };
            }
            return { ...player, gamesPlayed: fresh.gamesPlayed, goals: fresh.goals, assists: fresh.assists, points: fresh.points };
        });
        statsFileData.Top_100_Offensive_Players = updateSection(statsFileData.Top_100_Offensive_Players || [], false);
        statsFileData.Top_50_Defenders = updateSection(statsFileData.Top_50_Defenders || [], false);
        statsFileData.Top_Rookies = updateSection(statsFileData.Top_Rookies || [], false);
        statsFileData.Top_50_Goalies = updateSection(statsFileData.Top_50_Goalies || [], true);
        fs.writeFileSync(NHL_STATS_FILE, JSON.stringify(statsFileData, null, 4));
        console.log('✅ nhl_filtered_stats.json updated with current season stats.');
    } catch (err) {
        console.error('⚠️ Could not update nhl_filtered_stats.json:', err.message);
    }
}

// ── In-memory stats cache (bypasses Postgres entirely) ──────────────────────
// This is the single source of truth for /current-stats. Postgres/file cache
// is kept as a persistence layer but the in-memory object is always served.
let memStatsCache = { lastUpdated: null, season: null, players: [] };

/**
 * Une seule collecte à la fois, partagée par tous ceux qui la demandent.
 *
 * Le démarrage, le cron de minuit, /refresh-stats et la route /current-stats
 * appelaient chacun updateCurrentStats de leur côté : deux collectes de 547
 * joueurs pouvaient tourner ensemble, et une base indisponible au démarrage
 * en lançait une par visiteur. Un second appel reçoit maintenant la promesse
 * de la collecte en cours.
 */
let collecteStatsEnCours = null;
function rafraichirStatsUneFois(raison) {
    if (!collecteStatsEnCours) {
        console.log(`📊 Collecte des statistiques : ${raison}`);
        collecteStatsEnCours = updateCurrentStats()
            .finally(() => { collecteStatsEnCours = null; });
    }
    return collecteStatsEnCours;
}

/**
 * Nombre de joueurs suivis dans nhl_filtered_stats.json. /current-stats en a
 * besoin à chaque visite, et le relisait — 170 Ko lus et décodés d'un bloc,
 * sur un serveur à 0,1 processeur. Seuls les totaux changent dans ce
 * fichier (synchroniserStatsFiltrees) ; la liste des joueurs, jamais.
 */
let nombreJoueursSuivisMemo = null;
function nombreJoueursSuivis() {
    if (nombreJoueursSuivisMemo === null || nombreJoueursSuivisMemo === 0) {
        nombreJoueursSuivisMemo = loadAllPlayers().length;
    }
    return nombreJoueursSuivisMemo;
}

// Classement des clubs en mémoire, sur le même principe (loadCurrentTeams).
// Il change une fois par jour et seul ce processus l'écrit ; le relire en base
// à chaque /current-teams (six pages) et à chaque calcul de classement faisait
// sortir de Neon le même bloc à chaque ouverture de page.
let memTeamsCache = null;

async function loadCurrentStats() {
    // Return in-memory cache if populated
    if (memStatsCache.players.length > 0) return memStatsCache;

    // Cold start: try Postgres, then file
    try {
        if (USE_POSTGRES) {
            const stats = await db.loadCachedStats('current-stats');
            if (stats && stats.players && stats.players.length > 0) {
                memStatsCache = stats;
                return memStatsCache;
            }
        } else if (fs.existsSync(CURRENT_STATS_FILE)) {
            const stats = JSON.parse(fs.readFileSync(CURRENT_STATS_FILE, 'utf-8'));
            if (stats && stats.players && stats.players.length > 0) {
                memStatsCache = stats;
                return memStatsCache;
            }
        }
    } catch (error) {
        console.error("❌ Error loading cached stats:", error);
    }

    return { lastUpdated: null, season: null, players: [] };
}


// Kicks off updateCurrentStats() in the background if a refresh isn't already
// running. Safe to call from the route or at startup — it never blocks.
function triggerBackgroundStatsRefresh(reason) {
    if (collecteStatsEnCours) return;
    rafraichirStatsUneFois(reason)
        .then(() => console.log("✅ Background stats refresh done"))
        .catch(e => console.error("❌ Background stats refresh failed:", e));
}

/**
 * Les joueurs sans ligne dans le relevé, relevés seuls : les repêchés, et
 * ceux de la liste de suivi.
 *
 * Sans quoi un joueur repêché hors de nhl_filtered_stats.json attendait la
 * collecte de minuit : jusqu'à un jour à zéro au classement. Quelques appels
 * à la LNH, pas une collecte complète. Vérifié au plus toutes les
 * VERIF_REPECHES_MS ; un joueur que la LNH n'a pas rendu n'est retenté
 * qu'après REESSAI_REPECHES_MS. Ne bloque jamais l'appelant.
 */
const VERIF_REPECHES_MS = 5 * 60 * 1000;
const REESSAI_REPECHES_MS = 6 * 60 * 60 * 1000;
let verifRepechesLe = 0;
let completionRepechesEnCours = null;
const repechesSansReponse = new Map(); // playerId → dernière tentative

function completerRepechesEnFond() {
    if (completionRepechesEnCours || collecteStatsEnCours) return;
    if (Date.now() - verifRepechesLe < VERIF_REPECHES_MS) return;
    verifRepechesLe = Date.now();
    completionRepechesEnCours = completerRepeches()
        .catch(e => console.error('❌ Complétion des repêchés :', e.message))
        .finally(() => { completionRepechesEnCours = null; });
}

async function completerRepeches() {
    const releve = await loadCurrentStats();
    // Pas encore de relevé : la première collecte complète les prendra.
    if (!releve.lastUpdated) return 0;
    const saison = await getStatsSeason();
    // Relevé d'une autre saison : la collecte complète le refera en entier.
    if (Number(releve.season) !== Number(saison.seasonId)) return 0;

    const presents = new Set((releve.players || []).map(p => Number(p.playerId)));
    const maintenant = Date.now();
    // La liste de suivi aussi : un joueur qui y entre, ou dont l'identifiant
    // y est corrigé (Zachary Bolduc, qui portait celui du retraité Zack
    // Smith), n'a pas de ligne avant la collecte de minuit.
    const suivis = loadAllPlayers();
    const manquants = [...suivis, ...await repechesHorsSuivi(suivis)].filter(p =>
        p.playerId && !presents.has(Number(p.playerId)) &&
        maintenant - (repechesSansReponse.get(p.playerId) || 0) > REESSAI_REPECHES_MS);
    if (!manquants.length) return 0;

    console.log(`➕ ${manquants.length} joueur(s) sans statistiques : relevé(s) sans attendre minuit`);
    const fenetreDuPaquet = lecteurFenetreReleve(saison);
    const lignes = [];
    // Même cadence que la collecte complète : la LNH limite au-delà.
    const PAQUET = 3;
    for (let i = 0; i < manquants.length; i += PAQUET) {
        const paquet = manquants.slice(i, i + PAQUET);
        const fenetre = await fenetreDuPaquet();
        const resultats = await Promise.all(paquet.map(p => fetchCurrentStatsForPlayer(
            p.playerId, p.skaterFullName || p.goalieFullName, p.isGoalie, saison.seasonId, fenetre)));
        resultats.forEach((ligne, j) => {
            if (ligne) lignes.push({ ...ligne, todayPoints: 0 });
            else repechesSansReponse.set(paquet[j].playerId, Date.now());
        });
        if (i + PAQUET < manquants.length) await new Promise(r => setTimeout(r, 2000));
    }

    // Fusionné dans le relevé du moment : une collecte complète a pu le
    // remplacer pendant ces appels. En mémoire seulement : réécrit en base,
    // le relevé prendrait l'heure de cet ajout pour date de mise à jour
    // (db.loadCachedStats) et la règle des 24 h le croirait frais. Après un
    // redémarrage, ces quelques joueurs sont simplement relevés de nouveau ;
    // la collecte de minuit les enregistre avec les autres.
    const courant = await loadCurrentStats();
    if (Number(courant.season) !== Number(saison.seasonId)) return 0;
    const { stats, ajoutees } = joueursRepeches.fusionnerReleves(courant, lignes);
    if (!ajoutees) return 0;
    memStatsCache = stats;
    console.log(`✅ ${ajoutees} joueur(s) ajouté(s) au relevé`);
    return ajoutees;
}

/**
 * Répond 304 si le navigateur a déjà cette version.
 *
 * `/current-stats` (≈ 24 Ko compressés) et `/current-teams` repartaient en
 * entier à chaque page, alors qu'ils ne changent qu'une fois par jour : sur
 * le plan gratuit de Render (5 Go par mois), c'est de la bande passante
 * payée pour rien. L'étiquette est calculée d'après la date de mise à jour,
 * sans sérialiser la réponse — le serveur n'a qu'un dixième de processeur.
 *
 * Renvoie true si le 304 est parti.
 */
function repondreSiInchange(req, res, etiquette) {
    res.set('ETag', `W/"${etiquette}"`);
    if (req.fresh) {
        res.status(304).end();
        return true;
    }
    return false;
}

function etiquetteDe(...parties) {
    return require('crypto').createHash('sha1').update(parties.map(String).join('|')).digest('base64url').slice(0, 20);
}

/**
 * Ce que /current-stats envoie aux pages : tout, sauf ce qui ne sert qu'au
 * direct, côté serveur (l'inclusion des relevés, et les derniers matchs des
 * relevés d'avant elle).
 */
function statsPubliques(stats) {
    const { derniersMatchs: _dm, inclusion: _inclusion, ...publiques } = stats || {};
    return publiques;
}

/** Le format de relevé exigé : seulement une fois la saison commencée. */
function formatReleveAttendu(saison) {
    return saison && saison.hasStarted ? releveSaison.FORMAT_RELEVE : null;
}

// Route to get current stats
app.get("/current-stats", async (req, res) => {
    try {
        const stats = await loadCurrentStats();
        const saison = await getStatsSeason();
        const { needsRefresh, reason } = getStatsRefreshStatus(stats, nombreJoueursSuivis(), saison.seasonId,
            Date.now(), formatReleveAttendu(saison));

        if (!stats.lastUpdated) {
            // Nothing in memory or persistence — block and fetch now (first ever start).
            // Les visiteurs suivants attendent la même collecte au lieu d'en lancer une chacun.
            console.log("📊 No stats in memory, fetching synchronously...");
            const fresh = await rafraichirStatsUneFois('aucune statistique en mémoire');
            return res.json(statsPubliques(fresh || {}));
        }

        if (needsRefresh) {
            triggerBackgroundStatsRefresh(reason);
        } else {
            completerRepechesEnFond();
        }

        // Les joueurs hors des 32 effectifs (junior, Europe, Ligue américaine)
        // sont marqués d'après la photo de minuit : les estimations de points
        // ne leur prêtent pas les matchs du club qui a leurs droits.
        const effectifs = saison.hasStarted ? await effectifsDeRepere().catch(() => null) : null;

        // Gardé par le navigateur mais revérifié à chaque fois : un 304 tant
        // que la collecte n'a pas tourné, ni la photo des effectifs.
        res.set('Cache-Control', 'no-cache');
        if (repondreSiInchange(req, res, etiquetteDe(
            'stats', stats.lastUpdated, stats.season, stats.players.length, stats.seasonStarted, saison.hasStarted,
            (effectifs && effectifs.capturedAt) || ''
        ))) return;
        // Un cache écrit avant l'introduction de la règle ne porte pas le
        // drapeau : on le renseigne à la volée pour que le classement et
        // l'accueil sachent toujours à quoi s'en tenir.
        res.json({ seasonStarted: saison.hasStarted, ...joueursRepeches.marquerHorsLNH(statsPubliques(stats), effectifs) });
    } catch (error) {
        console.error("❌ Error in /current-stats route:", error);
        res.status(500).json({ message: "Error fetching current stats" });
    }
});

// Snapshot every pool's rank/points "as of this morning", once a day, right
// after stats refresh — this is the baseline /pool-rank-movement diffs the
// live rank against. Must run AFTER updateCurrentStats() (needs fresh season
// totals) and BEFORE that evening's games (so it's a true start-of-day mark).
/**
 * Les relevés en mémoire, augmentés de ce que le direct leur ajoute
 * (lib/pointsEnDirect.js) : le Total tel que le classement et l'accueil
 * l'affichent. Sans direct (LNH muette, saison pas commencée), les relevés
 * seuls.
 */
async function relevesAvecDirect() {
    const statsData = await loadCurrentStats();
    const teamsData = await loadCurrentTeams();
    const direct = statsData.seasonStarted === false ? null : await pointsEnDirect.lire().catch(() => null);
    return {
        players: direct ? appliquerAuxJoueurs(statsData.players || [], direct) : (statsData.players || []),
        teams: direct ? appliquerAuxClubs(teamsData.teams || [], direct) : (teamsData.teams || [])
    };
}

async function snapshotAllPoolRanks() {
    try {
        // La copie en mémoire du magasin, pas db.getAllPools() : celle-ci
        // faisait sortir de Neon toutes les données de tous les pools, chaque
        // nuit, pour les relire telles qu'on les avait déjà.
        const pools = await poolStore.lireDonneesBrutes();
        // Les clubs repêchés comptent dans le classement (2×V + DP) : sans
        // eux, le rang enregistré ici ne correspondrait pas au total que
        // classement.js affiche sur la même ligne. Le direct aussi : pris
        // avant le premier match du jour, il ne porte que des matchs d'avant
        // — un match de la veille pas encore relevé fait partie du départ de
        // la journée, pas de ce qu'elle a ajouté.
        const { players, teams } = await relevesAvecDirect();
        // La journée du pool, pas celle d'UTC : la tâche tourne à minuit à
        // l'Est, et c'est cette journée-là que /pool-rank-movement relira.
        const todayISO = datesPool.journeeLocale();

        const lignes = [];
        for (const [poolName, poolData] of Object.entries(pools)) {
            const scores = computeTeamSeasonScores(poolData, players, teams);
            for (const t of scores) lignes.push([poolName, t.teamName, t.rank, t.score]);
        }

        // Par paquets plutôt qu'une requête par équipe : mille pools, c'était
        // dix mille allers-retours vers la base, l'un après l'autre.
        const PAQUET = 1000;
        for (let i = 0; i < lignes.length; i += PAQUET) {
            const paquet = lignes.slice(i, i + PAQUET);
            await db.query(`
                INSERT INTO pool_rank_snapshots (pool_name, team_name, rank, points, snapshot_date)
                SELECT pool_name, team_name, rank, points, $5::date
                  FROM unnest($1::text[], $2::text[], $3::int[], $4::numeric[])
                       AS t(pool_name, team_name, rank, points)
                ON CONFLICT (pool_name, team_name, snapshot_date)
                DO UPDATE SET rank = EXCLUDED.rank, points = EXCLUDED.points
            `, [
                paquet.map(l => l[0]),
                paquet.map(l => l[1]),
                paquet.map(l => l[2]),
                paquet.map(l => l[3]),
                todayISO
            ]);
        }
        console.log(`✅ Pool rank snapshot done: ${lignes.length} team rows across ${Object.keys(pools).length} pools`);
    } catch (error) {
        console.error('❌ Error snapshotting pool ranks:', error.message);
    }
}

/**
 * Le relevé de la nuit attend que les matchs de la veille soient officiels.
 *
 * Pris à minuit pile, il tombait en plein match de la côte Ouest : le 29
 * septembre 2026, Vancouver-Edmonton et Chicago-Vegas jouaient encore. Le
 * relevé exact (lib/releveSaison.js) ne perd plus ces matchs — le direct les
 * compte —, mais l'instantané des rangs du matin, pris juste après, doit
 * partir d'une journée close. On revérifie toutes les dix minutes, au plus
 * jusqu'à 4 h 30 : un match resté FINAL au-delà revient simplement au direct.
 */
const ATTENTE_RELEVE_PAS_MS = 10 * 60 * 1000;
const ATTENTE_RELEVE_MAX_MS = 4.5 * 60 * 60 * 1000;
const ETATS_PAS_OFFICIELS = ['LIVE', 'CRIT', 'FINAL'];

async function matchsPasOfficiels(jour) {
    const matchs = await lireScoreDuJourBrut(jour).catch(() => null);
    if (!matchs) return null;
    return matchs.filter(g => Number(g.gameType) === 2 && ETATS_PAS_OFFICIELS.includes(g.gameState));
}

async function attendreFinDesMatchs() {
    const limite = Date.now() + ATTENTE_RELEVE_MAX_MS;
    for (;;) {
        const hier = releveSaison.decalerJour(datesPool.journeeLocale(), -1);
        const restants = await matchsPasOfficiels(hier);
        if (!restants || restants.length === 0) return;
        if (Date.now() + ATTENTE_RELEVE_PAS_MS > limite) {
            console.log(`⏭️  Relevé de la nuit : ${restants.length} match(s) pas encore officiel(s) — relevé quand même, le direct les comptera`);
            return;
        }
        console.log(`⏳ Relevé de la nuit : ${restants.length} match(s) pas encore officiel(s), nouvel essai dans 10 min`);
        await new Promise(r => setTimeout(r, ATTENTE_RELEVE_PAS_MS));
    }
}

/**
 * La nuit, en une seule fenêtre d'éveil de la base.
 *
 * Neon (plan gratuit, 100 heures de calcul par mois) s'endort cinq minutes
 * après la dernière requête, et chaque réveil coûte ces cinq minutes. La nuit
 * le réveillait trois fois et plus : à minuit pour les statistiques, à 3 h
 * pour les feuilles de match, et toutes les six heures pour le ménage, à
 * l'heure où le serveur avait démarré. Tout s'enchaîne maintenant :
 * statistiques, puis feuilles de match, puis le ménage (semaines tête-à-tête,
 * données périmées, agenda des repêchages). Le ménage vient en dernier : la
 * finalisation d'une semaine tête-à-tête lit les feuilles de match de la nuit.
 *
 * Le démarrage du serveur fait aussi un passage de ménage (plus bas).
 */
let nuitEnCours = false;
let collecteNuitLanceeLe = 0;

function menageDeNuit() {
    console.log("🧹 Passage de nuit : semaines tête-à-tête, ménage, repêchages prévus");
    verifierSemainesH2H();
    menageDonneesDurables();
    relirePlanificationRepechages();
}

function collecteDeNuit(origine) {
    collecteNuitLanceeLe = Date.now();
    // Une collecte déjà en cours (lancée à la main) : le ménage n'attend pas.
    if (!lancerCollecteJournaux(origine, { apres: menageDeNuit })) menageDeNuit();
}

// Schedule daily stats update at midnight (00:00)
cron.schedule('0 0 * * *', async () => {
    console.log("⏰ Daily stats update triggered at midnight");
    nuitEnCours = true;
    try {
        await attendreFinDesMatchs();
        // Une collecte en échec ne doit pas emporter le classement des clubs, le
        // relevé des rangs et les transactions : ils tournaient après elle, et une
        // exception les sautait tous.
        try {
            await rafraichirStatsUneFois('minuit');
        } catch (erreur) {
            console.error("❌ Collecte des statistiques de minuit :", erreur.message);
        }
        await updateTeamStandings();
        await snapshotAllPoolRanks();
        // En dernier : c'est la seule tâche qui tolère d'être sautée (voir la
        // règle tout-ou-rien dans refreshNhlTransactions), les stats du pool
        // passent avant.
        await refreshNhlTransactions();
    } catch (erreur) {
        console.error("❌ Passage de minuit :", erreur.message);
    } finally {
        nuitEnCours = false;
        // Les feuilles de match partent même si ce qui précède a échoué.
        collecteDeNuit('nuit');
    }
}, {
    timezone: "America/New_York" // Adjust to your timezone
});

/**
 * Collecte complète des feuilles de match, dans un processus à part
 * (fetch_game_logs.js). Une seule à la fois : chaque appel lançait un
 * processus Node de plus, et le serveur n'a que 512 Mo.
 *
 * `apres` est appelé quand la collecte se termine, réussie ou non.
 *
 * Renvoie false si une collecte tourne déjà (`apres` n'est alors pas appelé).
 */
let collecteJournauxEnCours = false;
function lancerCollecteJournaux(origine, { apres = null } = {}) {
    if (collecteJournauxEnCours) {
        console.log(`⏭️  Collecte des feuilles de match déjà en cours (${origine})`);
        return false;
    }
    const terminer = () => {
        if (!apres) return;
        try { apres(); } catch (erreur) { console.error('❌ Après la collecte des feuilles de match :', erreur.message); }
    };
    collecteJournauxEnCours = true;
    console.log(`🏒 Collecte des feuilles de match (${origine})`);
    try {
        const { exec } = require('child_process');
        exec('node fetch_game_logs.js', (error, stdout, stderr) => {
            collecteJournauxEnCours = false;
            // Le processus à part a écrit des feuilles de match que le
            // compteur d'écritures de ce processus n'a pas vues : tout ce qui
            // en est tiré (pointages des duels) sera relu. Même en échec — il a
            // pu écrire une partie avant de tomber. Seule une collecte réussie
            // qui annonce n'avoir rien changé laisse la mémoire en place.
            const changes = /Games new or changed: (\d+)/.exec(stdout || '');
            if (error || !changes || Number(changes[1]) > 0) {
                if (typeof db.noterEcritureExterne === 'function') db.noterEcritureExterne();
            }
            if (error) {
                console.error('❌ Game logs fetch failed:', error);
                console.error('stderr:', stderr);
            } else {
                console.log('✅ Game logs fetch completed');
                console.log('stdout:', stdout);
            }
            terminer();
        });
    } catch (error) {
        collecteJournauxEnCours = false;
        console.error('❌ Error starting game logs fetch:', error);
        terminer();
    }
    return true;
}

// Filet de 3 h : la collecte part d'habitude à la fin du passage de minuit.
// Si le serveur a redémarré entre-temps, ce passage n'a jamais eu lieu ; la
// collecte part alors ici. Sinon, rien — pas même une lecture de la base.
cron.schedule('0 3 * * *', () => {
    if (nuitEnCours) return;
    if (Date.now() - collecteNuitLanceeLe < 6 * 60 * 60 * 1000) return;
    collecteDeNuit('3 h (filet)');
}, {
    timezone: "America/New_York" // Adjust to your timezone
});

// ===============================================
// SMART GAME-NIGHT STATS UPDATER
// Polls /score/now every 15 min during game hours.
// Only fetches player logs when a game just went Final.
// ===============================================

const gameStatusCache = new Map(); // gameId → last known gameState
let smartUpdateRunning = false;

// Ce qu'un match déjà connu reçoit de la mise à jour des soirs de match. Moins
// que la collecte de la nuit (fetch_game_logs.js), qui garde le reste.
const COLONNES_SOIREE = [
    'goals', 'assists', 'points', 'plus_minus', 'shots',
    'power_play_goals', 'power_play_points', 'shorthanded_goals', 'shorthanded_points',
    'game_winning_goals', 'decision', 'saves', 'goals_against', 'shutouts', 'team_abbrev'
];

// Fetch one player's full season game log and upsert to DB
async function fetchAndSavePlayerLog(playerId, playerName, position) {
    const url = `https://api-web.nhle.com/v1/player/${playerId}/game-log/${currentSeasonString()}/2`;
    try {
        const response = await fetch(url);
        if (!response.ok) return 0;
        const data = await response.json();
        if (!data?.gameLog?.length) return 0;

        // Une requête par joueur ; seuls les matchs nouveaux ou modifiés sont
        // écrits (lib/feuillesJoueurs.js). La saison complète reste relue :
        // une correction de la LNH sur un ancien match est rattrapée.
        const saison = currentSeasonString();
        const lignes = data.gameLog.map(game => [
            playerId, playerName, position, saison,
            game.gameId, game.gameDate, game.homeRoadFlag, game.opponentAbbrev,
            game.teamAbbrev, game.gameResult,
            game.goals||0, game.assists||0, game.points||0, game.plusMinus||0,
            game.pim||0, game.shots||0,
            game.powerPlayGoals||0, game.powerPlayPoints||0,
            game.shorthandedGoals||0, game.shorthandedPoints||0,
            game.gameWinningGoals||0, game.toi||'0:00',
            game.gamesStarted||0, game.decision||null,
            game.shotsAgainst||0, game.goalsAgainst||0,
            game.saves ?? ((game.shotsAgainst || 0) - (game.goalsAgainst || 0)),
            game.savePct||null, game.shutouts||0
        ]);
        return await feuillesJoueurs.enregistrerFeuilles(
            (texte, valeurs) => db.query(texte, valeurs), lignes, COLONNES_SOIREE);
    } catch (err) {
        console.error(`⚠️  Smart update: failed to fetch ${playerName}:`, err.message);
        return 0;
    }
}

// Return players from nhl_filtered_stats.json whose team is in the given list
function getPlayersForTeams(teamAbbrevs) {
    try {
        const statsData = JSON.parse(fs.readFileSync(NHL_STATS_FILE, 'utf-8'));
        const players = [];
        const seen = new Set();

        const add = (p, name, pos) => {
            if (p?.playerId && !seen.has(p.playerId) && teamAbbrevs.includes(p.teamAbbrev)) {
                seen.add(p.playerId);
                players.push({ playerId: p.playerId, playerName: name, position: pos });
            }
        };

        (statsData.Top_100_Offensive_Players || []).forEach(p => add(p, p.skaterFullName, p.positionCode));
        (statsData.Top_50_Defenders        || []).forEach(p => add(p, p.skaterFullName, p.positionCode));
        (statsData.Top_Rookies             || []).forEach(p => { if (p.positionCode !== 'G') add(p, p.skaterFullName, p.positionCode); });
        (statsData.Top_50_Goalies          || []).forEach(p => add(p, p.goalieFullName, 'G'));

        return players;
    } catch (err) {
        console.error('⚠️  Smart update: could not read stats file:', err.message);
        return [];
    }
}

/**
 * Les matchs, parmi `ids`, dont au moins une feuille est déjà en base. null si
 * on ne peut pas le savoir (mode fichier, base indisponible).
 */
async function matchsDejaEnregistres(ids) {
    if (!USE_POSTGRES || ids.length === 0) return null;
    try {
        const resultat = await db.query(
            'SELECT DISTINCT game_id::text AS game_id FROM player_game_logs WHERE game_id = ANY($1::bigint[])',
            [ids]
        );
        return new Set(resultat.rows.map(ligne => ligne.game_id));
    } catch (erreur) {
        console.error('⚠️  Smart update: feuilles déjà enregistrées illisibles :', erreur.message);
        return null;
    }
}

// Core smart-poll: check which games just finished, update only those players
//
// `demarrage` : la mémoire des états est vide au premier passage, si bien que
// chaque match déjà terminé avait l'air « tout juste fini » — chaque
// redémarrage d'un soir de match rechargeait les feuilles de toute la
// journée. Au démarrage, seuls les matchs finis dont la base n'a encore
// aucune feuille sont repris : ceux qui se sont terminés pendant l'arrêt.
async function checkAndUpdateFinishedGames({ demarrage = false } = {}) {
    if (smartUpdateRunning) {
        console.log('⏭️  Smart update: previous run still in progress, skipping');
        return;
    }
    smartUpdateRunning = true;

    try {
        const response = await fetch('https://api-web.nhle.com/v1/score/now');
        if (!response.ok) {
            console.log('⚠️  Smart update: /score/now returned', response.status);
            return;
        }

        const data = await response.json();
        const games = data.games || [];

        if (games.length === 0) {
            console.log('📅 Smart update: no games scheduled today');
            return;
        }

        const newlyFinished = [];
        for (const game of games) {
            const id    = game.id;
            const state = game.gameState; // FINAL | OFF | LIVE | CRIT | FUT | PRE
            const prev  = gameStatusCache.get(id);
            const done  = state === 'FINAL' || state === 'OFF';

            gameStatusCache.set(id, state);

            if (done && prev !== 'FINAL' && prev !== 'OFF') {
                newlyFinished.push({
                    id,
                    home: game.homeTeam?.abbrev,
                    away: game.awayTeam?.abbrev,
                    label: `${game.awayTeam?.abbrev} ${game.awayTeam?.score ?? 0}-${game.homeTeam?.score ?? 0} ${game.homeTeam?.abbrev}`
                });
            }
        }

        if (demarrage && newlyFinished.length > 0) {
            const enregistres = await matchsDejaEnregistres(newlyFinished.map(g => g.id));
            // Sans réponse de la base, rien n'est repris : la collecte de 3 h
            // complétera, plutôt que de tout recharger à l'aveugle.
            const aReprendre = enregistres
                ? newlyFinished.filter(g => !enregistres.has(String(g.id)))
                : [];
            if (!enregistres) {
                console.log(`⏭️  Smart update: ${newlyFinished.length} match(s) terminé(s) laissé(s) à la collecte de 3 h (base non consultable)`);
            } else if (aReprendre.length < newlyFinished.length) {
                console.log(`⏭️  Smart update: ${newlyFinished.length - aReprendre.length} match(s) déjà en base, non rechargé(s)`);
            }
            newlyFinished.splice(0, newlyFinished.length, ...aReprendre);
        }

        if (newlyFinished.length === 0) {
            const live = games.filter(g => g.gameState === 'LIVE' || g.gameState === 'CRIT').length;
            const done = games.filter(g => g.gameState === 'FINAL' || g.gameState === 'OFF').length;
            console.log(`📊 Smart update: ${games.length} games (${live} live, ${done} final) — nothing new`);
            return;
        }

        const teamAbbrevs = [...new Set(newlyFinished.flatMap(g => [g.home, g.away]).filter(Boolean))];
        console.log(`🏒 Smart update: ${newlyFinished.length} game(s) just finished: ${newlyFinished.map(g => g.label).join(' | ')}`);
        console.log(`🎯 Teams to update: ${teamAbbrevs.join(', ')}`);

        const players = getPlayersForTeams(teamAbbrevs);
        if (players.length === 0) {
            console.log('⚠️  Smart update: no tracked fantasy players on these teams');
            return;
        }

        console.log(`👥 Fetching logs for ${players.length} players...`);
        let totalRows = 0;
        const BATCH = 10;
        for (let i = 0; i < players.length; i += BATCH) {
            const batch = players.slice(i, i + BATCH);
            const counts = await Promise.all(batch.map(p => fetchAndSavePlayerLog(p.playerId, p.playerName, p.position)));
            totalRows += counts.reduce((s, n) => s + n, 0);
            if (i + BATCH < players.length) await new Promise(r => setTimeout(r, 200));
        }

        console.log(`✅ Smart update done: ${totalRows} game rows new or changed for ${players.length} players`);

    } catch (err) {
        console.error('❌ Smart update error:', err.message);
    } finally {
        smartUpdateRunning = false;
    }
}

// Every 15 min from 6 PM to 1:59 AM ET (covers all game windows including OT/SO)
cron.schedule('*/15 18-23,0,1 * * *', () => {
    console.log('🔍 Smart game-night check triggered');
    checkAndUpdateFinishedGames();
}, { timezone: 'America/New_York' });

// Populate the cache on startup so the first poll only triggers genuinely new finals
checkAndUpdateFinishedGames({ demarrage: true });

// Plus de collecte complète 30 s après chaque démarrage : elle rappelait 547
// fois la LNH (environ 7 minutes) même quand le cache avait une heure, et
// Render gratuit redémarre souvent. warmStatsOnStartup (à l'écoute du port)
// charge le cache de la base et ne lance une collecte que s'il est périmé.

// Debug endpoint — shows raw season data from NHL API for any player
// Les routes de maintenance ci-dessous étaient ouvertes à tous : la garde
// d'origine laisse passer une requête sans Origin ni Referer (un simple curl),
// et aucune ne demandait de session. /run-migration exécutait un fichier qui
// commence par DROP TABLE player_game_logs ; /fetch-game-logs lançait un
// processus Node de plus à chaque appel. Elles sont réservées à
// l'administration, et /run-migration a disparu : le registre de migrations
// (db.runMigrations) s'applique seul au démarrage.
app.get("/debug-player/:id", auth.requireAdmin, async (req, res) => {
    try {
        const response = await fetch(`https://api-web.nhle.com/v1/player/${req.params.id}/landing`);
        const data = await response.json();
        const seasons = (data.seasonTotals || []).map(s => ({
            season: s.season,
            seasonType: typeof s.season,
            gameTypeId: s.gameTypeId,
            leagueAbbrev: s.leagueAbbrev,
            gamesPlayed: s.gamesPlayed,
            points: s.points
        }));
        res.json({
            player: `${data.firstName?.default} ${data.lastName?.default}`,
            currentTeam: data.currentTeamAbbrev,
            featuredStatsSeason: data.featuredStats?.season,
            recentSeasons: seasons.filter(s => Number(s.season) >= 20242025)
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Optional: Manual trigger endpoint for testing
app.post("/refresh-stats", auth.requireAdmin, async (req, res) => {
    try {
        console.log("🔄 Manual stats refresh triggered");
        const stats = await rafraichirStatsUneFois('manuel');
        const teams = await updateTeamStandings();
        res.json({
            message: "Stats refreshed successfully",
            playersUpdated: stats.players.length,
            teamsUpdated: teams.teams.length,
            lastUpdated: stats.lastUpdated
        });
    } catch (error) {
        console.error("❌ Error refreshing stats:", error);
        res.status(500).json({ message: "Error refreshing stats" });
    }
});

// Manual trigger endpoint for game logs fetch
app.post("/fetch-game-logs", auth.requireAdmin, (req, res) => {
    // Return immediately (fetch runs in background)
    const lancee = lancerCollecteJournaux('manuel');
    res.json({
        message: lancee ? "Game logs fetch started in background" : "Game logs fetch already running",
        note: "Check server logs for progress"
    });
});

// Manual trigger: force a smart update check right now
app.post("/check-games-now", auth.requireAdmin, async (req, res) => {
    res.json({ message: "Smart game check triggered — watch server logs" });
    checkAndUpdateFinishedGames();
});

// Status endpoint to check game logs setup
app.get("/game-logs-status", async (req, res) => {
    try {
        // Check if table exists and get stats
        const result = await db.query(`
            SELECT
                COUNT(DISTINCT player_id) as total_players,
                COUNT(*) as total_games,
                MAX(last_updated) as last_updated,
                MIN(game_date) as earliest_game,
                MAX(game_date) as latest_game
            FROM player_game_logs
            WHERE season = '${currentSeasonString()}'
        `);

        const stats = result.rows[0];

        if (stats.total_games > 0) {
            res.json({
                status: "✅ Working",
                tableExists: true,
                totalPlayers: parseInt(stats.total_players),
                totalGames: parseInt(stats.total_games),
                lastUpdated: stats.last_updated,
                earliestGame: stats.earliest_game,
                latestGame: stats.latest_game,
                message: "Game logs are set up and working!"
            });
        } else {
            res.json({
                status: "⚠️ Empty",
                tableExists: true,
                totalPlayers: 0,
                totalGames: 0,
                message: "Table exists but no data. Run: curl -X POST https://fantazy.ca/fetch-game-logs"
            });
        }

    } catch (error) {
        if (error.message.includes('does not exist')) {
            res.json({
                status: "❌ Not Set Up",
                tableExists: false,
                message: "Table doesn't exist. Run: curl -X POST https://fantazy.ca/run-migration"
            });
        } else {
            console.error('❌ Error checking status:', error);
            res.status(500).json({
                status: "❌ Error",
                error: error.message
            });
        }
    }
});

// ==================== NHL TEAM STANDINGS SYSTEM ====================

// Function to fetch current team standings from NHL API
async function fetchCurrentTeamStandings() {
    try {
        const url = 'https://api-web.nhle.com/v1/standings/now';
        const response = await fetch(url);

        if (!response.ok) {
            console.log('⚠️ Failed to fetch team standings');
            return null;
        }

        const data = await response.json();
        const teams = [];

        // Extract team data from standings
        if (data.standings) {
            data.standings.forEach(team => {
                // Barème de pool d'un club : formule partagée avec le
                // classement et les pages (lib/scoring.js, clubPoolPoints).
                const calculatedPoints = clubPoolPoints(team);

                // Get team name, handling special cases
                let teamFullName = team.teamName?.default || team.teamCommonName?.default;

                // Handle Utah Hockey Club specifically (NHL API might use different naming)
                if (team.teamAbbrev?.default === 'UTA' || teamFullName?.includes('Utah')) {
                    teamFullName = 'Utah Hockey Club';
                }

                teams.push({
                    teamFullName: teamFullName,
                    teamAbbrev: team.teamAbbrev?.default,
                    teamId: team.teamId,
                    gamesPlayed: team.gamesPlayed || 0,
                    wins: team.wins || 0,
                    losses: team.losses || 0,
                    otLosses: team.otLosses || 0,
                    points: calculatedPoints,
                    // Buts pour et contre par match : la force de l'adversaire
                    // dans l'estimation des duels (lib/duelAccueil.js).
                    goalsForPerGame: team.gamesPlayed ? Math.round((team.goalFor || 0) / team.gamesPlayed * 100) / 100 : null,
                    goalsAgainstPerGame: team.gamesPlayed ? Math.round((team.goalAgainst || 0) / team.gamesPlayed * 100) / 100 : null,
                    lastUpdated: new Date().toISOString()
                });
            });
        }

        console.log(`✅ Fetched standings for ${teams.length} teams`);
        return teams;
    } catch (error) {
        console.error('❌ Error fetching team standings:', error.message);
        return null;
    }
}

/**
 * Les fiches des clubs, exactes au match près, et leur inclusion. null si la
 * saison n'est pas commencée (le classement du jour suffit alors : il ne
 * compte rien) ou si la LNH ne donne pas de quoi être exact.
 */
async function releverClubsExactement(teams) {
    const saison = await getStatsSeason();
    if (!saison.hasStarted) return null;

    const journee = datesPool.journeeLocale();
    const depuis = releveSaison.debutFenetre(journee);
    const veille = releveSaison.decalerJour(depuis, -1);
    const ouverture = saison.window && saison.window.regularSeasonStartDate;

    // Avant le premier match, le classement daté est vide — et c'est juste.
    let base = {};
    if (!ouverture || veille >= ouverture) {
        const date = await lireJsonLNH(`https://api-web.nhle.com/v1/standings/${veille}`, `classement du ${veille}`);
        const lignes = (date && date.standings) || [];
        if (!lignes.length) return null;
        for (const t of lignes) {
            const abbrev = t.teamAbbrev && t.teamAbbrev.default;
            if (abbrev) base[abbrev] = { gamesPlayed: t.gamesPlayed, wins: t.wins, losses: t.losses, otLosses: t.otLosses };
        }
    }

    const listes = await Promise.all([depuis, journee].map(j => lireScoreDuJourBrut(j).catch(() => null)));
    if (listes.some(l => !l)) return null;

    const { parClub, inclusion } = releveSaison.releveDesClubs({
        base, matchs: listes.flat(), depuis, saison: saison.seasonId,
        abbrevs: teams.map(t => t.teamAbbrev)
    });

    let ecarts = 0;
    const exactes = teams.map(t => {
        const fiche = parClub[t.teamAbbrev];
        if (!fiche) return t;
        if (fiche.gamesPlayed !== t.gamesPlayed || fiche.wins !== t.wins) ecarts += 1;
        return { ...t, ...fiche, points: clubPoolPoints(fiche) };
    });
    if (ecarts) console.log(`ℹ️ Relevé des clubs : ${ecarts} fiche(s) différente(s) du classement du jour (matchs en cours ou classement en retard)`);
    return { teams: exactes, depuis, inclusion };
}

// Function to update and cache team standings
async function updateTeamStandings() {
    console.log('🔄 Updating team standings...');

    const teams = await fetchCurrentTeamStandings();

    if (!teams || teams.length === 0) {
        console.log('⚠️ No team data fetched');
        return await loadCurrentTeams();
    }

    // Ce que chaque fiche comprend, match par match (lib/releveSaison.js) :
    // le classement DATÉ de l'avant-veille, complet, plus les matchs finis de
    // la fenêtre. Le classement du jour, lui, ne dit pas quels matchs il
    // compte : relevé pendant un match de la côte Ouest, il le comptait ou
    // non selon l'heure, et le direct devinait. Sans réponse de la LNH, on
    // retombe sur l'ancienne règle (matchsComptes).
    const exact = await releverClubsExactement(teams).catch(erreur => {
        console.error('⚠️ Relevé exact des clubs impossible :', erreur.message);
        return null;
    });
    let teamStats;
    if (exact) {
        teamStats = {
            lastUpdated: new Date().toISOString(),
            teams: exact.teams,
            format: releveSaison.FORMAT_RELEVE,
            depuis: exact.depuis,
            inclusion: exact.inclusion
        };
    } else {
        const matchsDuSoir = await lireMatchsBruts().catch(() => null);
        teamStats = {
            lastUpdated: new Date().toISOString(),
            teams: teams,
            ...(matchsDuSoir ? {
                matchsComptes: matchsDuSoir
                    .filter(g => g.gameState === 'FINAL' || g.gameState === 'OFF')
                    .map(g => Number(g.id))
            } : {})
        };
    }

    // Save to database or file
    if (USE_POSTGRES) {
        await db.saveCachedStats('current-teams', teamStats);
    } else {
        fs.writeFileSync(CURRENT_TEAMS_FILE, JSON.stringify(teamStats, null, 2));
    }
    memTeamsCache = teamStats;
    console.log(`✅ Team standings updated successfully! ${teams.length} teams cached.`);

    return teamStats;
}

// Load cached team standings
async function loadCurrentTeams() {
    if (memTeamsCache) return memTeamsCache;
    try {
        if (USE_POSTGRES) {
            const teams = await db.loadCachedStats('current-teams');
            if (teams) return (memTeamsCache = teams);
        } else {
            if (fs.existsSync(CURRENT_TEAMS_FILE)) {
                return (memTeamsCache = JSON.parse(fs.readFileSync(CURRENT_TEAMS_FILE, 'utf-8')));
            }
        }
    } catch (error) {
        console.error('❌ Error loading current teams:', error);
    }

    return {
        lastUpdated: null,
        teams: []
    };
}

// Route to get current team standings
/**
 * Un relevé des clubs d'avant l'inclusion (lib/releveSaison.js), en pleine
 * saison : à refaire. Une tentative au plus toutes les dix minutes — sans la
 * LNH, le relevé retombe sur l'ancien format, et chaque visite relancerait.
 */
let derniereReleveFormatClubs = 0;
async function clubsAReleverAuFormat(stats) {
    if (stats && stats.format === releveSaison.FORMAT_RELEVE) return false;
    if (Date.now() - derniereReleveFormatClubs < 10 * 60 * 1000) return false;
    const saison = await getStatsSeason().catch(() => null);
    if (!saison || !saison.hasStarted) return false;
    derniereReleveFormatClubs = Date.now();
    return true;
}

app.get('/current-teams', async (req, res) => {
    try {
        let stats = await loadCurrentTeams();

        // If no cached stats or cache is older than 24 hours, update
        if (!stats.lastUpdated) {
            console.log('📊 No cached team standings found, fetching fresh data...');
            stats = await updateTeamStandings();
        } else {
            const lastUpdate = new Date(stats.lastUpdated);
            const hoursSinceUpdate = (Date.now() - lastUpdate.getTime()) / (1000 * 60 * 60);

            if (hoursSinceUpdate > 24) {
                console.log('📊 Cached team standings are old, fetching fresh data...');
                stats = await updateTeamStandings();
            } else if (await clubsAReleverAuFormat(stats)) {
                console.log('📊 Team standings in an old snapshot format, recomputing...');
                stats = await updateTeamStandings();
            }
        }

        res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
        if (repondreSiInchange(req, res, etiquetteDe('clubs', stats.lastUpdated, (stats.teams || []).length))) return;
        // L'inclusion ne sert qu'au direct, côté serveur.
        const { inclusion: _inclusion, ...publiques } = stats;
        res.json(publiques);
    } catch (error) {
        console.error('❌ Error in /current-teams route:', error);
        res.status(500).json({ message: 'Error fetching current team standings' });
    }
});

// ============================================================
// LIVE GAMES — real-time scores/periods/events for the home page's
// stories carousel. Same /v1/score/now endpoint the smart-update
// poller already calls internally, just reshaped for the client.
// Short cache only (live data moves fast); any failure returns an
// honest empty list rather than a 500 — the carousel just skips this
// slide type instead of breaking, exactly like "no games today."
// ============================================================
let liveGamesCache = { data: null, brut: null, fetchedAt: 0 };
// Cinq secondes : c'est ce cache qui fixait le gros du retard d'un but sur la
// carte d'accueil (jusqu'à 25 s d'attente avant même que le client redemande).
// Il reste partagé par tous les membres — la LNH n'est donc sollicitée qu'une
// fois par tranche de cinq secondes, quel que soit le nombre de spectateurs.
const LIVE_GAMES_TTL_MS = 5 * 1000;
/** Un relevé en cours : les demandes simultanées l'attendent au lieu d'en lancer un chacune. */
let liveGamesEnVol = null;

/**
 * Le relevé partagé des matchs en cours : { games, generatedAt, lu } — `lu`,
 * l'instant du relevé. null si la LNH n'a pas répondu : c'est à l'appelant de
 * décider (la route renvoie une liste vide honnête, le direct poussé garde ce
 * que les pages affichent).
 *
 * Servi à /live-games et au direct poussé par Socket.IO
 * (services/scoresEnDirect.js), qui en tire une seule fois pour tous.
 */
async function lireMatchsEnDirect() {
    const now = Date.now();
    if (liveGamesCache.data && (now - liveGamesCache.fetchedAt) < LIVE_GAMES_TTL_MS) {
        return { ...liveGamesCache.data, lu: liveGamesCache.fetchedAt };
    }
    if (!liveGamesEnVol) {
        liveGamesEnVol = releverMatchsEnDirect().finally(() => { liveGamesEnVol = null; });
    }
    return liveGamesEnVol;
}

async function releverMatchsEnDirect() {
    const now = Date.now();
    const response = await fetch('https://api-web.nhle.com/v1/score/now', { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const data = await response.json();
    // Un match dit en cours trois heures après sa mise au jeu : sa feuille
    // tranche (voir lireScoreDuJourBrut).
    const allGames = await verifierMatchsFiges(data.games || []);

    const liveGames = allGames
        .filter(g => g.gameState === 'LIVE' || g.gameState === 'CRIT')
        .map(g => {
            // Tous les buts, le plus récent d'abord : la carte d'histoire les
            // fait défiler en carrousel (celui du calendrier, accueil.js).
            // Photo, identifiant et compteurs de saison en plus, pour la même
            // carte de but que le calendrier.
            const recentGoals = (g.goals || []).slice().reverse().map(goal => ({
                team: goal.teamAbbrev,
                scorer: goal.name?.default || '',
                // Le nom complet (« William Nylander ») : `name` est abrégé
                // (« W. Nylander »), et c'est le nom complet que la carte
                // de but du calendrier affiche.
                scorerName: [goal.firstName?.default, goal.lastName?.default].filter(Boolean).join(' ') || null,
                scorerId: goal.playerId || null,
                // `mugshot` dans score/now — le même champ que lit /day-goals.
                headshot: goal.mugshot || goal.headshot || null,
                goalsToDate: goal.goalsToDate ?? null,
                assists: (goal.assists || []).map(a => a.name?.default).filter(Boolean),
                assistsDetail: (goal.assists || []).map(a => ({ name: a.name?.default || '', assistsToDate: a.assistsToDate ?? null })).filter(a => a.name),
                period: goal.periodDescriptor?.number ?? goal.period ?? null,
                periodType: goal.periodDescriptor?.periodType || null,
                timeInPeriod: goal.timeInPeriod || '',
                strength: goal.strength || 'ev',
                awayScore: goal.awayScore,
                homeScore: goal.homeScore
            }));

            return {
                id: g.id,
                state: g.gameState,
                period: g.periodDescriptor?.number ?? g.period ?? null,
                periodType: g.periodDescriptor?.periodType || null,
                clock: g.clock ? {
                    timeRemaining: g.clock.timeRemaining || '',
                    inIntermission: !!g.clock.inIntermission,
                    // De quoi faire avancer l'horloge dans la page entre
                    // deux envois (voir lib/scoresEnDirect.js) : elle ne
                    // repart du serveur qu'aux arrêts et aux reprises.
                    secondsRemaining: Number.isFinite(g.clock.secondsRemaining) ? g.clock.secondsRemaining : null,
                    running: typeof g.clock.running === 'boolean' ? g.clock.running : null
                } : null,
                away: { abbrev: g.awayTeam?.abbrev || '', name: g.awayTeam?.name?.default || '', score: g.awayTeam?.score ?? 0 },
                home: { abbrev: g.homeTeam?.abbrev || '', name: g.homeTeam?.name?.default || '', score: g.homeTeam?.score ?? 0 },
                events: recentGoals
            };
        });

    // Les matchs du jour pas encore commencés : la carte d'avant-match des
    // histoires (heure et clubs), qui devient le tableau indicateur à la mise
    // au jeu. Le direct poussé (scores:*) ne les porte pas : la page les relit
    // ici à chaque reconstruction des diapos.
    const payload = { games: liveGames, upcoming: horaireLNH.matchsAVenir(allGames), generatedAt: new Date().toISOString() };
    // Le relevé brut reste à côté : les points en direct ont besoin de ce
    // que la carte d'accueil n'affiche pas (type de match, heure de début,
    // matchs terminés).
    liveGamesCache = { data: payload, brut: allGames, fetchedAt: now };
    suiviButs.observer(allGames);
    return { ...payload, lu: now };
}

/** Tous les matchs de /v1/score/now, tels quels, du même relevé partagé. null sans réponse. */
async function lireMatchsBruts() {
    const charge = await lireMatchsEnDirect();
    return charge ? (liveGamesCache.brut || []) : null;
}

/**
 * Les matchs bruts d'une journée (/v1/score/{jour}), partagés par le direct
 * des points (les journées qu'un relevé peut encore ignorer), le relevé de la
 * nuit (l'état de chaque match de sa fenêtre), le classement des clubs et
 * /day-goals. Une journée toute officielle se garde une demi-heure ; une
 * journée qui joue encore, trente secondes. Lève si la LNH ne répond pas et
 * qu'aucune copie n'est en main.
 *
 * `/v1/score/{jour}` peut décrocher et resservir une vieille copie (vu le
 * 20 septembre 2026) : un match qu'elle dit encore en cours trois heures après
 * la mise au jeu est revérifié sur sa feuille, la source de match.html. Son
 * état n'est jamais déduit de l'heure.
 */
/**
 * L'heure de chaque but, vue d'ici (lib/recents.js, creerSuiviButs) : Récents
 * fait remonter le match d'un but en tête du fil, « il y a 10 secondes ».
 * Nourri par les deux lectures de pointage ci-dessous, sans appel de plus.
 */
const suiviButs = require('./lib/recents.js').creerSuiviButs();
const scoreDuJourCache = new Map(); // jour → { games, lu }
const scoreDuJourEnVol = new Map(); // jour → Promise
const SCORE_JOUR_CHAUD_MS = 30 * 1000;
const SCORE_JOUR_FROID_MS = 30 * 60 * 1000;

async function lireScoreDuJourBrut(jour) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(jour))) return null;
    const connu = scoreDuJourCache.get(jour);
    if (connu) {
        const officielle = connu.games.length
            ? connu.games.every(g => g.gameState === 'OFF' || g.gameState === 'PPD')
            : jour < datesPool.journeeLocale();
        if (Date.now() - connu.lu < (officielle ? SCORE_JOUR_FROID_MS : SCORE_JOUR_CHAUD_MS)) return connu.games;
    }
    if (scoreDuJourEnVol.has(jour)) return scoreDuJourEnVol.get(jour);

    const requete = (async () => {
        try {
            const reponse = await fetch(`https://api-web.nhle.com/v1/score/${jour}`, { signal: AbortSignal.timeout(8000) });
            if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
            const brut = await reponse.json();
            const games = await verifierMatchsFiges(brut.games || []);
            suiviButs.observer(games);
            scoreDuJourCache.delete(jour);
            scoreDuJourCache.set(jour, { games, lu: Date.now() });
            while (scoreDuJourCache.size > 12) scoreDuJourCache.delete(scoreDuJourCache.keys().next().value);
            return games;
        } catch (erreur) {
            if (connu) return connu.games;
            throw erreur;
        }
    })().finally(() => scoreDuJourEnVol.delete(jour));
    scoreDuJourEnVol.set(jour, requete);
    return requete;
}

/** Les matchs dits en cours depuis trop longtemps, avancés d'après leur feuille. */
async function verifierMatchsFiges(games) {
    const aVerifier = horaireLNH.brutsAVerifier(games, Date.now());
    if (!aVerifier.length) return games;
    const feuilles = new Map();
    await Promise.all(aVerifier.map(async id => {
        try { feuilles.set(id, await feuillesDeMatch.lire(id)); } catch { /* la copie reste telle quelle */ }
    }));
    return games.map(g => horaireLNH.avancerMatchBrut(g, feuilles.get(Number(g.id))));
}

app.get('/live-games', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const charge = await lireMatchsEnDirect();
        if (!charge) return res.json({ games: [], upcoming: [], generatedAt: new Date().toISOString() });
        const { lu, ...payload } = charge;
        res.json(payload);
    } catch (error) {
        console.error('❌ Error fetching live games:', error.message);
        res.json({ games: [], upcoming: [], generatedAt: new Date().toISOString() });
    }
});

// Le même relevé, poussé aux pages qui suivent le direct au lieu de sonder.
const scoresEnDirect = creerScoresEnDirect({ io, lire: lireMatchsEnDirect });
io.on('connection', (socket) => scoresEnDirect.brancher(socket));

// ============================================================
// POINTS EN DIRECT — ce que les matchs du soir ajoutent aux totaux de pool
// avant le relevé de minuit : un but, une aide, la victoire d'un gardien ou
// d'un club. Poussé aux pages de classement (salle `points`), et servi à
// /live-points pour une page sans socket. Aucune lecture de la base : les
// totaux sont ceux en mémoire (voir services/pointsEnDirect.js).
// ============================================================

// Les feuilles brutes du soir, partagées par le direct des points et
// /tonight-boxscores : une feuille lue pour l'un sert à l'autre.
const feuillesBrutes = creerFeuillesBrutes();

const pointsEnDirect = creerPointsEnDirect({
    io,
    lireMatchs: lireMatchsBruts,
    // La veille surtout : son dernier match finit après minuit, et /score/now
    // n'en dit plus rien une fois passé au jour suivant.
    lireMatchsDuJour: lireScoreDuJourBrut,
    aujourdhui: () => datesPool.journeeLocale(),
    // Le service ne relit une feuille que quand le pointage bouge : il la veut
    // fraîche. Cinq secondes laissent servir celle que /tonight-boxscores
    // vient de lire.
    lireFeuille: (id) => feuillesBrutes.lire(id, { ageMaxMs: 5000 }),
    lireReleves: () => ({
        stats: memStatsCache && memStatsCache.players.length ? memStatsCache : null,
        clubs: memTeamsCache
    })
});
io.on('connection', (socket) => pointsEnDirect.brancher(socket));

/**
 * Les points de pool des clubs de la LNH sur une période, pour le cumulatif
 * (colonnes 24 h / 7 j / 30 j, temple de la renommée) — la même règle que le
 * Total : 2 par victoire, 1 par défaite en prolongation. Le calendrier de
 * chaque club (gardé une demi-heure) pour les matchs passés ; le direct pour
 * ceux qu'il suit, plus frais. Aucune lecture de la base.
 *
 * `clubs` : les noms complets, tels que les effectifs de pool les portent.
 * null si le calendrier d'un club manque : on ne prétend pas savoir.
 */
const CALENDRIER_CLUB_MS = 30 * 60 * 1000;
/**
 * Un calendrier de club par clé `${abrév.}|${saison}`. Le cache expirait pour
 * tous les clubs en même temps, et chaque appelant du moment les relisait
 * tous à la fois : une salve de vingt à quarante appels qui faisait limiter
 * notre adresse (429) — et refuser l'horaire de la page Scores avec. La
 * lecture est maintenant partagée, quatre clubs à la fois au plus, et un
 * club refusé n'est pas redemandé avant une minute (lib/gardeLNH.js).
 */
const gardeCalendriersClubs = gardeLNH.creerGarde({ dureeMs: CALENDRIER_CLUB_MS });
const fileCalendriersClubs = gardeLNH.creerFile(4);

function calendrierDuClub(abbrev, saison) {
    return gardeCalendriersClubs.lire(`${abbrev}|${saison}`,
        () => fileCalendriersClubs(() => lireCalendrierDuClub(abbrev, saison)));
}

/** Les matchs de saison régulière d'un club, de la LNH ; null si elle refuse. */
async function lireCalendrierDuClub(abbrev, saison) {
    const brut = await lireJsonLNH(`https://api-web.nhle.com/v1/club-schedule-season/${abbrev}/${saison}`,
        `calendrier de ${abbrev}`).catch(() => null);
    if (!brut || !Array.isArray(brut.games)) return null;
    // Seulement ce que le pointage lit : la saison régulière, en bref.
    return brut.games.filter(g => Number(g.gameType) === 2).map(g => ({
        id: g.id, season: g.season, gameType: g.gameType, gameDate: g.gameDate, gameState: g.gameState,
        awayTeam: { abbrev: g.awayTeam?.abbrev, score: g.awayTeam?.score },
        homeTeam: { abbrev: g.homeTeam?.abbrev, score: g.homeTeam?.score },
        ...(g.gameOutcome ? { gameOutcome: { lastPeriodType: g.gameOutcome.lastPeriodType } } : {}),
        ...(g.periodDescriptor ? { periodDescriptor: { periodType: g.periodDescriptor.periodType } } : {})
    }));
}

async function resultatsClubsLNH({ clubs, debut, fin, saison, direct = null }) {
    const fiches = (await loadCurrentTeams()).teams || [];
    const abbrevDe = new Map(fiches.map(t => [t.teamFullName, t.teamAbbrev]));
    const paires = (clubs || [])
        .map(nom => [nom, abbrevDe.get(nom) || getTeamAbbreviationFromName(nom)])
        .filter(([, abbrev]) => abbrev);
    if (!paires.length) return {};
    const frais = direct || await pointsEnDirect.lireParMatch().catch(() => []);
    const abbrevs = [...new Set(paires.map(([, abbrev]) => abbrev))];
    const calendriers = await Promise.all(abbrevs.map(abbrev => calendrierDuClub(abbrev, saison)));
    if (calendriers.some(c => !c)) return null;
    const parAbbrev = releveSaison.pointsDesClubs({ matchs: calendriers.flat(), direct: frais, abbrevs, debut, fin, saison });
    return Object.fromEntries(paires.map(([nom, abbrev]) => [nom, parAbbrev[abbrev]]));
}

app.get('/live-points', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const vide = () => ({ joueurs: {}, clubs: {}, generatedAt: new Date().toISOString() });
    try {
        const charge = (await pointsEnDirect.lire()) || vide();
        // Une page de Duels sans socket : les FPts du tête-à-tête aussi.
        if (req.query.duels) return res.json({ ...charge, duels: await pointsEnDirect.lireDuels() });
        res.json(charge);
    } catch (error) {
        console.error('❌ Error computing live points:', error.message);
        res.json(vide());
    }
});

/**
 * La soirée des joueurs et clubs demandés, pour la fiche d'équipe du
 * classement : son match du jour (en jeu, plus tard), les matchs commencés
 * que les relevés ne comptent pas encore (colonne PJ) et les points de sa
 * dernière soirée (la pastille à côté des PPts), plus `bascule` : la mise au
 * jeu du premier match du jour tant qu'aucun n'est commencé. Voir
 * soireesDuJour (lib/pointsEnDirect.js).
 *
 * Tiré du même calcul que /live-points : aucun appel de plus à la LNH. La
 * page ne demande que les lignes qu'elle affiche (une équipe de pool).
 *
 *   ?joueurs=8478402,8477934&clubs=EDM,TOR
 */
app.get('/live-roster', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const liste = (valeur, motif, max) => [...new Set(String(valeur || '').split(','))]
        .map(v => v.trim()).filter(v => motif.test(v)).slice(0, max);
    const ids = liste(req.query.joueurs, /^\d{1,10}$/, 80);
    const abbrevs = liste(String(req.query.clubs || '').toUpperCase(), /^[A-Z]{2,3}$/, 40);
    const vide = { jour: datesPool.journeeLocale(), joueurs: {}, clubs: {}, generatedAt: new Date().toISOString() };
    try {
        const soirees = await pointsEnDirect.lireSoirees();
        const garder = (table, cles) => Object.fromEntries(cles.filter(c => table[c]).map(c => [c, table[c]]));
        res.json({
            ...vide, joueurs: garder(soirees.joueurs, ids), clubs: garder(soirees.clubs, abbrevs),
            ...(soirees.bascule ? { bascule: soirees.bascule } : {})
        });
    } catch (error) {
        console.error('❌ Error computing live roster:', error.message);
        res.json(vide);
    }
});

// ============================================================
// SAISON EN COURS — numéro (20262027), phase, dates d'ouverture et de
// clôture de la saison régulière. Le classement s'en sert pour ne rien
// afficher d'autre que des zéros avant le premier match : sans ça, un pool
// repêché en septembre ouvrait sur les totaux de l'an passé. Voir
// lib/season.js ; les dates viennent du même calendrier LNH que /schedule.
// ============================================================
app.get('/season-window', async (req, res) => {
    try {
        const fenetreSaison = await getSeasonWindow();
        res.json({
            ...fenetreSaison,
            phase: seasonPhase(fenetreSaison),
            hasStarted: seasonHasStarted(fenetreSaison)
        });
    } catch (error) {
        console.error('❌ Error resolving season window:', error.message);
        res.status(500).json({ message: 'Error resolving season window' });
    }
});

// ============================================================
// SEASON SCHEDULE — powers the homepage's full-season calendar. Proxies
// NHL's own /v1/schedule/{date}, which returns a 7-day "gameWeek" window
// containing that date plus nextStartDate/previousStartDate. The frontend
// just keeps paging with those two dates to browse the whole season instead
// of being stuck on one hardcoded week.
// Cached per requested date: short TTL near "today" (scores move), long TTL
// further out (finished scores and the future schedule barely change).
// ============================================================
const SCHEDULE_NEAR_TTL_MS = 60 * 1000;
const SCHEDULE_FAR_TTL_MS = 12 * 60 * 60 * 1000;
/** Après un refus de la LNH, l'horaire n'est pas redemandé avant ce délai. */
const SCHEDULE_REPIT_MS = 15 * 1000;

const HORAIRE_VIDE = {
    days: [], nextStartDate: null, previousStartDate: null,
    preSeasonStartDate: null, regularSeasonStartDate: null, regularSeasonEndDate: null
};

/**
 * La semaine d'horaire autour d'une date, mise en cache par date demandée.
 *
 * Sortie de la route parce que `/day-goals/:date` s'en sert aussi : c'est
 * l'horaire — et non la feuille du jour — qui dit quels matchs ont commencé
 * et sur quelle marque. Les deux routes partagent ainsi le même cache, et une
 * journée déjà affichée au calendrier ne coûte pas un appel de plus.
 *
 * Un refus de la LNH (limite 429, panne) ne rend plus une semaine vide : la
 * dernière copie sert, même périmée — la page Scores affichait sinon « Le
 * calendrier de la LNH est indisponible » par-dessus des matchs qu'elle
 * montrait la minute d'avant. Vide seulement si la semaine n'a jamais été lue.
 */
const gardeHoraire = gardeLNH.creerGarde({
    // « Proche » se mesure en journées du pool (lue en UTC, la journée en
    // cours passait au lendemain dès 20 h à l'Est), et sur toute la SEMAINE
    // rendue, pas sur la date demandée : calendrier.html demande toujours le
    // lundi, et dès le mercredi la semaine en cours passait dans le cache de
    // douze heures — un match lu en direct y restait « En direct » le
    // lendemain (voir lib/horaire.js).
    dureeMs: (horaire, date) => horaireLNH.dureeGardeHoraire(horaire, {
        aujourdhui: datesPool.journeeLocale(), demande: date,
        courtMs: SCHEDULE_NEAR_TTL_MS, longMs: SCHEDULE_FAR_TTL_MS
    }),
    repitMs: SCHEDULE_REPIT_MS
});

async function chargerHoraireLNH(date) {
    return (await gardeHoraire.lire(date, () => lireHoraireLNH(date))) || HORAIRE_VIDE;
}

/** La semaine telle que la LNH la donne, relancée une fois si elle limite ; null si refusée. */
async function lireHoraireLNH(date) {
    const { status, data: raw } = await ficheCarriere.lireAvecRelance(`https://api-web.nhle.com/v1/schedule/${date}`);
    if (!raw) {
        console.warn(`⚠️ Horaire LNH du ${date} refusé (${status || 'injoignable'}) — la dernière copie sert`);
        return null;
    }

    const days = (raw.gameWeek || []).map(day => ({
        date: day.date,
        dayAbbrev: day.dayAbbrev,
        games: (day.games || []).map(g => ({
            id: g.id,
            state: g.gameState,
            startTimeUTC: g.startTimeUTC,
            period: g.periodDescriptor?.number ?? null,
            periodType: g.periodDescriptor?.periodType || null,
            clock: g.clock ? { timeRemaining: g.clock.timeRemaining || '', inIntermission: !!g.clock.inIntermission } : null,
            away: { abbrev: g.awayTeam?.abbrev || '', score: g.awayTeam?.score ?? null },
            home: { abbrev: g.homeTeam?.abbrev || '', score: g.homeTeam?.score ?? null }
        }))
    }));

    const payload = {
        days,
        nextStartDate: raw.nextStartDate || null,
        previousStartDate: raw.previousStartDate || null,
        preSeasonStartDate: raw.preSeasonStartDate || null,
        regularSeasonStartDate: raw.regularSeasonStartDate || null,
        regularSeasonEndDate: raw.regularSeasonEndDate || null
    };
    return payload;
}

/**
 * L'horaire, chaque match à l'état que lui donne la source la plus fraîche :
 * /score/now (le relevé partagé du direct) d'abord, puis, pour un match encore
 * dit en cours que /score/now ne vouche pas — ou depuis plus de trois heures —,
 * sa feuille de match, celle que match.html affiche. Un état n'avance que ;
 * la fin d'un match ne se déduit jamais de l'heure.
 */
async function horaireAJour(horaire) {
    if (!horaire || !Array.isArray(horaire.days) || !horaire.days.length) return horaire;
    const frais = new Map();
    for (const g of (await lireMatchsBruts().catch(() => null)) || []) {
        const etat = horaireLNH.etatDeScore(g);
        if (etat) frais.set(etat.id, etat);
    }
    let fusion = horaireLNH.fusionnerHoraire(horaire, frais);
    const aVerifier = horaireLNH.matchsAVerifier(fusion, { connus: new Set(frais.keys()), maintenant: Date.now() });
    if (aVerifier.length) {
        const feuilles = new Map();
        await Promise.all(aVerifier.slice(0, 16).map(async id => {
            try {
                const etat = horaireLNH.etatDeFeuille(await feuillesDeMatch.lire(id));
                if (etat) feuilles.set(id, etat);
            } catch { /* le match garde l'état qu'on lui connaît */ }
        }));
        fusion = horaireLNH.fusionnerHoraire(fusion, feuilles);
    }
    return fusion;
}

app.get('/schedule/:date', async (req, res) => {
    const { date } = req.params;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ message: 'Invalid date, expected YYYY-MM-DD' });
    }

    try {
        res.json(await horaireAJour(await chargerHoraireLNH(date)));
    } catch (error) {
        console.error('❌ Error fetching schedule:', error.message);
        res.json(HORAIRE_VIDE);
    }
});

// ============================================================
// BUTS D'UNE JOURNÉE — qui a marqué, quand, et avec l'aide de qui.
//
// `/schedule/:date` rend une semaine, mais la LNH n'y met aucun but : la
// feuille de pointage vit dans `/v1/score/{date}`. Une seule requête couvre
// tous les matchs d'une journée — les cartes du calendrier en affichent
// jusqu'à quatorze côte à côte, et autant d'appels à `gamecenter` par carte
// tiendrait la page ouverte sur la LNH pendant tout le rendu.
//
// SAUF QUE `/v1/score/{date}` DÉCROCHE. Vu le 20 septembre 2026 : son
// origine répondait 500 et le cache de la LNH resservait la copie du matin —
// sept matchs « à venir », aucun but — pendant que `/v1/schedule` donnait
// déjà NYI 1 - NJD 2 final. La carte montrait alors un pointage sans ses
// buteurs. L'horaire tranche : un match commencé dont la marque n'est pas
// 0-0 A des buts, quoi qu'en dise la feuille du jour, et on va les lire un
// par un sur `gamecenter` — POUR CEUX-LÀ SEULEMENT. Une journée où la LNH
// répond bien n'en paie aucun.
//
// Les buts sortent d'ici DANS L'ORDRE OÙ LA LNH LES DONNE, du premier au
// dernier. C'est le client qui retourne la liste pour un match en cours :
// l'ordre est une question d'affichage, et deux dispositions qui liraient
// deux ordres différents du serveur finiraient par diverger.
// ============================================================
const dayGoalsCache = new Map(); // date -> { data, fetchedAt, chaud }
const DAY_GOALS_HOT_TTL_MS = 30 * 1000;
const DAY_GOALS_COLD_TTL_MS = 6 * 60 * 60 * 1000;
const MATCH_COMMENCE = ['LIVE', 'CRIT', 'FINAL', 'OFF'];

/** La marque d'un match d'horaire, zéro tant que rien n'est inscrit. */
function marqueTotale(partie) {
    return (partie.away?.score ?? 0) + (partie.home?.score ?? 0);
}

/**
 * Les buts d'UN match, lus sur sa propre feuille de pointage.
 *
 * Le repli de `/day-goals` quand la feuille du jour est muette. `landing`
 * range les buts par période, d'où l'aplatissement ; la période vient de
 * l'en-tête du groupe, que le but ne répète pas. Deux champs n'y portent pas
 * le même nom que dans `/v1/score` — `headshot` pour `mugshot`, un objet
 * `{ default }` pour `teamAbbrev` — et les deux lectures sont gardées : ce
 * qui sort d'ici doit être indistinguable de l'autre chemin, la carte du
 * client ne sait pas lequel l'a servie.
 */
async function butsDuMatchLNH(gameId) {
    const reponse = await fetch(`https://api-web.nhle.com/v1/gamecenter/${gameId}/landing`);
    if (!reponse.ok) return [];
    const partie = await reponse.json();

    const buts = [];
    for (const periode of partie.summary?.scoring || []) {
        for (const b of periode.goals || []) {
            buts.push({
                playerId: b.playerId,
                name: [b.firstName?.default, b.lastName?.default].filter(Boolean).join(' ')
                    || b.name?.default || '',
                goalsToDate: b.goalsToDate ?? null,
                headshot: b.headshot || b.mugshot || '',
                teamAbbrev: b.teamAbbrev?.default || b.teamAbbrev || '',
                period: periode.periodDescriptor?.number ?? null,
                periodType: periode.periodDescriptor?.periodType || 'REG',
                timeInPeriod: b.timeInPeriod || '',
                awayScore: b.awayScore ?? null,
                homeScore: b.homeScore ?? null,
                assists: (b.assists || []).map(a => ({
                    playerId: a.playerId,
                    name: a.name?.default || '',
                    assistsToDate: a.assistsToDate ?? null
                }))
            });
        }
    }
    return buts;
}

app.get('/day-goals/:date', async (req, res) => {
    const { date } = req.params;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ message: 'Invalid date, expected YYYY-MM-DD' });
    }

    const vide = { date, games: {}, live: {} };
    try {
        // « Chaud » : un match en cours, ou simplement la journée du jour —
        // sinon la première lecture d'un soir où rien n'a encore commencé
        // figerait une feuille vide pour six heures, jusqu'après la dernière
        // sirène.
        const cached = dayGoalsCache.get(date);
        if (cached) {
            const ttl = cached.chaud ? DAY_GOALS_HOT_TTL_MS : DAY_GOALS_COLD_TTL_MS;
            if ((Date.now() - cached.fetchedAt) < ttl) return res.json(cached.data);
        }

        // Une feuille du jour en panne ne vaut pas mieux qu'une feuille vide :
        // dans les deux cas l'horaire, plus bas, reprend la main. C'est pour
        // ça qu'un échec ne sort plus d'ici les mains vides.
        // Lue par le relevé partagé (lireScoreDuJourBrut) : le direct des
        // points et le relevé de la nuit lisent la même copie.
        let brut = null;
        try {
            brut = { games: await lireScoreDuJourBrut(date) };
        } catch (erreur) {
            console.warn('⚠️  Feuille du jour indisponible:', erreur.message);
        }

        const games = {};
        const live = {};
        let enCours = false;
        for (const partie of brut?.games || []) {
            if (partie.gameState === 'LIVE' || partie.gameState === 'CRIT') enCours = true;

            // L'ÉTAT DU MATCH, et pas seulement ses buts.
            //
            // `/v1/schedule` ne porte AUCUNE horloge — vérifié le 20 septembre
            // 2026 sur un match en cours : ni `clock`, ni temps restant. La
            // feuille du jour, elle, en a une complète. Le calendrier tenait
            // donc son pointage d'un flux et ne pouvait pas afficher de
            // chronomètre ; il lisait `game.clock` sur l'horaire, toujours
            // indéfini. Tout ce que le client doit rafraîchir pendant qu'un
            // match joue sort maintenant d'ici, d'une seule requête qu'il
            // demande déjà toutes les trente secondes pour les buts.
            live[partie.id] = {
                state: partie.gameState,
                period: partie.periodDescriptor?.number ?? partie.period ?? null,
                periodType: partie.periodDescriptor?.periodType || 'REG',
                // `secondsRemaining` est ce qui fait avancer l'horloge entre
                // deux requêtes ; `running` dit si elle doit avancer du tout —
                // un arrêt de jeu fige le temps, et une horloge qui descendrait
                // quand même mentirait de plusieurs secondes à la reprise.
                clock: partie.clock ? {
                    timeRemaining: partie.clock.timeRemaining || '',
                    secondsRemaining: partie.clock.secondsRemaining ?? null,
                    running: !!partie.clock.running,
                    inIntermission: !!partie.clock.inIntermission
                } : null,
                away: partie.awayTeam?.score ?? null,
                home: partie.homeTeam?.score ?? null
            };

            const buts = partie.goals || [];
            if (!buts.length) continue;
            games[partie.id] = buts.map(b => ({
                playerId: b.playerId,
                name: [b.firstName?.default, b.lastName?.default].filter(Boolean).join(' ')
                    || b.name?.default || '',
                // Son compte de buts de la saison APRÈS celui-ci. Lus de
                // gauche à droite sur un match terminé, ces nombres racontent
                // la saison du joueur autant que la soirée.
                goalsToDate: b.goalsToDate ?? null,
                headshot: b.mugshot || '',
                teamAbbrev: b.teamAbbrev || '',
                period: b.periodDescriptor?.number ?? b.period ?? null,
                periodType: b.periodDescriptor?.periodType || 'REG',
                timeInPeriod: b.timeInPeriod || '',
                // Le pointage TEL QU'IL ÉTAIT après ce but, pas celui du match.
                // C'est ce qui fait défiler la marque avec le carrousel.
                awayScore: b.awayScore ?? null,
                homeScore: b.homeScore ?? null,
                assists: (b.assists || []).map(a => ({
                    playerId: a.playerId,
                    name: a.name?.default || '',
                    assistsToDate: a.assistsToDate ?? null
                }))
            }));
        }

        // Le rattrapage. L'horaire dit qui a commencé et sur quelle marque ;
        // un match marqué reparti d'ici sans un seul but est un trou, pas un
        // match sans but, et un 0-0 n'envoie personne lire une feuille vide.
        // `manquants` reste vide les soirs où la LNH répond bien.
        const horaire = await chargerHoraireLNH(date).then(horaireAJour).catch(() => HORAIRE_VIDE);
        const duJour = (horaire.days || []).find(j => j.date === date);
        const parties = duJour?.games || [];

        // L'état de chaque match, le plus avancé des deux flux : la feuille
        // du jour peut décrocher et resservir une vieille copie, et l'horaire
        // est recoupé avec /score/now et la feuille de match (horaireAJour).
        // Une carte ne reste plus « En direct » sur un match que sa feuille
        // dit terminé.
        for (const g of parties) {
            if (!MATCH_COMMENCE.includes(g.state)) continue;
            const connu = live[g.id];
            if (connu && horaireLNH.rangEtat(connu.state) >= horaireLNH.rangEtat(g.state)) continue;
            live[g.id] = {
                state: g.state,
                period: g.period ?? connu?.period ?? null,
                periodType: g.periodType || connu?.periodType || 'REG',
                clock: g.state === 'LIVE' || g.state === 'CRIT' ? (connu?.clock || null) : null,
                away: g.away?.score ?? connu?.away ?? null,
                home: g.home?.score ?? connu?.home ?? null
            };
        }
        enCours = Object.values(live).some(e => e.state === 'LIVE' || e.state === 'CRIT');

        const manquants = parties.filter(g => MATCH_COMMENCE.includes(g.state)
            && marqueTotale(g) > 0 && !(games[g.id] || []).length);

        // Un trou qui survit au rattrapage garde la journée « chaude » : mieux
        // vaut redemander dans trente secondes que figer six heures une
        // feuille qu'on sait incomplète.
        let incomplet = false;
        if (manquants.length) {
            const feuilles = await Promise.all(manquants.map(g =>
                butsDuMatchLNH(g.id).catch(() => [])));
            feuilles.forEach((buts, i) => {
                if (buts.length) games[manquants[i].id] = buts;
                else incomplet = true;
            });
        }

        const payload = { date, games, live };
        dayGoalsCache.set(date, {
            data: payload,
            fetchedAt: Date.now(),
            chaud: enCours || incomplet || date === datesPool.journeeLocale()
        });
        res.json(payload);
    } catch (error) {
        console.error('❌ Error fetching day goals:', error.message);
        res.json(vide);
    }
});

// ============================================================
// APERÇU D'UNE JOURNÉE — sur la carte d'un match à venir du calendrier : la
// fiche des deux clubs et leurs meneurs de la saison (buts, aides,
// victoires), ceux que la LNH affiche sur sa propre page des pointages. Même
// relevé que /day-goals (lireScoreDuJourBrut) : une journée déjà lue ne coûte
// aucun appel de plus. Aucune lecture de la base. Voir lib/apercuMatchs.js.
// ============================================================
app.get('/day-preview/:date', async (req, res) => {
    const { date } = req.params;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ message: 'Invalid date, expected YYYY-MM-DD' });
    }
    try {
        const games = await lireScoreDuJourBrut(date);
        // Ne change qu'à la fin d'un match : cinq minutes dans le navigateur.
        res.set('Cache-Control', 'private, max-age=300');
        res.json({ date, games: apercuDeScore(games) });
    } catch (error) {
        // Un échec n'est pas une journée sans meneurs : la page redemande.
        console.error('❌ Error fetching day preview:', error.message);
        res.set('Cache-Control', 'no-store');
        res.status(502).json({ date, games: {} });
    }
});

// ============================================================
// FORME DES CLUBS — sous un match à venir du calendrier : le meilleur buteur
// et le meilleur pointeur de chaque club à ses cinq derniers matchs, et la
// ligne de nos joueurs sur ces mêmes matchs. Tiré des feuilles de match de la
// LNH, qui couvrent tout l'effectif (voir lib/formeClub.js et
// services/formeClubs.js).
//
//   ?clubs=MTL,TOR&joueurs=8481540,8479318
// ============================================================
let nomsLNHParId = { cle: null, noms: new Map() };

/** « Cole Caufield » plutôt que « C. Caufield » : la feuille n'a que l'initiale. */
function nomCompletLNH(id) {
    const cle = `${memStatsCache.lastUpdated}|${(memStatsCache.players || []).length}`;
    if (nomsLNHParId.cle !== cle) {
        nomsLNHParId = { cle, noms: new Map((memStatsCache.players || []).map(p => [Number(p.playerId), p.playerName])) };
    }
    return nomsLNHParId.noms.get(Number(id)) || null;
}

const formeClubs = creerFormeClubs({
    calendrierDuClub,
    lireFeuille: (id) => lireJsonLNH(`https://api-web.nhle.com/v1/gamecenter/${id}/boxscore`, `feuille ${id}`),
    saison: () => currentSeasonId(),
    nomComplet: nomCompletLNH
});

app.get('/team-form', async (req, res) => {
    const liste = (valeur, motif, max) => [...new Set(String(valeur || '').split(','))]
        .map(v => v.trim()).filter(v => motif.test(v)).slice(0, max);
    const clubs = liste(String(req.query.clubs || '').toUpperCase(), /^[A-Z]{2,3}$/, 32);
    const joueurs = liste(req.query.joueurs, /^\d{1,10}$/, 80);
    try {
        // Ne change qu'à la fin d'un match : cinq minutes dans le navigateur.
        res.set('Cache-Control', 'private, max-age=300');
        res.json(await formeClubs.lire({ clubs, joueurs }));
    } catch (error) {
        console.error('❌ Error computing team form:', error.message);
        res.set('Cache-Control', 'no-store');
        res.json({ clubs: {}, joueurs: {} });
    }
});

// ============================================================
// TONIGHT BOXSCORES — real per-player stat lines for every game that has
// started today, live or final. Deliberately reads NHL's boxscore endpoint
// directly rather than player_game_logs: that table is only written once a
// game goes FINAL (see checkAndUpdateFinishedGames's 15-min poll below), so
// it can't reflect a game still in progress. Boxscore has the current line
// either way. Each line carries both scores, computed here so the client
// never re-derives scoring math itself: pointsTonight (cumulative pools —
// goals + assists, goalie W/SO/OTL at the final horn, the same numbers the
// live standings add) and fantasyPointsTonight (head-to-head FANTASY_SCORING).
// Game states come from the shared /score/now snapshot (lireMatchsBruts), the
// one /live-games and the live points read.
//
// Les feuilles viennent du cache partagé avec le direct des points
// (feuillesBrutes), à l'âge que tolère l'état du match : un match en jeu se
// relit toutes les 20 s, un match officiel toutes les demi-heures. Avant, les
// feuilles de TOUS les matchs commencés étaient relues toutes les 25 s, même
// celles de matchs finis depuis des heures. La réponse se recalcule dès
// qu'une feuille, un état, un pointage ou une horloge change — un but que le
// direct des points vient de lire se voit donc ici à la requête suivante.
// ============================================================
//
// ?jour=hier : la soirée de la veille, dans la même forme. Le matin, une fois
// que /v1/score/now est passé au jour nouveau, l'accueil y lit ce que les
// joueurs ont fait hier. La base n'est pas touchée.
const tonightBoxscoresCache = { soir: { data: null, cle: null }, hier: { data: null, cle: null } };

app.get('/tonight-boxscores', async (req, res) => {
    try {
        const hier = req.query.jour === 'hier';
        const cache = hier ? tonightBoxscoresCache.hier : tonightBoxscoresCache.soir;
        const bruts = await (hier
            ? lireScoreDuJourBrut(datesPool.ajouterJours(datesPool.journeeLocale(), -1))
            : lireMatchsBruts()).catch(() => null);
        if (!bruts) return res.json({ players: [], games: [], generatedAt: new Date().toISOString() });
        const startedGames = bruts.filter(g =>
            ['LIVE', 'CRIT', 'FINAL', 'OFF'].includes(g.gameState));

        const boxscores = await Promise.all(startedGames.map(g =>
            feuillesBrutes.lire(g.id, { ageMaxMs: ageTolere(g.gameState) }).catch(() => null)));

        const cle = [memStatsCache.lastUpdated, memStatsCache.players.length, ...startedGames.map(g => [
            g.id, g.gameState, g.awayTeam?.score, g.homeTeam?.score, g.periodDescriptor?.number,
            g.clock?.timeRemaining, g.clock?.inIntermission, feuillesBrutes.luLe(g.id)
        ].join(':'))].join('|');
        if (cache.data && cache.cle === cle) return res.json(cache.data);

        // Les effectifs de pool portent le nom complet (« Connor McDavid ») ;
        // la feuille de match, l'initiale (« C. McDavid »). Comparées telles
        // quelles, aucune ligne du soir ne retrouvait son joueur de pool :
        // « Mes joueurs ce soir » et « Total ce soir » restaient vides. Le
        // relevé en mémoire fait le lien par numéro de joueur.
        const nomsComplets = new Map((memStatsCache.players || []).map(p => [Number(p.playerId), p.playerName]));
        const nomDe = p => nomsComplets.get(Number(p.playerId)) || p.name?.default || '';

        // Une ligne par joueur et par match, avec les deux pointages : les
        // vrais points du cumulatif (pointsTonight) et les points fantasy du
        // tête-à-tête (fantasyPointsTonight). Voir lignesDuSoir.
        const feuilles = new Map();
        boxscores.forEach((box, i) => { if (box) feuilles.set(Number(startedGames[i].id), box); });
        const players = lignesDuSoir({ matchs: startedGames, feuilles, nomDe });

        const games = startedGames.map(g => ({
            id: g.id,
            state: g.gameState,
            period: g.periodDescriptor?.number ?? null,
            periodType: g.periodDescriptor?.periodType || null,
            clock: g.clock ? { timeRemaining: g.clock.timeRemaining || '', inIntermission: !!g.clock.inIntermission } : null,
            away: { abbrev: g.awayTeam?.abbrev || '', score: g.awayTeam?.score ?? 0 },
            home: { abbrev: g.homeTeam?.abbrev || '', score: g.homeTeam?.score ?? 0 }
        }));

        const payload = { players, games, generatedAt: new Date().toISOString() };
        cache.data = payload;
        cache.cle = cle;
        res.json(payload);
    } catch (error) {
        console.error('❌ Error fetching tonight boxscores:', error.message);
        res.json({ players: [], games: [], generatedAt: new Date().toISOString() });
    }
});

// ============================================================
// FEUILLE DE MATCH — tout un match pour match.html : la ligne de chaque
// joueur, le pointage et les tirs par période, les statistiques d'équipe,
// les buts, les pénalités, les trois étoiles et les duels de la saison.
// Trois réponses de la LNH fondues en une (voir lib/boxscore.js), mises en
// cache selon l'état du match (services/feuilleMatch.js).
// ============================================================
const feuillesDeMatch = creerFeuillesDeMatch();

app.get('/game/:gameId/boxscore', async (req, res) => {
    try {
        const feuille = await feuillesDeMatch.lire(req.params.gameId);
        res.set('Cache-Control', 'no-store');
        res.json(feuille);
    } catch (error) {
        if (error instanceof MatchIntrouvable) {
            return res.status(404).json({ message: 'Match introuvable' });
        }
        console.error('❌ Error fetching game boxscore:', error.message);
        res.status(502).json({ message: 'La LNH ne répond pas pour le moment' });
    }
});

// ============================================================
// ALIGNEMENT D'UN CLUB — l'onglet « Alignements » de stats.html : trios,
// paires, gardiens, unités spéciales et blessés. Les trios viennent de Daily
// Faceoff (la LNH n'en publie pas), le numéro, la photo et les statistiques
// de la LNH ; voir lib/alignement.js et services/alignement.js. Sans trios,
// la réponse porte l'effectif officiel par position.
// ============================================================
const alignements = creerAlignements({
    db: USE_POSTGRES ? db : null,
    saison: () => getStatsSeason()
});

app.get('/team-lineup/:team', async (req, res) => {
    try {
        const alignement = await alignements.lire(req.params.team);
        res.set('Cache-Control', 'no-store');
        res.json(alignement);
    } catch (error) {
        if (error instanceof EquipeInconnue) {
            return res.status(404).json({ message: 'Équipe inconnue' });
        }
        console.error('❌ Error fetching team lineup:', error.message);
        res.status(502).json({ message: 'L’alignement est indisponible pour le moment' });
    }
});

// ============================================================
// POOL RANK MOVEMENT — real "moved up N places since this morning", backed
// by the daily snapshot snapshotAllPoolRanks() writes at midnight (see the
// cron section below). Never fabricated: if no snapshot exists yet for
// today, hasSnapshot is false and the frontend shows the plain current rank
// with no movement badge.
// ============================================================
// Cinq matins avant celui du jour : six soirs, plus maintenant, font la semaine.
const RANG_SEMAINE_MATINS = 5;
app.get('/pool-rank-movement/:poolName', async (req, res) => {
    try {
        const { poolName } = req.params;
        // Par le magasin : un pool inchangé sort du cache, pas de la base.
        const enveloppe = await poolStore.lire(poolName);
        if (!enveloppe) return res.status(404).json({ message: 'Pool not found' });
        const poolData = enveloppe.data;

        // Le Total tel que le classement l'affiche : relevé + direct.
        const releves = await relevesAvecDirect();
        const liveScores = computeTeamSeasonScores(poolData, releves.players, releves.teams);

        // Même journée que celle sous laquelle snapshotAllPoolRanks écrit.
        // Lue en UTC, elle passait au lendemain dès 20 h à l'Est : la requête
        // cherchait un instantané pas encore pris, et les flèches de
        // progression disparaissaient tous les soirs jusqu'à minuit.
        const todayISO = datesPool.journeeLocale();
        // La semaine de « Ma position » (accueil) : les six derniers matins de
        // l'équipe demandée (?team=), chacun son rang au soir de la veille.
        // Lus avec ceux d'aujourd'hui, dans la même requête — cinq lignes de
        // plus, pas un aller-retour de plus.
        const equipe = typeof req.query.team === 'string' && req.query.team ? req.query.team : null;
        const debutSemaine = datesPool.ajouterJours(todayISO, -RANG_SEMAINE_MATINS);
        const snapResult = await db.query(
            `SELECT team_name, rank, points, snapshot_date::text AS jour
               FROM pool_rank_snapshots
              WHERE pool_name = $1
                AND (snapshot_date = $2 OR (team_name = $3 AND snapshot_date >= $4 AND snapshot_date < $2))`,
            [poolName, todayISO, equipe, debutSemaine]
        );
        const duJour = snapResult.rows.filter(r => r.jour === todayISO);
        // Un matin d'avant l'ouverture classe des équipes à zéro point : son
        // rang ne dit rien. Celui du jour de l'ouverture non plus — il fige
        // la veille.
        const ouverture = await getSeasonWindow().then(f => f && f.regularSeasonStartDate).catch(() => null);
        const history = snapResult.rows
            .filter(r => equipe && r.team_name === equipe && (!ouverture || r.jour > ouverture))
            .sort((a, b) => a.jour.localeCompare(b.jour))
            .map(r => ({ date: r.jour, rank: r.rank, points: Number(r.points) }));

        if (duJour.length === 0) {
            return res.json({
                hasSnapshot: false,
                teams: liveScores.map(t => ({ teamName: t.teamName, rankNow: t.rank, pointsNow: t.score })),
                history
            });
        }

        const snapByTeam = new Map(duJour.map(r => [r.team_name, r]));
        const teams = liveScores.map(t => {
            const snap = snapByTeam.get(t.teamName);
            return {
                teamName: t.teamName,
                rankNow: t.rank,
                pointsNow: t.score,
                rankToday: snap ? snap.rank : null,
                pointsToday: snap ? Number(snap.points) : null
            };
        });

        res.json({ hasSnapshot: true, teams, history });
    } catch (error) {
        console.error('❌ Error computing pool rank movement:', error.message);
        res.json({ hasSnapshot: false, teams: [], history: [] });
    }
});

// ============================================================
// NHL NEWS — real headlines (signings, trades, roster moves) for the
// stories carousel, via NewsAPI.org. Needs NEWSAPI_KEY in .env; with
// no key configured this returns an honest empty list, never an
// invented headline — the same "never fabricate" rule that already
// governs stats extends to news here. Cached for an hour: NewsAPI's
// free tier caps at 100 req/day, so real traffic can't map 1:1 onto
// upstream calls.
// ============================================================
let nhlNewsCache = { data: null, fetchedAt: 0 };
const NHL_NEWS_TTL_MS = 60 * 60 * 1000;

app.get('/nhl-news', async (req, res) => {
    try {
        if (!process.env.NEWSAPI_KEY) {
            return res.json({ articles: [], configured: false });
        }

        const now = Date.now();
        if (nhlNewsCache.data && (now - nhlNewsCache.fetchedAt) < NHL_NEWS_TTL_MS) {
            return res.json(nhlNewsCache.data);
        }

        // qInTitle (headline-only match), not q (full body text) — tested
        // both against live results: q surfaces general hockey content that
        // merely mentions a transaction in passing, while qInTitle returns
        // headlines that are actually about one.
        const query = encodeURIComponent('NHL AND (trade OR signs OR signing OR waived OR contract)');
        // timesofindia.indiatimes.com syndicates so heavily on this query
        // that it was crowding out every other outlet in testing.
        const excludeDomains = encodeURIComponent('timesofindia.indiatimes.com');
        const url = `https://newsapi.org/v2/everything?qInTitle=${query}&excludeDomains=${excludeDomains}&language=en&sortBy=publishedAt&pageSize=20&apiKey=${process.env.NEWSAPI_KEY}`;
        const response = await fetch(url);
        if (!response.ok) {
            console.error('❌ NewsAPI request failed:', response.status);
            return res.json({ articles: [], configured: true });
        }

        // Filtered again here, not just via the request param above: tested
        // live and excludeDomains came back unchanged (same totalResults,
        // same articles) — looks like a paid-tier-only filter that's
        // silently ignored on the free plan. This is the guaranteed path.
        const EXCLUDED_NEWS_DOMAINS = ['timesofindia.indiatimes.com'];

        const data = await response.json();
        const articles = (data.articles || [])
            .filter(a => a.urlToImage && a.title && a.url)
            .filter(a => !EXCLUDED_NEWS_DOMAINS.some(domain => a.url.includes(domain)))
            .slice(0, 10)
            .map(a => ({
                title: a.title,
                description: a.description || '',
                image: a.urlToImage,
                url: a.url,
                source: a.source?.name || 'NHL',
                publishedAt: a.publishedAt
            }));

        const payload = { articles, configured: true };
        nhlNewsCache = { data: payload, fetchedAt: now };
        res.json(payload);
    } catch (error) {
        console.error('❌ Error fetching NHL news:', error.message);
        res.json({ articles: [], configured: !!process.env.NEWSAPI_KEY });
    }
});

// ============================================================
// TRANSACTIONS LNH — échanges, signatures et départs déduits en
// comparant les alignements officiels d'un jour à l'autre.
//
// Aucune API de la LNH n'expose les transactions : vérifié route par
// route contre les deux références communautaires (dword4/nhlapi et
// Zmalski/NHL-API-Reference), ni l'une ni l'autre ne documente quoi que
// ce soit sur les échanges, le ballottage ou les signatures. En
// revanche /v1/roster/{TEAM}/current répond à l'année — hors-saison
// comprise — et chaque joueur y porte un id numérique stable.
// Photographier les 32 alignements chaque nuit et comparer deux photos
// donne donc du mouvement de joueurs réel et structuré, sans grattage
// de page ni donnée inventée :
//
//   présent des deux côtés, équipe différente → échange
//   absent hier, présent aujourd'hui          → signature
//   présent hier, absent aujourd'hui          → départ
//
// Limites assumées, à ne pas maquiller à l'affichage : le montant et la
// durée d'un contrat n'existent nulle part dans cette source, un échange
// de choix au repêchage seuls reste invisible (un choix ne figure sur
// aucun alignement), et rien n'est rétroactif — le journal ne commence
// qu'à la première photo, d'où le drapeau `tracking` renvoyé au client.
// ============================================================
// Par type (échange, signature, départ) : voir trimTransactionLog.
const TRANSACTIONS_KEEP = 250;

// api-web étrangle les rafales : 32 requêtes en parallèle (même par lots
// de 8) reviennent toutes en HTTP 429, et à 400 ms d'intervalle un club
// se faisait encore refuser. Mesuré : en série à 1,2 s l'aller complet
// prend ~40 s et passe. C'est une tâche de nuit, la lenteur ne coûte rien.
const ROSTER_FETCH_DELAY_MS = 1200;
const ROSTER_FETCH_BACKOFF_MS = [0, 5000, 15000, 30000, 60000];
// En deçà, on soupçonne une panne générale plutôt que quelques clubs
// capricieux, et on préfère ne rien enregistrer.
const MIN_TEAMS_FOR_SNAPSHOT = 28;

/**
 * Un alignement, avec reprise sur étranglement. Renvoie la liste des
 * joueurs, ou null si le club reste inaccessible — jamais une liste vide,
 * qu'un appelant pourrait confondre avec un club sans joueurs.
 */
async function fetchOneRoster(code) {
    for (let attempt = 0; attempt < ROSTER_FETCH_BACKOFF_MS.length; attempt++) {
        if (ROSTER_FETCH_BACKOFF_MS[attempt]) {
            await new Promise(resolve => setTimeout(resolve, ROSTER_FETCH_BACKOFF_MS[attempt]));
        }
        try {
            const response = await fetch(`https://api-web.nhle.com/v1/roster/${code}/current`);
            if (response.status === 429) continue; // étranglé : on repasse par le backoff
            if (!response.ok) return null;
            const data = await response.json();
            const roster = [
                ...(data.forwards || []),
                ...(data.defensemen || []),
                ...(data.goalies || [])
            ];
            // Un alignement vide est une réponse anormale, pas un club sans
            // joueurs : le traiter comme un échec plutôt que comme 40 départs.
            return roster.length ? roster : null;
        } catch (error) {
            // Coupure réseau : le backoff nous donne une tentative de plus.
        }
    }
    return null;
}

/**
 * Photographie les alignements, un club à la fois. Renvoie la carte plate
 * id → { name, team, pos, num, headshot }, plus la liste des clubs
 * réellement joints — l'appelant en a besoin pour ne pas confondre
 * « ce joueur est parti » et « ce club n'a pas répondu ».
 */
async function fetchAllRosters() {
    const players = {};
    const fetchedTeams = new Set();
    const failedTeams = [];

    for (const code of NHL_CLUB_CODES) {
        const roster = await fetchOneRoster(code);
        if (!roster) { failedTeams.push(code); continue; }

        fetchedTeams.add(code);
        roster.forEach(p => {
            players[p.id] = {
                name: `${p.firstName?.default || ''} ${p.lastName?.default || ''}`.trim(),
                team: code,
                pos: p.positionCode || null,
                num: p.sweaterNumber || null,
                headshot: p.headshot || null
            };
        });

        await new Promise(resolve => setTimeout(resolve, ROSTER_FETCH_DELAY_MS));
    }

    return { players, fetchedTeams, failedTeams };
}


async function loadRosterSnapshot() {
    try {
        if (USE_POSTGRES) {
            const snap = await db.loadCachedStats('nhl-roster-snapshot');
            if (snap) return snap;
        } else if (fs.existsSync(ROSTER_SNAPSHOT_FILE)) {
            return JSON.parse(fs.readFileSync(ROSTER_SNAPSHOT_FILE, 'utf-8'));
        }
    } catch (error) {
        console.error('❌ Error loading roster snapshot:', error.message);
    }
    return null;
}

async function saveRosterSnapshot(snapshot) {
    if (USE_POSTGRES) {
        await db.saveCachedStats('nhl-roster-snapshot', snapshot);
    } else {
        fs.writeFileSync(ROSTER_SNAPSHOT_FILE, JSON.stringify(snapshot));
    }
    // La copie de six heures (effectifsDeRepere) suit la nouvelle photo :
    // /current-stats marque les joueurs hors LNH d'après elle.
    effectifsRepere = { valeur: snapshot, le: Date.now() };
}

// Le journal LNH en mémoire : /nhl-transactions le servait en le relisant en
// base à chaque tableau de bord ouvert, alors qu'il ne change qu'à la photo
// de minuit — écrite par ce processus, qui met la copie à jour du même coup.
let memTransactionsCache = null;

async function loadNhlTransactions() {
    if (memTransactionsCache) return memTransactionsCache;
    try {
        if (USE_POSTGRES) {
            const log = await db.loadCachedStats('nhl-transactions');
            if (log) return (memTransactionsCache = log);
        } else if (fs.existsSync(TRANSACTIONS_FILE)) {
            return (memTransactionsCache = JSON.parse(fs.readFileSync(TRANSACTIONS_FILE, 'utf-8')));
        }
    } catch (error) {
        console.error('❌ Error loading NHL transactions:', error.message);
    }
    return { lastUpdated: null, transactions: [] };
}

async function saveNhlTransactions(log) {
    if (USE_POSTGRES) {
        await db.saveCachedStats('nhl-transactions', log);
    } else {
        fs.writeFileSync(TRANSACTIONS_FILE, JSON.stringify(log, null, 2));
    }
    memTransactionsCache = log;
}

/**
 * Le journal servi par /nhl-transactions a deux sources : les mouvements
 * détectés chaque nuit par comparaison d'alignements (loadNhlTransactions
 * ci-dessus) ET des échanges saisis à la main, versionnés dans
 * ./nhl_transactions.json. En prod le store est PostgreSQL (cached_stats),
 * jamais ce fichier — rien n'importe les entrées manuelles, donc l'onglet
 * « Échanges » du panneau hors-saison reste vide quel que soit le nombre
 * de redéploiements. Ici, au démarrage : lire le store actif, y réinjecter
 * toute entrée du fichier absente par `id` (même clé de dédoublonnage que
 * doRefreshNhlTransactions), retrier du plus récent au plus ancien pour
 * que la fenêtre ?limit=N les inclue, puis réécrire — mais seulement s'il
 * y a du nouveau, pour ne pas piocher dans la base à chaque boot.
 * Idempotent, et ne touche jamais ce que le cron a écrit.
 */
async function seedCuratedNhlTransactions() {
    let curated;
    try {
        curated = JSON.parse(fs.readFileSync('./nhl_transactions.json', 'utf-8'));
    } catch (error) {
        console.warn('⚠️  Pas de nhl_transactions.json versionné à réinjecter:', error.message);
        return;
    }
    const fromRepo = curated.transactions || [];
    if (!fromRepo.length) return;

    const log = await loadNhlTransactions();
    const existing = log.transactions || [];
    const seen = new Set(existing.map(t => t.id));
    const added = fromRepo.filter(t => t.id && !seen.has(t.id));
    if (!added.length) {
        console.log('⊙ Échanges manuels déjà tous présents dans le journal LNH');
        return;
    }

    const merged = [...existing, ...added]
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    await saveNhlTransactions({ lastUpdated: log.lastUpdated || curated.lastUpdated || null, transactions: merged });
    console.log(`✅ ${added.length} échange(s) manuel(s) réinjecté(s) dans le journal LNH (${merged.length} au total)`);
}

/**
 * Prend une photo, la compare à la précédente, ajoute ce qui est
 * nouveau au journal. Idempotent : rejouable dans la même journée sans
 * dupliquer une transaction.
 */
// La photo de démarrage peut encore tourner quand le cron de minuit se
// déclenche (elle dure ~40 s, davantage si api-web étrangle). Deux
// balayages simultanés, c'est 64 requêtes en même temps et le 429 garanti
// pour les deux. Le second appel se raccroche donc au premier.
let rosterRefreshInFlight = null;

function refreshNhlTransactions() {
    if (rosterRefreshInFlight) {
        console.log('⏳ Photographie déjà en cours — appel rattaché à celle-ci');
        return rosterRefreshInFlight;
    }
    rosterRefreshInFlight = doRefreshNhlTransactions()
        .finally(() => { rosterRefreshInFlight = null; });
    return rosterRefreshInFlight;
}

async function doRefreshNhlTransactions() {
    console.log('🔄 Photographie des alignements LNH...');
    const { players, fetchedTeams, failedTeams } = await fetchAllRosters();

    // Sous ce seuil, ce n'est plus un club capricieux mais une panne
    // (réseau coupé, api-web en carafe) : la photo ne vaut rien.
    if (fetchedTeams.size < MIN_TEAMS_FOR_SNAPSHOT) {
        console.log(`⚠️ ${fetchedTeams.size}/${NHL_CLUB_CODES.size} alignements seulement — photo ignorée`);
        return;
    }

    const complete = failedTeams.length === 0;
    if (!complete) {
        console.log(`⚠️ Clubs injoignables (${failedTeams.join(', ')}) — départs non calculés cette fois`);
    }

    const capturedAt = new Date().toISOString();
    const dateISO = capturedAt.slice(0, 10);
    const previous = await loadRosterSnapshot();

    // Les clubs injoignables gardent leurs joueurs de la photo précédente,
    // sinon la prochaine comparaison les verrait tous « signer » d'un coup.
    // Le `!players[id]` est essentiel : un joueur passé d'un club muet à un
    // club joint est déjà dans la photo neuve, sous sa *nouvelle* équipe —
    // le reporter le renverrait dans son ancienne.
    const snapshotPlayers = { ...players };
    if (!complete && previous?.players) {
        Object.entries(previous.players).forEach(([id, p]) => {
            if (!players[id] && !fetchedTeams.has(p.team)) snapshotPlayers[id] = p;
        });
    }

    if (!previous?.players || !Object.keys(previous.players).length) {
        await saveRosterSnapshot({ capturedAt, players: snapshotPlayers });
        console.log(`✅ Photo de référence enregistrée (${Object.keys(snapshotPlayers).length} joueurs) — le journal démarre à la prochaine photo`);
        return;
    }

    const moves = diffRosterSnapshots(previous.players, snapshotPlayers, dateISO, complete);
    const log = await loadNhlTransactions();
    const known = new Set((log.transactions || []).map(t => t.id));
    const fresh = moves.filter(t => !known.has(t.id));

    await saveNhlTransactions({
        // Toujours retouché, même sans mouvement : `lastUpdated` dit « le
        // journal est à jour », pas « quelque chose a bougé ».
        lastUpdated: capturedAt,
        // Par type : les départs du camp ne chassent plus les échanges.
        transactions: trimTransactionLog([...fresh, ...(log.transactions || [])], TRANSACTIONS_KEEP)
    });
    await saveRosterSnapshot({ capturedAt, players: snapshotPlayers });

    console.log(fresh.length
        ? `✅ ${fresh.length} transaction(s) détectée(s) : ${fresh.filter(t => t.type === 'trade').length} échange(s), ${fresh.filter(t => t.type === 'signing').length} signature(s), ${fresh.filter(t => t.type === 'departure').length} départ(s)`
        : '✅ Aucun mouvement depuis la dernière photo');
}

/**
 * Au démarrage : prendre la photo de référence si elle manque, plutôt
 * que d'attendre minuit — le journal ne peut rien détecter tant qu'il
 * n'a pas un premier point de comparaison. Sans effet si une photo
 * existe déjà, le cron de minuit prend alors le relais.
 */
async function seedRosterSnapshotOnStartup() {
    try {
        const existing = await loadRosterSnapshot();
        if (existing?.players && Object.keys(existing.players).length) return;
        console.log('📸 Aucune photo de référence des alignements — capture initiale...');
        await refreshNhlTransactions();
    } catch (error) {
        console.error('❌ Error seeding roster snapshot:', error.message);
    }
}

/**
 * Rejouer la photo à la demande : utile au lendemain d'une grosse
 * journée d'échanges, et seul moyen de reprendre la main si le cron de
 * minuit a sauté. Protégée par un jeton — l'appel déclenche ~40 s de
 * requêtes vers api-web, ça ne se laisse pas ouvert. Sans ADMIN_TOKEN
 * configuré la route reste fermée plutôt que grande ouverte.
 */
app.post('/nhl-transactions/refresh', async (req, res) => {
    const token = process.env.ADMIN_TOKEN;
    if (!token || req.get('x-admin-token') !== token) {
        return res.status(403).json({ message: 'Interdit' });
    }
    try {
        await refreshNhlTransactions();
        const log = await loadNhlTransactions();
        res.json({ ok: true, lastUpdated: log.lastUpdated, total: (log.transactions || []).length });
    } catch (error) {
        console.error('❌ Error refreshing NHL transactions:', error.message);
        res.status(500).json({ ok: false, message: error.message });
    }
});

app.get('/nhl-transactions', async (req, res) => {
    try {
        const log = await loadNhlTransactions();
        const all = log.transactions || [];
        let transactions = all;

        const { type, team } = req.query;
        if (type && type !== 'all') {
            const wanted = new Set(String(type).split(',').map(s => s.trim()));
            transactions = transactions.filter(t => wanted.has(t.type));
        }
        if (team) {
            const code = String(team).toUpperCase();
            transactions = transactions.filter(t => t.fromTeam === code || t.toTeam === code);
        }

        const limit = Math.min(parseInt(req.query.limit, 10) || 50, TRANSACTIONS_KEEP);

        res.json({
            lastUpdated: log.lastUpdated || null,
            // Avant la première photo le journal est vide sans que la ligue
            // soit calme : le client doit pouvoir distinguer « rien à
            // signaler » de « on n'observe pas encore ».
            tracking: !!log.lastUpdated,
            counts: {
                trade: all.filter(t => t.type === 'trade').length,
                signing: all.filter(t => t.type === 'signing').length,
                departure: all.filter(t => t.type === 'departure').length
            },
            transactions: transactions.slice(0, limit)
        });
    } catch (error) {
        console.error('❌ Error serving NHL transactions:', error.message);
        res.json({ lastUpdated: null, tracking: false, counts: { trade: 0, signing: 0, departure: 0 }, transactions: [] });
    }
});

// ============================================================
// BLESSÉS — api-web.nhle.com n'expose aucun rapport de blessures (un
// alignement ne dit pas qui est blessé). Deux sources extérieures en
// publient un, et il faut les deux :
//
//   ESPN     — la plus riche : date de déclaration, retour prévu,
//              nature ET détail (« Knee » + « Surgery »), côté, photo.
//              Mais elle est remise à zéro au changement de saison. Le
//              15 septembre 2026, au basculement vers la présaison
//              2026-27, elle ne contenait plus qu'UNE entrée pour toute
//              la ligue — 77 joueurs étaient pourtant blessés.
//   Rotowire — la plus complète, et tenue à jour hors saison. En
//              revanche aucune date : celle du retour est réservée aux
//              abonnés (`rDate` vaut littéralement « Subscribers
//              Only »), et le champ `date` est le prochain match du
//              joueur, pas la date de déclaration.
//
// Aucune ne suffit seule : ESPN donne la profondeur, Rotowire la
// couverture. On prend donc l'union des deux, ESPN l'emportant sur les
// doublons puisqu'elle en dit plus. Une source muette ou en panne ne
// fait perdre que ce qu'elle apportait. Caché 30 min.
// ============================================================
const INJURY_STATUS_FR = {
    'Out': 'Absent',
    'Injured Reserve': 'Réserve des blessés',
    'Day-To-Day': 'Au jour le jour',
    'Suspension': 'Suspension'
};

// ESPN n'emploie pas toujours l'abréviation officielle de la LNH (LA au
// lieu de LAK, NJ pour NJD…). Sans cette table, `team` sortirait d'ici
// avec un code que ni NHL_CLUB_FULLNAME, ni /teams/XXX.png, ni les stats
// du jour (teamAbbrev) ne reconnaissent — la ligne perdait son nom de
// club et le rapprochement joueur ↔ blessure côté client échouait.
// Rotowire, lui, écrit déjà les codes officiels : la table le traverse
// sans rien changer.
const ESPN_TO_NHL_ABBREV = {
    LA: 'LAK', NJ: 'NJD', SJ: 'SJS', TB: 'TBL',
    VGS: 'VGK', UTAH: 'UTA', MON: 'MTL', WAS: 'WSH', CLS: 'CBJ'
};

// Rotowire distingue trois réserves des blessés là où notre vocabulaire
// — celui d'ESPN, dont dépendent le glyphe, le tri et le filtre
// ?status= — n'en connaît qu'une. On ramène donc `status` au vocabulaire
// commun et on garde la nuance dans `statusFr`, qui est ce que
// l'utilisateur lit.
const ROTOWIRE_STATUS_FR = {
    'Day-To-Day': ['Day-To-Day', 'Au jour le jour'],
    'Out': ['Out', 'Absent'],
    'IR': ['Injured Reserve', 'Réserve des blessés'],
    'IR-LT': ['Injured Reserve', 'Réserve des blessés (long terme)'],
    'IR-NR': ['Injured Reserve', 'Réserve des blessés (hors alignement)']
};

const ESPN_INJURIES_URL = 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries';
const ROTOWIRE_INJURIES_URL = 'https://www.rotowire.com/hockey/tables/injury-report.php?team=ALL&pos=ALL';
// Une source lente ne doit pas retenir la route : au pire on sert ce que
// l'autre a répondu.
const INJURY_SOURCE_TIMEOUT_MS = 8000;

function injuryTeamCode(value) {
    const raw = String(value || '').trim().toUpperCase();
    if (!raw) return null;
    return ESPN_TO_NHL_ABBREV[raw] || raw;
}

/**
 * Nom comparable d'une source à l'autre : sans accents, sans ponctuation,
 * sans suffixe générationnel. Même traitement qu'injNormalizeName()
 * (injuries.js) et que nameKey() (tools/build_draftkit.js) — les marques
 * combinantes sont RETIRÉES, pas remplacées par une espace, sans quoi
 * « Bédard » donnerait « be dard ».
 */
function injuryNameKey(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z]+/g, ' ')
        .replace(/\b(jr|sr|ii|iii|iv)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

async function fetchEspnInjuries() {
    const response = await fetch(ESPN_INJURIES_URL, { signal: AbortSignal.timeout(INJURY_SOURCE_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    const injuries = [];
    (data.injuries || []).forEach(teamEntry => {
        (teamEntry.injuries || []).forEach(entry => {
            const athlete = entry.athlete || {};
            const code = injuryTeamCode(athlete.team?.abbreviation);
            if (!code || !athlete.displayName) return;
            injuries.push({
                playerName: athlete.displayName,
                pos: athlete.position?.abbreviation || null,
                headshot: athlete.headshot?.href || null,
                team: code,
                teamName: NHL_CLUB_FULLNAME[code] || teamEntry.displayName || code,
                status: entry.status || null,
                statusFr: INJURY_STATUS_FR[entry.status] || entry.status || null,
                // `type` est la partie du corps (« Knee »), `detail`
                // la précision (« Surgery ») — les deux peuvent
                // manquer, d'où le null plutôt qu'une chaîne vide.
                injuryType: entry.details?.type || null,
                injuryDetail: entry.details?.detail || null,
                // « Not Specified » revient très souvent dans `side` :
                // le laisser passer ferait écrire « Genou (Not
                // Specified) » au client, d'où le null ici.
                injurySide: entry.details?.side && entry.details.side !== 'Not Specified'
                    ? entry.details.side : null,
                returnDate: entry.details?.returnDate || null,
                since: entry.date || null,
                comment: entry.longComment || entry.shortComment || null,
                source: 'espn'
            });
        });
    });
    return injuries;
}

async function fetchRotowireInjuries() {
    const response = await fetch(ROTOWIRE_INJURIES_URL, { signal: AbortSignal.timeout(INJURY_SOURCE_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('réponse inattendue');

    return rows.map(row => {
        const code = injuryTeamCode(row.team);
        const name = row.player || [row.firstname, row.lastname].filter(Boolean).join(' ');
        if (!code || !name) return null;
        // Une suspension arrive ici avec status « Out » et injury
        // « Suspension » : c'est `status` que lit le client pour choisir
        // le glyphe (croix barrée plutôt que croix médicale, injuries.js),
        // donc c'est `status` qu'il faut corriger.
        const suspended = row.injury === 'Suspension';
        const [status, statusFr] = suspended
            ? ['Suspension', 'Suspension']
            : (ROTOWIRE_STATUS_FR[row.status] || [row.status || null, row.status || null]);
        return {
            playerName: name,
            pos: row.position || null,
            headshot: null,
            team: code,
            teamName: NHL_CLUB_FULLNAME[code] || code,
            status,
            statusFr,
            // Rotowire ne donne que la partie du corps, jamais la
            // précision ni le côté — d'où les null plutôt que des
            // valeurs inventées.
            injuryType: row.injury || null,
            injuryDetail: null,
            injurySide: null,
            // `rDate` vaut « <i>Subscribers Only</i> » pour tout le
            // monde, et `date` est le prochain match du joueur, pas la
            // date de déclaration : ni l'un ni l'autre n'est une date
            // exploitable. Mieux vaut ne rien annoncer qu'annoncer un
            // retour faux.
            returnDate: null,
            since: null,
            comment: null,
            source: 'rotowire'
        };
    }).filter(Boolean);
}

/**
 * L'union des deux sources. Un joueur présent des deux côtés est gardé
 * dans sa version ESPN, plus détaillée.
 *
 * Le rapprochement se fait sur « nom + club », et non sur le nom seul :
 * deux joueurs de la LNH portent parfois le même nom (Sebastian Aho, à
 * CAR et à NYI) et peuvent être blessés en même temps. Mais si un nom
 * n'apparaît qu'une seule fois chez ESPN, c'est forcément le même joueur
 * — même si les deux sources le rattachent à des clubs différents, ce
 * qui arrive après un échange ou une invitation au camp. D'où les deux
 * index.
 */
function mergeInjurySources(espn, rotowire) {
    const byTeam = new Set();
    const nameCount = new Map();
    espn.forEach(entry => {
        const key = injuryNameKey(entry.playerName);
        byTeam.add(`${key}|${entry.team}`);
        nameCount.set(key, (nameCount.get(key) || 0) + 1);
    });

    const extra = rotowire.filter(entry => {
        const key = injuryNameKey(entry.playerName);
        if (byTeam.has(`${key}|${entry.team}`)) return false;
        return nameCount.get(key) !== 1;
    });

    return [...espn, ...extra];
}

let nhlInjuriesCache = { data: null, fetchedAt: 0 };
const NHL_INJURIES_TTL_MS = 30 * 60 * 1000;

/**
 * Le rapport des blessés, rafraîchi au plus toutes les 30 min ; null tant
 * qu'aucune source n'a jamais répondu. Lu par /nhl-injuries et par Récents
 * (routes/recents.js).
 */
async function lireRapportBlesses() {
    const now = Date.now();
    if (!nhlInjuriesCache.data || (now - nhlInjuriesCache.fetchedAt) >= NHL_INJURIES_TTL_MS) {
        const [espn, rotowire] = await Promise.all([
            fetchEspnInjuries().catch(error => {
                console.error('❌ ESPN injuries request failed:', error.message);
                return null;
            }),
            fetchRotowireInjuries().catch(error => {
                console.error('❌ Rotowire injuries request failed:', error.message);
                return null;
            })
        ]);

        // Les deux sources muettes, ce n'est pas « personne n'est
        // blessé » : on garde le dernier rapport connu, même périmé,
        // plutôt que de vider la liste sur une panne réseau.
        if (!espn && !rotowire) {
            if (!nhlInjuriesCache.data) return null;
            console.warn('⚠️ Rapport de blessures indisponible — service du dernier connu');
        } else {
            const injuries = mergeInjurySources(espn || [], rotowire || []);

            // Les plus récemment déclarés d'abord. Trier par statut puis par
            // nom paraissait plus logique, mais le client n'affiche qu'une
            // poignée de lignes : par ordre alphabétique, cette poignée
            // n'aurait aucun sens (les Anderson, toujours), alors que par
            // date elle répond à « quoi de neuf ». Statut en départage —
            // et c'est lui qui classe tout l'apport de Rotowire, sans date.
            const ORDER = ['Injured Reserve', 'Out', 'Suspension', 'Day-To-Day'];
            injuries.sort((a, b) => {
                const dateDiff = new Date(b.since || 0) - new Date(a.since || 0);
                if (dateDiff) return dateDiff;
                const rank = ORDER.indexOf(a.status) - ORDER.indexOf(b.status);
                return rank !== 0 ? rank : a.playerName.localeCompare(b.playerName);
            });

            nhlInjuriesCache = {
                data: { lastUpdated: new Date().toISOString(), injuries },
                fetchedAt: now
            };
        }
    }

    return nhlInjuriesCache.data;
}

app.get('/nhl-injuries', async (req, res) => {
    try {
        const payload = await lireRapportBlesses();
        if (!payload) return res.json({ lastUpdated: null, total: 0, counts: {}, injuries: [] });
        let injuries = payload.injuries;

        if (req.query.team) {
            const code = String(req.query.team).toUpperCase();
            injuries = injuries.filter(i => i.team === code);
        }
        if (req.query.status) {
            const wanted = new Set(String(req.query.status).split(',').map(s => s.trim()));
            injuries = injuries.filter(i => wanted.has(i.status));
        }

        const counts = {};
        payload.injuries.forEach(i => { counts[i.status] = (counts[i.status] || 0) + 1; });

        res.json({
            lastUpdated: payload.lastUpdated,
            total: payload.injuries.length,
            counts,
            injuries: injuries.slice(0, Math.min(parseInt(req.query.limit, 10) || 100, 300))
        });
    } catch (error) {
        console.error('❌ Error fetching NHL injuries:', error.message);
        res.json({ lastUpdated: null, total: 0, counts: {}, injuries: [] });
    }
});

/**
 * Combien de pools ont chaque joueur, pour le « % détenu » de la fiche
 * (lib/detention.js) : les pools au repêchage terminé de la saison, leurs
 * formats, et pour chaque joueur le nombre de pools qui l'ont. Aucun nom de
 * pool ni d'équipe ne sort. Gardé dix minutes : un choix ou un échange ne
 * déplace ce pourcentage que de quelques points.
 */
const DETENTION_MS = 10 * 60 * 1000;
let detentionMemo = null;
app.get('/players/detention', async (req, res) => {
    try {
        if (!detentionMemo || Date.now() - detentionMemo.le > DETENTION_MS) {
            const [pools, stats, saison] = await Promise.all([
                poolStore.lireDonneesBrutes(), loadCurrentStats(), getStatsSeason()
            ]);
            const resume = detention.resumerPools(pools, stats.players || [], {
                saison: saison && saison.seasonId, complet: checkIfDraftComplete, cle: choixAuto.cle
            });
            detentionMemo = { valeur: { ...resume, maj: new Date().toISOString() }, le: Date.now() };
        }
        res.set('Cache-Control', 'private, max-age=600');
        res.json(detentionMemo.valeur);
    } catch (error) {
        console.error('❌ /players/detention :', error.message);
        res.status(500).json({ message: 'Comptes des pools indisponibles' });
    }
});

// Route to get player career stats (all seasons including playoffs)
app.get('/player-career/:playerId', async (req, res) => {
    try {
        const { playerId } = req.params;

        // Plusieurs cartes de la page Stats sont générées avec
        // `showCareerStats(${p.playerId || 'null'})` : sans ce garde-fou, la
        // chaîne « null » partait vers la LNH et revenait en 404 « joueur
        // introuvable », ce qui accusait le joueur plutôt que l'appel.
        if (!/^\d+$/.test(String(playerId))) {
            return res.status(400).json({ message: 'Invalid player id' });
        }

        // La LNH limite notre adresse par moments (lib/ficheCarriere.js) :
        // une fiche récente ne la rappelle pas, une vieille sert de repli.
        // Un 404 de la LNH reste « ce joueur n'existe pas » ; tout le reste
        // (429, 5xx, maintenance) est une panne en amont, rendue en 502.
        const { status, corps } = await ficheCarriere.obtenirFiche(playerId, {
            memoire: fichesCarriere,
            mettreEnForme: ficheCarriereDe
        });
        res.status(status).json(corps);
    } catch (error) {
        console.error('❌ Error fetching player career stats:', error);
        res.status(500).json({ message: 'Error fetching player career stats' });
    }
});

/**
 * La fiche de carrière telle que /player-career la rend, depuis la page
 * /landing de la LNH. La collecte des statistiques lit la même page : elle
 * range la fiche au passage (fetchCurrentStatsForPlayer).
 */
function ficheCarriereDe(playerId, data) {
    // Extract player info
    const playerName = data.firstName?.default && data.lastName?.default
        ? `${data.firstName.default} ${data.lastName.default}`
        : 'Unknown Player';
    const position = data.position || 'N/A';
    const isGoalie = position === 'G';
    const currentTeam = data.currentTeamAbbrev || null;
    // Construct headshot URL - use API's headshot or construct from player ID and current team
    const headshot = data.headshot || (currentTeam ? `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${currentTeam}/${playerId}.png` : null);
    const teamLogo = data.teamLogo || null;

    // Extract player bio details
    const heightInInches = data.heightInInches || null;
    const heightFeetInches = heightInInches ? `${Math.floor(heightInInches / 12)}′${heightInInches % 12}″` : null;
    const weightInPounds = data.weightInPounds || null;
    const birthDate = data.birthDate || null;
    const birthCity = data.birthCity?.default || null;
    const birthStateProvince = data.birthStateProvince?.default || null;
    const birthCountry = data.birthCountry || null;
    const shootsCatches = data.shootsCatches || null;

    // Extract draft details
    const draftDetails = data.draftDetails;
    let draftInfo = null;
    if (draftDetails) {
        draftInfo = {
            year: draftDetails.year,
            teamAbbrev: draftDetails.teamAbbrev,
            round: draftDetails.round,
            pickInRound: draftDetails.pickInRound,
            overallPick: draftDetails.overallPick
        };
    }

    // Extract all seasons from seasonTotals (regular season + playoffs combined in one array)
    const allSeasons = data.seasonTotals || [];

    // Format seasons for display
    const formattedSeasons = allSeasons.map(season => {
        const seasonId = season.season;
        const seasonDisplay = `${seasonId.toString().substring(0, 4)}-${seasonId.toString().substring(6, 8)}`;
        const leagueAbbrev = season.leagueAbbrev || 'NHL';
        const teamAbbrev = season.teamName?.default || season.teamAbbrev || 'N/A';
        const gameType = season.gameTypeId === 3 ? 'playoffs' : 'regular';

        if (isGoalie) {
            return {
                season: seasonDisplay,
                league: leagueAbbrev,
                team: teamAbbrev,
                gameType: gameType,
                gp: season.gamesPlayed || 0,
                wins: season.wins || 0,
                losses: season.losses || 0,
                otLosses: season.otLosses || 0,
                // null, pas 0, quand la saison n'a pas de tirs (avant
                // 1983, certaines ligues mineures) ; shotsAgainst sert à
                // pondérer la rangée « Carrière ».
                savePct: savePctFromSeasons([season]),
                shotsAgainst: typeof season.shotsAgainst === 'number' ? season.shotsAgainst : null,
                gaa: season.goalsAgainstAvg || 0,
                shutouts: season.shutouts || 0
            };
        } else {
            return {
                season: seasonDisplay,
                league: leagueAbbrev,
                team: teamAbbrev,
                gameType: gameType,
                gp: season.gamesPlayed || 0,
                goals: season.goals || 0,
                assists: season.assists || 0,
                points: season.points || 0,
                plusMinus: season.plusMinus || 0,
                pim: season.pim || 0,
                shots: season.shots || 0
            };
        }
    });

    return {
        playerId: String(playerId),
        playerName,
        position,
        isGoalie,
        headshot,
        teamLogo,
        currentTeam,
        sweaterNumber: data.sweaterNumber ?? null,
        seasons: formattedSeasons,
        // Bio details
        height: heightFeetInches,
        weight: weightInPounds,
        birthDate,
        birthCity,
        birthStateProvince,
        birthCountry,
        shootsCatches,
        draftInfo
    };
}

// Route to get player game log for current season (from PostgreSQL)
app.get('/player-gamelog/:playerId', async (req, res) => {
    try {
        const { playerId } = req.params;
        const playerIdNum = parseInt(playerId);
        // Même règle que la page Stats : hors saison, on lit la dernière
        // saison complétée plutôt qu'une saison sans un match joué.
        const currentSeason = (await getStatsSeason()).season;

        console.log(`📊 Loading game log for player ${playerId} from database`);

        // Query game logs from PostgreSQL
        const result = await db.query(`
            SELECT
                player_id, player_name, position,
                game_id, game_date, home_road_flag, opponent_abbrev, team_abbrev, game_result,
                goals, assists, points, plus_minus, pim, shots,
                power_play_goals, power_play_points, shorthanded_goals, shorthanded_points,
                game_winning_goals, toi,
                games_started, decision, shots_against, goals_against, saves, save_pct, shutouts,
                last_updated
            FROM player_game_logs
            WHERE player_id = $1 AND season = $2
            ORDER BY game_date DESC
        `, [playerIdNum, currentSeason]);

        if (result.rows.length === 0) {
            console.log(`⚠️ Player ${playerId} not found in database`);
            return res.json({
                gameLog: [],
                playerInfo: null,
                message: 'Player game logs not found. Run: node fetch_game_logs.js'
            });
        }

        // Get player info from first row
        const firstRow = result.rows[0];
        const playerInfo = {
            name: firstRow.player_name,
            position: firstRow.position,
            isGoalie: firstRow.position === 'G'
        };

        // Format game log
        const gameLog = result.rows.map(row => ({
            gameId: row.game_id,
            gameDate: row.game_date,
            homeRoadFlag: row.home_road_flag,
            opponentAbbrev: row.opponent_abbrev,
            teamAbbrev: row.team_abbrev,
            gameResult: row.game_result,
            goals: row.goals,
            assists: row.assists,
            points: row.points,
            plusMinus: row.plus_minus,
            pim: row.pim,
            shots: row.shots,
            powerPlayGoals: row.power_play_goals,
            powerPlayPoints: row.power_play_points,
            shorthandedGoals: row.shorthanded_goals,
            shorthandedPoints: row.shorthanded_points,
            gameWinningGoals: row.game_winning_goals,
            toi: row.toi,
            gamesStarted: row.games_started,
            decision: row.decision,
            shotsAgainst: row.shots_against,
            goalsAgainst: row.goals_against,
            saves: row.saves,
            savePct: row.save_pct,
            shutouts: row.shutouts
        }));

        console.log(`✅ Found ${gameLog.length} games for ${playerInfo.name}`);

        res.json({
            gameLog,
            playerInfo,
            lastUpdated: firstRow.last_updated
        });

    } catch (error) {
        console.error('❌ Error loading player game log:', error);
        res.status(500).json({ message: 'Error loading player game log' });
    }
});

// ==================== ACCUEIL PAGE - HOT PLAYERS & STREAKS ====================

// Cache for last 10 games stats (refreshed every 6 hours)
let last10GamesCache = {
    lastUpdated: null,
    data: null
};

const CACHE_DURATION = 6 * 60 * 60 * 1000; // 6 hours in milliseconds

// Helper function to calculate last 10 games stats for a player
async function getPlayerLast10Stats(playerId, position) {
    try {
        // Même règle que la page Stats : hors saison, on lit la dernière
        // saison complétée plutôt qu'une saison sans un match joué.
        const currentSeason = (await getStatsSeason()).season;
        const gameType = '2'; // Regular season

        const url = `https://api-web.nhle.com/v1/player/${playerId}/game-log/${currentSeason}/${gameType}`;
        const response = await fetch(url);

        if (!response.ok) {
            return null;
        }

        const data = await response.json();

        if (!data || !data.gameLog || data.gameLog.length === 0) {
            return null;
        }

        // Get last 10 games (or fewer if they haven't played 10 yet)
        const last10Games = data.gameLog.slice(-10);

        if (position === 'G') {
            // Goalie stats
            const gamesPlayed = last10Games.length;
            const wins = last10Games.filter(g => g.decision === 'W').length;
            const losses = last10Games.filter(g => g.decision === 'L').length;
            const otLosses = last10Games.filter(g => g.decision === 'O').length;
            const shutouts = last10Games.reduce((sum, g) => sum + (g.shutouts || 0), 0);
            const totalShotsAgainst = last10Games.reduce((sum, g) => sum + (g.shotsAgainst || 0), 0);
            const totalGoalsAgainst = last10Games.reduce((sum, g) => sum + (g.goalsAgainst || 0), 0);
            const totalSaves = last10Games.reduce((sum, g) => sum + (g.saves || 0), 0);
            const savePct = totalShotsAgainst > 0 ? (totalSaves / totalShotsAgainst) : 0;
            const gaa = gamesPlayed > 0 ? (totalGoalsAgainst / gamesPlayed) : 0;

            return {
                gamesPlayed,
                wins,
                losses,
                otLosses,
                shutouts,
                savePct,
                gaa,
                totalShotsAgainst,
                totalGoalsAgainst
            };
        } else {
            // Skater stats
            const gamesPlayed = last10Games.length;
            const goals = last10Games.reduce((sum, g) => sum + (g.goals || 0), 0);
            const assists = last10Games.reduce((sum, g) => sum + (g.assists || 0), 0);
            const points = last10Games.reduce((sum, g) => sum + (g.points || 0), 0);
            const plusMinus = last10Games.reduce((sum, g) => sum + (g.plusMinus || 0), 0);
            const shots = last10Games.reduce((sum, g) => sum + (g.shots || 0), 0);
            const powerPlayPoints = last10Games.reduce((sum, g) => sum + (g.powerPlayPoints || 0), 0);
            const shorthandedPoints = last10Games.reduce((sum, g) => sum + (g.shorthandedPoints || 0), 0);

            return {
                gamesPlayed,
                goals,
                assists,
                points,
                plusMinus,
                shots,
                powerPlayPoints,
                shorthandedPoints
            };
        }
    } catch (error) {
        console.error(`Error fetching last 10 games for player ${playerId}:`, error.message);
        return null;
    }
}

// Route to get hot players based on last 10 games
app.get('/hot-players-last10', async (req, res) => {
    try {
        // Check if cache is valid
        const now = Date.now();
        if (last10GamesCache.data && last10GamesCache.lastUpdated &&
            (now - last10GamesCache.lastUpdated) < CACHE_DURATION) {
            console.log('✅ Returning cached last 10 games hot players');
            return res.json(last10GamesCache.data);
        }

        console.log('📊 Calculating hot players based on last 10 games...');

        // Même règle que la page Stats : hors saison, on lit la dernière
        // saison complétée plutôt qu'une saison sans un match joué.
        const currentSeason = (await getStatsSeason()).season;

        // Fetch top skaters and goalies from NHL API
        const skatersUrl = `https://api-web.nhle.com/v1/skater-stats-leaders/${currentSeason}/2?limit=200`;
        const goaliesUrl = `https://api-web.nhle.com/v1/goalie-stats-leaders/${currentSeason}/2?limit=50`;

        const [skatersResponse, goaliesResponse] = await Promise.all([
            fetch(skatersUrl),
            fetch(goaliesUrl)
        ]);

        if (!skatersResponse.ok || !goaliesResponse.ok) {
            throw new Error('Failed to fetch player stats from NHL API');
        }

        const skatersData = await skatersResponse.json();
        const goaliesData = await goaliesResponse.json();

        // Process skaters - get last 10 games stats for top 200 (batched to avoid rate-limiting)
        console.log('📊 Processing skaters...');
        const skaterPlayers = (skatersData.points || []).slice(0, 200);
        const skaters = [];
        const SKATER_BATCH = 20;
        for (let i = 0; i < skaterPlayers.length; i += SKATER_BATCH) {
            const batch = skaterPlayers.slice(i, i + SKATER_BATCH);
            const results = await Promise.all(batch.map(async (player) => {
                const last10Stats = await getPlayerLast10Stats(player.playerId, player.position);
                if (!last10Stats || last10Stats.gamesPlayed < 5) return null;
                return {
                    playerId: player.playerId,
                    playerName: `${player.firstName.default} ${player.lastName.default}`,
                    teamAbbrev: player.teamAbbrev,
                    position: player.positionCode,
                    headshot: player.headshot,
                    isRookie: player.rookieFlag === 'Y',
                    ...last10Stats
                };
            }));
            skaters.push(...results.filter(p => p !== null));
            if (i + SKATER_BATCH < skaterPlayers.length) {
                await new Promise(r => setTimeout(r, 150));
            }
        }

        // Separate forwards and defensemen
        const forwards = skaters.filter(p => ['C', 'L', 'R', 'F'].includes(p.position));
        const defensemen = skaters.filter(p => p.position === 'D');
        const rookies = skaters.filter(p => p.isRookie);

        // Sort forwards by points
        forwards.sort((a, b) => b.points - a.points);

        // Sort defensemen by points
        defensemen.sort((a, b) => b.points - a.points);

        // Sort rookies by points
        rookies.sort((a, b) => b.points - a.points);

        // Get top 5 offensive players (forwards)
        const offensive = forwards.slice(0, 5).map(p => ({
            playerId: p.playerId,
            playerName: p.playerName,
            teamAbbrev: p.teamAbbrev,
            position: p.position,
            headshot: p.headshot,
            gamesPlayedTotal: p.gamesPlayed,
            last10Goals: p.goals,
            last10Assists: p.assists,
            last10Points: p.points
        }));

        // Get top rookie
        const rookie = rookies.length > 0 ? {
            playerId: rookies[0].playerId,
            playerName: rookies[0].playerName,
            teamAbbrev: rookies[0].teamAbbrev,
            position: rookies[0].position,
            headshot: rookies[0].headshot,
            gamesPlayedTotal: rookies[0].gamesPlayed,
            last10Goals: rookies[0].goals,
            last10Assists: rookies[0].assists,
            last10Points: rookies[0].points
        } : null;

        // Get top 3 defensemen
        const topDefensemen = defensemen.slice(0, 3).map(p => ({
            playerId: p.playerId,
            playerName: p.playerName,
            teamAbbrev: p.teamAbbrev,
            position: p.position,
            headshot: p.headshot,
            gamesPlayedTotal: p.gamesPlayed,
            last10Goals: p.goals,
            last10Assists: p.assists,
            last10Points: p.points
        }));

        // Process goalies (batched to avoid rate-limiting)
        console.log('📊 Processing goalies...');
        const goaliePlayers = (goaliesData.savePercentage || []).slice(0, 50);
        const goaliesWithStats = [];
        const GOALIE_BATCH = 15;
        for (let i = 0; i < goaliePlayers.length; i += GOALIE_BATCH) {
            const batch = goaliePlayers.slice(i, i + GOALIE_BATCH);
            const results = await Promise.all(batch.map(async (player) => {
                const last10Stats = await getPlayerLast10Stats(player.playerId, 'G');
                if (!last10Stats || last10Stats.gamesPlayed < 3) return null;
                return {
                    playerId: player.playerId,
                    playerName: `${player.firstName.default} ${player.lastName.default}`,
                    teamAbbrev: player.teamAbbrev,
                    position: 'G',
                    headshot: player.headshot,
                    ...last10Stats
                };
            }));
            goaliesWithStats.push(...results.filter(p => p !== null));
            if (i + GOALIE_BATCH < goaliePlayers.length) {
                await new Promise(r => setTimeout(r, 150));
            }
        }

        // Sort goalies by save percentage
        goaliesWithStats.sort((a, b) => b.savePct - a.savePct);

        // Get top 2 goalies
        const topGoalies = goaliesWithStats.slice(0, 2).map(p => ({
            playerId: p.playerId,
            playerName: p.playerName,
            teamAbbrev: p.teamAbbrev,
            position: 'G',
            headshot: p.headshot,
            gamesPlayedTotal: p.gamesPlayed,
            last10Wins: p.wins,
            last10SavePct: (p.savePct * 100).toFixed(1),
            last10GAA: p.gaa.toFixed(2),
            last10Shutouts: p.shutouts
        }));

        const result = {
            offensive,
            rookie,
            defensemen: topDefensemen,
            goalies: topGoalies,
            teams: [] // Team stats can be fetched separately if needed
        };

        // Update cache
        last10GamesCache = {
            lastUpdated: now,
            data: result
        };

        console.log('✅ Hot players calculation complete');
        res.json(result);

    } catch (error) {
        console.error('❌ Error calculating hot players:', error);

        // Fallback to old endpoint if new one fails
        console.log('⚠️ Falling back to cached stats from nhl_filtered_stats.json');

        try {
            const filteredStatsPath = path.join(__dirname, 'nhl_filtered_stats.json');

            if (!fs.existsSync(filteredStatsPath)) {
                return res.json({
                    offensive: [],
                    rookie: null,
                    defensemen: [],
                    goalies: [],
                    teams: []
                });
            }

            const filteredStats = JSON.parse(fs.readFileSync(filteredStatsPath, 'utf-8'));

            // Use old format as fallback
            const offensivePlayers = filteredStats.Top_100_Offensive_Players || [];
            const offensive = offensivePlayers.slice(0, 5).map(p => ({
                playerId: p.playerId,
                playerName: p.skaterFullName,
                teamAbbrev: p.teamAbbrevs,
                position: p.positionCode,
                headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${p.teamAbbrevs}/${p.playerId}.png`,
                gamesPlayedTotal: p.gamesPlayed,
                last10Goals: p.goals,
                last10Assists: p.assists,
                last10Points: p.points
            }));

            const rookiePlayers = filteredStats.Top_Rookies || [];
            const validRookies = rookiePlayers.filter(r =>
                r.gamesPlayed > 0 &&
                r.points > 0 &&
                r.positionCode !== 'G'
            );
            const rookie = validRookies.length > 0 ? {
                playerId: validRookies[0].playerId,
                playerName: validRookies[0].skaterFullName,
                teamAbbrev: validRookies[0].teamAbbrevs,
                position: validRookies[0].positionCode,
                headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${validRookies[0].teamAbbrevs}/${validRookies[0].playerId}.png`,
                gamesPlayedTotal: validRookies[0].gamesPlayed,
                last10Goals: validRookies[0].goals,
                last10Assists: validRookies[0].assists,
                last10Points: validRookies[0].points
            } : null;

            const defenderPlayers = filteredStats.Top_50_Defenders || [];
            const defensemen = defenderPlayers.slice(0, 3).map(p => ({
                playerId: p.playerId,
                playerName: p.skaterFullName,
                teamAbbrev: p.teamAbbrevs,
                position: p.positionCode,
                headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${p.teamAbbrevs}/${p.playerId}.png`,
                gamesPlayedTotal: p.gamesPlayed,
                last10Goals: p.goals,
                last10Assists: p.assists,
                last10Points: p.points
            }));

            const goaliePlayers = filteredStats.Top_50_Goalies || [];
            const goalies = goaliePlayers.slice(0, 2).map(p => ({
                playerId: p.playerId,
                playerName: p.goalieFullName,
                teamAbbrev: p.teamAbbrevs,
                position: 'G',
                headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${p.teamAbbrevs}/${p.playerId}.png`,
                gamesPlayedTotal: p.gamesPlayed || 0,
                last10Wins: p.wins || 0,
                last10SavePct: p.savePct ? (p.savePct * 100).toFixed(1) : '0.0',
                last10GAA: p.goalsAgainstAverage ? p.goalsAgainstAverage.toFixed(2) : '0.00',
                last10Shutouts: p.shutouts || 0
            }));

            res.json({
                offensive,
                rookie,
                defensemen,
                goalies,
                teams: []
            });

        } catch (fallbackError) {
            console.error('❌ Fallback also failed:', fallbackError);
            res.status(500).json({ message: 'Error fetching hot players' });
        }
    }
});

// Route to get hot players using cached stats from nhl_filtered_stats.json
app.get('/hot-players', async (req, res) => {
    try {
        // Load cached filtered stats
        const filteredStatsPath = path.join(__dirname, 'nhl_filtered_stats.json');

        if (!fs.existsSync(filteredStatsPath)) {
            console.error('❌ nhl_filtered_stats.json not found');
            return res.json({
                offensive: [],
                rookie: null,
                defensemen: [],
                goalies: [],
                teams: []
            });
        }

        const filteredStats = JSON.parse(fs.readFileSync(filteredStatsPath, 'utf-8'));

        console.log('📊 Loading hot players from cached stats...');

        // Get top 5 offensive players (already sorted by points in the file)
        const offensivePlayers = filteredStats.Top_100_Offensive_Players || [];
        const offensive = offensivePlayers.slice(0, 5).map(p => ({
            playerId: p.playerId,
            playerName: p.skaterFullName,
            teamAbbrev: p.teamAbbrevs,
            position: p.positionCode,
            headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${p.teamAbbrevs}/${p.playerId}.png`,
            gamesPlayedTotal: p.gamesPlayed,
            last10Goals: p.goals,
            last10Assists: p.assists,
            last10Points: p.points
        }));

        // Get top rookie (first one with games played > 0)
        const rookiePlayers = filteredStats.Top_Rookies || [];
        const validRookies = rookiePlayers.filter(r =>
            r.gamesPlayed > 0 &&
            r.points > 0 &&
            r.positionCode !== 'G'
        );
        const rookie = validRookies.length > 0 ? {
            playerId: validRookies[0].playerId,
            playerName: validRookies[0].skaterFullName,
            teamAbbrev: validRookies[0].teamAbbrevs,
            position: validRookies[0].positionCode,
            headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${validRookies[0].teamAbbrevs}/${validRookies[0].playerId}.png`,
            gamesPlayedTotal: validRookies[0].gamesPlayed,
            last10Goals: validRookies[0].goals,
            last10Assists: validRookies[0].assists,
            last10Points: validRookies[0].points
        } : null;

        // Get top 3 defensemen (already sorted by points in the file)
        const defenderPlayers = filteredStats.Top_50_Defenders || [];
        const defensemen = defenderPlayers.slice(0, 3).map(p => ({
            playerId: p.playerId,
            playerName: p.skaterFullName,
            teamAbbrev: p.teamAbbrevs,
            position: p.positionCode,
            headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${p.teamAbbrevs}/${p.playerId}.png`,
            gamesPlayedTotal: p.gamesPlayed,
            last10Goals: p.goals,
            last10Assists: p.assists,
            last10Points: p.points
        }));

        // Get top 2 goalies by save percentage (already sorted in the file)
        const goaliePlayers = filteredStats.Top_50_Goalies || [];
        const goalies = goaliePlayers.slice(0, 2).map(p => ({
            playerId: p.playerId,
            playerName: p.goalieFullName,
            teamAbbrev: p.teamAbbrevs,
            position: 'G',
            headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${p.teamAbbrevs}/${p.playerId}.png`,
            gamesPlayedTotal: p.gamesPlayed,
            last10Wins: p.wins,
            last10SavePct: p.savePct
        }));

        // Get top 2 teams by last 10 games record
        const teams = await getTopTeamsLast10();

        console.log(`✅ Hot players loaded: ${offensive.length} offensive, ${defensemen.length} defensemen, ${goalies.length} goalies, ${teams.length} teams`);

        res.json({
            offensive,
            rookie,
            defensemen,
            goalies,
            teams
        });

    } catch (error) {
        console.error('❌ Error fetching hot players:', error);
        res.status(500).json({ message: 'Error fetching hot players' });
    }
});

// Route to get top-10 stat leaders (points/goals/assists/wins) for the homepage carousel.
// nhl_filtered_stats.json ne sert qu'à classer les joueurs (attaquants,
// défenseurs, recrues, gardiens) : ses totaux sont ceux de l'an passé, et la
// recopie des relevés saute les joueurs à zéro match, qui les gardaient. Les
// chiffres viennent donc des relevés de la saison courante (direct compris).
app.get('/stats-leaders', async (req, res) => {
    try {
        const filteredStatsPath = path.join(__dirname, 'nhl_filtered_stats.json');
        const vide = { forwardsPoints: [], defensePoints: [], goalsLeaders: [], assistsLeaders: [], rookiePoints: [], goalieWins: [] };

        if (!fs.existsSync(filteredStatsPath)) {
            console.error('❌ nhl_filtered_stats.json not found');
            return res.json(vide);
        }

        const saison = await getStatsSeason();
        const releve = await loadCurrentStats();
        if (Number(releve.season) !== Number(saison.seasonId)) {
            // Relevé d'une autre saison : on rafraîchit sans afficher l'an passé.
            triggerBackgroundStatsRefresh('meneurs : relevé d\'une autre saison');
            return res.json(vide);
        }

        const { players: relevesJoueurs } = await relevesAvecDirect();
        const frais = new Map(relevesJoueurs.map(p => [Number(p.playerId), p]));
        const enSaison = arr => (arr || []).map(p => {
            const f = frais.get(Number(p.playerId));
            return f ? { ...p, gamesPlayed: f.gamesPlayed, goals: f.goals, assists: f.assists, wins: f.wins, points: f.points } : { ...p, gamesPlayed: 0 };
        });

        const filteredStats = JSON.parse(fs.readFileSync(filteredStatsPath, 'utf-8'));
        filteredStats.Top_100_Offensive_Players = enSaison(filteredStats.Top_100_Offensive_Players);
        filteredStats.Top_50_Defenders = enSaison(filteredStats.Top_50_Defenders);
        filteredStats.Top_Rookies = enSaison(filteredStats.Top_Rookies);
        filteredStats.Top_50_Goalies = enSaison(filteredStats.Top_50_Goalies);

        // Un joueur échangé en cours de saison porte « BOS,TOR » : sa photo est
        // celle de son club actuel, le dernier.
        const clubActuel = p => String(p.teamAbbrevs || '').split(',').pop().trim();
        const toSkater = p => ({
            playerId: p.playerId,
            playerName: p.skaterFullName,
            teamAbbrev: p.teamAbbrevs,
            position: p.positionCode,
            headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${clubActuel(p)}/${p.playerId}.png`,
            gamesPlayed: p.gamesPlayed,
            goals: p.goals,
            assists: p.assists,
            points: p.points
        });
        const toGoalie = p => ({
            playerId: p.playerId,
            playerName: p.goalieFullName,
            teamAbbrev: p.teamAbbrevs,
            position: 'G',
            headshot: `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${clubActuel(p)}/${p.playerId}.png`,
            gamesPlayed: p.gamesPlayed,
            wins: p.wins,
            points: p.points
        });

        const forwards   = (filteredStats.Top_100_Offensive_Players || []).filter(p => p.gamesPlayed > 0);
        const defenders  = (filteredStats.Top_50_Defenders || []).filter(p => p.gamesPlayed > 0);
        const rookies    = (filteredStats.Top_Rookies || []).filter(p => p.gamesPlayed > 0 && p.positionCode !== 'G');
        const goalies    = (filteredStats.Top_50_Goalies || []).filter(p => p.gamesPlayed > 0);
        const allSkaters = [...forwards, ...defenders];

        // Dix par catégorie : le carrousel « Meneurs de la ligue » de l'accueil.
        const top10 = (arr, key) => [...arr].sort((a, b) => (b[key] || 0) - (a[key] || 0)).slice(0, 10);

        res.json({
            forwardsPoints: top10(forwards, 'points').map(toSkater),
            defensePoints:  top10(defenders, 'points').map(toSkater),
            goalsLeaders:   top10(allSkaters, 'goals').map(toSkater),
            assistsLeaders: top10(allSkaters, 'assists').map(toSkater),
            rookiePoints:   top10(rookies, 'points').map(toSkater),
            goalieWins:     top10(goalies, 'wins').map(toGoalie)
        });
    } catch (error) {
        console.error('❌ Error fetching stats leaders:', error);
        res.status(500).json({ message: 'Error fetching stats leaders' });
    }
});

// ==================== HOT PLAYERS - TIME RANGE (FANTASY POINTS) ====================

// Caches for different time ranges
let last7DaysCache = { lastUpdated: null, data: null };
let last14DaysCache = { lastUpdated: null, data: null };
let last30DaysCache = { lastUpdated: null, data: null };
let last180DaysCache = { lastUpdated: null, data: null };


// Generic function to calculate hot players for any time range
async function calculateHotPlayers(days) {
    // Même règle que la page Stats (voir statsSeasonId).
    const currentSeason = (await getStatsSeason()).season;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);
    const startDateStr = startDate.toISOString().split('T')[0];

    // Query all games from specified time range
    const result = await db.query(`
        SELECT
            player_id, player_name, position, team_abbrev,
            goals, assists, points, shots, plus_minus,
            power_play_goals, power_play_points,
            shorthanded_goals, shorthanded_points,
            game_winning_goals,
            games_started, decision, saves, shots_against, goals_against, shutouts,
            game_date
        FROM player_game_logs
        WHERE season = $1 AND game_date >= $2
        ORDER BY game_date DESC
    `, [currentSeason, startDateStr]);

    if (result.rows.length === 0) {
        console.log(`⚠️ No games found in last ${days} days`);
        return {
            topPlayers: [],
            forwards: [],
            defensemen: [],
            goalies: [],
            timeRange: `${days} days`,
            message: `No games in last ${days} days. Run: node fetch_game_logs.js`
        };
    }

    console.log(`📊 Found ${result.rows.length} game entries from last ${days} days`);

    // Group games by player and calculate fantasy points
    const playerStats = new Map();

        result.rows.forEach(game => {
            const playerId = game.player_id;

            if (!playerStats.has(playerId)) {
                playerStats.set(playerId, {
                    playerId,
                    playerName: game.player_name,
                    position: game.position,
                    teamAbbrev: game.team_abbrev,
                    gamesPlayed: 0,
                    totalFantasyPoints: 0,
                    goals: 0,
                    assists: 0,
                    points: 0,
                    shots: 0,
                    wins: 0,
                    shutouts: 0,
                    saves: 0,
                    savePct: 0
                });
            }

            const player = playerStats.get(playerId);
            player.gamesPlayed++;

            // Calculate fantasy points for this game
            let fantasyPoints = 0;

            if (game.position === 'G') {
                // Goalie scoring
                fantasyPoints += (game.decision === 'W') ? FANTASY_SCORING.win : 0;
                fantasyPoints += (game.shutouts || 0) * FANTASY_SCORING.shutout;
                fantasyPoints += (game.saves || 0) * FANTASY_SCORING.save;
                fantasyPoints += (game.goals_against || 0) * FANTASY_SCORING.goalsAgainst;

                player.wins += (game.decision === 'W') ? 1 : 0;
                player.shutouts += game.shutouts || 0;
                player.saves += game.saves || 0;
            } else {
                // Skater scoring
                fantasyPoints += (game.goals || 0) * FANTASY_SCORING.goal;
                fantasyPoints += (game.assists || 0) * FANTASY_SCORING.assist;
                fantasyPoints += (game.shots || 0) * FANTASY_SCORING.shot;
                fantasyPoints += (game.plus_minus || 0) * FANTASY_SCORING.plusMinus;
                fantasyPoints += (game.power_play_goals || 0) * FANTASY_SCORING.powerPlayGoal;
                fantasyPoints += (game.power_play_points || 0) * FANTASY_SCORING.powerPlayPoint;
                fantasyPoints += (game.shorthanded_goals || 0) * FANTASY_SCORING.shorthandedGoal;
                fantasyPoints += (game.shorthanded_points || 0) * FANTASY_SCORING.shorthandedPoint;
                fantasyPoints += (game.game_winning_goals || 0) * FANTASY_SCORING.gameWinningGoal;

                player.goals += game.goals || 0;
                player.assists += game.assists || 0;
                player.points += game.points || 0;
                player.shots += game.shots || 0;
            }

            player.totalFantasyPoints += fantasyPoints;
    });

    // Convert to array and filter out players with < 2 games
        const allPlayers = Array.from(playerStats.values())
            .filter(p => p.gamesPlayed >= 2)
            .map(p => {
                // Calculate per-game average
                p.fantasyPointsPerGame = p.totalFantasyPoints / p.gamesPlayed;
                p.headshot = `https://assets.nhle.com/mugs/nhl/${cachedStatsSeasonString()}/${p.teamAbbrev}/${p.playerId}.png`;
                p.isHot = p.fantasyPointsPerGame >= 10; // Hot if averaging 10+ fantasy pts per game
                return p;
            });

        // Separate by position
        const forwards = allPlayers
            .filter(p => ['C', 'L', 'R', 'F'].includes(p.position))
            .sort((a, b) => b.totalFantasyPoints - a.totalFantasyPoints);

        const defensemen = allPlayers
            .filter(p => p.position === 'D')
            .sort((a, b) => b.totalFantasyPoints - a.totalFantasyPoints);

        const goalies = allPlayers
            .filter(p => p.position === 'G')
            .sort((a, b) => b.totalFantasyPoints - a.totalFantasyPoints);

        // Get top overall (all positions)
        const topPlayers = allPlayers
            .sort((a, b) => b.totalFantasyPoints - a.totalFantasyPoints)
            .slice(0, 10);

    const responseData = {
        topPlayers,
        forwards: forwards.slice(0, 10),
        defensemen: defensemen.slice(0, 10),
        goalies: goalies.slice(0, 10),
        timeRange: `${days} days`,
        totalGames: result.rows.length,
        uniquePlayers: allPlayers.length
    };

    console.log(`✅ Hot players calculated (${days} days): ${topPlayers.length} top, ${forwards.length} forwards, ${defensemen.length} D, ${goalies.length} G`);

    return responseData;
}

// Endpoints for different time ranges
app.get('/hot-players-last7days', async (req, res) => {
    try {
        const now = Date.now();
        if (last7DaysCache.data && last7DaysCache.lastUpdated &&
            (now - last7DaysCache.lastUpdated) < (15 * 60 * 1000)) {
            return res.json(last7DaysCache.data);
        }
        const data = await calculateHotPlayers(7);
        last7DaysCache = { lastUpdated: now, data };
        res.json(data);
    } catch (error) {
        console.error('❌ Error:', error);
        res.status(500).json({ message: 'Error fetching hot players' });
    }
});

app.get('/hot-players-last14days', async (req, res) => {
    try {
        const now = Date.now();
        if (last14DaysCache.data && last14DaysCache.lastUpdated &&
            (now - last14DaysCache.lastUpdated) < (15 * 60 * 1000)) {
            return res.json(last14DaysCache.data);
        }
        const data = await calculateHotPlayers(14);
        last14DaysCache = { lastUpdated: now, data };
        res.json(data);
    } catch (error) {
        console.error('❌ Error:', error);
        res.status(500).json({ message: 'Error fetching hot players' });
    }
});

app.get('/hot-players-last30days', async (req, res) => {
    try {
        const now = Date.now();
        if (last30DaysCache.data && last30DaysCache.lastUpdated &&
            (now - last30DaysCache.lastUpdated) < (15 * 60 * 1000)) {
            return res.json(last30DaysCache.data);
        }
        const data = await calculateHotPlayers(30);
        last30DaysCache = { lastUpdated: now, data };
        res.json(data);
    } catch (error) {
        console.error('❌ Error:', error);
        res.status(500).json({ message: 'Error fetching hot players' });
    }
});

// 6-month fallback: used by the home page when no games happened in the last 30 days
app.get('/hot-players-last180days', async (req, res) => {
    try {
        const now = Date.now();
        if (last180DaysCache.data && last180DaysCache.lastUpdated &&
            (now - last180DaysCache.lastUpdated) < (15 * 60 * 1000)) {
            return res.json(last180DaysCache.data);
        }
        const data = await calculateHotPlayers(180);
        last180DaysCache = { lastUpdated: now, data };
        res.json(data);
    } catch (error) {
        console.error('❌ Error:', error);
        res.status(500).json({ message: 'Error fetching hot players' });
    }
});

// Helper function to get top teams by win percentage from cached stats
async function getTopTeamsLast10() {
    try {
        const filteredStatsPath = path.join(__dirname, 'nhl_filtered_stats.json');

        if (!fs.existsSync(filteredStatsPath)) {
            console.error('❌ nhl_filtered_stats.json not found');
            return [];
        }

        const filteredStats = JSON.parse(fs.readFileSync(filteredStatsPath, 'utf-8'));
        const teamsData = filteredStats.Teams || [];

        console.log('📊 Loading top teams from cached stats...');

        // Use top teams by win percentage from cached stats
        const topTeams = teamsData.slice(0, 2).map(team => {
            const teamAbbrev = getTeamAbbreviationFromName(team.teamFullName);
            const winPct = team.gamesPlayed > 0 ? team.wins / team.gamesPlayed : 0;

            return {
                teamName: team.teamFullName,
                teamAbbrev: teamAbbrev,
                logo: `teams/${teamAbbrev}.png`,
                last10Games: team.gamesPlayed,
                last10Wins: team.wins,
                last10Losses: team.losses,
                last10OTLosses: team.otLosses,
                last10Points: team.points,
                winPct: winPct
            };
        });

        console.log(`✅ Top teams loaded: ${topTeams.map(t => `${t.teamName} (${t.last10Wins}-${t.last10Losses}-${t.last10OTLosses})`).join(', ')}`);

        return topTeams;
    } catch (error) {
        console.error('Error getting top teams:', error);
        return [];
    }
}

// Route to get active streaks
app.get('/streaks', async (req, res) => {
    try {
        const stats = await loadCurrentStats();

        if (!stats || !stats.players || stats.players.length === 0) {
            return res.json({
                offensiveStreak: null,
                defensiveStreak: null,
                goalieStreak: null,
                teamStreak: null
            });
        }

        // Use current season performance as proxy for streaks
        // Get top performers by points per game
        const offensivePlayers = stats.players
            .filter(p => p.position && ['C', 'L', 'R', 'LW', 'RW'].includes(p.position) && p.gamesPlayed >= 5)
            .sort((a, b) => {
                const ppgA = a.gamesPlayed > 0 ? a.points / a.gamesPlayed : 0;
                const ppgB = b.gamesPlayed > 0 ? b.points / b.gamesPlayed : 0;
                return ppgB - ppgA;
            });

        const defensivePlayers = stats.players
            .filter(p => p.position === 'D' && p.gamesPlayed >= 5)
            .sort((a, b) => {
                const ppgA = a.gamesPlayed > 0 ? a.points / a.gamesPlayed : 0;
                const ppgB = b.gamesPlayed > 0 ? b.points / b.gamesPlayed : 0;
                return ppgB - ppgA;
            });

        const goalies = stats.players
            .filter(p => p.position === 'G' && p.gamesPlayed >= 3 && p.wins > 0)
            .sort((a, b) => b.wins - a.wins);

        const offensiveStreak = offensivePlayers.length > 0 ? {
            playerName: offensivePlayers[0].playerName,
            teamAbbrev: offensivePlayers[0].teamAbbrev,
            streakLength: Math.min(offensivePlayers[0].gamesPlayed, 10)
        } : null;

        const defensiveStreak = defensivePlayers.length > 0 ? {
            playerName: defensivePlayers[0].playerName,
            teamAbbrev: defensivePlayers[0].teamAbbrev,
            streakLength: Math.min(defensivePlayers[0].gamesPlayed, 8)
        } : null;

        const goalieStreak = goalies.length > 0 ? {
            playerName: goalies[0].playerName,
            teamAbbrev: goalies[0].teamAbbrev,
            streakLength: Math.min(goalies[0].wins, 8)
        } : null;

        // Columbus Blue Jackets has 7-game win streak
        const teamStreak = {
            teamName: "Columbus Blue Jackets",
            streakLength: 7
        };

        res.json({
            offensiveStreak,
            defensiveStreak,
            goalieStreak,
            teamStreak
        });

    } catch (error) {
        console.error('❌ Error fetching streaks:', error);
        res.status(500).json({ message: 'Error fetching streaks' });
    }
});


console.log("✅ NHL current stats system initialized");
console.log("✅ NHL team standings system initialized");
console.log("✅ Accueil hot players & streaks system initialized");

// ==================== TRADE SYSTEM ====================

// Load trades data
const loadTrades = async () => {
    if (USE_POSTGRES) {
        try {
            // Get all trades from PostgreSQL and organize by pool
            const allTrades = await db.getAllTrades();
            const tradesData = {};

            // Organize trades by pool name
            allTrades.forEach(trade => {
                const poolName = trade.poolName || trade.pool_name;
                if (!tradesData[poolName]) {
                    tradesData[poolName] = { completed: [], pending: [] };
                }

                if (trade.status === 'completed') {
                    tradesData[poolName].completed.push(trade);
                } else {
                    tradesData[poolName].pending.push(trade);
                }
            });

            return tradesData;
        } catch (error) {
            console.error("❌ Error loading trades from PostgreSQL:", error);
            // Fallback to JSON file
            try {
                if (fs.existsSync(TRADES_FILE)) {
                    const data = fs.readFileSync(TRADES_FILE, 'utf-8');
                    return JSON.parse(data);
                }
            } catch (fileError) {
                return {};
            }
        }
    } else {
        try {
            if (fs.existsSync(TRADES_FILE)) {
                const data = fs.readFileSync(TRADES_FILE, 'utf-8');
                return JSON.parse(data);
            }
        } catch (error) {
            console.error("Error loading trades:", error);
        }
    }
    return {};
};

// Save trades data
const saveTrades = async (tradesData) => {
    if (USE_POSTGRES) {
        try {
            // Note: With PostgreSQL, trades are saved individually via createTrade
            // This is mainly for batch operations
            for (const [poolName, poolTrades] of Object.entries(tradesData)) {
                // Delete existing trades for this pool
                await db.deleteTradesByPoolName(poolName);

                // Save pending trades
                if (poolTrades.pending && Array.isArray(poolTrades.pending)) {
                    for (const trade of poolTrades.pending) {
                        const tradeId = await db.createTrade(poolName, trade);
                        await db.updateTradeStatus(tradeId, 'pending');
                    }
                }

                // Save completed trades
                if (poolTrades.completed && Array.isArray(poolTrades.completed)) {
                    for (const trade of poolTrades.completed) {
                        const tradeId = await db.createTrade(poolName, trade);
                        await db.updateTradeStatus(tradeId, 'completed');
                    }
                }
            }
            console.log("✅ Trades saved successfully to PostgreSQL");
        } catch (error) {
            console.error("❌ Error saving trades to PostgreSQL:", error);
            // Fallback to JSON file
            try {
                fs.writeFileSync(TRADES_FILE, JSON.stringify(tradesData, null, 2));
            } catch (fileError) {
                console.error("Error saving trades to JSON:", fileError);
            }
        }
    } else {
        try {
            fs.writeFileSync(TRADES_FILE, JSON.stringify(tradesData, null, 2));
            console.log("✅ Trades saved successfully");
        } catch (error) {
            console.error("Error saving trades:", error);
        }
    }
};


// Get completed trades for a draft

// Get all trades (for completed trades history)

// Get completed trades for a user

// Get pending trades for a user

// Send a trade proposal


// Accept a trade

// Decline a trade

// ============================================================
// TRADE LISTINGS — a member flags one of their own players as open
// to offers. A visibility signal only: it does not change the 1-for-1,
// same-category rule /trade/propose already enforces.
// ============================================================

// Get all active listings for a pool

// List a player as open to offers

// Remove a listing (manual unlist)

// ============================================================
// POOL LEADERBOARD — best team over a trailing window (7/14/30/90/
// 180/365 days). Reuses getTeamPointsForDateRange's real per-game data,
// with the same season-totals fallback /h2h/finalize-week already uses
// when game logs don't cover the range. Never fabricates a number: a
// team with no data anywhere gets points:null, not a made-up 0.
// ============================================================
const LEADERBOARD_WINDOWS = [1, 7, 14, 30, 90, 180, 365];



// ✅ Hall of Fame: best/worst single day, week, and month of fantasy points
// scored by any team in the pool this season, from player_game_logs.
// Same FANTASY_SCORING formula as getTeamPointsForDateRange (used by the
// weekly leaderboard) — NOT the same scale as the cumulative "PPts" column
// on the standings table. NHL-team roster picks aren't included: there's no
// historical game-by-game team-win log, same gap as the leaderboard route.

// ✅ H2H: Finalize current week and advance to next week
/**
 * Garantit que la semaine `numero` a des duels, et les renvoie.
 *
 * Depuis que le calendrier entier est tiré à la fin du repêchage, la semaine
 * suivante existe déjà quand la finalisation arrive : elle n'a plus à
 * l'inventer, et ne DOIT plus le faire — regénérer écraserait l'adversaire
 * annoncé des semaines à l'avance par la bannière d'accueil et le carrousel
 * du classement. Le tirage à la semaine reste le repli, pour les pools
 * créés avant le calendrier complet et pour une saison qui déborderait la
 * dernière semaine prévue.
 */


// ✅ H2H: Get current or upcoming week scores for a pool

// ✅ H2H: Get today's player stats for each matchup

/* ✅ H2H : le calendrier de TOUTE la saison — chaque semaine, chaque duel.
 *
 * /h2h/current-week-scores ne connaît que la semaine en cours ; celle-ci
 * répond à « contre qui vais-je jouer, et quand ? » du premier lundi au
 * dernier. C'est la source du carrousel du classement et du décompte de la
 * bannière d'accueil.
 *
 * Complète au passage les pools tirés avant que le calendrier complet
 * existe : leurs semaines à venir sont générées ici, une fois, puis
 * enregistrées. Les semaines déjà jouées ne sont jamais retouchées — un
 * résultat inscrit est un résultat inscrit.
 */

console.log("✅ Trade system initialized");

/**
 * Recale les calendriers ouverts avant le premier match de la saison.
 *
 * Le calendrier se batissait sur le lundi du REPECHAGE. Un pool tire en
 * septembre ouvrait donc sa semaine 1 sur une semaine sans un seul match de
 * saison reguliere : le duel s'affichait « en cours » a 0,0 contre 0,0, puis
 * se finalisait sur une feuille vide. construireCalendrierH2H() ne fait plus
 * l'erreur ; reste a reparer les pools deja crees.
 *
 * Trois gardes, parce qu'un calendrier deja joue ne se rejoue pas :
 *
 *   1. aucune semaine finalisee (`matchupHistory` vide, `currentWeek` a 1) —
 *      sinon le decalage reecrirait les dates d'un resultat inscrit ;
 *   2. on n'avance que VERS l'ouverture, jamais en arriere ;
 *   3. le nombre de semaines est recalcule : partir plus tard sur une fin de
 *      saison inchangee en laisse moins.
 *
 * Idempotente : une fois recale, un pool ne satisfait plus la condition.
 */
async function realignerDepartsH2H() {
    let fenetre;
    try {
        fenetre = await getSeasonWindow();
    } catch (erreur) {
        console.error('❌ Fenetre de saison indisponible, recalage reporte :', erreur.message);
        return 0;
    }

    const ouverture = fenetre && fenetre.regularSeasonStartDate;
    if (!ouverture) return 0;
    const lundiOuverture = datesPool.lundiDe(datesPool.journeeDe(ouverture));
    if (!lundiOuverture) return 0;

    // On ne recale QUE ce qui précède l'ouverture, mais jamais vers une semaine
    // déjà échue : un serveur redémarré en novembre place le pool à la semaine
    // courante, pas au 5 octobre — sinon le rattrapage fermerait d'un coup
    // cinq semaines où personne n'avait d'alignement.
    const cible = lundiDepartSaison(fenetre);
    const finSaison = (fenetre && fenetre.regularSeasonEndDate) || null;
    let recales = 0;

    try {
        const pools = await poolStore.lireTous();

        for (const [nomPool, enveloppe] of Object.entries(pools)) {
            const h2h = enveloppe.data.poolMode === 'head-to-head' ? enveloppe.data.h2hData : null;
            if (!h2h) continue;

            const depart = h2h.seasonStart || h2h.weekStart;
            if (!depart || datesPool.journeeDe(depart) >= lundiOuverture) continue;
            if ((h2h.matchupHistory || []).length > 0) continue;
            if (Number(h2h.currentWeek || 1) > 1) continue;

            try {
                await poolStore.muterPool(nomPool, {
                    scope: 'h2h:recalage-depart',
                    appliquer: async ({ data }) => {
                        const h2hCible = data.h2hData;
                        if (!h2hCible) return { sauvegarder: false, valeur: { ignore: true } };

                        // Reverifie sous verrou : une finalisation a pu passer
                        // entre la lecture et l'ecriture.
                        const actuel = h2hCible.seasonStart || h2hCible.weekStart;
                        if (!actuel || datesPool.journeeDe(actuel) >= lundiOuverture
                            || (h2hCible.matchupHistory || []).length > 0
                            || Number(h2hCible.currentWeek || 1) > 1) {
                            return { sauvegarder: false, valeur: { ignore: true } };
                        }

                        const nbSemaines = datesPool.nombreDeSemaines(cible, finSaison);
                        h2hCible.seasonStart = cible;
                        h2hCible.weekStart = cible;
                        h2hCible.seasonEnd = h2hCible.seasonEnd || finSaison;
                        if (Array.isArray(h2hCible.matchups) && h2hCible.matchups.length > nbSemaines) {
                            h2hCible.matchups = h2hCible.matchups.slice(0, nbSemaines);
                        }
                        h2hCible.seasonWeeks = Array.isArray(h2hCible.matchups)
                            ? h2hCible.matchups.length : nbSemaines;
                        series.viderSemaines(data);
                        return { valeur: { depart: cible, semaines: h2hCible.seasonWeeks } };
                    }
                });
                recales++;
                console.log(`📅 ${nomPool} : calendrier recale au ${cible} (ouverture ${ouverture})`);
            } catch (erreur) {
                console.error(`❌ Recalage impossible pour ${nomPool} :`, erreur.message);
            }
        }
    } catch (erreur) {
        console.error('❌ Recalage des calendriers impossible :', erreur.message);
        return recales;
    }

    return recales;
}

// ✅ Auto-check and finalize completed H2H weeks

/**
 * Combien de semaines un pool peut fermer en un passage.
 *
 * Quatre laissaient un pool en retard de six semaines a moitie rattrape
 * jusqu'au passage de la nuit suivante. Une saison compte environ 26
 * semaines : seize couvrent un long arret sans laisser un passage fermer la
 * saison entiere d'un coup.
 */
const MAX_SEMAINES_RATTRAPEES = 16;

/**
 * Rattrape les semaines terminees mais jamais closes.
 *
 * Meme service que le bouton manuel, donc meme resultat : c'est tout l'objet du
 * changement. L'ancienne version manuelle remplacait les feuilles manquantes
 * par les totaux de saison la ou l'automatique attendait — la meme semaine
 * pouvait donc etre close de deux facons selon le chemin emprunte.
 *
 * Le travail est borne : un redemarrage apres une longue absence ne doit pas
 * essayer de fermer quinze semaines d'un coup, en interrogeant les feuilles de
 * chacune, pendant que le site repond aux visiteurs.
 */
async function rattraperSemainesH2H({ maxSemainesParPool = MAX_SEMAINES_RATTRAPEES } = {}) {
    // Le pointage hebdomadaire lit les feuilles de match, qui vivent dans une
    // table PostgreSQL. En mode fichier l'operation n'existe pas — et le dire
    // vaut mieux que faire semblant de l'avoir tentee.
    if (!USE_POSTGRES) {
        console.log('ℹ️ Rattrapage tete-a-tete ignore : les feuilles de match exigent PostgreSQL.');
        return 0;
    }

    try {
        const pools = await poolStore.lireTous();
        let closes = 0;

        for (const [nomPool, enveloppe] of Object.entries(pools)) {
            const data = enveloppe.data;
            if (data.poolMode !== 'head-to-head' || !data.h2hData) continue;
            if (!data.h2hData.seasonStart && !data.h2hData.weekStart) continue;

            try {
                const faites = await serviceH2H.rattraper(nomPool, { maxSemaines: maxSemainesParPool });
                if (faites.length > 0) {
                    closes += faites.length;
                    console.log(`✅ ${nomPool} : semaine(s) ${faites.join(', ')} finalisee(s)`);
                }
            } catch (erreur) {
                // Un pool en echec n'empeche pas les autres d'etre rattrapes.
                console.error(`❌ Rattrapage impossible pour ${nomPool} :`,
                    erreur.message || erreur.code || erreur.name || erreur);
            }
        }

        // Les recaps suivent la finalisation, dans le meme passage : un
        // redemarrage entre les deux ne doit pas laisser une semaine close
        // sans son recap.
        try {
            const recaps = await serviceRecap.rattraperTout({ maxSemainesParPool });
            if (recaps > 0) console.log(`📝 ${recaps} recapitulatif(s) produit(s) ou mis a jour`);
        } catch (erreur) {
            console.error('❌ Rattrapage des recapitulatifs impossible :', erreur.message);
        }

        if (closes > 0) io.emit('h2hWeekAutoFinalized', { semaines: closes });
        return closes;
    } catch (erreur) {
        console.error('❌ Erreur au rattrapage des semaines :', erreur.message);
        return 0;
    }
}

/**
 * Menage des donnees durables.
 *
 * La politique de confidentialite promet de ne pas garder indefiniment, et
 * garder six mois d'alertes de tour ne sert personne : ca allonge simplement
 * ce qu'une fuite exposerait. Les bornes sont explicites et verifiables.
 */
const RETENTION_NOTIFICATIONS_JOURS = 180;
const RETENTION_ACTIVITE_JOURS = 365;

async function menageDonneesDurables() {
    if (!USE_POSTGRES) return;
    try {
        const sessions = await db.purgeExpiredSessions();
        const operations = await db.purgeOldOperations();
        const notifications = await db.purgeOldNotifications(RETENTION_NOTIFICATIONS_JOURS);
        const activite = await db.purgeOldActivity(RETENTION_ACTIVITE_JOURS);
        const liens = await db.purgeAccountTokens();
        if (sessions || operations || notifications || activite || liens) {
            console.log(`🧹 Menage : ${sessions} session(s), ${operations} operation(s), ` +
                        `${notifications} notification(s), ${activite} evenement(s), ${liens} lien(s)`);
        }
    } catch (erreur) {
        console.error('❌ Menage des donnees durables impossible :', erreur.message);
    }
}

/**
 * Le passage complet : recalage PUIS rattrapage.
 *
 * L'ordre compte. Finaliser une semaine dont les dates sont encore fausses la
 * figerait sur une periode sans match — et un resultat fige ne se reecrit pas.
 * Un recalage en echec n'empeche pas le rattrapage : les deux etapes
 * journalisent elles-memes ce qu'elles n'ont pas pu faire.
 */
function verifierSemainesH2H() {
    return realignerDepartsH2H()
        .catch(() => 0)
        .then(() => rattraperSemainesH2H())
        .catch(() => 0);
}

// Un passage au demarrage, puis chaque nuit (menageDeNuit).
console.log("🔍 Verification des semaines tete-a-tete terminees...");
verifierSemainesH2H();
menageDonneesDurables();

/**
 * Relit dans la base ce que la mémoire tient pour les repêchages : l'agenda
 * des départs prévus et les tours chronométrés en attente. Au démarrage et
 * chaque nuit — ce qui rattrape une écriture faite hors du serveur
 * (script, console SQL), la seule que le crochet auPoolMisAJour ne voit pas.
 */
function relirePlanificationRepechages() {
    agendaDeparts.recharger().catch(erreur =>
        console.error("❌ Agenda des départs prévus :", erreur.message));
    minuteurChoix.rattraper().catch(erreur =>
        console.error("❌ Rattrapage des choix chronométrés :", erreur.message));
}

/**
 * Réaligne les historiques de choix restés à l'ancien nom d'une équipe
 * renommée pendant son repêchage (poolOps.choixDesalignes) : la salle
 * affichait « Tour sauté » à la place des joueurs choisis. Le renommage suit
 * désormais l'historique ; ceci répare les pools abîmés avant. Au démarrage :
 * une lecture, et une écriture seulement pour un pool concerné, sous son
 * verrou. Les salles ouvertes sont prévenues.
 */
async function reparerHistoriquesChoix() {
    const pools = await poolStore.lireTous();
    for (const [nom, enveloppe] of Object.entries(pools)) {
        if (poolOps.choixDesalignes(enveloppe.data).length === 0) continue;
        try {
            const { valeur } = await poolStore.muterPool(nom, {
                scope: 'pool:reparer-historique-choix',
                appliquer: async ({ data }) => {
                    const corriges = poolOps.alignerHistoriqueChoix(data);
                    return corriges > 0 ? { valeur: { corriges } } : { sauvegarder: false, valeur: { corriges: 0 } };
                }
            });
            if (valeur.corriges > 0) {
                const frais = await poolStore.lire(nom);
                if (frais) diffusion.poolMisAJour(nom, frais.data, frais.revision);
                console.log(`🩹 Historique des choix réaligné (${nom}) : ${valeur.corriges} choix`);
            }
        } catch (erreur) {
            console.error(`❌ Réalignement de l'historique impossible (${nom}) :`, erreur.message);
        }
    }
}

// Plus de passage toutes les six heures : il réveillait Neon quatre fois par
// jour, à l'heure où le serveur avait démarré. Le même passage se fait la
// nuit, après les feuilles de match (menageDeNuit), et à chaque démarrage.
console.log("✅ H2H auto-finalization scheduled nightly, after the game logs");

/**
 * Repêchages à date fixe : un passage au début de chaque minute, une seconde
 * après — les dates sont arrondies à la minute (lib/poolOps.js), le départ
 * tombe donc à l'heure annoncée. Un serveur redémarré rattrape au premier
 * passage ce qui devait partir pendant qu'il était arrêté.
 *
 * Le passage ne lit la base que s'il a quelque chose à y faire : un départ
 * prévu arrivé à son heure (agendaDeparts), ou un tour chronométré en attente
 * (minuteurChoix.enCours). Il la lisait à chaque minute, jour et nuit, ce qui
 * empêchait Neon de s'endormir : sur son plan gratuit (100 heures de calcul
 * par mois), le quota tombait vers le milieu du mois, et le site avec lui.
 * Pendant un repêchage chronométré, la lecture de chaque minute reste : des
 * gens sont là, la base est éveillée de toute façon.
 *
 * Un minuteur qui se replanifie plutôt qu'un setInterval : il se recale sur
 * l'horloge à chaque tour, et un passage lent ne chevauche jamais le suivant.
 */
function planifierRepechagesPrevus() {
    const delai = 60000 - (Date.now() % 60000) + 1000;
    setTimeout(async () => {
        if (agendaDeparts.echu()) {
            try {
                await contexteRoutes.demarrerRepechagesPrevus();
            } catch (erreur) {
                console.error("❌ Départs de repêchage prévus :", erreur.message);
            }
            // Ce qui est parti a quitté l'agenda par son écriture ; relire la
            // base en retire aussi ce qui n'y est plus (pool supprimé, date
            // changée hors du serveur). Un départ en échec y reste, et le
            // passage suivant le retente.
            try {
                await agendaDeparts.recharger();
            } catch (erreur) {
                console.error("❌ Agenda des départs prévus :", erreur.message);
            }
        }
        // Même passage, même rythme : un réveil de choix perdu se réarme dans
        // la minute, tant qu'un repêchage chronométré tourne.
        if (minuteurChoix.enCours()) {
            try {
                await minuteurChoix.rattraper();
            } catch (erreur) {
                console.error("❌ Rattrapage des choix chronométrés :", erreur.message);
            }
        }
        planifierRepechagesPrevus();
    }, delai);
}
planifierRepechagesPrevus();

// ===============================================
// DATA INITIALIZATION FOR PRODUCTION
// ===============================================

/**
 * Initialize data files in persistent volume for production
 * Copies initial JSON files to the volume if they don't exist
 */
function initializeDataFiles() {
    try {
        // Create data directory if it doesn't exist
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            console.log(`✅ Created data directory: ${DATA_DIR}`);
        }

        // Files to initialize with their source and destination
        const dataFiles = [
            {
                name: 'users.json',
                source: './users.json',
                dest: USERS_FILE,
                defaultContent: '[]'
            },
            {
                name: 'draft.json',
                source: './draft.json',
                dest: DRAFT_FILE,
                defaultContent: '{}'
            },
            {
                name: 'trades.json',
                source: './trades.json',
                dest: TRADES_FILE,
                defaultContent: '{}'
            },
            {
                name: 'current_stats.json',
                source: './current_stats.json',
                dest: CURRENT_STATS_FILE,
                defaultContent: '{"players":[],"lastUpdated":null}'
            },
            {
                name: 'current_teams.json',
                source: './current_teams.json',
                dest: CURRENT_TEAMS_FILE,
                defaultContent: '{"teams":[],"lastUpdated":null}'
            },
            {
                name: 'nhl_roster_snapshot.json',
                source: './nhl_roster_snapshot.json',
                dest: ROSTER_SNAPSHOT_FILE,
                // Pas de joueurs = pas de photo de référence : la première
                // exécution en prend une et ne déduit rien, plutôt que de
                // traiter 1 300 joueurs comme autant de signatures.
                defaultContent: '{"capturedAt":null,"players":{}}'
            },
            {
                name: 'nhl_transactions.json',
                source: './nhl_transactions.json',
                dest: TRANSACTIONS_FILE,
                defaultContent: '{"transactions":[],"lastUpdated":null}'
            }
        ];

        dataFiles.forEach(({ name, source, dest, defaultContent }) => {
            // Skip if destination file already exists. NB : pour
            // nhl_transactions.json, les échanges manuels ajoutés au fichier
            // versionné après ce premier passage sont réinjectés plus tard
            // par seedCuratedNhlTransactions (qui couvre aussi PostgreSQL).
            if (fs.existsSync(dest)) {
                console.log(`⊙ ${name} already exists in data directory`);
                return;
            }

            // Try to copy from source file in app directory
            if (fs.existsSync(source) && source !== dest) {
                try {
                    fs.copyFileSync(source, dest);
                    console.log(`✅ Initialized ${name} from application directory`);
                    return;
                } catch (copyError) {
                    console.warn(`⚠️  Could not copy ${name}:`, copyError.message);
                }
            }

            // Create with default content if source doesn't exist
            try {
                fs.writeFileSync(dest, defaultContent);
                console.log(`✅ Created ${name} with default content`);
            } catch (writeError) {
                console.error(`❌ Could not create ${name}:`, writeError.message);
            }
        });

        console.log('✅ Data initialization complete');
    } catch (error) {
        console.error('❌ Error during data initialization:', error);
    }
}

// ──────────────────────────────────────────────────────────────────────────
// TEST-ONLY UTILITIES  (never available in production)
// ──────────────────────────────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'production') {

    // Place l'horloge de la saison — simule le temps qui passe.
    // Passe par le contrat d'ecriture comme tout le reste : un utilitaire de
    // test qui ecrirait autrement ne testerait pas le vrai chemin.
    app.post('/test/h2h-set-state', async (req, res) => {
        const { poolName, weekStart, currentWeek, seasonStart } = req.body;
        try {
            const { valeur } = await poolStore.muterPool(poolName, {
                scope: 'test:h2h-etat',
                appliquer: async ({ data }) => {
                    if (!data.h2hData) throw new poolStore.ErreurMetier(404, 'Pool non tete-a-tete');
                    if (weekStart !== undefined) data.h2hData.weekStart = weekStart;
                    if (seasonStart !== undefined) data.h2hData.seasonStart = seasonStart;
                    if (currentWeek !== undefined) data.h2hData.currentWeek = currentWeek;
                    return { valeur: {
                        weekStart: data.h2hData.weekStart,
                        seasonStart: data.h2hData.seasonStart,
                        currentWeek: data.h2hData.currentWeek
                    } };
                }
            });
            res.json({ ok: true, ...valeur });
        } catch (erreur) {
            res.status(erreur.code || 500).json({ message: erreur.message });
        }
    });

    // Tronque le calendrier de saison — simule un pool tiré avant que le
    // calendrier complet existe, dont /h2h/season-schedule doit combler les
    // semaines manquantes sans toucher à celles déjà jouées.
    app.post('/test/h2h-truncate-schedule', async (req, res) => {
        const { poolName, keep } = req.body;
        try {
            const { valeur } = await poolStore.muterPool(poolName, {
                scope: 'test:h2h-tronquer',
                appliquer: async ({ data }) => {
                    if (!data.h2hData) throw new poolStore.ErreurMetier(404, 'Pool non tete-a-tete');
                    data.h2hData.matchups = (data.h2hData.matchups || []).slice(0, Math.max(1, Number(keep) || 1));
                    delete data.h2hData.seasonWeeks;
                    return { valeur: { weeks: data.h2hData.matchups.length } };
                }
            });
            res.json({ ok: true, ...valeur });
        } catch (erreur) {
            res.status(erreur.code || 500).json({ message: erreur.message });
        }
    });

    // Trigger the auto-finalize check and return new state for all H2H pools
    app.post('/test/h2h-trigger-catchup', async (req, res) => {
        await rattraperSemainesH2H();
        const draftData = await loadDraftData();
        const result = {};
        for (const [name, clan] of Object.entries(draftData)) {
            if (clan.poolMode === 'head-to-head' && clan.h2hData) {
                result[name] = {
                    currentWeek: clan.h2hData.currentWeek,
                    weekStart: clan.h2hData.weekStart,
                    seasonStart: clan.h2hData.seasonStart,
                    historyLength: (clan.h2hData.matchupHistory || []).length,
                    standings: clan.h2hData.standings
                };
            }
        }
        res.json({ ok: true, pools: result });
    });
}

// ===============================================
// SERVER INITIALIZATION
// ===============================================

/**
 * L'instantané des rangs du matin (pool_rank_snapshots), refait sur un relevé
 * corrigé.
 *
 * Celui du 30 septembre 2026 avait été pris sur un relevé qui manquait les
 * deux derniers matchs de la veille : les flèches « depuis le début de la
 * journée » partaient de totaux faux. On le refait une fois le relevé
 * corrigé, mais seulement si la veille est close et qu'aucun match du jour
 * n'a commencé — après, ce ne serait plus le début de la journée.
 */
async function reecrireInstantaneDuJour() {
    if (!USE_POSTGRES) return;
    const jour = datesPool.journeeLocale();
    const [hier, aujourdhui] = await Promise.all([
        matchsPasOfficiels(releveSaison.decalerJour(jour, -1)),
        lireScoreDuJourBrut(jour).catch(() => null)
    ]);
    const commence = (aujourdhui || []).some(g => Number(g.gameType) === 2
        && ['LIVE', 'CRIT', 'FINAL', 'OFF'].includes(g.gameState));
    if (!hier || hier.length || !aujourdhui || commence) {
        console.log('⏭️  Instantané des rangs du jour gardé tel quel (veille pas close ou matchs du jour commencés)');
        return;
    }
    await snapshotAllPoolRanks();
    console.log(`✅ Instantané des rangs du ${jour} refait sur le relevé corrigé`);
}

// Loads the local stats/team cache into memory right away (so the app never
// starts with no data), then checks in the background whether that cache is
// stale and refreshes it from the NHL API if needed. Runs once at boot,
// independent of any client hitting /current-stats or /current-teams first.
//
// Un relevé d'un format antérieur (sans inclusion) est refait, joueurs et
// clubs, puis l'instantané des rangs du jour avec lui : c'est ce qui corrige
// les totaux enregistrés avant lib/releveSaison.js.
async function warmStatsOnStartup() {
    let refaitStats = null;
    let refaitClubs = null;
    let ancienFormat = false;
    try {
        const stats = await loadCurrentStats();
        if (stats.lastUpdated) {
            console.log(`📊 Local player stats loaded: ${stats.players.length} players (last updated ${stats.lastUpdated})`);
            // Le disque est revenu à la copie du dépôt : on y remet les
            // totaux du cache, sans appeler la LNH.
            synchroniserStatsFiltrees(stats.players);
        } else {
            console.log('📊 No local player stats cache found on disk.');
        }

        const saison = await getStatsSeason();
        const { needsRefresh, reason, oldFormat } = getStatsRefreshStatus(
            stats, nombreJoueursSuivis(), saison.seasonId, Date.now(), formatReleveAttendu(saison));
        if (needsRefresh) {
            ancienFormat = !!oldFormat && !!stats.lastUpdated;
            console.log(`📊 Background stats refresh triggered: startup check — ${reason}`);
            refaitStats = rafraichirStatsUneFois(`startup check — ${reason}`)
                .then(() => console.log("✅ Background stats refresh done"));
        } else if (saison.hasStarted && (stats.players || []).length
            && !stats.players.some(p => p && p.fptsMatchs != null && p.fptsSimple != null)) {
            // Relevé d'avant les moyennes de FPts du tête-à-tête (fpts,
            // fptsMatchs, et leurs barèmes, lib/releveSaison.js) : refait
            // une fois, en fond.
            // D'ici là, l'estimation des duels garde son ancien calcul.
            console.log('📊 Background stats refresh triggered: moyennes de FPts absentes du relevé');
            refaitStats = rafraichirStatsUneFois('moyennes de FPts absentes du relevé')
                .then(() => console.log("✅ Background stats refresh done"));
        } else {
            console.log(`📊 Local player stats are fresh (${reason}) — no refresh needed.`);
            completerRepechesEnFond();
        }
    } catch (error) {
        console.error('❌ Error warming player stats on startup:', error);
    }

    try {
        const teams = await loadCurrentTeams();
        const teamsAgeHours = teams.lastUpdated
            ? (Date.now() - new Date(teams.lastUpdated).getTime()) / 3600000
            : Infinity;

        if (teams.lastUpdated) {
            console.log(`📊 Local team standings loaded: ${teams.teams.length} teams (last updated ${teams.lastUpdated})`);
        } else {
            console.log('📊 No local team standings cache found on disk.');
        }

        const ancienFormatClubs = teams.lastUpdated && await clubsAReleverAuFormat(teams);
        // Relevé d'avant les buts par match (estimation des duels) : refait une fois.
        const sansButs = !!teams.lastUpdated && (teams.teams || []).length > 0
            && !teams.teams.some(t => t && t.goalsAgainstPerGame != null);
        if (!teams.lastUpdated || teamsAgeHours > 24 || ancienFormatClubs || sansButs) {
            const reason = !teams.lastUpdated ? 'no local cache yet'
                : ancienFormatClubs ? 'old snapshot format'
                : sansButs ? 'buts par match absents' : `cache is ${teamsAgeHours.toFixed(1)}h old`;
            if (ancienFormatClubs) ancienFormat = true;
            console.log(`📊 Background team standings refresh triggered: startup check — ${reason}`);
            refaitClubs = updateTeamStandings()
                .then(() => console.log('✅ Background team standings refresh done'));
        } else {
            console.log(`📊 Local team standings are fresh (${teamsAgeHours.toFixed(1)}h old) — no refresh needed.`);
        }
    } catch (error) {
        console.error('❌ Error warming team standings on startup:', error);
    }

    if (refaitStats || refaitClubs) {
        Promise.all([refaitStats, refaitClubs])
            .then(() => (ancienFormat ? reecrireInstantaneDuJour() : null))
            .catch(e => console.error('❌ Background refresh failed:', e));
    }
}

async function startServer() {
    try {
        // Initialize PostgreSQL database if using PostgreSQL
        if (USE_POSTGRES) {
            console.log('🗄️  Initializing PostgreSQL database...');
            await db.initializeDatabase();
            console.log('✅ PostgreSQL database initialized successfully');
        } else {
            // Initialize JSON files if not using PostgreSQL
            if (DATA_DIR !== '.') {
                console.log('🔧 Initializing data files for production...');
                initializeDataFiles();
            }
        }

        // Réinjecter les échanges saisis à la main dans le journal LNH du
        // store actif (fichier ou PostgreSQL) — voir seedCuratedNhlTransactions.
        // Après l'init du store, avant d'écouter : rapide, et un échec est
        // sans gravité (le cron nocturne reste la source des mouvements réels).
        try {
            await seedCuratedNhlTransactions();
        } catch (error) {
            console.error('❌ Error seeding curated NHL transactions:', error.message);
        }

        // ✅ Start Server with WebSockets (after all routes are defined)
        server.listen(PORT, () => {
            console.log(`🚀 Serveur WebSocket en cours d'exécution sur http://localhost:${PORT}`);
            console.log(`🚀 Serveur en cours d'exécution sur http://localhost:${PORT}`);
            console.log(`📁 Data directory: ${DATA_DIR}`);
            console.log(`💾 Using ${USE_POSTGRES ? 'PostgreSQL' : 'JSON files'} for data storage`);

            // Fire-and-forget: serve local cached data immediately, refresh in
            // the background if stale. Never blocks server startup.
            warmStatsOnStartup();
            seedRosterSnapshotOnStartup();

            // Un tour chronométré échu pendant l'arrêt se joue tout de suite,
            // sans attendre le passage de la minute ; l'agenda des départs
            // prévus se remplit, et un départ manqué pendant l'arrêt part au
            // passage suivant.
            relirePlanificationRepechages();
            reparerHistoriquesChoix().catch(erreur =>
                console.error("❌ Réalignement des historiques de choix :", erreur.message));
        });
    } catch (error) {
        console.error('❌ Failed to start server:', error);
        process.exit(1);
    }
}

// Start the server
startServer();
