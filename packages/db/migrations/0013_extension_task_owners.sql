-- Legacy task markers contain no package identity or checksum. Never infer
-- ownership from the package currently requesting the task.
CREATE TABLE extension_task_owners (
  task_id text PRIMARY KEY CHECK (task_id ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)+$'),
  package_key text NOT NULL REFERENCES extension_publishers(package_key)
    CHECK (starts_with(package_key, 'module/'))
);

-- Before signed service declarations the adoption step verified the entire
-- source journal. The source runner requires a matching module prefix.
-- Multiple source modules may share it. A later journal entry is not
-- adoption evidence. Only unique matches in the adopted release count.
WITH candidates AS (
  SELECT DISTINCT regexp_replace(j.id, '-v[1-9][0-9]*$', '') AS task_id, p.package_key
    FROM extension_adoptions a
    JOIN extension_packages p ON p.generation_id = a.generation_id
    JOIN _zveno_migrations j ON j.applied_at <= a.adopted_at
   WHERE starts_with(p.package_key, 'module/') AND p.enabled
     AND j.id ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)+-v[1-9][0-9]*$'
     AND starts_with(regexp_replace(j.id, '-v[1-9][0-9]*$', ''), split_part(p.package_key, '/', 2) || '-')
     AND NOT EXISTS (SELECT FROM extension_migrations m WHERE m.journal_id = j.id)
)
INSERT INTO extension_task_owners (task_id, package_key)
SELECT task_id, min(package_key) FROM candidates GROUP BY task_id HAVING count(*) = 1;
