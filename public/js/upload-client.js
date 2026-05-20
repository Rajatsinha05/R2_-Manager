/**
 * R2 upload — server upload (reliable) + presigned fallback with XHR progress.
 */
(function (global) {
  const API = '/api/assets';

  let configCache = null;

  function isNetworkError(err) {
    const msg = (err && err.message) || '';
    return (
      err instanceof TypeError ||
      /failed to fetch|network error|load failed|cors/i.test(msg)
    );
  }

  async function getConfig() {
    if (configCache) return configCache;
    const res = await fetch(API + '/upload-config');
    if (!res.ok) throw new Error('Upload config load failed');
    configCache = await res.json();
    return configCache;
  }

  async function parseError(res) {
    try {
      const data = await res.json();
      const msg = data.message;
      if (Array.isArray(msg)) return msg.join(', ');
      if (typeof msg === 'string') return msg;
      return data.error || res.statusText;
    } catch {
      return res.statusText || 'Request failed';
    }
  }

  async function fetchJson(url, options) {
    let res;
    try {
      res = await fetch(url, options);
    } catch (e) {
      throw new Error(
        isNetworkError(e)
          ? 'Server se connect nahi ho paya. App chal rahi hai?'
          : e.message || 'Network error',
      );
    }
    if (!res.ok) throw new Error(await parseError(res));
    return res.json();
  }

  function xhrUpload(method, url, body, headers, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url);

      if (headers) {
        Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
      }

      if (onProgress && xhr.upload) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(e.loaded, e.total);
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const ct = xhr.getResponseHeader('Content-Type') || '';
          if (ct.includes('application/json') && xhr.responseText) {
            try {
              resolve(JSON.parse(xhr.responseText));
              return;
            } catch (_) {}
          }
          resolve({
            ok: true,
            etag: (xhr.getResponseHeader('ETag') || '').replace(/"/g, ''),
          });
        } else {
          reject(new Error('Upload failed (HTTP ' + xhr.status + ')'));
        }
      };

      xhr.onerror = () =>
        reject(
          new Error(
            'R2 tak upload fail (CORS). Server upload try ho raha hai…',
          ),
        );
      xhr.onabort = () => reject(new Error('Upload cancelled'));

      xhr.send(body);
    });
  }

  async function retry(fn, retries = 2, delayMs = 400) {
    let lastErr;
    for (let i = 0; i <= retries; i++) {
      try {
        return await fn();
      } catch (e) {
        lastErr = e;
        if (i < retries) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
      }
    }
    throw lastErr;
  }

  function runPool(items, concurrency, worker) {
    const results = new Array(items.length);
    let index = 0;

    async function next() {
      const i = index++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
      await next();
    }

    const workers = Array.from(
      { length: Math.min(concurrency, items.length) },
      () => next(),
    );
    return Promise.all(workers).then(() => results);
  }

  function sliceParts(file, partSize) {
    const parts = [];
    let offset = 0;
    let partNumber = 1;
    while (offset < file.size) {
      const end = Math.min(offset + partSize, file.size);
      parts.push({ partNumber, blob: file.slice(offset, end) });
      offset = end;
      partNumber++;
    }
    return parts;
  }

  async function uploadPresignedPut(file, prefix, onProgress) {
    const data = await fetchJson(API + '/presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: file.name,
        prefix: prefix || undefined,
        contentType: file.type || undefined,
        fileSize: file.size,
      }),
    });

    await retry(() =>
      xhrUpload(
        'PUT',
        data.uploadUrl,
        file,
        { 'Content-Type': data.contentType },
        onProgress,
      ),
    );

    return data;
  }

  async function uploadMultipartPresigned(file, prefix, onProgress) {
    const cfg = await getConfig();
    const partSize = cfg.partSize;
    const concurrency = cfg.recommendedConcurrency || 4;

    const init = await fetchJson(API + '/multipart/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: file.name,
        fileSize: file.size,
        prefix: prefix || undefined,
        contentType: file.type || undefined,
      }),
    });

    const slices = sliceParts(file, partSize);
    const uploadedParts = [];
    let bytesDone = 0;

    const report = () => onProgress && onProgress(bytesDone, file.size);

    const batchSize = 20;
    for (let b = 0; b < slices.length; b += batchSize) {
      const batch = slices.slice(b, b + batchSize);
      const presigned = await fetchJson(API + '/multipart/presign-parts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: init.key,
          uploadId: init.uploadId,
          partNumbers: batch.map((s) => s.partNumber),
        }),
      });

      const urlByPart = Object.fromEntries(
        presigned.map((p) => [p.partNumber, p.uploadUrl]),
      );

      await runPool(batch, concurrency, async (slice) => {
        const res = await retry(() =>
          xhrUpload('PUT', urlByPart[slice.partNumber], slice.blob, {}, null),
        );
        uploadedParts.push({
          partNumber: slice.partNumber,
          etag: res.etag || '',
        });
        bytesDone += slice.blob.size;
        report();
      });
    }

    uploadedParts.sort((a, b) => a.partNumber - b.partNumber);

    const result = await fetchJson(API + '/multipart/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: init.key,
        uploadId: init.uploadId,
        parts: uploadedParts,
        fileSize: file.size,
      }),
    });

    return { ...init, ...result };
  }

  async function uploadViaServer(file, prefix, onProgress) {
    const fd = new FormData();
    fd.append('file', file);
    if (prefix) fd.append('prefix', prefix);

    return xhrUpload('POST', API + '/upload', fd, null, onProgress);
  }

  /**
   * Server upload first (no CORS). Presigned only if you enable direct mode later.
   */
  async function uploadFile(file, opts = {}) {
    const { prefix, onProgress } = opts;

    try {
      return await uploadViaServer(file, prefix, onProgress);
    } catch (serverErr) {
      if (!isNetworkError(serverErr)) throw serverErr;
    }

    try {
      const cfg = await getConfig();
      if (file.size >= cfg.multipartThreshold) {
        return await uploadMultipartPresigned(file, prefix, onProgress);
      }
      return await uploadPresignedPut(file, prefix, onProgress);
    } catch (directErr) {
      if (isNetworkError(directErr)) {
        throw new Error(
          'Upload fail: server aur R2 dono reachable nahi. Internet / CORS check karo.',
        );
      }
      throw directErr;
    }
  }

  global.R2Upload = {
    API,
    getConfig,
    uploadFile,
    uploadViaServer,
    formatSize(bytes) {
      if (!bytes) return '0 B';
      const u = ['B', 'KB', 'MB', 'GB', 'TB'];
      let i = 0;
      let n = bytes;
      while (n >= 1024 && i < u.length - 1) {
        n /= 1024;
        i++;
      }
      return (i === 0 ? n : n.toFixed(1)) + ' ' + u[i];
    },
  };
})(window);
