CREATE TABLE `auth_account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `auth_account_userId_idx` ON `auth_account` (`user_id`);--> statement-breakpoint
CREATE TABLE `auth_api_key` (
	`id` text PRIMARY KEY NOT NULL,
	`config_id` text DEFAULT 'default' NOT NULL,
	`name` text,
	`start` text,
	`reference_id` text NOT NULL,
	`prefix` text,
	`key` text NOT NULL,
	`refill_interval` integer,
	`refill_amount` integer,
	`last_refill_at` integer,
	`enabled` integer DEFAULT true,
	`rate_limit_enabled` integer DEFAULT true,
	`rate_limit_time_window` integer DEFAULT 86400000,
	`rate_limit_max` integer DEFAULT 10,
	`request_count` integer DEFAULT 0,
	`remaining` integer,
	`last_request` integer,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`permissions` text,
	`metadata` text
);
--> statement-breakpoint
CREATE INDEX `auth_api_key_configId_idx` ON `auth_api_key` (`config_id`);--> statement-breakpoint
CREATE INDEX `auth_api_key_referenceId_idx` ON `auth_api_key` (`reference_id`);--> statement-breakpoint
CREATE INDEX `auth_api_key_key_idx` ON `auth_api_key` (`key`);--> statement-breakpoint
CREATE TABLE `auth_rate_limit` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`count` integer NOT NULL,
	`last_request` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_rate_limit_key_unique` ON `auth_rate_limit` (`key`);--> statement-breakpoint
