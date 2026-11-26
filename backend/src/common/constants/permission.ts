import { RoleCode } from "./roles"

export const ADMIN_ROLES = [RoleCode.ADMIN] as const;
export const ADMIN_OPERATION_PERMISSIONS = [
  'document:list',
  'document:create',
  'document:edit',
  'document:delete',
  'document:review',
  'document:category',
  'document:category:query',
  'document:tag',
  'document:version',
  'search',
  'system:user',
  'system:role',
  'system:permission',
  'system:permission:create',
  'system:permission:edit',
  'system:permission:delete',
  'system:team',
  'system:statistics',
  'system:settings',
  'ai:chat',
  'evaluation:run',
] as const;  // 断言他是常量
