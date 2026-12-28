-- Leave earlier sessions unbound. Their original role cannot be inferred safely.
ALTER TABLE sessions ADD COLUMN role_at_login text;
