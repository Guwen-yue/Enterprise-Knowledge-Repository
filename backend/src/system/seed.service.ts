import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_OPERATION_PERMISSIONS } from '../common/constants/permission';
import { RoleCode } from '../common/constants/roles';
import { IdService } from '../common/id.service';
import { UserEntity } from '../user/entities/user.entity';
import { RoleEntity } from '../user/entities/role.entity';
import { PermissionEntity } from '../user/entities/permission.entity';
import { UserRoleEntity } from '../user/entities/user-role.entity';
import { RolePermissionEntity } from '../user/entities/role-permisson.entity';
import { KnowledgeSpaceEntity } from '../knowledge/entities/knowledge-space.entity';

@Injectable()
export class SeedService implements OnApplicationBootstrap {
  constructor(private readonly db: DataSource, private readonly ids: IdService, private readonly config: ConfigService) {}

  async onApplicationBootstrap() {
    if (this.config.get('SEED_ENABLED', 'true') !== 'true') return;
    await this.db.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(731985)');
      const roleRepo = manager.getRepository(RoleEntity), permissionRepo = manager.getRepository(PermissionEntity);
      const definitions = [
        { id: '2000000000000000001', roleCode: RoleCode.ADMIN, roleName: '管理员', description: '系统管理与全部知识能力' },
        { id: '2000000000000000002', roleCode: RoleCode.REVIEWER, roleName: '审核员', description: '文档维护、审核、检索与质量评估' },
        { id: '2000000000000000003', roleCode: RoleCode.USER, roleName: '普通用户', description: '授权范围内查阅知识与对话' },
      ];
      for (const definition of definitions) {
        if (!await roleRepo.existsBy({ roleCode: definition.roleCode })) await roleRepo.save({ ...definition, status: 1 });
      }
      for (const code of ADMIN_OPERATION_PERMISSIONS) {
        if (!await permissionRepo.existsBy({ permissionCode: code })) await permissionRepo.save({
          id: this.ids.next(), parentId: '0', permissionName: code, permissionCode: code, permissionType: 3,
        });
      }
      const permissions = await permissionRepo.find({ where: { status: 1, deleted: false } });
      const reviewer = ['document:list', 'document:create', 'document:edit', 'document:delete', 'document:review', 'search', 'ai:chat', 'evaluation:run'];
      const user = ['document:list', 'search', 'ai:chat'];
      for (const definition of definitions) {
        const role = await roleRepo.findOneByOrFail({ roleCode: definition.roleCode });
        const grants = definition.roleCode === RoleCode.ADMIN ? [...ADMIN_OPERATION_PERMISSIONS]
          : definition.roleCode === RoleCode.REVIEWER ? reviewer : user;
        const repo = manager.getRepository(RolePermissionEntity);
        // Initial grants are added only for an empty role; subsequent administrator changes are preserved.
        if (!await repo.existsBy({ roleId: role.id })) {
          for (const code of grants) {
            const permission = permissions.find((p) => p.permissionCode === code)!;
            await repo.save({ id: this.ids.next(), roleId: role.id, permissionId: permission.id });
          }
        }
      }
      const users = manager.getRepository(UserEntity);
      if (!await users.existsBy({ deleted: false })) {
        const path = resolve(__dirname, '../../data/bootstrap-admin.txt');
        let password = this.config.get<string>('ADMIN_PASSWORD');
        if (!password) {
          try {
            const text = readFileSync(path, 'utf8');
            password = /(?:password|密码)\s*[:：=]\s*(\S+)/i.exec(text)?.[1] || undefined;
          } catch { /* First initialization. */ }
        }
        password ||= randomBytes(18).toString('base64url');
        const id = this.ids.next();
        await users.save({ id, username: 'admin', password: await hash(password, 12), realName: '知识管理员',
          department: '知识管理', status: 1, emailVerified: 1 });
        const role = await roleRepo.findOneByOrFail({ roleCode: RoleCode.ADMIN });
        await manager.getRepository(UserRoleEntity).save({ id: this.ids.next(), userId: id, roleId: role.id });
        if (!this.config.get('ADMIN_PASSWORD')) {
          mkdirSync(resolve(path, '..'), { recursive: true });
          writeFileSync(path, 'username: admin\npassword: ' + password + '\n', { mode: 0o600 });
        }
      }
      const spaces = manager.getRepository(KnowledgeSpaceEntity);
      if (!await spaces.count()) await spaces.save({ id: this.ids.next(), name: '团队知识', description: '企业共享文档与制度资料', color: '#397d65' });
    });
  }
}
