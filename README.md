# R2 Asset Manager (NestJS)

Cloudflare R2 पर fast upload (presigned + parallel multipart) और asset management.

## Setup

```bash
pnpm install
pnpm run start:dev
```

- **Dashboard:** http://localhost:5500  
- **Fast upload page:** http://localhost:5500/upload.html  

## Upload strategies

| Mode | When | How |
|------|------|-----|
| **Auto** | Default | &lt;8MB → presigned PUT; ≥8MB → multipart (5MB parts, 4 parallel) |
| **Multipart** | Large video/files | Browser → presigned parts → R2 (server memory नहीं) |
| **Presigned** | Small/medium | Single presigned PUT |
| **Server** | CORS नहीं है | Nest → `@aws-sdk/lib-storage` multipart |

## API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/assets/upload-config` | Thresholds, part size, concurrency |
| GET | `/api/assets?prefix=` | List |
| POST | `/api/assets/upload` | Multipart form (server, lib-storage) |
| POST | `/api/assets/presign` | Single PUT presign |
| POST | `/api/assets/multipart/init` | Start multipart |
| POST | `/api/assets/multipart/presign-parts` | Part URLs (batch) |
| POST | `/api/assets/multipart/complete` | Finish upload |
| POST | `/api/assets/multipart/abort` | Cancel upload |
| POST | `/api/assets/folders` | Create folder |
| DELETE | `/api/assets/*key?recursive=true` | Delete |

Public URL: `{R2_PUBLIC_URL}/{key}`

## R2 CORS (presigned / multipart browser upload)

```json
[
  {
    "AllowedOrigins": ["http://localhost:5500"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

`ExposeHeaders: ETag` multipart complete के लिए ज़रूरी है।
