export interface CacheEntryMeta {
  expiresAt: number;
  createdAt: number;
  sizeBytes: number;
  tags: string[];
}

export interface CacheStatsSnapshot {
  provider: 'memory' | 'redis+memory';
  redisConfigured: boolean;
  redisConnected: boolean;
  redisStatus: string;
  entries: number;
  maxEntries: number;
  estimatedBytes: number;
  hits: number;
  misses: number;
  sets: number;
  evictions: number;
  expirations: number;
  dedupedInflight: number;
  errors: number;
  hitRatePercent: number;
}

export interface CacheSetOptions {
  tags?: string[];
  ttlMs?: number;
}

interface InternalMemoryEntry<T> {
  value: T;
  expiresAt: number;
  createdAt: number;
  sizeBytes: number;
  tags: string[];
}

interface OptionalRedisClient {
  status?: string;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: string, durationMs: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  quit(): Promise<unknown>;
  on(event: string, listener: (...args: unknown[]) => void): void;
}

function estimateJsonBytes(value: unknown): number {
  if (value === null || value === undefined) return 8;
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8');
  if (typeof value === 'number' || typeof value === 'boolean') return 16;
  if (Buffer.isBuffer(value)) return value.byteLength;
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch {
    return 256;
  }
}

export class MemoryCacheStore {
  private readonly maxEntries: number;
  private readonly store = new Map<string, InternalMemoryEntry<unknown>>();
  private readonly tagIndex = new Map<string, Set<string>>();
  private totalBytes = 0;

  public hits = 0;
  public misses = 0;
  public sets = 0;
  public evictions = 0;
  public expirations = 0;

  constructor(maxEntries = 2000) {
    this.maxEntries = Math.max(100, maxEntries);
  }

  public get<T>(key: string, countMetrics = true): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      if (countMetrics) this.misses++;
      return undefined;
    }
    const now = Date.now();
    if (entry.expiresAt > 0 && entry.expiresAt <= now) {
      this.delete(key);
      this.expirations++;
      if (countMetrics) this.misses++;
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    if (countMetrics) this.hits++;
    return entry.value as T;
  }

  public set<T>(key: string, value: T, ttlMs: number, tags: string[] = []): void {
    if (this.store.has(key)) {
      this.delete(key);
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
      this.evictions++;
    }

    const cleanTags = Array.from(new Set(tags.filter(Boolean)));
    const sizeBytes = estimateJsonBytes(value);
    const now = Date.now();
    const expiresAt = ttlMs > 0 ? now + ttlMs : 0;

    this.store.set(key, {
      value,
      expiresAt,
      createdAt: now,
      sizeBytes,
      tags: cleanTags,
    });
    this.totalBytes += sizeBytes;
    this.sets++;

    for (const tag of cleanTags) {
      let keys = this.tagIndex.get(tag);
      if (!keys) {
        keys = new Set<string>();
        this.tagIndex.set(tag, keys);
      }
      keys.add(key);
    }
  }

  public delete(key: string): boolean {
    const existing = this.store.get(key);
    if (!existing) return false;
    this.store.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - existing.sizeBytes);
    for (const tag of existing.tags) {
      const keys = this.tagIndex.get(tag);
      if (keys) {
        keys.delete(key);
        if (keys.size === 0) this.tagIndex.delete(tag);
      }
    }
    return true;
  }

  public deleteByTag(tag: string): number {
    const keys = this.tagIndex.get(tag);
    if (!keys || keys.size === 0) return 0;
    let removed = 0;
    for (const k of Array.from(keys)) {
      if (this.delete(k)) removed++;
    }
    this.tagIndex.delete(tag);
    return removed;
  }

  public deleteByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (key.startsWith(prefix)) {
        if (this.delete(key)) removed++;
      }
    }
    return removed;
  }

  public clear(): number {
    const count = this.store.size;
    this.store.clear();
    this.tagIndex.clear();
    this.totalBytes = 0;
    return count;
  }

  public pruneExpired(): number {
    const now = Date.now();
    let removed = 0;
    for (const [key, entry] of Array.from(this.store.entries())) {
      if (entry.expiresAt > 0 && entry.expiresAt <= now) {
        this.delete(key);
        this.expirations++;
        removed++;
      }
    }
    return removed;
  }

  public size(): number {
    return this.store.size;
  }

  public getEstimatedBytes(): number {
    return this.totalBytes;
  }

  public getMaxEntries(): number {
    return this.maxEntries;
  }
}

export class CacheManager {
  private readonly memory: MemoryCacheStore;
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly redisUrl: string;
  private readonly redisKeyPrefix: string;
  private redisClient: OptionalRedisClient | null = null;
  private redisInitAttempted = false;
  private redisConnected = false;
  private redisStatus = 'disabled';
  private redisCircuitOpenUntil = 0;
  private dedupedInflight = 0;
  private errors = 0;

  constructor(options?: { maxEntries?: number; redisUrl?: string; redisKeyPrefix?: string }) {
    const envMax = Number(process.env.CACHE_MAX_ENTRIES || 0);
    const maxEntries = options?.maxEntries || (Number.isFinite(envMax) && envMax > 0 ? envMax : 2500);
    this.memory = new MemoryCacheStore(maxEntries);
    this.redisUrl = String(options?.redisUrl ?? process.env.REDIS_URL ?? '').trim();
    this.redisKeyPrefix = String(options?.redisKeyPrefix ?? process.env.REDIS_KEY_PREFIX ?? 'dpmpry:cache:').trim();
    if (this.redisUrl) {
      this.redisStatus = 'initializing';
      void this.initOptionalRedis();
    }
  }

