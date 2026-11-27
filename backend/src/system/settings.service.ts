import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SettingEntity } from './entities/setting.entity';

export interface WorkspaceSettings {
  topK: number;
  rerank: boolean;
  queryExpansion: boolean;
  channels: { vector: boolean; keyword: boolean };
  deepSearch: boolean;
  webMode: 'off' | 'manual' | 'auto';
  langsmithEnabled: boolean;
}

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  topK: 5,
  rerank: true,
  queryExpansion: true,
  channels: { vector: true, keyword: true },
  deepSearch: false,
  webMode: 'off',
  langsmithEnabled: false,
};

export function requireRecallChannel(channels: WorkspaceSettings['channels']) {
  if (!channels.vector && !channels.keyword) throw new BadRequestException('至少启用一路召回通道');
}

@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(SettingEntity)
    private readonly settingRepo: Repository<SettingEntity>,
  ) {}

  async get(): Promise<WorkspaceSettings> {
    const entries = await this.settingRepo.find();
    const { strategy, webEnabled, ...stored } = Object.fromEntries(entries.map(({ key, value }) => [key, value]));
    return {
      ...DEFAULT_SETTINGS,
      channels: { ...DEFAULT_SETTINGS.channels, keyword: strategy !== 'semantic' },
      deepSearch: strategy === 'multihop',
      webMode: webEnabled === true ? 'auto' : 'off',
      ...Object.fromEntries(Object.entries(stored).filter(([key]) => Object.hasOwn(DEFAULT_SETTINGS, key))),
    };
  }

  async save(settings: Partial<WorkspaceSettings>) {
    if (settings.channels) requireRecallChannel(settings.channels);
    await this.settingRepo.manager.transaction(async (manager) => {
      for (const [key, value] of Object.entries(settings)) {
        if (value !== undefined && Object.hasOwn(DEFAULT_SETTINGS, key)) {
          await manager.getRepository(SettingEntity).save({ key, value });
        }
      }
    });
    return this.get();
  }
}
