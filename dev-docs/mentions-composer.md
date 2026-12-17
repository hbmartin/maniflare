# Bringing mentions back

Mentions are off (ADR 0008). In a comment or a Market's rules, "@name" is text: it links nowhere and notifies no one, and @traders is gone too. This note lists the work to turn them back on, with suggestions as a Member types.

## The composer

Use `react-mentions-ts` in `web/components/composer/plain-text-composer.tsx`, in place of the textarea.

- Version 6 needs React 19.0.3 or later (we're on 19.0.1), `clsx` 2, `tailwind-merge` 3 and `class-variance-authority`. Upgrade React first.
- 6.0.0's package exports leave out its `tailwind.css`. The fix is on master: use 6.0.1 or later, or import the CSS by path.
- Store "@username", not the library's default markup. The default `@[__display__](__id__)` would put markup in stored text. Write a `MentionSerializer` that writes `@username`: a plain `@__id__` template matches only one character. Add a `displayTransform` that shows the same text.
- Suggestions come from `search-users`, with the Market's creator and the thread's commenters first. Comment threads computed that order for the old editor; it was removed with it.
- Load the composer only when a Member opens it, as now (`web/components/contract/market-editors.tsx`), and keep it out of the reading path.
- Give the input and its suggestion list accessible names, and keep Ctrl/⌘+Enter to post.

## Reading

`web/components/widgets/linkify.tsx` links only URLs. To link "@username" too, add `linkify-plugin-mention` with the `linkifyjs` that `common` already uses. Link only usernames that exist: the server can say which in the comment it returns.

## Notifications

- Parse mentions on the server from the stored string with the same plugin (`linkifyjs` `find(text, 'mention')`), then look up the usernames.
- `backend/api/src/on-create-comment-on-contract.ts`: pass the mentioned user IDs to `createCommentOnContractNotification` again. That function's `taggedUserIds` parameter and its `tagged_user` sends were removed; git has them.
- `backend/api/src/helpers/on-create-market.ts`: the same for a new Market's rules, through `createNewContractNotification`. Before the removal, it sent only to the creator's followers: a mention there reached no one else.
- @traders reached every bettor and voter on the Market, and only when the creator or a Mod wrote it. Bring back the `tagged_all_traders` branch, keyed on the text "@traders" instead of Manifold's account ID.

## Settings and the Inbox

- `web/components/notification-settings.tsx`: put `tagged_user` and `tagged_all_traders` back in the Members section. Members' saved choices were kept.
- `web/pages/inbox.tsx`: the Mentions tab's empty state can say "@yourname" again.
- The Admin profile form's bio hint says only links become links. Change it when bios link "@name" again.

## Tests

- Unit: the serializer stores "@alice" and reads it back; the server parse finds each username once.
- Worker: a comment with "@bob" notifies Bob once, and "@traders" from a Member who isn't the creator notifies no one.
- e2e: typing "@" opens suggestions, Enter picks one, and the posted comment links the name.
