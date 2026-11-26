import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index
} from 'typeorm';
import { bigintTransformer } from '../../common/transformers/bigint.transformer';

@Entity('kh_user')
@Index('uk_kh_user_username', ['username'], { unique: true, where: 'deleted = false' })
export class UserEntity {
  @PrimaryColumn({ type: 'bigint', transformer: bigintTransformer })
  id: string;

  @Column({ type: 'varchar', length: 50})
  username: string;

  @Column({ type: 'varchar', length: 255 })
  password: string;

  @Column({ type: 'varchar',  length: 100, nullable: true})
  email?: string | null;

  @Column({ type: 'varchar', name: 'real_name', length: 50, nullable: true})
  realName?: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true})
  avatar?: string | null;
  @Column({ type: 'varchar', length: 80, nullable: true })
  department?: string | null;
  // 0 表示未验证， 1表示验证
  @Column({ type: 'smallint', name: 'email_verified', default: 0 })
  emailVerified: number;
  // 0 禁用 1 启动
  @Column({ type: 'smallint', default: 1})
  status: number;

  @Column({ name: 'last_login_at', type: 'timestamp', nullable: true })
  lastLoginAt?: Date | null;

  @CreateDateColumn({ name: 'created_at'})
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at'})
  updatedAt: Date;

  @Column({ type: 'boolean', default: false })
  deleted: boolean;
}
