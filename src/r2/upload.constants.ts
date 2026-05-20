/** S3 minimum part size (except last part) */
export const MULTIPART_PART_SIZE = 5 * 1024 * 1024;

/** Use multipart when file >= this size */
export const MULTIPART_THRESHOLD = 8 * 1024 * 1024;

export const UPLOAD_QUEUE_SIZE = 4;

export const PRESIGN_EXPIRES_SEC = 3600;

export const MAX_FILE_SIZE = 5 * 1024 * 1024 * 1024; // 5GB
