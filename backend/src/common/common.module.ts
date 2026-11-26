import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IdService } from './id.service';
import { SettingEntity } from '../system/entities/setting.entity';
import { AuditEntity } from '../system/entities/audit.entity';
import { SettingsService } from '../system/settings.service';
import { AuditService } from '../system/audit.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([SettingEntity, AuditEntity])],
  providers: [IdService, SettingsService, AuditService],
  exports: [IdService, SettingsService, AuditService],
})
export class CommonModule {}
