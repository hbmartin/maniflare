ALTER TABLE `movement_digests` ADD `queue_published_at` integer;--> statement-breakpoint
ALTER TABLE `movement_digests` ADD `retry_not_before_at` integer;--> statement-breakpoint
CREATE INDEX `movement_digests_state_queue_published_at` ON `movement_digests` (`state`,`queue_published_at`);