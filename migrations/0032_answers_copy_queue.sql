CREATE TABLE `answers_copy_queue` (
	`contract_id` text PRIMARY KEY NOT NULL,
	`writes` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
-- Lists show a copy of each market's answers (data.answers), which only
-- denormalize-answers writes. It used to copy the markets updated in the last
-- minute, and an answer's resolution or edit can leave a market's update time
-- as it was: those copies stayed stale. Every write to an answer now queues
-- its market, and the job takes a market off once it has copied what it read.
CREATE TRIGGER answers_copy_queue_insert AFTER INSERT ON answers
BEGIN
  INSERT INTO answers_copy_queue (contract_id) VALUES (new.contract_id)
  ON CONFLICT (contract_id) DO UPDATE SET writes = writes + 1;
END;
--> statement-breakpoint
CREATE TRIGGER answers_copy_queue_update AFTER UPDATE ON answers
BEGIN
  INSERT INTO answers_copy_queue (contract_id) VALUES (new.contract_id)
  ON CONFLICT (contract_id) DO UPDATE SET writes = writes + 1;
END;
--> statement-breakpoint
CREATE TRIGGER answers_copy_queue_delete AFTER DELETE ON answers
BEGIN
  INSERT INTO answers_copy_queue (contract_id) VALUES (old.contract_id)
  ON CONFLICT (contract_id) DO UPDATE SET writes = writes + 1;
END;
--> statement-breakpoint
-- Every market with answers, once: a copy written while trades also wrote it
-- (#206) can carry a revision its answers weren't read at.
INSERT INTO answers_copy_queue (contract_id)
SELECT DISTINCT contract_id FROM answers WHERE contract_id IS NOT NULL;
