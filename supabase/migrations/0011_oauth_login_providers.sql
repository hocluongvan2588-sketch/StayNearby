-- OAuth (Google / Apple) accounts have no local password: allow NULL hash
-- and remember which provider identity created/linked the account.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE users ADD COLUMN IF NOT EXISTS oauth_provider TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS oauth_sub TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_oauth_identity_idx
  ON users (oauth_provider, oauth_sub)
  WHERE oauth_provider IS NOT NULL AND oauth_sub IS NOT NULL;
