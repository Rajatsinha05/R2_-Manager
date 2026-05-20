import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { guessMime } from './mime.util';
import {
  MULTIPART_PART_SIZE,
  PRESIGN_EXPIRES_SEC,
  UPLOAD_QUEUE_SIZE,
} from './upload.constants';

export interface R2ObjectItem {
  key: string;
  size: number;
  lastModified?: Date;
  isFolder: boolean;
  contentType?: string;
  publicUrl: string;
}

@Injectable()
export class R2Service implements OnModuleInit {
  private client!: S3Client;
  private bucket!: string;
  private publicBase!: string;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    const endpoint = this.strip(this.config.getOrThrow('R2_ENDPOINT'));
    this.bucket = this.strip(this.config.getOrThrow('R2_BUCKET'));
    const accessKeyId = this.strip(this.config.getOrThrow('R2_ACCESS_KEY_ID'));
    const secretAccessKey = this.strip(
      this.config.getOrThrow('R2_SECRET_ACCESS_KEY'),
    );
    this.publicBase = this.strip(
      this.config.getOrThrow('R2_PUBLIC_URL'),
    ).replace(/\/$/, '');

    this.client = new S3Client({
      region: 'auto',
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  private strip(v: string): string {
    let s = String(v).trim();
    if (
      (s.startsWith('`') && s.endsWith('`')) ||
      (s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith("'") && s.endsWith("'"))
    ) {
      s = s.slice(1, -1);
    }
    return s.trim();
  }

  normalizeKey(key: string): string {
    return key.replace(/^\/+/, '').replace(/\\/g, '/');
  }

  normalizePrefix(prefix: string): string {
    const p = this.normalizeKey(prefix);
    if (!p) return '';
    return p.endsWith('/') ? p : `${p}/`;
  }

  getPublicUrl(key: string): string {
    const k = this.normalizeKey(key);
    return `${this.publicBase}/${encodeURI(k).replace(/%2F/g, '/')}`;
  }

  getBucketInfo() {
    return {
      bucket: this.bucket,
      publicUrl: this.publicBase,
    };
  }

  async upload(
    key: string,
    body: Buffer,
    contentType?: string,
  ): Promise<R2ObjectItem> {
    const normalized = this.normalizeKey(key);
    const type = contentType || guessMime(normalized);

    const uploader = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: normalized,
        Body: body,
        ContentType: type,
      },
      queueSize: UPLOAD_QUEUE_SIZE,
      partSize: MULTIPART_PART_SIZE,
      leavePartsOnError: false,
    });

    await uploader.done();