CREATE TABLE `auth_session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_session_token_unique` ON `auth_session` (`token`);--> statement-breakpoint
CREATE INDEX `auth_session_userId_idx` ON `auth_session` (`user_id`);--> statement-breakpoint
CREATE TABLE `auth_user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_user_email_unique` ON `auth_user` (`email`);--> statement-breakpoint
CREATE TABLE `auth_verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `auth_verification_identifier_idx` ON `auth_verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `contract_bets` (
	`bet_id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(9)))) NOT NULL,
	`contract_id` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`expires_at` integer,
	`data` text NOT NULL,
	`user_id` text GENERATED ALWAYS AS (json_extract(data, '$.userId')) VIRTUAL NOT NULL,
	`answer_id` text GENERATED ALWAYS AS (json_extract(data, '$.answerId')) VIRTUAL,
	`amount` real GENERATED ALWAYS AS (json_extract(data, '$.amount')) VIRTUAL,
	`shares` real GENERATED ALWAYS AS (json_extract(data, '$.shares')) VIRTUAL,
	`outcome` text GENERATED ALWAYS AS (json_extract(data, '$.outcome')) VIRTUAL,
	`prob_before` real GENERATED ALWAYS AS (json_extract(data, '$.probBefore')) VIRTUAL,
	`prob_after` real GENERATED ALWAYS AS (json_extract(data, '$.probAfter')) VIRTUAL,
	`loan_amount` real GENERATED ALWAYS AS (json_extract(data, '$.loanAmount')) VIRTUAL,
	`is_redemption` integer GENERATED ALWAYS AS (json_extract(data, '$.isRedemption')) VIRTUAL,
	`is_api` integer GENERATED ALWAYS AS (json_extract(data, '$.isApi')) VIRTUAL,
	`is_filled` integer GENERATED ALWAYS AS (json_extract(data, '$.isFilled')) VIRTUAL,
	`is_cancelled` integer GENERATED ALWAYS AS (json_extract(data, '$.isCancelled')) VIRTUAL
);
--> statement-breakpoint
CREATE INDEX `contract_bets_created_time` ON `contract_bets` (`contract_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_bets_contract_user_id` ON `contract_bets` (`contract_id`,`user_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_bets_contract_limit_orders` ON `contract_bets` (`contract_id`,`is_filled`,`is_cancelled`,`is_redemption`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_bets_historical_probs` ON `contract_bets` (`contract_id`,`answer_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_bets_created_time_only` ON `contract_bets` (`created_time`);--> statement-breakpoint
CREATE INDEX `contract_bets_user_id_created_time` ON `contract_bets` (`user_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_bets_user_outstanding_limit_orders` ON `contract_bets` (`user_id`,`is_filled`,`is_cancelled`);--> statement-breakpoint
CREATE INDEX `contract_bets_contract_open_limit_orders` ON `contract_bets` (`contract_id`,`created_time`) WHERE is_filled = false and is_cancelled = false;--> statement-breakpoint
CREATE INDEX `contract_bets_expiring_limit_orders` ON `contract_bets` (`expires_at`) WHERE is_filled = false and is_cancelled = false and expires_at is not null;--> statement-breakpoint
CREATE INDEX `contract_bets_comment_replies` ON `contract_bets` (`contract_id`,`created_time`) WHERE data ->> 'replyToCommentId' is not null;--> statement-breakpoint
CREATE TABLE `user_contract_metrics` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`contract_id` text NOT NULL,
	`answer_id` text,
	`answer_key` text GENERATED ALWAYS AS (coalesce(answer_id, '')) VIRTUAL,
	`data` text NOT NULL,
	`has_shares` integer,
	`has_yes_shares` integer,
	`has_no_shares` integer,
	`total_shares_yes` real,
	`total_shares_no` real,
	`profit` real,
	`profit_adjustment` real,
	`loan` real DEFAULT 0 NOT NULL,
	`margin_loan` real DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unique_user_contract_answer` ON `user_contract_metrics` (`user_id`,`contract_id`,`answer_key`);--> statement-breakpoint
CREATE INDEX `contract_metrics_answer_id` ON `user_contract_metrics` (`contract_id`,`answer_id`);--> statement-breakpoint
CREATE INDEX `user_contract_metrics_contract_profit` ON `user_contract_metrics` (`contract_id`,`profit`);--> statement-breakpoint
CREATE INDEX `user_contract_metrics_recent_bets` ON `user_contract_metrics` (`user_id`,(data ->> 'lastBetTime'));--> statement-breakpoint
CREATE TABLE `contract_comment_edits` (
	`id` integer PRIMARY KEY NOT NULL,
	`contract_id` text NOT NULL,
	`comment_id` text NOT NULL,
	`editor_id` text NOT NULL,
	`data` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `comment_edits_comment_id_idx` ON `contract_comment_edits` (`comment_id`);--> statement-breakpoint
CREATE TABLE `contract_comments` (
	`contract_id` text NOT NULL,
	`comment_id` text NOT NULL,
	`data` text NOT NULL,
	`user_id` text GENERATED ALWAYS AS (json_extract(data, '$.userId')) VIRTUAL NOT NULL,
	`created_time` integer GENERATED ALWAYS AS (json_extract(data, '$.createdTime')) VIRTUAL NOT NULL,
	`visibility` text GENERATED ALWAYS AS (json_extract(data, '$.visibility')) VIRTUAL,
	`likes` integer DEFAULT 0 NOT NULL,
	`dislikes` integer DEFAULT 0,
	PRIMARY KEY(`contract_id`, `comment_id`)
);
--> statement-breakpoint
CREATE INDEX `contract_comments_id` ON `contract_comments` (`comment_id`);--> statement-breakpoint
CREATE INDEX `contract_comments_contract_id_created_time_idx` ON `contract_comments` (`contract_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_comments_created_time_idx` ON `contract_comments` (`created_time`);--> statement-breakpoint
CREATE INDEX `contract_comments_listed_created_time_idx` ON `contract_comments` (`created_time`) WHERE visibility = 'listed';--> statement-breakpoint
CREATE INDEX `contracts_comments_user_id` ON `contract_comments` (`user_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_replies` ON `contract_comments` ((data ->> 'replyToCommentId'),`contract_id`,`created_time`);--> statement-breakpoint
CREATE TABLE `user_reactions` (
	`user_id` text NOT NULL,
	`reaction_id` text DEFAULT (lower(hex(randomblob(9)))) NOT NULL,
	`content_id` text NOT NULL,
	`content_type` text NOT NULL,
	`content_owner_id` text NOT NULL,
	`reaction_type` text DEFAULT 'like' NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `reaction_id`)
);
--> statement-breakpoint
CREATE INDEX `user_reactions_content_id_raw` ON `user_reactions` (`content_id`);--> statement-breakpoint
CREATE TABLE `leagues` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))) NOT NULL,
	`user_id` text NOT NULL,
	`season` integer NOT NULL,
	`division` integer NOT NULL,
	`cohort` text NOT NULL,
	`mana_earned` real DEFAULT 0 NOT NULL,
	`mana_earned_breakdown` text DEFAULT '{}' NOT NULL,
	`rank_snapshot` integer,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unique_user_id_season` ON `leagues` (`user_id`,`season`);--> statement-breakpoint
CREATE TABLE `leagues_season_end_times` (
	`season` integer PRIMARY KEY NOT NULL,
	`end_time` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	CONSTRAINT "leagues_season_end_times_status_check" CHECK(status in ('active', 'processing', 'complete'))
);
--> statement-breakpoint
CREATE TABLE `mv_ach_account_age` (
	`user_id` text PRIMARY KEY NOT NULL,
	`account_age_years` real NOT NULL,
	`account_age_rank` integer NOT NULL,
	`account_age_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_ach_comments` (
	`user_id` text PRIMARY KEY NOT NULL,
	`number_of_comments` integer NOT NULL,
	`comments_rank` integer NOT NULL,
	`comments_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_ach_creator_contracts` (
	`user_id` text PRIMARY KEY NOT NULL,
	`total_markets_created` integer NOT NULL,
	`total_liquidity_created_markets` real NOT NULL,
	`markets_created_rank` integer NOT NULL,
	`markets_created_percentile` real NOT NULL,
	`liquidity_rank` integer NOT NULL,
	`liquidity_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_ach_creator_traders` (
	`user_id` text PRIMARY KEY NOT NULL,
	`creator_traders` integer NOT NULL,
	`creator_traders_rank` integer NOT NULL,
	`creator_traders_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_ach_leagues` (
	`user_id` text PRIMARY KEY NOT NULL,
	`seasons_gold_or_higher` integer NOT NULL,
	`seasons_platinum_or_higher` integer NOT NULL,
	`seasons_diamond_or_higher` integer NOT NULL,
	`seasons_masters` integer NOT NULL,
	`largest_league_season_earnings` real NOT NULL,
	`seasons_gold_or_higher_rank` integer NOT NULL,
	`seasons_gold_or_higher_percentile` real NOT NULL,
	`seasons_platinum_or_higher_rank` integer NOT NULL,
	`seasons_platinum_or_higher_percentile` real NOT NULL,
	`seasons_diamond_or_higher_rank` integer NOT NULL,
	`seasons_diamond_or_higher_percentile` real NOT NULL,
	`seasons_masters_rank` integer NOT NULL,
	`seasons_masters_percentile` real NOT NULL,
	`largest_league_season_earnings_rank` integer NOT NULL,
	`largest_league_season_earnings_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_ach_pnl` (
	`user_id` text PRIMARY KEY NOT NULL,
	`profitable_markets_count` integer NOT NULL,
	`unprofitable_markets_count` integer NOT NULL,
	`largest_profitable_trade_value` real NOT NULL,
	`largest_unprofitable_trade_value` real NOT NULL,
	`profitable_markets_rank` integer NOT NULL,
	`profitable_markets_percentile` real NOT NULL,
	`unprofitable_markets_rank` integer NOT NULL,
	`unprofitable_markets_percentile` real NOT NULL,
	`largest_profitable_trade_rank` integer NOT NULL,
	`largest_profitable_trade_percentile` real NOT NULL,
	`largest_unprofitable_trade_rank` integer NOT NULL,
	`largest_unprofitable_trade_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_ach_txns_achievements` (
	`user_id` text PRIMARY KEY NOT NULL,
	`mod_tickets_resolved` integer NOT NULL,
	`charity_donated_mana` real NOT NULL,
	`longest_betting_streak` integer NOT NULL,
	`mod_tickets_rank` integer NOT NULL,
	`mod_tickets_percentile` real NOT NULL,
	`charity_donated_rank` integer NOT NULL,
	`charity_donated_percentile` real NOT NULL,
	`longest_betting_streak_rank` integer NOT NULL,
	`longest_betting_streak_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_ach_volume` (
	`user_id` text PRIMARY KEY NOT NULL,
	`total_volume_mana` real NOT NULL,
	`volume_rank` integer NOT NULL,
	`volume_percentile` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `predictle_daily` (
	`date_pt` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer))
);
--> statement-breakpoint
CREATE TABLE `predictle_results` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`puzzle_number` integer NOT NULL,
	`attempts` integer NOT NULL,
	`won` integer NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `predictle_results_user_id_puzzle_number_key` ON `predictle_results` (`user_id`,`puzzle_number`);--> statement-breakpoint
CREATE INDEX `idx_predictle_results_puzzle_number` ON `predictle_results` (`puzzle_number`);--> statement-breakpoint
CREATE TABLE `user_quest_metrics` (
	`user_id` text NOT NULL,
	`score_id` text NOT NULL,
	`score_value` real NOT NULL,
	`idempotency_key` text,
	PRIMARY KEY(`user_id`, `score_id`)
);
--> statement-breakpoint
CREATE TABLE `user_stats` (
	`user_id` text PRIMARY KEY NOT NULL,
	`trades` integer DEFAULT 0 NOT NULL,
	`updated_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invitations` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(9)))) NOT NULL,
	`email` text NOT NULL,
	`starting_mana` real NOT NULL,
	`role` text,
	`invited_by_id` text,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`last_sent_time` integer,
	`accepted_time` integer,
	`accepted_user_id` text,
	`revoked_time` integer,
	CONSTRAINT "invitations_email_lowercase" CHECK(email = lower(email)),
	CONSTRAINT "invitations_role_check" CHECK(role in ('admin', 'mod'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_pending_email` ON `invitations` (`email`) WHERE accepted_time is null and revoked_time is null;--> statement-breakpoint
CREATE TABLE `manalink_claims` (
	`manalink_id` text NOT NULL,
	`txn_id` text NOT NULL,
	PRIMARY KEY(`manalink_id`, `txn_id`)
);
--> statement-breakpoint
CREATE TABLE `manalinks` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(12)))) NOT NULL,
	`creator_id` text NOT NULL,
	`amount` real NOT NULL,
	`max_uses` real,
	`message` text,
	`expires_time` integer,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer))
);
--> statement-breakpoint
CREATE INDEX `manalinks_creator_id` ON `manalinks` (`creator_id`);--> statement-breakpoint
CREATE TABLE `user_contract_loans` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`contract_id` text NOT NULL,
	`answer_id` text,
	`answer_key` text GENERATED ALWAYS AS (coalesce(answer_id, '')) VIRTUAL,
	`loan_day_integral` real DEFAULT 0 NOT NULL,
	`last_loan_update_time` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unique_user_contract_answer_loan` ON `user_contract_loans` (`user_id`,`contract_id`,`answer_key`);--> statement-breakpoint
CREATE INDEX `user_contract_loans_contract` ON `user_contract_loans` (`contract_id`);--> statement-breakpoint
CREATE TABLE `answers` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(9)))) NOT NULL,
	`contract_id` text,
	`user_id` text,
	`index` integer,
	`text` text,
	`short_text` text,
	`color` text,
	`image_url` text,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)),
	`is_other` integer DEFAULT false NOT NULL,
	`pool_yes` real,
	`pool_no` real,
	`p` real DEFAULT 0.5 NOT NULL,
	`prob` real,
	`prob_change_day` real DEFAULT 0,
	`prob_change_week` real DEFAULT 0,
	`prob_change_month` real DEFAULT 0,
	`total_liquidity` real DEFAULT 0,
	`subsidy_pool` real DEFAULT 0,
	`volume` real DEFAULT 0,
	`midpoint` real,
	`resolution` text,
	`resolution_probability` real,
	`resolution_time` integer,
	`resolver_id` text
);
--> statement-breakpoint
CREATE INDEX `answer_contract_id` ON `answers` (`contract_id`);--> statement-breakpoint
CREATE TABLE `chart_annotations` (
	`id` integer PRIMARY KEY NOT NULL,
	`contract_id` text NOT NULL,
	`answer_id` text,
	`comment_id` text,
	`event_time` integer NOT NULL,
	`text` text,
	`external_url` text,
	`thumbnail_url` text,
	`prob_change` real,
	`creator_id` text NOT NULL,
	`creator_name` text NOT NULL,
	`creator_username` text NOT NULL,
	`creator_avatar_url` text NOT NULL,
	`user_id` text,
	`up_votes` integer DEFAULT 0 NOT NULL,
	`down_votes` integer DEFAULT 0 NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "chart_annotations_prob_change_check" CHECK(prob_change >= -1 and prob_change <= 1)
);
--> statement-breakpoint
CREATE INDEX `contract_annotations_event_time` ON `chart_annotations` (`contract_id`,`event_time`);--> statement-breakpoint
CREATE TABLE `contract_edits` (
	`id` integer PRIMARY KEY NOT NULL,
	`contract_id` text NOT NULL,
	`editor_id` text NOT NULL,
	`data` text NOT NULL,
	`updated_keys` text,
	`idempotency_key` text,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `contract_edits_contract_id_idx` ON `contract_edits` (`contract_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `contract_edits_idempotency_key` ON `contract_edits` (`contract_id`,`idempotency_key`) WHERE idempotency_key is not null;--> statement-breakpoint
CREATE TABLE `contract_follows` (
	`contract_id` text NOT NULL,
	`follow_id` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`contract_id`, `follow_id`)
);
--> statement-breakpoint
CREATE INDEX `contract_follows_idx` ON `contract_follows` (`follow_id`);--> statement-breakpoint
CREATE TABLE `contract_liquidity` (
	`contract_id` text NOT NULL,
	`liquidity_id` text NOT NULL,
	`data` text NOT NULL,
	`user_id` text GENERATED ALWAYS AS (json_extract(data, '$.userId')) VIRTUAL NOT NULL,
	`created_time` integer GENERATED ALWAYS AS (json_extract(data, '$.createdTime')) VIRTUAL,
	PRIMARY KEY(`contract_id`, `liquidity_id`)
);
--> statement-breakpoint
CREATE INDEX `contract_liquidity_user_id` ON `contract_liquidity` (`user_id`,`created_time`);--> statement-breakpoint
CREATE TABLE `contracts` (
	`id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`slug` text GENERATED ALWAYS AS (json_extract(data, '$.slug')) VIRTUAL,
	`question` text GENERATED ALWAYS AS (json_extract(data, '$.question')) VIRTUAL,
	`creator_id` text GENERATED ALWAYS AS (json_extract(data, '$.creatorId')) VIRTUAL,
	`visibility` text GENERATED ALWAYS AS (json_extract(data, '$.visibility')) VIRTUAL,
	`mechanism` text GENERATED ALWAYS AS (json_extract(data, '$.mechanism')) VIRTUAL,
	`outcome_type` text GENERATED ALWAYS AS (json_extract(data, '$.outcomeType')) VIRTUAL,
	`unique_bettor_count` integer GENERATED ALWAYS AS (coalesce(json_extract(data, '$.uniqueBettorCount'), 0)) VIRTUAL NOT NULL,
	`created_time` integer GENERATED ALWAYS AS (json_extract(data, '$.createdTime')) VIRTUAL,
	`close_time` integer GENERATED ALWAYS AS (json_extract(data, '$.closeTime')) VIRTUAL,
	`resolution_time` integer GENERATED ALWAYS AS (json_extract(data, '$.resolutionTime')) VIRTUAL,
	`resolution_probability` real GENERATED ALWAYS AS (json_extract(data, '$.resolutionProbability')) VIRTUAL,
	`resolution` text GENERATED ALWAYS AS (json_extract(data, '$.resolution')) VIRTUAL,
	`deleted` integer GENERATED ALWAYS AS (coalesce(json_extract(data, '$.deleted'), 0)) VIRTUAL,
	`group_slugs` text GENERATED ALWAYS AS (json_extract(data, '$.groupSlugs')) VIRTUAL,
	`last_updated_time` integer GENERATED ALWAYS AS (json_extract(data, '$.lastUpdatedTime')) VIRTUAL,
	`last_bet_time` integer GENERATED ALWAYS AS (json_extract(data, '$.lastBetTime')) VIRTUAL,
	`last_comment_time` integer GENERATED ALWAYS AS (json_extract(data, '$.lastCommentTime')) VIRTUAL,
	`importance_score` real DEFAULT 0 NOT NULL,
	`freshness_score` real DEFAULT 0 NOT NULL,
	`daily_score` real DEFAULT 0 NOT NULL,
	`home_page_score_adjustment` real,
	`home_page_score_adjustment_expires_at` integer,
	`view_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `contracts_slug` ON `contracts` (`slug`);--> statement-breakpoint
CREATE INDEX `contracts_creator_id` ON `contracts` (`creator_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contracts_created_time` ON `contracts` (`created_time`);--> statement-breakpoint
CREATE INDEX `contracts_close_time` ON `contracts` (`close_time`);--> statement-breakpoint
CREATE INDEX `contracts_resolution_time` ON `contracts` (`resolution_time`);--> statement-breakpoint
CREATE INDEX `contracts_last_bet_time` ON `contracts` (`last_bet_time`);--> statement-breakpoint
CREATE INDEX `contracts_last_comment_time` ON `contracts` (`last_comment_time`);--> statement-breakpoint
CREATE INDEX `contracts_last_updated_time` ON `contracts` (`last_updated_time`);--> statement-breakpoint
CREATE INDEX `contracts_importance_score` ON `contracts` (`importance_score`);--> statement-breakpoint
CREATE INDEX `contracts_freshness_score` ON `contracts` (`freshness_score`);--> statement-breakpoint
CREATE INDEX `contracts_outcome_type` ON `contracts` (`outcome_type`);--> statement-breakpoint
CREATE INDEX `contracts_visibility` ON `contracts` (`visibility`);--> statement-breakpoint
CREATE INDEX `contracts_feed_created` ON `contracts` (`created_time`) WHERE resolution_time is null and deleted = false and visibility = 'listed';--> statement-breakpoint
CREATE TABLE `market_drafts` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)),
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer))
);
--> statement-breakpoint
CREATE INDEX `market_drafts_user_id_idx` ON `market_drafts` (`user_id`);--> statement-breakpoint
CREATE TABLE `market_links` (
	`child_contract_id` text PRIMARY KEY NOT NULL,
	`parent_contract_id` text NOT NULL,
	`relation` text DEFAULT 'related' NOT NULL,
	`created_by` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "market_links_relation_check" CHECK(relation in ('line', 'prop', 'related')),
	CONSTRAINT "market_links_not_self_check" CHECK(child_contract_id <> parent_contract_id)
);
--> statement-breakpoint
CREATE INDEX `market_links_parent` ON `market_links` (`parent_contract_id`);--> statement-breakpoint
CREATE TABLE `reviews` (
	`reviewer_id` text NOT NULL,
	`market_id` text NOT NULL,
	`vendor_id` text NOT NULL,
	`rating` real NOT NULL,
	`content` text,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`reviewer_id`, `market_id`)
);
--> statement-breakpoint
CREATE TABLE `user_contract_interactions` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`contract_id` text NOT NULL,
	`name` text NOT NULL,
	`bet_group_id` text,
	`bet_id` text,
	`comment_id` text,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `user_contract_interactions_name_contract_id_user_id` ON `user_contract_interactions` (`name`,`contract_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `user_contract_interactions_user_id_created_time` ON `user_contract_interactions` (`user_id`,`created_time`);--> statement-breakpoint
CREATE TABLE `user_contract_views` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text,
	`contract_id` text NOT NULL,
	`page_views` integer DEFAULT 0 NOT NULL,
	`card_views` integer DEFAULT 0 NOT NULL,
	`promoted_views` integer DEFAULT 0 NOT NULL,
	`last_page_view_ts` integer,
	`last_card_view_ts` integer,
	`last_promoted_view_ts` integer,
	CONSTRAINT "user_contract_views_counts_check" CHECK(page_views >= 0 and card_views >= 0 and promoted_views >= 0 and promoted_views + card_views + page_views > 0),
	CONSTRAINT "user_contract_views_ts_check" CHECK(last_page_view_ts is not null or last_card_view_ts is not null or last_promoted_view_ts is not null)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_contract_views_user_id` ON `user_contract_views` (`user_id`,`contract_id`);--> statement-breakpoint
CREATE INDEX `user_contract_views_contract_id` ON `user_contract_views` (`contract_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `votes` (
	`id` text NOT NULL,
	`contract_id` text NOT NULL,
	`user_id` text NOT NULL,
	`rank` integer,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`id`, `contract_id`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE `contract_movement_notifications` (
	`id` integer PRIMARY KEY NOT NULL,
	`contract_id` text NOT NULL,
	`answer_id` text,
	`user_id` text NOT NULL,
	`prev_val` real NOT NULL,
	`new_val` real NOT NULL,
	`prev_val_start_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`new_val_start_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`destination` text NOT NULL,
	`notification_id` text,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `contract_notifications_contract_user_created_time_idx` ON `contract_movement_notifications` (`contract_id`,`user_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `contract_notifications_created_time_contract_idx` ON `contract_movement_notifications` (`created_time`,`contract_id`);--> statement-breakpoint
CREATE TABLE `user_notifications` (
	`user_id` text NOT NULL,
	`notification_id` text NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`user_id`, `notification_id`)
);
--> statement-breakpoint
CREATE INDEX `user_notifications_notification_id` ON `user_notifications` (`notification_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `user_notifications_user_id_read_created` ON `user_notifications` (`user_id`,(data ->> 'markedAsRead'),(data ->> 'createdTime'));--> statement-breakpoint
CREATE TABLE `creator_portfolio_history` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`ts` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`fees_earned` real NOT NULL,
	`unique_bettors` integer NOT NULL,
	`views` integer NOT NULL,
	`volume` real NOT NULL
);
--> statement-breakpoint
CREATE INDEX `creator_portfolio_history_user_ts` ON `creator_portfolio_history` (`user_id`,`ts`);--> statement-breakpoint
CREATE TABLE `portfolios_processed` (
	`user_id` text PRIMARY KEY NOT NULL,
	`last_processed` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_portfolio_history` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`ts` integer,
	`balance` real,
	`investment_value` real,
	`total_deposits` real,
	`loan_total` real,
	`profit` real
);
--> statement-breakpoint
CREATE INDEX `user_portfolio_history_user_ts` ON `user_portfolio_history` (`user_id`,`ts`);--> statement-breakpoint
CREATE TABLE `user_portfolio_history_archive` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`ts` integer,
	`balance` real,
	`investment_value` real,
	`total_deposits` real,
	`loan_total` real,
	`profit` real
);
--> statement-breakpoint
CREATE TABLE `user_portfolio_history_latest` (
	`user_id` text PRIMARY KEY NOT NULL,
	`ts` integer NOT NULL,
	`balance` real NOT NULL,
	`investment_value` real NOT NULL,
	`total_deposits` real NOT NULL,
	`loan_total` real,
	`profit` real,
	`last_calculated` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `_assertions` (
	`ok` integer NOT NULL,
	CONSTRAINT "assertions_ok" CHECK(ok = 1)
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`user_id` text NOT NULL,
	`contract_id` text,
	`comment_id` text,
	`bet_id` text,
	`data` text,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_events_contract_name` ON `audit_events` (`contract_id`,`name`);--> statement-breakpoint
CREATE TABLE `platform_calibration` (
	`id` integer PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `scheduler_info` (
	`id` integer PRIMARY KEY NOT NULL,
	`job_name` text NOT NULL,
	`last_start_time` integer,
	`last_end_time` integer,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scheduler_info_job_name_key` ON `scheduler_info` (`job_name`);--> statement-breakpoint
CREATE TABLE `system_trading_status` (
	`token` text PRIMARY KEY NOT NULL,
	`status` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `group_contracts` (
	`group_id` text NOT NULL,
	`contract_id` text NOT NULL,
	PRIMARY KEY(`group_id`, `contract_id`)
);
--> statement-breakpoint
CREATE INDEX `group_contracts_contract_id` ON `group_contracts` (`contract_id`);--> statement-breakpoint
CREATE TABLE `group_groups` (
	`top_id` text NOT NULL,
	`bottom_id` text NOT NULL,
	PRIMARY KEY(`top_id`, `bottom_id`)
);
--> statement-breakpoint
CREATE TABLE `group_members` (
	`group_id` text NOT NULL,
	`member_id` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)),
	PRIMARY KEY(`group_id`, `member_id`)
);
--> statement-breakpoint
CREATE INDEX `group_members_member_id_idx` ON `group_members` (`member_id`);--> statement-breakpoint
CREATE TABLE `groups` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))) NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`about` text,
	`banner_url` text,
	`creator_id` text,
	`privacy_status` text,
	`importance_score` real DEFAULT 0,
	`total_members` integer DEFAULT 0,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `group_slug` ON `groups` (`slug`);--> statement-breakpoint
CREATE INDEX `privacy_status_idx` ON `groups` (`privacy_status`);--> statement-breakpoint
CREATE INDEX `total_members` ON `groups` (`total_members`);--> statement-breakpoint
CREATE TABLE `txns` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(6)))) NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`from_id` text NOT NULL,
	`from_type` text NOT NULL,
	`to_id` text NOT NULL,
	`to_type` text NOT NULL,
	`amount` real NOT NULL,
	`category` text NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `txns_category_to_id_from_id` ON `txns` (`category`,`to_id`,`from_id`);--> statement-breakpoint
CREATE INDEX `txns_from_created_time` ON `txns` (`from_id`,`created_time`);--> statement-breakpoint
CREATE INDEX `txns_to_created_time` ON `txns` (`to_id`,`created_time`);--> statement-breakpoint
CREATE TABLE `private_users` (
	`id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_bans` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`ban_type` text NOT NULL,
	`reason` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`created_by` text,
	`end_time` integer,
	`ended_at` integer,
	`ended_by` text
);
--> statement-breakpoint
CREATE INDEX `user_bans_user_id_idx` ON `user_bans` (`user_id`);--> statement-breakpoint
CREATE TABLE `user_follows` (
	`user_id` text NOT NULL,
	`follow_id` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `follow_id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`username` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`data` text NOT NULL,
	`balance` real DEFAULT 0 NOT NULL,
	`total_deposits` real DEFAULT 0 NOT NULL,
	`last_free_loan_claim` integer,
	`is_bot` integer DEFAULT false NOT NULL,
	`role` text,
	`deactivated_time` integer,
	CONSTRAINT "users_role_check" CHECK(role in ('admin', 'mod'))
);
--> statement-breakpoint
CREATE INDEX `user_username_idx` ON `users` (`username`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (lower(username));--> statement-breakpoint
CREATE INDEX `users_name_idx` ON `users` (`name`);--> statement-breakpoint
CREATE INDEX `users_created_time` ON `users` (`created_time`);