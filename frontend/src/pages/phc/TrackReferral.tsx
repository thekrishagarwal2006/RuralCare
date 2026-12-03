import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Truck, Building2, ArrowLeft, Phone, Activity, Paperclip, ExternalLink } from 'lucide-react';
import { referralApi, ambulanceApi, hospitalApi, reroutingApi } from '../../services/api';
import { Referral, Ambulance, Hospital, RerouteEvaluationResult, ReferralEvent } from '../../types';
import { StatusBadge } from '../../components/StatusBadge';
import { AlertBanner } from '../../components/AlertBanner';
import { LiveMap } from '../../components/LiveMap';
import { ReferralTimeline } from '../../components/ReferralTimeline';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { Card, CardHeader, ConfirmDialog, DashboardSkeleton, ErrorState } from '../../components/ui';
import { extractLatestContiguousTrail } from '../../utils/geo';

export const TrackReferral: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { lastEvent, reconnectVersion } = useWebSocketContext();

  const [referral, setReferral] = useState<Referral | null>(null);
  const [events, setEvents] = useState<ReferralEvent[]>([]);
  const [ambulance, setAmbulance] = useState<Ambulance | null>(null);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [activeRoute, setActiveRoute] = useState<[number, number][]>([]);
  const [completedTrail, setCompletedTrail] = useState<[number, number][]>([]);
  const [attachments, setAttachments] = useState<any[]>([]);
  const [roadEta, setRoadEta] = useState<number>(0);
  const [trafficEta, setTrafficEta] = useState<number>(0);
  const [distanceKm, setDistanceKm] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rerouteAlert, setRerouteAlert] = useState<RerouteEvaluationResult | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState<'APPROVE' | 'REJECT' | null>(null);

  const referralRef = useRef<Referral | null>(null);
  referralRef.current = referral;

  const loadData = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      const [refData, hospData, evData, attData] = await Promise.all([
        referralApi.getReferral(id),
        hospitalApi.getHospitals(),
        referralApi.getEvents(id).catch(() => []),
        referralApi.getAttachments(id).catch(() => []),
      ]);
      setReferral(refData);
      setHospitals(hospData);
      setEvents(evData);
      setAttachments(attData || []);

      if (refData.assigned_ambulance_id) {
        const [ambData, routeRes, hist] = await Promise.all([
          ambulanceApi.getAmbulance(refData.assigned_ambulance_id),
          ambulanceApi.getRoute(refData.assigned_ambulance_id).catch(() => null),
          ambulanceApi.getLocationHistory(refData.assigned_ambulance_id, 200).catch(() => []),
        ]);
        setAmbulance(ambData);
        if (routeRes?.polyline) {
          setActiveRoute(routeRes.polyline);
          setDistanceKm(routeRes.distance_km);
          setRoadEta(routeRes.eta_minutes);
          setTrafficEta(routeRes.traffic_eta_minutes ?? routeRes.eta_minutes);
        }
        if (hist.length > 0) {
          setCompletedTrail(extractLatestContiguousTrail(hist));
        } else {
          setCompletedTrail([]);
        }
      }

      if (refData.status === 'AT_RISK') {
        const decs = await reroutingApi.getHistory(refData.id).catch(() => []);
        const pending = decs.find((d: any) => d.approval_status === 'PENDING_APPROVAL');
        if (pending) {
          const recHosp = hospData.find((h) => h.id === pending.recommended_hospital_id);
          setRerouteAlert({
            decision_id: pending.id,
            referral_id: refData.id,
            referral_code: refData.referral_code,
            decision: pending.decision,
            reason: pending.reason,
            current_hospital_id: pending.current_hospital_id,
            current_hospital_name: refData.hospital?.name || 'Current Hospital',
            current_hospital_eta: pending.current_hospital_eta || roadEta,
            recommended_hospital_id: pending.recommended_hospital_id,
            recommended_hospital_name: recHosp?.name || 'Alternative Hospital',
            recommended_hospital_eta: pending.recommended_hospital_eta,
            status: refData.status,
          });
        }
      } else {
        setRerouteAlert(null);
      }
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to load live referral tracking.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData, reconnectVersion]);

  useEffect(() => {
    if (!lastEvent) return;
    const { event_type, data } = lastEvent;

    if (
      event_type === 'AMBULANCE_LOCATION_UPDATED' &&
      data?.ambulance_id &&
      referralRef.current?.assigned_ambulance_id === data.ambulance_id
    ) {
      setAmbulance((prev) =>
        prev
          ? {
              ...prev,
              current_latitude: data.latitude,
              current_longitude: data.longitude,
              speed: data.speed,
              last_speed: data.speed,
              heading: data.heading,
              last_heading: data.heading,
              last_accuracy: data.accuracy,
              last_location_at: data.timestamp,
              connection_status: data.connection_status || 'ONLINE',
            }
          : prev
      );
      setCompletedTrail((prev) => [...prev.slice(-200), [data.latitude, data.longitude]]);
      return;
    }

    if (event_type === 'RESOURCE_CHANGED' && data?.hospital_id) {
      setHospitals((prev) =>
        prev.map((h) =>
          h.id === data.hospital_id && h.resources
            ? {
                ...h,
                resources: {
                  ...h.resources,
                  icu_available: data.icu_available ?? h.resources.icu_available,
                  ventilators_available:
                    data.ventilators_available ?? h.resources.ventilators_available,
                  oxygen_available: data.oxygen_available ?? h.resources.oxygen_available,
                },
              }
            : h
        )
      );
    }

    if (event_type === 'REROUTE_RECOMMENDED' && data?.referral_id === id) {
      setRerouteAlert(data);
      if (data.polyline?.length > 1) {
        setActiveRoute(data.polyline);
      }
    }

    if (
      [
        'REFERRAL_ACCEPTED',
        'HOSPITAL_ACCEPTED',
        'AMBULANCE_ASSIGNED',
        'JOURNEY_STARTED',
        'PATIENT_ARRIVED',
        'REROUTE_ACCEPTED',
        'REROUTE_REJECTED',
        'REFERRAL_COMPLETED',
        'DESTINATION_RESOURCE_RISK',
        'REFERRAL_STATUS_CHANGED',
      ].includes(event_type)
    ) {
      loadData();
    }
  }, [lastEvent, id, loadData]);

  const executeRerouteAction = async () => {
    if (!referral || !confirmDecision) return;
    setActionBusy(true);
    try {
      if (confirmDecision === 'APPROVE' && rerouteAlert?.recommended_hospital_id) {
        await reroutingApi.approve(referral.id, rerouteAlert.recommended_hospital_id, false);
      } else if (confirmDecision === 'REJECT') {
        await reroutingApi.reject(
          referral.id,
          rerouteAlert?.recommended_hospital_id,
          'Declined by PHC doctor'
        );
      }
      setRerouteAlert(null);
      setConfirmDecision(null);
      await loadData();
    } catch (e: any) {
      alert(e?.response?.data?.detail || 'Failed to update reroute decision');
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <DashboardSkeleton />
      </div>
    );
  }

  const destinationHospital = hospitals.find((h) => h.id === referral?.assigned_hospital_id);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {error && <ErrorState message={error} onRetry={loadData} />}

      <div>
        <Link
          to="/phc"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B] hover:text-[#16324F]"
        >
          <ArrowLeft className="h-4 w-4" /> Back to PHC Dashboard
        </Link>
      </div>

      <Card padding="md" className="border-l-4 border-l-[#0D9488]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-lg text-[#16324F] tabular-nums">
                {referral?.referral_code}
              </span>
              <StatusBadge status={referral?.status || 'PENDING'} />
              <span className="text-sm font-semibold px-2.5 py-0.5 rounded bg-red-50 text-[#DC2626] border border-red-200">
                {referral?.priority}
              </span>
            </div>
            <p className="text-base text-[#64748B]">
              Patient: <strong className="text-[#1E293B]">{referral?.patient?.name}</strong> •{' '}
              {referral?.emergency_type} • Destination:{' '}
              <strong className="text-[#16324F]">
                {destinationHospital?.name || 'Pending Hospital Assignment'}
              </strong>
            </p>
          </div>
          {referral && (
            <div className="flex flex-wrap gap-4 text-base tabular-nums bg-[#F5F7FA] px-4 py-2.5 rounded-md border border-[#E2E8F0]">
              <span>
                SpO2: <strong className="text-[#DC2626]">{referral.spo2 ?? '—'}%</strong>
              </span>
              <span>
                HR: <strong>{referral.heart_rate ?? '—'} bpm</strong>
              </span>
              <span>
                BP: <strong>{referral.blood_pressure || '—'}</strong>
              </span>
            </div>
          )}
        </div>
      </Card>

      {rerouteAlert && (
        <AlertBanner
          type="error"
          title="Rerouting Recommended — Resource Risk at Current Destination"
          message={`${rerouteAlert.reason} Recommended alternative: ${
            rerouteAlert.recommended_hospital_name || 'Next capable hospital'
          } (~${rerouteAlert.recommended_hospital_eta ?? '--'} min ETA vs ${
            rerouteAlert.current_hospital_eta
          } min).`}
          actionText={
            rerouteAlert.recommended_hospital_id
              ? `Approve Reroute (${rerouteAlert.recommended_hospital_name})`
              : undefined
          }
          onAction={
            rerouteAlert.recommended_hospital_id ? () => setConfirmDecision('APPROVE') : undefined
          }
          secondaryActionText="Decline / Evaluate Next"
          onSecondaryAction={() => setConfirmDecision('REJECT')}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 space-y-5">
          <Card>
            <CardHeader
              title="Assigned Ambulance Unit"
              icon={<Truck className="h-5 w-5 text-[#0D9488]" />}
            />
            {ambulance ? (
              <div className="text-[15px] space-y-2.5 text-[#1E293B] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Vehicle</span>
                  <strong>
                    {ambulance.vehicle_number} ({ambulance.ambulance_type || 'ALS'})
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Operator</span>
                  <strong>{ambulance.driver_name}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Telemetry Status</span>
                  <strong>{ambulance.connection_status || 'OFFLINE'}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Speed / Heading</span>
                  <strong>
                    {Math.round(ambulance.speed ?? ambulance.last_speed ?? 0)} km/h •{' '}
                    {Math.round(ambulance.heading ?? ambulance.last_heading ?? 0)}°
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Coordinates</span>
                  <span>
                    {ambulance.current_latitude.toFixed(4)}, {ambulance.current_longitude.toFixed(4)}
                  </span>
                </div>
                <a
                  href={`tel:${ambulance.driver_phone}`}
                  className="mt-2 inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] hover:bg-slate-100 font-medium text-[#16324F]"
                >
                  <Phone className="h-4 w-4" /> Call {ambulance.driver_phone}
                </a>
              </div>
            ) : (
              <p className="text-base text-[#64748B]">Waiting for ambulance assignment.</p>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Destination Hospital Readiness"
              icon={<Building2 className="h-5 w-5 text-[#16324F]" />}
            />
            {destinationHospital && destinationHospital.resources ? (
              <div className="text-[15px] space-y-3 tabular-nums">
                <p className="font-semibold text-base text-[#1E293B]">{destinationHospital.name}</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-[#F5F7FA] border border-[#E2E8F0] p-3 rounded">
                    <div className="text-sm text-[#64748B]">ICU Beds</div>
                    <strong
                      className={`text-lg ${
                        destinationHospital.resources.icu_available > 0
                          ? 'text-[#16A34A]'
                          : 'text-[#DC2626]'
                      }`}
                    >
                      {destinationHospital.resources.icu_available} /{' '}
                      {destinationHospital.resources.icu_total}
                    </strong>
                  </div>
                  <div className="bg-[#F5F7FA] border border-[#E2E8F0] p-3 rounded">
                    <div className="text-sm text-[#64748B]">Ventilators</div>
                    <strong className="text-lg text-[#16A34A]">
                      {destinationHospital.resources.ventilators_available} /{' '}
                      {destinationHospital.resources.ventilators_total}
                    </strong>
                  </div>
                </div>
                <div className="flex justify-between pt-1 text-[#64748B]">
                  <span>Oxygen Supply</span>
                  <strong
                    className={
                      destinationHospital.resources.oxygen_available
                        ? 'text-[#16A34A]'
                        : 'text-[#DC2626]'
                    }
                  >
                    {destinationHospital.resources.oxygen_available ? 'Available' : 'Depleted'}
                  </strong>
                </div>
              </div>
            ) : (
              <p className="text-base text-[#64748B]">Destination capacity pending assignment.</p>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Clinical Reports & ECG"
              icon={<Paperclip className="h-5 w-5 text-[#0D9488]" />}
            />
            {attachments.length === 0 ? (
              <p className="text-sm text-[#64748B]">No clinical attachments uploaded for this referral.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {attachments.map((att) => (
                  <li
                    key={att.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded bg-[#F5F7FA] border border-[#E2E8F0]"
                  >
                    <span className="truncate font-medium text-[#1E293B]">{att.file_name}</span>
                    <a
                      href={`/api/v1/referrals/${id}/attachments/${att.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#0D9488] font-medium shrink-0 hover:underline"
                    >
                      View <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="lg:col-span-8 h-[500px]">
          <LiveMap
            phcs={referral?.phc ? [referral.phc] : []}
            hospitals={hospitals}
            ambulances={ambulance ? [ambulance] : []}
            activeRoute={activeRoute}
            completedRoute={completedTrail}
            originPhcId={referral?.phc_id}
            destinationHospitalId={referral?.assigned_hospital_id}
            telemetry={{
              distanceRemainingKm: distanceKm,
              roadEtaMinutes: roadEta,
              trafficEtaMinutes: trafficEta,
              speedKmh: ambulance?.speed ?? ambulance?.last_speed,
              referralStatus: referral?.status,
              lastGpsUpdate: ambulance?.last_location_at,
              accuracyMeters: ambulance?.last_accuracy,
              connectionStatus: ambulance?.connection_status,
            }}
          />
        </div>
      </div>

      <div>
        <div className="flex items-center gap-2 mb-3">
          <Activity className="h-5 w-5 text-[#0D9488]" />
          <h2 className="typo-section-title">Referral Lifecycle &amp; Timeline</h2>
        </div>
        <ReferralTimeline currentStatus={referral?.status || 'PENDING'} events={events} />
      </div>

      <ConfirmDialog
        open={confirmDecision !== null}
        title={
          confirmDecision === 'APPROVE'
            ? `Approve Reroute to ${rerouteAlert?.recommended_hospital_name}?`
            : 'Decline Recommended Reroute?'
        }
        message={
          confirmDecision === 'APPROVE'
            ? 'This reassigns the active emergency transfer and updates the ambulance navigation route immediately.'
            : 'Declining will re-evaluate alternative hospitals for this at-risk transfer.'
        }
        confirmLabel={confirmDecision === 'APPROVE' ? 'Approve Reroute' : 'Decline & Re-evaluate'}
        tone={confirmDecision === 'APPROVE' ? 'teal' : 'danger'}
        loading={actionBusy}
        onConfirm={executeRerouteAction}
        onCancel={() => setConfirmDecision(null)}
      />
    </div>
  );
};
