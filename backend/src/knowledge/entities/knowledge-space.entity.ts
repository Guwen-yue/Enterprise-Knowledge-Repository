import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('kh_knowledge_space')
export class KnowledgeSpaceEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 })
  id: string;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'varchar', length: 300, default: '' })
  description: string;

  @Column({ type: 'varchar', length: 20, default: '#397d65' })
  color: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
