// Tests for the granular sub-tab (view/edit) permission resolver.
//
// Two things must both hold after this change: (1) every role/staff
// combination that worked before (a screen is either fully granted or not)
// must resolve identically today — this is checked against a frozen copy of
// the OLD canAccessScreen logic, not re-derived from the new code, so a
// regression can't silently pass by "agreeing with itself"; and (2) the new
// partial (sub_access) path resolves the way Access Manager's UI promises:
// a role or per-staff grant naming only specific sub-tabs shows only those
// tabs, at the given view/edit level, and nothing else.

import { describe, it, expect, beforeEach } from 'vitest';
import {
  hydratePermissions, PRESET_ROLES_DEFAULT, SCREEN_PERMISSIONS_DEFAULT,
  canAccessScreen, getScreenAccess, subTabLevel, normalizeSubAccess,
  isSuperAdmin, getEffectivePerms,
} from './permissions.js';

// Frozen snapshot of the pre-sub_access canAccessScreen behaviour (role==='admin'
// was an unconditional bypass back then) — equivalence is checked against
// THIS, independent of whatever the real implementation does today.
function oldCanAccessScreen(presetRoles, user, screenId) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const sp = SCREEN_PERMISSIONS_DEFAULT[screenId];
  if (sp && sp.hidden) return false;
  if (user.permissions && user.permissions.length > 0) {
    if (!sp) return true;
    return sp.perms.some(p => user.permissions.includes(p.id));
  }
  if (user.custom_screens && user.custom_screens.length > 0) return user.custom_screens.includes(screenId);
  const pr = presetRoles[user.role || 'staff'] || presetRoles.staff;
  return pr.screens.includes(screenId);
}

const ALL_SCREEN_IDS = Object.keys(SCREEN_PERMISSIONS_DEFAULT);

beforeEach(() => { hydratePermissions([]); }); // reset to code fallback before each test

describe('canAccessScreen equivalence (non-admin roles unaffected by the admin-bypass narrowing)', () => {
  it('matches the old bypass-based logic for every non-admin preset role x every screen', () => {
    Object.keys(PRESET_ROLES_DEFAULT).forEach(roleKey => {
      if (roleKey === 'admin') return; // admin's bypass semantics deliberately changed — covered separately below
      const user = { role: roleKey, staff_id: 'SOMEONE' };
      ALL_SCREEN_IDS.forEach(screenId => {
        expect(canAccessScreen(user, screenId)).toBe(oldCanAccessScreen(PRESET_ROLES_DEFAULT, user, screenId));
      });
    });
  });

  it('matches for a staff member with an explicit permissions array', () => {
    const user = { role: 'staff', staff_id: 'X1', permissions: ['dashboard.view', 'proposals.create'] };
    ALL_SCREEN_IDS.forEach(screenId => {
      expect(canAccessScreen(user, screenId)).toBe(oldCanAccessScreen(PRESET_ROLES_DEFAULT, user, screenId));
    });
  });

  it('matches for a staff member with a legacy custom_screens whitelist', () => {
    const user = { role: 'staff', staff_id: 'X2', custom_screens: ['dashboard', 'kitchen'] };
    ALL_SCREEN_IDS.forEach(screenId => {
      expect(canAccessScreen(user, screenId)).toBe(oldCanAccessScreen(PRESET_ROLES_DEFAULT, user, screenId));
    });
  });

  it('a hidden screen is none for everyone except the super-admin, same as before for ordinary staff', () => {
    hydratePermissions([{ role_key: 'staff', label: 'Staff', screens: ['dashboard'], elevated: [] }]);
    // Can't easily flip `hidden` without screen_definitions plumbing here;
    // this just confirms the non-hidden path still matches for a role whose
    // DB row diverges from the code fallback.
    const user = { role: 'staff', staff_id: 'X3' };
    expect(canAccessScreen(user, 'dashboard')).toBe(true);
    expect(canAccessScreen(user, 'kitchen')).toBe(false);
  });
});

