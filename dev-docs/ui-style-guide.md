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

- Use the terms in `GLOSSARY.md`, and none of the words its _Avoid_ lines list. `pnpm check:ui-words` (part of `pnpm lint`) flags them in JSX text and in `title`, `aria-label`, `placeholder` and `alt` props. Its allowlist, `scripts/ui-words-allowlist.json`, holds the real exceptions with a reason each, such as "Profit" on a single **Position**.
- Sentence case everywhere: "Total gain", not "Total Gain". The glossary capitalizes its terms to mark them; interface text doesn't, so they are lower case in a sentence ("3 members are waiting", "the whole club"). Roles keep their capital: Admin, Mod.
- "mana" is lower case in a sentence. Amounts come from `formatMoney` and its kin in `common/util/format`, which write the Ṁ glyph; `pnpm lint:mechanical` flags mana built by hand.
- No exclamation marks in interface text.
- An empty state says why it is empty and gives one next step. "Clear your filters" appears only when filters are set.

## Voice

The Club talks like a member at the table: short, warm, a little cheeky, never cruel. It names what's happening ("Your call.", "Quiet", "Ouch. −Ṁ30. Next one’s yours.") rather than describing the interface. A joke goes where nothing is at stake (an empty list, the end of the list, a checklist hint), never in an error, a money figure or a resolution's rules. The glossary's terms still apply: a voice line says Net worth, not "stack".

## Look

- **Paper and ink.** The page is cream paper with a faint grain (`club-paper`); cards are a lighter paper outlined in ink with a hard offset shadow (`sticker`, `sticker-sm`), and sink into it when pressed. The phone header and bottom navigation keep a 2px ink line.
- **Ink and marigold.** Greys are warm, and there is no blue in the interface. The main button is ink with white text, and cream with ink text in dark mode: `bg-primary-solid` with `text-on-primary`, never `text-white`. `primary-*` tints what's selected and colours links, in marigold and bronze: 500 is for marks (dots, bars, underlines), 600 and up for text. Marigold (`highlight-*`) fills things stuck on: the Balance chip, tags, ticket stubs, the wordmark's highlighter, Create in the navigation. Text on marigold is always near-black, in both themes. Yes and No keep teal and rose, and a yes/no chart's line is teal with its axes in ink. A market's rules sit on plain paper: a tint is for what's selected, not for what matters. Blue is left to charts, sports teams and league tiers, where it only tells one thing from another. The instance accent, `INSTANCE_ACCENT_COLOR`, replaces `primary-*` and its fills.
- **Type.** Bricolage Grotesque (`font-display`) sets page titles, section headings, questions, money figures and every Chance; Source Sans 3 sets everything else.
- **Objects.** A Chance shows on a scoreboard tile; multiple-choice answers are thick bars with their text on them, the leader striped; a Position is a ticket; a result is a rubber stamp; a win that paid at least double is stamped Called it. A market wears Big swing for a move of 10 points or more in a day, and the list's most traded market today wears Hot. Every market has a cover: its photo, the emoji its creator picked, or one guessed from the question.
- **Badges.** The week's top earner wears a crown on their avatar everywhere, its biggest loser the wooden spoon, and a Member a party hat on their birthday.
- **Seasons.** In December snow drifts in the phone header and the crest wears a Santa hat; on April Fools the jester hat stays.

## Layout

