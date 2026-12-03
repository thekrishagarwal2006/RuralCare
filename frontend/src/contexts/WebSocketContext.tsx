import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { WebSocketClient } from '../services/websocket';
import { useAuth } from './AuthContext';
import { playEmergencyChime } from '../utils/audio';
import { WebSocketEventEnvelope } from '../types';

interface WebSocketContextType {
  lastEvent: WebSocketEventEnvelope | null;
  eventsLog: WebSocketEventEnvelope[];
  isConnected: boolean;
  lastSyncAt: string | null;
  latencyMs: number | null;
  reconnectVersion: number;
  clearEvents: () => void;
}

const WebSocketContext = createContext<WebSocketContextType | undefined>(undefined);

export const WebSocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, token } = useAuth();
  const [lastEvent, setLastEvent] = useState<WebSocketEventEnvelope | null>(null);
  const [eventsLog, setEventsLog] = useState<WebSocketEventEnvelope[]>([]);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [reconnectVersion, setReconnectVersion] = useState<number>(0);

  // Deduplicate across multi-channel subscriptions (role channel + /ws/network)
  const seenGlobalIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!user || !token) {
      setIsConnected(false);
      return;
    }

    const endpoints: string[] = [];
    if (user.role === 'COMMAND_CENTER') {
      endpoints.push('/ws/command-center');
    } else if (user.role === 'ADMIN') {
      endpoints.push('/ws/admin');
    } else if (user.role === 'HOSPITAL_STAFF') {
      if (user.associated_entity_id) {
        endpoints.push(`/ws/hospital/${user.associated_entity_id}`);
      }
      endpoints.push('/ws/network');
    } else if (user.role === 'AMBULANCE_OPERATOR') {
      if (user.associated_entity_id) {
        endpoints.push(`/ws/ambulance/${user.associated_entity_id}`);
      }
      endpoints.push('/ws/network');
    } else if (user.role === 'PHC_DOCTOR') {
      if (user.associated_entity_id) {
        endpoints.push(`/ws/phc/${user.associated_entity_id}`);
      }
      endpoints.push('/ws/network');
    } else {
      endpoints.push('/ws/network');
    }

    const handleIncoming = (event: WebSocketEventEnvelope) => {
      setLastSyncAt(new Date().toISOString());

      if (event.event_type === 'CONNECTED') {
        return;
      }

      if (event.event_id) {
        if (seenGlobalIds.current.has(event.event_id)) {
          return;
        }
        seenGlobalIds.current.add(event.event_id);
        if (seenGlobalIds.current.size > 600) {
          const oldest = seenGlobalIds.current.values().next().value;
          if (oldest) seenGlobalIds.current.delete(oldest);
        }
      }

      setLastEvent(event);
      setEventsLog((prev) => [event, ...prev.slice(0, 79)]);

      if (
        event.event_type === 'DESTINATION_RESOURCE_RISK' ||
        event.event_type === 'REROUTE_RECOMMENDED'
      ) {
        playEmergencyChime('alert');
      } else if (
        event.event_type === 'REFERRAL_CREATED' ||
        event.event_type === 'RESOURCE_CHANGED' ||
        event.event_type === 'REROUTED_REFERRAL_INCOMING'
      ) {
        playEmergencyChime('warning');
      } else if (event.event_type !== 'AMBULANCE_LOCATION_UPDATED') {
        playEmergencyChime('info');
      }
    };

    const clients = endpoints.map((ep, idx) => {
      const c = new WebSocketClient(ep, {
        token,
        onMessage: handleIncoming,
        onStatusChange: idx === 0 ? (connected) => setIsConnected(connected) : undefined,
        onLatencyUpdate: idx === 0 ? (ms) => setLatencyMs(ms) : undefined,
        onReconnected:
          idx === 0
            ? () => {
                setReconnectVersion((v) => v + 1);
              }
            : undefined,
      });
      c.connect();
      return c;
    });

    return () => {
      clients.forEach((c) => c.close());
    };
  }, [user, token]);

  const clearEvents = () => setEventsLog([]);

  return (
    <WebSocketContext.Provider
      value={{
        lastEvent,
        eventsLog,
        isConnected,
        lastSyncAt,
        latencyMs,
        reconnectVersion,
        clearEvents,
      }}
    >
      {children}
    </WebSocketContext.Provider>
  );
};

export const useWebSocketContext = () => {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error('useWebSocketContext must be used within a WebSocketProvider');
  }
  return context;
};
