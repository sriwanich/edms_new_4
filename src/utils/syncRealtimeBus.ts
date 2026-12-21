import { EventEmitter } from 'events';
import { SyncActivityLog } from '../types.ts';

export type SyncRealtimeEvent =
  | { type: 'activity'; log: SyncActivityLog }
  | { type: 'cleared'; cleared: number }
  | { type: 'status'; reason: string };

const bus = new EventEmitter();
bus.setMaxListeners(100);

export function emitSyncActivity(log: SyncActivityLog): void {
  bus.emit('sync', { type: 'activity', log } satisfies SyncRealtimeEvent);
}

export function emitSyncCleared(cleared: number): void {
  bus.emit('sync', { type: 'cleared', cleared } satisfies SyncRealtimeEvent);
}

export function emitSyncStatusChange(reason: string): void {
  bus.emit('sync', { type: 'status', reason } satisfies SyncRealtimeEvent);
}

export function subscribeSyncRealtime(listener: (event: SyncRealtimeEvent) => void): () => void {
  bus.on('sync', listener);
  return () => {
    bus.off('sync', listener);
  };
}
