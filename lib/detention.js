/**
 * La valeur d'un joueur au pool, pour l'Aperçu de sa fiche (andy,
 * 2026-12-21) : sa moyenne de FPts par match, son rang à son poste pour
 * cette moyenne, et le pourcentage des pools qui l'ont.
 *
 * Le pourcentage. Le site n'a encore qu'une poignée de pools au repêchage
 * terminé, de 2 à 13 équipes : « pris dans 4 pools sur 9 » bouge de 11 points
 * au moindre choix, et un pool de 2 équipes ne garde que l'élite. On part
 * donc de ce qu'il devrait être, puis on laisse le vrai compte prendre le
 * dessus à mesure que les pools s'ajoutent :
 *   - le modèle : pour chaque pool compté, la chance qu'un joueur de son
 *     rang y soit pris, vu le nombre d'équipes et de places à son poste
 *     (banc compris ; une recrue peut aussi prendre une place de recrue) ;
 *     la moyenne de ces chances ;
 *   - le vrai compte, mêlé au modèle comme s'il valait POIDS_MODELE pools :
 *     (pris + POIDS_MODELE × modèle) / (pools + POIDS_MODELE).
 * Avec 9 pools, le vrai compte pèse un peu plus de la moitié ; avec 50,
 * 86 %.
 *
 * Le rang du modèle suit une moyenne lissée (dix matchs de la médiane du
 * poste), pour qu'un joueur à deux matchs ne passe pas devant les vedettes.
 * Le rang affiché, lui, est celui de la vraie moyenne, parmi les joueurs qui
 * ont assez joué.
 *
 * Partagé : le serveur compte les pools (resumerPools), la fiche calcule le
 * reste avec les relevés que la page a déjà.
 */
