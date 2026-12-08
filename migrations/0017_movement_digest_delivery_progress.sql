ALTER TABLE `movement_digests` ADD `queue_published_run_id` text;--> statement-breakpoint
ALTER TABLE `private_users` ADD `last_movement_digest_outcome_at` integer;
--> statement-breakpoint
UPDATE private_users
SET last_movement_digest_outcome_at = history.outcome_at
FROM (
  SELECT user_id, max(coalesce(delivery_outcome_at, sending_at)) AS outcome_at
  FROM movement_digests
  WHERE state IN ('sent', 'uncertain')
  GROUP BY user_id
) history
WHERE private_users.id = history.user_id;
--> statement-breakpoint
-- Keep the latest outcome even when the short-lived digest row is pruned.
-- Recording it here also covers deliveries by Workers already in flight.
CREATE TRIGGER movement_digest_record_outcome
AFTER UPDATE OF state ON movement_digests
FOR EACH ROW WHEN old.state = 'sending' AND new.state IN ('sent', 'uncertain')
  AND coalesce(new.delivery_outcome_at, new.sending_at) IS NOT NULL
BEGIN
  UPDATE private_users
  SET last_movement_digest_outcome_at = coalesce(
    max(last_movement_digest_outcome_at, coalesce(new.delivery_outcome_at, new.sending_at)),
    new.delivery_outcome_at,
    new.sending_at
  )
  WHERE id = new.user_id;
END;
