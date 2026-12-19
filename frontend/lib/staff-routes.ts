export const staffRoutes = {
  shop_admin: "/vendor-admin",
  super_admin: "/super-duper-admin",
} as const;

export type StaffRole = keyof typeof staffRoutes;

export function isStaffRole(role?: string | null): role is StaffRole {
  return role === "shop_admin" || role === "super_admin";
}

export function roleHomePath(role?: string | null): string {
  return isStaffRole(role) ? staffRoutes[role] : "/shops";
}
