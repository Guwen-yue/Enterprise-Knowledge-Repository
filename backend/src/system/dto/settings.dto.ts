import { IsBoolean, IsOptional } from 'class-validator';
import { RetrievalOptionsDto } from '../../rag/dto/search.dto';

export class SettingsDto extends RetrievalOptionsDto {
  @IsOptional() @IsBoolean()
  webEnabled?: boolean;
  @IsOptional() @IsBoolean()
  langsmithEnabled?: boolean;
}