    return {
      key: normalized,
      size: body.length,
      isFolder: false,
      contentType: type,
      publicUrl: this.getPublicUrl(normalized),
    };
  }

  async createFolder(prefix: string): Promise<R2ObjectItem> {
    const folderKey = this.normalizePrefix(prefix);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: folderKey,
        Body: Buffer.alloc(0),
        ContentType: 'application/x-directory',
      }),
    );
    return {
      key: folderKey,
      size: 0,
      isFolder: true,
      publicUrl: this.getPublicUrl(folderKey),
    };
  }

  async list(prefix = ''): Promise<R2ObjectItem[]> {
    const normalized = this.normalizePrefix(prefix);
    const items: R2ObjectItem[] = [];
    let token: string | undefined;

    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: normalized || undefined,
          Delimiter: '/',
          ContinuationToken: token,
        }),
      );

      for (const cp of res.CommonPrefixes ?? []) {
        if (cp.Prefix) {
          items.push({
            key: cp.Prefix,
            size: 0,
            isFolder: true,
            publicUrl: this.getPublicUrl(cp.Prefix),
          });
        }
      }

      for (const obj of res.Contents ?? []) {
        if (!obj.Key || obj.Key === normalized) continue;
        if (obj.Key.endsWith('/') && (obj.Size ?? 0) === 0) {
          items.push({
            key: obj.Key,
            size: 0,
            lastModified: obj.LastModified,
            isFolder: true,
            publicUrl: this.getPublicUrl(obj.Key),
          });
          continue;
        }
        items.push({
          key: obj.Key,
          size: obj.Size ?? 0,
          lastModified: obj.LastModified,
          isFolder: false,
          contentType: guessMime(obj.Key),
          publicUrl: this.getPublicUrl(obj.Key),
        });
      }

      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);

    items.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.key.localeCompare(b.key);
    });

    return items;
  }

  async delete(key: string, recursive = false): Promise<void> {
    const normalized = this.normalizeKey(key);
    const isFolder = normalized.endsWith('/');

    if (isFolder && recursive) {
      const prefix = this.normalizePrefix(normalized);
      const toDelete: string[] = [];
      let token: string | undefined;

      do {
        const res = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: prefix,
            ContinuationToken: token,
          }),
        );
        for (const obj of res.Contents ?? []) {
          if (obj.Key) toDelete.push(obj.Key);
        }
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);

      for (let i = 0; i < toDelete.length; i += 1000) {
        const chunk = toDelete.slice(i, i + 1000);
        if (chunk.length === 0) continue;
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: chunk.map((k) => ({ Key: k })) },
          }),
        );
      }
      return;
    }

    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: normalized }),
    );
  }

  async update(
    key: string,
    body: Buffer,
    contentType?: string,
  ): Promise<R2ObjectItem> {
    return this.upload(key, body, contentType);
  }

  async copy(sourceKey: string, destKey: string): Promise<R2ObjectItem> {
    const src = this.normalizeKey(sourceKey);
    const dest = this.normalizeKey(destKey);

    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: `${this.bucket}/${src}`,
        Key: dest,
        MetadataDirective: 'COPY',
      }),
    );

    return {
      key: dest,
      size: 0,
      isFolder: false,
      contentType: guessMime(dest),
      publicUrl: this.getPublicUrl(dest),
    };
  }

  async getPresignedUploadUrl(
    key: string,
    contentType?: string,
    expiresIn = 3600,
  ): Promise<{ uploadUrl: string; key: string; publicUrl: string; contentType: string }> {
    const normalized = this.normalizeKey(key);
    const type = contentType || guessMime(normalized);

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: normalized,
      ContentType: type,
    });

    const uploadUrl = await getSignedUrl(this.client, command, { expiresIn });

    return {
      uploadUrl,
      key: normalized,
      publicUrl: this.getPublicUrl(normalized),
      contentType: type,
    };
  }

  async getPresignedDownloadUrl(key: string, expiresIn = 3600): Promise<string> {
    const normalized = this.normalizeKey(key);
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: normalized,
    });
    return getSignedUrl(this.client, command, { expiresIn });
  }

  calcPartCount(fileSize: number): number {
    return Math.max(1, Math.ceil(fileSize / MULTIPART_PART_SIZE));
  }

  async initMultipartUpload(
    key: string,
    contentType?: string,
  ): Promise<{ uploadId: string; key: string; contentType: string; partSize: number; partCount: number }> {
    const normalized = this.normalizeKey(key);
    const type = contentType || guessMime(normalized);

    const res = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: normalized,
        ContentType: type,
      }),
    );

    if (!res.UploadId) {
      throw new Error('Failed to start multipart upload');
    }

    return {
      uploadId: res.UploadId,
      key: normalized,
      contentType: type,
      partSize: MULTIPART_PART_SIZE,
      partCount: 0,
    };
  }

  async presignUploadParts(
    key: string,
    uploadId: string,
    partNumbers: number[],
    expiresIn = PRESIGN_EXPIRES_SEC,
  ): Promise<{ partNumber: number; uploadUrl: string }[]> {
    const normalized = this.normalizeKey(key);

    return Promise.all(
      partNumbers.map(async (partNumber) => {
        const command = new UploadPartCommand({
          Bucket: this.bucket,
          Key: normalized,
          UploadId: uploadId,
          PartNumber: partNumber,
        });
        const uploadUrl = await getSignedUrl(this.client, command, { expiresIn });
        return { partNumber, uploadUrl };
      }),
    );
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
    fileSize?: number,
  ): Promise<R2ObjectItem> {
    const normalized = this.normalizeKey(key);

    const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);

    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: normalized,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: sorted.map((p) => ({
            PartNumber: p.partNumber,
            ETag: p.etag,
          })),
        },
      }),
    );

    return {
      key: normalized,
      size: fileSize ?? 0,
      isFolder: false,
      contentType: guessMime(normalized),
      publicUrl: this.getPublicUrl(normalized),
    };
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    const normalized = this.normalizeKey(key);
    await this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: normalized,
        UploadId: uploadId,
      }),
    );
  }
}
