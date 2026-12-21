/**
 * Standalone Blue-Green Zero-Downtime Cluster Supervisor
 *
 * Usage:
 *   npm run start:bluegreen   (production: node dist/clusterSupervisor.js)
 *   npm run dev:bluegreen     (dev: tsx src/smartUpdate/clusterSupervisor.ts)
 *
 * Architecture:
 *   Public Proxy (0.0.0.0:3000)
 *     ├── Worker A (127.0.0.1:4101) — Current Production
 *     └── Worker B (127.0.0.1:4102) — New Release (Spawned -> 4-Gate Checked -> Traffic Switched -> Old Drained)
 */
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { spawn, ChildProcess } from 'child_process';

const PUBLIC_PORT = Number(process.env.PORT || 3000);
const SLOT_PORTS: Record<'A' | 'B', number> = { A: 4101, B: 4102 };
const IPC_TOKEN = crypto.randomBytes(24).toString('hex');
const APP_ROOT = process.cwd();

interface ManagedWorker {
  slot: 'A' | 'B';
  port: number;
  releaseId: string;
  version: string;
  releaseDir: string;
  child: ChildProcess | null;
  activeConnections: number;
  status: 'healthy' | 'starting' | 'draining' | 'unhealthy' | 'stopped';
  startedAt: string | null;
}

const workers: Record<'A' | 'B', ManagedWorker> = {
  A: {
    slot: 'A',
    port: SLOT_PORTS.A,
    releaseId: 'core-initial',
    version: 'current',
    releaseDir: APP_ROOT,
    child: null,
    activeConnections: 0,
    status: 'stopped',
    startedAt: null,
  },
  B: {
    slot: 'B',
    port: SLOT_PORTS.B,
    releaseId: 'standby',
    version: 'standby',
    releaseDir: APP_ROOT,
    child: null,
    activeConnections: 0,
    status: 'stopped',
    startedAt: null,
  },
};

let activeSlot: 'A' | 'B' = 'A';
let previousSlot: 'A' | 'B' | null = null;
let supervisorUrl = '';

function resolveEntry(dir: string): { cmd: string; args: string[] } {
  const distServer = path.join(dir, 'dist', 'server.js');
  if (fs.existsSync(distServer)) {
    return { cmd: process.execPath, args: [distServer] };
  }
  const tsxBin = path.join(dir, 'node_modules', '.bin', 'tsx');
  const tsServer = path.join(dir, 'server.ts');
  if (fs.existsSync(tsxBin) && fs.existsSync(tsServer)) {
    return { cmd: tsxBin, args: [tsServer] };
  }
  return { cmd: process.execPath, args: [path.join(dir, 'app.js')] };
}

