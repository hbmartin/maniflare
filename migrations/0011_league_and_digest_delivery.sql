CREATE TABLE `movement_digests` (
	`id` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`user_id` text NOT NULL,
	`email_job` text NOT NULL,
	`movement_ids` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`sending_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `movement_digests_day_user_id` ON `movement_digests` (`day`,`user_id`);--> statement-breakpoint
ALTER TABLE `leagues_season_end_times` ADD `standings_published_at` integer;--> statement-breakpoint
ALTER TABLE `leagues_season_end_times` ADD `standings_calculated_at` integer;--> statement-breakpoint
CREATE INDEX `contract_movement_email_markers` ON `contract_movement_notifications` (`user_id`,`notification_id`) WHERE destination in ('email', 'email-uncertain');