import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class RetrievalOptionsDto {
  @IsOptional()
  @IsString()
  kbId?: string;

  @IsOptional()
  @IsIn(['hybrid', 'semantic', 'router', 'multihop', 'web'])
  strategy?: 'hybrid' | 'semantic' | 'router' | 'multihop' | 'web';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  topK?: number;

  @IsOptional()
  @IsBoolean()
  rerank?: boolean;

  @IsOptional()
  @IsBoolean()
  queryExpansion?: boolean;
}

export class SearchDto extends RetrievalOptionsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  question: string;
}
