(function () {
  const API = '/api/assets';

  const state = {
    route: 'assets',
    prefix: '',
    search: '',
    page: 1,
    limit: 25,
    list: null,
    stats: null,
    bucket: null,
    uploading: false,
  };

  let searchTimer;

  const IMAGE_DELETE_COOLDOWN_MS = 5 * 60 * 1000;
  const LS_LAST_IMAGE_DELETE = 'r2_last_image_delete_at';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function toast(msg, ok = true) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.className =
      'fixed bottom-6 right-6 z-[100] px-5 py-3 rounded-xl text-body-sm font-semibold shadow-lg border ' +
      (ok
        ? 'bg-secondary-container text-on-secondary-container border-secondary/30'
        : 'bg-error/10 text-error border-error/30');
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  async function api(path, options) {
    const res = await fetch(API + path, options);
    if (!res.ok) {
      let msg = res.statusText;
      try {
        const err = await res.json();
        msg = Array.isArray(err.message) ? err.message.join(', ') : err.message || msg;
      } catch (_) {}
      throw new Error(msg);
    }
    return res.json();
  }

  function formatSize(bytes) {
    if (!bytes) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let n = bytes;
    while (n >= 1024 && i < u.length - 1) {
      n /= 1024;
      i++;
    }
    return n.toFixed(i > 0 ? 1 : 0) + ' ' + u[i];
  }

  function displayName(key, prefix) {
    const rel = key.replace(prefix || '', '').replace(/\/$/, '');
    return rel || key.replace(/\/$/, '') || key;
  }

  function extLabel(key) {
    if (key.endsWith('/')) return 'FOLDER';
    const ext = key.split('.').pop()?.toUpperCase();
    return ext && ext.length <= 6 ? ext : 'FILE';
  }

  function fileIcon(item) {
    if (item.isFolder) return 'folder';
    const k = item.key.toLowerCase();
    if (/\.(png|jpe?g|gif|webp|svg|avif)$/.test(k)) return 'image';
    if (/\.(mp4|webm|mov)$/.test(k)) return 'movie';
    if (/\.(mp3|wav|ogg|m4a)$/.test(k)) return 'audio_file';
    if (/\.pdf$/.test(k)) return 'description';
    return 'insert_drive_file';
  }

  function truncateUrl(url, max = 28) {
    if (!url || url.length <= max) return url;
    return url.slice(0, max - 3) + '...';
  }

  function isImageKey(key) {
    return /\.(png|jpe?g|gif|webp|svg|avif|bmp|heic|ico)$/i.test(key);
  }

  function imageDeleteCooldownRemaining() {
    const last = Number(localStorage.getItem(LS_LAST_IMAGE_DELETE) || 0);
    if (!last) return 0;
    return Math.max(0, IMAGE_DELETE_COOLDOWN_MS - (Date.now() - last));
  }

  function formatWait(ms) {
    const min = Math.ceil(ms / 60000);
    return min <= 1 ? '1 minute' : min + ' minutes';
  }

  function setRoute(route) {
    state.route = route;
    location.hash = route;
    $$('[data-page]').forEach((el) => {
      el.classList.toggle('hidden', el.dataset.page !== route);
    });
    $$('[data-nav]').forEach((el) => {
      const active = el.dataset.nav === route;
      el.classList.toggle('text-secondary', active);
      el.classList.toggle('font-bold', active);
      el.classList.toggle('border-r-4', active);
      el.classList.toggle('border-secondary', active);
      el.classList.toggle('bg-secondary-container/30', active);
      el.classList.toggle('text-on-surface-variant', !active);
    });
    if (route === 'dashboard') loadDashboard();
    if (route === 'assets') loadAssets();
    if (route === 'settings') loadSettings();
  }

  function renderBreadcrumb() {
    const el = $('#breadcrumb');
    if (!el) return;
    const parts = state.prefix ? state.prefix.replace(/\/$/, '').split('/') : [];
    let html =
      '<button type="button" class="hover:text-secondary" data-crumb="">root</button>';
    let path = '';
    parts.forEach((p) => {
      path += p + '/';
      const pCopy = path;
      html +=
        '<span class="material-symbols-outlined text-[16px]">chevron_right</span>' +
        `<button type="button" class="hover:text-secondary font-semibold" data-crumb="${pCopy}">${p}</button>`;
    });
    el.innerHTML = html;
    $$('[data-crumb]', el).forEach((btn) => {
      btn.onclick = () => {
        state.prefix = btn.dataset.crumb || '';
        state.page = 1;
        $('#uploadPrefix') && ($('#uploadPrefix').value = state.prefix);
        loadAssets();
      };
    });
    const title = $('#pageTitle');
    if (title) {
      title.textContent =
        state.route === 'dashboard'
          ? 'Dashboard'
          : state.route === 'settings'
            ? 'Settings'
            : 'Assets';
    }
    const sub = $('#breadcrumbPath');
    if (sub && state.route === 'assets') {
      sub.textContent = state.prefix || 'root';
    }
  }

  async function loadBucketInfo() {
    if (state.bucket) return state.bucket;
    state.bucket = await api('/info');
    return state.bucket;
  }

  async function loadAssets() {
    const params = new URLSearchParams({
      page: String(state.page),
      limit: String(state.limit),
    });
    if (state.prefix) params.set('prefix', state.prefix);
    if (state.search) params.set('search', state.search);

    const [data, stats] = await Promise.all([
      api('?' + params.toString()),
      api('/stats?' + (state.prefix ? 'prefix=' + encodeURIComponent(state.prefix) : '')),
    ]);

    state.list = data;
    state.stats = stats;
    renderBreadcrumb();
    renderAssetsTable();
    renderAssetsStats();
    renderPagination();
  }

  async function loadDashboard() {
    const [stats, list, bucket] = await Promise.all([
      api('/stats'),
      api('?limit=5&page=1'),
      loadBucketInfo(),
    ]);

    $('#dashFiles') && ($('#dashFiles').textContent = String(stats.fileCount));
    $('#dashFolders') && ($('#dashFolders').textContent = String(stats.folderCount));
    $('#dashStorage') && ($('#dashStorage').textContent = formatSize(stats.totalBytes));
    $('#dashBucket') && ($('#dashBucket').textContent = bucket.bucket);

    const tbody = $('#dashRecent');
    if (!tbody) return;
    if (!list.items?.length) {
      tbody.innerHTML =
        '<tr><td colspan="3" class="px-gutter py-6 text-on-surface-variant text-center">No files yet</td></tr>';
      return;
    }
    tbody.innerHTML = list.items
      .map((item) => {
        const name = displayName(item.key, '');
        return `<tr class="hover:bg-surface-container">
          <td class="px-gutter py-3 flex items-center gap-2">
            <span class="material-symbols-outlined text-on-surface-variant text-[20px]">${fileIcon(item)}</span>
            <span class="font-body-sm">${name}</span>
          </td>
          <td class="px-4 py-3 text-body-sm text-on-surface-variant">${item.isFolder ? '—' : formatSize(item.size)}</td>
          <td class="px-4 py-3 text-body-sm text-on-surface-variant">${extLabel(item.key)}</td>
        </tr>`;
      })
      .join('');
  }

  async function loadSettings() {
    const bucket = await loadBucketInfo();
    $('#setBucket') && ($('#setBucket').textContent = bucket.bucket);
    $('#setPublicUrl') && ($('#setPublicUrl').textContent = bucket.publicUrl);
    $('#setPublicLink') && ($('#setPublicLink').href = bucket.publicUrl);
  }

  function renderAssetsStats() {
    const s = state.stats;
    if (!s) return;
    $('#statFiles') && ($('#statFiles').textContent = String(s.fileCount));
    $('#statFolders') && ($('#statFolders').textContent = String(s.folderCount));
    $('#statStorage') && ($('#statStorage').textContent = formatSize(s.totalBytes));
  }

  function renderPagination() {
    const d = state.list;
    if (!d) return;
    const from = d.total === 0 ? 0 : (d.page - 1) * d.limit + 1;
    const to = Math.min(d.page * d.limit, d.total);
    const info = $('#paginationInfo');
    if (info) {
      info.textContent = `Showing ${from}-${to} of ${d.total} assets`;
    }
    const prev = $('#btnPrev');
    const next = $('#btnNext');
    if (prev) prev.disabled = d.page <= 1;
    if (next) next.disabled = d.page >= d.totalPages;
    const sel = $('#limitSelect');
    if (sel) sel.value = String(state.limit);
  }

  function renderAssetsTable() {
    const tbody = $('#assetsTableBody');
    if (!tbody || !state.list) return;

    const items = state.list.items;
    if (!items.length) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="px-gutter py-12 text-center text-on-surface-variant">No assets in this folder</td></tr>';
      return;
    }

    tbody.innerHTML = items
      .map((item) => {
        const name = displayName(item.key, state.prefix);
        const fill = item.isFolder ? "style=\"font-variation-settings:'FILL' 1\"" : '';
        const esc = (s) =>
          s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

        if (item.isFolder) {
          return `<tr class="hover:bg-surface-container transition-colors h-16">
            <td class="px-gutter py-2">
              <button type="button" class="flex items-center gap-3 text-left w-full" data-open="${esc(item.key)}">
                <span class="material-symbols-outlined text-secondary" ${fill}>folder</span>
                <span class="font-body-lg font-semibold">${esc(name)}/</span>
              </button>
            </td>
            <td class="px-4 py-2"><span class="px-3 py-1 bg-surface-container-high text-on-surface-variant rounded-full text-[12px] font-bold">FOLDER</span></td>
            <td class="px-4 py-2 text-on-surface-variant text-body-sm">—</td>
            <td class="px-4 py-2 text-body-sm text-outline-variant">—</td>
            <td class="px-gutter py-2 text-right text-on-surface-variant text-body-sm">—</td>
          </tr>`;
        }

        const url = item.publicUrl;
        return `<tr class="hover:bg-surface-container transition-colors h-16 group">
          <td class="px-gutter py-2">
            <div class="flex items-center gap-3">
              <span class="material-symbols-outlined text-on-surface-variant">${fileIcon(item)}</span>
              <span class="font-body-lg">${esc(name)}</span>
            </div>
          </td>
          <td class="px-4 py-2"><span class="px-3 py-1 bg-secondary-container text-on-secondary-container rounded-full text-[12px] font-bold">${extLabel(item.key)}</span></td>
          <td class="px-4 py-2 text-on-surface-variant text-body-sm">${formatSize(item.size)}</td>
          <td class="px-4 py-2">
            <a href="${esc(url)}" target="_blank" rel="noopener" class="flex items-center gap-1 text-secondary hover:underline font-mono-code text-body-sm" title="${esc(url)}">
              ${truncateUrl(url)}<span class="material-symbols-outlined text-[14px]">open_in_new</span>
            </a>
          </td>
          <td class="px-gutter py-2 text-right">
            <div class="flex items-center justify-end gap-1">
              <button type="button" class="p-2 hover:bg-white rounded-full hover:text-secondary" data-replace="${esc(item.key)}" title="Replace"><span class="material-symbols-outlined text-[20px]">sync</span></button>
              ${isImageKey(item.key)
                ? `<button type="button" class="p-2 hover:bg-white rounded-full hover:text-error" data-del="${esc(item.key)}" data-image="1" title="Delete (5 min cooldown)"><span class="material-symbols-outlined text-[20px]">delete</span></button>`
                : `<button type="button" class="p-2 hover:bg-white rounded-full hover:text-error" data-del="${esc(item.key)}" title="Delete"><span class="material-symbols-outlined text-[20px]">delete</span></button>`}
            </div>
          </td>
        </tr>`;
      })
      .join('');

    tbody.querySelectorAll('[data-open]').forEach((btn) => {
      btn.onclick = () => {
        state.prefix = btn.dataset.open;
        state.page = 1;
        $('#uploadPrefix') && ($('#uploadPrefix').value = state.prefix);
        loadAssets();
      };
    });
    tbody.querySelectorAll('[data-replace]').forEach((btn) => {
      btn.onclick = () => replaceFile(btn.dataset.replace);
    });
    tbody.querySelectorAll('[data-del]').forEach((btn) => {
      btn.onclick = () => deleteItem(btn.dataset.del, btn.dataset.image === '1');
    });
  }

  async function deleteItem(key, isImage) {
    if (isImage) {
      const remaining = imageDeleteCooldownRemaining();
      if (remaining > 0) {
        return toast(
          'Image delete: ' + formatWait(remaining) + ' wait karo (5 min me 1)',
          false,
        );
      }
    }

    if (!confirm('Delete ' + key + '?')) return;

    try {
      const url =
        API + '/' + key.split('/').map(encodeURIComponent).join('/');
      const res = await fetch(url, { method: 'DELETE' });
      if (!res.ok) {
        let msg = 'Delete failed';
        try {
          const err = await res.json();
          msg = Array.isArray(err.message) ? err.message.join(', ') : err.message || msg;
        } catch (_) {}
        throw new Error(msg);
      }
      if (isImage) {
        localStorage.setItem(LS_LAST_IMAGE_DELETE, String(Date.now()));
      }
      toast('Deleted');
      loadAssets();
    } catch (e) {
      toast(e.message, false);
    }
  }

  function replaceFile(key) {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      try {
        const res = await fetch(
          API + '/upload/' + key.split('/').map(encodeURIComponent).join('/'),
          { method: 'PUT', body: fd },
        );
        if (!res.ok) throw new Error('Replace failed');
        toast('File updated');
        loadAssets();
      } catch (e) {
        toast(e.message, false);
      }
    };
    input.click();
  }

  async function createFolder() {
    const name = $('#folderName')?.value?.trim();
    if (!name) return toast('Folder name required', false);
    try {
      await api('/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, prefix: state.prefix || undefined }),
      });
      $('#folderName').value = '';
      toast('Folder created');
      loadAssets();
    } catch (e) {
      toast(e.message, false);
    }
  }

  function setProgress(loaded, total, fileName) {
    const pct = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    const fmt = window.R2Upload?.formatSize || ((b) => b + ' B');
    const bytesText = fmt(loaded) + ' / ' + fmt(total);

    const wrap = $('#uploadProgress');
    const fill = $('#uploadProgressFill');
    const label = $('#uploadProgressLabel');
    if (wrap) {
      wrap.classList.remove('hidden');
      if (fill) fill.style.width = pct + '%';
      if (label) label.textContent = bytesText + ' (' + pct + '%)';
    }

    const overlay = $('#uploadOverlay');
    if (overlay) overlay.classList.remove('hidden');
    const oFill = $('#overlayProgressFill');
    const oPct = $('#overlayPercent');
    const oBytes = $('#overlayBytes');
    const oStatus = $('#overlayStatus');
    if (oFill) oFill.style.width = pct + '%';
    if (oPct) oPct.textContent = pct + '%';
    if (oBytes) oBytes.textContent = bytesText;
    if (oStatus) oStatus.textContent = 'Uploading… ' + pct + '%';
    if (fileName && $('#overlayFileName')) {
      $('#overlayFileName').textContent = fileName;
    }
  }

  function showUploadOverlay(fileName) {
    setProgress(0, 1, fileName);
    const oStatus = $('#overlayStatus');
    if (oStatus) oStatus.textContent = 'Preparing…';
  }

  function hideUploadOverlay() {
    $('#uploadOverlay')?.classList.add('hidden');
    resetProgress();
  }

  function resetProgress() {
    $('#uploadProgress')?.classList.add('hidden');
    const fill = $('#uploadProgressFill');
    if (fill) fill.style.width = '0%';
    const oFill = $('#overlayProgressFill');
    if (oFill) oFill.style.width = '0%';
    $('#overlayPercent') && ($('#overlayPercent').textContent = '0%');
  }

  async function uploadFiles(files) {
    if (state.uploading || !files?.length) return;
    state.uploading = true;

    const zone = $('#dropZone');
    const selectBtn = $('#selectFilesBtn');
    if (zone) zone.classList.add('pointer-events-none', 'opacity-60');
    if (selectBtn) selectBtn.disabled = true;

    let ok = 0;
    const total = files.length;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      showUploadOverlay(
        file.name + (total > 1 ? ' (' + (i + 1) + '/' + total + ')' : ''),
      );
      try {
        const onProgress = (loaded, fileTotal) =>
          setProgress(loaded, fileTotal, file.name);

        onProgress(0, file.size);
        await R2Upload.uploadFile(file, {
          prefix: state.prefix || undefined,
          onProgress,
        });
        ok++;
        onProgress(file.size, file.size);
      } catch (e) {
        toast((e && e.message) || 'Upload failed: ' + file.name, false);
      }
    }

    state.uploading = false;
    hideUploadOverlay();
    if (zone) zone.classList.remove('pointer-events-none', 'opacity-60');
    if (selectBtn) selectBtn.disabled = false;

    if (ok) {
      toast(ok + ' file(s) uploaded');
      loadAssets();
      if (state.route === 'dashboard') loadDashboard();
    }
  }

  function bindUploadZone() {
    const zone = $('#dropZone');
    const input = $('#fileInput');
    if (!zone || !input) return;

    zone.onclick = () => input.click();
    $('#selectFilesBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      input.click();
    });
    input.onchange = () => {
      if (input.files?.length) uploadFiles([...input.files]);
      input.value = '';
    };
    ['dragenter', 'dragover'].forEach((ev) => {
      zone.addEventListener(ev, (e) => {
        e.preventDefault();
        zone.classList.add('!bg-secondary-container/20', '!border-secondary');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      zone.addEventListener(ev, (e) => {
        e.preventDefault();
        zone.classList.remove('!bg-secondary-container/20', '!border-secondary');
        if (ev === 'drop' && e.dataTransfer?.files?.length) {
          uploadFiles([...e.dataTransfer.files]);
        }
      });
    });
  }

  function init() {
    $$('[data-nav]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        setRoute(el.dataset.nav);
      });
    });

    $('#globalSearch')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = e.target.value.trim();
        state.page = 1;
        if (state.route !== 'assets') setRoute('assets');
        else loadAssets();
      }, 350);
    });

    $('#limitSelect')?.addEventListener('change', (e) => {
      state.limit = Number(e.target.value);
      state.page = 1;
      loadAssets();
    });

    $('#btnPrev')?.addEventListener('click', () => {
      if (state.page > 1) {
        state.page--;
        loadAssets();
      }
    });
    $('#btnNext')?.addEventListener('click', () => {
      if (state.list && state.page < state.list.totalPages) {
        state.page++;
        loadAssets();
      }
    });

    $('#btnRefresh')?.addEventListener('click', () => {
      if (state.route === 'dashboard') loadDashboard();
      else if (state.route === 'assets') loadAssets();
      else loadSettings();
      toast('Refreshed');
    });

    $('#btnUploadHeader')?.addEventListener('click', () => {
      setRoute('assets');
      $('#fileInput')?.click();
    });

    $('#btnCreateFolder')?.addEventListener('click', createFolder);

    window.addEventListener('hashchange', () => {
      const r = location.hash.replace('#', '') || 'assets';
      if (['dashboard', 'assets', 'settings'].includes(r)) setRoute(r);
    });

    bindUploadZone();

    const initial = location.hash.replace('#', '') || 'assets';
    setRoute(['dashboard', 'assets', 'settings'].includes(initial) ? initial : 'assets');
    $('#uploadPrefix') && ($('#uploadPrefix').value = state.prefix);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
