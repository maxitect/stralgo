-- The learner service's user of the database (SPEC §10.5): it reads the catalogue's vectors and no other column of any
-- table. Run at every start of the learner's profile, by `learner-init` in compose.yaml
SELECT 'CREATE ROLE stralgo_learner' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'stralgo_learner') \gexec

ALTER ROLE stralgo_learner WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD :'password';
ALTER ROLE stralgo_learner SET default_transaction_read_only = on;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM stralgo_learner;
GRANT SELECT (title_id, model_id, embedding, document_hash) ON title_embeddings TO stralgo_learner;
-- Not even a temporary table. The application's own user owns the database and keeps the right
REVOKE TEMPORARY ON DATABASE :"DBNAME" FROM PUBLIC;
