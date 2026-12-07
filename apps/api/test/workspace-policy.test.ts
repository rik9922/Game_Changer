import { describe, expect, it } from 'vitest';
import {
  canCreateProject,
  canManageMembers,
  canModifyTargetMember,
  canViewAuditEvents
} from '../src/modules/workspaces/workspaces.policy.js';

describe('workspaces.policy', () => {
  it('enforces project creation permissions', () => {
    expect(canCreateProject('owner')).toBe(true);
    expect(canCreateProject('admin')).toBe(true);
    expect(canCreateProject('member')).toBe(true);
    expect(canCreateProject('viewer')).toBe(false);
  });

  it('enforces member management and audit log permissions', () => {
    expect(canManageMembers('owner')).toBe(true);
    expect(canManageMembers('admin')).toBe(true);
    expect(canManageMembers('member')).toBe(false);
    expect(canManageMembers('viewer')).toBe(false);

    expect(canViewAuditEvents('owner')).toBe(true);
    expect(canViewAuditEvents('admin')).toBe(true);
    expect(canViewAuditEvents('member')).toBe(false);
    expect(canViewAuditEvents('viewer')).toBe(false);
  });

  it('protects workspace owner and enforces admin target boundaries', () => {
    expect(canModifyTargetMember('owner', 'owner', true)).toBe(false);
    expect(canModifyTargetMember('admin', 'owner', true)).toBe(false);
    expect(canModifyTargetMember('owner', 'admin', false)).toBe(true);
    expect(canModifyTargetMember('owner', 'member', false)).toBe(true);
    expect(canModifyTargetMember('admin', 'admin', false)).toBe(false);
    expect(canModifyTargetMember('admin', 'member', false)).toBe(true);
    expect(canModifyTargetMember('admin', 'viewer', false)).toBe(true);
    expect(canModifyTargetMember('member', 'viewer', false)).toBe(false);
    expect(canModifyTargetMember('viewer', 'viewer', false)).toBe(false);
  });
});
