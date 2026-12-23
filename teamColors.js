/**
 * Couleurs d'équipe de la LNH.
 *
 * Table statique : chaque équipe possède sa paire de couleurs AVANT que le
 * repêchage commence. Rien n'est tiré au sort ni attribué en cours de route,
 * donc une carte de choix affiche toujours la même couleur d'une session à
 * l'autre, et deux personnes qui regardent le même repêchage voient la même
 * chose.
 *
 * Chaque entrée est [principale, secondaire]. Le dégradé des deux est ce qui
 * distingue les équipes qui partagent un bleu marine (BUF, CBJ, FLA…) : la
 * seconde couleur les sépare visuellement.
 *
 * Fichier autonome (aucune dépendance) : chargé en <script defer> avant
 * draftPickCards.js.
 */

const NHL_TEAM_COLORS = {
  ANA: ['#F47A38', '#B9975B'],
  ARI: ['#8C2633', '#E2D6B5'], // Historique — anciens choix Arizona
  BOS: ['#FFB81C', '#111111'],
  BUF: ['#002654', '#FCB514'],
  CAR: ['#CC0000', '#111111'],
  CBJ: ['#002654', '#CE1126'],
  CGY: ['#D2001C', '#FAAF19'],
  CHI: ['#CF0A2C', '#111111'],
  COL: ['#6F263D', '#236192'],
  DAL: ['#006847', '#8F8F8C'],
  DET: ['#CE1126', '#7A0A16'],
  EDM: ['#041E42', '#FF4C00'],
  FLA: ['#041E42', '#C8102E'],
  LAK: ['#1A1A1A', '#A2AAAD'],
  MIN: ['#154734', '#A6192E'],
  MTL: ['#AF1E2D', '#192168'],
  NJD: ['#CE1126', '#111111'],
  NSH: ['#FFB81C', '#041E42'],
  NYI: ['#00539B', '#F47D30'],
  NYR: ['#0038A8', '#CE1126'],
  OTT: ['#C52032', '#C2912C'],
  PHI: ['#F74902', '#111111'],
  PIT: ['#FCB514', '#111111'],
  SEA: ['#001628', '#99D9D9'],
  SJS: ['#006D75', '#EA7200'],
  STL: ['#002F87', '#FCB514'],
  TBL: ['#002868', '#5F9BE0'],
  TOR: ['#00205B', '#0B4CA1'],
  UTA: ['#71AFE5', '#010101'],
  VAN: ['#00205B', '#00843D'],
  VGK: ['#B4975A', '#333F42'],
  WPG: ['#041E42', '#7B303E'],
  WSH: ['#C8102E', '#041E42']
};

/** Repli quand l'abréviation est inconnue ou absente : gris ardoise neutre. */
const NHL_TEAM_COLORS_FALLBACK = ['#3A414D', '#171A20'];

/**
 * Paire de couleurs d'une équipe. Toujours une paire valide en retour, même
 * pour une abréviation vide ou inconnue : la carte n'a jamais à gérer un cas
 * « pas de couleur ».
 */
function getTeamColors(abbrev) {
  if (!abbrev) return NHL_TEAM_COLORS_FALLBACK;
  return NHL_TEAM_COLORS[String(abbrev).trim().toUpperCase()] || NHL_TEAM_COLORS_FALLBACK;
}

/**
 * Éclaircit (ratio > 0) ou assombrit (ratio < 0) une couleur hexadécimale.
 * Calculé en JS plutôt qu'avec color-mix() en CSS : la fonction CSS n'est pas
 * disponible sur les navigateurs mobiles un peu anciens, et une carte sans
 * fond serait illisible.
 */
