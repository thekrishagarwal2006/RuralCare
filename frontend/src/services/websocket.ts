import { getStoredToken } from '../utils/authStorage';

export interface WebSocketClientOptions {
  token?: string | null;
  onMessage: (data: any) => void;
  onStatusChange?: (isConnected: boolean) => void;
  onLatencyUpdate?: (latencyMs: number) => void;
  onReconnected?: () => void;
}

export class WebSocketClient {
  private socket: WebSocket | null = null;
  private url: string;
  private onMessageCallback: (data: any) => void;
  private onStatusChangeCallback?: (isConnected: boolean) => void;
  private onLatencyCallback?: (latencyMs: number) => void;
  private onReconnectedCallback?: () => void;

  private reconnectInterval = 1000;
  private maxReconnectInterval = 15000;
  private shouldReconnect = true;
  private reconnectTimer: any = null;
  private heartbeatTimer: any = null;
  private pongTimeoutTimer: any = null;

  private lastSeq = 0;
  private seenEventIds: Set<string> = new Set();
  private hasConnectedBefore = false;

  constructor(endpoint: string, optionsOrCallback: WebSocketClientOptions | ((data: any) => void), onStatusChange?: (isConnected: boolean) => void) {
    let options: WebSocketClientOptions;
    if (typeof optionsOrCallback === 'function') {
      options = {
        onMessage: optionsOrCallback,
        onStatusChange,
      };
    } else {
      options = optionsOrCallback;
    }

    const token = options.token ?? getStoredToken();
    const apiUrl = import.meta.env.VITE_API_URL;
    let wsBase = '';

    if (apiUrl) {
      wsBase = apiUrl
        .replace(/^http:/, 'ws:')
        .replace(/^https:/, 'wss:')
        .replace(/\/api\/v1\/?$/, '');
    } else if (
      typeof window !== 'undefined' &&
      (import.meta.env.PROD ||
        window.location.port === '3000' ||
        window.location.port === '' ||
        window.location.port === '80' ||
        window.location.protocol === 'https:')
    ) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsBase = `${proto}//${window.location.host}`;
    } else {
      wsBase = 'ws://127.0.0.1:8001';
    }

    const sep = endpoint.includes('?') ? '&' : '?';
    const tokenQuery = token ? `${sep}token=${encodeURIComponent(token)}` : '';

    this.url = `${wsBase}${endpoint}${tokenQuery}`;
    this.onMessageCallback = options.onMessage;
    this.onStatusChangeCallback = options.onStatusChange;
    this.onLatencyCallback = options.onLatencyUpdate;
    this.onReconnectedCallback = options.onReconnected;
  }

  connect() {
    try {
      this.socket = new WebSocket(this.url);

      this.socket.onopen = () => {
        const isReconnect = this.hasConnectedBefore;
        this.hasConnectedBefore = true;
        this.reconnectInterval = 1000;
        this.onStatusChangeCallback?.(true);

        // Request missed events since lastSeq if reconnecting
        if (this.lastSeq > 0) {
          this.sendJson({ type: 'SYNC', last_seq: this.lastSeq });
        }
        if (isReconnect) {
          this.onReconnectedCallback?.();
        }
        this.startHeartbeat();
      };

      this.socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.event_type === 'PONG') {
            if (this.pongTimeoutTimer) {
              clearTimeout(this.pongTimeoutTimer);
              this.pongTimeoutTimer = null;
            }
            if (data.data?.client_ts && this.onLatencyCallback) {
              this.onLatencyCallback(Math.max(1, Date.now() - Number(data.data.client_ts)));
            }
            return;
          }

          if (data.event_type === 'CONNECTED') {
            if (typeof data.seq === 'number' && data.seq > this.lastSeq) {
              this.lastSeq = data.seq;
            }
            this.onMessageCallback(data);
            return;
          }

          if (data.event_type === 'SYNC_RESPONSE' && Array.isArray(data.data?.missed_events)) {
            for (const missed of data.data.missed_events) {
              this.dispatchIfFresh(missed);
            }
            return;
          }

          this.dispatchIfFresh(data);
        } catch (err) {
          console.error('[WebSocket] Failed to parse message:', err);
        }
      };

      this.socket.onclose = (ev) => {
        this.stopHeartbeat();
        this.onStatusChangeCallback?.(false);

        // Do not retry indefinitely on hard auth errors (4401/4403)
        if (ev.code === 4401 || ev.code === 4403) {
          console.warn(`[WebSocket] Auth closed (${ev.code}): ${ev.reason}`);
          this.shouldReconnect = false;
          return;
        }
        if (this.shouldReconnect) {
          this.scheduleReconnect();
        }
      };

      this.socket.onerror = () => {
        this.socket?.close();
      };
    } catch (e) {
      this.onStatusChangeCallback?.(false);
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    }
  }

  private dispatchIfFresh(msg: any) {
    // Duplicate event prevention by event_id
    if (msg.event_id) {
      if (this.seenEventIds.has(msg.event_id)) {
        return;
      }
      this.seenEventIds.add(msg.event_id);
      if (this.seenEventIds.size > 500) {
        const first = this.seenEventIds.values().next().value;
        if (first) this.seenEventIds.delete(first);
      }
    }

    // Out-of-order protection via monotonic seq
    if (typeof msg.seq === 'number' && msg.seq > 0) {
      if (msg.seq < this.lastSeq) {
        return;
      }
      this.lastSeq = msg.seq;
    }

    this.onMessageCallback(msg);
  }

  private sendJson(obj: Record<string, any>) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(obj));
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
      this.sendJson({ type: 'PING', client_ts: Date.now() });
      if (this.pongTimeoutTimer) clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = setTimeout(() => {
        // Missed PONG — force reconnect
        this.socket?.close();
      }, 10000);
    }, 15000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, this.reconnectInterval);
    this.reconnectInterval = Math.min(this.reconnectInterval * 2, this.maxReconnectInterval);
  }

  close() {
    this.shouldReconnect = false;
    this.stopHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.socket) {
      this.socket.close();
    }
  }
}
