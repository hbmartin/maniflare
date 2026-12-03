-- Views and triggers that the Drizzle schema can't express. They replace the
-- Postgres views and populate/counter triggers the kept code relies on.

-- League standings with each User's rank in their cohort.
CREATE VIEW `user_league_info` AS
SELECT
  season, division, cohort, user_id, mana_earned, created_time,
  mana_earned_breakdown, rank_snapshot,
  row_number() OVER (
    PARTITION BY season, division, cohort ORDER BY mana_earned DESC
  ) AS rank
FROM leagues;
--> statement-breakpoint

-- A bet's updated_time follows every change to its data, unless the update
-- sets updated_time itself.
CREATE TRIGGER `contract_bets_updated_time`
AFTER UPDATE OF data ON contract_bets
FOR EACH ROW WHEN new.updated_time = old.updated_time
BEGIN
  UPDATE contract_bets
  SET updated_time = cast(unixepoch('subsec') * 1000 AS integer)
  WHERE bet_id = new.bet_id;
END;
--> statement-breakpoint

CREATE TRIGGER `market_drafts_updated_at`
AFTER UPDATE OF data ON market_drafts
FOR EACH ROW
BEGIN
  UPDATE market_drafts
  SET updated_at = cast(unixepoch('subsec') * 1000 AS integer)
  WHERE id = new.id;
END;
--> statement-breakpoint

-- Topic member counts.
CREATE TRIGGER `group_members_increment`
AFTER INSERT ON group_members
FOR EACH ROW
BEGIN
  UPDATE groups SET total_members = total_members + 1 WHERE id = new.group_id;
END;
--> statement-breakpoint

CREATE TRIGGER `group_members_decrement`
AFTER DELETE ON group_members
FOR EACH ROW
BEGIN
  UPDATE groups SET total_members = total_members - 1 WHERE id = old.group_id;
END;
--> statement-breakpoint

-- Each User's newest portfolio snapshot.
CREATE TRIGGER `user_portfolio_history_latest_upsert`
AFTER INSERT ON user_portfolio_history
FOR EACH ROW
BEGIN
  INSERT INTO user_portfolio_history_latest (
    user_id, ts, investment_value, balance, total_deposits, loan_total,
    profit, last_calculated
  )
  VALUES (
    new.user_id, new.ts, new.investment_value, new.balance,
    new.total_deposits, new.loan_total, new.profit, new.ts
  )
  ON CONFLICT (user_id) DO UPDATE SET
    ts = excluded.ts,
    investment_value = excluded.investment_value,
    balance = excluded.balance,
    total_deposits = excluded.total_deposits,
    loan_total = excluded.loan_total,
    profit = excluded.profit,
    last_calculated = excluded.ts
  WHERE user_portfolio_history_latest.ts < excluded.ts;
END;
--> statement-breakpoint

-- user_stats.trades counts each User's trades: bets that move mana and are
-- not redemptions, API bets or automatic redemptions. A limit order starts
-- counting once it fills. An update counts as the old row removed and the new
-- one added, and writes nothing when that nets to zero.
CREATE TRIGGER `user_stats_bet_insert`
AFTER INSERT ON contract_bets
FOR EACH ROW WHEN
  new.amount <> 0 AND new.is_redemption IS NOT 1 AND new.is_api IS NOT 1
  AND json_extract(new.data, '$.isAutoRedemption') IS NOT 1
BEGIN
  INSERT INTO user_stats (user_id, trades) VALUES (new.user_id, 1)
  ON CONFLICT (user_id) DO UPDATE SET
    trades = trades + 1,
    updated_time = cast(unixepoch('subsec') * 1000 AS integer);
END;
--> statement-breakpoint

CREATE TRIGGER `user_stats_bet_update_add`
AFTER UPDATE OF data ON contract_bets
FOR EACH ROW WHEN
  (new.amount <> 0 AND new.is_redemption IS NOT 1 AND new.is_api IS NOT 1
    AND json_extract(new.data, '$.isAutoRedemption') IS NOT 1)
  AND NOT (
    old.user_id = new.user_id
    AND old.amount <> 0 AND old.is_redemption IS NOT 1 AND old.is_api IS NOT 1
    AND json_extract(old.data, '$.isAutoRedemption') IS NOT 1
  )
BEGIN
  INSERT INTO user_stats (user_id, trades) VALUES (new.user_id, 1)
  ON CONFLICT (user_id) DO UPDATE SET
    trades = trades + 1,
    updated_time = cast(unixepoch('subsec') * 1000 AS integer);
END;
--> statement-breakpoint

CREATE TRIGGER `user_stats_bet_update_remove`
AFTER UPDATE OF data ON contract_bets
FOR EACH ROW WHEN
  (old.amount <> 0 AND old.is_redemption IS NOT 1 AND old.is_api IS NOT 1
    AND json_extract(old.data, '$.isAutoRedemption') IS NOT 1)
  AND NOT (
    old.user_id = new.user_id
    AND new.amount <> 0 AND new.is_redemption IS NOT 1 AND new.is_api IS NOT 1
    AND json_extract(new.data, '$.isAutoRedemption') IS NOT 1
  )
BEGIN
  UPDATE user_stats SET
    trades = trades - 1,
    updated_time = cast(unixepoch('subsec') * 1000 AS integer)
  WHERE user_id = old.user_id;
END;
--> statement-breakpoint

CREATE TRIGGER `user_stats_bet_delete`
AFTER DELETE ON contract_bets
FOR EACH ROW WHEN
  old.amount <> 0 AND old.is_redemption IS NOT 1 AND old.is_api IS NOT 1
  AND json_extract(old.data, '$.isAutoRedemption') IS NOT 1
BEGIN
  UPDATE user_stats SET
    trades = trades - 1,
    updated_time = cast(unixepoch('subsec') * 1000 AS integer)
  WHERE user_id = old.user_id;
END;
