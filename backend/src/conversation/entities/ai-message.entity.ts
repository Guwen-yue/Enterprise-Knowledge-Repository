import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';
import { AiSessionEntity } from './ai-session.entity';
import type { RetrievedSource, RetrievalStep } from '../../rag/rag.types';

@Entity('kh_ai_message')
@Index(['sessionId', 'createdAt'])
export class AiMessageEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;
  @Column({ name: 'session_id', type: 'bigint', transformer: bigintTransformer })
  sessionId: string;
  @ManyToOne(() => AiSessionEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'session_id' })
  session: AiSessionEntity;
  @Column({ type: 'varchar', length: 16 })
  role: 'user' | 'assistant';
  @Column({ type: 'text' })
  content: string;
  @Column({ type: 'jsonb', default: [] })
  sources: RetrievedSource[];
  @Column({ type: 'jsonb', default: [] })
  trace: RetrievalStep[];
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
