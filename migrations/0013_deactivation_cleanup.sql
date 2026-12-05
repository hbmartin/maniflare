CREATE TABLE `deactivation_cleanup` (
	`user_id` text PRIMARY KEY NOT NULL,
	`cutoff` integer NOT NULL,
	`session_tokens` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `users` ADD `auth_revoked_before` integer;
--> statement-breakpoint
-- A sign-in or key creation that started before Deactivation can reach D1
-- afterward. Reject it at insertion even if the account was reactivated.
CREATE TRIGGER auth_session_after_revocation
BEFORE INSERT ON auth_session FOR EACH ROW WHEN EXISTS (
  SELECT 1 FROM users u WHERE u.id = new.user_id
  AND (u.deactivated_time IS NOT NULL OR new.created_at <= u.auth_revoked_before)
)
BEGIN
  SELECT RAISE(ABORT, 'Session was issued before revocation');
END;
--> statement-breakpoint
CREATE TRIGGER auth_key_after_revocation
BEFORE INSERT ON auth_api_key FOR EACH ROW WHEN EXISTS (
  SELECT 1 FROM users u WHERE u.id = new.reference_id
  AND (u.deactivated_time IS NOT NULL OR new.created_at <= u.auth_revoked_before)
)
BEGIN
  SELECT RAISE(ABORT, 'API key was issued before revocation');
END;
