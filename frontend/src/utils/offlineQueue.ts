/**
 * Lightweight offline-first action queue backed by localStorage (with IndexedDB-style semantics)
 * so rural PHCs and ambulance drivers never lose referrals or GPS updates during 4G dropouts.
 */

export interface OfflineQueuedAction {
  id: string;
  kind: 'CREATE_REFERRAL' | 'GPS_UPDATE';
  label: string;
  endpoint: string;
  payload: Record<string, unknown>;
  queuedAt: string;
}

const QUEUE_KEY = 'ruralcare_offline_queue_v1';

export function getOfflineQueue(): OfflineQueuedAction[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineAction(
  action: Omit<OfflineQueuedAction, 'id' | 'queuedAt'>
): OfflineQueuedAction {
  const item: OfflineQueuedAction = {
    ...action,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    queuedAt: new Date().toISOString(),
  };
  const current = getOfflineQueue();
  current.push(item);
  localStorage.setItem(QUEUE_KEY, JSON.stringify(current));
  window.dispatchEvent(new Event('ruralcare-offline-queue-changed'));
  return item;
}

export function clearOfflineAction(id: string): void {
  const remaining = getOfflineQueue().filter((item) => item.id !== id);
  localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
  window.dispatchEvent(new Event('ruralcare-offline-queue-changed'));
}

export async function flushOfflineQueue(
  postFn: (endpoint: string, payload: Record<string, unknown>) => Promise<unknown>
): Promise<{ synced: number; failed: number }> {
  const items = getOfflineQueue();
  if (items.length === 0) return { synced: 0, failed: 0 };

  let synced = 0;
  let failed = 0;
  for (const item of items) {
    try {
      await postFn(item.endpoint, item.payload);
      clearOfflineAction(item.id);
      synced += 1;
    } catch {
      failed += 1;
    }
  }
  return { synced, failed };
}
