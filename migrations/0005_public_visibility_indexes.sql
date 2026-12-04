DROP INDEX `contract_comments_listed_created_time_idx`;--> statement-breakpoint
CREATE INDEX `contract_comments_listed_created_time_idx` ON `contract_comments` (`created_time`) WHERE visibility = 'public';--> statement-breakpoint
DROP INDEX `contracts_feed_created`;--> statement-breakpoint
CREATE INDEX `contracts_feed_created` ON `contracts` (`created_time`) WHERE resolution_time is null and visibility = 'public';