import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SettingEntity } from './entities/setting.entity';

export interface WorkspaceSettings {
  strategy: 'hybrid' | 'semantic' | 'router' | 'multihop' | 'web';
  topK: number;
  rerank: boolean;
  queryExpansion: boolean;
  webEnabled: boolean;
  langsmithEnabled: boolean;
}

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  strategy: 'hybrid',
  topK: 5,
  rerank: true,
  queryExpansion: true,
  webEnabled: false,
  langsmithEnabled: false,
};

@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(SettingEntity)
    private readonly settingRepo: Repository<SettingEntity>,
  ) {}

  async get(): Promise<WorkspaceSettings> {
    const entries = await this.settingRepo.find();
    return {
      ...DEFAULT_SETTINGS,
      ...Object.fromEntries(entries.filter((entry) => Object.hasOwn(DEFAULT_SETTINGS, entry.key))
        .map((entry) => [entry.key, entry.value])),
    };
  }

  async save(settings: Partial<WorkspaceSettings>) {
    await this.settingRepo.manager.transaction(async (manager) => {
      for (const [key, value] of Object.entries(settings)) {
        await manager.getRepository(SettingEntity).save({ key, value });
      }
    });
    return this.get();
  }
}
