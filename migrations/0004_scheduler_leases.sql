ALTER TABLE `scheduler_info` ADD `last_slot` integer;--> statement-breakpoint
ALTER TABLE `scheduler_info` ADD `lease_until` integer;--> statement-breakpoint
ALTER TABLE `scheduler_info` ADD `last_error` text;--> statement-breakpoint
ALTER TABLE `scheduler_info` ADD `last_error_time` integer;