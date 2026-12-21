import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface DiskUsageMetrics {
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  percent: number;
  totalLabel: string;
  usedLabel: string;
  freeLabel: string;
}

export interface NetworkIspInfo {
  ip: string;
  carrier: string;
  isp: string;
  org: string;
  asn: string;
  country: string;
  countryCode: string;
  isThai: boolean;
}

export interface BandwidthHistoryPoint {
  rxMbps: number;
  txMbps: number;
  pingMs: number | null;
  ts: number;
}

export interface NetworkBandwidthMetrics {
  rxMbps: number;
  txMbps: number;
  rxRateLabel: string;
  txRateLabel: string;
  rxTotalBytes: number;
  txTotalBytes: number;
  rxTotalLabel: string;
  txTotalLabel: string;
  pingMs: number | null;
  interfaces: string[];
  history: BandwidthHistoryPoint[];
  serverIsp: NetworkIspInfo | null;
  clientIsp: NetworkIspInfo | null;
  primaryIspLabel: string;
  secondaryIspLabel: string;
}

export interface SystemResourceMetrics {
  cpuCount: number;
  cpuModel: string;
  cpuLoad1: number;
  cpuLoad5: number;
  cpuLoad15: number;
  cpuUsagePercent: number;
  processCpuPercent: number;
  memTotalBytes: number;
  memUsedBytes: number;
  memFreeBytes: number;
  memPercent: number;
  memTotalLabel: string;
  memUsedLabel: string;
  memFreeLabel: string;
  heapUsedLabel: string;
  rssLabel: string;
  processMemPercent: number;
  osUptimeSeconds: number;
  osUptimeFormatted: string;
  processUptimeSeconds: number;
  processUptimeFormatted: string;
  platform: string;
  osName: string;
  nodeVersion: string;
  disk: DiskUsageMetrics;
  network: NetworkBandwidthMetrics;
}

function readCpuTotals(): { active: number; total: number } {
  const cpus = os.cpus();
  let active = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    const sum = t.user + t.nice + t.sys + t.idle + t.irq;
    active += t.user + t.nice + t.sys + t.irq;
    total += sum;
  }
  return { active, total };
}

let lastCpuSample = readCpuTotals();
let lastProcUsage = process.cpuUsage();
let lastSampleAtNs = process.hrtime.bigint();
let cachedOsCpuPercent = 0;
let cachedProcCpuPercent = 0;

function sampleCpuUsage(): { osCpuPercent: number; procCpuPercent: number } {
  const nowNs = process.hrtime.bigint();
  const elapsedMs = Number(nowNs - lastSampleAtNs) / 1_000_000;
  if (elapsedMs < 1500) {
    return { osCpuPercent: cachedOsCpuPercent, procCpuPercent: cachedProcCpuPercent };
  }

  const curCpu = readCpuTotals();
  const totalDelta = curCpu.total - lastCpuSample.total;
  const activeDelta = curCpu.active - lastCpuSample.active;
  if (totalDelta > 0) {
    cachedOsCpuPercent = Math.max(0, Math.min(100, Math.round((activeDelta / totalDelta) * 100)));
  }

  const curProc = process.cpuUsage(lastProcUsage);
  const cpuCount = Math.max(1, os.cpus().length);
  const procMs = (curProc.user + curProc.system) / 1000;
  const pct = (procMs / (elapsedMs * cpuCount)) * 100;
  cachedProcCpuPercent = Math.max(0, Math.min(100, Number(pct.toFixed(1))));

  lastCpuSample = curCpu;
  lastProcUsage = process.cpuUsage();
  lastSampleAtNs = nowNs;

  return { osCpuPercent: cachedOsCpuPercent, procCpuPercent: cachedProcCpuPercent };
}

/* ── Real Network Bandwidth, Ping & Thai ISP Detection ── */
interface NetTotals {
  rxBytes: number;
  txBytes: number;
  interfaces: string[];
}

