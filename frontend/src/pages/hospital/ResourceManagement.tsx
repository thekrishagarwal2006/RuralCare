import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  Save,
  RefreshCw,
  CheckCircle2,
  Building2,
  FlaskConical,
  Minus,
  Plus,
  Clock,
  ArrowLeft,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { hospitalApi } from '../../services/api';
import { Hospital, HospitalResource } from '../../types';
import { Button, Card, ConfirmDialog, DashboardSkeleton, ErrorState } from '../../components/ui';

export const ResourceManagement: React.FC = () => {
  const { user } = useAuth();
  const { lastEvent, reconnectVersion } = useWebSocketContext();
  const [searchParams] = useSearchParams();
  const queryHospId = searchParams.get('hospitalId') || searchParams.get('hospital_id');

  const isHospitalLocked = user?.role === 'HOSPITAL_STAFF' && Boolean(user.associated_entity_id);

  const [allHospitals, setAllHospitals] = useState<Hospital[]>([]);
  const [selectedHospId, setSelectedHospId] = useState<string>(
    user?.associated_entity_id || queryHospId || ''
  );
  const [currentHospital, setCurrentHospital] = useState<Hospital | null>(null);
  const [resources, setResources] = useState<HospitalResource | null>(null);

  const [icuOccupied, setIcuOccupied] = useState(0);
  const [generalOccupied, setGeneralOccupied] = useState(0);
  const [ventOccupied, setVentOccupied] = useState(0);
  const [oxygenAvailable, setOxygenAvailable] = useState(true);
  const [doctorsAvailable, setDoctorsAvailable] = useState(2);
  const [specialistsAvailable, setSpecialistsAvailable] = useState(2);
  const [bloodUnits, setBloodUnits] = useState(15);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmDepleteOpen, setConfirmDepleteOpen] = useState(false);

  const fetchResources = useCallback(
    async (hId?: string) => {
      try {
        setErrorMsg('');
        const hospList = await hospitalApi.getHospitals();
        setAllHospitals(hospList);

        const targetId =
          isHospitalLocked && user?.associated_entity_id
            ? user.associated_entity_id
            : hId || selectedHospId || hospList[0]?.id;

        if (!targetId) {
          setLoading(false);
          return;
        }
        if (targetId !== selectedHospId) {
          setSelectedHospId(targetId);
        }

        const [hospObj, data] = await Promise.all([
          hospitalApi.getHospital(targetId),
          hospitalApi.getResources(targetId),
        ]);
        setCurrentHospital(hospObj);
        setResources(data);
        setIcuOccupied(data.icu_occupied);
        setGeneralOccupied(data.general_beds_occupied);
        setVentOccupied(data.ventilators_occupied);
        setOxygenAvailable(data.oxygen_available);
        setDoctorsAvailable(data.emergency_doctors_available);
        setSpecialistsAvailable(data.specialists_available);
        setBloodUnits(data.blood_units_available);
      } catch (err: any) {
        setErrorMsg(err?.response?.data?.detail || 'Failed to load hospital resources');
      } finally {
        setLoading(false);
      }
    },
    [isHospitalLocked, user?.associated_entity_id, selectedHospId]
  );

  useEffect(() => {
    fetchResources(selectedHospId);
  }, [selectedHospId, reconnectVersion, fetchResources]);

  useEffect(() => {
    if (!lastEvent) return;
    if (
      lastEvent.event_type === 'RESOURCE_CHANGED' &&
      lastEvent.data?.hospital_id === selectedHospId
    ) {
      fetchResources(selectedHospId);
    }
  }, [lastEvent, selectedHospId, fetchResources]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHospId) return;
    setSaving(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      const updated = await hospitalApi.updateResources(selectedHospId, {
        icu_occupied: icuOccupied,
        general_beds_occupied: generalOccupied,
        ventilators_occupied: ventOccupied,
        oxygen_available: oxygenAvailable,
        emergency_doctors_available: doctorsAvailable,
        specialists_available: specialistsAvailable,
        blood_units_available: bloodUnits,
      });
      setResources(updated);
      setSuccessMsg(
        `Inventory saved and synchronized across all portals for ${currentHospital?.name}.`
      );
      setTimeout(() => setSuccessMsg(''), 4500);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || 'Failed to update hospital resources');
    } finally {
      setSaving(false);
    }
  };

  const freshness = useMemo(() => {
    if (!resources?.last_updated) return { isStale: true, label: 'Unknown' };
    const ageMin = (Date.now() - new Date(resources.last_updated).getTime()) / 60000;
    return {
      isStale: ageMin > 15,
      label: new Date(resources.last_updated).toLocaleString(),
    };
  }, [resources?.last_updated]);

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  const icuAvailPreview = Math.max(
    0,
    (resources?.icu_total || 0) - icuOccupied - (resources?.icu_reserved || 0)
  );
  const ventAvailPreview = Math.max(
    0,
    (resources?.ventilators_total || 0) - ventOccupied - (resources?.ventilators_reserved || 0)
  );
  const generalAvailPreview = Math.max(0, (resources?.general_beds_total || 0) - generalOccupied);

  const clampStepper = (current: number, delta: number, max: number) =>
    Math.max(0, Math.min(max, current + delta));

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <Link
        to="/hospital"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B] hover:text-[#16324F]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Hospital Overview
      </Link>

      <Card padding="md" className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Building2 className="h-5 w-5 text-[#16324F]" />
            <h2 className="typo-section-title">
              {currentHospital?.name || 'Resource Capacity Management'}
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 text-sm font-medium px-2.5 py-0.5 rounded border ${
                freshness.isStale
                  ? 'bg-amber-50 text-[#D97706] border-amber-200'
                  : 'bg-green-50 text-[#16A34A] border-green-200'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {freshness.isStale ? 'Stale' : 'Current'} • {freshness.label}
            </span>
          </div>
          <p className="text-base text-[#64748B] mt-1 leading-relaxed">
            Atomic capacity updates synchronize via WebSockets and trigger automatic rerouting evaluation if ICU or oxygen runs out for incoming patients.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {!isHospitalLocked && (
            <select
              value={selectedHospId}
              onChange={(e) => setSelectedHospId(e.target.value)}
              className="h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-lg text-[15px] font-medium text-[#1E293B]"
            >
              {allHospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          )}
          <Button
            variant="secondary"
            size="md"
            onClick={() => fetchResources(selectedHospId)}
            leftIcon={<RefreshCw className="h-4 w-4" />}
          >
            Refresh
          </Button>
        </div>
      </Card>

      {successMsg && (
        <div className="p-4 bg-green-50 border border-green-200 text-[#16A34A] rounded-lg text-base font-medium flex items-center gap-2">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          {successMsg}
        </div>
      )}
      {errorMsg && <ErrorState message={errorMsg} onRetry={() => fetchResources(selectedHospId)} />}

      <form onSubmit={handleSave} className="space-y-5">
        <Card padding="md" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="typo-card-title">ICU Beds Occupancy</h3>
              <p className="text-sm text-[#64748B] mt-0.5">
                Total: {resources?.icu_total} • Reserved for incoming transfers:{' '}
                <strong className="text-[#1E293B]">{resources?.icu_reserved || 0}</strong>
              </p>
            </div>
            <span
              className={`text-sm font-semibold px-3 py-1 rounded border tabular-nums ${
                icuAvailPreview > 0
                  ? 'bg-green-50 text-[#16A34A] border-green-200'
                  : 'bg-red-50 text-[#DC2626] border-red-200'
              }`}
            >
              Unreserved Available: {icuAvailPreview}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <div>
              <label className="block text-[15px] font-medium text-[#1E293B] mb-1.5">
                Occupied ICU Beds (0–{resources?.icu_total})
              </label>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() =>
                    setIcuOccupied((v) => clampStepper(v, -1, resources?.icu_total || 100))
                  }
                  aria-label="Decrease occupied ICU beds"
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <input
                  type="number"
                  min={0}
                  max={resources?.icu_total || 100}
                  value={icuOccupied}
                  onChange={(e) => setIcuOccupied(Number(e.target.value))}
                  className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base font-semibold tabular-nums text-[#1E293B]"
                />
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() =>
                    setIcuOccupied((v) => clampStepper(v, 1, resources?.icu_total || 100))
                  }
                  aria-label="Increase occupied ICU beds"
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <Button
              variant="secondary"
              size="md"
              onClick={() => setConfirmDepleteOpen(true)}
              leftIcon={<FlaskConical className="h-4 w-4 text-[#D97706]" />}
              className="border-amber-200 text-[#D97706] hover:bg-amber-50"
            >
              Set ICU 100% Full (Reroute Test)
            </Button>
          </div>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card padding="md" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="typo-card-title">General Ward Beds</h3>
                <p className="text-sm text-[#64748B]">Total Capacity: {resources?.general_beds_total}</p>
              </div>
              <span className="text-sm font-semibold px-3 py-1 rounded border bg-[#EEF3F8] text-[#16324F] border-[#D9E3EE] tabular-nums">
                {generalAvailPreview} avail
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                onClick={() =>
                  setGeneralOccupied((v) =>
                    clampStepper(v, -1, resources?.general_beds_total || 500)
                  )
                }
              >
                <Minus className="h-4 w-4" />
              </Button>
              <input
                type="number"
                min={0}
                max={resources?.general_beds_total || 500}
                value={generalOccupied}
                onChange={(e) => setGeneralOccupied(Number(e.target.value))}
                className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base font-semibold tabular-nums"
              />
              <Button
                variant="secondary"
                size="md"
                onClick={() =>
                  setGeneralOccupied((v) =>
                    clampStepper(v, 1, resources?.general_beds_total || 500)
                  )
                }
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </Card>

          <Card padding="md" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="typo-card-title">Ventilators</h3>
                <p className="text-sm text-[#64748B]">
                  Total: {resources?.ventilators_total} • Reserved: {resources?.ventilators_reserved || 0}
                </p>
              </div>
              <span
                className={`text-sm font-semibold px-3 py-1 rounded border tabular-nums ${
                  ventAvailPreview > 0
                    ? 'bg-green-50 text-[#16A34A] border-green-200'
                    : 'bg-red-50 text-[#DC2626] border-red-200'
                }`}
              >
                {ventAvailPreview} avail
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                onClick={() =>
                  setVentOccupied((v) => clampStepper(v, -1, resources?.ventilators_total || 100))
                }
              >
                <Minus className="h-4 w-4" />
              </Button>
              <input
                type="number"
                min={0}
                max={resources?.ventilators_total || 100}
                value={ventOccupied}
                onChange={(e) => setVentOccupied(Number(e.target.value))}
                className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base font-semibold tabular-nums"
              />
              <Button
                variant="secondary"
                size="md"
                onClick={() =>
                  setVentOccupied((v) => clampStepper(v, 1, resources?.ventilators_total || 100))
                }
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </Card>
        </div>

        <Card padding="md" className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-[15px] font-medium text-[#1E293B] mb-1.5">
                Emergency Doctors On Duty
              </label>
              <input
                type="number"
                min={0}
                value={doctorsAvailable}
                onChange={(e) => setDoctorsAvailable(Number(e.target.value))}
                className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[15px] font-medium text-[#1E293B] mb-1.5">
                On-Call Specialists
              </label>
              <input
                type="number"
                min={0}
                value={specialistsAvailable}
                onChange={(e) => setSpecialistsAvailable(Number(e.target.value))}
                className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[15px] font-medium text-[#1E293B] mb-1.5">
                Blood Bank Units
              </label>
              <input
                type="number"
                min={0}
                value={bloodUnits}
                onChange={(e) => setBloodUnits(Number(e.target.value))}
                className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base font-semibold tabular-nums"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-[#E2E8F0] flex items-center justify-between">
            <div>
              <h3 className="typo-card-title">Bulk Oxygen Manifold</h3>
              <p className="text-sm text-[#64748B]">Toggle off only if medical oxygen supply is depleted</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={oxygenAvailable}
                onChange={(e) => setOxygenAvailable(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-12 h-7 bg-slate-300 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-white after:rounded-full after:h-[22px] after:w-[22px] after:transition-all peer-checked:bg-[#0D9488]" />
            </label>
          </div>
        </Card>

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={saving}
            leftIcon={<Save className="h-5 w-5" />}
          >
            {saving ? 'Saving...' : 'Save & Synchronize Inventory'}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDepleteOpen}
        title="Set ICU Occupancy to 100%?"
        message="Setting occupied ICU beds to total capacity marks 0 unreserved ICU beds and will trigger reroute evaluation when saved."
        confirmLabel="Set 100% Occupied"
        tone="warning"
        onConfirm={() => {
          setIcuOccupied(resources?.icu_total || 0);
          setConfirmDepleteOpen(false);
        }}
        onCancel={() => setConfirmDepleteOpen(false)}
      />
    </div>
  );
};