function httpGetJson(url: string, timeoutMs = 2000): Promise<{ status: number; json?: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        const data = Buffer.concat(chunks).toString('utf8');
        try {
          resolve({ status: res.statusCode || 0, json: JSON.parse(data) as Record<string, unknown> });
        } catch {
          resolve({ status: res.statusCode || 0 });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

async function waitForWorkerReady(port: number): Promise<boolean> {
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 30; i++) {
    try {
      const hz = await httpGetJson(`${base}/healthz`, 1200);
      if (hz.status === 200 && hz.json?.status === 'ok') {
        const probe = await httpGetJson(`${base}/api/smart-update/worker-probe`, 2500);
        if (probe.status === 200 && probe.json?.ok && probe.json.dbReady && probe.json.authReady) {
          return true;
        }
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

function spawnSlot(slot: 'A' | 'B', releaseDir: string, releaseId: string, version: string): ManagedWorker {
  const w = workers[slot];
  if (w.child && !w.child.killed) {
    try {
      w.child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  const entry = resolveEntry(releaseDir);
  w.releaseDir = releaseDir;
  w.releaseId = releaseId;
  w.version = version;
  w.status = 'starting';
  w.startedAt = new Date().toISOString();

  const child = spawn(entry.cmd, entry.args, {
    cwd: releaseDir,
    env: {
      ...process.env,
      PORT: String(w.port),
      SMART_UPDATE_SUPERVISOR: '1',
      SMART_UPDATE_SLOT: slot,
      SMART_UPDATE_SUPERVISOR_URL: supervisorUrl,
      SMART_UPDATE_IPC_TOKEN: IPC_TOKEN,
    },
    stdio: 'inherit',
  });

  child.on('exit', () => {
    if (w.child === child) {
      w.child = null;
      w.status = 'stopped';
    }
  });

  w.child = child;
  return w;
}

async function drainAndStopSlot(slot: 'A' | 'B', timeoutMs = 10000): Promise<void> {
  const w = workers[slot];
  w.status = 'draining';
  const start = Date.now();
  while (w.activeConnections > 0 && Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 50));
  }
  if (w.child && !w.child.killed) {
    w.child.kill('SIGTERM');
  }
  w.status = 'stopped';
}

function buildStatusPayload() {
  const mk = (s: 'A' | 'B') => ({
    slot: s,
    role: activeSlot === s ? 'production' : workers[s].status === 'draining' ? 'draining' : 'standby',
    pid: workers[s].child?.pid || null,
    port: workers[s].port,
    releaseId: workers[s].releaseId,
    version: workers[s].version,
    status: workers[s].status,
    activeConnections: workers[s].activeConnections,
    startedAt: workers[s].startedAt,
    lastHealthCheckAt: new Date().toISOString(),
    checks: {
      httpHealth: workers[s].status === 'healthy',
      dbConnectivity: workers[s].status === 'healthy',
      apiCompatibility: workers[s].status === 'healthy',
      authSystem: workers[s].status === 'healthy',
    },
  });
  return {
    activeSlot,
    currentReleaseDir: workers[activeSlot].releaseDir,
    previousReleaseDir: previousSlot ? workers[previousSlot].releaseDir : null,
    slotA: mk('A'),
    slotB: mk('B'),
  };
}

// Internal loopback IPC control server
const controlServer = http.createServer((req, res) => {
  const token = String(req.headers['x-supervisor-token'] || '');
  if (token !== IPC_TOKEN) {
    res.writeHead(403, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, message: 'Forbidden' }));
    return;
  }

  if (req.method === 'GET' && req.url === '/__supervisor/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, state: buildStatusPayload() }));
    return;
  }

  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
  req.on('end', async () => {
    const body = Buffer.concat(chunks).toString('utf8');
    let parsed: Record<string, unknown> = {};
    try {
      parsed = body ? (JSON.parse(body) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (req.method === 'POST' && req.url === '/__supervisor/switch') {
      const standbySlot: 'A' | 'B' = activeSlot === 'A' ? 'B' : 'A';
      const oldSlot = activeSlot;
      const releaseDir = String(parsed.releaseDir || APP_ROOT);
      const releaseId = String(parsed.releaseId || `rel-${Date.now()}`);
      const version = String(parsed.version || 'next');

      const nextWorker = spawnSlot(standbySlot, releaseDir, releaseId, version);
      const ready = await waitForWorkerReady(nextWorker.port);
      if (!ready) {
        if (nextWorker.child && !nextWorker.child.killed) nextWorker.child.kill('SIGTERM');
        nextWorker.status = 'unhealthy';
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: `Worker ${standbySlot} failed readiness checks — kept Worker ${oldSlot}` }));
        return;
      }

      nextWorker.status = 'healthy';
      previousSlot = oldSlot;
      activeSlot = standbySlot;
      void drainAndStopSlot(oldSlot, 10000);

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, activeSlot, previousSlot, state: buildStatusPayload() }));
      return;
    }

    if (req.method === 'POST' && req.url === '/__supervisor/rollback') {
      if (!previousSlot) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'No previous worker release available for rollback' }));
        return;
      }
      const targetSlot = previousSlot;
      const curSlot = activeSlot;
      const prevMeta = workers[targetSlot];
      const restored = spawnSlot(targetSlot, prevMeta.releaseDir, prevMeta.releaseId, prevMeta.version);
      const ready = await waitForWorkerReady(restored.port);
      if (!ready) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'Previous worker failed rollback startup' }));
        return;
      }
      restored.status = 'healthy';
      previousSlot = curSlot;
      activeSlot = targetSlot;
      void drainAndStopSlot(curSlot, 8000);

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: `Rolled back traffic to Worker ${targetSlot} (${prevMeta.releaseId})`, state: buildStatusPayload() }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, message: 'Unknown supervisor command' }));
  });
});

// Public Zero-Downtime Reverse Proxy
const proxyServer = http.createServer((req, res) => {
  const slot = activeSlot;
  const worker = workers[slot];
  if (worker.status !== 'healthy') {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, message: 'Service warming up' }));
    return;
  }

  worker.activeConnections++;
  let cleaned = false;
  const cleanup = () => {
    if (!cleaned) {
      cleaned = true;
      worker.activeConnections = Math.max(0, worker.activeConnections - 1);
    }
  };
  res.on('close', cleanup);
  res.on('finish', cleanup);

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: worker.port,
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        'x-forwarded-host': req.headers.host || '',
      },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', () => {
    cleanup();
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
    }
    res.end(JSON.stringify({ ok: false, message: 'Upstream worker error' }));
  });

  req.pipe(proxyReq);
});

async function main() {
  await new Promise<void>((resolve) => {
    controlServer.listen(0, '127.0.0.1', () => {
      const addr = controlServer.address();
      const ctlPort = typeof addr === 'object' && addr ? addr.port : 0;
      supervisorUrl = `http://127.0.0.1:${ctlPort}`;
      resolve();
    });
  });

  const wA = spawnSlot('A', APP_ROOT, 'core-initial', 'current');
  const ready = await waitForWorkerReady(wA.port);
  if (!ready) {
    console.error('[BlueGreenSupervisor] Initial Worker A failed readiness checks');
    process.exit(1);
  }
  wA.status = 'healthy';

  proxyServer.listen(PUBLIC_PORT, '0.0.0.0', () => {
    console.log(`[BlueGreenSupervisor] Public proxy listening on http://0.0.0.0:${PUBLIC_PORT} -> Worker A (:${wA.port})`);
  });
}

function shutdown() {
  for (const s of ['A', 'B'] as const) {
    if (workers[s].child && !workers[s].child!.killed) {
      workers[s].child!.kill('SIGTERM');
    }
  }
  proxyServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

void main();
