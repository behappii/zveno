DO $$
DECLARE duplicates text;
BEGIN
 SELECT string_agg(format('group=%s locale=%s ids=%s', translation_group, locale, ids), '; ')
 INTO duplicates FROM (SELECT type, locale, translation_group, string_agg(id::text, ',' ORDER BY id) ids
 FROM entries GROUP BY type, locale, translation_group HAVING count(*) > 1) d;
 IF duplicates IS NOT NULL THEN RAISE EXCEPTION 'Duplicate translation groups: %', duplicates; END IF;
END $$;
ALTER TABLE entries ADD COLUMN seo jsonb NOT NULL DEFAULT '{"noindex":false}';
ALTER TABLE entries ADD COLUMN published_revision_id integer;
ALTER TABLE entries ADD COLUMN published_slug text;
CREATE UNIQUE INDEX entries_type_locale_group_idx ON entries(type, locale, translation_group);
CREATE UNIQUE INDEX entries_published_slug_idx ON entries(type, locale, published_slug);
CREATE TABLE revisions (
 id serial PRIMARY KEY,
 entry_id integer NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
 version integer NOT NULL CHECK(version > 0),
 snapshot jsonb NOT NULL,
 author_id integer REFERENCES users(id) ON DELETE SET NULL,
 action text NOT NULL CHECK(action IN ('create','update','publish','unpublish','restore','translate','backfill')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(entry_id, version), UNIQUE(entry_id, id)
);
INSERT INTO revisions(entry_id,version,snapshot,author_id,action,created_at)
 SELECT id,version,jsonb_build_object('schemaVersion',1,'title',title,'slug',slug,'data',data,'blocks',blocks,'seo',seo,'termIds','[]'::jsonb),author_id,'backfill',updated_at FROM entries;
UPDATE entries e SET published_revision_id=r.id, published_slug=e.slug FROM revisions r WHERE r.entry_id=e.id AND e.status='published';
ALTER TABLE entries ADD CONSTRAINT entries_own_published_revision_fk FOREIGN KEY(id,published_revision_id) REFERENCES revisions(entry_id,id);
