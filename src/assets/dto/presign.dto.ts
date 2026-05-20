import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class PresignDto {
  @IsString()
  filename!: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  prefix?: string;

  @IsString()
  @IsOptional()
  contentType?: string;

  @IsInt()
  @Min(60)
  @Max(86400)
  @IsOptional()
  expiresIn?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  fileSize?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  key?: string;
}
