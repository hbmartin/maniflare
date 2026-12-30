# Mentions are plain "@name" text, and the names that count are saved with it

A **Mention** in a comment or a Market's rules is stored as the Member typed it, "@name", so everything Members write stays plain text (ADR 0008). When a comment is posted or edited, or a Market's rules are set or changed, the server looks up each "@name" in it and saves the usernames of the active Members it found as `mentions`, beside the text. A page links the names in `mentions` and leaves any other "@name" as text. Those Members are told.

`common/src/util/mentions.ts` says what a mention is, for the server and the page: an "@" at the start, after a space, or after an opening bracket or quote, then a username. The composer suggests Members after an "@" with `react-mentions-ts-core`, whose plain-text serializer follows the same rule; a test holds the two together. It highlights every "@name" as it's typed, since only the server knows which exist. Only the comment and rules composers load it. Reviews and Topic descriptions keep the plain textarea.

- **Links are as of the last save.** Text from before this decision has no `mentions`, so its names stay text until it's edited. After a rename, a saved name is a dead link, as one in a URL would be.
- **An edit tells only the Members whose names it added**, and says who made it, which may be a Mod or an Admin.
- **Rules reach anyone they name**, whether or not they follow the creator. They hear of it in the Inbox, never by email. A follower gets one notice for a new Market, not two.
- **"@traders" works in comments only**, from the Market's creator, a Mod or an Admin. It isn't saved in `mentions` and doesn't link. No new Member can take the username.
- **Bios don't have mentions.** Neither do reviews and Topic descriptions.

## Considered Options

- **Store each Member's ID in the text, as `@[name](id)`.** It would survive a rename, but it puts markup in stored text, which ADR 0008 removed, and every other reader of the text (emails, notices, the API) would have to take it out again.
- **Look the names up when a page is read.** Old text would link too, and a renamed Member's new name would. But each read of a Market's comments would cost another query, and live comments would need one as well.
- **Link every "@name".** No lookup, but "@home" and typos would link to pages that don't exist.
