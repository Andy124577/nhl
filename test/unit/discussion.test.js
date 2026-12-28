/** La discussion d'un pool : filtre, droits, signalements (lib/discussion.js, routes/messages.js). */

'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const discussion = require('../../lib/discussion.js');
const { contientGrossiereteMessage } = require('../../profanity.js');
const routesMessages = require('../../routes/messages.js');
const { monterRoutes, poolTermine } = require('../fixtures/routeHarness.js');

const alice = { username: 'alice', userId: 'alice' };
const bob = { username: 'bob', userId: 'bob' };
const carl = { username: 'carl', userId: 'carl' };
const dora = { username: 'dora', userId: 'dora' };

describe('le filtre lit une phrase mot par mot', () => {
    test('laisse passer le hockey', () => {
        for (const t of ['Regarde les hits de Xhekaj !', '455 pts, wow', 'des hits et 3 buts', 'Assists : 4', 'Le calcul est bon', 'je te bats 5 à 4']) {
            assert.equal(contientGrossiereteMessage(t), false, t);
        }
    });
    test('arrête les grossièretés, même déguisées', () => {
        for (const t of ['quel conn@rd', 'f u c k', 'MEEERDE alors', 'va te faire f.u.c.k', 'tabarnak']) {
            assert.equal(contientGrossiereteMessage(t), true, t);
        }
    });
});

describe('valider un message', () => {
    test('nettoie les blancs, borne la longueur, refuse le vide', () => {
        assert.deepEqual(discussion.valider('  Bon   match \n\n\n\n à tous '), { ok: true, texte: 'Bon match\n\nà tous' });
        assert.equal(discussion.valider('   \n ').ok, false);
        assert.equal(discussion.valider({ toString: () => 'x' }).ok, false);
        assert.equal(discussion.valider('a'.repeat(300)).ok, true);
        assert.equal(discussion.valider('a'.repeat(301)).ok, false);
    });
});

describe('routes de la discussion', () => {
    const quatre = () => poolTermine({
        draftOrder: ['A', 'B', 'C', 'D'],
        teams: Object.fromEntries([['A', 'alice'], ['B', 'bob'], ['C', 'carl'], ['D', 'dora']].map(([e, m]) =>
            [e, { members: [m], offensive: [], defensive: [], goalie: [], rookie: [], teams: [] }]))
    });
    const monter = (options = {}) => monterRoutes(routesMessages, { pools: { Amis: quatre() }, ...options });
    const url = '/api/pools/Amis/messages';
    const lire = async (r, qui) => (await r.appeler('GET', url, { auth: qui })).body.messages.map(m => m.texte);

    test('un message part aux membres du pool, et seulement à eux', async () => {
        const r = monter();
        const rep = await r.appeler('POST', url, { auth: bob, body: { texte: 'Bon repêchage !' } });
        assert.equal(rep.statusCode, 201);
        assert.equal(rep.body.message.auteur, 'bob');
        const [evenement, salle, charge] = r.etat.emissions.at(-1);
        assert.deepEqual([evenement, salle, charge.message.texte], ['poolMessage', 'pool:Amis', 'Bon repêchage !']);
        assert.deepEqual(await lire(r, alice), ['Bon repêchage !']);

        const intrus = { username: 'zoe', userId: 'zoe' };
        assert.equal((await r.appeler('GET', url, { auth: intrus })).statusCode, 403);
        assert.equal((await r.appeler('POST', url, { auth: intrus, body: { texte: 'Allo' } })).statusCode, 403);
        assert.equal((await r.appeler('POST', url, { auth: { ...intrus, isAdmin: true }, body: { texte: 'Allo' } })).statusCode, 403);
    });

    test('refuse un terme inapproprié et le débit excessif', async () => {
        const r = monter();
        assert.equal((await r.appeler('POST', url, { auth: bob, body: { texte: 'merde' } })).statusCode, 400);
        for (let i = 0; i < routesMessages.PAR_MINUTE; i++) {
            assert.equal((await r.appeler('POST', url, { auth: bob, body: { texte: `Message ${i}` } })).statusCode, 201);
        }
        assert.equal((await r.appeler('POST', url, { auth: bob, body: { texte: 'Encore' } })).statusCode, 429);
        assert.equal((await r.appeler('POST', url, { auth: carl, body: { texte: 'Moi aussi' } })).statusCode, 201);
    });

    test('son auteur et l’organisateur retirent un message, pas les autres', async () => {
        const r = monter();
        const ecrire = async qui => (await r.appeler('POST', url, { auth: qui, body: { texte: 'Salut' } })).body.message.id;
        const [un, deux] = [await ecrire(bob), await ecrire(bob)];
        assert.equal((await r.appeler('DELETE', `${url}/${un}`, { auth: carl })).statusCode, 403);
        assert.equal((await r.appeler('DELETE', `${url}/${un}`, { auth: bob })).statusCode, 200);
        assert.equal((await r.appeler('DELETE', `${url}/${deux}`, { auth: alice })).statusCode, 200);
        assert.equal((await r.appeler('DELETE', `${url}/${deux}`, { auth: alice })).statusCode, 404);
        assert.deepEqual(await lire(r, bob), []);
    });

    test('signaler : caché pour soi, organisateur prévenu une fois, caché pour tous à trois', async () => {
        const r = monter();
        const id = (await r.appeler('POST', url, { auth: bob, body: { texte: 'Pas gentil' } })).body.message.id;
        const signaler = qui => r.appeler('POST', `${url}/${id}/signaler`, { auth: qui });

        assert.equal((await signaler(bob)).statusCode, 400, 'pas le sien');
        assert.equal((await signaler(carl)).body.previent, true);
        await signaler(carl);
        assert.deepEqual(await lire(r, carl), []);
        assert.deepEqual(await lire(r, dora), ['Pas gentil']);
        assert.equal((await r.appeler('GET', url, { auth: alice })).body.messages[0].signalements, 1);
        assert.equal((await r.appeler('GET', url, { auth: dora })).body.messages[0].signalements, undefined);

        await signaler(dora);
        await signaler(alice);
        const alertes = r.etat.notifications.filter(n => n.type === 'message_reported');
        assert.equal(alertes.length, 1);
        assert.equal(r.etat.emissions.at(-1)[0], 'poolMessageRetire');
        assert.deepEqual(await lire(r, bob), [], 'caché aussi pour son auteur');
        assert.deepEqual(await lire(r, alice), ['Pas gentil'], 'l’organisateur tranche');
    });

    test('un message de l’organisateur signalé trois fois disparaît aussi pour lui', () => {
        const pool = quatre();
        const lignes = [{ id: '1', auteur: 'alice', texte: 'x', moment: '', signalePar: ['bob', 'carl', 'dora'] }];
        assert.deepEqual(discussion.vuePour(lignes, { pool, username: 'alice' }), []);
    });

    test('sans PostgreSQL : lecture vide et honnête', async () => {
        const r = monter({ ctxExtra: { usePostgres: false } });
        assert.deepEqual((await r.appeler('GET', url, { auth: bob })).body, { disponible: false, messages: [] });
        assert.equal((await r.appeler('POST', url, { auth: bob, body: { texte: 'Allo' } })).statusCode, 503);
    });
});
