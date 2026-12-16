# Admins choose who may invite: Admins only, any Member, or any Member with approval

ADR 0003 made **Admins** the only source of **Invitations**. Each instance now has an **Invitation policy** that an Admin sets at run time:

- `admins`: only Admins invite. This is the default, and the behavior before this decision.
- `users`: any **Member** invites an email address directly.
- `approval`: any Member makes a **Nomination**. An Admin approves it, which creates the Invitation, or declines it.

**Mods** invite directly under every policy. An Invitation from a Mod or a Member, and one made by approving a Nomination, carries the instance's starting **Mana**, an amount the Admins set next to the policy (it may be 0), and never a role. Admins' own Invitations still choose any amount and role. Sign-in still accepts only a member's email or one with a pending Invitation: a Nomination lets no one in.

## Considered Options

- **A Worker variable for the policy.** Changing it would need a redeploy by the **Operator**, so it would not be the Admins' to decide. The policy and amount live in one D1 row, `instance_settings`, read on each request like the trading kill switch.
- **A Nomination as an unapproved row in `invitations`.** Every query that lets an email sign in (`pendingInvitation`, `invitationFor`, `signInEligibility`, onboarding) would have to learn to skip it, and one that didn't would let a nominee in. Nominations have their own table, and approving one inserts an ordinary Invitation in the same batch.
- **Codes or links that anyone holding them can redeem.** They travel further than an email address, and the members-only boundary would rest on a forwarded secret.

## Consequences

- No referral bonus: ADR 0005 still cuts it. The inviter gets a notification when their invitee joins, nothing more.
- A Member or Mod who tries an email that already has an account or a pending Invitation gets one neutral refusal, which doesn't say whether the email belongs to a deactivated Member. It does still tell them that the email is taken, which sign-in itself never reveals. Every attempt is an audit event.
- Without a per-Member limit, a Member could invite their own email aliases to collect starting Mana. Admins can set that amount to 0, every Invitation shows who made it, and audit events record each one.
- Invitations and Nominations made under a policy outlive a change of policy: Admins revoke or decide them as before. Deactivating a Member revokes their pending Invitations and withdraws their pending Nominations.
- A Member or Mod can re-send their own pending Invitation, including one an Admin approved from their Nomination, only while the policy lets them invite. They can retry a minute after a confirmed refusal and a day after a confirmed provider acceptance. An unresolved send holds self-serve re-sends. Admins can send without a cooldown and take over an unresolved hold. A refused, logged, or pre-send failure on the Admin attempt clears its hold and allows self-serve after 24 hours from takeover. This preserves a day of cooldown when an earlier acceptance may have gone unrecorded. A confirmed acceptance starts a day-long wait from the recorded send time. An Admin who sends while a previous delivery is unresolved accepts that the invitee may get two emails.
- Revoking an Invitation doesn't reset its cooldown. The Member or Mod who made it can invite that email again only when a re-send would have been allowed. If a send was unresolved at revocation, the cooldown lasts at least a day from that delivery attempt, even if the provider later confirms a refusal. Any later deadline still applies. An email that's otherwise eligible is refused with the time it can be invited again, using only the caller's own revoked Invitations. Occupied emails get the same neutral refusal described above. Admins, and Nominations they approve, don't wait.
- Inviting needs a session, not an API key, and a posting **Ban** blocks it.
