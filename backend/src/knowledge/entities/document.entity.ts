import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';

/** 沿用原项目 init.sql 的 kh_document 字段；RAG 仅补充空间和访问范围。 */
@Entity('kh_document')
export class DocumentEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;

  @Column({ type: 'varchar' })
  title: string;

  @Column({ name: 'content_id', type: 'varchar', unique: true })
  contentId: string;

  @Column({ type: 'varchar', nullable: true })
  summary?: string | null;

  @Column({ name: 'category_id', type: 'bigint', nullable: true, transformer: bigintTransformer })
  categoryId?: string | null;

  @Column({ name: 'team_id', type: 'bigint', nullable: true, transformer: bigintTransformer })
  teamId?: string | null;

  @Column({ name: 'author_id', type: 'bigint', transformer: bigintTransformer })
  authorId: string;

  @Column({ name: 'cover_image', type: 'varchar', nullable: true })
  coverImage?: string | null;

  @Column({ type: 'varchar', nullable: true })
  tags?: string | null;

  @Column({ type: 'smallint', default: 0 })
  status: number;

  @Column({ type: 'varchar', nullable: true })
  remark?: string | null;

  @Column({ name: 'view_count', type: 'int', default: 0 })
  viewCount: number;

  @Column({ name: 'like_count', type: 'int', default: 0 })
  likeCount: number;

  @Column({ name: 'comment_count', type: 'int', default: 0 })
  commentCount: number;

  @Column({ name: 'favourite_count', type: 'int', default: 0 })
  favouriteCount: number;

  @Column({ name: 'word_count', type: 'int', default: 0 })
  wordCount: number;

  @Column({ name: 'publish_time', type: 'timestamp', nullable: true })
  publishTime?: Date | null;

  @Column({ name: 'is_public', type: 'boolean', default: false })
  isPublic: boolean;

  @Column({ name: 'space_id', type: 'varchar', length: 80, default: 'company' })
  spaceId: string;

  @Column({ name: 'access_roles', type: 'text', array: true, default: () => "'{}'" })
  accessRoles: string[];

  @Column({ name: 'file_type', type: 'varchar', length: 20, default: 'md' })
  fileType: string;

  @Column({ name: 'byte_size', type: 'int', default: 0 })
  byteSize: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @Column({ name: 'create_by', type: 'bigint', nullable: true, transformer: bigintTransformer })
  createBy?: string | null;

  @Column({ name: 'update_by', type: 'bigint', nullable: true, transformer: bigintTransformer })
  updateBy?: string | null;

  @Column({ type: 'boolean', default: false })
  deleted: boolean;
}
