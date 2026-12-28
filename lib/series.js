/**
 * Les séries du tête-à-tête.
 *
 * Une seule formule, sans réglage : les 4 premiers du classement s'affrontent
 * pendant les 2 dernières semaines de la saison (1er contre 4e, 2e contre 3e,
 * puis la finale et le match pour la 3e place). Les autres équipes gardent un
 * duel chaque semaine, pour le plaisir : aucun duel des séries ne compte au
 * classement, qui se fige avec la dernière semaine régulière.
 *
 * Une égalité en séries donne la victoire à la mieux classée : il n'y a pas de
 * troisième semaine pour trancher.
 *
 * `h2hData.series` n'existe qu'une fois les séries lancées :
 *   { tetes: [1er, 2e, 3e, 4e], debut, champion?, finaliste? }
 *
 * Pur, partagé par le serveur (services/h2h.js) et le navigateur (chances de
 * faire les séries, tableau).
 */

'use strict';

(function () {
    const EQUIPES = 4;
    const SEMAINES = 2;
    /** Sous ce nombre de semaines, il ne resterait presque pas de saison. */
    const SAISON_MIN = 6;

    const nombre = v => Number(v) || 0;

    const equipesActives = pool => Object.entries((pool && pool.teams) || {})
        .filter(([, e]) => ((e && e.members) || []).length > 0).map(([nom]) => nom);

    /** Ce pool peut-il jouer des séries ? Assez d'équipes, assez de semaines. */
    function possibles(pool) {
        const h2h = pool && pool.h2hData;
        return !!h2h && equipesActives(pool).length >= EQUIPES && nombre(h2h.seasonWeeks) >= SAISON_MIN;
    }

    const actives = pool => !!(pool && pool.series === true) && possibles(pool);

    /** La semaine des demi-finales : l'avant-dernière de la saison. */
    const premiereSemaine = h2h => nombre(h2h && h2h.seasonWeeks) - SEMAINES + 1;

    /** Les séries sont-elles commencées, ou la semaine où elles s'ouvrent atteinte ? */
    function commencees(pool) {
        const h2h = pool && pool.h2hData;
        if (!h2h) return false;
        return !!h2h.series || (nombre(h2h.seasonWeeks) > 0 && nombre(h2h.currentWeek) >= premiereSemaine(h2h));
    }

    /** 'demi', 'finale' ou null : l'étape que joue cette semaine-là. */
    function etapeDeSemaine(pool, numero) {
        if (!actives(pool)) return null;
        const premiere = premiereSemaine(pool.h2hData);
        return numero === premiere ? 'demi' : numero === premiere + 1 ? 'finale' : null;
    }

    /** Le classement du tête-à-tête : victoires, puis différentiel, puis l'ordre du pool. */
    function classement(equipes, standings) {
        return equipes.map((nom, ordre) => {
            const s = (standings && standings[nom]) || {};
            return { nom, ordre, v: nombre(s.wins), ecart: nombre(s.pointsFor) - nombre(s.pointsAgainst) };
        }).sort((a, b) => (b.v - a.v) || (b.ecart - a.ecart) || (a.ordre - b.ordre)).map(e => e.nom);
    }

    const duel = (team1, team2, serie, weekNumber) =>
        ({ team1, team2, team1Points: 0, team2Points: 0, winner: null, weekNumber, serie });

    /** Les équipes hors séries se croisent, sans revoir la même deux semaines de suite. */
    function consolation(noms, numero, decalage) {
        const tour = [...noms.slice(decalage), ...noms.slice(0, decalage)];
        const duels = [];
        for (let i = 0; i + 1 < tour.length; i += 2) duels.push(duel(tour[i], tour[i + 1], 'consolation', numero));
        return duels;
    }

    /** Le gagnant d'un duel des séries : à égalité, la mieux classée. */
    function gagnant(d, tetes) {
        if (d.winner && d.winner !== 'tie') return d.winner;
        const rang = nom => { const i = (tetes || []).indexOf(nom); return i < 0 ? Infinity : i; };
        return rang(d.team1) <= rang(d.team2) ? d.team1 : d.team2;
    }

    /** Vide les semaines des séries au calendrier : leurs duels ne sont pas connus. */
    function viderSemaines(pool) {
        const h2h = pool.h2hData;
        if (!actives(pool) || h2h.series || !Array.isArray(h2h.matchups)) return;
        for (let n = premiereSemaine(h2h); n <= nombre(h2h.seasonWeeks); n++) h2h.matchups[n - 1] = [];
    }

    /**
     * La semaine `numero` vient d'être close : pose les duels de la suivante
     * si elle est des séries, ou couronne le champion. Renvoie 'demi',
     * 'finale', 'champion' ou null.
     */
    function apresSemaine(pool, numero) {
        const h2h = pool.h2hData;
        if (!actives(pool)) return null;
        const premiere = premiereSemaine(h2h);

        if (numero === premiere - 1) {
            const ordre = classement(equipesActives(pool), h2h.standings);
            const tetes = ordre.slice(0, EQUIPES);
            h2h.series = { tetes, debut: premiere };
            h2h.matchups[premiere - 1] = [
                duel(tetes[0], tetes[3], 'demi', premiere),
                duel(tetes[1], tetes[2], 'demi', premiere),
                ...consolation(ordre.slice(EQUIPES), premiere, 0)
            ];
            return 'demi';
        }
        if (!h2h.series) return null;
        const { tetes } = h2h.series;
        const joues = (h2h.matchups || [])[numero - 1] || [];

        if (numero === premiere) {
            const demies = joues.filter(d => d.serie === 'demi');
            if (demies.length !== 2) return null;
            const gagnants = demies.map(d => gagnant(d, tetes)).sort((a, b) => tetes.indexOf(a) - tetes.indexOf(b));
            const perdants = tetes.filter(nom => !gagnants.includes(nom));
            const autres = joues.filter(d => d.serie === 'consolation').flatMap(d => [d.team1, d.team2]);
            h2h.matchups[numero] = [
                duel(gagnants[0], gagnants[1], 'finale', numero + 1),
                duel(perdants[0], perdants[1], 'troisieme', numero + 1),
                ...consolation(autres, numero + 1, 1)
            ];
            return 'finale';
        }
        const finale = joues.find(d => d.serie === 'finale');
        if (!finale) return null;
        h2h.series.champion = gagnant(finale, tetes);
        h2h.series.finaliste = h2h.series.champion === finale.team1 ? finale.team2 : finale.team1;
        return 'champion';
    }

    /* ── Les chances de faire les séries ─────────────────────────────────── */

    /** Hasard à graine fixe : le même classement donne toujours les mêmes chances. */
    function hasard(graine) {
        let a = graine >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    const SIMULATIONS = 2000;
    /** Semaines « moyennes » mêlées au vrai rythme : trois semaines ne disent pas tout. */
    const POIDS_MOYENNE = 3;

    /**
     * La chance de chaque équipe de finir parmi les 4 premières :
     * { [equipe]: { pct, etat } }, `etat` valant 'assure', 'elimine' ou null.
     * null si les séries ne se jouent pas, sont lancées, ou si aucune semaine
     * n'est encore close.
     *
     * Le reste du calendrier est rejoué 2000 fois : chaque équipe y marque
     * autour de sa moyenne, avec les écarts d'une semaine à l'autre observés
     * dans ce pool. « assuré » et « éliminé » se prouvent au compte des
     * victoires, jamais par la simulation.
     */
    function chances(pool, { simulations = SIMULATIONS } = {}) {
        if (!actives(pool) || commencees(pool)) return null;
        const h2h = pool.h2hData;
        const semaines = (h2h.matchupHistory || []).filter(s => (s.matchups || []).length);
        if (!semaines.length) return null;

        const equipes = equipesActives(pool);
        const pointages = new Map(equipes.map(nom => [nom, []]));
        semaines.forEach(s => s.matchups.forEach(d => {
            if (pointages.has(d.team1)) pointages.get(d.team1).push(nombre(d.team1Points));
            if (pointages.has(d.team2)) pointages.get(d.team2).push(nombre(d.team2Points));
        }));
        const tous = [...pointages.values()].flat();
        const moyenne = tous.reduce((a, b) => a + b, 0) / Math.max(1, tous.length);
        let carres = 0, libertes = 0;
        pointages.forEach(l => {
            const m = l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
            l.forEach(v => { carres += (v - m) ** 2; });
            libertes += Math.max(0, l.length - 1);
        });
        const usuel = Math.max(1, moyenne * 0.2);
        const ecartType = libertes >= equipes.length ? Math.max(usuel / 2, Math.sqrt(carres / libertes)) : usuel;
        const force = equipes.map(nom => {
            const l = pointages.get(nom);
            return (l.reduce((a, b) => a + b, 0) + POIDS_MOYENNE * moyenne) / (l.length + POIDS_MOYENNE);
        });

        const rang = new Map(equipes.map((nom, i) => [nom, i]));
        const restants = [];
        const aJouer = new Array(equipes.length).fill(0);
        for (let n = nombre(h2h.currentWeek) || 1; n < premiereSemaine(h2h); n++) {
            ((h2h.matchups || [])[n - 1] || []).forEach(d => {
                const a = rang.get(d.team1), b = rang.get(d.team2);
                if (a == null || b == null) return;
                restants.push([a, b]);
                aJouer[a]++; aJouer[b]++;
            });
        }
        const base = equipes.map(nom => (h2h.standings || {})[nom] || {});
        const v0 = base.map(s => nombre(s.wins));
        const e0 = base.map(s => nombre(s.pointsFor) - nombre(s.pointsAgainst));

        const alea = hasard(semaines.length * 7919 + Math.round(v0.reduce((n, v, i) => n + v * (i + 1), 0) * 31 + moyenne * 10));
        // Deux tirages normaux d'un coup (Box-Muller) : l'écart d'un duel en
        // demande un seul, de variance double.
        const normale = () => Math.sqrt(-2 * Math.log(1 - alea())) * Math.cos(2 * Math.PI * alea());
        const dedans = new Array(equipes.length).fill(0);
        for (let s = 0; s < simulations; s++) {
            const v = v0.slice(), e = e0.slice();
            for (const [a, b] of restants) {
                const diff = force[a] - force[b] + normale() * ecartType * Math.SQRT2;
                if (diff > 0) v[a]++; else v[b]++;
                e[a] += diff; e[b] -= diff;
            }
            equipes.map((_, i) => i)
                .sort((a, b) => (v[b] - v[a]) || (e[b] - e[a]) || (a - b))
                .slice(0, EQUIPES).forEach(i => { dedans[i]++; });
        }

        const sortie = {};
        equipes.forEach((nom, i) => {
            const autres = equipes.map((_, j) => j).filter(j => j !== i);
            const peuventRejoindre = autres.filter(j => v0[j] + aJouer[j] >= v0[i]).length;
            const surementDevant = autres.filter(j => v0[j] > v0[i] + aJouer[i]).length;
            const etat = peuventRejoindre < EQUIPES ? 'assure' : surementDevant >= EQUIPES ? 'elimine' : null;
            const pct = Math.round(100 * dedans[i] / simulations);
            sortie[nom] = { pct: etat === 'assure' ? 100 : etat === 'elimine' ? 0 : Math.min(99, Math.max(1, pct)), etat };
        });
        return sortie;
    }

    const api = {
        EQUIPES, SEMAINES, possibles, actives, commencees, premiereSemaine, etapeDeSemaine,
        classement, gagnant, viderSemaines, apresSemaine, chances
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else if (typeof window !== 'undefined') window.FZSeries = api;
})();
