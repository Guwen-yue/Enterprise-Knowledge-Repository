import { ArrayNotEmpty, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateDocumentDto {
  @IsString()
  @MaxLength(160)
  title: string;

  @IsString()
  @MaxLength(500000)
  content: string;

  @IsString()
  kbId: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  roles: string[];

  @IsOptional()
  @IsString()
  teamId?: string;
}

export class UpdateDocumentDto {
  @IsString()
  @MaxLength(160)
  title: string;

  @IsString()
  @MaxLength(500000)
  content: string;
}

export class DocumentAccessDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  roles: string[];
}

export class CreateSpaceDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}
