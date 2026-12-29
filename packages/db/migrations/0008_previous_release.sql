-- Retain just the preceding generation for immutable assets referenced by in-flight pages.
ALTER TABLE extension_active ADD COLUMN previous_generation uuid REFERENCES extension_generations(id);
UPDATE extension_active AS active SET previous_generation = (
  SELECT previous_generation FROM extension_operations
  WHERE target_generation = active.generation_id AND stage = 'accepted'
  ORDER BY created_at DESC, id LIMIT 1
);