function readProcNetDev(): NetTotals {
  try {
    if (!fs.existsSync('/proc/net/dev')) {
      return { rxBytes: 0, txBytes: 0, interfaces: [] };
    }
    const lines = fs.readFileSync('/proc/net/dev', 'utf8').split('\n');
    let rxBytes = 0;
    let txBytes = 0;
    const interfaces: string[] = [];
    for (const raw of lines) {
      const idx = raw.indexOf(':');
      if (idx === -1) continue;
      const iface = raw.slice(0, idx).trim();
      if (!iface || iface === 'lo') continue;
      const cols = raw.slice(idx + 1).trim().split(/\s+/);
      if (cols.length < 9) continue;
      const rx = Number(cols[0]) || 0;
      const tx = Number(cols[8]) || 0;
      rxBytes += rx;
      txBytes += tx;
      if (rx > 0 || tx > 0) interfaces.push(iface);
    }
    return { rxBytes, txBytes, interfaces };
  } catch {
    return { rxBytes: 0, txBytes: 0, interfaces: [] };
  }
}

export function formatBandwidthRate(mbps: number): string {
  const val = Number.isFinite(mbps) && mbps > 0 ? mbps : 0;
  if (val >= 100) return `${val.toFixed(1)} Mbps`;
  if (val >= 0.05) return `${val.toFixed(2)} Mbps`;
  if (val > 0) return `${Math.max(1, Math.round(val * 1000))} Kbps`;
  return '0.00 Mbps';
}

let lastNetTotals: NetTotals = readProcNetDev();
let lastNetSampleAtNs = process.hrtime.bigint();
let cachedRxMbps = 0;
let cachedTxMbps = 0;
let cachedPingMs: number | null = null;
let lastPingCheckAt = 0;
let pingInFlight: Promise<number | null> | null = null;
const bandwidthHistory: BandwidthHistoryPoint[] = [];

function pushBandwidthHistoryPoint(rxMbps: number, txMbps: number, pingMs: number | null): void {
  bandwidthHistory.push({
    rxMbps: Number(rxMbps.toFixed(3)),
    txMbps: Number(txMbps.toFixed(3)),
    pingMs: pingMs !== null ? Math.round(pingMs) : null,
    ts: Date.now(),
  });
  if (bandwidthHistory.length > 14) {
    bandwidthHistory.splice(0, bandwidthHistory.length - 14);
  }
}

function sampleBandwidthUsage(): { rxMbps: number; txMbps: number; totals: NetTotals } {
  const nowNs = process.hrtime.bigint();
  const elapsedSec = Number(nowNs - lastNetSampleAtNs) / 1_000_000_000;
  if (elapsedSec < 1.2) {
    return { rxMbps: cachedRxMbps, txMbps: cachedTxMbps, totals: lastNetTotals };
  }

  const cur = readProcNetDev();
  const rxDelta = Math.max(0, cur.rxBytes - lastNetTotals.rxBytes);
  const txDelta = Math.max(0, cur.txBytes - lastNetTotals.txBytes);

  cachedRxMbps = Number(((rxDelta * 8) / (elapsedSec * 1_000_000)).toFixed(3));
  cachedTxMbps = Number(((txDelta * 8) / (elapsedSec * 1_000_000)).toFixed(3));

  lastNetTotals = cur;
  lastNetSampleAtNs = nowNs;
  pushBandwidthHistoryPoint(cachedRxMbps, cachedTxMbps, cachedPingMs);

  return { rxMbps: cachedRxMbps, txMbps: cachedTxMbps, totals: cur };
}

function probeSingleTcp(host: string, port: number, timeoutMs = 1500): Promise<number | null> {
  return new Promise((resolve) => {
    const startNs = process.hrtime.bigint();
    let settled = false;
    const sock = net.connect({ host, port });
    const done = (val: number | null) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve(val);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => {
      const ms = Math.max(1, Math.round(Number(process.hrtime.bigint() - startNs) / 1_000_000));
      done(ms);
    });
    sock.once('timeout', () => done(null));
    sock.once('error', () => done(null));
  });
}

