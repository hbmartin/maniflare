-- Use current usernames for structured attributions. Keep the recorded
-- username when the author no longer has a users row.
WITH authors AS (
  SELECT c.id,
    coalesce(nullif(u.username, ''), c.data ->> 'creatorUsername', '') AS username
  FROM contracts c LEFT JOIN users u ON u.id = c.creator_id
)
UPDATE contracts
SET data = json_set(contracts.data, '$.creatorUsername', authors.username,
  '$.creatorName', coalesce(nullif(authors.username, ''), 'Unknown user'))
FROM authors
WHERE contracts.id = authors.id
  AND (contracts.data ->> 'creatorUsername' IS NOT authors.username
    OR contracts.data ->> 'creatorName'
      IS NOT coalesce(nullif(authors.username, ''), 'Unknown user'));
--> statement-breakpoint
WITH authors AS (
  SELECT c.comment_id, c.contract_id,
    coalesce(nullif(u.username, ''), c.data ->> 'userUsername', '') AS username
  FROM contract_comments c LEFT JOIN users u ON u.id = c.user_id
)
UPDATE contract_comments
SET data = json_set(contract_comments.data, '$.userUsername', authors.username,
  '$.userName', coalesce(nullif(authors.username, ''), 'Unknown user'))
FROM authors
WHERE contract_comments.comment_id = authors.comment_id
  AND contract_comments.contract_id = authors.contract_id
  AND (contract_comments.data ->> 'userUsername' IS NOT authors.username
    OR contract_comments.data ->> 'userName'
      IS NOT coalesce(nullif(authors.username, ''), 'Unknown user'));
--> statement-breakpoint
UPDATE chart_annotations
SET creator_username = u.username, creator_name = u.username
FROM users u
WHERE chart_annotations.creator_id = u.id
  AND (chart_annotations.creator_username IS NOT u.username
    OR chart_annotations.creator_name IS NOT u.username);
--> statement-breakpoint
UPDATE chart_annotations
SET creator_name = coalesce(nullif(creator_username, ''), 'Unknown user')
WHERE creator_name IS NOT coalesce(nullif(creator_username, ''), 'Unknown user');
--> statement-breakpoint
CREATE TRIGGER user_username_attribution_update
AFTER UPDATE OF username ON users
FOR EACH ROW
WHEN old.username IS NOT new.username
BEGIN
  UPDATE contracts
  SET data = json_set(data, '$.creatorName', new.username, '$.creatorUsername', new.username)
  WHERE creator_id = new.id;

  UPDATE contract_comments
  SET data = json_set(data, '$.userName', new.username, '$.userUsername', new.username)
  WHERE user_id = new.id;

  UPDATE chart_annotations
  SET creator_name = new.username, creator_username = new.username
  WHERE creator_id = new.id;
END;
