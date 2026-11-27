import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateIf, ValidateNested, IsObject } from 'class-validator';

class RecallChannelsDto {
  @IsBoolean()
  vector: boolean;

  @IsBoolean()
  keyword: boolean;
}

export class RetrievalSettingsDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => RecallChannelsDto)
  channels?: RecallChannelsDto;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  deepSearch?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['off', 'manual', 'auto'])
  webMode?: 'off' | 'manual' | 'auto';

  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  topK?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  rerank?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  queryExpansion?: boolean;
}

export class RetrievalOptionsDto extends RetrievalSettingsDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  webSearch?: boolean;

  @IsOptional()
  @IsString()
  kbId?: string;
}

export class SearchDto extends RetrievalOptionsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  question: string;
}
