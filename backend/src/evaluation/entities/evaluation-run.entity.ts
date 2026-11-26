import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';
import type { RetrievedSource } from '../../rag/rag.types';

export type Scores = Record<'groundedness' | 'helpfulness' | 'relevance', { score: number; reason: string }>;
export interface EvaluationResult {
  question: string; reference: string; answer: string; sources: RetrievedSource[];
  scores: Scores; latencyMs: number; warnings?: string[]; restricted?: boolean;
}
@Entity('kh_evaluation_run')
export class EvaluationRunEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;
  @Column({ name: 'user_id', type: 'bigint', transformer: bigintTransformer })
  userId: string;
  @Column({ name: 'dataset_id', type: 'bigint', transformer: bigintTransformer })
  datasetId: string;
  @Column({ type: 'varchar', length: 20 })
  status: 'running' | 'completed' | 'failed';
  @Column({ type: 'varchar', length: 10 })
  mode: 'local' | 'llm';
  @Column({ type: 'varchar', length: 20 })
  strategy: 'hybrid' | 'semantic' | 'router' | 'multihop' | 'web';
  @Column({ type: 'text', nullable: true })
  error: string | null;
  @Column({ name: 'langsmith_url', type: 'text', nullable: true })
  langsmithUrl: string | null;
  @Column({ type: 'jsonb', default: [] })
  results: EvaluationResult[];
  @Column({ type: 'jsonb', default: {} })
  summary: Record<string, number>;
  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
  @Column({ name: 'finished_at', type: 'timestamp', nullable: true })
  finishedAt: Date | null;
}
