import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';

@Entity('kh_ai_session')
@Index(['userId', 'updatedAt'])
export class AiSessionEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;
  @Column({ name: 'user_id', type: 'bigint', transformer: bigintTransformer })
  userId: string;
  @Column({ type: 'varchar', length: 80 })
  title: string;
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
