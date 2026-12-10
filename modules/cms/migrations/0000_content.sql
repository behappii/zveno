CREATE TABLE IF NOT EXISTS entries (
  id serial PRIMARY KEY,
  type text NOT NULL,
  locale text NOT NULL,
  translation_group uuid NOT NULL,
  slug text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  title text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  author_id integer REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entries_type_locale_slug_unique UNIQUE (type, locale, slug),
  CONSTRAINT entries_status_check CHECK (status IN ('draft', 'published', 'review'))
);

CREATE INDEX IF NOT EXISTS entries_status_published_at_idx
  ON entries (status, published_at);

CREATE TABLE IF NOT EXISTS terms (
  id serial PRIMARY KEY,
  taxonomy text NOT NULL,
  locale text NOT NULL,
  translation_group uuid NOT NULL,
  slug text NOT NULL,
  name text NOT NULL,
  parent_id integer REFERENCES terms(id) ON DELETE SET NULL,
  CONSTRAINT terms_taxonomy_locale_slug_unique UNIQUE (taxonomy, locale, slug)
);

CREATE INDEX IF NOT EXISTS entries_data_gin_idx ON entries USING gin (data);
