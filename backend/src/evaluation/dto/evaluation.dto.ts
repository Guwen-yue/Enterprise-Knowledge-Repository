import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

class ExampleDto {
  @IsString() @IsNotEmpty() @MaxLength(2000)
  question: string;
  @IsString() @IsNotEmpty() @MaxLength(10000)
  answer: string;
}
export class CreateDatasetDto {
  @IsString() @IsNotEmpty() @MaxLength(100)
  name: string;
  @IsOptional() @IsString() @MaxLength(1000)
  description?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200)
  @ValidateNested({ each: true }) @Type(() => ExampleDto)
  examples: ExampleDto[];
}
export class StartEvaluationDto {
  @IsString() @IsNotEmpty()
  datasetId: string;
  @IsIn(['local', 'llm'])
  mode: 'local' | 'llm';
  @IsIn(['hybrid', 'semantic', 'router', 'multihop', 'web'])
  strategy: 'hybrid' | 'semantic' | 'router' | 'multihop' | 'web';
}
