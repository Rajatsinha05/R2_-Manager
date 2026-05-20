import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_FILE_SIZE } from '../../r2/upload.constants';

export class MultipartInitDto {
  @IsString()
  @MaxLength(512)
  filename!: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  prefix?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  key?: string;

  @IsOptional()
  @IsString()
  contentType?: string;

  @IsInt()
  @Min(1)
  @Max(MAX_FILE_SIZE)
  fileSize!: number;
}
