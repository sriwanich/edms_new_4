import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ejs from 'ejs';
import type { Request } from 'express';
import { checkRequestOriginSecurity, hasPermission } from '../src/middleware/auth.ts';
import {
  computeBufferSha256,
  copyRecursivePreservingModes,
  isProtectedPath,
  resolveConfinedPath,
  verifySha256,
} from '../src/smartUpdate/security.ts';
import { resolveWebAuthnContext, sanitizePasskeyName } from '../src/services/passkeyService.ts';
import { isAllowedSameOriginMutation } from '../src/services/socialOAuthService.ts';
import { generateTotpSecret } from '../src/services/totpService.ts';
import { getStartupSecretWarnings, runDiskHygieneMaintenance } from '../src/services/systemHealthAlertService.ts';
import { createDefaultUserManual, filterManualChaptersForUser } from '../src/utils/manualDefaults.ts';
import { createDefaultLegalDocuments, formatLegalContentToHtml } from '../src/utils/legalDefaults.ts';
import type { LegalDocumentsConfig, RolePermissionsMap, UserManualConfig } from '../src/types.ts';

interface TestResult {
  name: string;
  ok: boolean;
  detail?: string;
}

const results: TestResult[] = [];

async function runCheck(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail });
    console.error(`  [FAIL] ${name}: ${detail}`);
  }
}

function collectEjsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectEjsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ejs')) {
      out.push(full);
    }
  }
  return out.sort();
}

function makeMockRequest(opts: {
  method?: string;
  path?: string;
  headers?: Record<string, string>;
}): Request {
  const hdrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.headers || {})) {
    hdrs[k.toLowerCase()] = v;
  }
  return {
    method: opts.method || 'POST',
    path: opts.path || '/api/events',
    headers: hdrs,
    get(name: string) {
      return hdrs[name.toLowerCase()];
    },
  } as unknown as Request;
}

