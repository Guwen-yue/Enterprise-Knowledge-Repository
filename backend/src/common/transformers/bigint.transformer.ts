// postgres 的 BIGINT 太大， 超出JS 安全数字范围，直接读会精度丢失。
// 转换器查出来自动转成字符串， 存的时候不动， 保存雪花ID 不变。
// 程序 -> 数据库 值的转换
import { ValueTransformer } from 'typeorm';

export const bigintTransformer: ValueTransformer = {
  to: (v) => v,
  from: (v) => (v == null ? v : String(v))
}