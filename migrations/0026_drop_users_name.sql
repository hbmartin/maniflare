-- Users go by their username alone (see 0025), so their old display name
-- leaves the database. The search index goes first: its triggers name the
-- column, and SQLite won't drop a column a trigger names. It is rebuilt on
-- usernames, keeping each User's entry at its mapped rowid (see 0007).
DROP TRIGGER `users_fts_insert`;
--> statement-breakpoint

DROP TRIGGER `users_fts_update`;
--> statement-breakpoint

DROP TRIGGER `users_fts_delete`;
--> statement-breakpoint

DROP TABLE `users_fts`;
--> statement-breakpoint

CREATE VIRTUAL TABLE `users_fts` USING fts5(
  user_id UNINDEXED,
  username,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
--> statement-breakpoint

INSERT INTO users_fts_ids (user_id)
SELECT id FROM users
WHERE id NOT IN (SELECT user_id FROM users_fts_ids);
--> statement-breakpoint

INSERT INTO users_fts (rowid, user_id, username)
SELECT i.fts_rowid, u.id, u.username
FROM users u JOIN users_fts_ids i ON i.user_id = u.id;
--> statement-breakpoint

CREATE TRIGGER `users_fts_insert`
AFTER INSERT ON users
FOR EACH ROW
BEGIN
  INSERT INTO users_fts_ids (user_id)
  SELECT new.id WHERE NOT EXISTS (
    SELECT 1 FROM users_fts_ids WHERE user_id = new.id
  );
  DELETE FROM users_fts WHERE rowid = (SELECT fts_rowid FROM users_fts_ids WHERE user_id = new.id);
  INSERT INTO users_fts (rowid, user_id, username)
  VALUES ((SELECT fts_rowid FROM users_fts_ids WHERE user_id = new.id), new.id, new.username);
END;
--> statement-breakpoint

CREATE TRIGGER `users_fts_update`
AFTER UPDATE OF username ON users
FOR EACH ROW
WHEN old.username IS NOT new.username
BEGIN
  INSERT INTO users_fts_ids (user_id)
  SELECT new.id WHERE NOT EXISTS (
    SELECT 1 FROM users_fts_ids WHERE user_id = new.id
  );
  DELETE FROM users_fts WHERE rowid = (SELECT fts_rowid FROM users_fts_ids WHERE user_id = new.id);
  INSERT INTO users_fts (rowid, user_id, username)
  VALUES ((SELECT fts_rowid FROM users_fts_ids WHERE user_id = new.id), new.id, new.username);
END;
--> statement-breakpoint

CREATE TRIGGER `users_fts_delete`
AFTER DELETE ON users
FOR EACH ROW
BEGIN
  DELETE FROM users_fts WHERE rowid = (SELECT fts_rowid FROM users_fts_ids WHERE user_id = old.id);
  DELETE FROM users_fts_ids WHERE user_id = old.id;
END;
--> statement-breakpoint

DROP INDEX `users_name_idx`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `name`;
--> statement-breakpoint

-- Nothing reads a name from a User's data (convertUser sets it from the
-- username), but none stays there either.
UPDATE users SET data = json_remove(data, '$.name')
WHERE json_type(data, '$.name') IS NOT NULL;