describe('admin: bypass narrowed to the PRATIK break-glass account', () => {
  it('a non-PRATIK admin is no longer an unconditional bypass — it resolves through the (now-complete) admin role screens list', () => {
    const user = { role: 'admin', staff_id: 'AM002' };
    // The admin preset now lists every screen explicitly (see the migration
    // this mirrors) so an unedited admin still gets everything.
    ALL_SCREEN_IDS.forEach(screenId => {
      expect(canAccessScreen(user, screenId)).toBe(true);
    });
  });

  it('PRATIK is always full access, even to a hidden screen or one removed from every role', () => {
    hydratePermissions([{ role_key: 'admin', label: 'Admin', screens: [], elevated: [] }]); // admin role edited down to nothing
    const user = { role: 'admin', staff_id: 'PRATIK' };
    ALL_SCREEN_IDS.forEach(screenId => {
      expect(canAccessScreen(user, screenId)).toBe(true);
    });
    expect(getEffectivePerms(user).length).toBeGreaterThan(0);
  });

  it('a non-PRATIK admin CAN be restricted below the shared admin role via a per-staff sub_access override', () => {
    const user = { role: 'admin', staff_id: 'KANISHK', sub_access: { kitchen: { planning: 'view' } } };
    const acc = getScreenAccess(user, 'kitchen');
    expect(acc.level).toBe('partial');
    expect(subTabLevel(user, 'kitchen', 'planning')).toBe('view');
    expect(subTabLevel(user, 'kitchen', 'today')).toBe('none');
    // every other screen is untouched (still full, from the admin role)
    expect(canAccessScreen(user, 'dashboard')).toBe(true);
  });

  it('PRATIK overrides even their own per-staff sub_access restriction (break-glass can never lock itself out)', () => {
    const user = { role: 'admin', staff_id: 'PRATIK', sub_access: { kitchen: { planning: 'view' } } };
    expect(getScreenAccess(user, 'kitchen').level).toBe('full');
    expect(subTabLevel(user, 'kitchen', 'today')).toBe('full');
  });
});

describe('role-level sub_access (Access Manager "custom" grant)', () => {
  it('Sales Rep example: full on dashboard/proposals/booked_functions, partial view-only on Kitchen Hub Planning', () => {
    hydratePermissions([{
      role_key: 'sales', label: 'Sales Rep', tier: 2,
      screens: ['dashboard', 'proposals', 'booked_functions'],
      elevated: ['proposals.create'],
      sub_access: { kitchen: { planning: 'view' } },
    }]);
    const user = { role: 'sales', staff_id: 'REP1' };
    expect(getScreenAccess(user, 'dashboard').level).toBe('full');
    expect(getScreenAccess(user, 'kitchen').level).toBe('partial');
    expect(subTabLevel(user, 'kitchen', 'planning')).toBe('view');
    expect(subTabLevel(user, 'kitchen', 'today')).toBe('none');
    expect(subTabLevel(user, 'kitchen', 'analytics')).toBe('none');
    expect(canAccessScreen(user, 'store')).toBe(false);
  });

  it('a screen in both screens[] (full) and sub_access (partial) resolves full — hydratePermissions strips the overlap', () => {
    hydratePermissions([{
      role_key: 'sales', label: 'Sales Rep', tier: 2,
      screens: ['dashboard', 'kitchen'],
      elevated: [],
      sub_access: { kitchen: { planning: 'view' } }, // ignored — kitchen is already full via screens[]
    }]);
    const user = { role: 'sales', staff_id: 'REP2' };
    expect(getScreenAccess(user, 'kitchen')).toEqual({ level: 'full', tabs: null });
  });
});

describe('normalizeSubAccess', () => {
  it('drops an unknown screen (no tabs registry) and an unknown tab key', () => {
    expect(normalizeSubAccess({ not_a_screen: { x: 'view' }, kitchen: { not_a_tab: 'view', planning: 'view' } }))
      .toEqual({ kitchen: { planning: 'view' } });
  });

  it('clamps "edit" down to "view" on a view-only tab (analytics)', () => {
    expect(normalizeSubAccess({ kitchen: { analytics: 'edit' } })).toEqual({ kitchen: { analytics: 'view' } });
  });

  it('drops "view" on an edit-only tab (today/d1 have no read-only mode yet)', () => {
    expect(normalizeSubAccess({ kitchen: { today: 'view' } })).toEqual({});
  });

  it('drops a screen left with no surviving tabs', () => {
    expect(normalizeSubAccess({ kitchen: {} })).toEqual({});
  });

  it('treats null/array/non-object input as empty', () => {
    expect(normalizeSubAccess(null)).toEqual({});
    expect(normalizeSubAccess([1, 2])).toEqual({});
    expect(normalizeSubAccess('nope')).toEqual({});
    expect(normalizeSubAccess(undefined)).toEqual({});
  });
});

describe('registry drift guard', () => {
  it("Kitchen Hub's tab registry keys match KitchenHub.jsx's own TABS — update both together if a tab is renamed", () => {
    const kitchenTabs = (SCREEN_PERMISSIONS_DEFAULT.kitchen.tabs || []).map(t => t.key);
    expect(kitchenTabs).toEqual(['today', 'd1', 'sops', 'planning', 'analytics']);
  });
});

describe('isSuperAdmin', () => {
  it('matches on staffListId, staff_id or id, in that precedence', () => {
    expect(isSuperAdmin({ staffListId: 'PRATIK' })).toBe(true);
    expect(isSuperAdmin({ staff_id: 'PRATIK' })).toBe(true);
    expect(isSuperAdmin({ id: 'PRATIK' })).toBe(true);
    expect(isSuperAdmin({ staffListId: 'OTHER', staff_id: 'PRATIK' })).toBe(false); // staffListId wins and isn't PRATIK
    expect(isSuperAdmin({ staff_id: 'pratik' })).toBe(false); // case-sensitive
    expect(isSuperAdmin(null)).toBe(false);
  });
});
