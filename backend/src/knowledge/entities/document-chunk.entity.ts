import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';

export interface StoredEmbedding {
  model: string;
  vector: number[];
}

@Entity('kh_rag_chunk')
export class DocumentChunkEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;

  @Index()
  @Column({ name: 'document_id', type: 'bigint', transformer: bigintTransformer })
  documentId: string;

  @Column({ type: 'int' })
  position: number;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'jsonb', nullable: true })
  embedding: StoredEmbedding | null;

  @Column({ name: 'embedding_vector', type: 'vector', nullable: true, select: false })
  embeddingVector: number[] | null;

  @Column({ name: 'embedding_model', type: 'text', nullable: true })
  embeddingModel: string | null;
}
