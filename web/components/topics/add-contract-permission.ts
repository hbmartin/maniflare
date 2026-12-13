import { GroupRole, PrivacyStatusType } from 'common/group'
import { AddContractToGroupPermissionType } from 'web/components/topics/add-contract-permission-type'

export function getAddContractToGroupPermission(
  privacyStatus: PrivacyStatusType,
  userRole: GroupRole | null | undefined,
  isCreator?: boolean
): AddContractToGroupPermissionType {
  if (userRole === 'admin' || userRole === 'moderator' || isCreator) {
    return 'any'
  }
  if (privacyStatus == 'public') {
    return 'new'
  }

  return 'none'
}
