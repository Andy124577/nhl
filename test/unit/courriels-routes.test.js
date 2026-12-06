'use strict';

/**
 * Courriel du compte et mot de passe oublié (routes/identity.js,
 * lib/courriel.js, services/magasinCourriels.js en mode fichier).
 *
 * Ce qui est épinglé :
 *   - l'inscription exige un courriel, qui reste « en attente » tant que le
 *     lien n'est pas ouvert ;
 *   - une adresse en attente ne reçoit jamais de lien de réinitialisation ;
 *   - « mot de passe oublié » répond la même chose dans tous les cas ;
 *   - un lien sert une fois, ferme les autres sessions, et prévient l'adresse ;
 *   - ajouter ou changer son courriel exige le mot de passe.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const routesIdentite = require('../../routes/identity.js');
const { monterRoutes } = require('../fixtures/routeHarness.js');
const courrielLib = require('../../lib/courriel.js');
const { creerLimiteEnvois } = require('../../lib/limiteEnvois.js');

const MOT_DE_PASSE = 'Rondelle-Bleue-27';

function fauxAuth() {
    const journal = { ouvertes: [], revoquees: [] };
    return {
        journal,
        requireAuth: (req, res, next) => (req.auth ? next() : res.status(401).json({ code: 'non_authentifie' })),
        requireAdmin: (req, res, next) => (req.auth && req.auth.isAdmin ? next() : res.status(403).json({ code: 'non_admin' })),
        requireBascule: (req, res, next) => next(),
        async ouvrirSession(res, compte) { journal.ouvertes.push(compte); },
        async fermerSession() {},
        async revoquerTout(userId) { journal.revoquees.push(userId); }
    };
}

async function banc({ utilisateursInitiaux } = {}) {
    let utilisateurs = utilisateursInitiaux || [
        { username: 'alice', password: await bcrypt.hash(MOT_DE_PASSE, 4), isAdmin: false, email: 'alice@exemple.com' },
        { username: 'bob', password: await bcrypt.hash(MOT_DE_PASSE, 4), isAdmin: false },
        { username: 'gina', password: null, isAdmin: false, googleSub: 'g-1', email: 'gina@gmail.com' },
        { username: 'admin', password: await bcrypt.hash(MOT_DE_PASSE, 4), isAdmin: true }
    ];
    const envoyes = [];
    const auth = fauxAuth();
    const h = monterRoutes(routesIdentite, {
        ctxExtra: {
            auth,
            usePostgres: false,
            chargerUtilisateurs: async () => utilisateurs,
            sauvegarderUtilisateurs: async (liste) => { utilisateurs = liste; },
            serviceCourriels: { envoyer: async (a, gabarit, donnees) => { envoyes.push({ a, gabarit, donnees }); return true; } },
            siteDe: () => 'https://fantazy.ca',
            limiteEnvois: creerLimiteEnvois()
        }
    });
    const jetonDe = (envoi) => /#jeton=([A-Za-z0-9_-]+)/.exec(envoi.donnees.lien)[1];
    return {
        ...h,
        envoyes,
        journal: auth.journal,
        fiche: (nom) => utilisateurs.find(u => u.username === nom),
        jetonDe,
        session: (username, extra = {}) => ({ userId: username, username, isAdmin: username === 'admin', ...extra })
    };
}

// ───────────────────────────── Inscription ─────────────────────────────

test('/signup exige un courriel valide', async () => {
    const h = await banc();
    let res = await h.appeler('POST', '/signup', { body: { username: 'nouveau', password: MOT_DE_PASSE } });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /courriel/);
    res = await h.appeler('POST', '/signup', { body: { username: 'nouveau', email: 'pas-une-adresse', password: MOT_DE_PASSE } });
    assert.equal(res.statusCode, 400);
    assert.equal(h.fiche('nouveau'), undefined);
});

test("/signup garde l'adresse en attente et envoie le lien ; le lien la confirme une seule fois", async () => {
    const h = await banc();
    const res = await h.appeler('POST', '/signup', { body: { username: 'nouveau', email: ' Nouveau@Exemple.COM ', password: MOT_DE_PASSE } });
    assert.equal(res.statusCode, 200);
    assert.equal(h.fiche('nouveau').email, null);
    assert.equal(h.fiche('nouveau').emailPending, 'nouveau@exemple.com', 'en minuscules, sans espaces');

    const envoi = h.envoyes.find(e => e.gabarit === 'confirmer');
    assert.equal(envoi.a, 'nouveau@exemple.com');
    assert.match(envoi.donnees.lien, /^https:\/\/fantazy\.ca\/courriel\.html#jeton=/);

    const jeton = h.jetonDe(envoi);
    let ok = await h.appeler('POST', '/account/email/confirmer', { body: { jeton } });
    assert.equal(ok.statusCode, 200);
    assert.equal(h.fiche('nouveau').email, 'nouveau@exemple.com');
    assert.equal(h.fiche('nouveau').emailPending, null);

    ok = await h.appeler('POST', '/account/email/confirmer', { body: { jeton } });
    assert.equal(ok.statusCode, 400, 'un lien ne sert qu’une fois');
});

test("/signup avec l'adresse confirmée d'un autre compte : avis à la boîte, aucune fuite à l'écran", async () => {
    const h = await banc();
    const res = await h.appeler('POST', '/signup', { body: { username: 'copieur', email: 'alice@exemple.com', password: MOT_DE_PASSE } });
    assert.equal(res.statusCode, 200, 'la réponse ne dit pas que l’adresse est prise');
    assert.deepEqual(h.envoyes.map(e => e.gabarit), ['dejaInscrit']);
    assert.equal(h.envoyes[0].donnees.username, 'alice');
    assert.equal(h.fiche('alice').email, 'alice@exemple.com', 'le compte d’alice ne change pas');
});

test('le mot de passe doit avoir 8 caractères', async () => {
    const h = await banc();
    const res = await h.appeler('POST', '/signup', { body: { username: 'nouveau', email: 'n@exemple.com', password: 'Abc1234' } });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /8 caractères/);
});

// ───────────────────────────── Mot de passe oublié ─────────────────────────────

test('« mot de passe oublié » répond la même chose, compte connu ou non', async () => {
    const h = await banc();
    const connu = await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'alice@exemple.com' } });
    const inconnu = await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'personne@exemple.com' } });
    const sansCourriel = await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'bob' } });
    assert.equal(connu.statusCode, 200);
    assert.deepEqual(connu.body, inconnu.body);
    assert.deepEqual(connu.body, sansCourriel.body);
    assert.deepEqual(h.envoyes.map(e => [e.a, e.gabarit]), [['alice@exemple.com', 'reinitialiser']]);
});

test("une adresse seulement en attente ne reçoit pas de lien de réinitialisation", async () => {
    const h = await banc();
    h.fiche('bob').emailPending = 'victime@exemple.com';
    await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'victime@exemple.com' } });
    await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'bob' } });
    assert.equal(h.envoyes.length, 0);
});

test('compte Google : avis « connecte-toi avec Google », pas de lien', async () => {
    const h = await banc();
    await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'gina' } });
    assert.deepEqual(h.envoyes.map(e => e.gabarit), ['compteGoogle']);
});

test('le lien change le mot de passe une fois, ferme les sessions et prévient l’adresse', async () => {
    const h = await banc();
    await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'ALICE@exemple.com' } });
    const jeton = h.jetonDe(h.envoyes[0]);

    const etat = await h.appeler('POST', '/account/reinitialiser/etat', { body: { jeton } });
    assert.deepEqual(etat.body, { valide: true, username: 'alice' });

    // Une faute dans le nouveau mot de passe ne brûle pas le lien.
    let res = await h.appeler('POST', '/account/reinitialiser', { body: { jeton, password: 'court' } });
    assert.equal(res.statusCode, 400);

    res = await h.appeler('POST', '/account/reinitialiser', { body: { jeton, password: 'Nouvelle-Rondelle-9' } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.username, 'alice');
    assert.ok(await bcrypt.compare('Nouvelle-Rondelle-9', h.fiche('alice').password));
    assert.deepEqual(h.journal.revoquees, ['alice']);
    assert.equal(h.journal.ouvertes.at(-1).username, 'alice');
    assert.ok(h.envoyes.some(e => e.gabarit === 'motDePasseChange' && e.a === 'alice@exemple.com'));

    res = await h.appeler('POST', '/account/reinitialiser', { body: { jeton, password: 'Encore-Autre-77' } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'lien_invalide');
});

test('seul le dernier lien demandé fonctionne', async () => {
    const h = await banc();
    await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'alice' } });
    await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'alice' } });
    const [premier, second] = h.envoyes.map(h.jetonDe);
    assert.equal((await h.appeler('POST', '/account/reinitialiser/etat', { body: { jeton: premier } })).body.valide, false);
    assert.equal((await h.appeler('POST', '/account/reinitialiser/etat', { body: { jeton: second } })).body.valide, true);
});

test('au plus 3 liens à l’heure pour une même adresse', async () => {
    const h = await banc();
    for (let i = 0; i < 5; i++) {
        await h.appeler('POST', '/account/mot-de-passe-oublie', { body: { identifiant: 'alice@exemple.com' }, headers: { 'cf-connecting-ip': `10.0.0.${i}` } });
    }
    assert.equal(h.envoyes.length, 3);
});

// ───────────────────────────── Ajouter / changer son courriel ─────────────────────────────

test('ajouter son courriel exige le mot de passe, puis le lien', async () => {
    const h = await banc();
    const auth = h.session('bob');
    let res = await h.appeler('POST', '/account/email', { auth, body: { email: 'bob@exemple.com', password: 'mauvais-mdp' } });
    assert.equal(res.statusCode, 401);
    assert.equal(h.envoyes.length, 0);

    res = await h.appeler('POST', '/account/email', { auth, body: { email: 'bob@exemple.com', password: MOT_DE_PASSE } });
    assert.equal(res.statusCode, 200);
    assert.equal(h.fiche('bob').emailPending, 'bob@exemple.com');
    assert.equal(h.fiche('bob').email, undefined);

    const session = await h.appeler('GET', '/session', { auth });
    assert.equal(session.body.email, null);
    assert.equal(session.body.emailPending, 'bob@exemple.com');
    assert.equal(session.body.emailKnown, true);
});

test("changer d'adresse prévient l'ancienne une fois la nouvelle confirmée", async () => {
    const h = await banc();
    await h.appeler('POST', '/account/email', { auth: h.session('alice'), body: { email: 'alice@nouveau.ca', password: MOT_DE_PASSE } });
    assert.equal(h.fiche('alice').email, 'alice@exemple.com', 'l’ancienne reste en place jusqu’au lien');
    const jeton = h.jetonDe(h.envoyes.find(e => e.gabarit === 'confirmer'));
    await h.appeler('POST', '/account/email/confirmer', { body: { jeton } });
    assert.equal(h.fiche('alice').email, 'alice@nouveau.ca');
    const avis = h.envoyes.find(e => e.gabarit === 'courrielChange');
    assert.equal(avis.a, 'alice@exemple.com');
    assert.doesNotMatch(avis.donnees.nouveau, /alice@nouveau/, 'la nouvelle adresse est masquée');
});

test('refusé pendant une bascule d’administration', async () => {
    const h = await banc();
    const res = await h.appeler('POST', '/account/email', {
        auth: h.session('bob', { impersonatedBy: 'admin' }),
        body: { email: 'pirate@exemple.com', password: MOT_DE_PASSE }
    });
    assert.equal(res.statusCode, 403);
});

// ───────────────────────────── Lien de l'administration ─────────────────────────────

test("l'administration crée un lien de 24 h pour un membre sans courriel", async () => {
    const h = await banc();
    let res = await h.appeler('POST', '/admin/lien-reinitialisation', { auth: h.session('bob'), body: { username: 'bob' } });
    assert.equal(res.statusCode, 403);

    res = await h.appeler('POST', '/admin/lien-reinitialisation', { auth: h.session('admin'), body: { username: 'bob' } });
    assert.equal(res.statusCode, 200);
    const jeton = /#jeton=(.+)$/.exec(res.body.lien)[1];
    const etat = await h.appeler('POST', '/account/reinitialiser/etat', { body: { jeton } });
    assert.equal(etat.body.username, 'bob');

    res = await h.appeler('POST', '/admin/lien-reinitialisation', { auth: h.session('admin'), body: { username: 'gina' } });
    assert.equal(res.statusCode, 400, 'pas de mot de passe sur un compte Google');
});

// ───────────────────────────── Fonctions pures ─────────────────────────────

test('lib/courriel : normaliser, valider, masquer, jetons', () => {
    assert.equal(courrielLib.normaliserCourriel('  A@B.Ca '), 'a@b.ca');
    assert.equal(courrielLib.erreurCourriel('a@b.ca'), null);
    for (const mauvais of ['', 'a@b', 'a b@c.ca', '<a@b.ca>', '@b.ca']) {
        assert.ok(courrielLib.erreurCourriel(mauvais), mauvais);
    }
    assert.equal(courrielLib.masquerCourriel('andy@gmail.com'), 'a•••@gmail.com');
    const { jeton, empreinte } = courrielLib.genererJetonLien();
    assert.equal(courrielLib.jetonRecu(jeton), jeton);
    assert.equal(courrielLib.empreinteJetonLien(jeton), empreinte);
    assert.equal(courrielLib.jetonRecu('../../x'), '');
});

// ───────────────────────── Connexion par courriel ─────────────────────────

test('connexion avec le courriel confirmé, quelle que soit la casse', async () => {
    const h = await banc();
    const res = await h.appeler('POST', '/login', { body: { username: ' Alice@Exemple.com ', password: MOT_DE_PASSE } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.username, 'alice', 'la page range le vrai nom, pas le courriel');
});

test("une adresse seulement en attente n'ouvre pas le compte, et le refus est le même qu'ailleurs", async () => {
    const h = await banc();
    h.fiche('bob').emailPending = 'bob@exemple.com';
    const enAttente = await h.appeler('POST', '/login', { body: { username: 'bob@exemple.com', password: MOT_DE_PASSE } });
    const inconnue = await h.appeler('POST', '/login', { body: { username: 'personne@exemple.com', password: MOT_DE_PASSE } });
    const mauvais = await h.appeler('POST', '/login', { body: { username: 'alice@exemple.com', password: 'mauvais-mdp' } });
    assert.equal(enAttente.statusCode, 401);
    assert.deepEqual(enAttente.body, inconnue.body);
    assert.deepEqual(inconnue.body, mauvais.body);
});

test('alterner nom et courriel ne donne pas plus d’essais', async () => {
    const h = await banc();
    for (let i = 0; i < 6; i++) {
        const qui = i % 2 ? 'alice' : 'alice@exemple.com';
        await h.appeler('POST', '/login', { body: { username: qui, password: 'faux-mdp' }, headers: { 'cf-connecting-ip': `10.1.0.${i}` } });
    }
    const res = await h.appeler('POST', '/login', { body: { username: 'alice', password: MOT_DE_PASSE }, headers: { 'cf-connecting-ip': '10.1.0.99' } });
    assert.equal(res.statusCode, 429);
});