async function main(): Promise<void> {
  const requireLive = process.argv.includes('--require-live');
  const port = Number(process.env.PORT || process.env.DEFAULT_APP_PORT || 3000) || 3000;
  const baseUrl = `http://127.0.0.1:${port}`;

  console.log('\n=== DPMPRY Automated Smoke & Security Test Suite ===\n');

  await runCheck('EJS syntax & compilation for all views/*.ejs and views/partials/*.ejs', () => {
    const viewsDir = path.resolve(process.cwd(), 'views');
    const files = collectEjsFiles(viewsDir);
    assert.ok(files.length > 0, 'No EJS files found in views/');
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      ejs.compile(src, { filename: file });
    }
  });

  await runCheck('RBAC permissions matrix enforces admin vs user privileges', () => {
    assert.equal(hasPermission('admin', 'manage_system_settings'), true);
    assert.equal(hasPermission('admin', 'manage_smart_updates'), true);
    assert.equal(hasPermission('admin', 'clear_system_cache'), true);
    assert.equal(hasPermission('user', 'manage_system_settings'), false);
    assert.equal(hasPermission('user', 'manage_smart_updates'), false);
    assert.equal(hasPermission('user', 'page_home'), true);
  });

  await runCheck('verifyRequestOrigin blocks Origin: null, Sec-Fetch-Site: cross-site, and foreign origins', () => {
    const nullOrigin = checkRequestOriginSecurity(
      makeMockRequest({
        method: 'POST',
        path: '/api/system/reboot',
        headers: { host: 'schedule.dpmpry.online', origin: 'null' },
      })
    );
    assert.equal(nullOrigin.allowed, false);

    const evilOrigin = checkRequestOriginSecurity(
      makeMockRequest({
        method: 'POST',
        path: '/api/events/1',
        headers: { host: 'schedule.dpmpry.online', origin: 'https://evil.example' },
      })
    );
    assert.equal(evilOrigin.allowed, false);

    const crossSiteFetch = checkRequestOriginSecurity(
      makeMockRequest({
        method: 'POST',
        path: '/api/profile/update',
        headers: { host: 'schedule.dpmpry.online', 'sec-fetch-site': 'cross-site' },
      })
    );
    assert.equal(crossSiteFetch.allowed, false);

    const evilReferer = checkRequestOriginSecurity(
      makeMockRequest({
        method: 'POST',
        path: '/api/profile/update',
        headers: { host: 'schedule.dpmpry.online', referer: 'https://evil.example/csrf.html' },
      })
    );
    assert.equal(evilReferer.allowed, false);

    const sameOrigin = checkRequestOriginSecurity(
      makeMockRequest({
        method: 'POST',
        path: '/api/system/reboot',
        headers: { host: 'schedule.dpmpry.online', origin: 'https://schedule.dpmpry.online', 'sec-fetch-site': 'same-origin' },
      })
    );
    assert.equal(sameOrigin.allowed, true);

    const publicApiWithKey = checkRequestOriginSecurity(
      makeMockRequest({
        method: 'POST',
        path: '/api/v1/events',
        headers: { host: 'schedule.dpmpry.online', origin: 'https://partner.example', 'x-api-key': 'test-key' },
      })
    );
    assert.equal(publicApiWithKey.allowed, true);
  });

  await runCheck('isAllowedSameOriginMutation enforces strict CSRF while supporting Referer & AI Studio preview', () => {
    assert.equal(
      isAllowedSameOriginMutation(
        makeMockRequest({
          path: '/api/auth/passkey/register/options',
          headers: { host: 'schedule.dpmpry.online', origin: 'null' },
        })
      ),
      false
    );
    assert.equal(
      isAllowedSameOriginMutation(
        makeMockRequest({
          path: '/api/system/reboot',
          headers: { host: 'schedule.dpmpry.online', 'sec-fetch-site': 'cross-site' },
        })
      ),
      false
    );
    assert.equal(
      isAllowedSameOriginMutation(
        makeMockRequest({
          path: '/api/auth/passkey/login/verify',
          headers: { host: 'schedule.dpmpry.online', origin: 'https://attacker.example' },
        })
      ),
      false
    );
    assert.equal(
      isAllowedSameOriginMutation(
        makeMockRequest({
          path: '/api/auth/passkey/login/verify',
          headers: { host: 'schedule.dpmpry.online', referer: 'https://attacker.example/form.html' },
        })
      ),
      false
    );
    assert.equal(
      isAllowedSameOriginMutation(
        makeMockRequest({
          path: '/api/auth/passkey/register/options',
          headers: { host: 'schedule.dpmpry.online', referer: 'https://schedule.dpmpry.online/setting' },
        })
      ),
      true
    );
    assert.equal(
      isAllowedSameOriginMutation(
        makeMockRequest({
          path: '/api/auth/passkey/register/options',
          headers: {
            host: 'localhost:8080',
            origin: 'https://ais-dev-demo.asia-northeast1.run.app',
          },
        })
      ),
      true
    );
  });

  await runCheck('Smart Update path confinement, protected path guards, and SHA-256 verification', () => {
    const root = process.cwd();
    assert.throws(() => resolveConfinedPath(root, '../../etc/passwd'));
    assert.throws(() => resolveConfinedPath(root, '../outside.txt'));
    const safeResolved = resolveConfinedPath(root, 'public/passkey-client.js');
    assert.ok(safeResolved.endsWith(path.join('public', 'passkey-client.js')));

    assert.equal(isProtectedPath('.env'), true);
    assert.equal(isProtectedPath('data/schedule_store.json'), true);
    assert.equal(isProtectedPath('uploads/avatar.webp'), true);
    assert.equal(isProtectedPath('.git/config'), true);
    assert.equal(isProtectedPath('src/routes/api.ts'), false);

    const digest = computeBufferSha256('dpmpry-smoke-check');
    assert.equal(verifySha256(digest, digest), true);
    assert.equal(verifySha256(digest, '0'.repeat(64)), false);

    // Verify copyRecursivePreservingModes preserves setgid (2775) and group-write (664)
    const tmpBase = path.join(root, 'tmp', `perm_test_${Date.now()}`);
    const srcDir = path.join(tmpBase, 'src', 'aistudio');
    const dstDir = path.join(tmpBase, 'dst');
    try {
      fs.mkdirSync(srcDir, { recursive: true });
      fs.chmodSync(srcDir, 0o2775);
      const srcFile = path.join(srcDir, 'sample.txt');
      fs.writeFileSync(srcFile, 'ok');
      fs.chmodSync(srcFile, 0o664);

      copyRecursivePreservingModes(path.join(tmpBase, 'src'), dstDir);
      const copiedDirMode = fs.statSync(path.join(dstDir, 'aistudio')).mode & 0o7777;
      const copiedFileMode = fs.statSync(path.join(dstDir, 'aistudio', 'sample.txt')).mode & 0o7777;
      assert.equal(copiedDirMode & 0o0775, 0o0775, `Expected group-writable dir mode, got ${copiedDirMode.toString(8)}`);
      assert.equal(copiedDirMode & 0o2000, 0o2000, `Expected setgid bit preserved, got ${copiedDirMode.toString(8)}`);
      assert.equal(copiedFileMode & 0o0664, 0o0664, `Expected 0664 file mode, got ${copiedFileMode.toString(8)}`);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  await runCheck('Passkey & TOTP helper sanity checks', () => {
    const secret = generateTotpSecret();
    assert.ok(secret.length >= 16);
    assert.equal(sanitizePasskeyName('  iPhone (Face ID)\u0000\n  '), 'iPhone (Face ID)');
    assert.equal(sanitizePasskeyName('A'.repeat(80)).length, 60);
    const ctx = resolveWebAuthnContext(
      makeMockRequest({
        method: 'GET',
        path: '/api/auth/passkey/list',
        headers: {
          'x-forwarded-host': 'schedule.dpmpry.online',
          'x-forwarded-proto': 'https',
        },
      })
    );
    assert.equal(ctx.rpID, 'schedule.dpmpry.online');
    assert.ok(ctx.expectedOrigins.includes('https://schedule.dpmpry.online'));
  });

  await runCheck('Disk hygiene maintenance & startup secret check execute safely', () => {
    const summary = runDiskHygieneMaintenance();
    assert.ok(summary.removedStagingDirs >= 0);
    assert.ok(summary.removedTempFiles >= 0);
    assert.ok(summary.prunedSessions >= 0);
    const missing = getStartupSecretWarnings();
    assert.ok(Array.isArray(missing));
  });

  await runCheck('User manual covers PC & Mobile, all screenshots exist, and zero raw routes leak in copy', () => {
    const forbiddenPattern =
      /(\/desktop|\/mobile|\/dashboard|\/m_dashboard|\/manage|\/m_manage|\/report|\/shows|\/login|\/forgot-password|\/calendar|\/cards|\/privacy|\/persons|\/positions|\/duty-status|\/ceremonial-teams|\/departments|\/chairman|\/dress|\/categories|\/integrations|\/api-management|\/setting|\/permissions|\/online-users|\/audit|\/system-settings|\/backup|\/duplicate-files|\/smart-updates|\/changelogs|\/add_changelog|\/manual|#tab-|\?tab=|\?format=|\.php|:id|หน้า หน้า)/i;

    const verifyManual = (label: string, manual: UserManualConfig) => {
      assert.equal(manual.chapters.length, 11, `${label}: expected 11 chapters`);
      const textFields: Array<[string, string | undefined]> = [
        [`${label}.title`, manual.title],
        [`${label}.subtitle`, manual.subtitle],
        [`${label}.intro`, manual.intro],
      ];
      let hasMobileShots = 0;
      let hasDesktopShots = 0;
      for (const ch of manual.chapters) {
        textFields.push(
          [`${label}.${ch.id}.title`, ch.title],
          [`${label}.${ch.id}.subtitle`, ch.subtitle],
          [`${label}.${ch.id}.summary`, ch.summary],
          [`${label}.${ch.id}.route_label`, ch.route_label],
          [`${label}.${ch.id}.notes`, ch.notes]
        );
        for (const st of ch.steps || []) {
          textFields.push(
            [`${label}.${ch.id}.${st.id}.title`, st.title],
            [`${label}.${ch.id}.${st.id}.detail`, st.detail],
            [`${label}.${ch.id}.${st.id}.tip`, st.tip],
            [`${label}.${ch.id}.${st.id}.warning`, st.warning]
          );
        }
        for (const sy of ch.ui_symbols || []) {
          textFields.push(
            [`${label}.${ch.id}.${sy.id}.label`, sy.label],
            [`${label}.${ch.id}.${sy.id}.meaning`, sy.meaning]
          );
        }
        for (const ss of ch.screenshots || []) {
          if (ss.viewport === 'mobile') hasMobileShots++;
          else hasDesktopShots++;
          textFields.push(
            [`${label}.${ch.id}.${ss.id}.title`, ss.title],
            [`${label}.${ch.id}.${ss.id}.caption`, ss.caption]
          );
          for (const an of ss.annotations || []) {
            textFields.push(
              [`${label}.${ch.id}.${ss.id}.${an.id}.title`, an.title],
              [`${label}.${ch.id}.${ss.id}.${an.id}.detail`, an.detail]
            );
          }
          if (ss.image_url) {
            const diskPath = path.join(process.cwd(), 'public', ss.image_url.replace(/^\/+/, ''));
            assert.equal(fs.existsSync(diskPath), true, `${label}: missing screenshot file ${diskPath}`);
            assert.ok(fs.statSync(diskPath).size > 1024, `${label}: empty screenshot file ${diskPath}`);
          }
        }
      }
      assert.ok(hasDesktopShots >= 30, `${label}: expected desktop screenshots`);
      assert.ok(hasMobileShots >= 15, `${label}: expected mobile screenshots`);
      for (const [loc, val] of textFields) {
        if (!val) continue;
        const m = val.match(forbiddenPattern);
        assert.equal(m, null, `${loc} contains forbidden token "${m?.[0]}"`);
      }
    };

    const defaults = createDefaultUserManual();
    verifyManual('defaults', defaults);

    const storePath = path.join(process.cwd(), 'data', 'schedule_store.json');
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as { user_manual?: UserManualConfig };
      if (parsed.user_manual) {
        verifyManual('persisted_store', parsed.user_manual);
      }
    }

    const emptyPerms = { admin: {}, editor: {}, user: {} } as RolePermissionsMap;
    const deskFiltered = filterManualChaptersForUser(defaults, { role: 'admin' }, emptyPerms, {
      previewScope: 'all',
      allowPreview: true,
      deviceMode: 'desktop',
    });
    const mobFiltered = filterManualChaptersForUser(defaults, { role: 'admin' }, emptyPerms, {
      previewScope: 'all',
      allowPreview: true,
      deviceMode: 'mobile',
    });
    for (const ch of deskFiltered.chapters) {
      assert.ok(ch.screenshots.length > 0, `desktop ${ch.id} should have desktop shots`);
      assert.ok(ch.screenshots.every((s) => s.viewport !== 'mobile'), `desktop ${ch.id} leaked mobile shot`);
      assert.ok(!ch.renderedSteps.some((s) => s.id === 'prof-s4'), `desktop ${ch.id} leaked mobile-only step`);
    }
    for (const ch of mobFiltered.chapters) {
      assert.ok(ch.screenshots.length > 0, `mobile ${ch.id} should have mobile shots`);
      assert.ok(ch.screenshots.every((s) => s.viewport === 'mobile'), `mobile ${ch.id} leaked desktop shot`);
    }
  });

  await runCheck('Legal documents (Privacy / Terms / Cookie) are comprehensive, render tables safely, and contain zero raw routes', () => {
    const forbiddenPattern =
      /(\/desktop|\/mobile|\/dashboard|\/m_dashboard|\/manage|\/m_manage|\/report|\/shows|\/login|\/forgot-password|\/calendar|\/cards|\/privacy|\/terms|\/cookie|\/persons|\/positions|\/duty-status|\/ceremonial-teams|\/departments|\/chairman|\/dress|\/categories|\/integrations|\/api-management|\/setting|\/permissions|\/online-users|\/audit|\/system-settings|\/backup|\/duplicate-files|\/smart-updates|\/changelogs|\/add_changelog|\/manual|\/api\/|#tab-|\?tab=|\?format=|\?doc=|\.php|\.tar|\.sql|\.json|\.mjs|\.webp|:id|หน้า หน้า)/i;

    const verifyLegal = (label: string, docs: LegalDocumentsConfig) => {
      assert.ok(docs.privacy && docs.privacy.sections.length >= 9, `${label}: expected >= 9 privacy sections`);
      assert.ok(docs.terms && docs.terms.sections.length >= 9, `${label}: expected >= 9 terms sections`);
      assert.ok(docs.cookie && docs.cookie.sections.length >= 7, `${label}: expected >= 7 cookie sections`);
      for (const key of ['privacy', 'terms', 'cookie'] as const) {
        const doc = docs[key];
        if (!doc) continue;
        assert.equal(doc.version, '2.0', `${label}.${key}: expected version 2.0`);
        const fields: Array<[string, string | undefined]> = [
          [`${label}.${key}.title`, doc.title],
          [`${label}.${key}.subtitle`, doc.subtitle],
          [`${label}.${key}.summary`, doc.summary],
        ];
        for (const sec of doc.sections) {
          fields.push([`${label}.${key}.${sec.id}.heading`, sec.heading]);
          fields.push([`${label}.${key}.${sec.id}.content`, sec.content]);
        }
        for (const [loc, val] of fields) {
          if (!val) continue;
          const m = val.match(forbiddenPattern);
          assert.equal(m, null, `${loc} contains forbidden token "${m?.[0]}"`);
        }
      }
      assert.ok(
        formatLegalContentToHtml(docs.cookie!.sections[3].content).includes('<table class="lg-table">'),
        `${label}: cookie summary table did not render`
      );
      assert.ok(
        !formatLegalContentToHtml('<script>alert(1)</script>').includes('<script>'),
        `${label}: formatLegalContentToHtml failed to escape raw HTML`
      );
    };

    verifyLegal('defaults', createDefaultLegalDocuments());

    const storePath = path.join(process.cwd(), 'data', 'schedule_store.json');
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as { legal_documents?: LegalDocumentsConfig };
      if (parsed.legal_documents) {
        verifyLegal('persisted_store', parsed.legal_documents);
      }
    }
  });

  let liveReachable = false;
  try {
    const probe = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(1500) });
    liveReachable = probe.ok;
  } catch {
    liveReachable = false;
  }

  if (liveReachable || requireLive) {
    await runCheck(`Live HTTP smoke check (${baseUrl}/healthz, headers, auth & CSRF guards)`, async () => {
      const hz = await fetch(`${baseUrl}/healthz`);
      assert.equal(hz.status, 200);
      const hzJson = (await hz.json()) as { status?: string };
      assert.equal(hzJson.status, 'ok');

      const loginResp = await fetch(`${baseUrl}/login`, { redirect: 'manual' });
      assert.equal(loginResp.status, 200);
      assert.ok(loginResp.headers.get('content-security-policy'), 'Missing Content-Security-Policy header');
      assert.equal(loginResp.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(loginResp.headers.get('permissions-policy'), 'Missing Permissions-Policy header');

      const nullOriginPost = await fetch(`${baseUrl}/api/system/reboot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'null',
        },
        body: JSON.stringify({ mode: 'os' }),
      });
      assert.equal(nullOriginPost.status, 403);

      const unauthReboot = await fetch(`${baseUrl}/api/system/reboot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ mode: 'os' }),
      });
      assert.ok([401, 403].includes(unauthReboot.status), `Expected 401/403, got ${unauthReboot.status}`);

      const unauthPasskey = await fetch(`${baseUrl}/api/auth/passkey/list`, {
        headers: { Accept: 'application/json' },
      });
      assert.equal(unauthPasskey.status, 401);

      const manualDeskResp = await fetch(`${baseUrl}/manual?device=desktop`);
      assert.equal(manualDeskResp.status, 200);
      const deskHtml = await manualDeskResp.text();
      assert.ok(deskHtml.includes('ch01_desktop.webp'), 'Expected desktop screenshot in /manual?device=desktop');
      assert.ok(!deskHtml.includes('ch01_mobile.webp'), 'Desktop manual must not include mobile screenshots');

      const manualMobResp = await fetch(`${baseUrl}/manual?device=mobile`);
      assert.equal(manualMobResp.status, 200);
      const mobHtml = await manualMobResp.text();
      assert.ok(mobHtml.includes('ch01_mobile.webp'), 'Expected mobile screenshot in /manual?device=mobile');
      assert.ok(!mobHtml.includes('ch01_desktop.webp'), 'Mobile manual must not include desktop screenshots');

      const imgResp = await fetch(`${baseUrl}/images/manual/ch01_desktop.webp`);
      assert.equal(imgResp.status, 200);
      const imgMobileResp = await fetch(`${baseUrl}/images/manual/ch02_profile_edit_mobile.webp`);
      assert.equal(imgMobileResp.status, 200);

      for (const route of ['/privacy', '/terms', '/cookie']) {
        const legalResp = await fetch(`${baseUrl}${route}`);
        assert.equal(legalResp.status, 200, `Expected 200 for ${route}`);
        const html = await legalResp.text();
        assert.ok(html.includes('v2.0'), `Expected v2.0 badge on ${route}`);
      }
    });
  } else {
    console.log(`  [SKIP] Live HTTP checks skipped (${baseUrl} is not currently listening; pass --require-live to enforce)`);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

void main();
