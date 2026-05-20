import { BadRequestException, Injectable } from '@nestjs/common';
import { isImageKey } from '../r2/mime.util';
import { R2ObjectItem, R2Service } from '../r2/r2.service';
import {
  MAX_FILE_SIZE,
  MULTIPART_PART_SIZE,
  MULTIPART_THRESHOLD,
  PRESIGN_EXPIRES_SEC,
} from '../r2/upload.constants';

const IMAGE_DELETE_COOLDOWN_MS = 5 * 60 * 1000;

@Injectable()
export class AssetsService {
  private lastImageDeleteAt = 0;

  constructor(private readonly r2: R2Service) {}

  getUploadConfig() {
    return {
      multipartThreshold: MULTIPART_THRESHOLD,
      partSize: MULTIPART_PART_SIZE,
      maxFileSize: MAX_FILE_SIZE,
      presignExpiresIn: PRESIGN_EXPIRES_SEC,
      recommendedConcurrency: 4,
    };
  }

  buildKey(filename: string, prefix?: string): string {
    const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const base = prefix ? this.r2.normalizePrefix(prefix) : '';
    return `${base}${Date.now()}-${safe}`;
  }

  list(prefix?: string): Promise<R2ObjectItem[]> {
    return this.r2.list(prefix ?? '');
  }

  async listPaginated(
    prefix?: string,
    search?: string,
    page = 1,
    limit = 25,
  ) {
    const all = await this.r2.list(prefix ?? '');
    const q = search?.trim().toLowerCase();

    const filtered = q
      ? all.filter((item) => {
          const name = item.key
            .replace(prefix ?? '', '')
            .replace(/\/$/, '')
            .toLowerCase();
          return name.includes(q) || item.key.toLowerCase().includes(q);
        })
      : all;

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * limit;

    return {
      items: filtered.slice(start, start + limit),
      total,
      page: safePage,
      limit,
      totalPages,
      prefix: prefix ?? '',
    };
  }

  async getStats(prefix?: string) {
    const items = await this.r2.list(prefix ?? '');
    const files = items.filter((i) => !i.isFolder);
    const folders = items.filter((i) => i.isFolder);
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

    return {
      prefix: prefix ?? '',
      fileCount: files.length,
      folderCount: folders.length,
      totalBytes,
      itemCount: items.length,
    };
  }

  getBucketInfo() {
    return this.r2.getBucketInfo();
  }

  upload(
    file: Express.Multer.File,
    prefix?: string,
    customKey?: string,
  ): Promise<R2ObjectItem> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Empty file');
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new BadRequestException(`File exceeds ${MAX_FILE_SIZE} bytes limit`);
    }
    const key = customKey?.trim() || this.buildKey(file.originalname, prefix);
    return this.r2.upload(key, file.buffer, file.mimetype);
  }

  update(key: string, file: Express.Multer.File): Promise<R2ObjectItem> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Empty file');
    }
    return this.r2.update(key, file.buffer, file.mimetype);
  }

  delete(key: string, recursive?: boolean): Promise<void> {
    const normalized = key.replace(/^\/+/, '').replace(/\\/g, '/');

    if (recursive || normalized.endsWith('/')) {
      throw new BadRequestException('Folder delete allowed nahi hai');
    }

    if (isImageKey(normalized)) {
      const now = Date.now();
      const elapsed = now - this.lastImageDeleteAt;
      if (this.lastImageDeleteAt > 0 && elapsed < IMAGE_DELETE_COOLDOWN_MS) {
        const waitMin = Math.ceil((IMAGE_DELETE_COOLDOWN_MS - elapsed) / 60000);
        throw new BadRequestException(
          `Image delete: ${waitMin} min wait karo (har 5 min me sirf 1 image)`,
        );
      }
      this.lastImageDeleteAt = now;
    }

    return this.r2.delete(normalized, false);
  }

  createFolder(name: string, prefix?: string): Promise<R2ObjectItem> {
    const folderName = name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const base = prefix ? this.r2.normalizePrefix(prefix) : '';
    return this.r2.createFolder(`${base}${folderName}`);
  }

  presign(
    filename: string,
    prefix?: string,
    contentType?: string,
    expiresIn?: number,
    customKey?: string,
  ) {
    const key = customKey?.trim() || this.buildKey(filename, prefix);
    return this.r2.getPresignedUploadUrl(key, contentType, expiresIn);
  }

  initMultipart(
    filename: string,
    fileSize: number,
    prefix?: string,
    contentType?: string,
    customKey?: string,
  ) {
    if (fileSize > MAX_FILE_SIZE) {
      throw new BadRequestException(`File exceeds ${MAX_FILE_SIZE} bytes limit`);
    }
    const key = customKey?.trim() || this.buildKey(filename, prefix);
    const init = this.r2.initMultipartUpload(key, contentType);
    return init.then((result) => ({
      ...result,
      partCount: this.r2.calcPartCount(fileSize),
      publicUrl: this.r2.getPublicUrl(key),
      expiresIn: PRESIGN_EXPIRES_SEC,
    }));
  }

  presignParts(
    key: string,
    uploadId: string,
    partNumbers: number[],
    expiresIn?: number,
  ) {
    return this.r2.presignUploadParts(key, uploadId, partNumbers, expiresIn);
  }

  completeMultipart(
    key: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
    fileSize?: number,
  ) {
    if (!parts.length) {
      throw new BadRequestException('No parts provided');
    }
    return this.r2.completeMultipartUpload(key, uploadId, parts, fileSize);
  }

  abortMultipart(key: string, uploadId: string) {
    return this.r2.abortMultipartUpload(key, uploadId);
  }

  getPublicUrl(key: string): string {
    return this.r2.getPublicUrl(key);
  }

  presignDownload(key: string, expiresIn?: number) {
    return this.r2.getPresignedDownloadUrl(key, expiresIn);
  }
}