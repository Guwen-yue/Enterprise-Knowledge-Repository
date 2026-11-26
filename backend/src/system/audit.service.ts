import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditEntity } from './entities/audit.entity';
import { IdService } from '../common/id.service';

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditEntity)
    private readonly auditRepo: Repository<AuditEntity>,
    private readonly ids: IdService,
  ) {}

  record(userId: string | null, action: string, detail = '') {
    return this.auditRepo.save({
      id: this.ids.next(),
      userId,
      action,
      detail,
    });
  }

  list() {
    return this.auditRepo.find({ order: { createdAt: 'DESC' }, take: 100 });
  }
}
