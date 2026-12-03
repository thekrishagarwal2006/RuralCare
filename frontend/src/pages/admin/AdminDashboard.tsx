import React from 'react';
import { FlaskConical, Info } from 'lucide-react';
import { DemoControlPanel } from '../../components/DemoControlPanel';
import { Card } from '../../components/ui';

export const AdminDashboard: React.FC = () => {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-3 text-base text-[#92400E]">
        <FlaskConical className="h-5 w-5 text-[#D97706] shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong>Simulation &amp; Test Sandbox (Non-Operational):</strong> These controls trigger database resource mutations and simulated GPS coordinates (is_simulated=true) strictly for controlled engineering validation. They are separated from normal clinical and command workflows.
        </div>
      </div>

      <DemoControlPanel />

      <Card padding="md" className="space-y-3">
        <h3 className="typo-card-title flex items-center gap-2">
          <Info className="h-5 w-5 text-[#0D9488]" />
          Controlled End-to-End Verification Sequence
        </h3>
        <ol className="list-decimal list-inside text-base text-[#64748B] space-y-2 leading-relaxed">
          <li>
            Create an acute respiratory emergency referral from the PHC Doctor portal and select the top-ranked Pune hospital.
          </li>
          <li>
            Open the Ambulance Console or Command Center and begin GPS tracking or route playback.
          </li>
          <li>
            Use <strong>Simulate ICU Depletion</strong> above to drop unreserved ICU capacity to zero while in transit.
          </li>
          <li>
            Observe real-time WebSocket rerouting recommendation alerts across portals and approve/decline the alternative destination.
          </li>
        </ol>
      </Card>
    </div>
  );
};
