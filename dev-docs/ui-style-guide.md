# UI style guide

How martins.club writes what Members read. The words themselves are defined in `GLOSSARY.md`; this guide says how to show them.

## Numbers

- **Mana** is rounded to the nearest whole number, never truncated, with thousands separators: Ṁ1,040. Only tight chips shorten it, from Ṁ10,000 up: Ṁ12.5k.
- A loss is written −Ṁ7, with a real minus sign (U+2212) before the Ṁ. Profits and changes carry a plus: +Ṁ6. A **Balance** or **Net worth** is never signed.
- Decimals appear only in share counts (one decimal) and inside the bet and sell dialogs.
- Percentages are whole numbers, worked out from the numbers shown beside them: Ṁ6 on Ṁ20 spent is +30%. The denominator is the Spent figure on screen.
- A **Chance** is a whole percent, with <1% and >99% at the ends.
- Numbers and dates use one fixed locale, en-US, on the server and in the browser alike.
- All of this lives in one set of helpers in `common/`, and lint stops code from formatting **Mana** any other way.

## Dates and times

- Past events are relative under 7 days ("2h ago", "3 days ago"), then "Dec 25" this year or "Jun 1, 2027" in another year.
- Deadlines are relative under 30 days ("Closes in 9 days"). The market page adds the exact time ("Closes in 9 days · Dec 25, 11:59 PM"), and a past deadline reads "Closed Dec 25".
- Seconds appear only in live, ticking times and for anything under a minute ("45s ago", "Closes in 30s"), never in a written-out time, Admin included.
- Every date shows its full date and time on hover or focus, in a `<time>` element.
- A chart axis uses one format per range: times for a day or less, "Dec 13" for longer.
- Times are in the Member's own timezone. The browser's timezone is saved to a cookie on the first visit, so the server and the browser render the same text. Until then the **Instance timezone** is used, and Settings can override it.

## Words

- Use the terms in `GLOSSARY.md`, and none of the words its _Avoid_ lines list. A check in `pnpm verify` flags them in JSX text and in `title`, `aria-label`, `placeholder` and `alt` props; its allowlist holds the real exceptions, such as "12 traders" as a **Market**'s count.
- Sentence case everywhere: "Total gain", not "Total Gain".
- "mana" is lower case in a sentence. The amount is written with the Ṁ glyph.
- No exclamation marks in interface text.
- An empty state says why it is empty and gives one next step. "Clear your filters" appears only when filters are set.
