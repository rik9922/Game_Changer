import type { WorkspaceRole } from '@camera-intel/api-contracts';

export function canCreateProject(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'member';
}

export function canManageMembers(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canViewAuditEvents(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin';
}

export function canModifyTargetMember(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
  targetIsWorkspaceOwner: boolean
): boolean {
  if (targetIsWorkspaceOwner || targetRole === 'owner') {
    return false;
  }
  if (actorRole === 'owner') {
    return true;
  }
  if (actorRole === 'admin') {
    return targetRole !== 'admin';
  }
  return false;
}
