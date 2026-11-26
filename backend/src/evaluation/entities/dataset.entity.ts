import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';

export interface DatasetExample { id?: string; question: string; answer: string }
@Entity('kh_evaluation_dataset')
export class DatasetEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;
  @Column({ name: 'user_id', type: 'bigint', transformer: bigintTransformer })
  userId: string;
  @Column({ type: 'varchar', length: 100 })
  name: string;
  @Column({ type: 'text', default: '' })
  description: string;
  @Column({ type: 'jsonb', default: [] })
  examples: DatasetExample[];
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
