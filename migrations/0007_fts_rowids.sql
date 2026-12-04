-- An FTS5 table can't index its UNINDEXED id column, so the triggers of
-- 0002_fts, deleting an entry by `contract_id = old.id`, read the whole table
-- on every edit. Each FTS table gets a map from its source row's id to the
-- entry's rowid, and the triggers find the entry by rowid.
--
-- A trigger that writes an entry first takes the row's map entry (made if
-- missing) and deletes any entry at that rowid, so a stale one can't block it.
-- `where not exists` rather than `insert or ignore`: an upsert's conflict
-- handling would override the trigger's.

-- An entry left twice for one row (there should be none) goes, so every
-- entry is in its map and no new entry takes a rowid already used.
DELETE FROM contracts_fts
WHERE rowid NOT IN (SELECT min(rowid) FROM contracts_fts GROUP BY contract_id);
--> statement-breakpoint

DELETE FROM answers_fts
WHERE rowid NOT IN (SELECT min(rowid) FROM answers_fts GROUP BY answer_id);
--> statement-breakpoint

DELETE FROM users_fts
WHERE rowid NOT IN (SELECT min(rowid) FROM users_fts GROUP BY user_id);
--> statement-breakpoint

CREATE TABLE `contracts_fts_ids` (
  `fts_rowid` integer PRIMARY KEY NOT NULL,
  `contract_id` text NOT NULL UNIQUE
);
--> statement-breakpoint

INSERT INTO contracts_fts_ids (fts_rowid, contract_id)
SELECT rowid, contract_id FROM contracts_fts;
--> statement-breakpoint

CREATE TABLE `answers_fts_ids` (
  `fts_rowid` integer PRIMARY KEY NOT NULL,
  `answer_id` text NOT NULL UNIQUE
);
--> statement-breakpoint

INSERT INTO answers_fts_ids (fts_rowid, answer_id)
SELECT rowid, answer_id FROM answers_fts;
--> statement-breakpoint

CREATE TABLE `users_fts_ids` (
  `fts_rowid` integer PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL UNIQUE
);
--> statement-breakpoint

INSERT INTO users_fts_ids (fts_rowid, user_id)
SELECT rowid, user_id FROM users_fts;
--> statement-breakpoint

DROP TRIGGER `contracts_fts_insert`;
--> statement-breakpoint

DROP TRIGGER `contracts_fts_update`;
--> statement-breakpoint

DROP TRIGGER `contracts_fts_delete`;
--> statement-breakpoint

DROP TRIGGER `answers_fts_insert`;
--> statement-breakpoint

DROP TRIGGER `answers_fts_update`;
--> statement-breakpoint

DROP TRIGGER `answers_fts_delete`;
--> statement-breakpoint

DROP TRIGGER `users_fts_insert`;
--> statement-breakpoint

DROP TRIGGER `users_fts_update`;
--> statement-breakpoint

DROP TRIGGER `users_fts_delete`;
--> statement-breakpoint

CREATE TRIGGER `contracts_fts_insert`
AFTER INSERT ON contracts
FOR EACH ROW
BEGIN
  INSERT INTO contracts_fts_ids (contract_id)
  SELECT new.id WHERE NOT EXISTS (
    SELECT 1 FROM contracts_fts_ids WHERE contract_id = new.id
  );
  DELETE FROM contracts_fts WHERE rowid = (SELECT fts_rowid FROM contracts_fts_ids WHERE contract_id = new.id);
  INSERT INTO contracts_fts (rowid, contract_id, question, description)
  VALUES (
    (SELECT fts_rowid FROM contracts_fts_ids WHERE contract_id = new.id),
    new.id,
    new.question,
    trim(
      coalesce(json_extract(new.data, '$.creatorName'), '') || ' ' ||
      coalesce(
        CASE json_type(new.data, '$.description')
          WHEN 'text' THEN json_extract(new.data, '$.description')
          ELSE (
            SELECT group_concat(value, ' ')
            FROM json_tree(new.data, '$.description')
            WHERE key = 'text' AND type = 'text'
          )
        END,
        ''
      )
    )
  );
END;
--> statement-breakpoint

-- Most updates to a Market are trades; only a change to the indexed text
-- rewrites its entry.
CREATE TRIGGER `contracts_fts_update`
AFTER UPDATE OF data ON contracts
FOR EACH ROW
WHEN old.question IS NOT new.question
  OR json_extract(old.data, '$.description')
    IS NOT json_extract(new.data, '$.description')
  OR json_extract(old.data, '$.creatorName')
    IS NOT json_extract(new.data, '$.creatorName')
