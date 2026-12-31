/**
 * Whether a menu group is hidden from this person: owner-only groups for anyone but a platform
 * admin, groups that need a permission they lack, and groups above their organization's plan.
 */
export function isGroupHidden({ item, user, userPermissions, isAdminRole }) {
  // Owner-only items: platform admins only (no role opens them, admin does not bypass)
  if (item.permission === 'owner' && user?.isPlatformAdmin !== true) return true;

  if (item.permission && item.permission !== 'owner' && !isAdminRole) {
    const hasPermission = item.permission.endsWith(':*')
      ? userPermissions.some((p) => p.startsWith(item.permission.slice(0, -1)))
      : userPermissions.includes(item.permission);
    if (!hasPermission) return true;
  }

  // Organization subscription plan tier check
  if (item.featureBadge && !isAdminRole) {
    const TIER_ORDER = { essential: 0, professional: 1, enterprise: 2 };
    const BADGE_TO_PLAN = { pro: 'professional', enterprise: 'enterprise' };
    const requiredPlan = BADGE_TO_PLAN[item.featureBadge];
    const orgPlan = user?.subscription?.planId || 'essential';
    if ((TIER_ORDER[orgPlan] || 0) < (TIER_ORDER[requiredPlan] || 0)) return true;
  }
  return false;
}
