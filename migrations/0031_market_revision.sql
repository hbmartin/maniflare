-- A market's revision, advanced by each write in the write coordinator that
-- a page hears of and carried by its broadcasts, so a page can tell which of
-- them a read of the market already holds. Every market starts at 0.
ALTER TABLE `contracts` ADD `revision` integer DEFAULT 0 NOT NULL;
