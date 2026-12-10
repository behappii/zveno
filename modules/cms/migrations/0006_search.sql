CREATE TABLE entry_search (
  entry_id integer PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
  locale text NOT NULL,
  revision_id integer NOT NULL,
  document tsvector NOT NULL,
  CONSTRAINT entry_search_own_revision_fk FOREIGN KEY (entry_id, revision_id)
    REFERENCES revisions(entry_id, id) ON DELETE CASCADE
);
CREATE INDEX entry_search_document_idx ON entry_search USING gin(document);
