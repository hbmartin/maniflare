# Scope cuts for the Cloudflare port

The port targets a small, invite-only community running play money, so whole subsystems of upstream Manifold were removed rather than ported. Recording the "no" list stops them being re-added piecemeal.

- **Platforms:** native apps and push notifications, Twitch, the Discord bot.
- **Real money and payments:** sweepstakes and prize cash, KYC (GIDX, iDenfy), crypto payments, Stripe, the shop and supporter memberships, Apple in-app purchase, Manifold Love. Mana is the only currency. The code for sweepcash (CASH, shown as sweepies) and prize points (SPICE) is gone too, along with cash markets' sibling links and the profit fee charged on them at resolution. Markets and txns keep their `token` field (always `MANA` / `M$`), and the API accepts no other token.
- **Automated markets:** perpetuals and oracle feeds, sports automation.
- **Growth:** referrals, sign-up and streak bonuses, market ads, personalized offers, weekly digest emails (Email Service forbids bulk mail).
- **Personalization and AI:** embeddings, topic-interest scoring, vector-based related markets, the personalized feed, and every AI-assisted feature. Search uses SQLite full-text search instead.
- **Content surfaces:** social posts, old posts, dashboards and news, politics and election pages, charity, Q&A, private messages, league chat, public chat, embeds, the TV schedule, Wrapped, the mana auction, the MCP endpoint, social-preview images, the public docs site.
- **Moderation and anti-abuse automation:** report queues, spam review, auto-bans, IP bans, the sign-up blocklist, new-account gates. Mods keep their direct actions.
- **Integrations:** Twitter, Facebook Conversions, IP geolocation, HuggingFace, ui-avatars.

Kept: markets and limit orders, comments, Topics, follows, notifications, leagues, quests, achievements, predictle, loans, manalinks, managrams, bounties, tips, personal API keys, Giphy search and link previews.
