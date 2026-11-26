import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';

@Entity('kh_audit_log')
export class AuditEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;

  @Column({ name: 'user_id', type: 'bigint', nullable: true, transformer: bigintTransformer })
  userId?: string | null;

  @Column({ type: 'varchar', length: 100 })
  action: string;

  @Column({ type: 'text', default: '' })
  detail: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
