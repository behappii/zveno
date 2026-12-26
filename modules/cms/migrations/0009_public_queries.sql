-- DESC puts NULL first. A non-null key also allows a single row comparison
-- across dated and undated posts, in both directions.
CREATE INDEX entries_public_order_idx
  ON entries (type, locale, (COALESCE(published_at, 'infinity'::timestamptz)), id)
  WHERE status = 'published' AND published_revision_id IS NOT NULL;

CREATE INDEX entries_public_group_idx
  ON entries (translation_group, locale)
  WHERE status = 'published' AND published_revision_id IS NOT NULL;