async function refreshPingLatency(): Promise<number | null> {
  const now = Date.now();
  if (now - lastPingCheckAt < 18_000 && cachedPingMs !== null) {
    return cachedPingMs;
  }
  if (pingInFlight) return pingInFlight;
  pingInFlight = (async () => {
    try {
      let ms = await probeSingleTcp('1.1.1.1', 443, 1500);
      if (ms === null) ms = await probeSingleTcp('8.8.8.8', 443, 1500);
      if (ms !== null) {
        cachedPingMs = ms;
        if (bandwidthHistory.length > 0 && bandwidthHistory[bandwidthHistory.length - 1].pingMs === null) {
          bandwidthHistory[bandwidthHistory.length - 1].pingMs = ms;
        }
      }
      lastPingCheckAt = Date.now();
      return cachedPingMs;
    } finally {
      pingInFlight = null;
    }
  })();
  return pingInFlight;
}

export function normalizePublicIp(rawIp?: string): string {
  if (!rawIp) return '';
  let ip = String(rawIp).split(',')[0].trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return '';
    if (parts[0] === 192 && parts[1] === 168) return '';
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return '';
    if (parts[0] === 169 && parts[1] === 254) return '';
    return ip;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
      return '';
    }
    return ip;
  }
  return '';
}

function classifyNetworkCarrier(isp: string, org: string, asnNum: number, countryCode: string): string {
  const hay = `${isp} ${org}`.trim();
  // Thai ISPs & Mobile Networks
  if (asnNum === 45758 || asnNum === 132056 || /ais\s*fibre|super\s*broadband|\bsbn\b/i.test(hay)) {
    return 'AIS Fibre';
  }
  if (asnNum === 131445 || asnNum === 132280 || asnNum === 24378 || asnNum === 139403 || /advanced\s*wireless|\bawn\b|\bais\b/i.test(hay)) {
    return 'AIS / AWN';
  }
  if (asnNum === 17552 || asnNum === 7470 || asnNum === 132061 || asnNum === 132297 || asnNum === 24308 || /true\s*online|trueonline|true\s*internet|truemove|true\s*move|real\s*future|asia\s*infonet/i.test(hay)) {
    return 'True Online / TrueMove H';
  }
  if (asnNum === 45629 || asnNum === 132693 || asnNum === 131090 || /\b3bb\b|triple\s*t|jasmine/i.test(hay)) {
    return '3BB Broadband';
  }
  if (asnNum === 23969 || asnNum === 4651 || asnNum === 17556 || asnNum === 38040 || asnNum === 9931 || asnNum === 132318 || asnNum === 45458 || /national\s*telecom|tot\s*public|cat\s*telecom/i.test(hay)) {
    return 'NT (TOT / CAT)';
  }
  if (asnNum === 24380 || asnNum === 132059 || /\bdtac\b|trinet/i.test(hay)) {
    return 'dtac TriNet';
  }
  if (asnNum === 38082 || /\buih\b|united\s*information\s*highway/i.test(hay)) {
    return 'UIH Fiber';
  }
  if (asnNum === 4750 || /loxinfo/i.test(hay)) {
    return 'CS Loxinfo';
  }
  if (asnNum === 45430 || /internet\s*thailand|\binet\b/i.test(hay)) {
    return 'INET Thailand';
  }
  if (asnNum === 45448 || /true\s*idc/i.test(hay)) {
    return 'True IDC';
  }
  if (asnNum === 38794 || /jastel/i.test(hay)) {
    return 'JasTel Network';
  }
  if (asnNum === 4618 || /\bksc\b/i.test(hay)) {
    return 'KSC Commercial Internet';
  }
  if (asnNum === 3836 || /uninet|inter-?university/i.test(hay)) {
    return 'UniNet (ThaiREN)';
  }
  if (/proen/i.test(hay)) return 'PROEN Corp (TH)';
  if (/bangmod/i.test(hay)) return 'Bangmod Cloud (TH)';
  if (/ruk-?com/i.test(hay)) return 'Ruk-Com Cloud (TH)';
  if (/cloud\s*hm/i.test(hay)) return 'Cloud HM (TH)';
  // Major Cloud / Global Providers
  if (asnNum === 396982 || asnNum === 15169 || /google/i.test(hay)) return 'Google Cloud';
  if (asnNum === 16509 || asnNum === 14618 || /amazon|aws/i.test(hay)) return 'Amazon AWS';
  if (asnNum === 13335 || /cloudflare/i.test(hay)) return 'Cloudflare';
  if (/digitalocean/i.test(hay)) return 'DigitalOcean';
  if (/microsoft|azure/i.test(hay)) return 'Microsoft Azure';
  const clean = (isp || org || '').trim();
  if (!clean) return countryCode ? `Network (${countryCode})` : 'Unknown Network';
  return clean.length > 32 ? `${clean.slice(0, 31)}…` : clean;
}

