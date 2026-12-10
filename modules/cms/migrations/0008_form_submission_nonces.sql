-- Keep retries idempotent after deleting an inquiry, for the remaining token lifetime.
CREATE TABLE form_submission_nonces (
  nonce_hash text PRIMARY KEY CHECK (nonce_hash ~ '^[a-f0-9]{64}$'),
  submission_id integer CHECK (submission_id > 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX form_submission_nonces_expiry_idx ON form_submission_nonces(expires_at, nonce_hash);

INSERT INTO form_submission_nonces (nonce_hash, submission_id, expires_at)
SELECT nonce_hash, id, created_at + interval '30 minutes'
FROM form_submissions
WHERE created_at > statement_timestamp() - interval '30 minutes';
