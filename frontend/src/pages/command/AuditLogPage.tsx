import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Clock, ExternalLink } from 'lucide-react';
import { commandCenterApi } from '../../services/api';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { matchesAuditEventSearch } from '../../utils/search';
import {
  Card,
  DashboardSkeleton,
  DataTable,
  ErrorState,
  SearchBar,
  TableColumn,
} from '../../components/ui';

export const AuditLogPage: React.FC = () => {
  const { lastEvent, reconnectVersion } = useWebSocketContext();
  const [events, setEvents] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [eventFilter, setEventFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    try {
      setError(null);
      const res = await commandCenterApi.getOverview();
      setEvents(res.recent_events || []);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to load audit history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadEvents();
  }, [loadEvents, reconnectVersion]);

  useEffect(() => {
    if (lastEvent && lastEvent.event_type !== 'AMBULANCE_LOCATION_UPDATED') {
      loadEvents();
    }
  }, [lastEvent, loadEvents]);

  const eventTypes = useMemo(() => {
    const set = new Set<string>(events.map((e) => e.event_type));
    return Array.from(set).sort();
  }, [events]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (eventFilter !== 'ALL' && ev.event_type !== eventFilter) return false;
      return matchesAuditEventSearch(ev, searchTerm);
    });
  }, [events, eventFilter, searchTerm]);

  const columns: TableColumn<any>[] = [
    {
      key: 'timestamp',
      header: 'Timestamp',
      render: (ev) => (
        <span className="tabular-nums text-[#64748B] whitespace-nowrap">
          {new Date(ev.timestamp).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'event_type',
      header: 'Event',
      render: (ev) => (
        <span className="inline-block px-2.5 py-0.5 rounded bg-[#F5F7FA] border border-[#E2E8F0] font-semibold text-sm text-[#16324F] whitespace-nowrap">
          {ev.event_type.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      key: 'referral',
      header: 'Referral',
      render: (ev) => (
        <Link
          to={`/phc/track/${ev.referral_id}`}
          className="inline-flex items-center gap-1.5 font-medium text-[#0D9488] hover:underline whitespace-nowrap"
        >
          <span>{ev.referral_code || ev.referral_id.slice(0, 8)}</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      ),
    },
    {
      key: 'actor',
      header: 'Responsible User',
      render: (ev) => (
        <div>
          <div className="font-medium text-[#1E293B]">{ev.actor_name || 'System Engine'}</div>
          {ev.actor_role && ev.actor_role !== 'SYSTEM' && (
            <div className="text-sm text-[#64748B]">{ev.actor_role.replace(/_/g, ' ')}</div>
          )}
        </div>
      ),
    },
    {
      key: 'description',
      header: 'Details',
      render: (ev) => <span className="text-[#1E293B]">{ev.description}</span>,
    },
  ];

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {error && <ErrorState message={error} onRetry={loadEvents} />}

      <Card padding="md" className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="typo-section-title flex items-center gap-2">
            <Clock className="h-5 w-5 text-[#0D9488]" /> System Audit &amp; Event Log
          </h2>
          <p className="text-base text-[#64748B] mt-0.5">
            Immutable operational history of referrals, capacity changes, alerts, and reroutes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value)}
            className="h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-[15px] text-[#1E293B]"
          >
            <option value="ALL">All Event Types</option>
            {eventTypes.map((t) => (
              <option key={t} value={t}>
                {t.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <SearchBar
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search actor, referral, or speak..."
            resultCount={filteredEvents.length}
            totalCount={events.length}
            className="w-full sm:w-80"
          />
        </div>
      </Card>

      <DataTable
        columns={columns}
        rows={filteredEvents}
        rowKey={(ev) => ev.id}
        emptyTitle="No audit events match your filter"
        emptyDescription="Referral and resource updates are logged here automatically."
      />
    </div>
  );
};
