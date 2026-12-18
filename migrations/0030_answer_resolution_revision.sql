-- Each answer's resolution revision, which advances each time it is resolved
-- or unresolved, so a page can order two reads of it. Every answer starts at 0.
ALTER TABLE `answers` ADD `resolution_revision` integer DEFAULT 0 NOT NULL;
