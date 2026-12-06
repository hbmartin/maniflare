-- Each duplicate except the oldest gets a slug reserved against all
-- original slugs. The final two tokens (full hex ID and collision counter)
-- make candidates for different Topics distinct.
CREATE TABLE _topic_slug_renames (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE
);--> statement-breakpoint

WITH RECURSIVE duplicates AS (
  SELECT id, slug || '-' || lower(hex(id)) || '-' AS prefix
  FROM (
    SELECT id, slug, row_number() OVER (
      PARTITION BY slug ORDER BY created_time, id
    ) AS position
    FROM groups
  )
  WHERE position > 1
), candidates(id, prefix, counter, slug) AS (
  SELECT id, prefix, 0, prefix || '0' FROM duplicates
  UNION ALL
  SELECT id, prefix, counter + 1, prefix || (counter + 1)
  FROM candidates
  WHERE EXISTS (SELECT 1 FROM groups g WHERE g.slug = candidates.slug)
)
INSERT INTO _topic_slug_renames
SELECT id, slug FROM candidates
WHERE NOT EXISTS (SELECT 1 FROM groups g WHERE g.slug = candidates.slug);
--> statement-breakpoint

UPDATE groups
SET slug = (SELECT r.slug FROM _topic_slug_renames r WHERE r.id = groups.id)
WHERE id IN (SELECT id FROM _topic_slug_renames);
--> statement-breakpoint

UPDATE contracts
SET data = json_set(data, '$.groupSlugs', json((
  SELECT json_group_array(g.slug ORDER BY gc.group_id)
  FROM group_contracts gc JOIN groups g ON g.id = gc.group_id
  WHERE gc.contract_id = contracts.id
)))
WHERE id IN (
  SELECT gc.contract_id FROM group_contracts gc
  JOIN _topic_slug_renames r ON r.id = gc.group_id
);
--> statement-breakpoint

DROP TABLE _topic_slug_renames;--> statement-breakpoint
DROP INDEX `group_slug`;--> statement-breakpoint
CREATE UNIQUE INDEX `group_slug` ON `groups` (`slug`);
