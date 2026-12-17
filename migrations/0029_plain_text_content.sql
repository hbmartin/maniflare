-- Rich text becomes plain text (ADR 0008). Every stored editor document
-- (TipTap JSON) is converted once, here, to the text a Member would have
-- typed: a line per paragraph, heading or list item, and the address of an
-- image, embed or link preview on a line of its own, where the reader shows it
-- again. The app reads only strings after this.
--
-- The documents go through a work table: each is converted by one expression
-- over its nodes in document order (json_tree ids are a pre-order walk), then
-- copied back to where it came from. rowid finds the source row in every
-- table, whatever its key.
CREATE TABLE `_plain_text_docs` (
	`source` text NOT NULL,
	`source_rowid` integer NOT NULL,
	`doc` text NOT NULL,
	`plain` text,
	PRIMARY KEY (`source`, `source_rowid`)
);
--> statement-breakpoint
INSERT INTO `_plain_text_docs` (`source`, `source_rowid`, `doc`)
SELECT 'contracts', rowid, data -> '$.description' FROM contracts
WHERE json_type(data, '$.description') = 'object';
--> statement-breakpoint
INSERT INTO `_plain_text_docs` (`source`, `source_rowid`, `doc`)
SELECT 'contract_edits', rowid, data -> '$.description' FROM contract_edits
WHERE json_type(data, '$.description') = 'object';
--> statement-breakpoint
INSERT INTO `_plain_text_docs` (`source`, `source_rowid`, `doc`)
SELECT 'market_drafts', rowid, data -> '$.description' FROM market_drafts
WHERE json_type(data, '$.description') = 'object';
--> statement-breakpoint
INSERT INTO `_plain_text_docs` (`source`, `source_rowid`, `doc`)
SELECT 'contract_comments', rowid, data -> '$.content' FROM contract_comments
WHERE json_type(data, '$.content') = 'object';
--> statement-breakpoint
INSERT INTO `_plain_text_docs` (`source`, `source_rowid`, `doc`)
SELECT 'contract_comment_edits', rowid, data -> '$.content' FROM contract_comment_edits
WHERE json_type(data, '$.content') = 'object';
--> statement-breakpoint
INSERT INTO `_plain_text_docs` (`source`, `source_rowid`, `doc`)
SELECT 'groups', rowid, about FROM groups
WHERE json_valid(about) AND json_type(about) = 'object';
--> statement-breakpoint
INSERT INTO `_plain_text_docs` (`source`, `source_rowid`, `doc`)
SELECT 'reviews', rowid, content FROM reviews
WHERE json_valid(content) AND json_type(content) = 'object';
--> statement-breakpoint
-- A node is an object in a `content` array, or the document itself; marks
-- and attributes are objects too, under other keys. Each node gives a piece:
-- a newline where a block starts, its text, or an embed's address.
UPDATE `_plain_text_docs` SET `plain` = (
	SELECT trim(coalesce(group_concat(piece, '' ORDER BY id), ''), ' ' || char(10))
	FROM (
		SELECT n.id, CASE n.value ->> '$.type'
			WHEN 'text' THEN coalesce(n.value ->> '$.text', '') || coalesce((
				SELECT ' (' || (m.value ->> '$.attrs.href') || ')'
				FROM json_each(n.value, '$.marks') m
				WHERE m.value ->> '$.type' = 'link'
					AND (m.value ->> '$.attrs.href') IS NOT (n.value ->> '$.text')
				LIMIT 1
			), '')
			WHEN 'hardBreak' THEN char(10)
			-- A list item's first paragraph follows its bullet on the same line.
			WHEN 'paragraph' THEN iif(o.value ->> '$.type' = 'listItem' AND n.key = 0, '', char(10))
			WHEN 'heading' THEN char(10)
			WHEN 'codeBlock' THEN char(10)
			WHEN 'horizontalRule' THEN char(10) || '---'
			WHEN 'listItem' THEN char(10) || iif(
				o.value ->> '$.type' = 'orderedList',
				(coalesce(o.value ->> '$.attrs.start', 1) + n.key) || '. ',
				'- '
			)
			WHEN 'mention' THEN '@' || coalesce(n.value ->> '$.attrs.label', n.value ->> '$.attrs.id', '')
			WHEN 'contract-mention' THEN coalesce(n.value ->> '$.attrs.label', '')
			-- Embeds are blocks: the next block starts its own line.
			WHEN 'image' THEN char(10) || coalesce(n.value ->> '$.attrs.src', '')
			WHEN 'iframe' THEN char(10) || coalesce(n.value ->> '$.attrs.src', '')
			WHEN 'linkPreview' THEN char(10) || coalesce(n.value ->> '$.attrs.url', '')
			WHEN 'tiptapTweet' THEN char(10) || 'https://x.com/i/status/' || coalesce(n.value ->> '$.attrs.tweetId', '')
			-- doc, lists, blockquote, spoiler: only their contents show. Grid
			-- cards held Market ids, which have no text.
			ELSE ''
		END AS piece
		FROM json_tree(`_plain_text_docs`.`doc`) n
		LEFT JOIN json_tree(`_plain_text_docs`.`doc`) a ON a.id = n.parent
		LEFT JOIN json_tree(`_plain_text_docs`.`doc`) o ON o.id = a.parent
		WHERE n.type = 'object' AND (n.parent IS NULL OR a.key = 'content')
	)
);
--> statement-breakpoint
UPDATE contracts SET data = json_set(data, '$.description', p.plain)
FROM `_plain_text_docs` p WHERE p.source = 'contracts' AND p.source_rowid = contracts.rowid;
--> statement-breakpoint
UPDATE contract_edits SET data = json_set(data, '$.description', p.plain)
FROM `_plain_text_docs` p WHERE p.source = 'contract_edits' AND p.source_rowid = contract_edits.rowid;
--> statement-breakpoint
UPDATE market_drafts SET data = json_set(data, '$.description', p.plain)
FROM `_plain_text_docs` p WHERE p.source = 'market_drafts' AND p.source_rowid = market_drafts.rowid;
--> statement-breakpoint
UPDATE contract_comments SET data = json_set(data, '$.content', p.plain)
FROM `_plain_text_docs` p WHERE p.source = 'contract_comments' AND p.source_rowid = contract_comments.rowid;
--> statement-breakpoint
UPDATE contract_comment_edits SET data = json_set(data, '$.content', p.plain)
FROM `_plain_text_docs` p WHERE p.source = 'contract_comment_edits' AND p.source_rowid = contract_comment_edits.rowid;
--> statement-breakpoint
-- These two are JSON columns: the text is stored as a JSON string.
UPDATE groups SET about = json_quote(p.plain)
FROM `_plain_text_docs` p WHERE p.source = 'groups' AND p.source_rowid = groups.rowid;
--> statement-breakpoint
UPDATE reviews SET content = json_quote(p.plain)
FROM `_plain_text_docs` p WHERE p.source = 'reviews' AND p.source_rowid = reviews.rowid;
--> statement-breakpoint
-- Text written straight into them, which isn't JSON, becomes a JSON string.
UPDATE groups SET about = json_quote(about) WHERE about IS NOT NULL AND NOT json_valid(about);
--> statement-breakpoint
UPDATE reviews SET content = json_quote(content) WHERE content IS NOT NULL AND NOT json_valid(content);
--> statement-breakpoint
-- The oldest comments kept their words in `text`, before `content` existed.
UPDATE contract_comments SET data = json_set(json_remove(data, '$.text'), '$.content', data ->> '$.text')
WHERE json_type(data, '$.content') IS NULL AND json_type(data, '$.text') = 'text';
--> statement-breakpoint
UPDATE contract_comment_edits SET data = json_set(json_remove(data, '$.text'), '$.content', data ->> '$.text')
WHERE json_type(data, '$.content') IS NULL AND json_type(data, '$.text') = 'text';
--> statement-breakpoint
DROP TABLE `_plain_text_docs`;
