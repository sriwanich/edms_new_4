import { CacheManager } from './cacheManager.ts';

export const appCache = new CacheManager({
  maxEntries: Number(process.env.CACHE_MAX_ENTRIES || 2500),
});

export const CACHE_TAGS = {
  EVENTS: 'events',
  PERSONNEL: 'personnel',
  SETTINGS: 'settings',
  NOTIFICATIONS: 'notifications',
  PUBLIC_VIEWS: 'public_views',
  API_READ: 'api_read',
  FRONTEND: 'frontend',
  UPLOADS: 'uploads',
  SYSTEM_STATUS: 'system_status',
} as const;
