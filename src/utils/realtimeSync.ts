import { useEffect, useRef } from 'react';

export type RealtimeCallback = (data?: any, eventType?: string) => void;

type Subscription = {
  events: string[];
  callback: RealtimeCallback;
};

class RealtimeSyncClient {
  private source: EventSource | null = null;
  private subscribers = new Set<Subscription>();
  private onlineUsers = 0;
  private connected = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  public connect(): void {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    if (this.source) return;

    try {
      const es = new EventSource('/api/events', { withCredentials: true });
      this.source = es;

      es.onopen = () => {
        this.connected = true;
        this.emit('REALTIME_CONNECTED', { connected: true });
      };

      es.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data);
          const eventType = String(parsed?.event || parsed?.type || 'DATA_UPDATED');
          const data = parsed?.data ?? parsed;
          if (eventType === 'ONLINE_USERS_COUNT' && typeof data?.count === 'number') {
            this.onlineUsers = data.count;
          }
          if (eventType === 'ACTIVE_USERS_UPDATED' && Array.isArray(data?.users)) {
            this.onlineUsers = data.users.length;
          }
          this.emit(eventType, data);
        } catch {
          // ignore malformed SSE payloads
        }
      };

      es.onerror = () => {
        this.connected = false;
        this.disconnect();
        if (!this.reconnectTimer && this.subscribers.size > 0) {
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
          }, 5000);
        }
      };
    } catch {
      // ignore SSE initialization errors
    }
  }

  public disconnect(): void {
    if (this.source) {
      try {
        this.source.close();
      } catch {
        // ignore
      }
      this.source = null;
    }
    this.connected = false;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getOnlineUsers(): number {
    return this.onlineUsers;
  }

  public setOnlineUsers(count: number): void {
    this.onlineUsers = count;
    this.emit('ONLINE_USERS_COUNT', { count });
  }

  public emit(eventType: string, data?: any): void {
    for (const sub of Array.from(this.subscribers)) {
      if (sub.events.length === 0 || sub.events.includes('*') || sub.events.includes(eventType)) {
        try {
          sub.callback(data, eventType);
        } catch {
          // keep other subscribers working
        }
      }
    }
  }

  public subscribe(events: string | string[], callback: RealtimeCallback): () => void {
    const list = Array.isArray(events) ? events : [events];
    const sub: Subscription = { events: list, callback };
    this.subscribers.add(sub);
    return () => {
      this.subscribers.delete(sub);
    };
  }
}

export const realtimeSync = new RealtimeSyncClient();

export function useRealtimeSync(
  events: string | string[],
  callback: RealtimeCallback,
  deps: any[] = []
): void {
  const cbRef = useRef<RealtimeCallback>(callback);
  cbRef.current = callback;
  const eventKey = Array.isArray(events) ? events.join('|') : events;

  useEffect(() => {
    const list = eventKey ? eventKey.split('|') : ['*'];
    const unsubscribe = realtimeSync.subscribe(list, (data, eventType) => {
      cbRef.current(data, eventType);
    });
    return unsubscribe;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventKey, ...deps]);
}
