/* ============================================================
   CONTEXTE DE POOL ACTIF
   ------------------------------------------------------------
   Un seul pool est « actif » à la fois. Toutes les pages liées à un
   pool — Classement, Échange, Repêchage — s'y rattachent, ce qui évite
   de redemander « quel pool ? » à chaque page. L'Accueil fait exception
   et continue d'agréger l'ensemble des pools.

   Le choix est conservé dans localStorage. Il peut être imposé par
   ?pool=<nom> dans l'URL : c'est ainsi que les notifications amènent
   l'utilisateur dans le bon pool avant d'ouvrir le contenu visé.

   Ce fichier est aussi le seul endroit qui sait lire l'état d'un
   repêchage. La même règle était recopiée dans quatre fichiers.
   ============================================================ */
(function () {
    const BASE_URL = window.location.hostname.includes('localhost')
        ? 'http://localhost:3000'
        : window.location.origin;

    const CLE_ACTIF = 'activePool';
    const CLE_DRAFT = 'draftClan';   // lu tel quel par draftActif.js et draftFini.js

    const CONFIG_DEFAUT = {
        numOffensive: 6, numDefensive: 4, numGoalies: 1, numRookies: 1, numTeams: 1
    };

    let tousLesPools = {};   // réponse brute de /draft
    let mesPools = [];       // [{ name, data, teamName, teamData }]
    let actif = null;        // nom du pool actif, ou null
    let chargement = null;   // promesse de premier chargement
    // Pourquoi les pools n'ont pas pu être lus : null (tout va bien),
    // 'reseau' (serveur ou base injoignable) ou 'session' (le cookie de
    // connexion n'est plus valide alors que la page se croit connectée).
    // Dans les deux cas, la liste vide ne dit RIEN de l'appartenance réelle :
    // aucune page ne doit en conclure « aucun pool ».
    let echec = null;
    const abonnesChangement = [];   // appelés quand le pool actif change
    const abonnesDonnees = [];      // appelés quand /draft est rafraîchi

    const utilisateur = () => localStorage.getItem('username') || '';

    /**
     * LA connexion Socket.IO de l'onglet, partagée par tous les scripts.
     *
     * Deux appels à io() sur la même adresse ouvrent deux connexions (le
     * client ne réutilise pas un espace de noms déjà ouvert) : la salle de
     * repêchage en tenait deux par onglet, chacune authentifiée, abonnée à
     * ses salles et servie par le serveur. activePool.js est chargé tôt sur
     * chaque page ; les autres scripts passent par ici.
     */
    window.fzSocketPartage = function () {
        if (window.__fzSocketPool) return window.__fzSocketPool;
        if (typeof io === 'undefined') return null;
        try { window.__fzSocketPool = io(BASE_URL); } catch { return null; }
        return window.__fzSocketPool;
    };

    // ==================== LECTURE DES POOLS ====================

    function equipeDe(poolData, username) {
        const entree = Object.entries(poolData.teams || {}).find(
            ([, equipe]) => Array.isArray(equipe.members) && equipe.members.includes(username)
        );
        return entree ? { teamName: entree[0], teamData: entree[1] } : null;
    }

    /**
     * État du repêchage d'un pool.
     *
     * Renvoie `etat` parmi :
     *   attente  — pas encore de quoi repêcher (moins de deux équipes, nombre
     *              impair en tête-à-tête, ou pool rapide pas encore plein)
     *   pret     — la personne qui a créé le pool peut lancer quand elle veut ;
     *              `maxPlayers` est un plafond, pas un quota à atteindre
     *   encours  — draftOrder existe et toutes les sélections ne sont pas faites
     *   termine  — chaque équipe a rempli toutes ses cases
     */
    function etatRepechage(poolData) {
        if (!poolData) return { etat: 'attente', inscrits: 0, max: 0, equipes: 0 };
        const banc = quotaBanc(poolData);

        const config = poolData.config || CONFIG_DEFAUT;
        const equipesActives = Object.values(poolData.teams || {})
            .filter(equipe => (equipe.members || []).length > 0);

        const termine = equipesActives.length > 0 && equipesActives.every(equipe =>
            (equipe.offensive || []).length === config.numOffensive &&
            (equipe.defensive || []).length === config.numDefensive &&
            (equipe.rookie || []).length === config.numRookies &&
            (equipe.goalie || []).length === config.numGoalies &&
            (equipe.teams || []).length === config.numTeams &&
            (equipe.bench || []).length === banc
        );

        const commence = Array.isArray(poolData.draftOrder) && poolData.draftOrder.length > 0;
        const inscrits = Object.values(poolData.teams || {})
            .reduce((somme, equipe) => somme + ((equipe.members || []).length), 0);
        const max = poolData.maxPlayers || 10;

        if (termine) return { etat: 'termine', inscrits, max, commence };

        if (commence) {
            const index = poolData.currentPickIndex || 0;
            return {
                etat: 'encours', inscrits, max, commence,
                equipeAuTour: poolData.draftOrder[index] || null,
                choixFait: index,
                choixTotal: poolData.draftOrder.length
            };
        }

        const equipes = equipesActives.length;
        const plein = inscrits >= max;
        // La date fixée d'avance, s'il y en a une ; celle qui vient d'être
        // manquée, le temps de le dire à la personne qui a créé le pool.
        const prevuLe = poolData.instant === true ? null : (poolData.draftScheduledAt || null);
        const manqueLe = prevuLe ? null : (poolData.draftScheduleMissed || null);
        // Le pool rapide part tout seul, et seulement plein : c'est sa promesse.
        if (poolData.instant === true) {
            return { etat: plein ? 'pret' : 'attente', inscrits, max, equipes, commence, plein, prevuLe: null, manqueLe: null };
        }
        let raison = null;
        if (equipes < 2) raison = 'deux';
        else if (poolData.poolMode === 'head-to-head' && equipes % 2 !== 0) raison = 'pair';
        return { etat: raison ? 'attente' : 'pret', inscrits, max, equipes, commence, plein, raison, prevuLe, manqueLe };
    }

    // ==================== DATE DU REPÊCHAGE ====================

    /**
     * « samedi 4 octobre à 20 h » : une date de repêchage, à l'heure de qui
     * regarde. `court` : « sam. 4 oct., 20 h », pour une pastille.
     */
    function dateRepechage(iso, { court = false } = {}) {
        const instant = Date.parse(iso);
        if (!Number.isFinite(instant)) return '';
        const date = new Date(instant);
        const jour = date.toLocaleDateString('fr-CA', court
            ? { weekday: 'short', day: 'numeric', month: 'short' }
            : { weekday: 'long', day: 'numeric', month: 'long' });
        const minutes = date.getMinutes();
        const heure = `${date.getHours()} h${minutes ? ' ' + String(minutes).padStart(2, '0') : ''}`;
        return court ? `${jour}, ${heure}` : `${jour} à ${heure}`;
    }

    /** « dans 2 j 4 h », « dans 35 min » — ou null une fois l'heure passée. */
    function delaiAvant(iso, maintenant = Date.now()) {
        const reste = Date.parse(iso) - maintenant;
        if (!Number.isFinite(reste) || reste <= 0) return null;
        const minutes = Math.ceil(reste / 60000);
        if (minutes < 60) return `dans ${minutes} min`;
        const heures = Math.floor(minutes / 60);
        if (heures < 24) return `dans ${heures} h${minutes % 60 ? ' ' + (minutes % 60) + ' min' : ''}`;
        const jours = Math.floor(heures / 24);
        return `dans ${jours} j${heures % 24 ? ' ' + (heures % 24) + ' h' : ''}`;
    }

    /**
     * La valeur d'un champ `datetime-local` (heure de l'appareil) à partir
     * d'une date ISO, et l'inverse. Le champ n'a pas de fuseau : c'est
     * l'appareil qui l'interprète, dans un sens comme dans l'autre.
     */
    function versChampDate(iso) {
        const instant = Date.parse(iso);
        if (!Number.isFinite(instant)) return '';
        const d = new Date(instant);
        const deux = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}T${deux(d.getHours())}:${deux(d.getMinutes())}`;
    }

    function depuisChampDate(valeur) {
        if (!valeur) return null;
        const instant = new Date(valeur).getTime();
        return Number.isFinite(instant) ? new Date(instant).toISOString() : null;
    }

    /**
     * Places de banc du pool (tête-à-tête seulement). Même règle que
     * lib/lineup.js côté serveur : zéro hors tête-à-tête, cinq au plus.
     */
    function quotaBanc(poolData) {
        if (!poolData || poolData.poolMode !== 'head-to-head') return 0;
        const n = parseInt(poolData.config && poolData.config.numBench, 10);
        return Number.isFinite(n) && n > 0 ? Math.min(n, 5) : 0;
    }
    window.fzQuotaBanc = quotaBanc;

    /**
     * Tous les noms choisis par une équipe, banc et liste IR compris. Le banc garde des
     * objets { nom, categorie } (lib/poolOps.js), les autres cases des noms :
     * l'oublier laisse un joueur repêché au banc dans la liste des autres.
     */
    function nomsChoisis(equipe) {
        if (!equipe) return [];
        return [].concat(
            equipe.offensive || [], equipe.defensive || [], equipe.rookie || [],
            equipe.goalie || [], equipe.teams || [],
            (equipe.bench || []).map(b => (typeof b === 'string' ? b : b && b.nom)),
            // Un joueur sur la liste des blessés (IR) appartient toujours à l'équipe :
            // il n'est pas agent libre.
            (equipe.ir || []).map(b => (typeof b === 'string' ? b : b && b.nom))
        ).filter(Boolean);
    }
    window.fzNomsChoisis = nomsChoisis;

    /** Un effectif existe-t-il ? Sert à savoir si échanges et classement ont du sens. */
    function aUnEffectif(teamData) {
        if (!teamData) return false;
        return (teamData.offensive || []).length +
               (teamData.defensive || []).length +
               (teamData.goalie || []).length +
               (teamData.rookie || []).length > 0;
    }

    function construireMesPools() {
        const username = utilisateur();
        mesPools = Object.entries(tousLesPools)
            .map(([name, data]) => {
                const equipe = equipeDe(data, username);
                if (!equipe) return null;
                return { name, data, teamName: equipe.teamName, teamData: equipe.teamData };
            })
            .filter(Boolean)
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        suivreRenommages();
    }

    // ==================== POOLS RENOMMÉS ====================

    /**
     * Ancien nom → nom actuel, pour mes pools. Un pool renommé garde ses
     * derniers noms (`anciensNoms`, lib/renommages.js).
     */
    function nomsActuels() {
        const table = new Map();
        for (const p of mesPools) {
            for (const ancien of (Array.isArray(p.data.anciensNoms) ? p.data.anciensNoms : [])) {
                if (typeof ancien === 'string' && ancien !== p.name && !estMembre(ancien)) table.set(ancien, p.name);
            }
        }
        return table;
    }

    /** Le nom actuel d'un pool, même donné sous un ancien nom. */
    function nomActuel(nom) {
        if (!nom || estMembre(nom)) return nom;
        return nomsActuels().get(nom) || nom;
    }

    /**
     * Le navigateur garde des noms de pools : pool actif, épingles et récents
     * du menu Mes pools, rangs affichés au rail, bilans déjà vus. Après un
     * renommage — fait par quelqu'un d'autre, peut-être pendant qu'on était
     * ailleurs — ils pointaient vers un pool qui n'existe plus : le pool actif
     * retombait sur un autre et l'épingle disparaissait. On les remplace ici,
     * une fois, dès que /draft révèle le nouveau nom.
     */
    function suivreRenommages() {
        const table = nomsActuels();
        if (table.size === 0) return;
        const renommer = (nom) => table.get(nom) || nom;
        const lire = (cle) => { try { return localStorage.getItem(cle); } catch { return null; } };
        const ecrire = (cle, valeur) => { try { localStorage.setItem(cle, valeur); } catch { /* stockage bloqué */ } };

        for (const cle of [CLE_ACTIF, CLE_DRAFT]) {
            const nom = lire(cle);
            if (nom && table.has(nom)) ecrire(cle, table.get(nom));
        }
        for (const cle of ['fzPoolsEpingles', 'fzPoolsRecents']) {
            try {
                const liste = JSON.parse(lire(cle) || 'null');
                if (!Array.isArray(liste) || !liste.some(n => table.has(n))) continue;
                ecrire(cle, JSON.stringify(liste.map(renommer).filter((n, i, l) => l.indexOf(n) === i)));
            } catch { /* illisible : laissé tel quel */ }
        }
        for (const cle of ['fzPoolsRangs', 'fzBilanSoiree:v1']) {
            try {
                const objet = JSON.parse(lire(cle) || 'null');
                if (!objet || typeof objet !== 'object' || Array.isArray(objet)) continue;
                let change = false;
                for (const [ancien, nouveau] of table) {
                    if (!(ancien in objet)) continue;
                    if (!(nouveau in objet)) objet[nouveau] = objet[ancien];
                    delete objet[ancien];
                    change = true;
                }
                if (change) ecrire(cle, JSON.stringify(objet));
            } catch { /* illisible : laissé tel quel */ }
        }
        // Les favoris du repêchage sont rangés par pool et par personne
        // (draftFavorites.js : fzFavoris_<pool>_<compte>).
        try {
            const compte = utilisateur();
            for (const [ancien, nouveau] of table) {
                const avant = `fzFavoris_${ancien}_${compte}`;
                const valeur = lire(avant);
                if (valeur == null) continue;
                if (lire(`fzFavoris_${nouveau}_${compte}`) == null) ecrire(`fzFavoris_${nouveau}_${compte}`, valeur);
                localStorage.removeItem(avant);
            }
        } catch { /* stockage bloqué */ }
    }

    /**
     * Pool retenu quand rien n'est encore choisi : celui qui réclame une
     * action passe devant, sinon le premier de la liste. Personne n'aime
     * arriver sur un pool endormi quand un repêchage l'attend ailleurs.
     */
    function poolParDefaut() {
        if (mesPools.length === 0) return null;
        const priorite = { encours: 0, pret: 1, termine: 2, attente: 3 };
        const trie = [...mesPools].sort((a, b) => {
            const pa = priorite[etatRepechage(a.data).etat] ?? 9;
            const pb = priorite[etatRepechage(b.data).etat] ?? 9;
            return pa - pb || a.name.localeCompare(b.name, 'fr');
        });
        return trie[0].name;
    }

    function estMembre(nom) {
        return mesPools.some(p => p.name === nom);
    }

    // ==================== CHARGEMENT ====================

    /**
     * Empreinte du dernier /draft reçu — la réponse brute, avant analyse.
     *
     * Le serveur envoie `draftUpdated` à chaque nouvelle connexion socket
     * (io.on("connection"), server.js), donc quelques secondes après chaque
     * chargement de page, avec les données qu'on vient déjà de lire. Sans
     * cette comparaison, cet écho seul refaisait le tour des abonnés :
     * l'accueil se reconstruisait sous l'utilisateur, ramenant au premier
     * échange qui feuilletait les derniers mouvements de la LNH.
     */
    let empreinteDraft = '';

    /** Renvoie true si les données ont changé depuis le dernier appel. */
    async function chargerDraft() {
        const reponse = await fetch(`${BASE_URL}/draft?timestamp=${Date.now()}`, { cache: 'no-store' });
        // Une erreur (base en réveil, serveur qui redémarre) n'est pas une
        // liste vide : avant, une réponse d'erreur lisible en JSON passait
        // pour « aucun pool ».
        if (!reponse.ok) throw Object.assign(new Error(`HTTP ${reponse.status}`), { raison: 'reseau' });
        // Connecté selon la page, visiteur selon le serveur : le cookie a
        // expiré. La réponse ne contient alors que des vues publiques.
        if (utilisateur() && reponse.headers.get('X-Fz-Connecte') === '0') {
            throw Object.assign(new Error('Session expirée'), { raison: 'session' });
        }
        // Le serveur a répondu : ce qu'on montre n'est plus un souvenir.
        ancienDepuis = null;
        // Le texte brut sert d'empreinte : comparer avant d'analyser évite
        // aussi de reconstruire des objets identiques à ceux déjà en main.
        const texte = await reponse.text();
        // Le nom d'utilisateur entre dans l'empreinte : mesPools en dépend
        // autant que la réponse elle-même.
        const empreinte = `${utilisateur()}\n${texte}`;
        if (empreinte === empreinteDraft) return false;

        empreinteDraft = empreinte;
        tousLesPools = JSON.parse(texte);
        construireMesPools();
        garderInstantane(texte);
        garderMemoire(texte);
        return true;
    }

    // ==================== INSTANTANÉ DE L'ONGLET ====================

    /**
     * Le dernier /draft lu, gardé dans l'onglet (sessionStorage).
     *
     * Chaque page attendait /draft avant de dessiner quoi que ce soit : un
     * aller-retour jusqu'à Render, puis jusqu'à la base — plusieurs secondes
     * quand Neon se réveille. Passer de l'Accueil à Mon équipe puis revenir
     * refaisait cette attente à chaque fois. La page suivante part
     * maintenant de ce que la précédente venait de lire, et le relit en
     * arrière-plan ; si quelque chose a bougé, les abonnés (onData) se
     * redessinent comme pour une mise à jour du socket.
     *
     * Jamais pendant un repêchage en cours (chaque choix compte), ni sur les
     * pages du repêchage. Cinq minutes au plus ; toute écriture vers le
     * serveur l'efface (fzReactif.js), de même qu'un changement venu du
     * socket.
     */
    const CLE_INSTANTANE = 'fzDraftInstantane';
    const INSTANTANE_MAX_MS = 5 * 60 * 1000;

    function garderInstantane(texte) {
        try {
            if (texte.length > 1500000) { sessionStorage.removeItem(CLE_INSTANTANE); return; }
            sessionStorage.setItem(CLE_INSTANTANE, JSON.stringify({ u: utilisateur(), at: Date.now(), t: texte }));
        } catch { /* stockage plein ou indisponible : on s'en passe */ }
    }

    function oublierInstantane() {
        try { sessionStorage.removeItem(CLE_INSTANTANE); } catch { /* rien */ }
    }

    function lireInstantane() {
        try {
            const brut = sessionStorage.getItem(CLE_INSTANTANE);
            if (!brut) return null;
            const s = JSON.parse(brut);
            if (!s || s.u !== utilisateur() || typeof s.t !== 'string') return null;
            if (!(Date.now() - s.at < INSTANTANE_MAX_MS)) return null;
            return s.t;
        } catch { return null; }
    }

    // ==================== MÉMOIRE ENTRE LES VISITES ====================

    /**
     * Le dernier /draft lu, gardé sur l'appareil (localStorage) jusqu'à 24 h.
     *
     * L'instantané de l'onglet ne dure que la visite : la première ouverture
     * du jour — souvent celle où Neon dort — repartait d'un squelette. Une
     * nouvelle visite (onglet neuf, app rouverte) ouvre maintenant sur ce
     * qu'on avait vu la dernière fois, et le relit aussitôt ; tant que la
     * relecture n'a pas répondu, fzReactif.js affiche l'heure de ces
     * données (« Données de 22 h 14 · mise à jour… »).
     *
     * Seulement pour un pool en saison (repêchage terminé) : un repêchage
     * qui commence ou avance ne se montre jamais de mémoire. Seulement au
     * début d'une visite : pendant la visite, l'instantané de l'onglet (cinq
     * minutes, effacé par toute écriture) reste la règle, pour qu'un échange
     * accepté ne réapparaisse jamais à l'état d'avant. Lié au nom
     * d'utilisateur : une autre personne connectée sur l'appareil ne le
     * voit pas.
     */
    const CLE_MEMOIRE = 'fzDraftMemoire';
    const MEMOIRE_MAX_MS = 24 * 60 * 60 * 1000;
    // Premier chargement de cet onglet ? Lu avant d'être posé.
    const nouvelleVisite = (() => {
        try {
            const deja = sessionStorage.getItem('fzVisite') === '1';
            sessionStorage.setItem('fzVisite', '1');
            return !deja;
        } catch { return false; }
    })();
    // Heure des données montrées de mémoire, tant que le serveur ne les a
    // pas confirmées ; null sinon.
    let ancienDepuis = null;

    function garderMemoire(texte) {
        try {
            if (texte.length > 1000000) { localStorage.removeItem(CLE_MEMOIRE); return; }
            localStorage.setItem(CLE_MEMOIRE, JSON.stringify({ u: utilisateur(), at: Date.now(), t: texte }));
        } catch { /* stockage plein ou indisponible : on s'en passe */ }
    }

    function oublierMemoire() {
        try { localStorage.removeItem(CLE_MEMOIRE); } catch { /* rien */ }
    }

    function lireMemoire() {
        try {
            const brut = localStorage.getItem(CLE_MEMOIRE);
            if (!brut) return null;
            const s = JSON.parse(brut);
            if (!s || s.u !== utilisateur() || typeof s.t !== 'string') return null;
            if (!(Date.now() - s.at < MEMOIRE_MAX_MS)) return null;
            return s;
        } catch { return null; }
    }

    /** Démarre sur l'instantané (ou la mémoire d'une visite) ; true s'il a servi. */
    function demarrerSurInstantane() {
        if (pageLieeAuDraft || pageDuRepechage) return false;
        let texte = lireInstantane();
        let depuis = null;
        if (!texte && nouvelleVisite) {
            const memoire = lireMemoire();
            if (memoire) { texte = memoire.t; depuis = memoire.at; }
        }
        if (!texte) return false;
        try {
            tousLesPools = JSON.parse(texte);
            construireMesPools();
            const nom = resoudreActif();
            const donnees = nom && tousLesPools[nom];
            if (!nom || !donnees || etatRepechage(donnees).etat === 'encours') throw new Error('instantané inutilisable');
            if (depuis !== null && etatRepechage(donnees).etat !== 'termine') throw new Error('mémoire réservée à la saison');
            empreinteDraft = `${utilisateur()}\n${texte}`;
            ancienDepuis = depuis;
            return true;
        } catch {
            tousLesPools = {};
            mesPools = [];
            empreinteDraft = '';
            return false;
        }
    }

    /**
     * Après un départ sur la mémoire : relire jusqu'à ce que le serveur
     * réponde. Un échec ne passe pas pour « rien de neuf » — la base peut
     * dormir. Une session expirée, elle, ne se montre pas de mémoire : on
     * oublie et on recharge, la page dira de se reconnecter.
     */
    const DELAIS_CONFIRMATION = [700, 1500, 3000, 5000, 10000, 20000, 30000, 60000];
    async function confirmerMemoire(essai = 0) {
        if (ancienDepuis === null) return rafraichir();
        try {
            if (await chargerDraft()) signalerDonnees();
            echec = null;
            return;
        } catch (erreur) {
            if (erreur.raison === 'session') {
                oublierMemoire();
                oublierInstantane();
                window.location.reload();
                return;
            }
            console.error('Relecture des pools impossible :', erreur);
        }
        const delai = DELAIS_CONFIRMATION[Math.min(essai, DELAIS_CONFIRMATION.length - 1)];
        setTimeout(() => confirmerMemoire(essai + 1), delai);
    }

    /**
     * Range des pools reçus un par un — `{ nom: vue }`, la forme de /draft et
     * de l'évènement socket `draftUpdated`. Renvoie true si quelque chose a
     * changé, false sinon, null si la charge est illisible.
     *
     * `draftUpdated` porte déjà la vue du pool qui vient de changer : chaque
     * onglet relisait pourtant /draft au complet — tous les pools du site —
     * à chaque choix d'un repêchage.
     */
    function appliquerPools(charge) {
        if (!charge || typeof charge !== 'object' || Array.isArray(charge)) return null;
        let change = false;
        for (const [nom, vue] of Object.entries(charge)) {
            if (!vue || typeof vue !== 'object') continue;
            // Un pool renommé arrive sous son nouveau nom : son ancien nom ne
            // doit pas rester à côté, comme un deuxième pool.
            for (const ancien of (Array.isArray(vue.anciensNoms) ? vue.anciensNoms : [])) {
                if (ancien !== nom && tousLesPools[ancien]) {
                    const { [ancien]: _retire, ...reste } = tousLesPools;
                    tousLesPools = reste;
                    change = true;
                }
            }
            const avant = tousLesPools[nom];
            if (avant && JSON.stringify(avant) === JSON.stringify(vue)) continue;
            tousLesPools = { ...tousLesPools, [nom]: vue };
            change = true;
        }
        if (change) {
            construireMesPools();
            oublierInstantane();
            // L'empreinte du dernier /draft complet ne décrit plus ce qu'on a
            // en main : la prochaine lecture complète sera prise pour neuve.
            empreinteDraft = '';
        }
        return change;
    }

    /** Relit UN pool (`/draft?pool=`) ; un 304 quand il n'a pas bougé. */
    async function chargerUnPool(nom) {
        const reponse = await fetch(`${BASE_URL}/draft?pool=${encodeURIComponent(nom)}`, { cache: 'no-cache' });
        if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
        return appliquerPools(await reponse.json()) === true;
    }

    function poolDeLUrl() {
        try {
            const valeur = new URLSearchParams(window.location.search).get('pool');
            // URLSearchParams a déjà décodé le nom, y compris ses « % » littéraux.
            return valeur || null;
        } catch { return null; }
    }

    function resoudreActif() {
        // Un lien gardé d'avant un renommage (?pool=ancien nom) mène au pool.
        const demande = nomActuel(poolDeLUrl());
        if (demande && estMembre(demande)) return demande;

        const memorise = localStorage.getItem(CLE_ACTIF);
        // Un pool quitté ou supprimé ne doit pas rester collé au contexte.
        if (memorise && estMembre(memorise)) return memorise;

        return poolParDefaut();
    }

    function memoriser(nom) {
        if (nom) {
            localStorage.setItem(CLE_ACTIF, nom);
            // draftActif.js et draftFini.js lisent encore cette clé.
            localStorage.setItem(CLE_DRAFT, nom);
        } else {
            localStorage.removeItem(CLE_ACTIF);
        }
    }

    /**
     * Préréglage synchrone, avant tout appel réseau.
     *
     * draftActif.js et draftFini.js lisent `draftClan` dès leur première
     * ligne : attendre /draft pour l'écrire arriverait trop tard, et un
     * lien de notification ouvrirait le repêchage du pool précédent.
     * L'appartenance n'est pas vérifiable ici ; le passage asynchrone
     * corrige au besoin juste après.
     */
    let prereglage = null;
    (function preregler() {
        prereglage = poolDeLUrl() || localStorage.getItem(CLE_ACTIF);
        if (prereglage) {
            localStorage.setItem(CLE_ACTIF, prereglage);
            localStorage.setItem(CLE_DRAFT, prereglage);
        }
    })();

    /** Pages dont le contenu est figé par la valeur lue au chargement. */
    const pageLieeAuDraft = /draftActif|draftFini/.test(window.location.pathname);

    /**
     * Écrans du repêchage lui-même : la salle de sélection et le panneau qui
     * y mène. Une fois le repêchage terminé, ils n'ont plus rien à offrir —
     * la salle ne prend plus de choix, repechage.html n'est qu'un renvoi — et
     * leur lien disparaît des barres de navigation (updateDraftLinkVisibility
     * dans navbar.js). On ferme aussi la porte ici : une URL reste tapable, et
     * un vieux favori ou lien de notification continue d'arriver.
     *
     * draftFini.html n'en fait pas partie : c'est l'archive des sélections,
     * elle n'a de sens qu'une fois le repêchage fini.
     */
    const pageDuRepechage = /repechage\.html|draftActif\.html/.test(window.location.pathname);

    /**
     * Le classement, lui, n'ouvre qu'à la fin du repêchage : c'est la même
     * porte, dans l'autre sens. Classer des effectifs à moitié bâtis ne
     * mesure rien d'autre que l'ordre des choix — celui qui a repêché en
     * premier mène, ce qui n'apprend rien à personne. Les barres de
     * navigation retirent déjà l'onglet (updateClassementLinkVisibility et
     * blocPages) ; ceci ferme l'URL tapée, le vieux favori et le lien
     * partagé.
     */
    const pageDuClassement = /classement\.html/.test(window.location.pathname);

    /** Échanges : rien à y faire tant qu'on n'est membre d'aucun pool. */
    const pageDesEchanges = /trade\.html/.test(window.location.pathname);

    /**
     * Vérifié au chargement seulement, jamais sur une mise à jour temps réel :
     * qui est présent au dernier choix doit voir le repêchage se terminer et
     * son récapitulatif (draftFinPopup.js), pas être éjecté à la seconde où le
     * tableau se complète.
     */
    function fermerLeRepechageSiTermine() {
        if (!pageDuRepechage || !actif) return false;
        const donnees = tousLesPools[actif];
        if (!donnees || etatRepechage(donnees).etat !== 'termine') return false;
        // replace : le bouton Retour ne doit pas ramener sur une porte fermée.
        window.location.replace('index.html');
        return true;
    }

    /**
     * Sans aucun pool, Classement et Échanges n'ont rien à montrer : pas
     * d'équipes à classer, personne avec qui échanger. Les barres de
     * navigation retirent déjà les onglets (navbar.js, poolNav.js) ; ceci
     * ferme l'URL tapée et le vieux favori. L'accueil, lui, propose de créer
     * ou de rejoindre un pool.
     *
     * Seulement si /draft a bien répondu : une panne réseau laisse mesPools
     * vide sans rien dire de l'appartenance réelle.
     */
    function fermerLesPagesDePoolSansPool(charge) {
        if (!charge || mesPools.length > 0) return false;
        if (!pageDuClassement && !pageDesEchanges) return false;
        window.location.replace('index.html');
        return true;
    }

    /**
     * Pendant le repêchage, classement.html renvoie à l'accueil — qui montre
     * déjà l'ordre des choix en direct et annonce l'ouverture du classement.
     * Le cas « aucun pool » est réglé plus haut (fermerLesPagesDePoolSansPool).
     */
    function fermerLeClassementSiRepechageEnCours() {
        if (!pageDuClassement || !actif) return false;
        const donnees = tousLesPools[actif];
        if (!donnees || etatRepechage(donnees).etat === 'termine') return false;
        window.location.replace('index.html');
        return true;
    }

    /**
     * Retire les paramètres de contexte de l'URL.
     *
     * Sans ce ménage, changer de pool sur une page arrivée par
     * ?pool=… reviendrait au pool précédent au premier rechargement :
     * l'URL l'emporte sur ce qui est mémorisé, et c'est voulu.
     */
    function urlSansContexte() {
        const url = new URL(window.location.href);
        url.searchParams.delete('pool');
        url.searchParams.delete('trade');
        return url.toString();
    }

    function initialiser() {
        if (chargement) return chargement;
        chargement = (async () => {
            if (!utilisateur()) { tousLesPools = {}; mesPools = []; actif = null; return API; }
            // Repartir de ce que la page précédente venait de lire ; la
            // relecture suit aussitôt, en arrière-plan.
            let charge = demarrerSurInstantane();
            if (charge) setTimeout(() => confirmerMemoire(), 0);
            // Quelques essais rapprochés : la base gratuite met une à
            // quelques secondes à se réveiller, et la première lecture qui
            // la réveille peut échouer. Une session expirée, elle, ne
            // s'arrangera pas en réessayant.
            for (let essai = 0; !charge; essai++) {
                try {
                    await chargerDraft();
                    charge = true;
                    echec = null;
                } catch (erreur) {
                    echec = erreur.raison === 'session' ? 'session' : 'reseau';
                    console.error('Chargement des pools impossible :', erreur);
                    if (echec === 'session' || essai >= DELAIS_ESSAIS.length) break;
                    await new Promise(r => setTimeout(r, DELAIS_ESSAIS[essai]));
                }
            }
            if (!charge) {
                // Le pool mémorisé reste en place : l'effacer ici faisait
                // oublier le pool actif à la moindre panne. On réessaie en
                // arrière-plan ; signalerDonnees() le rétablira.
                actif = null;
                if (echec === 'reseau') reessayerPlusTard();
                return API;
            }
            actif = resoudreActif();
            memoriser(actif);

            if (fermerLesPagesDePoolSansPool(charge)) return API;
            if (fermerLeRepechageSiTermine()) return API;
            if (fermerLeClassementSiRepechageEnCours()) return API;

            // Le préréglage a pu retenir un pool devenu inaccessible : ces
            // pages-là ont déjà démarré dessus, il faut les relancer.
            if (pageLieeAuDraft && prereglage && prereglage !== actif && actif) {
                if (!sessionStorage.getItem('fzPoolCorrige')) {
                    sessionStorage.setItem('fzPoolCorrige', '1');
                    window.location.reload();
                    return API;
                }
            }
            sessionStorage.removeItem('fzPoolCorrige');
            return API;
        })();
        return chargement;
    }

    // ==================== CHANGEMENT DE POOL ====================

    function notifier() {
        const donnees = API.data();
        abonnesChangement.forEach(fn => {
            try { fn(actif, donnees); } catch (e) { console.error(e); }
        });
        document.dispatchEvent(new CustomEvent('fz:poolchange', {
            detail: { pool: actif, data: donnees }
        }));
        // Compatibilité avec l'ancien évènement jQuery de poolSelector.js.
        if (window.jQuery) jQuery(document).trigger('activePoolChanged', [actif]);
    }

    /**
     * Change le pool actif.
     *
     * Par défaut la page se recharge : la plupart des écrans lisent le pool
     * une seule fois au démarrage, et un rechargement est plus sûr qu'un
     * rafraîchissement partiel approximatif. Les pages capables de se
     * remettre à jour toutes seules posent `window.FZ_POOL_EN_PLACE = true`.
     */
    function definir(nom, options) {
        const opts = options || {};
        if (!nom || nom === actif) return;
        if (!estMembre(nom)) return;

        actif = nom;
        memoriser(actif);

        if (opts.silencieux) return;

        if (opts.url) { window.location.href = opts.url; return; }

        if (window.FZ_POOL_EN_PLACE) {
            // L'URL peut encore désigner l'ancien pool ; la nettoyer évite
            // qu'un simple F5 défasse le choix qu'on vient de faire.
            history.replaceState(null, '', urlSansContexte());
            notifier();
            return;
        }

        window.location.replace(urlSansContexte());
    }

    /** Délais entre les essais du premier chargement (ms). */
    const DELAIS_ESSAIS = [700, 1500, 3000];

    /**
     * Après un premier chargement raté : relire en arrière-plan, de plus en
     * plus espacé, jusqu'à ce que ça passe. L'accueil montre un message
     * d'attente entre-temps, puis se redessine tout seul (onData).
     */
    function reessayerPlusTard(delai = 5000) {
        setTimeout(async () => {
            if (!echec) return;
            await rafraichir();
            if (echec === 'reseau') reessayerPlusTard(Math.min(delai * 2, 60000));
        }, delai);
    }

    async function rafraichir() {
        if (!utilisateur()) return;
        let change;
        const etaitEnEchec = !!echec;
        try {
            change = await chargerDraft();
            echec = null;
        } catch (erreur) {
            console.error('Rafraîchissement des pools impossible :', erreur);
            // Une page déjà chargée garde ses données : seul un échec du
            // premier chargement se signale.
            if (etaitEnEchec) {
                const avant = echec;
                echec = erreur.raison === 'session' ? 'session' : 'reseau';
                if (avant !== echec) signalerDonnees();
            }
            return;
        }
        if (etaitEnEchec) change = true;
        // Rien de neuf : ne pas réveiller les abonnés. La plupart redessinent
        // tout leur écran, ce qui perd le défilement en cours, referme ce qui
        // était ouvert et relance des appels réseau — pour le même contenu.
        if (!change) return;
        signalerDonnees();
    }

    /** Le filet et le retour sur l'onglet : seul le pool actif est relu. */
    async function rafraichirActif() {
        if (!utilisateur()) return;
        if (!actif) return rafraichir();
        let change;
        try {
            change = await chargerUnPool(actif);
        } catch (erreur) {
            console.error('Rafraîchissement du pool impossible :', erreur);
            return;
        }
        if (change) signalerDonnees();
    }

    /** Les données ont changé : prévenir les abonnés. */
    function signalerDonnees() {
        // Le pool actif a pu disparaître entre-temps (départ, suppression).
        if (actif && !estMembre(actif)) {
            // Renommé : on reste dessus, sous son nouveau nom.
            const renomme = nomActuel(actif);
            actif = estMembre(renomme) ? renomme : poolParDefaut();
            memoriser(actif);
            notifier();
        } else if (!actif && !echec && mesPools.length > 0) {
            // Les pools arrivent après un premier chargement raté.
            actif = resoudreActif();
            memoriser(actif);
            notifier();
        }
        const donnees = API.data();
        abonnesDonnees.forEach(fn => {
            try { fn(actif, donnees); } catch (e) { console.error(e); }
        });
    }

    // Les mises à jour temps réel du serveur gardent la liste fraîche sans
    // qu'aucune page n'ait à s'en occuper.
    function brancherSocket() {
        if (brancherSocket.branche) return;

        // socket.io est chargé en bas de page (et peut tarder, voire ne
        // jamais arriver derrière un proxy). Abandonner en silence au
        // premier essai laissait l'Accueil figé sur un tour périmé jusqu'à
        // un rechargement manuel : on réessaie, puis le filet plus bas prend
        // le relais si la bibliothèque ne vient jamais.
        const socket = window.fzSocketPartage();
        if (!socket) {
            brancherSocket.essais = (brancherSocket.essais || 0) + 1;
            if (brancherSocket.essais <= 40) setTimeout(brancherSocket, 250);
            return;
        }
        // La connexion a pu être ouverte avant nous (la salle de repêchage
        // l'ouvre à son chargement) : on s'y branche au lieu d'en ouvrir une
        // autre, et sans perdre nos propres écoutes.
        brancherSocket.branche = true;

        try {
            socket.on('draftUpdated', (charge) => {
                const change = appliquerPools(charge);
                if (change === null) rafraichir();
                else if (change) signalerDonnees();
            });
            // Une coupure (veille du téléphone, changement de réseau) fait
            // manquer les évènements émis pendant l'absence : on resynchronise
            // à la reconnexion, pas seulement au premier branchement. Relecture
            // complète : un pool rejoint ou quitté pendant l'absence compte.
            let dejaConnecte = !!socket.connected;
            socket.on('connect', () => {
                if (dejaConnecte) rafraichir();
                dejaConnecte = true;
            });
        } catch { /* socket indisponible : le filet ci-dessous prend le relais */ }
    }

    /**
     * Filet de sécurité pendant un repêchage.
     *
     * Un choix manqué — socket jamais établi, évènement perdu, onglet en
     * arrière-plan — laissait la page sur un tour périmé jusqu'à ce que
     * l'utilisateur recharge lui-même. La salle de repêchage avait déjà son
     * sondage (7 s, draftActif.js) ; l'Accueil, non. On le pose ici pour que
     * toutes les pages en profitent, et seulement quand il sert : repêchage
     * en cours et onglet visible.
     */
    function filetRepechage() {
        const enRepechage = () => {
            const donnees = API.data();
            return !!donnees && etatRepechage(donnees).etat === 'encours';
        };
        // Le pool actif seulement : c'est lui que le filet surveille, et sa
        // relecture est un 304 de quelques octets tant qu'il n'a pas bougé.
        setInterval(() => {
            if (document.hidden || !enRepechage()) return;
            rafraichirActif();
        }, 20000);
        // Revenir sur l'onglet doit montrer l'état réel, pas celui d'il y a
        // dix minutes.
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && enRepechage()) rafraichirActif();
        });
    }
    filetRepechage();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(brancherSocket, 0));
    } else {
        setTimeout(brancherSocket, 0);
    }

    // ==================== API PUBLIQUE ====================

    const API = {
        /** Promesse résolue une fois /draft chargé et le pool actif déterminé. */
        ready: initialiser,

        /** Nom du pool actif, ou null si l'utilisateur n'est dans aucun pool. */
        get: () => actif,

        /**
         * null si les pools ont bien été lus ; sinon 'reseau' ou 'session'.
         * Quand ce n'est pas null, `get()` vaut null sans que la personne
         * soit sans pool : ne pas lui proposer d'en créer un.
         */
        failed: () => echec,

        /**
         * Heure (ms) des données montrées de mémoire tant que le serveur ne
         * les a pas confirmées ; null quand elles sont fraîches.
         */
        since: () => ancienDepuis,

        /** Oublie la mémoire de l'appareil (déconnexion). */
        forget: () => { oublierMemoire(); oublierInstantane(); },

        /** Données du pool actif. */
        data: () => (actif ? tousLesPools[actif] : null) || null,

        /** Équipe de l'utilisateur dans le pool actif. */
        team: () => {
            const entree = mesPools.find(p => p.name === actif);
            return entree ? { name: entree.teamName, data: entree.teamData } : null;
        },

        /** Tous les pools dont l'utilisateur est membre. */
        mine: () => mesPools.slice(),

        /** Tous les pools connus, y compris ceux qu'on n'a pas rejoints. */
        all: () => tousLesPools,

        set: definir,
        refresh: rafraichir,

        /** S'abonner au changement de pool actif. */
        on: fn => { if (typeof fn === 'function') abonnesChangement.push(fn); },

        /** S'abonner au rafraîchissement des données (socket, rechargement). */
        onData: fn => { if (typeof fn === 'function') abonnesDonnees.push(fn); },

        // Helpers partagés
        draftState: etatRepechage,
        teamOf: equipeDe,
        hasRoster: aUnEffectif,
        isMember: estMembre,
        draftDate: dateRepechage,
        timeUntil: delaiAvant,
        toDateInput: versChampDate,
        fromDateInput: depuisChampDate,

        /** Vignette d'un pool : son image, sinon l'image générique. */
        image: data => (data && data.imageUrl) ? data.imageUrl : 'Icons/grayGroup.png',

        BASE_URL
    };

    window.FZPool = API;

    /** Les moyennes de FPts de ces joueurs, au barème du pool actif. */
    window.fzStatsDuPool = joueurs => {
        const bareme = (API.data() || {}).bareme;
        return bareme && window.statsSelonBareme ? joueurs.map(p => statsSelonBareme(p, bareme)) : joueurs;
    };
    initialiser();
})();
