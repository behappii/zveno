DO $$
DECLARE duplicate record;
BEGIN
  SELECT taxonomy, locale, translation_group INTO duplicate
  FROM terms GROUP BY taxonomy, locale, translation_group HAVING count(*) > 1 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Duplicate term translations: taxonomy %, locale %, group %',
      duplicate.taxonomy, duplicate.locale, duplicate.translation_group;
  END IF;
END $$;

CREATE UNIQUE INDEX terms_taxonomy_locale_group_idx ON terms (taxonomy, locale, translation_group);

CREATE TABLE entry_terms (
  entry_id integer NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  term_id integer NOT NULL REFERENCES terms(id) ON DELETE RESTRICT,
  PRIMARY KEY (entry_id, term_id)
);
CREATE INDEX entry_terms_term_id_idx ON entry_terms (term_id);
