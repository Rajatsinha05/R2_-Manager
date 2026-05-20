import { IsString } from 'class-validator';

export class MultipartAbortDto {
  @IsString()
  key!: string;

  @IsString()
  uploadId!: string;
}
