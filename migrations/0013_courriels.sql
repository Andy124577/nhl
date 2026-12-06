-- 0013 — Adresse courriel des comptes, et liens à usage unique.
--
-- La migration 0009 ne gardait rien de Google sauf son identifiant, par
-- minimisation (Loi 25). Le courriel devient maintenant nécessaire : sans lui,
-- un mot de passe oublié voulait dire un compte perdu. Il ne sert qu'à ça et
-- aux avis de sécurité (confidentialite.html), et n'est montré à personne
-- d'autre que le titulaire.
--
-- `email` ne contient QUE des adresses confirmées (lien reçu et ouvert, ou
-- adresse vérifiée par Google). Une adresse tapée mais pas encore confirmée
-- attend dans `email_pending` : elle ne reçoit jamais de lien de
-- réinitialisation. Sans cette séparation, taper l'adresse de quelqu'un
-- d'autre suffirait à recevoir ses liens.
--
-- Unique sur `email` seulement : une adresse en attente ne bloque personne.
-- Sinon, n'importe qui pourrait « réserver » l'adresse d'un autre en la
-- tapant sans jamais la confirmer. Les adresses sont enregistrées en
-- minuscules (lib/courriel.js), d'où un index simple.
--
-- `account_tokens` : seule l'empreinte SHA-256 du jeton est gardée, comme
-- pour les sessions. Un jeton sert une fois (`used_at`) et expire.

ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_pending TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS account_tokens (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
    token_hash TEXT NOT NULL UNIQUE,
    email TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_account_tokens_user ON account_tokens(user_id, purpose);
