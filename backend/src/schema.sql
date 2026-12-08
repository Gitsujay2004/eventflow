-- EventFlow schema compatibility entry point.
--
-- The authoritative, idempotent multi-event migrations live in:
--   backend/src/migrations/001_multi_event.sql
--   backend/src/migrations/002_email_queue.sql
--   backend/src/migrations/003_qr_audit.sql
--
-- `npm run seed` executes every migration in order. psql users can run this
-- file directly, which includes the migrations relative to this directory.

\ir migrations/001_multi_event.sql
\ir migrations/002_email_queue.sql
\ir migrations/003_qr_audit.sql
\ir migrations/004_participant_dob.sql
