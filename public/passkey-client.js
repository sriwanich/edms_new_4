(function (global) {
  'use strict';

  var activeConditionalAbort = null;

  function isPasskeySupported() {
    return Boolean(
      global.isSecureContext &&
      global.PublicKeyCredential &&
      global.navigator &&
      global.navigator.credentials &&
      typeof global.navigator.credentials.create === 'function' &&
      typeof global.navigator.credentials.get === 'function'
    );
  }

  async function isConditionalMediationAvailable() {
    if (!isPasskeySupported()) return false;
    if (typeof global.PublicKeyCredential.isConditionalMediationAvailable !== 'function') {
      return false;
    }
    try {
      return Boolean(await global.PublicKeyCredential.isConditionalMediationAvailable());
    } catch (_) {
      return false;
    }
  }

  function base64UrlToUint8Array(base64url) {
    var clean = String(base64url || '').replace(/-/g, '+').replace(/_/g, '/');
    var pad = clean.length % 4;
    if (pad) clean += '='.repeat(4 - pad);
    var binary = global.atob(clean);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function bufferToBase64Url(buffer) {
    if (!buffer) return undefined;
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var binary = '';
    for (var i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return global.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function getSidHeaders(extra) {
    var headers = Object.assign({
      'Accept': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    }, extra || {});
    try {
      var sid = global.sessionStorage ? global.sessionStorage.getItem('dpmpry_sid') : '';
      if (sid) headers['X-Session-Id'] = sid;
    } catch (_) {}
    return headers;
  }

  function extractApiError(resp, data, fallbackMsg) {
    var rawMsg = data && typeof data.message === 'string' ? data.message : '';
    if (resp && resp.status === 404) {
      return 'ยังไม่พบ API Passkey บนเซิร์ฟเวอร์ (404) — หากเพิ่งอัปเดตระบบ กรุณาอัปเดต Backend Core หรือรีสตาร์ท Node.js ใหม่อีกครั้ง';
    }
    return rawMsg || fallbackMsg;
  }

  function abortConditionalAutofill() {
    if (activeConditionalAbort) {
      try { activeConditionalAbort.abort(); } catch (_) {}
      activeConditionalAbort = null;
    }
  }

  function mapWebAuthnError(err, mode) {
    if (!err) return 'ไม่สามารถใช้งาน Passkey ได้ กรุณาลองใหม่อีกครั้ง';
    var name = String(err.name || '');
    var msg = String(err.message || '');
    if (name === 'NotAllowedError') {
      if (mode === 'register') {
        return 'ยกเลิกการสร้าง Passkey หรือหมดเวลารอยืนยันตัวตน';
      }
      return 'ยกเลิกการยืนยัน Face ID / Passkey หรือยังไม่พบ Passkey บนอุปกรณ์นี้';
    }
    if (name === 'InvalidStateError') {
      return 'อุปกรณ์นี้ได้ลงทะเบียน Passkey สำหรับบัญชีนี้ไว้เรียบร้อยแล้ว';
    }
    if (name === 'SecurityError') {
      return 'เบราว์เซอร์ไม่อนุญาต Passkey บนการเชื่อมต่อนี้ (ต้องใช้งานผ่าน HTTPS ที่ตรงโดเมน)';
    }
    if (name === 'NotSupportedError') {
      return 'อุปกรณ์หรือเบราว์เซอร์นี้ยังไม่รองรับ Passkey / WebAuthn';
    }
    if (name === 'AbortError') {
      return '';
    }
    return msg || 'เกิดข้อผิดพลาดในการทำงานของ Passkey';
  }

  function toPublicKeyCreationOptions(opts) {
    var publicKey = Object.assign({}, opts);
    publicKey.challenge = base64UrlToUint8Array(opts.challenge);
    if (opts.user && opts.user.id) {
      publicKey.user = Object.assign({}, opts.user, {
        id: base64UrlToUint8Array(opts.user.id),
      });
    }
    if (Array.isArray(opts.excludeCredentials)) {
      publicKey.excludeCredentials = opts.excludeCredentials.map(function (c) {
        return Object.assign({}, c, { id: base64UrlToUint8Array(c.id) });
      });
    }
    return publicKey;
  }

  function toPublicKeyRequestOptions(opts) {
    var publicKey = Object.assign({}, opts);
    publicKey.challenge = base64UrlToUint8Array(opts.challenge);
    if (Array.isArray(opts.allowCredentials)) {
      publicKey.allowCredentials = opts.allowCredentials.map(function (c) {
        return Object.assign({}, c, { id: base64UrlToUint8Array(c.id) });
      });
    }
    return publicKey;
  }

  function serializeCreationCredential(cred) {
    var resp = cred.response;
    var transports = typeof resp.getTransports === 'function' ? resp.getTransports() : undefined;
    return {
      id: cred.id,
      rawId: bufferToBase64Url(cred.rawId),
      type: cred.type || 'public-key',
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: typeof cred.getClientExtensionResults === 'function'
        ? cred.getClientExtensionResults()
        : {},
      response: {
        clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
        attestationObject: bufferToBase64Url(resp.attestationObject),
        transports: Array.isArray(transports) && transports.length > 0 ? transports : undefined,
      },
    };
  }

  function serializeAssertionCredential(cred) {
    var resp = cred.response;
    return {
      id: cred.id,
      rawId: bufferToBase64Url(cred.rawId),
      type: cred.type || 'public-key',
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: typeof cred.getClientExtensionResults === 'function'
        ? cred.getClientExtensionResults()
        : {},
      response: {
        clientDataJSON: bufferToBase64Url(resp.clientDataJSON),
        authenticatorData: bufferToBase64Url(resp.authenticatorData),
        signature: bufferToBase64Url(resp.signature),
        userHandle: resp.userHandle ? bufferToBase64Url(resp.userHandle) : undefined,
      },
    };
  }

  async function listPasskeys() {
    var resp = await fetch('/api/auth/passkey/list', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: getSidHeaders(),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data.ok) {
      throw new Error(extractApiError(resp, data, 'ไม่สามารถโหลดรายการ Passkey ได้'));
    }
    return data;
  }

  async function registerPasskey(customName) {
    if (!isPasskeySupported()) {
      throw new Error('เบราว์เซอร์หรือการเชื่อมต่อนี้ไม่รองรับการสร้าง Passkey (ต้องใช้ HTTPS)');
    }
    abortConditionalAutofill();

    var optResp = await fetch('/api/auth/passkey/register/options', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getSidHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: customName || '' }),
    });
    var optData = await optResp.json().catch(function () { return {}; });
    if (!optResp.ok || !optData.ok || !optData.options) {
      throw new Error(extractApiError(optResp, optData, 'ไม่สามารถเริ่มลงทะเบียน Passkey ได้'));
    }

    var credential;
    try {
      credential = await global.navigator.credentials.create({
        publicKey: toPublicKeyCreationOptions(optData.options),
      });
    } catch (err) {
      var mapped = mapWebAuthnError(err, 'register');
      throw new Error(mapped || 'ไม่สามารถสร้าง Passkey ได้');
    }

    if (!credential) {
      throw new Error('ไม่ได้รับข้อมูล Passkey จากอุปกรณ์');
    }

    var verResp = await fetch('/api/auth/passkey/register/verify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getSidHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        challengeId: optData.challengeId,
        name: customName || '',
        credential: serializeCreationCredential(credential),
      }),
    });
    var verData = await verResp.json().catch(function () { return {}; });
    if (!verResp.ok || !verData.ok) {
      throw new Error(extractApiError(verResp, verData, 'ไม่สามารถยืนยันและบันทึก Passkey ได้'));
    }
    return verData;
  }

  async function renamePasskey(id, name) {
    var resp = await fetch('/api/auth/passkey/rename', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getSidHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: id, name: name }),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data.ok) {
      throw new Error(extractApiError(resp, data, 'เปลี่ยนชื่อ Passkey ไม่สำเร็จ'));
    }
    return data;
  }

  async function deletePasskey(id) {
    var resp = await fetch('/api/auth/passkey/delete', {
      method: 'POST',
      credentials: 'same-origin',
      headers: getSidHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id: id }),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data.ok) {
      throw new Error(extractApiError(resp, data, 'ลบ Passkey ไม่สำเร็จ'));
    }
    return data;
  }

  async function authenticateWithPasskey(opts) {
    if (!isPasskeySupported()) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับ Passkey หรือไม่ได้เชื่อมต่อผ่าน HTTPS');
    }
    abortConditionalAutofill();

    var rememberMe = Boolean(opts && opts.rememberMe);
    var optResp = await fetch('/api/auth/passkey/login/options', {
      method: 'POST',
      credentials: 'include',
      headers: getSidHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ remember_me: rememberMe }),
    });
    var optData = await optResp.json().catch(function () { return {}; });
    if (!optResp.ok || !optData.ok || !optData.options) {
      throw new Error(extractApiError(optResp, optData, 'ไม่สามารถเริ่มยืนยันตัวตนด้วย Passkey ได้'));
    }

    var credential;
    try {
      credential = await global.navigator.credentials.get({
        publicKey: toPublicKeyRequestOptions(optData.options),
      });
    } catch (err) {
      var mapped = mapWebAuthnError(err, 'authenticate');
      throw new Error(mapped || 'ยกเลิกการเข้าสู่ระบบด้วย Passkey');
    }

    if (!credential) {
      throw new Error('ไม่ได้รับการยืนยัน Passkey จากอุปกรณ์');
    }

    var verResp = await fetch('/api/auth/passkey/login/verify', {
      method: 'POST',
      credentials: 'include',
      headers: getSidHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        challengeId: optData.challengeId,
        remember_me: rememberMe,
        credential: serializeAssertionCredential(credential),
      }),
    });
    var verData = await verResp.json().catch(function () { return {}; });
    if (!verResp.ok || !verData.success) {
      throw new Error(extractApiError(verResp, verData, 'การเข้าสู่ระบบด้วย Passkey ไม่สำเร็จ'));
    }
    return verData;
  }

  async function startConditionalPasskeyLogin(opts) {
    if (!(await isConditionalMediationAvailable())) return;
    abortConditionalAutofill();

    var controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    activeConditionalAbort = controller;

    try {
      var getRemember = (opts && typeof opts.getRememberMe === 'function')
        ? opts.getRememberMe
        : function () { return false; };
      var optResp = await fetch('/api/auth/passkey/login/options', {
        method: 'POST',
        credentials: 'include',
        headers: getSidHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ remember_me: Boolean(getRemember()) }),
        signal: controller ? controller.signal : undefined,
      });
      var optData = await optResp.json().catch(function () { return {}; });
      if (!optResp.ok || !optData.ok || !optData.options) return;

      var credential = await global.navigator.credentials.get({
        mediation: 'conditional',
        publicKey: toPublicKeyRequestOptions(optData.options),
        signal: controller ? controller.signal : undefined,
      });
      if (!credential) return;

      if (opts && typeof opts.onStartVerify === 'function') opts.onStartVerify();
      var verResp = await fetch('/api/auth/passkey/login/verify', {
        method: 'POST',
        credentials: 'include',
        headers: getSidHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          challengeId: optData.challengeId,
          remember_me: Boolean(getRemember()),
          credential: serializeAssertionCredential(credential),
        }),
      });
      var verData = await verResp.json().catch(function () { return {}; });
      if (verResp.ok && verData.success) {
        if (opts && typeof opts.onSuccess === 'function') opts.onSuccess(verData);
      } else if (opts && typeof opts.onError === 'function') {
        opts.onError(new Error(verData.message || 'การเข้าสู่ระบบด้วย Passkey ไม่สำเร็จ'));
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      // Ignore silent conditional UI cancellations
    } finally {
      if (activeConditionalAbort === controller) {
        activeConditionalAbort = null;
      }
    }
  }

  function suggestDeviceName() {
    var ua = (global.navigator && global.navigator.userAgent) || '';
    if (/iPhone/i.test(ua)) return 'iPhone (Face ID)';
    if (/iPad/i.test(ua)) return 'iPad (Face ID)';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac (Touch ID)';
    if (/Android/i.test(ua)) return 'Android (Passkey)';
    if (/Windows/i.test(ua)) return 'Windows Hello';
    return 'Passkey Device';
  }

  global.DpmPasskey = {
    isSupported: isPasskeySupported,
    isConditionalMediationAvailable: isConditionalMediationAvailable,
    abortConditionalAutofill: abortConditionalAutofill,
    list: listPasskeys,
    register: registerPasskey,
    rename: renamePasskey,
    remove: deletePasskey,
    authenticate: authenticateWithPasskey,
    startConditionalLogin: startConditionalPasskeyLogin,
    suggestDeviceName: suggestDeviceName,
  };
})(window);
