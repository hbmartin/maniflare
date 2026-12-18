-- A new Worker activates capture after this additive migration. Until then
-- the triggers are idle, and an older Worker can still commit its writes.
INSERT INTO balance_history_state (id) VALUES (1);
--> statement-breakpoint
CREATE TRIGGER balance_history_seed AFTER UPDATE OF cutover_at ON balance_history_state
WHEN old.cutover_at IS NULL AND new.cutover_at IS NOT NULL
BEGIN
  INSERT INTO member_balance_history (user_id, effective_time, balance, seed)
  SELECT id, new.cutover_at, balance, 1 FROM users;
END;
--> statement-breakpoint
CREATE TRIGGER balance_history_finish AFTER UPDATE OF framed ON balance_history_state
WHEN old.framed = 1 AND new.framed = 0 AND (
  EXISTS (SELECT 1 FROM balance_history_pending)
  OR EXISTS (SELECT 1 FROM balance_history_fence WHERE source = 3 AND effective_time IS NULL)
)
BEGIN
  UPDATE balance_history_state SET last_time = max(last_time, cast(unixepoch('subsec') * 1000 AS integer))
  WHERE id = 1;
  INSERT INTO member_balance_history (user_id, effective_time, balance)
  SELECT u.id, (SELECT last_time FROM balance_history_state WHERE id = 1), u.balance
  FROM balance_history_pending p JOIN users u ON u.id = p.user_id;
  DELETE FROM balance_history_pending;
  UPDATE balance_history_fence
  SET effective_time = (SELECT last_time FROM balance_history_state WHERE id = 1)
  WHERE source = 3 AND effective_time IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER balance_history_user_insert AFTER INSERT ON users
WHEN (SELECT cutover_at FROM balance_history_state WHERE id = 1) IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO balance_history_pending (user_id)
  SELECT new.id FROM balance_history_state WHERE id = 1 AND framed = 1;
  UPDATE balance_history_state SET last_time = max(last_time, cast(unixepoch('subsec') * 1000 AS integer))
  WHERE id = 1 AND framed = 0;
  INSERT INTO member_balance_history (user_id, effective_time, balance)
  SELECT new.id, last_time, NULL FROM balance_history_state WHERE id = 1 AND framed = 0;
END;
--> statement-breakpoint
CREATE TRIGGER balance_history_user_update AFTER UPDATE OF balance ON users
WHEN new.balance IS NOT old.balance
  AND (SELECT cutover_at FROM balance_history_state WHERE id = 1) IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO balance_history_pending (user_id)
  SELECT new.id FROM balance_history_state WHERE id = 1 AND framed = 1;
  UPDATE balance_history_state SET last_time = max(last_time, cast(unixepoch('subsec') * 1000 AS integer))
  WHERE id = 1 AND framed = 0;
  INSERT INTO member_balance_history (user_id, effective_time, balance)
  SELECT new.id, last_time, NULL FROM balance_history_state WHERE id = 1 AND framed = 0;
END;
--> statement-breakpoint
-- A later write can have an application timestamp from before activation.
-- Its actual Balance is captured above. Keep it out of the frozen replay.
CREATE TRIGGER balance_history_fence_txn AFTER INSERT ON txns
WHEN new.created_time < (SELECT cutover_at FROM balance_history_state WHERE id = 1)
  AND (SELECT backfill_ready FROM balance_history_state WHERE id = 1) = 0
BEGIN
  INSERT INTO balance_history_fence (source, source_id) VALUES (1, new.id);
END;
--> statement-breakpoint
CREATE TRIGGER balance_history_fence_liquidity AFTER INSERT ON contract_liquidity
WHEN new.created_time < (SELECT cutover_at FROM balance_history_state WHERE id = 1)
  AND (SELECT backfill_ready FROM balance_history_state WHERE id = 1) = 0
BEGIN
  INSERT INTO balance_history_fence (source, source_id)
  VALUES (2, json_array(new.contract_id, new.liquidity_id));
END;

--> statement-breakpoint
-- A fill and its Balance change belong to the same database time. Remember
-- the first nonzero fill per Bet so app-stamped times from orders and delayed
-- fills cannot move the snapshot boundary backwards across cutover.
CREATE TRIGGER balance_history_first_bet AFTER INSERT ON contract_bets
WHEN new.amount <> 0 AND (SELECT cutover_at FROM balance_history_state WHERE id = 1) IS NOT NULL
BEGIN
  UPDATE balance_history_state SET last_time = max(last_time, cast(unixepoch('subsec') * 1000 AS integer))
  WHERE id = 1 AND framed = 0;
  INSERT OR IGNORE INTO balance_history_fence (source, source_id, user_id, effective_time)
  SELECT 3, new.bet_id, new.user_id, CASE WHEN framed = 0 THEN last_time END
  FROM balance_history_state WHERE id = 1;
END;
--> statement-breakpoint
CREATE TRIGGER balance_history_first_fill AFTER UPDATE OF data ON contract_bets
WHEN coalesce(old.amount, 0) = 0 AND new.amount <> 0
  AND (SELECT cutover_at FROM balance_history_state WHERE id = 1) IS NOT NULL
BEGIN
  UPDATE balance_history_state SET last_time = max(last_time, cast(unixepoch('subsec') * 1000 AS integer))
  WHERE id = 1 AND framed = 0;
  INSERT OR IGNORE INTO balance_history_fence (source, source_id, user_id, effective_time)
  SELECT 3, new.bet_id, new.user_id, CASE WHEN framed = 0 THEN last_time END
  FROM balance_history_state WHERE id = 1;
END;
