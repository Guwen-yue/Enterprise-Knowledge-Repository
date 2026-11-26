import { ArrayNotEmpty, IsArray, IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateMemberDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9_.-]{3,50}$/)
  username: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name: string;

  @IsString()
  @MinLength(12)
  @MaxLength(200)
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  department?: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  roles: string[];
}

export class UpdateMemberDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  roles: string[];

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissions?: string[];
}

export class MemberPermissionsDto {
  @IsArray()
  @IsString({ each: true })
  permissions: string[];
}