const ispCache = new Map<string, { data: NetworkIspInfo | null; expiresAt: number }>();
const ispInFlight = new Map<string, Promise<NetworkIspInfo | null>>();

async function fetchIspInfo(ipKey: string): Promise<NetworkIspInfo | null> {
  const cacheKey = ipKey || '__SELF__';
  const cached = ispCache.get(cacheKey);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }
  const existing = ispInFlight.get(cacheKey);
  if (existing) return existing;

  const p = (async (): Promise<NetworkIspInfo | null> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2400);
      try {
        const endpoint = ipKey
          ? `https://ipwho.is/${encodeURIComponent(ipKey)}?fields=ip,success,country,country_code,connection`
          : 'https://ipwho.is/?fields=ip,success,country,country_code,connection';
        const resp = await fetch(endpoint, { signal: controller.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = (await resp.json()) as {
          ip?: string;
          success?: boolean;
          country?: string;
          country_code?: string;
          connection?: { asn?: number; org?: string; isp?: string };
        };
        if (!json || json.success === false) {
          ispCache.set(cacheKey, { data: null, expiresAt: Date.now() + 5 * 60_000 });
          return null;
        }
        const cc = String(json.country_code || '').toUpperCase();
        const asnNum = Number(json.connection?.asn || 0);
        const isp = String(json.connection?.isp || '').trim();
        const org = String(json.connection?.org || '').trim();
        const info: NetworkIspInfo = {
          ip: String(json.ip || ipKey || ''),
          carrier: classifyNetworkCarrier(isp, org, asnNum, cc),
          isp: isp || org || '-',
          org: org || isp || '-',
          asn: asnNum > 0 ? `AS${asnNum}` : '',
          country: String(json.country || '').trim(),
          countryCode: cc,
          isThai: cc === 'TH',
        };
        if (ispCache.size > 200) {
          const firstKey = ispCache.keys().next().value;
          if (firstKey) ispCache.delete(firstKey);
        }
        ispCache.set(cacheKey, { data: info, expiresAt: Date.now() + 60 * 60_000 });
        return info;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      ispCache.set(cacheKey, { data: null, expiresAt: Date.now() + 3 * 60_000 });
      return null;
    } finally {
      ispInFlight.delete(cacheKey);
    }
  })();

  ispInFlight.set(cacheKey, p);
  return p;
}

export async function warmNetworkTelemetry(rawClientIp?: string): Promise<void> {
  const pubClientIp = normalizePublicIp(rawClientIp);
  const tasks: Promise<unknown>[] = [refreshPingLatency(), fetchIspInfo('')];
  if (pubClientIp) tasks.push(fetchIspInfo(pubClientIp));
  await Promise.allSettled(tasks);
}

// Lightweight background collector so bandwidth sparklines & ping are ready on first load
setTimeout(() => {
  sampleBandwidthUsage();
  void warmNetworkTelemetry();
}, 150).unref();

setInterval(() => {
  sampleBandwidthUsage();
  void refreshPingLatency();
}, 15_000).unref();

