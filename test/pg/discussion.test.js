/**
 * La discussion d'un pool, contre un vrai PostgreSQL : le ménage au fil des
 * envois, les signalements, et ce qui part avec un compte.
 *
 *   TEST_DATABASE_URL=postgres://…/fantazy_test npm run test:pg
 */

'use strict';

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const URL_TEST = process.env.TEST_DATABASE_URL;
const RAISON = !URL_TEST
    ? 'TEST_DATABASE_URL absent : ces tests écrivent, ils exigent une base jetable'
    : (URL_TEST === process.env.DATABASE_URL ? 'TEST_DATABASE_URL identique à DATABASE_URL' : null);

describe('discussion PostgreSQL', { skip: RAISON || false }, () => {
    let db;
    let pool;
    let poolId;
    const NOM = 'ZZTestDiscussion';
    const ids = {};

    async function nettoyer() {
        await pool.query('DELETE FROM pools WHERE pool_name = $1', [NOM]);
        await pool.query("DELETE FROM users WHERE username LIKE 'zztest_disc%'");
    }

    before(async () => {
        process.env.DATABASE_URL = URL_TEST;
        delete require.cache[require.resolve('../../db.js')];
        db = require('../../db.js');
        pool = db.pool;
        await db.runMigrations({ dossier: path.join(__dirname, '../../migrations'), silencieux: true });
        await nettoyer();
        poolId = (await pool.query('INSERT INTO pools (pool_name, pool_data) VALUES ($1, $2) RETURNING id', [NOM, '{"teams":{}}'])).rows[0].id;
        for (const nom of ['a', 'b']) {
            ids[nom] = (await pool.query('INSERT INTO users (username, password) VALUES ($1, $2) RETURNING id', [`zztest_disc_${nom}`, 'x'])).rows[0].id;
        }
    });

    after(async () => {
        try { await nettoyer(); } finally { if (pool) await pool.end(); }
    });

    test('garde les derniers messages, compte un signalement par personne, suit le compte', async () => {
        for (let i = 1; i <= 6; i++) await db.insertPoolMessage({ poolId, userId: i % 2 ? ids.a : ids.b, texte: `m${i}`, garder: 4 });
        const messages = await db.getPoolMessages(poolId);
        assert.deepEqual(messages.map(m => m.texte), ['m3', 'm4', 'm5', 'm6']);
        assert.equal(messages[0].auteur, 'zztest_disc_a');

        assert.equal(await db.reportPoolMessage(messages[0].id, ids.b), true);
        assert.equal(await db.reportPoolMessage(messages[0].id, ids.b), false);
        assert.deepEqual((await db.getPoolMessages(poolId))[0].signalePar, ['zztest_disc_b']);

        assert.equal(await db.deletePoolMessage(poolId + 1, messages[3].id), false, 'pas depuis un autre pool');
        assert.equal(await db.deletePoolMessage(poolId, messages[3].id), true);
        assert.deepEqual((await db.exportPoolMessagesForUser(ids.b)).map(m => m.texte), ['m4']);

        await pool.query('DELETE FROM users WHERE id = $1', [ids.b]);
        assert.deepEqual((await db.getPoolMessages(poolId)).map(m => [m.texte, m.signalePar]), [['m3', []], ['m5', []]]);
    });
});
