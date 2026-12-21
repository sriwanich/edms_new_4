(function () {
  'use strict';

  var IMAGE_EXT_RE = /\.(jpe?g|png|webp|bmp|tiff?|avif|heic|heif)$/i;
  var SKIP_CLIENT_EXT_RE = /\.(gif|svg)$/i;
  var pendingConversions = new WeakMap();

  function formatBytesCompact(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function isConvertibleClientImage(file) {
    if (!file || typeof File === 'undefined' || !(file instanceof File)) return false;
    var name = String(file.name || '');
    var type = String(file.type || '').toLowerCase();
    if (type === 'image/gif' || type === 'image/svg+xml' || SKIP_CLIENT_EXT_RE.test(name)) {
      return false;
    }
    if (type.startsWith('image/')) return true;
    return IMAGE_EXT_RE.test(name);
  }

  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve({
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          source: img,
          close: function () {},
        });
      };
      img.onerror = function (err) {
        URL.revokeObjectURL(url);
        reject(err || new Error('Image decode failed'));
      };
      img.src = url;
    });
  }

  async function decodeImage(file) {
    if (typeof createImageBitmap === 'function') {
      try {
        var bitmap = await createImageBitmap(file);
        return {
          width: bitmap.width,
          height: bitmap.height,
          source: bitmap,
          close: function () {
            if (typeof bitmap.close === 'function') bitmap.close();
          },
        };
      } catch (_) {
        // Fallback to HTMLImageElement
      }
    }
    return loadImageElement(file);
  }

  function toWebpFilename(originalName) {
    var base = String(originalName || 'image').replace(/\.[^.]+$/, '') || 'image';
    return base + '.webp';
  }

  async function convertImageToWebpClient(file, options) {
    if (!isConvertibleClientImage(file)) {
      return { file: file, converted: false, originalSize: file ? file.size : 0, newSize: file ? file.size : 0 };
    }
    var opts = options || {};
    var maxWidth = Number(opts.maxWidth) > 0 ? Number(opts.maxWidth) : 1920;
    var maxHeight = Number(opts.maxHeight) > 0 ? Number(opts.maxHeight) : 1920;
    var quality = typeof opts.quality === 'number' ? opts.quality : 0.84;

    var decoded = null;
    try {
      decoded = await decodeImage(file);
      if (!decoded || !decoded.width || !decoded.height) {
        return { file: file, converted: false, originalSize: file.size, newSize: file.size };
      }

      var scale = Math.min(1, maxWidth / decoded.width, maxHeight / decoded.height);
      var targetW = Math.max(1, Math.round(decoded.width * scale));
      var targetH = Math.max(1, Math.round(decoded.height * scale));
      var resized = scale < 1;

      var canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      var ctx = canvas.getContext('2d');
      if (!ctx) {
        return { file: file, converted: false, originalSize: file.size, newSize: file.size };
      }
      ctx.drawImage(decoded.source, 0, 0, targetW, targetH);

      var blob = await new Promise(function (resolve) {
        canvas.toBlob(function (b) {
          resolve(b);
        }, 'image/webp', quality);
      });

      if (!blob || blob.type !== 'image/webp') {
        return { file: file, converted: false, originalSize: file.size, newSize: file.size };
      }

      var alreadyWebp = String(file.type || '').toLowerCase() === 'image/webp' || /\.webp$/i.test(file.name || '');
      if (alreadyWebp && !resized && blob.size >= file.size) {
        return { file: file, converted: false, originalSize: file.size, newSize: file.size };
      }

      var webpFile = new File([blob], toWebpFilename(file.name), {
        type: 'image/webp',
        lastModified: Date.now(),
      });

      return {
        file: webpFile,
        converted: true,
        originalSize: file.size,
        newSize: webpFile.size,
      };
    } catch (_) {
      // Fallback gracefully so server-side sharp handles HEIC or exotic formats
      return { file: file, converted: false, originalSize: file.size, newSize: file.size };
    } finally {
      if (decoded && typeof decoded.close === 'function') {
        try {
          decoded.close();
        } catch (_) {}
      }
    }
  }

  function resolvePresetOptions(input) {
    var name = String((input && input.name) || '').toLowerCase();
    if (name === 'profile_image' || name === 'site_logo') {
      return { maxWidth: 800, maxHeight: 800, quality: 0.85 };
    }
    return { maxWidth: 1920, maxHeight: 1920, quality: 0.84 };
  }

  function updateAssociatedFileLabel(input, file) {
    if (!input || !file) return;
    var container = input.closest('.card-body, .mb-3, .mb-0, form') || document;
    var nameEl = container.querySelector('#fileSelectedName');
    var sizeEl = container.querySelector('#fileSelectedSize');
    if (nameEl && (input.id === 'file' || input.id === 'fileInput' || input.name === 'file')) {
      nameEl.textContent = file.name;
    }
    if (sizeEl && (input.id === 'file' || input.id === 'fileInput' || input.name === 'file')) {
      sizeEl.textContent = formatBytesCompact(file.size) + ' (WebP)';
    }
    if (input.name === 'file') {
      var hiddenName = container.querySelector('#file_name');
      if (hiddenName) hiddenName.value = file.name;
    }
  }

  async function processInputFiles(input) {
    if (!input || !input.files || input.files.length === 0) return;
    if (typeof DataTransfer === 'undefined') return;

    var sourceFiles = Array.from(input.files);
    var hasAnyConvertible = sourceFiles.some(isConvertibleClientImage);
    if (!hasAnyConvertible) return;

    var opts = resolvePresetOptions(input);
    var dt = new DataTransfer();
    var anyChanged = false;

    for (var i = 0; i < sourceFiles.length; i++) {
      var orig = sourceFiles[i];
      if (!isConvertibleClientImage(orig)) {
        dt.items.add(orig);
        continue;
      }
      var res = await convertImageToWebpClient(orig, opts);
      dt.items.add(res.file);
      if (res.converted) anyChanged = true;
    }

    if (anyChanged && input.files && input.files.length > 0) {
      // Ensure selection hasn't changed while decoding
      if (input.files[0] && sourceFiles[0] && input.files[0].name === sourceFiles[0].name && input.files[0].size === sourceFiles[0].size) {
        input.files = dt.files;
        updateAssociatedFileLabel(input, dt.files[0]);
      }
    }
  }

  document.addEventListener('change', function (e) {
    var input = e.target;
    if (!input || input.tagName !== 'INPUT' || input.type !== 'file') return;
    if (input.dataset && input.dataset.webpManual === '1') return;
    if (input.id === 'roInstantFileInput' || input.id === 'imageFileInput') return;
    if (!input.form || !input.files || input.files.length === 0) return;

    // Defer by 1 tick so inline onchange preview handlers read cleanly first
    var snapshotFirst = input.files[0];
    setTimeout(function () {
      if (!input.files || input.files.length === 0) return;
      if (snapshotFirst && input.files[0] !== snapshotFirst) return;
      var p = processInputFiles(input).finally(function () {
        if (pendingConversions.get(input.form) === p) {
          pendingConversions.delete(input.form);
        }
      });
      pendingConversions.set(input.form, p);
    }, 0);
  });

  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    var pending = pendingConversions.get(form);
    if (!pending) return;
    e.preventDefault();
    var submitter = e.submitter || null;
    pending.finally(function () {
      pendingConversions.delete(form);
      if (typeof form.requestSubmit === 'function') {
        if (submitter && form.contains(submitter)) {
          form.requestSubmit(submitter);
        } else {
          form.requestSubmit();
        }
      } else {
        if (submitter && submitter.name) {
          var h = document.createElement('input');
          h.type = 'hidden';
          h.name = submitter.name;
          h.value = submitter.value || '1';
          form.appendChild(h);
        }
        form.submit();
      }
    });
  }, true);

  window.convertImageToWebpClient = convertImageToWebpClient;
})();
