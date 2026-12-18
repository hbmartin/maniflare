CREATE TABLE `balance_history_fence` (
	`source` integer NOT NULL,
	`source_id` text NOT NULL,
	`user_id` text,
	`effective_time` integer,
	PRIMARY KEY(`source`, `source_id`)
);
--> statement-breakpoint
CREATE INDEX `balance_history_first_fill` ON `balance_history_fence` (`user_id`,`effective_time`) WHERE source = 3;--> statement-breakpoint
CREATE INDEX `balance_history_unstamped_fills` ON `balance_history_fence` (`effective_time`) WHERE source = 3 and effective_time is null;--> statement-breakpoint
CREATE TABLE `balance_history_pending` (
	`user_id` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE `balance_history_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`cutover_at` integer,
	`last_time` integer DEFAULT 0 NOT NULL,
	`framed` integer DEFAULT false NOT NULL,
	`backfill_ready` integer DEFAULT false NOT NULL,
	`backfill_cursor` text
);
--> statement-breakpoint
CREATE TABLE `member_balance_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`effective_time` integer NOT NULL,
	`balance` real,
	`seed` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE INDEX `member_balance_history_user_time` ON `member_balance_history` (`user_id`,`effective_time`,`id`);--> statement-breakpoint
CREATE INDEX `member_balance_history_seed` ON `member_balance_history` (`user_id`) WHERE seed = 1;