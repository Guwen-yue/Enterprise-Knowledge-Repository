import { Injectable } from '@nestjs/common';

/** Compatibility endpoint for clients that previously published external indexes. */
@Injectable()
export class ExternalIndexService {
  publish(_chunks: unknown[]) {
    return Promise.resolve({ published: 0, backend: 'local', message: '本地倒排索引随文档写入自动更新' });
  }
}
