import {
  // req + res  context.req.headers["authorization"]
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from '@nestjs/common'
// 校验策略
import { AuthGuard } from '@nestjs/passport';
// 反射工具 用来获取路由上的元数据
import { Reflector } from '@nestjs/core'
// 自定义装饰器
import { IS_PUBLIC_KEY } from './decorators/public.decorator';

@Injectable()
// 自动解析并校验请求里的 JWT 令牌
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super(); // 调用父类的构造函数， 传递 jwt 策略
  }
  // 守卫的核心， 判断是否允许请求继续
  // 如果公开的接口， 直接放行
  // 否则检测? jwt passport 检测
  canActivate(context: ExecutionContext) {
    // 如果不用检测的， 直接放开
    const isPublic = this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [
      context.getHandler(), // 路由处理函数
      context.getClass(), // 路由类
    ])
    if (isPublic) {
      return true;
    }
    // 调用父类AuthGuard('jwt') jwt.strategy.ts
    return super.canActivate(context);
  }
  // 任何请求 accesstoken 鉴权 -> pub -> user 对象-> req.user
  // 鉴权 Guard, http 请求无状态的， req.user 标明用户对象
  // verify payload -> userService user -> 挂载上下文req.user
  // 本次请求的任何地方（controller, service。。。。。） 都可以context.req.user 拿到user
  handleRequest<TUser>(err: Error | null, user: TUser):TUser {
    if (err || !user) {
      throw err ?? new UnauthorizedException('未登录或token 已失效');
    }
    return user
  }
}