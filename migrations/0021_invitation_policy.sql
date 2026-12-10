CREATE TABLE `instance_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`invitation_policy` text DEFAULT 'admins' NOT NULL,
	`starting_mana` real DEFAULT 1000 NOT NULL,
	`updated_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "instance_settings_single_row" CHECK(id = 1),
	CONSTRAINT "instance_settings_invitation_policy_check" CHECK(invitation_policy in ('admins', 'users', 'approval')),
	CONSTRAINT "instance_settings_starting_mana_check" CHECK(starting_mana >= 0)
);
--> statement-breakpoint
CREATE TABLE `invitation_nominations` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(9)))) NOT NULL,
	`email` text NOT NULL,
	`nominated_by_id` text NOT NULL,
	`created_time` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`decided_time` integer,
	`decided_by_id` text,
	`decision` text,
	`invitation_id` text,
	CONSTRAINT "invitation_nominations_email_lowercase" CHECK(email = lower(email)),
	CONSTRAINT "invitation_nominations_decision_check" CHECK((decided_time is null and decision is null) or (decided_time is not null and decision in ('approved', 'declined', 'withdrawn')))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitation_nominations_pending_email` ON `invitation_nominations` (`email`) WHERE decided_time is null;--> statement-breakpoint
CREATE INDEX `invitation_nominations_nominated_by_id` ON `invitation_nominations` (`nominated_by_id`);--> statement-breakpoint
CREATE INDEX `invitations_invited_by_id` ON `invitations` (`invited_by_id`);