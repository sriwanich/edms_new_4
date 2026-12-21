(function () {
  'use strict';

  var POLL_INTERVAL_MS = 20000;
  var MIN_CHECK_GAP_MS = 5000;
  var GH_DISMISSED_STORAGE_KEY = 'su_gh_dismissed_sha';
  var LOCAL_DISMISSED_STORAGE_KEY = 'su_local_dismissed_rel';
  var initialReleaseId = null;
  var initialVersion = null;
  var bannerDismissed = false;
  var checkInFlight = false;
  var lastClientCheckAt = 0;
  var activeGithubCommitSha = null;
  var dismissedGithubSha = null;
  var activeLocalReleaseId = null;
  var dismissedLocalReleaseId = null;
  var githubSyncInFlight = false;
  var githubSyncDone = false;
  var githubProgressTimer = null;
  var githubEventSource = null;
  var githubReconnectTimer = null;
  var githubReconnectAttempts = 0;
  var githubStreamAllowed = false;
  var originalDocTitle = null;
  var lastNotifiedKey = null;

  function isOnSmartUpdatesPage() {
    try {
      return /^\/(?:m_)?smart-updates\/?$/i.test(window.location.pathname || '');
    } catch (e) {
      return false;
    }
  }

  function getSessionHeaders(base) {
    var headers = Object.assign({ Accept: 'application/json' }, base || {});
    try {
      var sid = window.sessionStorage && window.sessionStorage.getItem('dpmpry_sid');
      if (sid) headers['X-Session-Id'] = sid;
    } catch (e) {}
    return headers;
  }

  function ensureAlertStyles() {
    if (document.getElementById('smart-update-alert-styles')) return;
    var style = document.createElement('style');
    style.id = 'smart-update-alert-styles';
    style.textContent =
      '@keyframes suPopIn{0%{opacity:0;transform:translateY(18px) scale(.96);}65%{opacity:1;transform:translateY(-2px) scale(1.01);}100%{opacity:1;transform:translateY(0) scale(1);}}' +
      '@keyframes suGlowPulse{0%,100%{box-shadow:0 16px 40px rgba(0,0,0,.35),0 0 0 0 rgba(251,191,36,.35);border-color:rgba(251,191,36,.55);}50%{box-shadow:0 18px 44px rgba(0,0,0,.4),0 0 0 6px rgba(251,191,36,0);border-color:rgba(56,194,255,.75);}}' +
      '.su-alert-pop{animation:suPopIn .34s cubic-bezier(.2,.9,.2,1) both,suGlowPulse 2.4s ease-in-out 3;}' +
      '#smart-update-toast-stack{position:fixed;bottom:calc(18px + env(safe-area-inset-bottom, 0px));right:18px;z-index:10950;width:min(400px,calc(100vw - 28px));display:flex;flex-direction:column;gap:10px;align-items:stretch;pointer-events:none;}' +
      '@media (max-width:640px){#smart-update-toast-stack{top:calc(12px + env(safe-area-inset-top, 0px));bottom:auto;left:12px;right:12px;width:auto;}}' +
      '@media (prefers-reduced-motion:reduce){.su-alert-pop{animation:none;border-color:rgba(251,191,36,.7);}}';
    (document.head || document.documentElement).appendChild(style);
  }

  function setUpdateTitleBadge(active) {
    try {
      if (originalDocTitle === null) originalDocTitle = document.title || '';
      var hasGh = Boolean(document.getElementById('smart-update-github-banner')) && !githubSyncDone;
      var hasFe = Boolean(document.getElementById('smart-update-client-banner')) && !bannerDismissed;
      var hasLocal = Boolean(document.getElementById('smart-update-local-banner'));
      var shouldMark = Boolean(active || hasGh || hasFe || hasLocal);
      if (shouldMark) {
        if (document.title.indexOf('● มีอัปเดตใหม่!') !== 0) {
          document.title = '● มีอัปเดตใหม่! · ' + (originalDocTitle || document.title);
        }
      } else if (originalDocTitle !== null) {
        document.title = originalDocTitle;
      }
    } catch (e) {}
  }

  function triggerDesktopNotification(key, title, body) {
    try {
      if (!key || lastNotifiedKey === key) return;
      if (typeof window.Notification !== 'function' || window.Notification.permission !== 'granted') return;
      lastNotifiedKey = key;
      var n = new window.Notification(title, {
        body: body,
        tag: 'smart-update-' + key,
        renotify: false,
      });
      n.onclick = function () {
        try {
          window.focus();
          n.close();
        } catch (e) {}
      };
    } catch (e) {}
  }

  function readDismissedKey(storageKey) {
    try {
      var val = window.localStorage.getItem(storageKey);
      if (val) return val.toLowerCase();
    } catch (e) {}
    try {
      var sVal = window.sessionStorage.getItem(storageKey);
      if (sVal) return sVal.toLowerCase();
    } catch (e) {}
    return null;
  }

  function writeDismissedKey(storageKey, val) {
    var clean = val ? String(val).trim().toLowerCase() : '';
    try {
      if (clean) window.localStorage.setItem(storageKey, clean);
      else window.localStorage.removeItem(storageKey);
    } catch (e) {}
    try {
      if (clean) window.sessionStorage.setItem(storageKey, clean);
      else window.sessionStorage.removeItem(storageKey);
    } catch (e) {}
    return clean || null;
  }

  function readDismissedSha() {
    return readDismissedKey(GH_DISMISSED_STORAGE_KEY);
  }

  function writeDismissedSha(sha) {
    dismissedGithubSha = writeDismissedKey(GH_DISMISSED_STORAGE_KEY, sha);
  }

  function writeDismissedLocalRelease(releaseId) {
    dismissedLocalReleaseId = writeDismissedKey(LOCAL_DISMISSED_STORAGE_KEY, releaseId);
  }

  dismissedGithubSha = readDismissedSha();
  dismissedLocalReleaseId = readDismissedKey(LOCAL_DISMISSED_STORAGE_KEY);

  function dispatchGithubStatusEvent(gh) {
    try {
      window.dispatchEvent(new CustomEvent('smart-update:github-status', { detail: gh || null }));
    } catch (e) {}
  }

  function getToastStack() {
    ensureAlertStyles();
    var stack = document.getElementById('smart-update-toast-stack');
    if (stack) return stack;
    stack = document.createElement('div');
    stack.id = 'smart-update-toast-stack';
    document.body.appendChild(stack);
    return stack;
  }

  function createBannerShell(id) {
    ensureAlertStyles();
    var bar = document.createElement('div');
    bar.id = id;
    bar.className = 'su-alert-pop';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    bar.style.cssText =
      'pointer-events:auto;width:100%;box-sizing:border-box;' +
      'background:linear-gradient(135deg,#0a1628,#102a4c);color:#f8fafc;' +
      'border:1px solid rgba(251,191,36,0.55);border-radius:14px;padding:12px 14px;' +
      'box-shadow:0 16px 40px rgba(0,0,0,0.35);font-family:Anuphan,Kanit,system-ui,sans-serif;' +
      'font-size:13px;display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;';
    return bar;
  }

  function truncateText(text, maxLen) {
    var clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    if (clean.length <= maxLen) return clean;
    return clean.slice(0, maxLen - 1) + '…';
  }

  function showUpdateBanner(nextVersion, nextReleaseId, maintenanceMode, maintenanceMsg) {
    if (bannerDismissed && !maintenanceMode) return;
    var existing = document.getElementById('smart-update-client-banner');
    if (existing) {
      if (maintenanceMode) {
        var msgEl = existing.querySelector('.su-banner-msg');
        if (msgEl) msgEl.textContent = maintenanceMsg || 'ระบบกำลังอัปเดตเวอร์ชันใหม่';
      }
      return;
    }

    var bar = createBannerShell('smart-update-client-banner');

    var textWrap = document.createElement('div');
    textWrap.style.cssText = 'flex:1;min-width:0;';

    var title = document.createElement('div');
    title.style.cssText = 'font-weight:700;color:#fbbf24;margin-bottom:2px;';
    title.textContent = maintenanceMode ? 'กำลังบำรุงรักษา / อัปเดตระบบ' : 'พบอัปเดตหน้าเว็บเวอร์ชันใหม่';

    var msg = document.createElement('div');
    msg.className = 'su-banner-msg';
    msg.style.cssText = 'font-size:12px;color:#cbd5e1;line-height:1.35;';
    msg.textContent = maintenanceMode
      ? maintenanceMsg || 'กำลังสลับเวอร์ชันระบบแบบ Zero-Downtime'
      : 'เวอร์ชัน v' + nextVersion + ' (' + nextReleaseId + ') พร้อมใช้งานแล้ว';

    textWrap.appendChild(title);
    textWrap.appendChild(msg);
    bar.appendChild(textWrap);

    if (!maintenanceMode) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'โหลดใหม่';
      btn.style.cssText =
        'border:none;border-radius:8px;padding:6px 12px;background:#0891b2;color:#fff;' +
        'font-weight:600;font-size:12px;cursor:pointer;white-space:nowrap;';
      btn.addEventListener('click', function () {
        window.location.reload();
      });
      bar.appendChild(btn);

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = '×';
      closeBtn.setAttribute('aria-label', 'ปิด');
      closeBtn.style.cssText =
        'border:none;background:transparent;color:#94a3b8;font-size:16px;line-height:1;cursor:pointer;padding:2px 4px;';
      closeBtn.addEventListener('click', function () {
        bannerDismissed = true;
        bar.remove();
        setUpdateTitleBadge(false);
      });
      bar.appendChild(closeBtn);
    }

    getToastStack().appendChild(bar);
    if (!maintenanceMode) {
      setUpdateTitleBadge(true);
      triggerDesktopNotification(
        'fe-' + String(nextReleaseId || nextVersion || 'new'),
        'พบอัปเดตหน้าเว็บเวอร์ชันใหม่',
        'เวอร์ชัน v' + nextVersion + ' (' + nextReleaseId + ') พร้อมใช้งานแล้ว'
      );
    }
  }

  function stopGithubProgressPoll() {
    if (githubProgressTimer) {
      window.clearInterval(githubProgressTimer);
      githubProgressTimer = null;
    }
  }

  function buildGithubAlertMessage(gh) {
    var shortSha = gh.shortSha || String(gh.commitSha || '').slice(0, 7);
    var refPart = gh.releaseTag ? gh.releaseTag + ' · ' + shortSha : shortSha;
    var msgSnippet = truncateText(gh.commitMessage, 52);
    var repoPart = gh.repo ? gh.repo : 'GitHub';
    return (
      repoPart +
      ' (' +
      refPart +
      ')' +
      (msgSnippet ? ' · ' + msgSnippet : '') +
      ' พร้อมอัปเดตแล้ว'
    );
  }

  function removeGithubBanner() {
    stopGithubProgressPoll();
    var existing = document.getElementById('smart-update-github-banner');
    if (existing) existing.remove();
    activeGithubCommitSha = null;
    setUpdateTitleBadge(false);
  }

  function removeLocalUpdateBanner() {
    var existing = document.getElementById('smart-update-local-banner');
    if (existing) existing.remove();
    activeLocalReleaseId = null;
    setUpdateTitleBadge(false);
  }

  function showLocalUpdateBanner(localUpd) {
    var hasPending = Boolean(localUpd && localUpd.hasPendingUpdate && localUpd.changedFilesCount > 0);
    var relId = localUpd && localUpd.releaseId ? String(localUpd.releaseId).trim().toLowerCase() : '';
    if (!hasPending || !relId) {
      if (dismissedLocalReleaseId && localUpd && !localUpd.hasPendingUpdate) {
        writeDismissedLocalRelease(null);
      }
      removeLocalUpdateBanner();
      return;
    }
    // Don't stack duplicate local alert if GitHub update banner is already showing for the same pending state
    if (document.getElementById('smart-update-github-banner')) {
      return;
    }
    if (dismissedLocalReleaseId && dismissedLocalReleaseId === relId) {
      return;
    }

    var verLabel = localUpd.version ? 'v' + localUpd.version : 'ใหม่';
    var msgText = 'พบไฟล์อัปเดต ' + localUpd.changedFilesCount + ' ไฟล์ (เวอร์ชัน ' + verLabel + ') พร้อมติดตั้งแล้ว';
    var existing = document.getElementById('smart-update-local-banner');
    if (existing) {
      if (activeLocalReleaseId === relId) return;
      activeLocalReleaseId = relId;
      existing.dataset.releaseId = relId;
      var msgEl = existing.querySelector('.su-local-banner-msg');
      if (msgEl) msgEl.textContent = msgText;
      existing.classList.remove('su-alert-pop');
      void existing.offsetWidth;
      existing.classList.add('su-alert-pop');
      setUpdateTitleBadge(true);
      triggerDesktopNotification('local-' + relId, 'พบอัปเดตระบบใหม่', msgText);
      return;
    }

    activeLocalReleaseId = relId;
    var bar = createBannerShell('smart-update-local-banner');
    bar.dataset.releaseId = relId;

    var textWrap = document.createElement('div');
    textWrap.style.cssText = 'flex:1;min-width:0;';

    var title = document.createElement('div');
    title.style.cssText = 'font-weight:700;color:#fbbf24;margin-bottom:2px;';
    title.textContent = 'พบอัปเดตระบบใหม่ (Smart Update)';

    var msg = document.createElement('div');
    msg.className = 'su-local-banner-msg';
    msg.style.cssText = 'font-size:12px;color:#cbd5e1;line-height:1.35;';
    msg.textContent = msgText;

    textWrap.appendChild(title);
    textWrap.appendChild(msg);
    bar.appendChild(textWrap);

    if (!isOnSmartUpdatesPage()) {
      var openBtn = document.createElement('a');
      openBtn.href = '/smart-updates';
      openBtn.textContent = 'เปิดหน้าอัปเดต';
      openBtn.style.cssText =
        'border:none;border-radius:8px;padding:6px 12px;background:#0891b2;color:#fff;text-decoration:none;' +
        'font-weight:600;font-size:12px;cursor:pointer;white-space:nowrap;';
      bar.appendChild(openBtn);
    }

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'ปิด');
    closeBtn.style.cssText =
      'border:none;background:transparent;color:#94a3b8;font-size:16px;line-height:1;cursor:pointer;padding:2px 4px;';
    closeBtn.addEventListener('click', function () {
      writeDismissedLocalRelease(relId);
      removeLocalUpdateBanner();
    });
    bar.appendChild(closeBtn);

    getToastStack().appendChild(bar);
    setUpdateTitleBadge(true);
    triggerDesktopNotification('local-' + relId, 'พบอัปเดตระบบใหม่', msgText);
  }

  function showGithubUpdateBanner(gh) {
    var incomingSha = gh && gh.commitSha ? String(gh.commitSha).trim().toLowerCase() : '';
    var syncedSha = gh && gh.lastSyncedCommitSha ? String(gh.lastSyncedCommitSha).trim().toLowerCase() : '';
    if (!gh || !gh.hasPendingUpdate || !incomingSha) {
      if (!githubSyncInFlight && !githubSyncDone) {
        if (gh && (!gh.enabled || (dismissedGithubSha && syncedSha === dismissedGithubSha))) {
          writeDismissedSha(null);
        }
        removeGithubBanner();
      }
      return;
    }

    if (dismissedGithubSha && dismissedGithubSha === incomingSha) {
      return;
    }

    var existing = document.getElementById('smart-update-github-banner');
    if (existing) {
      if (githubSyncInFlight || githubSyncDone) return;
      existing.dataset.csrfToken = gh.csrfToken || existing.dataset.csrfToken || '';
      var existingBtn = existing.querySelector('.su-gh-banner-btn');
      if (existingBtn) {
        existingBtn.textContent = gh.syncActive ? 'กำลังอัปเดต...' : 'อัปเดตทันที';
        existingBtn.disabled = Boolean(gh.syncActive);
        existingBtn.style.opacity = gh.syncActive ? '0.75' : '1';
      }
      if (activeGithubCommitSha === incomingSha) {
        return;
      }
      // Newer commit arrived while an older commit banner was visible
      activeGithubCommitSha = incomingSha;
      existing.dataset.commitSha = incomingSha;
      var existingMsg = existing.querySelector('.su-gh-banner-msg');
      var nextAlertMsg = buildGithubAlertMessage(gh);
      if (existingMsg) existingMsg.textContent = nextAlertMsg;
      existing.classList.remove('su-alert-pop');
      void existing.offsetWidth;
      existing.classList.add('su-alert-pop');
      setUpdateTitleBadge(true);
      triggerDesktopNotification('gh-' + incomingSha, 'พบ Commit ใหม่บน GitHub', nextAlertMsg);
      return;
    }

    activeGithubCommitSha = incomingSha;
    var bar = createBannerShell('smart-update-github-banner');
    bar.dataset.commitSha = incomingSha;
    bar.dataset.csrfToken = gh.csrfToken || '';

    var textWrap = document.createElement('div');
    textWrap.style.cssText = 'flex:1;min-width:0;';

    var title = document.createElement('div');
    title.className = 'su-gh-banner-title';
    title.style.cssText = 'font-weight:700;color:#fbbf24;margin-bottom:2px;';
    title.textContent = 'พบ Commit ใหม่บน GitHub';

    var msg = document.createElement('div');
    msg.className = 'su-gh-banner-msg';
    msg.style.cssText = 'font-size:12px;color:#cbd5e1;line-height:1.35;word-break: normal; overflow-wrap: break-word;';
    msg.textContent = buildGithubAlertMessage(gh);

    textWrap.appendChild(title);
    textWrap.appendChild(msg);
    bar.appendChild(textWrap);

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'su-gh-banner-btn';
    btn.textContent = gh.syncActive ? 'กำลังอัปเดต...' : 'อัปเดตทันที';
    btn.style.cssText =
      'border:none;border-radius:8px;padding:6px 12px;background:#0891b2;color:#fff;' +
      'font-weight:600;font-size:12px;cursor:pointer;white-space:nowrap;';
    if (gh.syncActive) {
      btn.disabled = true;
      btn.style.opacity = '0.75';
    }

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'ปิด');
    closeBtn.style.cssText =
      'border:none;background:transparent;color:#94a3b8;font-size:16px;line-height:1;cursor:pointer;padding:2px 4px;';

    function markBannerSyncSucceeded(shortSha, applied) {
      githubSyncDone = true;
      writeDismissedSha(null);
      title.style.color = '#34d399';
      title.textContent = 'อัปเดตจาก GitHub สำเร็จ';
      msg.style.color = '#cbd5e1';
      msg.textContent =
        applied > 0
          ? 'ซิงค์ ' + applied + ' ไฟล์ (' + shortSha + ') สำเร็จ พร้อมใช้งานแล้ว'
          : 'โค้ดตรงกับ GitHub (' + shortSha + ') แล้ว';
      btn.disabled = false;
      btn.style.opacity = '1';
      btn.style.cursor = 'pointer';
      btn.textContent = 'โหลดใหม่';
      closeBtn.style.display = '';
      setUpdateTitleBadge(false);
    }

    function markBannerSyncFailed(errText) {
      title.style.color = '#fbbf24';
      title.textContent = 'อัปเดตจาก GitHub ไม่สำเร็จ';
      msg.style.color = '#fca5a5';
      msg.textContent = errText || 'กรุณาตรวจสอบรายละเอียดในหน้า Smart Update';
      btn.disabled = false;
      btn.style.opacity = '1';
      btn.style.cursor = 'pointer';
      btn.textContent = 'ลองใหม่';
      closeBtn.style.display = '';
    }

    function verifySyncAfterReconnect(expectedSha, attempt) {
      if (attempt > 5) {
        githubSyncInFlight = false;
        title.style.color = '#fbbf24';
        title.textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ';
        msg.style.color = '#fca5a5';
        msg.textContent = 'ไม่สามารถส่งคำสั่งอัปเดตได้ กรุณาลองใหม่อีกครั้ง';
        btn.disabled = false;
        btn.style.opacity = '1';
        btn.style.cursor = 'pointer';
        btn.textContent = 'ลองใหม่';
        closeBtn.style.display = '';
        return;
      }
      window.setTimeout(function () {
        fetch('/api/smart-update/client-version', {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: getSessionHeaders(),
        })
          .then(function (r) {
            return r.ok ? r.json() : null;
          })
          .then(function (st) {
            var g = st && st.githubUpdate;
            if (g && (!g.hasPendingUpdate || (expectedSha && g.lastSyncedCommitSha === expectedSha)) && !g.syncActive) {
              githubSyncInFlight = false;
              var shortSha = String(expectedSha || g.lastSyncedCommitSha || '').slice(0, 7);
              markBannerSyncSucceeded(shortSha, 1);
              dispatchGithubStatusEvent(g);
              return;
            }
            verifySyncAfterReconnect(expectedSha, attempt + 1);
          })
          .catch(function () {
            verifySyncAfterReconnect(expectedSha, attempt + 1);
          });
      }, 1200);
    }

    closeBtn.addEventListener('click', function () {
      if (githubSyncInFlight) return;
      var sha = bar.dataset.commitSha || activeGithubCommitSha;
      if (sha && !githubSyncDone) {
        writeDismissedSha(sha);
      }
      githubSyncDone = false;
      removeGithubBanner();
    });

    btn.addEventListener('click', function () {
      if (githubSyncDone) {
        window.location.reload();
        return;
      }
      if (githubSyncInFlight) return;

      var expectedSha = bar.dataset.commitSha || activeGithubCommitSha || '';
      githubSyncInFlight = true;
      btn.disabled = true;
      btn.textContent = 'กำลังอัปเดต...';
      btn.style.opacity = '0.75';
      btn.style.cursor = 'wait';
      closeBtn.style.display = 'none';
      title.style.color = '#fbbf24';
      title.textContent = 'กำลังอัปเดตจาก GitHub...';
      msg.style.color = '#cbd5e1';
      msg.textContent = 'กำลังดาวน์โหลดและติดตั้งไฟล์จาก Commit ล่าสุด...';

      stopGithubProgressPoll();
      githubProgressTimer = window.setInterval(function () {
        if (!githubSyncInFlight) return;
        fetch('/api/smart-update/status', {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: getSessionHeaders(),
        })
          .then(function (r) {
            return r.ok ? r.json() : null;
          })
          .then(function (st) {
            if (!githubSyncInFlight || !st || !st.progress) return;
            var p = st.progress;
            if (p.active && p.operation === 'github-sync') {
              var pct = typeof p.percent === 'number' ? p.percent + '% · ' : '';
              msg.textContent = pct + (p.message || p.stepDetail || 'กำลังดำเนินการอัปเดต...');
            }
          })
          .catch(function () {});
      }, 1200);

      var csrf = bar.dataset.csrfToken || '';
      var headers = getSessionHeaders({
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      });
      if (csrf) {
        headers['x-smart-update-csrf'] = csrf;
      }

      fetch('/api/smart-update/github/sync', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        body: '{}',
      })
        .then(function (r) {
          return r
            .json()
            .catch(function () {
              return { ok: false, message: 'การตอบกลับจากเซิร์ฟเวอร์ไม่ถูกต้อง' };
            })
            .then(function (data) {
              return { httpOk: r.ok, data: data };
            });
        })
        .then(function (result) {
          stopGithubProgressPoll();
          githubSyncInFlight = false;
          var data = result.data || {};
          if (result.httpOk && data.ok) {
            var shortSha = String(data.commitSha || expectedSha || '').slice(0, 7);
            var applied = Number(data.appliedCount || 0);
            markBannerSyncSucceeded(shortSha, applied);
          } else {
            markBannerSyncFailed(data.message);
          }
        })
        .catch(function () {
          stopGithubProgressPoll();
          msg.textContent = 'กำลังตรวจสอบผลการอัปเดตหลังรีสตาร์ตระบบ...';
          verifySyncAfterReconnect(expectedSha, 1);
        });
    });

    bar.appendChild(btn);
    if (!isOnSmartUpdatesPage()) {
      var detailLink = document.createElement('a');
      detailLink.href = '/smart-updates';
      detailLink.textContent = 'รายละเอียด';
      detailLink.style.cssText =
        'border:1px solid rgba(148,163,184,0.45);border-radius:8px;padding:6px 10px;background:transparent;color:#e2e8f0;' +
        'text-decoration:none;font-weight:500;font-size:12px;cursor:pointer;white-space:nowrap;';
      bar.appendChild(detailLink);
    }
    bar.appendChild(closeBtn);
    removeLocalUpdateBanner();
    getToastStack().appendChild(bar);
    setUpdateTitleBadge(true);
    triggerDesktopNotification('gh-' + incomingSha, 'พบ Commit ใหม่บน GitHub', buildGithubAlertMessage(gh));
  }

  function clearGithubReconnectTimer() {
    if (githubReconnectTimer) {
      window.clearTimeout(githubReconnectTimer);
      githubReconnectTimer = null;
    }
  }

  function disconnectGithubStream() {
    githubStreamAllowed = false;
    clearGithubReconnectTimer();
    if (githubEventSource) {
      try {
        githubEventSource.close();
      } catch (e) {}
      githubEventSource = null;
    }
  }

  function scheduleGithubStreamReconnect() {
    if (!githubStreamAllowed || githubReconnectTimer || document.hidden) return;
    var delay = Math.min(30000, 3000 * Math.pow(2, Math.min(githubReconnectAttempts, 4)));
    githubReconnectAttempts += 1;
    githubReconnectTimer = window.setTimeout(function () {
      githubReconnectTimer = null;
      if (githubStreamAllowed && !githubEventSource) {
        connectGithubStream();
      }
    }, delay);
  }

  function connectGithubStream() {
    githubStreamAllowed = true;
    if (typeof window.EventSource !== 'function') return;
    if (githubEventSource && githubEventSource.readyState !== 2) return;
    if (githubEventSource) {
      try {
        githubEventSource.close();
      } catch (e) {}
      githubEventSource = null;
    }
    clearGithubReconnectTimer();
    try {
      var es = new window.EventSource('/api/smart-update/github/stream');
      githubEventSource = es;
      es.onopen = function () {
        githubReconnectAttempts = 0;
      };
      es.onmessage = function (ev) {
        try {
          var gh = JSON.parse(ev.data);
          showGithubUpdateBanner(gh);
          if (gh && gh.localUpdate) {
            showLocalUpdateBanner(gh.localUpdate);
          }
          dispatchGithubStatusEvent(gh);
        } catch (e) {}
      };
      es.onerror = function () {
        try {
          es.close();
        } catch (e) {}
        if (githubEventSource === es) githubEventSource = null;
        scheduleGithubStreamReconnect();
      };
    } catch (e) {
      githubEventSource = null;
      scheduleGithubStreamReconnect();
    }
  }

  function checkClientVersion(force) {
    if (checkInFlight || document.hidden) return;
    var now = Date.now();
    if (!force && lastClientCheckAt > 0 && now - lastClientCheckAt < MIN_CHECK_GAP_MS) return;
    lastClientCheckAt = now;
    checkInFlight = true;
    fetch('/api/smart-update/client-version', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: getSessionHeaders(),
    })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (data) {
        if (!data || !data.ok) return;
        if (!initialReleaseId) {
          initialReleaseId = data.frontendReleaseId;
          initialVersion = data.frontendVersion;
          if (data.maintenanceMode) {
            showUpdateBanner(data.frontendVersion, data.frontendReleaseId, true, data.maintenanceMessage);
          }
        } else if (data.maintenanceMode) {
          showUpdateBanner(data.frontendVersion, data.frontendReleaseId, true, data.maintenanceMessage);
        } else if (data.frontendReleaseId && data.frontendReleaseId !== initialReleaseId) {
          showUpdateBanner(data.frontendVersion || initialVersion, data.frontendReleaseId, false, '');
        }

        if (data.isAdmin) {
          connectGithubStream();
          if (data.githubUpdate) {
            showGithubUpdateBanner(data.githubUpdate);
            dispatchGithubStatusEvent(data.githubUpdate);
          } else if (!githubSyncInFlight && !githubSyncDone) {
            removeGithubBanner();
          }
          if (data.localUpdate) {
            showLocalUpdateBanner(data.localUpdate);
          } else {
            removeLocalUpdateBanner();
          }
        } else {
          disconnectGithubStream();
          if (!githubSyncInFlight && !githubSyncDone) {
            removeGithubBanner();
          }
          removeLocalUpdateBanner();
        }
      })
      .catch(function () {
        // ignore network hiccups
      })
      .finally(function () {
        checkInFlight = false;
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      checkClientVersion(true);
      window.setInterval(function () { checkClientVersion(false); }, POLL_INTERVAL_MS);
    });
  } else {
    checkClientVersion(true);
    window.setInterval(function () { checkClientVersion(false); }, POLL_INTERVAL_MS);
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      if (githubStreamAllowed && (!githubEventSource || githubEventSource.readyState === 2)) {
        connectGithubStream();
      }
      checkClientVersion(false);
    }
  });
  window.addEventListener('focus', function () {
    if (githubStreamAllowed && (!githubEventSource || githubEventSource.readyState === 2)) {
      connectGithubStream();
    }
    checkClientVersion(false);
  });
  window.addEventListener('online', function () {
    if (githubStreamAllowed) {
      githubReconnectAttempts = 0;
      connectGithubStream();
    }
    checkClientVersion(true);
  });
  window.addEventListener('pagehide', disconnectGithubStream);
  window.addEventListener('beforeunload', disconnectGithubStream);
})();
