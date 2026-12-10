# Maniflare

A self-hosted, members-only prediction market where invited **Users** trade play-money **Mana** on **Markets**.

## People and access

**Operator**:
The person who deploys the instance and controls the Cloudflare account it runs on. Not a role a **User** can hold.
_Avoid_: owner, superadmin, host

**User**:
A person with a username who can sign in, hold **Mana**, and trade on **Markets**.
_Avoid_: member, account, player

**Admin**:
A **User** role that manages **Invitations**, the **Invitation policy**, **Nominations**, roles, **Deactivation**, and **Mana** grants.
_Avoid_: operator, staff

**Mod**:
A **User** role that acts on content directly: hiding comments, applying **Bans**, and editing or resolving other **Users'** **Markets**.
_Avoid_: moderator queue, reviewer

**Invitation**:
Permission for one email address to become a **User**, made by an **Admin**, a **Mod**, or any **User** when the **Invitation policy** allows. It carries a starting **Mana** amount and, from an **Admin**, an optional role, and it becomes a **User** when the invitee first signs in and picks a username.
_Avoid_: invite code, signup, registration

**Invitation policy**:
The **Admins**' choice of who may invite: only **Admins**, any **User**, or any **User** through a **Nomination**. **Mods** invite under every policy.
_Avoid_: signup mode, registration setting

**Nomination**:
A **User**'s request that an **Admin** invite an email address. Approving it creates an **Invitation**; until then the email cannot sign in.
_Avoid_: referral, invite request

**Deactivation**:
A reversible removal of a **User**'s ability to sign in or act. Their **Markets**, **Bets**, and comments remain.
_Avoid_: delete, ban, suspension

**Ban**:
A partial restriction a **Mod** places on a **User**, such as no commenting or no trading. The **User** can still sign in.
_Avoid_: deactivation, block

## Markets

**Market**:
A question **Users** trade on, which resolves to an outcome.
_Avoid_: contract, question

**Listed market**:
A **Market** shown in feeds and search to every **User**.
_Avoid_: public market

**Unlisted market**:
A **Market** reachable only by its link.
_Avoid_: private market, hidden market

**Topic**:
A named collection of **Markets** that **Users** can follow.
_Avoid_: group, category, tag

**Bet**:
A **User**'s purchase or sale of shares in a **Market** outcome at the current price.
_Avoid_: trade, order, position

**Limit order**:
A standing **Bet** that fills only at or better than a chosen probability.
_Avoid_: limit bet, pending bet

## Mana

**Mana**:
The play-money currency **Users** hold and trade with. It cannot be bought or redeemed.
_Avoid_: points, credits, cash

**Loan**:
**Mana** advanced to a **User** against their open positions, repaid from them.
_Avoid_: credit, advance

**Manalink**:
A link that pays a fixed amount of **Mana** to whichever **User** claims it.
_Avoid_: gift link, voucher

**Managram**:
A direct transfer of **Mana** from one **User** to another.
_Avoid_: transfer, payment, gift

**Tip**:
**Mana** a **User** gives to the author of a comment.
_Avoid_: like, reward

**Bounty**:
**Mana** a **User** puts on a bountied **Market**, awarded to the authors of the comments that best answer it.
_Avoid_: prize, reward

## Gamification

**League**:
A monthly season in which **Users** are placed in divisions and ranked by profit, with **Mana** prizes and promotion for top finishers.
_Avoid_: tournament, ladder

**Quest**:
A recurring task that rewards **Mana** when a **User** completes it within the current day or week.
_Avoid_: challenge, mission

**Achievement**:
A permanent badge recording a **User**'s milestone.
_Avoid_: trophy, award

**Instance timezone**:
The timezone in which days and weeks end for **Quests**, streaks, and **Loans**.
_Avoid_: server time, Pacific time
