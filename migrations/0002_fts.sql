-- Full-text search over Markets, their answers and Users, in place of the
-- Postgres tsvector columns. Each FTS5 table keeps its own copy of the text,
-- with the source row's id in an UNINDEXED column (the rowid of a table
-- without an INTEGER PRIMARY KEY can change on VACUUM), and triggers keep it
-- in step. Porter stemming stands in for Postgres's english configuration;
-- names and usernames aren't stemmed. `prefix` indexes 2- and 3-character
-- prefixes, so the prefix queries search-as-you-type sends stay cheap.

-- A Market's question, and its description with its creator's name, as
-- Postgres's description_fts had it. The description is rich text (every
-- `text` run at any depth) or, on old Markets, a plain string.
CREATE VIRTUAL TABLE `contracts_fts` USING fts5(
  contract_id UNINDEXED,
  question,
  description,
  tokenize = 'porter unicode61 remove_diacritics 2',
  prefix = '2 3'
);
--> statement-breakpoint

CREATE TRIGGER `contracts_fts_insert`
AFTER INSERT ON contracts
FOR EACH ROW
BEGIN
  INSERT INTO contracts_fts (contract_id, question, description)
  VALUES (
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
  DELETE FROM contracts_fts WHERE contract_id = old.id;
  INSERT INTO contracts_fts (contract_id, question, description)
  VALUES (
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
  DELETE FROM contracts_fts WHERE contract_id = old.id;
END;
--> statement-breakpoint

CREATE VIRTUAL TABLE `answers_fts` USING fts5(
  answer_id UNINDEXED,
  contract_id UNINDEXED,
  text,
  tokenize = 'porter unicode61 remove_diacritics 2',
  prefix = '2 3'
);
--> statement-breakpoint

CREATE TRIGGER `answers_fts_insert`
AFTER INSERT ON answers
FOR EACH ROW
BEGIN
  INSERT INTO answers_fts (answer_id, contract_id, text)
  VALUES (new.id, new.contract_id, coalesce(new.text, ''));
END;
--> statement-breakpoint

CREATE TRIGGER `answers_fts_update`
AFTER UPDATE OF text, contract_id ON answers
FOR EACH ROW
WHEN old.text IS NOT new.text OR old.contract_id IS NOT new.contract_id
BEGIN
  DELETE FROM answers_fts WHERE answer_id = old.id;
  INSERT INTO answers_fts (answer_id, contract_id, text)
  VALUES (new.id, new.contract_id, coalesce(new.text, ''));
END;
--> statement-breakpoint

CREATE TRIGGER `answers_fts_delete`
AFTER DELETE ON answers
FOR EACH ROW
BEGIN
  DELETE FROM answers_fts WHERE answer_id = old.id;
END;
--> statement-breakpoint

CREATE VIRTUAL TABLE `users_fts` USING fts5(
  user_id UNINDEXED,
  name,
  username,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
--> statement-breakpoint

CREATE TRIGGER `users_fts_insert`
AFTER INSERT ON users
FOR EACH ROW
BEGIN
  INSERT INTO users_fts (user_id, name, username)
  VALUES (new.id, new.name, new.username);
END;
--> statement-breakpoint

CREATE TRIGGER `users_fts_update`
AFTER UPDATE OF name, username ON users
FOR EACH ROW
WHEN old.name IS NOT new.name OR old.username IS NOT new.username
BEGIN
  DELETE FROM users_fts WHERE user_id = old.id;
  INSERT INTO users_fts (user_id, name, username)
  VALUES (new.id, new.name, new.username);
END;
--> statement-breakpoint

CREATE TRIGGER `users_fts_delete`
AFTER DELETE ON users
FOR EACH ROW
BEGIN
  DELETE FROM users_fts WHERE user_id = old.id;
END;
--> statement-breakpoint

-- Rows written before this migration.
INSERT INTO users_fts (user_id, name, username)
SELECT id, name, username FROM users;
--> statement-breakpoint

INSERT INTO answers_fts (answer_id, contract_id, text)
SELECT id, contract_id, coalesce(text, '') FROM answers;
--> statement-breakpoint

INSERT INTO contracts_fts (contract_id, question, description)
SELECT
  id,
  question,
  trim(
    coalesce(json_extract(data, '$.creatorName'), '') || ' ' ||
    coalesce(
      CASE json_type(data, '$.description')
        WHEN 'text' THEN json_extract(data, '$.description')
        ELSE (
          SELECT group_concat(value, ' ')
          FROM json_tree(contracts.data, '$.description')
          WHERE key = 'text' AND type = 'text'
        )
      END,
      ''
    )
  )
FROM contracts;
