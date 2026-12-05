CREATE TABLE `bounty_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `scheduled_bounty_awards` (
	`run_id` text NOT NULL,
	`contract_id` text NOT NULL,
	`comment_id` text NOT NULL,
	`from_user_id` text NOT NULL,
	`to_user_id` text NOT NULL,
	`amount` real NOT NULL,
	`txn_id` text,
	PRIMARY KEY(`run_id`, `contract_id`, `comment_id`),
	FOREIGN KEY (`run_id`) REFERENCES `bounty_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
