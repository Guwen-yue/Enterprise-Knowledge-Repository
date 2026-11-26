import { Injectable } from '@nestjs/common';

/** 单进程雪花式 BIGINT；与原实体的字符串主键和 bigintTransformer 保持一致。 */
@Injectable()
export class IdService {
  private previous = 0n;

  next(): string {
    const timestamp = BigInt(Date.now()) * 4096n;
    this.previous = timestamp > this.previous ? timestamp : this.previous + 1n;
    return this.previous.toString();
  }
}
