import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { compare, hash } from 'bcryptjs';
import { LoginDto } from './dto/auth.dto';
import { UserService } from '../user/user.service';
import type { AuthUser } from './auth-user.interface';
import { AuthSessionEntity } from './entities/auth-session.entity';
import { UserEntity } from '../user/entities/user.entity';
import { RoleEntity } from '../user/entities/role.entity';
import { UserRoleEntity } from '../user/entities/user-role.entity';
import { RoleCode } from '../common/constants/roles';
import { IdService } from '../common/id.service';

// 沿用原登录返回协议，前端适配 userInfo，不改成另一套认证接口。
export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  userInfo: AuthUser;
}

export interface TokenPayload {
  sub: string;
  username: string;
  type: 'access' | 'refresh';
  sid: string;
  jti?: string;
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class AuthService {
  constructor(
    private readonly userService: UserService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly ids: IdService,
    @InjectRepository(AuthSessionEntity)
    private readonly sessionRepo: Repository<AuthSessionEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult> {
    const user = await this.userService.validateCredentials(dto.username, dto.password);
    await this.userService.touchLastLogin(user.userId);
    const session = this.sessionRepo.create({
      id: this.ids.next(), userId: user.userId, refreshHash: '',
      expiresAt: new Date(Date.now() + this.expiresSeconds('JWT_REFRESH_EXPIRES', '7d') * 1000),
    });
    const result = this.buildLoginResult(user, session.id);
    session.refreshHash = digest(result.refreshToken);
    await this.sessionRepo.save(session);
    return result;
  }

  private expiresSeconds(key: string, fallback: string) {
    const raw = this.config.get<string>(key, fallback);
    const match = /^(\d+)([smhd])$/.exec(raw);
    if (!match) throw new Error(key + ' 配置格式不正确');
    const scale = { s: 1, m: 60, h: 3600, d: 86400 };
    return Number(match[1]) * scale[match[2]];
  }

  private buildLoginResult(user: AuthUser, sessionId: string): LoginResult {
    const expiresIn = this.expiresSeconds('JWT_ACCESS_EXPIRES', '15m');
    const payload = { sub: user.userId, username: user.username, sid: sessionId };
    return {
      accessToken: this.jwtService.sign({ ...payload, type: 'access' }, { expiresIn }),
      refreshToken: this.jwtService.sign(
        { ...payload, type: 'refresh', jti: randomUUID() },
        { expiresIn: this.expiresSeconds('JWT_REFRESH_EXPIRES', '7d') },
      ),
      tokenType: 'Bearer',
      expiresIn,
      userInfo: user,
    };
  }

  async refresh(refreshToken: string): Promise<LoginResult> {
    let payload: TokenPayload;
    try {
      payload = this.jwtService.verify<TokenPayload>(refreshToken, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException('refresh token 无效或已过期');
    }
    if (payload.type !== 'refresh' || !payload.sid) {
      throw new UnauthorizedException('无效的 refresh token');
    }
    return this.sessionRepo.manager.transaction(async (manager) => {
      const repository = manager.getRepository(AuthSessionEntity);
      const session = await repository.findOne({
        where: { id: payload.sid, userId: payload.sub },
        lock: { mode: 'pessimistic_write' },
      });
      if (!session || session.expiresAt.getTime() <= Date.now() || session.refreshHash !== digest(refreshToken)) {
        throw new UnauthorizedException('refresh token 已失效');
      }
      const user = await this.userService.buildAuthUser(payload.sub);
      const result = this.buildLoginResult(user, session.id);
      session.refreshHash = digest(result.refreshToken);
      await repository.save(session);
      return result;
    });
  }

  async validateAccess(userId: string, sessionId: string) {
    const session = await this.sessionRepo.findOneBy({ id: sessionId, userId });
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('登录已失效');
    }
    return { ...await this.userService.buildAuthUser(userId), sessionId };
  }

  buildAuthUser(userId: string): Promise<AuthUser> {
    return this.userService.buildAuthUser(userId);
  }

  getMe(userId: string): Promise<AuthUser> {
    return this.userService.buildAuthUser(userId);
  }

  async logout(user: AuthUser) {
    if (user.sessionId) await this.sessionRepo.delete(user.sessionId);
    return { ok: true };
  }

  async changePassword(user: AuthUser, currentPassword: string, password: string) {
    if (password.length < 12) throw new BadRequestException('新密码至少 12 个字符');
    const record = await this.userService.findByIdOrThrow(user.userId);
    if (!await compare(currentPassword, record.password)) {
      throw new BadRequestException('当前密码不正确');
    }
    await this.userRepo.manager.transaction(async (manager) => {
      await manager.getRepository(UserEntity).update(user.userId, { password: await hash(password, 12) });
      await manager.getRepository(AuthSessionEntity).createQueryBuilder().delete()
        .where('user_id = :userId', { userId: user.userId })
        .andWhere('id <> :id', { id: user.sessionId || '0' }).execute();
    });
    return { ok: true };
  }

  async getReviewerIds(): Promise<string[]> {
    const rows = await this.userRepo.manager.getRepository(UserRoleEntity)
      .createQueryBuilder('ur').innerJoin(RoleEntity, 'r', 'r.id = ur.role_id')
      .innerJoin(UserEntity, 'u', 'u.id = ur.user_id')
      .where('r.role_code = :code', { code: RoleCode.REVIEWER })
      .andWhere('r.status = 1 AND u.status = 1 AND u.deleted = false')
      .select('ur.user_id', 'userId').getRawMany<{ userId: string }>();
    return rows.map((row) => row.userId);
  }
}
