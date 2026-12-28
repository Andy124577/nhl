/**
 * Le repêchage d'essai : une salle pour se pratiquer, seul contre des
 * équipes automatiques, avec les règles du pool. Rien n'est enregistré :
 * tout se joue dans la page (essai-repechage.html).
 *
 * Mêmes règles que la vraie salle : ordre en serpentin (lib/draft.js), mêmes
 * catégories et quotas, même banc (lib/poolOps.js, categoriesOuvertes). Un
 * test vérifie que l'ordre reste celui du serveur.
 *
 * Pur : le bassin et le hasard arrivent en argument.
 */

'use strict';

(function () {
    const CATEGORIES = [
        ['offensive', 'numOffensive'], ['defensive', 'numDefensive'], ['goalie', 'numGoalies'],
        ['rookie', 'numRookies'], ['teams', 'numTeams']
    ];

    /** L'ordre des tours : serpentin, simple alternance à deux équipes. */
    function ordreSerpentin(equipes, rondes) {
        const ordre = [];
        for (let r = 0; r < rondes; r++) {
            for (let i = 0; i < equipes; i++) ordre.push(equipes > 2 && r % 2 ? equipes - 1 - i : i);
        }
        return ordre;
    }

    const quota = (config, cle) => Math.max(0, parseInt((config || {})[cle], 10) || 0);

    /**
     * Ouvre un essai.
     *
     *   config  : l'alignement du pool ({ numOffensive, … })
     *   banc    : ses places de banc
     *   equipes : combien d'équipes repêchent
     *   maPlace : mon rang dans l'ordre, à partir de 0
     *   bassin  : [{ nom, categorie, valeur, … }]
     */
    function ouvrir({ config, banc = 0, equipes, maPlace = 0, bassin }) {
        const quotas = Object.fromEntries(CATEGORIES.map(([c, cle]) => [c, quota(config, cle)]));
        const rondes = Object.values(quotas).reduce((a, b) => a + b, 0) + banc;
        // Ce que vaut un choix : ses points de plus que le premier joueur
        // laissé pour compte à sa position. Sans cela, les gardiens et les
        // clubs, qui ont tous beaucoup de points, partiraient avant McDavid.
        const seuil = {};
        for (const [c] of CATEGORIES) {
            const valeurs = bassin.filter(f => f.categorie === c).map(f => f.valeur).sort((a, b) => b - a);
            const extra = c === 'offensive' ? Math.ceil(banc / 2) : c === 'defensive' ? Math.floor(banc / 2) : 0;
            seuil[c] = valeurs.length ? valeurs[Math.min(valeurs.length - 1, equipes * (quotas[c] + extra))] : 0;
        }
        return {
            quotas, banc, rondes, maPlace,
            ordre: ordreSerpentin(equipes, rondes),
            tour: 0,
            equipes: Array.from({ length: equipes }, () => ({ offensive: [], defensive: [], goalie: [], rookie: [], teams: [], bench: [] })),
            libres: bassin.map(f => ({ ...f, gain: f.valeur - seuil[f.categorie] })).sort((a, b) => b.gain - a.gain),
            choix: []
        };
    }

    const fini = essai => essai.tour >= essai.ordre.length;
    const equipeAuTour = essai => (fini(essai) ? null : essai.ordre[essai.tour]);
    const monTour = essai => equipeAuTour(essai) === essai.maPlace;

    /** Les catégories où cette équipe peut encore choisir ; le banc rouvre celles des patineurs. */
    function ouvertes(essai, i) {
        const e = essai.equipes[i];
        const banc = e.bench.length < essai.banc;
        const libre = c => e[c].length < essai.quotas[c];
        return {
            offensive: banc || libre('offensive'), defensive: banc || libre('defensive'), rookie: banc || libre('rookie'),
            goalie: libre('goalie'), teams: libre('teams')
        };
    }

    /** L'équipe au tour prend ce joueur. Renvoie le choix, ou null s'il n'est pas permis. */
    function choisir(essai, nom) {
        const i = equipeAuTour(essai);
        const k = essai.libres.findIndex(f => f.nom === nom);
        if (i == null || k < 0 || !ouvertes(essai, i)[essai.libres[k].categorie]) return null;
        const [fiche] = essai.libres.splice(k, 1);
        const equipe = essai.equipes[i];
        const auBanc = equipe[fiche.categorie].length >= essai.quotas[fiche.categorie];
        equipe[auBanc ? 'bench' : fiche.categorie].push(fiche);
        const choix = { numero: essai.tour + 1, equipe: i, fiche, auBanc };
        essai.choix.push(choix);
        essai.tour++;
        return choix;
    }

    /** Une équipe automatique choisit parmi les trois meilleurs choix qui lui restent, le premier le plus souvent. */
    function choisirAuto(essai, alea = Math.random) {
        const permis = ouvertes(essai, equipeAuTour(essai));
        const meilleurs = essai.libres.filter(f => permis[f.categorie]).slice(0, 3);
        if (!meilleurs.length) { essai.tour++; return null; }
        const tirage = alea();
        return choisir(essai, (meilleurs[tirage < 0.6 ? 0 : tirage < 0.85 ? 1 : 2] || meilleurs[0]).nom);
    }

    /** Les équipes par points projetés de leurs partants, de la première à la dernière. */
    function bilan(essai) {
        return essai.equipes.map((e, i) => ({
            equipe: i,
            points: CATEGORIES.reduce((n, [c]) => n + e[c].reduce((m, f) => m + f.valeur, 0), 0)
        })).sort((a, b) => (b.points - a.points) || (a.equipe - b.equipe)).map((l, r) => ({ ...l, rang: r + 1 }));
    }

    const api = { CATEGORIES, ordreSerpentin, ouvrir, fini, equipeAuTour, monTour, ouvertes, choisir, choisirAuto, bilan };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else if (typeof window !== 'undefined') window.FZEssai = api;
})();
