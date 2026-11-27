import { IsBoolean, ValidateIf } from 'class-validator';
import { RetrievalSettingsDto } from '../../rag/dto/search.dto';

export class SettingsDto extends RetrievalSettingsDto {
  @ValidateIf((_, value) => value !== undefined) @IsBoolean()
  langsmithEnabled?: boolean;
}
