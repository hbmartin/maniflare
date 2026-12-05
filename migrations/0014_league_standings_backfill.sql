CREATE INDEX `movement_digests_state_sending_at` ON `movement_digests` (`state`,`sending_at`);--> statement-breakpoint

-- League prizes and promotions now read the standings update-league
-- publishes before a season ends (rank_snapshot, with the season's
-- standings_published_at). Seasons not yet complete when this ships were
-- ranked by the code before it, which read the live rank: publish that, so
-- a season that has ended pays and promotes as it would have. The active
-- season's next update-league run publishes over it.
WITH ranked AS MATERIALIZED (
  SELECT season, user_id, rank FROM user_league_info
  WHERE season IN (
    SELECT season FROM leagues_season_end_times
    WHERE status != 'complete' AND standings_published_at IS NULL
  )
)
UPDATE leagues SET rank_snapshot = ranked.rank FROM ranked
WHERE leagues.season = ranked.season AND leagues.user_id = ranked.user_id;
--> statement-breakpoint
UPDATE leagues_season_end_times
SET standings_published_at = min(
  cast(unixepoch('subsec') * 1000 AS integer), end_time - 1
)
WHERE status != 'complete' AND standings_published_at IS NULL;
--> statement-breakpoint

-- update-league-ranks is gone: the midnight update-league run does its work.
DELETE FROM scheduler_info WHERE job_name = 'update-league-ranks';
