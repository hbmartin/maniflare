# Maniflare

A self-hosted prediction market where a **Club** of invited **Members** bets play-money **Mana** on **Markets**.

## People and access

**Club**:
The **Members** of one instance, and the **Markets** they share. Instance is the **Operator**'s word for the deployment; **Members** only see the **Club**.
_Avoid_: site, platform, community

**Operator**:
The person who deploys the instance and controls the Cloudflare account it runs on. Not a role a **Member** can hold.
_Avoid_: owner, superadmin, host

**Member**:
A person with a username who can sign in, hold **Mana**, and bet on **Markets**. An invitee becomes a **Member** on first sign-in, and stays one through **Deactivation**.
_Avoid_: user, account, player, bettor; "traders" only as the count of **Members** who bet on one **Market**

**Admin**:
A **Member** role that manages **Invitations**, the **Invitation policy**, **Nominations**, roles, **Deactivation**, and **Mana** grants.
_Avoid_: operator, staff

**Mod**:
A **Member** role that acts on content directly: hiding comments, applying **Bans**, and editing or resolving other **Members'** **Markets**.
_Avoid_: moderator queue, reviewer

**Invitation**:
Permission for one email address to become a **Member**, made by an **Admin**, a **Mod**, or any **Member** when the **Invitation policy** allows. It carries a starting **Mana** amount and, from an **Admin**, an optional role, and it becomes a **Member** when the invitee first signs in and picks a username.
_Avoid_: invite code, signup, registration

**Invitation policy**:
The **Admins**' choice of who may invite: only **Admins**, any **Member**, or any **Member** through a **Nomination**. **Mods** invite under every policy.
_Avoid_: signup mode, registration setting

**Nomination**:
A **Member**'s request that an **Admin** invite an email address. Approving it creates an **Invitation**; until then the email cannot sign in.
_Avoid_: referral, invite request

**Deactivation**:
A reversible removal of a **Member**'s ability to sign in or act. Their **Markets**, **Bets**, and comments remain.
_Avoid_: delete, ban, suspension

**Ban**:
A partial restriction a **Mod** places on a **Member**, such as no commenting or no trading. The **Member** can still sign in.
_Avoid_: deactivation, block

## Markets

**Market**:
A question **Members** trade on, which resolves to an outcome.
_Avoid_: contract, question

**Chance**:
The **Club**'s current estimate, set by its **Bets**, that an outcome will happen, shown as a percentage. A multiple-choice **Market** has one **Chance** per answer.
_Avoid_: probability, prob, odds, price

**Listed market**:
A **Market** shown to the whole **Club** in feeds and search.
_Avoid_: public market

**Unlisted market**:
A **Market** reachable only by its link.
_Avoid_: private market, hidden market

**Topic**:
A named collection of **Markets** that **Members** can follow.
_Avoid_: group, category, tag

**Bet**:
A **Member**'s purchase or sale of shares in a **Market** outcome. Each **Bet** moves the **Chance**; a larger **Bet** moves it further.
_Avoid_: trade, order

**Position**:
The shares a **Member** holds in one outcome of a **Market**, built up by their **Bets**.
_Avoid_: holding, stake, investment

**Position value**:
What a **Position** is worth at the current **Chance**: each share times the **Chance**.
_Avoid_: expected value, est. value, payout

**Payout**:
What a **Position** pays if its outcome wins: **Mana** 1 a share.
_Avoid_: return, winnings, expected value

**Cancellation**:
A resolution that undoes a **Market**, or one of its answers, as if no one had bet: each **Member** gets back what they paid less what their sales returned, and gives back the difference when their sales returned more.
_Avoid_: N/A, refund, void

**Limit order**:
A standing **Bet** that fills only at or better than a chosen probability.
_Avoid_: limit bet, pending bet

**First caller**:
The first **Member** whose first **Bet** on a resolved **Market** backed the winning outcome, with the **Chance** they bet at. A **Limit order** counts from when it first filled.
_Avoid_: first predictor

**Liquidity**:
The **Mana** a **Market** holds to take the other side of **Bets**: the more it has, the less each **Bet** moves the **Chance**. Its creator puts in the first, and any **Member** can add more.
_Avoid_: ante, starting funds, subsidy, pool

**Mention**:
A **Member**'s username after an "@" in a comment or a **Market**'s rules. It links to their profile and tells them, unless they turned that off. "@traders" in a comment by the **Market**'s creator, a **Mod** or an **Admin** tells everyone who bet or voted there.
_Avoid_: tag, ping

**Market revision**:
How many changes to a **Market**'s trading (**Bets**, resolutions, answers added, **Liquidity** added or removed) have happened so far. Of two views of a **Market**, the one with the higher **Market revision** is the newer.
_Avoid_: version, sequence number

## Mana

**Mana**:
The play-money currency **Members** hold and bet with. It cannot be bought or redeemed.
_Avoid_: points, credits, cash

**Balance**:
The **Mana** a **Member** can bet or send right now.
_Avoid_: cash, wallet, available funds

**Net worth**:
A **Member**'s **Balance**, plus the **Position value** of each open **Position**, minus their outstanding **Loans**.
_Avoid_: portfolio, portfolio value, total value, invested

**Betting profit**:
What a **Member** has won or lost on **Bets**: their **Net worth** minus all **Mana** they received any other way. For one **Position**, its **Position value** plus what was sold minus what was spent.
_Avoid_: profit (except on a single **Position**), P&L, return

**Total gain**:
How much a **Member**'s **Net worth** has grown since they joined, from any source: **Net worth** minus their starting **Mana**.
_Avoid_: profit, earnings, net gain

**Loan**:
**Mana** advanced to a **Member** against their open positions, repaid from them.
_Avoid_: credit, advance

**Manalink**:
A link that pays a fixed amount of **Mana** to whichever **Member** claims it.
_Avoid_: gift link, voucher

**Transfer**:
**Mana** one **Member** sends directly to another.
_Avoid_: managram, payment, gift

**Tip**:
**Mana** a **Member** gives to the author of a comment.
_Avoid_: like, reward

**Bounty**:
**Mana** a **Member** puts on a bountied **Market**, awarded to the authors of the comments that best answer it.
_Avoid_: prize, reward

## Performance

**Calibration**:
How closely the **Chances** a **Member**, or the **Club**, bet toward match what happened: of the outcomes they put at 70%, about 70% should happen.
_Avoid_: accuracy, track record

## Gamification

**League**:
A monthly season in which **Members** are placed in divisions and ranked by profit, with **Mana** prizes and promotion for top finishers.
_Avoid_: tournament, ladder

**Quest**:
A recurring task that rewards **Mana** when a **Member** completes it within the current day or week.
_Avoid_: challenge, mission

**Achievement**:
A permanent badge recording a **Member**'s milestone.
_Avoid_: trophy, award

**Instance timezone**:
The timezone in which days, weeks and months end for **Quests**, streaks, **Loans** and **League** seasons.
_Avoid_: server time, Pacific time

**Member timezone**:
The timezone a **Member**'s dates, times and days are shown in: their browser's, unless they choose one in Settings.
_Avoid_: local time, user timezone
