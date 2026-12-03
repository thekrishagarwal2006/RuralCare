import React, { useState } from 'react';
import { Play, Pause, RefreshCw, AlertOctagon, Navigation, FlaskConical } from 'lucide-react';
import { demoApi, ambulanceApi } from '../services/api';
import { Button, Card, CardHeader, ConfirmDialog } from './ui';

interface Props {
  hospitalId?: string;
  referralId?: string;
  ambulanceId?: string;
  onEventTriggered?: () => void;
}

export const DemoControlPanel: React.FC<Props> = ({
  hospitalId,
  ambulanceId = 'amb-1001',
  onEventTriggered,
}) => {
  const [isSimulating, setIsSimulating] = useState(false);
  const [simInterval, setSimInterval] = useState<any>(null);
  const [simStep, setSimStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [osrmPolyline, setOsrmPolyline] = useState<[number, number][]>([]);
  const [confirmDeplete, setConfirmDeplete] = useState(false);

  const addLog = (msg: string) => {
    setLog((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev.slice(0, 15)]);
  };

  const fetchOsrmPolyline = async () => {
    try {
      const res = await ambulanceApi.getRoute(ambulanceId);
      if (res?.polyline?.length > 0) {
        setOsrmPolyline(res.polyline);
        return res.polyline;
      }
    } catch (e) {
      console.error('Failed to fetch OSRM route for DemoControlPanel', e);
    }
    return [];
  };

  const handleTriggerIcuDepletion = async () => {
    if (!hospitalId) {
      addLog('No active destination hospital ID provided.');
      setConfirmDeplete(false);
      return;
    }
    setLoading(true);
    try {
      addLog(`Triggering Hospital ICU depletion for ${hospitalId}...`);
      await demoApi.triggerIcuDepletion(hospitalId);
      addLog('Resource depletion emitted via WebSocket.');
      if (onEventTriggered) onEventTriggered();
    } catch (e: any) {
      addLog(`Error: ${e?.response?.data?.detail || e.message}`);
    } finally {
      setLoading(false);
      setConfirmDeplete(false);
    }
  };

  const handleRestoreResources = async () => {
    if (!hospitalId) {
      addLog('No active hospital ID provided.');
      return;
    }
    setLoading(true);
    try {
      addLog(`Restoring ICU capacity for ${hospitalId}...`);
      await demoApi.restoreResources(hospitalId);
      addLog('Resources restored.');
      if (onEventTriggered) onEventTriggered();
    } catch (e: any) {
      addLog(`Error: ${e?.response?.data?.detail || e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleSimulateStep = async (polylineToUse?: [number, number][]) => {
    let poly = polylineToUse || osrmPolyline;
    if (!poly || poly.length === 0) {
      poly = await fetchOsrmPolyline();
    }
    if (!poly || poly.length === 0) return;

    const nextStep = (simStep + 1) % poly.length;
    const [lat, lon] = poly[nextStep];
    setSimStep(nextStep);

    try {
      addLog(`Simulated GPS tick #${nextStep + 1}/${poly.length}: [${lat.toFixed(4)}, ${lon.toFixed(4)}]`);
      await ambulanceApi.updateLocation(ambulanceId, lat, lon, 55, 240, 15, undefined, true);
      if (onEventTriggered) onEventTriggered();
    } catch (e) {
      console.error(e);
    }
  };

  const toggleSimulation = async () => {
    if (isSimulating) {
      clearInterval(simInterval);
      setSimInterval(null);
      setIsSimulating(false);
      addLog('Simulated playback paused.');
    } else {
      setIsSimulating(true);
      addLog('Fetching road polyline and starting test GPS ticks...');
      const poly = await fetchOsrmPolyline();
      const interval = setInterval(() => {
        handleSimulateStep(poly);
      }, 2000);
      setSimInterval(interval);
    }
  };

  return (
    <Card padding="md" className="space-y-4">
      <CardHeader
        title="Test Simulation Sandbox"
        subtitle="Explicitly separated non-production controls (is_simulated=true)"
        icon={<FlaskConical className="h-5 w-5 text-[#D97706]" />}
        action={
          <span className="text-sm font-semibold px-2.5 py-1 rounded bg-amber-50 text-[#D97706] border border-amber-200">
            Sandbox Mode
          </span>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA] space-y-3">
          <h4 className="text-base font-semibold text-[#1E293B] flex items-center gap-2">
            <AlertOctagon className="h-4 w-4 text-[#DC2626]" />
            Resource Depletion Simulation
          </h4>
          <p className="text-sm text-[#64748B] leading-relaxed">
            Sets target hospital ICU available beds to 0 to validate automatic rerouting evaluation.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              loading={loading}
              onClick={() => setConfirmDeplete(true)}
              leftIcon={<AlertOctagon className="h-4 w-4" />}
            >
              Simulate ICU Depletion
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={handleRestoreResources}
              leftIcon={<RefreshCw className="h-4 w-4" />}
            >
              Restore
            </Button>
          </div>
        </div>

        <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA] space-y-3">
          <h4 className="text-base font-semibold text-[#1E293B] flex items-center gap-2">
            <Navigation className="h-4 w-4 text-[#0D9488]" />
            Route GPS Playback (Test Only)
          </h4>
          <p className="text-sm text-[#64748B] leading-relaxed">
            Streams simulated coordinates tagged `is_simulated=true` along the active OSRM route.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={isSimulating ? 'warning' : 'teal'}
              size="sm"
              onClick={toggleSimulation}
              leftIcon={isSimulating ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            >
              {isSimulating ? 'Pause Playback' : 'Start Test Playback'}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleSimulateStep()}>
              Step Tick
            </Button>
          </div>
        </div>
      </div>

      <div className="bg-[#16324F] text-slate-200 p-4 rounded-md font-mono text-sm max-h-40 overflow-y-auto space-y-1">
        {log.length === 0 ? (
          <div className="text-slate-400">Sandbox console idle.</div>
        ) : (
          log.map((line, idx) => <div key={idx}>{line}</div>)
        )}
      </div>

      <ConfirmDialog
        open={confirmDeplete}
        title="Trigger ICU Depletion Test?"
        message="This mutates live database capacity for the target hospital to test automatic rerouting."
        confirmLabel="Trigger Depletion"
        tone="danger"
        loading={loading}
        onConfirm={handleTriggerIcuDepletion}
        onCancel={() => setConfirmDeplete(false)}
      />
    </Card>
  );
};
