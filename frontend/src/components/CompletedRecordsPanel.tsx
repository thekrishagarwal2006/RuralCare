import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Download, Star } from 'lucide-react';
import { referralApi } from '../services/api';

interface HistoryRecord {
  id: string;
  referral_code: string;
  patient_name: string;
  emergency_type: string;
  priority: string;
  status: string;
  outcome_status?: string | null;
  outcome_notes?: string | null;
  feedback_rating?: number | null;
  phc_name?: string | null;
  hospital_name?: string | null;
  created_at: string;
  completed_at?: string | null;
}

interface HistorySummaryResponse {
  summary: {
    today_count: number;
    this_month_count: number;
    this_year_count: number;
    all_time_count: number;
    completed_count: number;
    cancelled_count: number;
    avg_rating?: number | null;
  };
  breakdowns: {
    daily: { label: string; count: number }[];
    monthly: { label: string; count: number }[];
    yearly: { label: string; count: number }[];
  };
  records: HistoryRecord[];
}

export const CompletedRecordsPanel: React.FC<{
  entityType: 'phc' | 'hospital' | 'ambulance';
  entityId?: string;
  title?: string;
}> = ({ entityType, entityId, title }) => {
  const [period, setPeriod] = useState<'day' | 'month' | 'year' | 'all'>('all');
  const [data, setData] = useState<HistorySummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    referralApi
      .getHistorySummary(entityType, entityId, period)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entityType, entityId, period]);

  const handleExportCsv = () => {
    if (!data?.records.length) return;
    const headers = [
      'Referral Code',
      'Patient',
      'Emergency',
      'Priority',
      'Status',
      'Outcome',
      'Rating',
      'PHC',
      'Hospital',
      'Completed At',
    ];
    const rows = data.records.map((r) => [
      r.referral_code,
      r.patient_name,
      r.emergency_type,
      r.priority,
      r.status,
      r.outcome_status || '',
      r.feedback_rating ?? '',
      r.phc_name || '',
      r.hospital_name || '',
      r.completed_at || '',
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ruralcare_${entityType}_records_${period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const summary = data?.summary;

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Calendar className="h-5 w-5 text-[#0D9488]" />
          <div>
            <h3 className="text-base font-semibold text-[#16324F]">
              {title || 'Completed & Closed Records (Day / Month / Year)'}
            </h3>
            <p className="text-xs text-[#64748B]">
              Historical log of completed and closed emergency transfers
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['day', 'Today'],
              ['month', 'This Month'],
              ['year', 'This Year'],
              ['all', 'All Time'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              className={`px-3 py-1 rounded text-xs font-semibold border transition-colors ${
                period === key
                  ? 'bg-[#16324F] text-white border-[#16324F]'
                  : 'bg-[#F5F7FA] text-[#1E293B] border-[#E2E8F0] hover:border-[#0D9488]'
              }`}
            >
              {label}
            </button>
          ))}
          {data?.records.length ? (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          ) : null}
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-3">
            <div className="text-xs text-[#64748B]">Today</div>
            <div className="text-xl font-bold text-[#16324F]">{summary.today_count}</div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-3">
            <div className="text-xs text-[#64748B]">This Month</div>
            <div className="text-xl font-bold text-[#0D9488]">{summary.this_month_count}</div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-3">
            <div className="text-xs text-[#64748B]">This Year</div>
            <div className="text-xl font-bold text-[#1E293B]">{summary.this_year_count}</div>
          </div>
          <div className="bg-[#F5F7FA] border border-[#E2E8F0] rounded p-3">
            <div className="text-xs text-[#64748B]">
              All Time {summary.avg_rating ? `• ★ ${summary.avg_rating}` : ''}
            </div>
            <div className="text-xl font-bold text-[#16A34A]">{summary.all_time_count}</div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-[#64748B] py-4">Loading completed records...</div>
      ) : !data?.records.length ? (
        <div className="text-sm text-[#64748B] py-4">
          No completed or closed records found for this period yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-xs uppercase text-[#64748B]">
                <th className="py-2 pr-3">Code</th>
                <th className="py-2 pr-3">Patient</th>
                <th className="py-2 pr-3">Emergency</th>
                <th className="py-2 pr-3">Route</th>
                <th className="py-2 pr-3">Outcome</th>
                <th className="py-2">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {data.records.map((rec) => (
                <tr key={rec.id} className="hover:bg-slate-50/80">
                  <td className="py-2.5 pr-3 font-semibold text-[#16324F] tabular-nums">
                    {rec.referral_code}
                  </td>
                  <td className="py-2.5 pr-3 text-[#1E293B]">{rec.patient_name}</td>
                  <td className="py-2.5 pr-3 text-[#64748B]">{rec.emergency_type}</td>
                  <td className="py-2.5 pr-3 text-xs text-[#64748B]">
                    {rec.phc_name || 'PHC'} → {rec.hospital_name || 'Hospital'}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <CheckCircle2 className="h-3 w-3" />
                      {rec.outcome_status || rec.status}
                    </span>
                    {rec.feedback_rating ? (
                      <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs text-amber-600 font-semibold">
                        <Star className="h-3 w-3 fill-amber-400" />
                        {rec.feedback_rating}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2.5 text-xs text-[#64748B] tabular-nums">
                    {rec.completed_at ? new Date(rec.completed_at).toLocaleString() : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