function shadeHex(hex, ratio) {
  const clean = String(hex).replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return hex;

  const cible = ratio < 0 ? 0 : 255;
  const force = Math.abs(ratio);
  const canal = decalage => {
    const v = (num >> decalage) & 0xff;
    return Math.round(v + (cible - v) * force);
  };
  const r = canal(16), g = canal(8), b = canal(0);
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

/**
 * Mélange deux couleurs. `ratio` est la part de `vers` dans le résultat :
 * 0 rend `depuis` intact, 1 rend `vers`.
 */
function mixHex(depuis, vers, ratio) {
  const lire = hex => {
    const clean = String(hex).replace('#', '');
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
    return parseInt(full, 16);
  };
  const a = lire(depuis);
  const b = lire(vers);
  if (Number.isNaN(a) || Number.isNaN(b)) return depuis;

  const part = Math.min(1, Math.max(0, ratio));
  const canal = decalage => {
    const va = (a >> decalage) & 0xff;
    const vb = (b >> decalage) & 0xff;
    return Math.round(va + (vb - va) * part);
  };
  return '#' + [canal(16), canal(8), canal(0)]
    .map(v => v.toString(16).padStart(2, '0')).join('');
}

/**
 * Luminance relative (WCAG) — sert à choisir entre texte clair et texte
 * sombre. L'or de Nashville et le bleu marine de Toronto ne peuvent pas
 * porter la même couleur de texte.
 */
function hexLuminance(hex) {
  const clean = String(hex).replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return 0;

  const lin = v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin((num >> 16) & 0xff)
       + 0.7152 * lin((num >> 8) & 0xff)
       + 0.0722 * lin(num & 0xff);
}

/**
 * Crests dessinés en bleu marine plein : sur fond sombre, on sert la
 * variante tracée en blanc (teams/dark/, voir teamLogos.css).
 */
const NHL_CRESTS_CLAIRS = ['EDM', 'TBL', 'TOR', 'WSH'];

/**
 * Les jetons d'un bandeau d'équipe sur fond noir — celui de la fiche du
 * joueur (careerModal.js, applyTeam) et du tableau d'affichage de la
 * feuille de match. Même calcul aux deux endroits, pour qu'un club ait la
 * même allure partout sur le site :
 *
 *   - surface : la couleur principale assombrie jusqu'à porter du texte
 *     blanc ;
 *   - edge    : la même teinte poussée à sa pleine intensité, puis
 *     éclaircie, pour que les clubs en marine ou en noir gardent un filet
 *     aussi net que les clubs en rouge ou en or ;
 *   - trim    : le liseré, tiré de la seconde couleur, ou de edge quand
 *     celle-ci est presque noire ;
 *   - crest   : le logo à poser sur ce fond sombre, null si le club est
 *     inconnu (ou historique, comme l'Arizona).
 */
function teamBannerTokens(abbrev) {
  const code = String(abbrev || '').trim().toUpperCase();
  const [primary, secondary] = getTeamColors(code);

  let surface = shadeHex(primary, -0.12);
  while (hexLuminance(surface) > 0.14) surface = shadeHex(surface, -0.1);

  const channels = [1, 3, 5].map(i => parseInt(primary.slice(i, i + 2), 16));
  const boost = 255 / Math.max(...channels, 1);
  let edge = '#' + channels.map(v => Math.round(v * boost).toString(16).padStart(2, '0')).join('');
  while (hexLuminance(edge) < 0.23) edge = shadeHex(edge, 0.14);

  const trim = hexLuminance(secondary) < 0.08 ? edge : shadeHex(secondary, 0.2);
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ');
  const connu = Object.prototype.hasOwnProperty.call(NHL_TEAM_COLORS, code) && code !== 'ARI';

  return {
    primary, secondary, surface, edge, trim,
    rgb: rgb(primary),
    secondaryRgb: rgb(secondary),
    crest: connu ? (NHL_CRESTS_CLAIRS.includes(code) ? `teams/dark/${code}.svg` : `teams/${code}.png`) : null
  };
}

/**
 * Le fond « Logo gravé » : la couleur du club, très foncée à gauche sous le
 * texte (t0), puis de plus en plus vive vers la droite (em2, em), là où le
 * grand logo est creusé. Fiche du joueur (careerModal.js) et carte du rang de
 * l'accueil (accueil-season.js). Chaque ton vise une luminance, pas une
 * clarté : un vert et un bleu au même niveau ont alors le même poids, et le
 * texte blanc reste lisible pour les 32 clubs.
 *
 * Un club or ou bleu pâle sur noir (Boston, Pittsburgh, Utah, Vegas) part de
 * sa couleur sombre : l'or reste au trait et au logo, pas en fond. Le trait
 * prend l'autre couleur du club ; trop sombre pour un fond foncé, il passe au
 * blanc (Montréal, Toronto…) ; en thème clair, un trait blanc disparaîtrait
 * sur la page : il prend alors le ton vif.
 */
function tonsLogoGrave(primary, secondary) {
  const surNoir = hexLuminance(primary) > 0.3 && hexLuminance(secondary) < 0.06;
  const base = surNoir ? secondary : primary;
  const autre = surNoir ? primary : secondary;
  const [r, g, b] = [1, 3, 5].map(i => parseInt(base.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const hsl = (sat, lig) => {
    const c = (1 - Math.abs(2 * lig - 1)) * sat, x = c * (1 - Math.abs(h % 2 - 1)), m = lig - c / 2;
    const [rr, gg, bb] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
    return '#' + [rr, gg, bb].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
  };
  const ton = (cible, satMax) => {
    let bas = 0, haut = 1;
    for (let i = 0; i < 18; i++) {
      const mi = (bas + haut) / 2;
      if (hexLuminance(hsl(Math.min(s, satMax), mi)) < cible) bas = mi; else haut = mi;
    }
    return hsl(Math.min(s, satMax), (bas + haut) / 2);
  };
  const em = ton(0.11, 0.72);
  return {
    t0: ton(0.007, 0.9), em2: ton(0.036, 0.8), em,
    trait: hexLuminance(autre) >= 0.1 ? autre : '#FFFFFF',
    traitClair: hexLuminance(autre) < 0.6 ? autre : em
  };
}

/**
 * Le filtre SVG qui creuse le grand logo dans ce fond. Le ton du creux vient
 * de --hero-em2 : le <svg> doit donc vivre DANS l'élément qui porte les tons.
 */
function filtreLogoGrave(id) {
  return `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
    <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  .3 .59 .11 0 0" result="lum"/>
    <feComposite in="SourceAlpha" in2="lum" operator="arithmetic" k2="-.55" k3="-.45" k4="1" result="h0"/>
    <feGaussianBlur in="h0" stdDeviation="1.3" result="h"/>
    <feDiffuseLighting in="h" surfaceScale="6" diffuseConstant="1" lighting-color="#fff" result="d"><feDistantLight azimuth="225" elevation="42"/></feDiffuseLighting>
    <feFlood style="flood-color:var(--hero-em2, #2A3140)" result="fl"/><feComposite in="fl" in2="SourceAlpha" operator="in" result="base"/>
    <feComposite in="base" in2="d" operator="arithmetic" k1="1.35" result="lit"/>
    <feOffset in="SourceAlpha" dx="4" dy="5" result="o1"/><feComposite in="SourceAlpha" in2="o1" operator="out" result="r1"/><feGaussianBlur in="r1" stdDeviation="2.6" result="r1b"/>
    <feFlood flood-color="#000" flood-opacity=".7"/><feComposite in2="r1b" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="ish"/>
    <feOffset in="SourceAlpha" dx="-2" dy="-2" result="o2"/><feComposite in="SourceAlpha" in2="o2" operator="out" result="r2"/><feGaussianBlur in="r2" stdDeviation="1.1" result="r2b"/>
    <feFlood flood-color="#fff" flood-opacity=".28"/><feComposite in2="r2b" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="ihl"/>
    <feMerge><feMergeNode in="lit"/><feMergeNode in="ish"/><feMergeNode in="ihl"/></feMerge>
  </filter>`;
}

/* ────────────────────────────────────────────────────────────────────────
 * Export double — même motif que profanity.js : le navigateur reçoit les
 * fonctions sur window comme avant, et les tests unitaires peuvent faire un
 * require() sans navigateur. Rien d'autre ne change pour la page.
 * ──────────────────────────────────────────────────────────────────────── */
(function () {
    const api = { NHL_TEAM_COLORS, NHL_TEAM_COLORS_FALLBACK, getTeamColors, shadeHex, mixHex, hexLuminance, teamBannerTokens, tonsLogoGrave, filtreLogoGrave };
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;                 // tests (CommonJS)
    } else if (typeof window !== 'undefined') {
        Object.assign(window, api);           // navigateur
    }
})();