(function () {
    'use strict';

    const POIDS_MODELE = 8;
    const LISSAGE = 10;
    /** Le pool ordinaire du site (config par défaut), quand aucun ne compte encore. */
    const FORMAT_DEFAUT = { equipes: 10, F: 6, D: 4, G: 1, R: 1, banc: 0 };
    const GROUPES = { F: 'attaquants', D: 'défenseurs', G: 'gardiens' };

    function groupeDe(position) {
        const p = String(position || '').toUpperCase();
        return p === 'G' ? 'G' : p === 'D' ? 'D' : 'F';
    }

    /** La vraie moyenne de FPts par match du relevé, ou null sans match. */
    function moyenneFpts(p) {
        const n = Number(p && p.fptsMatchs);
        const fpts = Number(p && p.fpts);
        return n > 0 && Number.isFinite(fpts) ? fpts / n : null;
    }

    function idDe(p) { return p && p.playerId != null ? String(p.playerId) : null; }

    function mediane(valeurs) {
        if (!valeurs.length) return 0;
        const v = [...valeurs].sort((a, b) => a - b);
        const m = Math.floor(v.length / 2);
        return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
    }

    /** Assez de matchs pour être classé : le quart du plus actif du poste, 3 au moins. */
    function seuilDe(joueurs) {
        const plus = joueurs.reduce((m, p) => Math.max(m, Number(p.fptsMatchs) || 0), 0);
        return Math.max(3, Math.ceil(plus / 4));
    }

    /**
     * Le rang de la vraie moyenne au poste.
     * Renvoie { moyenne, rang (null s'il n'a pas assez joué), sur, groupe,
     * recrue, libelle, seuil, egalite } ; null si le relevé n'a pas de moyennes.
     */
    function rangAuPoste(joueurs, id) {
        const tous = Array.isArray(joueurs) ? joueurs : [];
        const lui = tous.find(p => idDe(p) === String(id));
        if (!lui || !tous.some(p => moyenneFpts(p) != null)) return null;
        const groupe = groupeDe(lui.position);
        // Une recrue (andy, 2026-12-21) se classe parmi les recrues : les
        // patineurs entre eux, les gardiens entre eux. Seule recrue de sa
        // famille avec une moyenne : on revient au rang à son poste.
        const famille = p => (groupeDe(p.position) === 'G') === (groupe === 'G');
        const recrues = lui.isRookie === true
            ? tous.filter(p => p.isRookie === true && famille(p) && moyenneFpts(p) != null) : [];
        const recrue = recrues.length > 1;
        const memes = recrue ? recrues
            : tous.filter(p => groupeDe(p.position) === groupe && moyenneFpts(p) != null);
        const seuil = seuilDe(memes);
        const classes = memes.filter(p => Number(p.fptsMatchs) >= seuil);
        const moyenne = moyenneFpts(lui);
        const classe = moyenne != null && Number(lui.fptsMatchs) >= seuil;
        const egaux = classe ? classes.filter(p => moyenneFpts(p) === moyenne).length : 0;
        return {
            moyenne, groupe, recrue, libelle: recrue ? 'recrues' : GROUPES[groupe], seuil, sur: classes.length,
            rang: classe ? classes.filter(p => moyenneFpts(p) > moyenne).length + 1 : null,
            egalite: egaux > 1
        };
    }

    /**
     * La valeur qui range les joueurs pour le modèle : la moyenne lissée par
     * LISSAGE matchs de la médiane du poste. Un joueur sans match vaut la
     * médiane.
     */
    function valeursLissees(joueurs) {
        const parGroupe = { F: [], D: [], G: [] };
        for (const p of joueurs) parGroupe[groupeDe(p.position)].push(p);
        const valeurs = new Map();
        for (const liste of Object.values(parGroupe)) {
            const prior = mediane(liste.filter(p => Number(p.fptsMatchs) >= seuilDe(liste))
                .map(moyenneFpts).filter(v => v != null));
            for (const p of liste) {
                const n = Number(p.fptsMatchs) || 0;
                const fpts = Number(p.fpts) || 0;
                valeurs.set(p, (fpts + LISSAGE * prior) / (n + LISSAGE));
            }
        }
        return valeurs;
    }

    /** Chance d'être pris quand on est `rang`e et que le pool en garde `places`. */
    function chancePris(rang, places) {
        if (!(places > 0)) return 0;
        const pente = Math.max(1, 0.15 * places);
        return 1 / (1 + Math.exp((rang - places - 0.5) / pente));
    }

    /**
     * Le pourcentage des pools qui l'ont, ou devraient l'avoir.
     *   resume : { pools, formats: [{ equipes, F, D, G, R, banc }], detenus: { id: n } }
     *            (ce que renvoie /players/detention ; null = aucun compte).
     * Renvoie { pct (0-100), pris, pools, modele (0-1) } ou null sans moyennes.
     */
    function pourcentageDetenu(joueurs, id, resume) {
        const tous = (Array.isArray(joueurs) ? joueurs : []).filter(p => idDe(p) != null);
        const lui = tous.find(p => idDe(p) === String(id));
        if (!lui || !tous.some(p => moyenneFpts(p) != null)) return null;
        return pourcentageDe(tous, valeursLissees(tous), lui, resume);
    }

    /**
     * Le pourcentage de chaque joueur du relevé, d'un coup (le tri « % détenu »
     * de la page Joueurs) : Map id → pct. Vide sans moyennes.
     */
    function pourcentagesDetenus(joueurs, resume) {
        const tous = (Array.isArray(joueurs) ? joueurs : []).filter(p => idDe(p) != null);
        const resultats = new Map();
        if (!tous.some(p => moyenneFpts(p) != null)) return resultats;
        const valeurs = valeursLissees(tous);
        for (const p of tous) resultats.set(idDe(p), pourcentageDe(tous, valeurs, p, resume).pct);
        return resultats;
    }

    function pourcentageDe(tous, valeurs, lui, resume) {
        const id = idDe(lui);
        const groupe = groupeDe(lui.position);
        const sienne = valeurs.get(lui);
        const rangDans = liste => liste.filter(p => valeurs.get(p) > sienne).length + 1;
        const rangPoste = rangDans(tous.filter(p => groupeDe(p.position) === groupe));
        const rangRecrue = lui.isRookie ? rangDans(tous.filter(p => p.isRookie)) : null;

        const formats = resume && Array.isArray(resume.formats) && resume.formats.length
            ? resume.formats : [FORMAT_DEFAUT];
        const chances = formats.map(f => {
            const equipes = Number(f.equipes) || 0;
            const partants = (Number(f.F) || 0) + (Number(f.D) || 0) + (Number(f.G) || 0);
            const aPoste = Number(f[groupe]) || 0;
            // Le banc se partage entre les postes comme l'alignement.
            const banc = partants ? (Number(f.banc) || 0) * aPoste / partants : 0;
            const poste = chancePris(rangPoste, equipes * (aPoste + banc));
            const recrue = rangRecrue != null ? chancePris(rangRecrue, equipes * (Number(f.R) || 0)) : 0;
            return Math.max(poste, recrue);
        });
        const modele = chances.reduce((s, c) => s + c, 0) / chances.length;
        const pools = Math.max(0, Number(resume && resume.pools) || 0);
        const pris = Math.min(pools, Math.max(0, Number(resume && resume.detenus && resume.detenus[String(id)]) || 0));
        const part = (pris + POIDS_MODELE * modele) / (pools + POIDS_MODELE);
        return { pct: Math.round(part * 100), pris, pools, modele };
    }

    // ─── Serveur : le compte des pools ────────────────────────────────────

    const CATEGORIES = ['offensive', 'defensive', 'goalie', 'rookie'];

    function nomDe(p) {
        if (typeof p === 'string') return p.trim() || null;
        const nom = p && (p.skaterFullName || p.goalieFullName || p.playerName || p.nom || p.name);
        return typeof nom === 'string' ? (nom.trim() || null) : null;
    }

    /**
     * Les pools qui comptent, leurs formats et qui ils ont pris.
     *   pools   : { nom: données du pool }
     *   joueurs : les relevés (playerId, playerName) qui donnent l'identifiant
     *   options : { saison: '20262027', complet: pool => bool, cle: nom => clé }
     * Un pool compte s'il a au moins 2 équipes, un repêchage terminé et la
     * saison en cours (saisonRepechage, posée à chaque départ de repêchage,
     * ou season d'un repêchage instantané) : un vieux pool sans saison garde
     * des alignements d'une autre année. Un joueur ne compte qu'une fois par
     * pool (alignement, banc ou liste des blessés).
     */
    function resumerPools(pools, joueurs, options = {}) {
        const cle = options.cle || (n => String(n || '').toLowerCase());
        const complet = options.complet || (() => true);
        const ids = new Map();
        for (const p of joueurs || []) {
            if (p && p.playerId != null && p.playerName) ids.set(cle(p.playerName), String(p.playerId));
        }
        const formats = [];
        const detenus = {};
        for (const pool of Object.values(pools || {})) {
            if (!pool || !pool.teams || typeof pool.teams !== 'object') continue;
            const saison = pool.saisonRepechage || pool.season;
            if (options.saison && String(saison) !== String(options.saison)) continue;
            const equipes = Object.values(pool.teams).filter(e => e && Array.isArray(e.members) && e.members.length);
            if (equipes.length < 2) continue;
            let ok = false;
            try { ok = Boolean(complet(pool)); } catch (_) { ok = false; }
            if (!ok) continue;
            const c = pool.config || {};
            const banc = pool.poolMode === 'head-to-head' ? Math.max(0, Math.min(5, parseInt(c.numBench, 10) || 0)) : 0;
            formats.push({
                equipes: equipes.length, F: Number(c.numOffensive) || 0, D: Number(c.numDefensive) || 0,
                G: Number(c.numGoalies) || 0, R: Number(c.numRookies) || 0, banc
            });
            const vus = new Set();
            for (const e of equipes) {
                const listes = CATEGORIES.map(k => e[k] || []).concat([e.bench || [], e.ir || []]);
                for (const liste of listes) {
                    for (const p of Array.isArray(liste) ? liste : []) {
                        const id = ids.get(cle(nomDe(p)));
                        if (id) vus.add(id);
                    }
                }
            }
            for (const id of vus) detenus[id] = (detenus[id] || 0) + 1;
        }
        return { pools: formats.length, formats, detenus };
    }

    const api = {
        POIDS_MODELE, FORMAT_DEFAUT,
        groupeDe, moyenneFpts, seuilDe, rangAuPoste, pourcentageDetenu, pourcentagesDetenus, chancePris, resumerPools
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else if (typeof window !== 'undefined') window.FZDetention = api;
})();