  private async initOptionalRedis(): Promise<void> {
    if (this.redisInitAttempted || !this.redisUrl) return;
    this.redisInitAttempted = true;
    try {
      // Dynamic import keeps ioredis strictly optional so single-node builds never require it.
      const dynamicImport = new Function('specifier', 'return import(specifier);') as (
        specifier: string
      ) => Promise<{ default?: new (url: string, opts?: Record<string, unknown>) => OptionalRedisClient }>;
      const mod = await dynamicImport('ioredis');
      const RedisCtor = mod?.default;
      if (typeof RedisCtor !== 'function') {
        this.redisStatus = 'ioredis-unavailable (memory fallback)';
        return;
      }
      const client = new RedisCtor(this.redisUrl, {
        lazyConnect: false,
        maxRetriesPerRequest: 1,
        connectTimeout: 1500,
        enableReadyCheck: true,
      });
      client.on('ready', () => {
        this.redisConnected = true;
        this.redisStatus = 'connected';
        this.redisCircuitOpenUntil = 0;
      });
      client.on('close', () => {
        this.redisConnected = false;
        this.redisStatus = 'disconnected';
      });
      client.on('error', () => {
        this.redisConnected = false;
        this.redisStatus = 'error (memory fallback)';
        this.redisCircuitOpenUntil = Date.now() + 15_000;
      });
      this.redisClient = client;
    } catch {
      this.redisConnected = false;
      this.redisStatus = 'ioredis-not-installed (memory active)';
    }
  }

  private canUseRedis(): boolean {
    return Boolean(this.redisClient && this.redisConnected && Date.now() >= this.redisCircuitOpenUntil);
  }

  public getSync<T>(key: string): T | undefined {
    try {
      return this.memory.get<T>(key, true);
    } catch {
      this.errors++;
      return undefined;
    }
  }

  public setSync<T>(key: string, value: T, ttlMs: number, tags: string[] = []): void {
    try {
      this.memory.set(key, value, ttlMs, tags);
      if (this.canUseRedis() && ttlMs > 0) {
        const serialized = JSON.stringify(value);
        void this.redisClient!
          .set(`${this.redisKeyPrefix}${key}`, serialized, 'PX', Math.max(1000, ttlMs))
          .catch(() => {
            this.errors++;
            this.redisCircuitOpenUntil = Date.now() + 15_000;
          });
      }
    } catch {
      this.errors++;
    }
  }

  public getOrSetSync<T>(key: string, ttlMs: number, fetcher: () => T, options?: { tags?: string[] }): T {
    const cached = this.getSync<T>(key);
    if (cached !== undefined) {
      return cached;
    }
    const fresh = fetcher();
    if (fresh !== undefined) {
      this.setSync(key, fresh, ttlMs, options?.tags || []);
    }
    return fresh;
  }

  public async get<T>(key: string): Promise<T | undefined> {
    const local = this.memory.get<T>(key, false);
    if (local !== undefined) {
      this.memory.hits++;
      return local;
    }
    if (this.canUseRedis()) {
      try {
        const raw = await this.redisClient!.get(`${this.redisKeyPrefix}${key}`);
        if (raw !== null) {
          const parsed = JSON.parse(raw) as T;
          this.memory.set(key, parsed, 15_000);
          this.memory.hits++;
          return parsed;
        }
      } catch {
        this.errors++;
        this.redisCircuitOpenUntil = Date.now() + 15_000;
      }
    }
    this.memory.misses++;
    return undefined;
  }

  public async getOrSet<T>(
    key: string,
    ttlMs: number,
    fetcher: () => Promise<T> | T,
    options?: { tags?: string[] }
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    const existingPromise = this.inflight.get(key);
    if (existingPromise) {
      this.dedupedInflight++;
      return (await existingPromise) as T;
    }

    const work = (async () => {
      try {
        const fresh = await fetcher();
        if (fresh !== undefined) {
          this.setSync(key, fresh, ttlMs, options?.tags || []);
        }
        return fresh;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, work);
    return await work;
  }

  public invalidateTag(tag: string): number {
    return this.memory.deleteByTag(tag);
  }

  public invalidateTags(tags: string[]): number {
    let total = 0;
    for (const tag of tags) {
      total += this.memory.deleteByTag(tag);
    }
    return total;
  }

  public invalidatePrefix(prefix: string): number {
    return this.memory.deleteByPrefix(prefix);
  }

  public clear(): number {
    this.inflight.clear();
    return this.memory.clear();
  }

  public pruneExpired(): number {
    return this.memory.pruneExpired();
  }

  public getStats(): CacheStatsSnapshot {
    const totalLookups = this.memory.hits + this.memory.misses;
    return {
      provider: this.redisConnected ? 'redis+memory' : 'memory',
      redisConfigured: Boolean(this.redisUrl),
      redisConnected: this.redisConnected,
      redisStatus: this.redisStatus,
      entries: this.memory.size(),
      maxEntries: this.memory.getMaxEntries(),
      estimatedBytes: this.memory.getEstimatedBytes(),
      hits: this.memory.hits,
      misses: this.memory.misses,
      sets: this.memory.sets,
      evictions: this.memory.evictions,
      expirations: this.memory.expirations,
      dedupedInflight: this.dedupedInflight,
      errors: this.errors,
      hitRatePercent: totalLookups > 0 ? Math.round((this.memory.hits / totalLookups) * 1000) / 10 : 0,
    };
  }
}