- On a 390×664 phone, a page's main content and its main action show on the first screen: Home's markets, a market's **Chance** and Bet buttons. Summaries, onboarding and activity fold or follow them. Home's greeting asks a Member to resolve their closed market, in one line that links to it; Get started starts folded to one line below 640px, and opens if a Member opens it; Latest in the Club comes after the fifth market, in the same list.
- A section a Member folds or opens stays as they left it in that browser, in a cookie the server reads (see Speed).
- At most one row is pinned on a phone. On Markets it is the tabs; search and Sort scroll away, and Sort lives in Filters below 640px, where a sort other than the view's own shows with the filters. On a market it is the toolbar, and pinned it keeps only Back, the question, Follow (as its icon) and Manage or ⋯, so the question keeps its room; the heart and share wait at the top.
- A market page reads top down as a Member decides: the question, who made it and when it closes, a closed note, the **Chance** and Bet buttons (or the answers, or the kind's own panel), how it resolves, their **Position**, then the chart. Kinds that draw their chart above their panel keep it there. The rules show two lines on a phone and four on wider screens, with More.
- Before a market's first bet its chart is a level line at half height, with no range and no tools; they come with the first bet. Comments is a heading until then, and a tab once Holders and Bets join it.
- Every page keeps one gutter: 16px, and 32px from 1024px. A page's toolbar, boxes and lists start and end on it; an icon button's glyph sits on it, not the button's edge.
- Tools for those who run a market (its creator, Mods, Admins) sit in one labelled Manage menu in the header, not above the content. An action a Member must not miss stays in view: Resolve on a closed market's note, Add rules in an empty rules box.
- Below 1024px, a yes/no or two-answer market keeps its bet in reach: once the Bet buttons scroll away, a bar above the bottom navigation stands in for them. It gives way to dialogs, the resolve panel and typing.

## Motion

- Motion marks a change a Member made or is watching: the **Chance** rolls to its new value, the **Balance** counts, the Bet buttons press in, a new **Position** card slides in, a tab's underline slides. It never delays content: a chart shows its data at once, with no draw-in.
- Keyframes live in `web/components/motion/motion.css`, and the Club's livelier moments (stickers pressing, tags wiggling on, the scoreboard flip, a ticket printing, a stamp slamming, the reveal, the ticker, snow) in `club-motion.css` beside it. Both animate `transform` and `opacity` only, sit under `prefers-reduced-motion: no-preference` (with reduced motion everything is instant), and stay under 5 KB each. No JavaScript animation library.
- The first time a Member who bet opens a resolved market, its outcome is revealed: a short drumroll, then the stamp, their result, and confetti for a win or a little rain for a loss. With reduced motion the result simply shows.
- Confetti is for a win, once, and nowhere else.
- Sounds and buzzes are off until a Member turns them on in Settings, per browser: chips for a bet, a drumroll and a cha-ching or a womp for a reveal. They're made by Web Audio, loaded when one first plays.
- Shaders are for celebration and ambience only (a win, the welcome page): written by hand, loaded after the page, paused off-screen or in a hidden tab, with a still background without WebGL or with reduced motion.
- Loading content shows a shimmer in its own shape, not a spinner.

## Speed

The budgets, for a mid-range phone on 4G:

- Home's first visit downloads at most 320 KiB of JavaScript, gzipped. Any other route adds at most 120 KiB to the code every page shares.
- Once idle, Home warms the market page's code, so a market opened from it starts at once. That download is counted on its own line, at most what the market route may add: a cold visit to Home downloads no more than the two together.
- A page's server data (its props) is at most 100 KiB.
- Largest contentful paint 2.5 s at most, interaction delay 200 ms, layout shift 0.1. A warm request for `/` gets its first byte within 600 ms.
- What a page shows comes with the page, so nothing moves when it hydrates. Something only the browser knows, such as a note a Member dismissed, is kept in a cookie the server reads, not local storage. Something placed by measuring, such as a More button, takes no room of its own.

`pnpm check:client-budget`, after `pnpm build`, measures the JavaScript and fails a route over its ceiling. The ceilings in `scripts/client-budget.mjs` come down as the work lands, until they reach the budgets; lower one when a change makes room, and never raise one to make a change fit. `e2e/client-budget.spec.ts` checks the same ceilings against the JavaScript a cold browser downloads for Home (its warmup included) and a market page. Each stage's pull request records a Lighthouse run (mobile) of Home and a market page.
