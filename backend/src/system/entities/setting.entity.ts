import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('kh_workspace_setting')
export class SettingEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 })
  key: string;

  @Column({ type: 'jsonb' })
  value: unknown;
}