BEGIN
  INSERT INTO contracts_fts_ids (contract_id)
  SELECT new.id WHERE NOT EXISTS (
    SELECT 1 FROM contracts_fts_ids WHERE contract_id = new.id
  );
  DELETE FROM contracts_fts WHERE rowid = (SELECT fts_rowid FROM contracts_fts_ids WHERE contract_id = new.id);
  INSERT INTO contracts_fts (rowid, contract_id, question, description)
  VALUES (
    (SELECT fts_rowid FROM contracts_fts_ids WHERE contract_id = new.id),
    new.id,
    new.question,
    trim(
      coalesce(json_extract(new.data, '$.creatorName'), '') || ' ' ||
      coalesce(
        CASE json_type(new.data, '$.description')
          WHEN 'text' THEN json_extract(new.data, '$.description')
          ELSE (
            SELECT group_concat(value, ' ')
            FROM json_tree(new.data, '$.description')
            WHERE key = 'text' AND type = 'text'
          )
        END,
        ''
      )
    )
  );
END;
--> statement-breakpoint

CREATE TRIGGER `contracts_fts_delete`
AFTER DELETE ON contracts
FOR EACH ROW
BEGIN
  DELETE FROM contracts_fts WHERE rowid = (SELECT fts_rowid FROM contracts_fts_ids WHERE contract_id = old.id);
  DELETE FROM contracts_fts_ids WHERE contract_id = old.id;
END;
--> statement-breakpoint

CREATE TRIGGER `answers_fts_insert`
AFTER INSERT ON answers
FOR EACH ROW
BEGIN
  INSERT INTO answers_fts_ids (answer_id)
  SELECT new.id WHERE NOT EXISTS (
    SELECT 1 FROM answers_fts_ids WHERE answer_id = new.id
  );
  DELETE FROM answers_fts WHERE rowid = (SELECT fts_rowid FROM answers_fts_ids WHERE answer_id = new.id);
  INSERT INTO answers_fts (rowid, answer_id, contract_id, text)
  VALUES (
    (SELECT fts_rowid FROM answers_fts_ids WHERE answer_id = new.id),
    new.id,
    new.contract_id,
    coalesce(new.text, '')
  );
END;
--> statement-breakpoint

CREATE TRIGGER `answers_fts_update`
AFTER UPDATE OF text, contract_id ON answers
FOR EACH ROW
WHEN old.text IS NOT new.text OR old.contract_id IS NOT new.contract_id
BEGIN
  INSERT INTO answers_fts_ids (answer_id)
  SELECT new.id WHERE NOT EXISTS (
    SELECT 1 FROM answers_fts_ids WHERE answer_id = new.id
  );
  DELETE FROM answers_fts WHERE rowid = (SELECT fts_rowid FROM answers_fts_ids WHERE answer_id = new.id);
  INSERT INTO answers_fts (rowid, answer_id, contract_id, text)
  VALUES (
    (SELECT fts_rowid FROM answers_fts_ids WHERE answer_id = new.id),
    new.id,
    new.contract_id,
    coalesce(new.text, '')
  );
END;
--> statement-breakpoint

CREATE TRIGGER `answers_fts_delete`
AFTER DELETE ON answers
FOR EACH ROW
BEGIN
  DELETE FROM answers_fts WHERE rowid = (SELECT fts_rowid FROM answers_fts_ids WHERE answer_id = old.id);
  DELETE FROM answers_fts_ids WHERE answer_id = old.id;
END;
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
  INSERT INTO users_fts (rowid, user_id, name, username)
  VALUES ((SELECT fts_rowid FROM users_fts_ids WHERE user_id = new.id), new.id, new.name, new.username);
END;
--> statement-breakpoint

CREATE TRIGGER `users_fts_update`
AFTER UPDATE OF name, username ON users
FOR EACH ROW
WHEN old.name IS NOT new.name OR old.username IS NOT new.username
BEGIN
  INSERT INTO users_fts_ids (user_id)
  SELECT new.id WHERE NOT EXISTS (
    SELECT 1 FROM users_fts_ids WHERE user_id = new.id
  );
  DELETE FROM users_fts WHERE rowid = (SELECT fts_rowid FROM users_fts_ids WHERE user_id = new.id);
  INSERT INTO users_fts (rowid, user_id, name, username)
  VALUES ((SELECT fts_rowid FROM users_fts_ids WHERE user_id = new.id), new.id, new.name, new.username);
END;
--> statement-breakpoint

CREATE TRIGGER `users_fts_delete`
AFTER DELETE ON users
FOR EACH ROW
BEGIN
  DELETE FROM users_fts WHERE rowid = (SELECT fts_rowid FROM users_fts_ids WHERE user_id = old.id);
  DELETE FROM users_fts_ids WHERE user_id = old.id;
END;