export function getNetworkBandwidthMetrics(rawClientIp?: string): NetworkBandwidthMetrics {
  const sampled = sampleBandwidthUsage();
  void refreshPingLatency();

  const pubClientIp = normalizePublicIp(rawClientIp);
  const serverCached = ispCache.get('__SELF__')?.data || null;
  if (!ispCache.has('__SELF__')) void fetchIspInfo('');

  let clientCached: NetworkIspInfo | null = null;
  if (pubClientIp) {
    const cEntry = ispCache.get(pubClientIp);
    clientCached = cEntry?.data || null;
    if (!cEntry) void fetchIspInfo(pubClientIp);
  }

  let primaryIspLabel = 'กำลังตรวจสอบเครือข่าย...';
  let secondaryIspLabel = sampled.totals.interfaces.length
    ? `NIC: ${sampled.totals.interfaces.join(', ')}`
    : 'Network Interface';

  if (clientCached && clientCached.isThai) {
    primaryIspLabel = `${clientCached.carrier} (TH)`;
    secondaryIspLabel = serverCached
      ? `Server: ${serverCached.carrier}${serverCached.countryCode ? ' (' + serverCached.countryCode + ')' : ''}${serverCached.asn ? ' · ' + serverCached.asn : ''}`
      : (clientCached.asn ? `${clientCached.asn} · ${clientCached.isp}` : clientCached.isp);
  } else if (serverCached && serverCached.isThai) {
    primaryIspLabel = `${serverCached.carrier} (TH)`;
    secondaryIspLabel = serverCached.asn ? `${serverCached.asn} · ${serverCached.ip}` : serverCached.isp;
  } else if (clientCached && serverCached) {
    primaryIspLabel = `${clientCached.carrier}${clientCached.countryCode ? ' (' + clientCached.countryCode + ')' : ''}`;
    secondaryIspLabel = `Server: ${serverCached.carrier}${serverCached.countryCode ? ' (' + serverCached.countryCode + ')' : ''}`;
  } else if (serverCached) {
    primaryIspLabel = `${serverCached.carrier}${serverCached.countryCode ? ' (' + serverCached.countryCode + ')' : ''}`;
    secondaryIspLabel = serverCached.asn ? `${serverCached.asn} · ${serverCached.isp}` : serverCached.isp;
  } else if (clientCached) {
    primaryIspLabel = `${clientCached.carrier}${clientCached.countryCode ? ' (' + clientCached.countryCode + ')' : ''}`;
    secondaryIspLabel = clientCached.isp;
  }

  return {
    rxMbps: sampled.rxMbps,
    txMbps: sampled.txMbps,
    rxRateLabel: formatBandwidthRate(sampled.rxMbps),
    txRateLabel: formatBandwidthRate(sampled.txMbps),
    rxTotalBytes: sampled.totals.rxBytes,
    txTotalBytes: sampled.totals.txBytes,
    rxTotalLabel: formatStorageCapacity(sampled.totals.rxBytes),
    txTotalLabel: formatStorageCapacity(sampled.totals.txBytes),
    pingMs: cachedPingMs,
    interfaces: sampled.totals.interfaces,
    history: bandwidthHistory.slice(-14),
    serverIsp: serverCached,
    clientIsp: clientCached,
    primaryIspLabel,
    secondaryIspLabel,
  };
}

