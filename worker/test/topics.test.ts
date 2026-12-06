import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Contract } from 'common/contract'
import type { Group } from 'common/group'
import { creatorOf, seedMarket } from './fixtures'
import {
  apiCall,
  captureLogs,
  json,
  member,
  operatorMember,
  type Member,
} from './helpers'

// The Topics domain through the Worker: creating and editing Topics, their
// members and roles, following and blocking, nesting, and tagging Markets.
// The steps share one database and run in order.

const one = async <T = any>(sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<T>()) as T
const all = async <T = any>(sql: string, ...params: unknown[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...params)
      .all<T>()
  ).results
const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

beforeAll(captureLogs)

describe('topics', () => {
  let alice: Member // creates the Topics and the Markets
  let bob: Member
  let carol: Member
  let moddy: Member
  let weather: Group
  let climate: Group

  const members = (groupId: string) =>
    all<{ member_id: string; role: string }>(
      `select member_id, role from group_members where group_id = ? order by role`,
      groupId
    )
  const totalMembers = (groupId: string) =>
    one<{ n: number }>(
      `select total_members as n from groups where id = ?`,
      groupId
    ).then((r) => r.n)
  const groupSlugs = (contractId: string) =>
    one<{ data: string }>(
      `select data from contracts where id = ?`,
      contractId
    ).then((r) => JSON.parse(r.data).groupSlugs ?? [])

  const tag = (
    who: Member,
    contractId: string,
    groupId: string,
    remove?: boolean
  ) => apiCall(who, 'market/:contractId/group', { contractId, groupId, remove })

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice')
    bob = await member('bob')
    carol = await member('carol')
    moddy = await member('moddy', { role: 'mod' })
    const byAlice = creatorOf(alice, 'Alice')
    await seedMarket(byAlice, 'rain', { importanceScore: 0.9 })
    await seedMarket(byAlice, 'snow', { importanceScore: 0.5 })
  })

  describe('creating and reading', () => {
    it('creates a Topic with its members, counted once', async () => {
      const created = await json(
        await apiCall(alice, 'creategroup', {
          name: 'Weather',
          memberIds: [bob.id],
          privacyStatus: 'public',
        })
      )
      weather = created.group
      expect(weather).toMatchObject({
        name: 'Weather',
        slug: 'weather',
        creatorId: alice.id,
        totalMembers: 2,
      })
      expect(await totalMembers(weather.id)).toBe(2)
      expect(await members(weather.id)).toEqual([
        { member_id: alice.id, role: 'admin' },
        { member_id: bob.id, role: 'member' },
      ])
      await json(
        await apiCall(bob, 'creategroup', {
          name: 'Weather',
          memberIds: [],
          privacyStatus: 'public',
        }),
        400
      )
      climate = (
        await json(
          await apiCall(alice, 'creategroup', {
            name: 'Climate',
            memberIds: [],
            privacyStatus: 'public',
          })
        )
      ).group
    })

    it('reads Topics by slug or id, and lists them newest first', async () => {
      expect(
        (await json(await apiCall(bob, 'group/:slug', { slug: 'weather' }))).id
      ).toBe(weather.id)
      expect(
        (await json(await apiCall(bob, 'group/by-id/:id', { id: climate.id })))
          .name
      ).toBe('Climate')
      await json(await apiCall(bob, 'group/:slug', { slug: 'nope' }), 404)

      const listed = await json<Group[]>(await apiCall(bob, 'groups', {}))
      expect(ids(listed)).toEqual([climate.id, weather.id])
      const older = await json<Group[]>(
        await apiCall(bob, 'groups', { beforeTime: climate.createdTime })
      )
      expect(ids(older)).toEqual([weather.id])
    })

    it('tells who follows a Topic', async () => {
      const isMember = (who: Member) =>
        apiCall(who, 'getuserisgroupmember', { groupSlug: 'weather' })
          .then((r) => json(r))
          .then((r) => r.isGroupMember)
      expect(await isMember(bob)).toBe(true)
      expect(await isMember(carol)).toBe(false)
      const followed = await json(
        await apiCall(bob, 'get-followed-groups', { userId: bob.id })
      )
      expect(ids(followed.groups)).toEqual([weather.id])
    })
  })

  describe('members', () => {
    it('follows a Topic once', async () => {
      await json(await apiCall(carol, 'follow-topic', { groupId: weather.id }))
      expect(await totalMembers(weather.id)).toBe(3)
      await json(
        await apiCall(carol, 'follow-topic', { groupId: weather.id }),
        403
      )
    })

    it("lets a Topic's admin set roles and privacy", async () => {
      const setRole = (who: Member, memberId: string, role: string) =>
        apiCall(who, 'updatememberrole', {
          groupId: weather.id,
          memberId,
          role,
        })
      const res = await json(await setRole(alice, bob.id, 'moderator'))
      expect(res.member).toMatchObject({ member_id: bob.id, role: 'moderator' })
      expect(await members(weather.id)).toContainEqual({
        member_id: bob.id,
        role: 'moderator',
      })
      await json(await setRole(carol, bob.id, 'member'), 403)

      const setPrivacy = (who: Member, privacy: string) =>
        apiCall(who, 'updategroupprivacy', { groupId: climate.id, privacy })
      await json(await setPrivacy(bob, 'curated'), 403)
      await json(await setPrivacy(alice, 'curated'))
      await json(await setPrivacy(alice, 'curated'), 403)
      await json(await setPrivacy(alice, 'public'))

      await json(
        await apiCall(alice, 'updategroup', {
          id: climate.id,
          about: 'Long-run weather',
        })
      )
      expect(
        (await json(await apiCall(bob, 'group/by-id/:id', { id: climate.id })))
          .about
      ).toBe('Long-run weather')
    })

    it('blocks and unblocks a Topic', async () => {
      const blocked = () =>
        one<{ data: string }>(
          `select data from private_users where id = ?`,
          carol.id
        ).then((r) => JSON.parse(r.data).blockedGroupSlugs ?? [])
      await json(await apiCall(carol, 'group/:slug/block', { slug: 'weather' }))
      expect(await blocked()).toEqual(['weather'])
      expect(await totalMembers(weather.id)).toBe(2)
      await json(
        await apiCall(carol, 'group/:slug/unblock', { slug: 'weather' })
      )
      expect(await blocked()).toEqual([])
    })
  })

  describe('Markets', () => {
    it("tags a Market with a Topic once, by its creator or the Topic's staff", async () => {
      await json(await tag(alice, 'rain', weather.id))
      await json(await tag(alice, 'rain', weather.id))
      expect(await groupSlugs('rain')).toEqual(['weather'])
      // bob moderates Weather; carol is a plain User.
      await json(await tag(bob, 'snow', weather.id))
      await json(await tag(carol, 'snow', climate.id), 403)
      expect(
        ids(
          await json(
            await apiCall(bob, 'market/:contractId/groups', {
              contractId: 'rain',
            })
          )
        )
      ).toEqual([weather.id])
    })

    it("lists a Topic's Markets, and the top ones of a User's Topics", async () => {
      const inTopic = await json<Contract[]>(
        await apiCall(bob, 'group/by-id/:id/markets', { id: weather.id })
      )
      expect(ids(inTopic).sort()).toEqual(['rain', 'snow'])

      const top = await json(
        await apiCall(bob, 'get-groups-with-top-contracts', {})
      )
      expect(
        top.map((t: { topic: Group; contracts: Contract[] }) => [
          t.topic.id,
          ids(t.contracts),
        ])
      ).toEqual([[weather.id, ['rain', 'snow']]])
    })

    it('untags a Market', async () => {
      await json(await tag(alice, 'snow', weather.id, true))
      expect(await groupSlugs('snow')).toEqual([])
    })
  })

  describe('nesting and deleting', () => {
    it('lets Mods nest Topics', async () => {
      const nest = (who: Member) =>
        apiCall(who, 'group/by-id/:topId/group/:bottomId', {
          topId: climate.id,
          bottomId: weather.id,
        })
      await json(await nest(alice), 403)
      await json(await nest(moddy))
      const related = await json(
        await apiCall(bob, 'group/:slug/groups', { slug: 'weather' })
      )
      expect(ids(related.above)).toEqual([climate.id])
      expect(related.below).toEqual([])
      const byId = await json(
        await apiCall(bob, 'group/by-id/:id/groups', { id: climate.id })
      )
      expect(byId.above).toEqual([])
      expect(ids(byId.below)).toEqual([weather.id])
    })

    it('deletes only an empty Topic', async () => {
      const remove = (who: Member) =>
        apiCall(who, 'group/by-id/:id/delete', { id: weather.id })
      await json(await remove(carol), 403)
      await json(await remove(moddy), 400)
      await json(await tag(alice, 'rain', weather.id, true))
      await json(await remove(moddy))
      await json(await apiCall(bob, 'group/by-id/:id', { id: weather.id }), 404)
      expect(await members(weather.id)).toEqual([])
      expect(
        await all(`select * from group_groups where bottom_id = ?`, weather.id)
      ).toEqual([])
    })
  })
})
