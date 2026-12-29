import type { ReactNode } from "react";
import type { UserPermissions } from "../api/rpc";
import { useSession } from "../state/session";

export function useHasPermission(perm?: keyof UserPermissions): boolean {
  const { user } = useSession();
  if (!user) return false;
  if (!perm || user.tip === "Admin") return true;
  return Boolean(user.permissions[perm]);
}

export function PermissionGate({
  perm,
  fallback = null,
  children,
}: {
  perm: keyof UserPermissions;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const allowed = useHasPermission(perm);
  return allowed ? <>{children}</> : <>{fallback}</>;
}
