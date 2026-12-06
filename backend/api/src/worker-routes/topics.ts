import { addOrRemoveTopicFromContract } from '../add-topic-to-market'
import { addOrRemoveTopicFromTopic } from '../add-topic-to-topic'
import { blockGroup, unblockGroup } from '../block-group'
import { creategroup } from '../create-group'
import { deleteGroup } from '../delete-group'
import { followtopic } from '../follow-topic'
import { getContractTopics } from '../get-contract-topics'
import { getFollowedGroups } from '../get-followed-groups'
import { getGroup } from '../get-group'
import { getGroups } from '../get-groups'
import { getTopicTopics } from '../get-topic-topics'
import { getGroupsWithTopContracts } from '../get-topics-with-markets'
import { getuserisgroupmember } from '../get-user-is-group-member'
import { getMarkets } from '../markets'
import { updategroup } from '../update-group'
import { updatememberrole } from '../update-group-member-role'
import { updategroupprivacy } from '../update-group-privacy'
import {
  getGroupsBySlugs,
  getMyGroupRoles,
  getTrendingTopics,
} from '../topic-details'
import type { Handlers } from './types'

// Topics: reading, creating and editing them, their members and roles,
// following and blocking, nesting, and the Markets in them.
export const topicsHandlers: Handlers = {
  groups: getGroups,
  'group/:slug': getGroup,
  'group/by-id/:id': getGroup,
  'group/by-id/:id/markets': ({ id, limit }, ...rest) =>
    getMarkets({ groupId: id, limit }, ...rest),
  'group/:slug/groups': getTopicTopics,
  'group/by-id/:id/groups': getTopicTopics,
  'group/by-id/:topId/group/:bottomId': addOrRemoveTopicFromTopic,
  'group/:slug/delete': deleteGroup,
  'group/by-id/:id/delete': deleteGroup,
  'group/:slug/block': blockGroup,
  'group/:slug/unblock': unblockGroup,
  'market/:contractId/group': addOrRemoveTopicFromContract,
  'market/:contractId/groups': getContractTopics,
  'get-followed-groups': getFollowedGroups,
  'get-groups-with-top-contracts': getGroupsWithTopContracts,
  creategroup,
  updategroup,
  updategroupprivacy,
  updatememberrole,
  'follow-topic': followtopic,
  getuserisgroupmember,
  'get-my-group-roles': getMyGroupRoles,
  'groups-by-slugs': getGroupsBySlugs,
  'trending-topics': getTrendingTopics,
}
