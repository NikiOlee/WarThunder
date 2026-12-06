import type { CSSProperties } from 'react';
import { ROLE_STYLES, type AccountRole } from '../firebase/roles';
import { t } from '../game/i18n';

export function formatRoleBadge(role: AccountRole): string {
  switch (role) {
    case 'owner': return t('authRoleOwnerBadge');
    case 'chief_admin': return t('authRoleChiefAdminBadge');
    case 'deputy_chief_admin': return t('authRoleDeputyChiefBadge');
    case 'sr_administrator': return t('authRoleSrAdministratorBadge');
    case 'administrator': return t('authRoleAdministratorBadge');
    case 'jr_administrator': return t('authRoleJrAdministratorBadge');
    case 'sr_admin': return t('authRoleSrAdminBadge');
    case 'admin': return t('authRoleAdminBadge');
    case 'jr_admin': return t('authRoleJrAdminBadge');
    case 'sr_helper': return t('authRoleSrHelperBadge');
    case 'helper': return t('authRoleHelperBadge');
    case 'jr_helper': return t('authRoleJrHelperBadge');
    case 'tester': return t('authRoleTesterBadge');
    case 'player': return t('authRolePlayerBadge');
  }
}

export function formatRoleLabel(role: AccountRole): string {
  switch (role) {
    case 'owner': return t('authRoleOwnerLabel');
    case 'chief_admin': return t('authRoleChiefAdminLabel');
    case 'deputy_chief_admin': return t('authRoleDeputyChiefLabel');
    case 'sr_administrator': return t('authRoleSrAdministratorLabel');
    case 'administrator': return t('authRoleAdministratorLabel');
    case 'jr_administrator': return t('authRoleJrAdministratorLabel');
    case 'sr_admin': return t('authRoleSrAdminLabel');
    case 'admin': return t('authRoleAdminLabel');
    case 'jr_admin': return t('authRoleJrAdminLabel');
    case 'sr_helper': return t('authRoleSrHelperLabel');
    case 'helper': return t('authRoleHelperLabel');
    case 'jr_helper': return t('authRoleJrHelperLabel');
    case 'tester': return t('authRoleTesterLabel');
    case 'player': return t('authRolePlayerLabel');
  }
}

export function roleTagStyle(role: AccountRole): CSSProperties {
  const spec = ROLE_STYLES[role] || ROLE_STYLES.player;
  return {
    color: spec.text,
    borderColor: spec.border,
    backgroundColor: spec.bg,
  };
}
