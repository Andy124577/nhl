-- 0014 — Discussion du pool.
--
-- Une ligne par message ; on garde les 150 derniers de chaque pool
-- (db.insertPoolMessage). Le message part avec son auteur ou son pool : rien
-- ne reste d'un compte supprimé.
--
-- Un signalement par personne et par message. Au troisième, le message est
-- caché à tout le monde (lib/discussion.js) ; l'organisateur, prévenu dès le
-- premier, peut le retirer pour de bon.

CREATE TABLE IF NOT EXISTS pool_messages (
    id BIGSERIAL PRIMARY KEY,
    pool_id INTEGER NOT NULL REFERENCES pools(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pool_messages_pool ON pool_messages(pool_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_pool_messages_user ON pool_messages(user_id);

CREATE TABLE IF NOT EXISTS pool_message_reports (
    message_id BIGINT NOT NULL REFERENCES pool_messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_pool_message_reports_user ON pool_message_reports(user_id);
