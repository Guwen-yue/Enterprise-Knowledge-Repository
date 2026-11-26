// SetMetadata 是Nest里用来给路由挂载自定义标签元数据
import { SetMetadata } from '@nestjs/common';
export const IS_PUBLIC_KEY = 'isPublic';
// 装饰器就是一个函数
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);