import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';
import { AiMessageEntity } from '../../conversation/entities/ai-message.entity';

@Entity('kh_evaluation_answer_check')
export class AnswerCheckEntity {
  @PrimaryColumn({ name: 'message_id', type: 'bigint', transformer: bigintTransformer })
  messageId: string;

  @ManyToOne(() => AiMessageEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_id' })
  message: AiMessageEntity;

  @Index()
  @Column({ name: 'user_id', type: 'bigint', transformer: bigintTransformer })
  userId: string;

  @Column({ name: 'session_id', type: 'bigint', transformer: bigintTransformer })
  sessionId: string;

  @Column({ type: 'varchar', length: 20 })
  status: 'completed' | 'failed';

  @Column({ type: 'double precision', nullable: true })
  score: number | null;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'text' })
  model: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
