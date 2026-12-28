/**
 * Les réglages d'un pool : ce qui se choisit, ce qui peut encore changer, et
 * comment le dire en une ligne.
 *
 * La page Création, la fiche « Réglages » du pool et le serveur lisent la même
 * liste : un réglage validé à la création l'est de la même façon quand
 * l'organisateur le change ensuite.
 *
 * Quand un réglage se fige :
 *   - `creation`  : le mode de jeu, tout le pool est bâti dessus ;
 *   - `repechage` : participants, alignement, barème, agents libres,
 *     repêchage automatique — les équipes choisissent leurs joueurs d'après
 *     ces règles, elles ne changent plus ensuite ;
 *   - `series`    : les séries du tête-à-tête, jusqu'à ce qu'elles commencent ;
 *   - `toujours`  : les échanges.
 *
 * Pur : chargé tel quel par le navigateur et par le serveur.
 */

'use strict';

(function () {
    const serveur = typeof module !== 'undefined' && module.exports;
    const quotas = serveur ? require('./quotasPool.js') : window.FZQuotas;
    const bareme = serveur ? require('./scoring.js') : window;

    const H2H = 'head-to-head';
    const PARTICIPANTS_PAR_DEFAUT = 10;

    /** L'alignement offert par défaut, et ses étiquettes. */
    const ALIGNEMENT = [
        { cle: 'numOffensive', tag: 'ATT', nom: 'Attaquants', defaut: 6 },
        { cle: 'numDefensive', tag: 'DÉF', nom: 'Défenseurs', defaut: 4 },
        { cle: 'numGoalies', tag: 'GAR', nom: 'Gardiens', defaut: 1 },
        { cle: 'numRookies', tag: 'REC', nom: 'Recrues', defaut: 1 },
        { cle: 'numTeams', tag: 'ÉQ', nom: 'Équipes LNH', defaut: 1 }
    ];
    const BANC = { cle: 'numBench', tag: 'BANC', nom: 'Joueurs de banc', defaut: 2 };

    /** Séries du tête-à-tête : les 4 premiers, sur les 2 dernières semaines. */
    const SERIES = { equipes: 4, semaines: 2 };

    /** Agents libres du cumulatif : changements permis par équipe et par saison. */
    const LIMITES_AGENTS = [5, 10, 20];
    const LIMITE_AGENTS_PAR_DEFAUT = 10;

    /** Ce que l'organisateur peut changer, et jusqu'à quand. */
    const ECHEANCES = {
        participants: 'repechage',
        alignement: 'repechage',
        bareme: 'repechage',
        agentsLibres: 'repechage',
        draftAuto: 'repechage',
        series: 'series',
        echanges: 'toujours'
    };

    const estH2H = pool => (pool && pool.poolMode) === H2H;
    const commence = pool => !!(pool && Array.isArray(pool.draftOrder) && pool.draftOrder.length > 0);

    /** Combien de personnes sont déjà dans le pool. */
    function inscrits(pool) {
        const noms = new Set();
        Object.values((pool && pool.teams) || {}).forEach(e => ((e && e.members) || []).forEach(m => m && noms.add(m)));
        return noms.size;
    }

    /** Les séries sont-elles lancées (têtes de série posées) ? */
    const seriesCommencees = pool => !!(pool && pool.h2hData && pool.h2hData.series);

    /** Ce réglage peut-il encore changer dans ce pool ? */
    function modifiable(pool, cle) {
        const echeance = ECHEANCES[cle];
        if (!echeance || !pool || pool.instant === true) return false;
        if ((cle === 'bareme' || cle === 'series') && !estH2H(pool)) return false;
        if (cle === 'agentsLibres' && estH2H(pool)) return false;
        if (echeance === 'repechage') return !commence(pool);
        if (echeance === 'series') return !seriesCommencees(pool);
        return true;
    }

    /**
     * Le plafond de participants : 2 à 20, pair en tête-à-tête (les duels se
     * jouent à deux), jamais sous le nombre de personnes déjà entrées.
     */
    function lireParticipants(valeur, { h2h = false, minimum = 2 } = {}) {
        const n = parseInt(valeur, 10) || PARTICIPANTS_PAR_DEFAUT;
        let plafond = Math.min(quotas.PARTICIPANTS_MAX, Math.max(2, minimum, n));
        if (h2h && plafond % 2 !== 0) plafond += 1;
        return plafond;
    }

    /**
     * L'alignement demandé, borné par ce que la réserve de joueurs peut
     * fournir à un pool de cette taille (lib/quotasPool.js). Le banc n'existe
     * qu'en tête-à-tête : un cumulatif compte déjà chaque point de la saison.
     */
    function lireAlignement(config, { plafond, h2h = false } = {}) {
        const maximums = quotas.maximumsPour(plafond);
        const lu = {};
        for (const { cle, defaut } of ALIGNEMENT) {
            const n = parseInt((config || {})[cle], 10);
            lu[cle] = Number.isFinite(n) ? Math.min(maximums[cle], Math.max(0, n)) : defaut;
        }
        const banc = parseInt((config || {})[BANC.cle], 10);
        if (h2h && Number.isFinite(banc) && banc > 0) lu[BANC.cle] = Math.min(banc, maximums[BANC.cle]);
        return lu;
    }

    /** `{ max }` si l'option est active, null sinon. */
    function lireAgentsLibres(valeur) {
        if (valeur == null || valeur === false || Number(valeur) === 0) return null;
        const n = Number(typeof valeur === 'object' ? valeur.max : valeur);
        return { max: LIMITES_AGENTS.includes(n) ? n : LIMITE_AGENTS_PAR_DEFAUT };
    }

    const taille = alignement => ALIGNEMENT.reduce((n, { cle }) => n + (Number(alignement[cle]) || 0), 0);

    /**
     * Applique les réglages demandés sur `data`. Les clés absentes ne bougent
     * pas ; une clé figée est refusée, sans rien changer d'autre.
     *
     * Renvoie { ok, changes: [cle…] } ou { ok: false, code, message }.
     */
    function appliquer(data, corps) {
        const demande = corps || {};
        const demandees = Object.keys(ECHEANCES).filter(cle => demande[cle] !== undefined);
        const figee = demandees.find(cle => !modifiable(data, cle));
        if (figee) {
            return {
                ok: false, code: 409,
                message: ECHEANCES[figee] === 'series' && estH2H(data)
                    ? 'Les séries sont commencées : ce réglage ne change plus.'
                    : 'Ce réglage est fixé depuis le repêchage.'
            };
        }
        const h2h = estH2H(data);
        const suite = {};

        const plafond = demande.participants !== undefined
            ? lireParticipants(demande.participants, { h2h, minimum: inscrits(data) })
            : Number(data.maxPlayers) || PARTICIPANTS_PAR_DEFAUT;
        if (demande.participants !== undefined) suite.maxPlayers = plafond;

        // Un pool qui grandit peut demander plus de joueurs que la réserve :
        // l'alignement est revu avec le nouveau plafond, demandé ou non.
        if (demande.alignement !== undefined || demande.participants !== undefined) {
            const actuel = data.config || {};
            const lu = lireAlignement({ ...actuel, ...(demande.alignement || {}) }, { plafond, h2h });
            if (taille(lu) < 1) return { ok: false, code: 400, message: "L'alignement doit compter au moins un joueur." };
            const { numBench, ...reste } = actuel;
            suite.config = { ...reste, ...lu };
        }
        if (demande.bareme !== undefined) suite.bareme = bareme.cleBareme(String(demande.bareme));
        if (demande.series !== undefined) suite.series = demande.series === true;
        if (demande.agentsLibres !== undefined) suite.agentsLibres = lireAgentsLibres(demande.agentsLibres);
        if (demande.draftAuto !== undefined) suite.draftAuto = demande.draftAuto === true;
        if (demande.echanges !== undefined) suite.allowTrades = demande.echanges === true;

        const avant = new Map(resume(data).map(l => [l.cle, l.valeur]));
        Object.assign(data, suite);
        const changes = resume(data).filter(l => l.cle in ECHEANCES && avant.get(l.cle) !== l.valeur);
        return { ok: true, changes };
    }

    /** « 6 ATT · 4 DÉF · 1 GAR » */
    function phraseAlignement(pool) {
        const c = (pool && pool.config) || {};
        const cases = ALIGNEMENT.map(p => ({ ...p, n: c[p.cle] != null ? Number(c[p.cle]) : p.defaut }));
        if (estH2H(pool)) cases.push({ ...BANC, n: Number(c[BANC.cle]) || 0 });
        return cases.filter(p => p.n > 0).map(p => `${p.n}\u00a0${p.tag}`).join(' · ');
    }

    function alignementStandard(pool) {
        const c = (pool && pool.config) || {};
        return ALIGNEMENT.every(p => c[p.cle] == null || Number(c[p.cle]) === p.defaut)
            && (!estH2H(pool) || (Number(c[BANC.cle]) || 0) === BANC.defaut);
    }

    /** « Modifiable jusqu’au repêchage », « Fixé depuis le repêchage »… */
    function phraseEcheance(pool, cle) {
        const echeance = ECHEANCES[cle] || 'creation';
        if (pool && pool.instant === true) return 'Fixé à la création';
        if (echeance === 'toujours') return 'Modifiable en tout temps';
        if (echeance === 'repechage') return modifiable(pool, cle) ? 'Modifiable jusqu’au repêchage' : 'Fixé depuis le repêchage';
        if (echeance === 'series') return modifiable(pool, cle) ? 'Modifiable jusqu’aux séries' : 'Fixé depuis le début des séries';
        return 'Fixé à la création';
    }

    /**
     * Les réglages du pool, ligne par ligne :
     * [{ cle, label, valeur, standard, modifiable, echeance }].
     *
     * `standard` : la valeur que Fantazy propose. Ce qui s'en écarte est mis en
     * avant dans la fiche — c'est ce qu'il faut savoir avant de repêcher.
     */
    function resume(pool) {
        if (!pool) return [];
        const h2h = estH2H(pool);
        const lignes = [];
        const ligne = (cle, label, valeur, standard = true) => lignes.push({
            cle, label, valeur, standard, modifiable: modifiable(pool, cle), echeance: phraseEcheance(pool, cle)
        });

        ligne('mode', 'Mode de jeu', h2h ? 'Tête-à-tête' : 'Cumulatif');
        ligne('participants', 'Participants', `${Number(pool.maxPlayers) || PARTICIPANTS_PAR_DEFAUT} maximum`);
        ligne('alignement', 'Alignement', phraseAlignement(pool), alignementStandard(pool));
        if (h2h) {
            const cle = bareme.cleBareme(pool);
            ligne('bareme', 'Barème', bareme.BAREMES[cle].nom, cle === bareme.BAREME_PAR_DEFAUT);
            ligne('series', 'Séries', pool.series === true ? 'Les 4 premiers, 2 dernières semaines' : 'Aucune', pool.series === true);
        } else {
            const max = pool.agentsLibres && Number(pool.agentsLibres.max);
            ligne('agentsLibres', 'Agents libres', max ? `${max} par équipe pour la saison` : 'Aucun', !max);
        }
        ligne('echanges', 'Échanges', pool.allowTrades !== false ? 'Permis' : 'Interdits', pool.allowTrades !== false);
        if (pool.instant !== true) {
            ligne('draftAuto', 'Repêchage', pool.draftAuto === true ? 'Automatique' : 'Chacun ses choix', pool.draftAuto !== true);
        }
        return lignes;
    }

    const api = {
        ALIGNEMENT, BANC, SERIES, LIMITES_AGENTS, LIMITE_AGENTS_PAR_DEFAUT, ECHEANCES,
        estH2H, inscrits, modifiable, lireParticipants, lireAlignement, lireAgentsLibres,
        appliquer, resume, phraseAlignement
    };
    if (serveur) module.exports = api;
    else window.FZReglages = api;
})();
