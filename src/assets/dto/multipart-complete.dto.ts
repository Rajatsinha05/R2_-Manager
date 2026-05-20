import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_FILE_SIZE } from '../../r2/upload.constants';

export class MultipartPartDto {
  @IsInt()
  @Min(1)
  @Max(10000)
  partNumber!: number;

  @IsString()
  etag!: string;
}

export class MultipartCompleteDto {
  @IsString()
  key!: string;

  @IsString()
  uploadId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => MultipartPartDto)
  parts!: MultipartPartDto[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_FILE_SIZE)
  fileSize?: number;
}