export function formatStorageCapacity(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  const tb = gb * 1024;
  if (bytes >= tb) return `${(bytes / tb).toFixed(2)} TB`;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(1)} MB`;
  if (bytes >= kb) return `${(bytes / kb).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatDurationThai(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${hours} ชม. ${minutes} นาที ${secs} วินาที`;
}

function readCgroupMemory(): { totalBytes: number; usedBytes: number } | null {
  try {
    if (fs.existsSync('/sys/fs/cgroup/memory.max') && fs.existsSync('/sys/fs/cgroup/memory.current')) {
      const rawMax = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
      const rawCur = fs.readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim();
      if (rawMax !== 'max') {
        const maxVal = Number(rawMax);
        const curVal = Number(rawCur);
        if (Number.isFinite(maxVal) && maxVal > 0 && Number.isFinite(curVal) && curVal >= 0 && maxVal < os.totalmem()) {
          return { totalBytes: maxVal, usedBytes: Math.min(maxVal, curVal) };
        }
      }
    }
    if (
      fs.existsSync('/sys/fs/cgroup/memory/memory.limit_in_bytes') &&
      fs.existsSync('/sys/fs/cgroup/memory/memory.usage_in_bytes')
    ) {
      const maxVal = Number(fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim());
      const curVal = Number(fs.readFileSync('/sys/fs/cgroup/memory/memory.usage_in_bytes', 'utf8').trim());
      if (Number.isFinite(maxVal) && maxVal > 0 && Number.isFinite(curVal) && curVal >= 0 && maxVal < os.totalmem()) {
        return { totalBytes: maxVal, usedBytes: Math.min(maxVal, curVal) };
      }
    }
  } catch {
    // ignore cgroup read errors on non-Linux or restricted environments
  }
  return null;
}

let cachedDisk: { expiresAt: number; value: DiskUsageMetrics } | null = null;

export function getDiskUsageMetrics(targetPath: string = process.cwd()): DiskUsageMetrics {
  const now = Date.now();
  if (cachedDisk && cachedDisk.expiresAt > now) {
    return cachedDisk.value;
  }

  let totalBytes = 0;
  let freeBytes = 0;
  try {
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(targetPath);
      const bsize = Number(st.bsize || 4096);
      totalBytes = Number(st.blocks || 0) * bsize;
      freeBytes = Number(st.bavail ?? st.bfree ?? 0) * bsize;
    }
  } catch {
    totalBytes = 0;
    freeBytes = 0;
  }

  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const percent = totalBytes > 0 ? Math.min(100, Math.max(1, Math.round((usedBytes / totalBytes) * 100))) : 0;

  const value: DiskUsageMetrics = {
    totalBytes,
    freeBytes,
    usedBytes,
    percent,
    totalLabel: formatStorageCapacity(totalBytes),
    usedLabel: formatStorageCapacity(usedBytes),
    freeLabel: formatStorageCapacity(freeBytes),
  };

  cachedDisk = {
    expiresAt: now + 30_000,
    value,
  };
  return value;
}

export function getSystemResourceMetrics(clientIp?: string): SystemResourceMetrics {
  const cpus = os.cpus();
  const cpuCount = Math.max(1, cpus.length);
  const cpuModelRaw = cpus[0]?.model?.trim() || '';
  const cpuModel = !cpuModelRaw || cpuModelRaw === 'unknown' ? 'Cloud Virtual CPU' : cpuModelRaw;

  const loadAvg = os.loadavg();
  const cpuLoad1 = Math.min(100, Math.round((loadAvg[0] / cpuCount) * 100));
  const cpuLoad5 = Math.min(100, Math.round((loadAvg[1] / cpuCount) * 100));
  const cpuLoad15 = Math.min(100, Math.round((loadAvg[2] / cpuCount) * 100));

  const sampled = sampleCpuUsage();
  const cpuUsagePercent = Math.max(sampled.osCpuPercent, cpuLoad1);

  const cgroupMem = readCgroupMemory();
  const memTotalBytes = cgroupMem ? cgroupMem.totalBytes : os.totalmem();
  const memUsedBytes = cgroupMem ? cgroupMem.usedBytes : Math.max(0, memTotalBytes - os.freemem());
  const memFreeBytes = Math.max(0, memTotalBytes - memUsedBytes);
  const memPercent = memTotalBytes > 0 ? Math.min(100, Math.round((memUsedBytes / memTotalBytes) * 100)) : 0;

  const procMem = process.memoryUsage();
  const processMemPercent =
    memTotalBytes > 0 ? Math.max(0, Number(((procMem.rss / memTotalBytes) * 100).toFixed(1))) : 0;

  const osUptimeSeconds = os.uptime();
  const processUptimeSeconds = process.uptime();
  const disk = getDiskUsageMetrics();
  const network = getNetworkBandwidthMetrics(clientIp);
  const osName = getOsDistributionName();

  return {
    cpuCount,
    cpuModel,
    cpuLoad1,
    cpuLoad5,
    cpuLoad15,
    cpuUsagePercent,
    processCpuPercent: sampled.procCpuPercent,
    memTotalBytes,
    memUsedBytes,
    memFreeBytes,
    memPercent,
    memTotalLabel: `${(memTotalBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`,
    memUsedLabel: `${(memUsedBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`,
    memFreeLabel: `${(memFreeBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`,
    heapUsedLabel: `${(procMem.heapUsed / (1024 * 1024)).toFixed(2)} MB`,
    rssLabel: `${(procMem.rss / (1024 * 1024)).toFixed(1)} MB`,
    processMemPercent,
    osUptimeSeconds,
    osUptimeFormatted: formatDurationThai(osUptimeSeconds),
    processUptimeSeconds,
    processUptimeFormatted: formatDurationThai(processUptimeSeconds),
    platform: `${os.platform()} (${os.release()})`,
    osName,
    nodeVersion: process.version,
    disk,
    network,
  };
}

export function getOsDistributionName(): string {
  try {
    if (fs.existsSync('/etc/os-release')) {
      const content = fs.readFileSync('/etc/os-release', 'utf8');
      const prettyMatch = content.match(/PRETTY_NAME="([^"]+)"/);
      if (prettyMatch && prettyMatch[1]) return prettyMatch[1];
      const nameMatch = content.match(/NAME="([^"]+)"/);
      if (nameMatch && nameMatch[1]) return nameMatch[1];
    }
    if (fs.existsSync('/etc/almalinux-release')) {
      const alma = fs.readFileSync('/etc/almalinux-release', 'utf8').trim();
      if (alma) return alma;
    }
    if (fs.existsSync('/etc/redhat-release')) {
      const redhat = fs.readFileSync('/etc/redhat-release', 'utf8').trim();
      if (redhat) return redhat;
    }
  } catch {}
  return `${os.type()} ${os.release()}`;
}

export interface ServerRebootResult {
  ok: boolean;
  rebootType: 'os' | 'app' | 'os_denied';
  osName: string;
  currentUser: string;
  isPassenger: boolean;
  command?: string;
  needsSudoers?: boolean;
  sudoersFile?: string;
  sudoersRule?: string;
  setupCommand?: string;
  message: string;
  detail?: string;
}

function getSanitizedProcessUsername(): string {
  try {
    const raw = os.userInfo().username || process.env.USER || 'node';
    return /^[a-z_][a-z0-9_.-]*[$]?$/i.test(raw) ? raw : 'node';
  } catch {
    return 'node';
  }
}

export async function executeServerReboot(mode: 'os' | 'app' = 'os'): Promise<ServerRebootResult> {
  const osName = getOsDistributionName();
  const currentUser = getSanitizedProcessUsername();
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  const isRoot = uid === 0;
  const isPassenger =
    typeof (globalThis as { PhusionPassenger?: unknown }).PhusionPassenger !== 'undefined' ||
    Boolean(process.env.PASSENGER_APP_ENV || process.env.PASSENGER_BASE_URI);

  if (mode === 'app') {
    const tmpDir = path.join(process.cwd(), 'tmp');
    const restartFile = path.join(tmpDir, 'restart.txt');
    let passengerTouched = false;
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      const now = new Date();
      fs.writeFileSync(restartFile, `restart_at=${now.toISOString()}\nrequested_by=${currentUser}\n`, 'utf8');
      fs.utimesSync(restartFile, now, now);
      passengerTouched = true;
    } catch {
      passengerTouched = false;
    }

    if (isPassenger && passengerTouched) {
      return {
        ok: true,
        rebootType: 'app',
        osName,
        currentUser,
        isPassenger,
        command: 'tmp/restart.txt',
        message: 'ส่งสัญญาณ Rolling Restart (tmp/restart.txt) ให้ Plesk Passenger รีสตาร์ท Node.js เรียบร้อยแล้ว',
      };
    }

    return {
      ok: true,
      rebootType: 'app',
      osName,
      currentUser,
      isPassenger,
      command: passengerTouched ? 'tmp/restart.txt + process.exit' : 'process.exit',
      message: passengerTouched
        ? 'บันทึก tmp/restart.txt และกำลังรีสตาร์ทโปรเซส Node.js ใหม่อัตโนมัติ...'
        : 'กำลังรีสตาร์ทโปรเซส Node.js ใหม่อัตโนมัติ...',
    };
  }

  const extendedPath = [
    process.env.PATH || '',
    '/usr/local/sbin',
    '/usr/local/bin',
    '/usr/sbin',
    '/usr/bin',
    '/sbin',
    '/bin',
  ]
    .filter(Boolean)
    .join(':');

  const execEnv = {
    ...process.env,
    PATH: extendedPath,
    LC_ALL: 'C',
  };

  interface RebootCandidate {
    cmd: string;
    args: string[];
    checkBin: string;
    label: string;
  }

  const candidates: RebootCandidate[] = [];
  const addDirect = (binPath: string, args: string[]) => {
    if (fs.existsSync(binPath)) {
      candidates.push({
        cmd: binPath,
        args,
        checkBin: binPath,
        label: [binPath, ...args].join(' '),
      });
    }
  };

  const sudoBin = ['/usr/bin/sudo', '/bin/sudo'].find((p) => fs.existsSync(p));
  const addSudo = (binPath: string, args: string[]) => {
    if (sudoBin && fs.existsSync(binPath)) {
      candidates.push({
        cmd: sudoBin,
        args: ['-n', binPath, ...args],
        checkBin: binPath,
        label: `sudo -n ${[binPath, ...args].join(' ')}`,
      });
    }
  };

  if (isRoot) {
    addDirect('/usr/bin/systemctl', ['reboot', '--no-block']);
    addDirect('/bin/systemctl', ['reboot', '--no-block']);
    addDirect('/usr/sbin/shutdown', ['-r', 'now']);
    addDirect('/sbin/shutdown', ['-r', 'now']);
    addDirect('/usr/sbin/reboot', []);
    addDirect('/sbin/reboot', []);
    addDirect('/usr/bin/systemctl', ['reboot']);
    addDirect('/usr/bin/loginctl', ['reboot']);
  } else {
    addSudo('/usr/bin/systemctl', ['reboot', '--no-block']);
    addSudo('/usr/bin/systemctl', ['reboot']);
    addSudo('/bin/systemctl', ['reboot', '--no-block']);
    addSudo('/bin/systemctl', ['reboot']);
    addSudo('/usr/sbin/shutdown', ['-r', 'now']);
    addSudo('/sbin/shutdown', ['-r', 'now']);
    addSudo('/usr/sbin/reboot', []);
    addSudo('/sbin/reboot', []);
    addSudo('/usr/bin/loginctl', ['reboot']);
    addDirect('/usr/bin/systemctl', ['reboot', '--no-block']);
  }

  let lastDetail = '';
  for (const candidate of candidates) {
    try {
      await execFileAsync(candidate.cmd, candidate.args, {
        env: execEnv,
        timeout: 3000,
        maxBuffer: 512 * 1024,
        shell: false,
      });
      console.log(`[System] AlmaLinux OS reboot initiated via: ${candidate.label}`);
      return {
        ok: true,
        rebootType: 'os',
        osName,
        currentUser,
        isPassenger,
        command: candidate.label,
        message: `ส่งคำสั่ง Reboot เครื่องเซิร์ฟเวอร์ (${osName}) เรียบร้อยแล้ว กำลังรีสตาร์ทระบบ...`,
      };
    } catch (err) {
      const e = err as { stderr?: string; message?: string };
      lastDetail = String(e.stderr || e.message || '').trim();
    }
  }

  const sudoersFile = '/etc/sudoers.d/dpmpry-reboot';
  const sudoersRule = `${currentUser} ALL=(ALL) NOPASSWD: /usr/bin/systemctl reboot, /usr/bin/systemctl reboot --no-block, /usr/sbin/reboot, /usr/sbin/shutdown -r now`;
  const setupCommand = `echo '${sudoersRule}' | sudo tee ${sudoersFile} && sudo chmod 440 ${sudoersFile} && sudo visudo -cf ${sudoersFile}`;

  console.warn(`[System] AlmaLinux OS reboot denied for user "${currentUser}": ${lastDetail}`);
  return {
    ok: false,
    rebootType: 'os_denied',
    osName,
    currentUser,
    isPassenger,
    needsSudoers: true,
    sudoersFile,
    sudoersRule,
    setupCommand,
    message: `ไม่สามารถสั่ง Reboot ระบบปฏิบัติการ (${osName}) ได้โดยตรง เนื่องจากบัญชี "${currentUser}" ยังไม่ได้รับสิทธิ์ sudo NOPASSWD สำหรับคำสั่ง reboot`,
    detail: lastDetail || undefined,
  };
}
