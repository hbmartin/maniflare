-- Digests a queue run published before queue_published_at existed count as
-- published now, so recovery gives their messages its grace period instead
-- of publishing them all again right after the deploy.
UPDATE `movement_digests` SET `queue_published_at` = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE `state` = 'pending' AND `queue_published_run_id` IS NOT NULL AND `queue_published_at` IS NULL;
