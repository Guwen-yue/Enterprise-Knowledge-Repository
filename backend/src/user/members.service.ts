import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { hash } from 'bcryptjs';
import { UserEntity } from './entities/user.entity';
import { RoleEntity } from './entities/role.entity';
import { UserRoleEntity } from './entities/user-role.entity';
import { PermissionEntity } from './entities/permission.entity';
import { UserPermissionEntity } from './entities/user-permission.entity';
import { RolePermissionEntity } from './entities/role-permisson.entity';
import { AuthSessionEntity } from '../auth/entities/auth-session.entity';
import { UserService } from './user.service';
import { PermissionService } from './permission.service';
import type { AuthUser } from '../auth/auth-user.interface';
import { RoleCode } from '../common/constants/roles';
import { ADMIN_OPERATION_PERMISSIONS } from '../common/constants/permission';
import { IdService } from '../common/id.service';
import { AuditService } from '../system/audit.service';
import { CreateMemberDto, UpdateMemberDto } from './dto/member.dto';

@Injectable()
export class MembersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(RoleEntity)
    private readonly roleRepo: Repository<RoleEntity>,
    @InjectRepository(PermissionEntity)
    private readonly permissionRepo: Repository<PermissionEntity>,
    private readonly users: UserService,
    private readonly permissions: PermissionService,
    private readonly ids: IdService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    const members = await this.userRepo.find({ where: { deleted: false }, order: { createdAt: 'ASC' } });
    return Promise.all(members.map(async (member) => {
      const roles = await this.users.getRoleCodes(member.id);
      const permissions = await this.permissions.getUserPermissionCodes(member.id);
      const direct = await this.userRepo.manager.getRepository(UserPermissionEntity)
        .createQueryBuilder('up').innerJoin(PermissionEntity, 'p', 'p.id = up.permission_id')
        .where('up.user_id = :id', { id: member.id })
        .andWhere('p.deleted = false AND p.status = 1')
        .select('p.permission_code', 'code').getRawMany<{ code: string }>();
      return {
        ...await this.users.toAuthUser(member, roles, permissions),
        directPermissions: direct.map((entry) => entry.code),
      };
    }));
  }

  async roles() {
    const roles = await this.roleRepo.find({ where: { status: 1 } });
    return Promise.all(roles.map(async (role) => {
      const codes = role.roleCode === RoleCode.ADMIN
        ? [...ADMIN_OPERATION_PERMISSIONS]
        : (await this.roleRepo.manager.getRepository(RolePermissionEntity)
          .createQueryBuilder('rp').innerJoin(PermissionEntity, 'p', 'p.id = rp.permission_id')
          .where('rp.role_id = :id', { id: role.id })
          .andWhere('p.status = 1 AND p.deleted = false')
          .select('p.permission_code', 'code').getRawMany<{ code: string }>()).map((entry) => entry.code);
      return { id: role.roleCode, name: role.roleName, description: role.description, permissions: codes };
    }));
  }

  async permissionCodes() {
    return (await this.permissionRepo.find({ where: { status: 1, deleted: false } })).map((p) => p.permissionCode);
  }

  private async resolveRoles(actor: AuthUser, codes: string[]) {
    const roles = await this.roleRepo.find({ where: { roleCode: In([...new Set(codes)]), status: 1 } });
    if (!codes.length || roles.length !== new Set(codes).size) throw new BadRequestException('角色编码无效');
    if (codes.includes(RoleCode.ADMIN) && !actor.roles?.includes(RoleCode.ADMIN)) {
      throw new ForbiddenException('仅管理员可以分配管理员角色');
    }
    if (!actor.roles?.includes(RoleCode.ADMIN)) {
      const grants = await this.roles();
      if (grants.filter((role) => codes.includes(role.id))
        .some((role) => role.permissions.some((code) => !actor.permissions.includes(code)))) {
        throw new ForbiddenException('不能分配包含自己未拥有权限的角色');
      }
    }
    return roles;
  }

  private async resolvePermissions(actor: AuthUser, codes: string[]) {
    if (!Array.isArray(codes)) throw new BadRequestException('权限格式错误');
    if (!actor.roles?.includes(RoleCode.ADMIN) && codes.some((code) => !actor.permissions.includes(code))) {
      throw new ForbiddenException('不能授予自己没有的权限');
    }
    const entries = codes.length
      ? await this.permissionRepo.find({ where: { permissionCode: In([...new Set(codes)]), status: 1, deleted: false } })
      : [];
    if (entries.length !== new Set(codes).size) throw new BadRequestException('权限编码无效');
    return entries;
  }

  async create(actor: AuthUser, dto: CreateMemberDto) {
    if (await this.userRepo.existsBy({ username: dto.username, deleted: false })) {
      throw new ConflictException('用户名已存在');
    }
    const roles = await this.resolveRoles(actor, dto.roles);
    const userId = this.ids.next();
    const password = await hash(dto.password, 12);
    try {
      await this.userRepo.manager.transaction(async (manager) => {
        await manager.getRepository(UserEntity).save({
          id: userId, username: dto.username, password, realName: dto.name,
          department: dto.department || null, emailVerified: 1, status: 1, deleted: false,
        });
        await manager.getRepository(UserRoleEntity).save(roles.map((role) => ({
          id: this.ids.next(), userId, roleId: role.id,
        })));
      });
    } catch (error) {
      if (error.code === '23505') throw new ConflictException('用户名已存在');
      throw error;
    }
    await this.audit.record(actor.userId, 'user.create', dto.username);
    return this.users.buildAuthUser(userId);
  }

  async update(actor: AuthUser, userId: string, dto: UpdateMemberDto) {
    if (dto.permissions !== undefined && !actor.permissions.includes('system:permission')) {
      throw new ForbiddenException('修改个人授权需要权限管理权限');
    }
    const member = await this.users.findByIdOrThrow(userId);
    const roles = await this.resolveRoles(actor, dto.roles);
    const active = dto.active ?? member.status === 1;
    const permissions = dto.permissions === undefined ? undefined : await this.resolvePermissions(actor, dto.permissions);
    await this.userRepo.manager.transaction(async (manager) => {
      // 串行化权限变更，避免两位管理员同时移除最后一个管理员。
      await manager.query('SELECT pg_advisory_xact_lock(731984)');
      if (actor.userId === userId && (!active || !dto.roles.includes(RoleCode.ADMIN)) && actor.roles?.includes(RoleCode.ADMIN)) {
        throw new BadRequestException('不能停用自己或移除自己的管理员角色');
      }
      const originalRoles = await this.users.getRoleCodes(userId);
      if (originalRoles.includes(RoleCode.ADMIN) && (!active || !dto.roles.includes(RoleCode.ADMIN))) {
        const count = await manager.getRepository(UserRoleEntity).createQueryBuilder('ur')
          .innerJoin(UserEntity, 'u', 'u.id = ur.user_id')
          .innerJoin(RoleEntity, 'r', 'r.id = ur.role_id')
          .where('r.role_code = :role', { role: RoleCode.ADMIN })
          .andWhere('u.status = 1 AND u.deleted = false').getCount();
        if (count <= 1) throw new BadRequestException('至少保留一位有效管理员');
      }
      await manager.getRepository(UserEntity).update(userId, { status: active ? 1 : 0 });
      await manager.getRepository(UserRoleEntity).delete({ userId });
      await manager.getRepository(UserRoleEntity).save(roles.map((role) => ({
        id: this.ids.next(), userId, roleId: role.id,
      })));
      if (permissions !== undefined) {
        await manager.getRepository(UserPermissionEntity).delete({ userId });
        if (permissions.length) await manager.getRepository(UserPermissionEntity).save(permissions.map((permission) => ({
          id: this.ids.next(), userId, permissionId: permission.id,
        })));
      }
      const sessions = manager.getRepository(AuthSessionEntity).createQueryBuilder().delete()
        .where('user_id = :userId', { userId });
      if (actor.userId === userId && actor.sessionId) sessions.andWhere('id <> :id', { id: actor.sessionId });
      await sessions.execute();
    });
    await this.audit.record(actor.userId, 'user.update', member.username);
    return { ok: true };
  }

  async updatePermissions(actor: AuthUser, userId: string, codes: string[]) {
    const member = await this.users.findByIdOrThrow(userId);
    return this.update(actor, userId, {
      roles: await this.users.getRoleCodes(userId), active: member.status === 1, permissions: codes,
    });
  }

  async remove(actor: AuthUser, userId: string) {
    if (actor.userId === userId) throw new BadRequestException('不能删除当前登录账号');
    const member = await this.users.findByIdOrThrow(userId);
    await this.userRepo.manager.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(731984)');
      if ((await this.users.getRoleCodes(userId)).includes(RoleCode.ADMIN)) {
        if (!actor.roles?.includes(RoleCode.ADMIN)) throw new ForbiddenException('仅管理员可以删除管理员');
        const count = await manager.getRepository(UserRoleEntity).createQueryBuilder('ur')
          .innerJoin(UserEntity, 'u', 'u.id = ur.user_id').innerJoin(RoleEntity, 'r', 'r.id = ur.role_id')
          .where('r.role_code = :role', { role: RoleCode.ADMIN })
          .andWhere('u.status = 1 AND u.deleted = false').getCount();
        if (count <= 1) throw new BadRequestException('至少保留一位有效管理员');
      }
      await manager.getRepository(UserEntity).update(userId, { deleted: true, status: 0 });
      await manager.getRepository(AuthSessionEntity).delete({ userId });
    });
    await this.audit.record(actor.userId, 'user.delete', member.username);
    return { message: '删除成功' };
  }
}
