// 自定义装饰器 CurrentUser 用于从req.user 中获取当前用户信息
// 函数  return
import {
  // 请求参数装饰器积累
  createParamDecorator,
  ExecutionContext
} from '@nestjs/common';
import { AuthUser } from '../auth-user.interface';

export const CurrentUser = createParamDecorator((
  _data: unknown, ctx: ExecutionContext):AuthUser => {
    const request = ctx.switchToHttp().getRequest<{user: AuthUser}>();
    return request.user;
})