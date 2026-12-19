ALTER TABLE `answers_copy_queue` ADD `failures` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- The triggers of 0032 again, for two cases they missed. An answer without a
-- market (answers.contract_id is nullable, as in legacy rows) queues nothing:
-- the queue's key is not null, so writing such an answer failed. And an
-- answer moved to another market, or off one, queues the market it left
-- too, whose copy still shows it.
DROP TRIGGER answers_copy_queue_insert;
--> statement-breakpoint
DROP TRIGGER answers_copy_queue_update;
--> statement-breakpoint
DROP TRIGGER answers_copy_queue_delete;
--> statement-breakpoint
CREATE TRIGGER answers_copy_queue_insert AFTER INSERT ON answers
WHEN new.contract_id IS NOT NULL
BEGIN
  INSERT INTO answers_copy_queue (contract_id) VALUES (new.contract_id)
  ON CONFLICT (contract_id) DO UPDATE SET writes = writes + 1;
END;
--> statement-breakpoint
CREATE TRIGGER answers_copy_queue_update AFTER UPDATE ON answers
WHEN new.contract_id IS NOT NULL
BEGIN
  INSERT INTO answers_copy_queue (contract_id) VALUES (new.contract_id)
  ON CONFLICT (contract_id) DO UPDATE SET writes = writes + 1;
END;
--> statement-breakpoint
CREATE TRIGGER answers_copy_queue_move AFTER UPDATE OF contract_id ON answers
WHEN old.contract_id IS NOT NULL AND old.contract_id IS NOT new.contract_id
BEGIN
  INSERT INTO answers_copy_queue (contract_id) VALUES (old.contract_id)
  ON CONFLICT (contract_id) DO UPDATE SET writes = writes + 1;
END;
--> statement-breakpoint
CREATE TRIGGER answers_copy_queue_delete AFTER DELETE ON answers
WHEN old.contract_id IS NOT NULL
BEGIN
  INSERT INTO answers_copy_queue (contract_id) VALUES (old.contract_id)
  ON CONFLICT (contract_id) DO UPDATE SET writes = writes + 1;
END;
