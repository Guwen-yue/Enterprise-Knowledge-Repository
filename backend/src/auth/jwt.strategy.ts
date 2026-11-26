import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { Strategy, ExtractJwt } from "passport-jwt";
import { ConfigService } from "@nestjs/config";
import { AuthService } from "./auth.service";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly authService: AuthService
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // 加盐
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      algorithms: ['HS256'],
    })
  }
  // 校验 jwt成功后
  async validate(payload) {
    if (payload.type !== 'access') {
      throw new UnauthorizedException('无效的access token');
    }
    if (!payload.sid) throw new UnauthorizedException('登录已失效，请重新登录');
    return this.authService.validateAccess(payload.sub, payload.sid)
  }
}
