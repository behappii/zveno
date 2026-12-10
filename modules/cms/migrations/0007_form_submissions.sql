CREATE TABLE form_submissions (
  id serial PRIMARY KEY,
  form_key text NOT NULL CHECK (form_key = 'contact'),
  locale text NOT NULL CHECK (char_length(locale) > 0),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  email text NOT NULL CHECK (char_length(email) BETWEEN 1 AND 320),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 5000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','read')),
  created_at timestamptz NOT NULL DEFAULT now(),
  nonce_hash text NOT NULL UNIQUE CHECK (nonce_hash ~ '^[a-f0-9]{64}$')
);
CREATE INDEX form_submissions_created_at_idx ON form_submissions(created_at DESC,id DESC);
