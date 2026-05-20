import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { MAX_FILE_SIZE } from '../r2/upload.constants';
import { AssetsService } from './assets.service';
import { CreateFolderDto } from './dto/create-folder.dto';
import { MultipartAbortDto } from './dto/multipart-abort.dto';
import { MultipartCompleteDto } from './dto/multipart-complete.dto';
import { MultipartInitDto } from './dto/multipart-init.dto';
import { MultipartPresignPartsDto } from './dto/multipart-presign-parts.dto';
import { ListQueryDto } from './dto/list-query.dto';
import { PresignDto } from './dto/presign.dto';

@Controller('api/assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get('upload-config')
  uploadConfig() {
    return this.assets.getUploadConfig();
  }

  @Get('info')
  bucketInfo() {
    return this.assets.getBucketInfo();
  }

  @Get('stats')
  stats(@Query('prefix') prefix?: string) {
    return this.assets.getStats(prefix);
  }

  @Get()
  list(@Query() query: ListQueryDto) {
    return this.assets.listPaginated(
      query.prefix,
      query.search,
      query.page,
      query.limit,
    );
  }

  @Get('url')
  getUrl(@Query('key') key: string) {
    if (!key?.trim()) {
      throw new BadRequestException('key is required');
    }
    return {
      key,
      publicUrl: this.assets.getPublicUrl(key),
    };
  }

  @Post('folders')
  createFolder(@Body() dto: CreateFolderDto) {
    return this.assets.createFolder(dto.name, dto.prefix);
  }

  @Post('presign')
  presign(@Body() dto: PresignDto) {
    return this.assets.presign(
      dto.filename,
      dto.prefix,
      dto.contentType,
      dto.expiresIn,
      dto.key,
    );
  }

  @Post('multipart/init')
  multipartInit(@Body() dto: MultipartInitDto) {
    return this.assets.initMultipart(
      dto.filename,
      dto.fileSize,
      dto.prefix,
      dto.contentType,
      dto.key,
    );
  }

  @Post('multipart/presign-parts')
  multipartPresignParts(@Body() dto: MultipartPresignPartsDto) {
    return this.assets.presignParts(
      dto.key,
      dto.uploadId,
      dto.partNumbers,
      dto.expiresIn,
    );
  }

  @Post('multipart/complete')
  multipartComplete(@Body() dto: MultipartCompleteDto) {
    return this.assets.completeMultipart(
      dto.key,
      dto.uploadId,
      dto.parts.map((p) => ({
        partNumber: p.partNumber,
        etag: p.etag,
      })),
      dto.fileSize,
    );
  }

  @Post('multipart/abort')
  async multipartAbort(@Body() dto: MultipartAbortDto) {
    await this.assets.abortMultipart(dto.key, dto.uploadId);
    return { aborted: true, key: dto.key };
  }

  @Get('presign-download')
  async presignDownload(
    @Query('key') key: string,
    @Query('expiresIn') expiresIn?: string,
  ) {
    if (!key?.trim()) {
      throw new BadRequestException('key is required');
    }
    const url = await this.assets.presignDownload(
      key,
      expiresIn ? Number(expiresIn) : undefined,
    );
    return { key, downloadUrl: url };
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_FILE_SIZE },
    }),
  )
  upload(
    @UploadedFile() file: Express.Multer.File,
    @Body('prefix') prefix?: string,
    @Body('key') key?: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }
    return this.assets.upload(file, prefix, key);
  }

  @Put('upload/*key')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_FILE_SIZE },
    }),
  )
  update(
    @Param('key') key: string[],
    @UploadedFile() file: Express.Multer.File,
  ) {
    const objectKey = key.join('/');
    if (!file) {
      throw new BadRequestException('No file provided');
    }
    return this.assets.update(objectKey, file);
  }

  @Delete('*key')
  async remove(
    @Param('key') key: string[],
    @Query('recursive') recursive?: string,
  ) {
    const objectKey = key.join('/');
    if (!objectKey) {
      throw new BadRequestException('key is required');
    }
    await this.assets.delete(objectKey, recursive === 'true');
    return { deleted: objectKey };
  }
}
