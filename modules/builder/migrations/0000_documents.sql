CREATE TABLE builder_documents (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('page', 'template')),
  key text NOT NULL,
  locale text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  published_revision integer,
  published_by integer REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz,
  UNIQUE (kind, key, locale)
);

CREATE TABLE builder_revisions (
  document_id integer NOT NULL REFERENCES builder_documents(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  title text NOT NULL,
  document jsonb NOT NULL,
  author_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, revision)
);

-- Первую редакцию вставляем сразу после создания документа в той же транзакции.
ALTER TABLE builder_documents
  ADD CONSTRAINT builder_current_revision_fk FOREIGN KEY (id, revision)
    REFERENCES builder_revisions(document_id, revision) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT builder_published_revision_fk FOREIGN KEY (id, published_revision)
    REFERENCES builder_revisions(document_id, revision);
