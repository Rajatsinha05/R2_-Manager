(function () {
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');
  const queueEl = document.getElementById('queue');
  const startBtn = document.getElementById('startBtn');
  const prefixInput = document.getElementById('prefix');

  let queue = [];
  let running = false;

  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 3000);
  }

  function statusLabel(q) {
    if (q.status === 'pending') return 'Pending';
    if (q.status === 'run') return 'Uploading…';
    if (q.status === 'done') return 'Done';
    if (q.status === 'err') return 'Failed';
    return q.status;
  }

  function renderQueue() {
    if (!queue.length) {
      queueEl.className = 'queue empty';
      queueEl.innerHTML = 'कोई file नहीं';
      startBtn.disabled = true;
      return;
    }

    queueEl.className = 'queue';
    queueEl.innerHTML = queue
      .map((q) => {
        let extra = '';
        if (q.url) {
          extra =
            '<div class="item-url"><a href="' +
            q.url +
            '" target="_blank">' +
            q.url +
            '</a></div>';
        }
        if (q.error) {
          extra +=
            '<div class="item-url" style="color:var(--danger)">' +
            q.error +
            '</div>';
        }
        return (
          '<div class="item" data-id="' +
          q.id +
          '">' +
          '<div class="item-head"><span>' +
          q.file.name +
          ' (' +
          R2Upload.formatSize(q.file.size) +
          ')</span><span class="status ' +
          q.status +
          '">' +
          statusLabel(q) +
          '</span></div>' +
          '<div class="bar"><div class="bar-fill" style="width:' +
          q.pct +
          '%"></div></div>' +
          extra +
          '</div>'
        );
      })
      .join('');

    startBtn.disabled =
      running || queue.every((q) => q.status === 'done' || q.status === 'err');
  }

  function addFiles(files) {
    for (const file of files) {
      queue.push({
        id: crypto.randomUUID(),
        file,
        status: 'pending',
        pct: 0,
      });
    }
    renderQueue();
  }

  dropzone.onclick = () => fileInput.click();
  dropzone.ondragover = (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  };
  dropzone.ondragleave = () => dropzone.classList.remove('dragover');
  dropzone.ondrop = (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    addFiles([...e.dataTransfer.files]);
  };
  fileInput.onchange = () => addFiles([...fileInput.files]);

  startBtn.onclick = async () => {
    if (running) return;
    running = true;
    startBtn.disabled = true;

    const prefix = prefixInput.value.trim().replace(/^\/+/, '');

    for (const item of queue) {
      if (item.status === 'done') continue;

      item.status = 'run';
      item.pct = 0;
      item.error = undefined;
      renderQueue();

      try {
        const data = await R2Upload.uploadFile(item.file, {
          prefix: prefix || undefined,
          onProgress(loaded, total) {
            item.pct = total ? Math.round((loaded / total) * 100) : 0;
            const el = queueEl.querySelector(
              '[data-id="' + item.id + '"] .bar-fill',
            );
            if (el) el.style.width = item.pct + '%';
          },
        });

        item.status = 'done';
        item.pct = 100;
        item.url = data.publicUrl;

        if (!item.url && data.key) {
          const info = await fetch(
            '/api/assets/url?key=' + encodeURIComponent(data.key),
          ).then((r) => r.json());
          item.url = info.publicUrl;
        }
      } catch (e) {
        item.status = 'err';
        item.error = (e && e.message) || 'Upload failed';
      }
      renderQueue();
    }

    running = false;
    renderQueue();
    toast('Queue finished');
  };

  renderQueue();
})();
