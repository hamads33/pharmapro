/**
 * Vendor platform roles (owner decision V-5). Internal software-company staff only: pharmacy
 * owners, branch managers and cashiers have no account in this database at all.
 */
export const VENDOR_ROLES = [
  'super_admin',
  'operations_admin',
  'support_engineer',
  'license_manager',
  'auditor',
] as const;
export type VendorRole = (typeof VENDOR_ROLES)[number];

export const ROLE_LABELS: Record<VendorRole, string> = {
  super_admin: 'Vendor Super Admin',
  operations_admin: 'Vendor Operations Admin',
  support_engineer: 'Vendor Support Engineer',
  license_manager: 'Vendor Billing/License Manager',
  auditor: 'Vendor Read-Only Auditor',
};

/** Least privilege: each permission lists exactly the roles that hold it. */
export const PERMISSIONS = {
  /** See customers, licences, devices and deployments (metadata only). */
  'platform.read': [
    'super_admin',
    'operations_admin',
    'support_engineer',
    'license_manager',
    'auditor',
  ],
  /** Read the vendor audit log. */
  // license_manager keeps what the former 'admin' role had (licence history across customers).
  'audit.read': ['super_admin', 'auditor', 'operations_admin', 'license_manager'],
  /** Internal customer notes. The auditor reads them but never writes. */
  'notes.write': ['super_admin', 'operations_admin', 'support_engineer', 'license_manager'],
  /** Create and edit customer organisations; onboarding and renewal status; support rep. */
  'customers.manage': ['super_admin', 'operations_admin', 'license_manager'],
  /** Suspend, reinstate or archive a customer organisation. */
  'customers.lifecycle': ['super_admin', 'operations_admin'],
  /** Issue, renew, change terms, suspend, reinstate, revoke licences; trials; offline files. */
  'licenses.manage': ['super_admin', 'license_manager'],
  /** Approve or reject device transfers; release a device's activation. */
  'devices.manage': ['super_admin', 'license_manager'],
  /** Deployment registry: release channel, role and branch/counter labels. */
  'deployments.manage': ['super_admin', 'operations_admin'],
  /** Create release drafts and publish to Internal / Pilot; pause, rollout, withdraw there. */
  'releases.manage': ['super_admin', 'operations_admin'],
  /** Publish, resume and widen STABLE releases (the service also requires a different author). */
  'releases.publish_stable': ['super_admin'],
  /** Create staff, change roles, disable staff: high-risk, super admin only. */
  'staff.manage': ['super_admin'],
} as const satisfies Record<string, readonly VendorRole[]>;
export type Permission = keyof typeof PERMISSIONS;

export const can = (role: VendorRole, permission: Permission): boolean =>
  (PERMISSIONS[permission] as readonly VendorRole[]).includes(role);

export const permissionsOf = (role: VendorRole): Permission[] =>
  (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
