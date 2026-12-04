-- A Topic's slug becomes unique. Two Topics created at once could take the
-- same one; the later of each such pair gets the start of its id as a
-- suffix, and its Markets' groupSlugs follow, rebuilt from group_contracts.
UPDATE contracts
SET data = json_set(data, '$.groupSlugs', json((
  SELECT json_group_array(
    CASE WHEN EXISTS (
      SELECT 1 FROM groups g2
      WHERE g2.slug = g.slug
        AND (g2.created_time < g.created_time
          OR (g2.created_time = g.created_time AND g2.id < g.id))
    ) THEN g.slug || '-' || substr(g.id, 1, 8) ELSE g.slug END
  )
  FROM group_contracts gc JOIN groups g ON g.id = gc.group_id
  WHERE gc.contract_id = contracts.id
)))
WHERE id IN (
  SELECT gc.contract_id
  FROM group_contracts gc JOIN groups g ON g.id = gc.group_id
  WHERE EXISTS (
    SELECT 1 FROM groups g2
    WHERE g2.slug = g.slug
      AND (g2.created_time < g.created_time
        OR (g2.created_time = g.created_time AND g2.id < g.id))
  )
);--> statement-breakpoint
UPDATE groups
SET slug = slug || '-' || substr(id, 1, 8)
WHERE EXISTS (
  SELECT 1 FROM groups g2
  WHERE g2.slug = groups.slug
    AND (g2.created_time < groups.created_time
      OR (g2.created_time = groups.created_time AND g2.id < groups.id))
);--> statement-breakpoint
DROP INDEX `group_slug`;--> statement-breakpoint
CREATE UNIQUE INDEX `group_slug` ON `groups` (`slug`);
