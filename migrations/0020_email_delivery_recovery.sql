CREATE TABLE `queued_email_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`claim_token` text NOT NULL,
	`retry_at` integer,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `queued_email_deliveries_expires_at` ON `queued_email_deliveries` (`expires_at`);--> statement-breakpoint
ALTER TABLE `movement_digests` ADD `queue_publish_token` text;--> statement-breakpoint
ALTER TABLE `movement_digests` ADD `queue_publish_lease_until` integer;
--> statement-breakpoint
-- Under PR #28 a repair cleared the timestamp but kept the run ID. Migration
-- 0019 could give those digests a publication timestamp even after the message
-- was acknowledged. A persisted cooldown identifies rows that may be affected.
UPDATE `movement_digests`
SET `queue_published_at` = NULL, `queue_published_run_id` = NULL
WHERE `state` = 'pending' AND `queue_published_run_id` IS NOT NULL
  AND `retry_not_before_at` IS NOT NULL;
