import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  RotateCcw,
  ShieldCheck,
  User as UserIcon,
  HeartPulse,
  ClipboardList,
  CheckCircle2,
  ArrowLeft,
  Mic,
  MicOff,
  Sparkles,
  Paperclip,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { referralApi } from '../../services/api';
import { enqueueOfflineAction } from '../../utils/offlineQueue';
import { Button, Card, Input, Select, Textarea } from '../../components/ui';

const deriveSuggestedRequirements = (symptoms: string, spo2Val: number | '') => {
  const textLower = symptoms.toLowerCase();
  const numSpo2 = typeof spo2Val === 'number' ? spo2Val : null;

  const requiresOxygen =
    textLower.includes('breath') ||
    textLower.includes('respiratory') ||
    textLower.includes('gasping') ||
    textLower.includes('spo2') ||
    (numSpo2 !== null && numSpo2 < 95);

  const requiresIcu =
    (numSpo2 !== null && numSpo2 < 90) ||
    textLower.includes('cardiac') ||
    textLower.includes('stroke') ||
    textLower.includes('trauma') ||
    textLower.includes('unconscious');

  const requiresVentilator =
    (numSpo2 !== null && numSpo2 < 85) ||
    textLower.includes('gasping') ||
    textLower.includes('respiratory distress');

  let specialistType = '';
  if (textLower.includes('cardiac') || textLower.includes('angina') || textLower.includes('heart')) {
    specialistType = 'Cardiologist';
  } else if (textLower.includes('trauma') || textLower.includes('accident') || textLower.includes('bleeding')) {
    specialistType = 'Trauma Surgeon';
  } else if (textLower.includes('stroke') || textLower.includes('neuro')) {
    specialistType = 'Neurologist';
  } else if (requiresVentilator || requiresOxygen) {
    specialistType = 'Pulmonologist / Intensivist';
  }

  return {
    requires_icu: requiresIcu,
    requires_ventilator: requiresVentilator,
    requires_oxygen: requiresOxygen,
    requires_emergency_physician: true,
    specialist_type: specialistType,
  };
};

export const CreateReferral: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);

  const [patientName, setPatientName] = useState('');
  const [age, setAge] = useState<number | ''>('');
  const [gender, setGender] = useState('Male');
  const [contactNumber, setContactNumber] = useState('');
  const [abhaId, setAbhaId] = useState('');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [aiParsing, setAiParsing] = useState(false);
  const [parserMode, setParserMode] = useState<string | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN'>('en-IN');

  const [emergencyType, setEmergencyType] = useState('Acute Respiratory Distress');
  const [priority, setPriority] = useState('CRITICAL');
  const [symptoms, setSymptoms] = useState('');
  const [medicalHistory, setMedicalHistory] = useState('');

  const [spo2, setSpo2] = useState<number | ''>('');
  const [heartRate, setHeartRate] = useState<number | ''>('');
  const [bp, setBp] = useState('');
  const [notes, setNotes] = useState('');

  const [manualOverride, setManualOverride] = useState(false);
  const [reqIcu, setReqIcu] = useState(false);
  const [reqVentilator, setReqVentilator] = useState(false);
  const [reqOxygen, setReqOxygen] = useState(false);
  const [reqPhysician, setReqPhysician] = useState(true);
  const [specialistType, setSpecialistType] = useState('');

  useEffect(() => {
    if (manualOverride) return;
    const suggested = deriveSuggestedRequirements(symptoms, spo2);
    setReqIcu(suggested.requires_icu);
    setReqVentilator(suggested.requires_ventilator);
    setReqOxygen(suggested.requires_oxygen);
    setReqPhysician(suggested.requires_emergency_physician);
    setSpecialistType(suggested.specialist_type);
  }, [symptoms, spo2, manualOverride]);

  const handleLoadClinicalSample = () => {
    setManualOverride(false);
    setPatientName('Rajesh Kumar');
    setAge(54);
    setGender('Male');
    setContactNumber('+91 98230 44112');
    setEmergencyType('Acute Respiratory Distress');
    setPriority('CRITICAL');
    setSymptoms(
      'Severe acute breathing difficulty, oxygen saturation 82%, gasping, acute respiratory distress.'
    );
    setMedicalHistory('Hypertension (5 yrs), no known drug allergies.');
    setSpo2(82);
    setHeartRate(118);
    setBp('90/60');
    setNotes('Stabilized with temporary mask oxygen at PHC. Urgent tertiary care transfer needed.');
    setConsentChecked(true);
    setError(null);
  };

  const handleClearForm = () => {
    setManualOverride(false);
    setPatientName('');
    setAge('');
    setGender('Male');
    setContactNumber('');
    setAbhaId('');
    setAttachmentFile(null);
    setParserMode(null);
    setEmergencyType('Acute Respiratory Distress');
    setPriority('CRITICAL');
    setSymptoms('');
    setMedicalHistory('');
    setSpo2('');
    setHeartRate('');
    setBp('');
    setNotes('');
    setConsentChecked(false);
    setError(null);
  };

  const handleAiAnalyze = async () => {
    if (!symptoms.trim()) {
      setError('Enter or dictate presenting symptoms first.');
      return;
    }
    setAiParsing(true);
    setError(null);
    try {
      const parsed = await referralApi.parseClinical({
        symptoms: symptoms.trim(),
        spo2: spo2 !== '' ? Number(spo2) : null,
        heart_rate: heartRate !== '' ? Number(heartRate) : null,
        blood_pressure: bp.trim() || null,
      });
      if (parsed.emergency_type) setEmergencyType(parsed.emergency_type);
      if (parsed.priority) setPriority(parsed.priority);
      setManualOverride(true);
      setReqIcu(Boolean(parsed.requires_icu));
      setReqVentilator(Boolean(parsed.requires_ventilator));
      setReqOxygen(Boolean(parsed.requires_oxygen));
      setReqPhysician(Boolean(parsed.requires_emergency_physician ?? true));
      if (parsed.specialist_type) setSpecialistType(parsed.specialist_type);
      setParserMode(parsed.parser_mode || 'RULE_ENGINE');
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'AI clinical extraction failed.');
    } finally {
      setAiParsing(false);
    }
  };

  const handleVoiceDictation = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setError('Voice dictation is not supported in this browser. Type symptoms manually.');
      return;
    }
    if (voiceListening) return;
    const rec = new SR();
    rec.lang = voiceLang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setVoiceListening(true);
    rec.onresult = (ev: any) => {
      const spoken = ev?.results?.[0]?.[0]?.transcript || '';
      if (spoken) {
        setSymptoms((prev) => (prev ? `${prev.trim()} ${spoken}` : spoken));
      }
    };
    rec.onerror = () => {
      setVoiceListening(false);
    };
    rec.onend = () => {
      setVoiceListening(false);
    };
    rec.start();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!patientName.trim() || age === '' || Number(age) <= 0) {
      setError('Enter valid patient name and age.');
      return;
    }
    if (!symptoms.trim()) {
      setError('Enter presenting clinical symptoms before finding candidate hospitals.');
      return;
    }
    if (!consentChecked) {
      setError('Confirm emergency clinical data transfer consent before continuing.');
      return;
    }

    const payload = {
      patient_name: patientName.trim(),
      age: Number(age),
      gender,
      contact_number: contactNumber.trim() || undefined,
      abha_id: abhaId.trim() || undefined,
      medical_history: medicalHistory.trim() || undefined,
      phc_id: user?.associated_entity_id || 'phc-shirur-01',
      emergency_type: emergencyType,
      priority,
      symptoms: symptoms.trim(),
      spo2: spo2 !== '' ? Number(spo2) : null,
      heart_rate: heartRate !== '' ? Number(heartRate) : null,
      blood_pressure: bp.trim() || null,
      notes: notes.trim() || null,
      requires_icu: reqIcu,
      requires_ventilator: reqVentilator,
      requires_oxygen: reqOxygen,
      requires_emergency_physician: reqPhysician,
      specialist_type: specialistType.trim() || undefined,
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      enqueueOfflineAction({
        kind: 'CREATE_REFERRAL',
        label: `Offline referral for ${payload.patient_name}`,
        endpoint: '/referrals',
        payload,
      });
      setError('Internet offline — referral saved locally and will auto-sync as soon as connection returns.');
      return;
    }

    setLoading(true);
    try {
      const created = await referralApi.createReferral(payload);

      if (attachmentFile) {
        await referralApi.uploadAttachment(created.id, attachmentFile).catch(() => {});
      }

      navigate(`/phc/recommendations/${created.id}`);
    } catch (err: any) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueOfflineAction({
          kind: 'CREATE_REFERRAL',
          label: `Offline referral for ${payload.patient_name}`,
          endpoint: '/referrals',
          payload,
        });
        setError('Connection dropped — referral queued offline and will auto-sync when online.');
      } else {
        setError(err?.response?.data?.detail || 'Failed to create emergency referral.');
      }
    } finally {
      setLoading(false);
    }
  };

  const demoAllowed = import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEMO_PRESETS === 'true';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            to="/phc"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#64748B] hover:text-[#16324F] mb-1.5"
          >
            <ArrowLeft className="h-4 w-4" /> Back to PHC Dashboard
          </Link>
          <h2 className="typo-section-title">New Emergency Patient Referral</h2>
          <p className="text-base text-[#64748B] mt-1">
            Complete sections 1–6 to match the patient with verified receiving hospitals.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleClearForm}
            leftIcon={<RotateCcw className="h-4 w-4" />}
          >
            Reset Form
          </Button>
          {demoAllowed && (
            <Button variant="secondary" size="sm" onClick={handleLoadClinicalSample}>
              Load Test Case
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-lg bg-red-50 border border-red-200 text-base font-medium text-[#DC2626]"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <div className="flex items-center gap-2.5 pb-3.5 mb-4 border-b border-[#E2E8F0]">
            <UserIcon className="h-5 w-5 text-[#16324F]" />
            <h3 className="typo-card-title">1. Patient Information</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <Input
                label="Patient Full Name"
                required
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="Full name"
              />
            </div>
            <Input
              label="Age (Years)"
              type="number"
              min={0}
              max={120}
              required
              value={age}
              onChange={(e) => setAge(e.target.value !== '' ? Number(e.target.value) : '')}
              placeholder="e.g. 54"
            />
            <Select label="Gender" value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Other">Other</option>
            </Select>
            <Input
              label="Attendant / Patient Phone"
              type="tel"
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="+91 98XXXXXXXX"
            />
            <Input
              label="ABHA / Health ID (Optional)"
              type="text"
              value={abhaId}
              onChange={(e) => setAbhaId(e.target.value)}
              placeholder="14-digit ABHA"
            />
            <Select
              label="Emergency Classification"
              value={emergencyType}
              onChange={(e) => setEmergencyType(e.target.value)}
            >
              <option value="Acute Respiratory Distress">Acute Respiratory Distress</option>
              <option value="Acute Cardiac / Chest Pain">Acute Cardiac / Chest Pain</option>
              <option value="Polytrauma / Road Accident">Polytrauma / Road Accident</option>
              <option value="Suspected Acute Stroke">Suspected Acute Stroke</option>
              <option value="Obstetric Emergency">Obstetric Emergency</option>
              <option value="Pediatric Emergency">Pediatric Emergency</option>
              <option value="Other Critical Emergency">Other Critical Emergency</option>
            </Select>
            <Select label="Triage Priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MODERATE">MODERATE</option>
            </Select>
          </div>
        </Card>

        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 mb-4 border-b border-[#E2E8F0]">
            <div className="flex items-center gap-2.5">
              <ClipboardList className="h-5 w-5 text-[#16324F]" />
              <h3 className="typo-card-title">2. Symptoms, Voice Dictation &amp; Reports</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={voiceLang}
                onChange={(e) => setVoiceLang(e.target.value as 'en-IN' | 'hi-IN')}
                aria-label="Voice dictation language"
                className="h-9 px-2.5 bg-white border border-[#E2E8F0] rounded-md text-sm text-[#1E293B]"
              >
                <option value="en-IN">EN (India)</option>
                <option value="hi-IN">HI (India)</option>
              </select>
              <Button
                type="button"
                variant={voiceListening ? 'danger' : 'secondary'}
                size="sm"
                onClick={handleVoiceDictation}
                leftIcon={voiceListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4 text-[#0D9488]" />}
              >
                {voiceListening ? 'Listening...' : 'Dictate Symptoms'}
              </Button>
              <Button
                type="button"
                variant="teal"
                size="sm"
                loading={aiParsing}
                onClick={handleAiAnalyze}
                leftIcon={<Sparkles className="h-4 w-4" />}
              >
                AI Extract Needs
              </Button>
            </div>
          </div>
          {parserMode && (
            <div className="mb-3 text-xs font-medium text-[#0D9488]">
              Clinical requirements extracted via {parserMode.replace(/_/g, ' ')}. Review below before submitting.
            </div>
          )}
          <div className="space-y-4">
            <Textarea
              label="Presenting Clinical Symptoms"
              rows={3}
              required
              value={symptoms}
              onChange={(e) => setSymptoms(e.target.value)}
              placeholder="Describe or dictate breathing distress, chest pain, neurological deficits, trauma mechanism..."
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Textarea
                label="Relevant Medical History"
                rows={2}
                value={medicalHistory}
                onChange={(e) => setMedicalHistory(e.target.value)}
                placeholder="Known comorbidities, allergies, prior surgeries..."
              />
              <Textarea
                label="PHC Stabilization Notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Initial oxygenation, IV fluids, medications administered..."
              />
            </div>
            <div>
              <label className="block text-[15px] font-medium text-[#1E293B] mb-1.5">
                Attach ECG / Clinical Report / Image (Optional, max 2 MB)
              </label>
              <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] hover:bg-white text-sm font-medium text-[#1E293B] cursor-pointer">
                <Paperclip className="h-4 w-4 text-[#0D9488]" />
                <span>{attachmentFile ? attachmentFile.name : 'Choose PNG, JPEG, PDF, or TXT'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf,.txt"
                  onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex items-center gap-2.5 pb-3.5 mb-4 border-b border-[#E2E8F0]">
            <HeartPulse className="h-5 w-5 text-[#DC2626]" />
            <h3 className="typo-card-title">3. Vital Signs</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="SpO2 (%)"
              type="number"
              min={30}
              max={100}
              value={spo2}
              onChange={(e) => setSpo2(e.target.value !== '' ? Number(e.target.value) : '')}
              placeholder="e.g. 82"
              className={typeof spo2 === 'number' && spo2 < 90 ? 'text-[#DC2626] font-semibold' : ''}
              hint="Below 90% flags critical hypoxia"
            />
            <Input
              label="Heart Rate (bpm)"
              type="number"
              min={20}
              max={250}
              value={heartRate}
              onChange={(e) => setHeartRate(e.target.value !== '' ? Number(e.target.value) : '')}
              placeholder="e.g. 118"
            />
            <Input
              label="Blood Pressure (mmHg)"
              type="text"
              value={bp}
              onChange={(e) => setBp(e.target.value)}
              placeholder="e.g. 90/60"
            />
          </div>
        </Card>

        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 mb-4 border-b border-[#E2E8F0]">
            <div className="flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-[#0D9488]" />
              <div>
                <h3 className="typo-card-title">4. Required Medical Resources</h3>
                <p className="text-sm text-[#64748B]">
                  Auto-suggested from symptoms &amp; vitals. Review and correct any item before proceeding.
                </p>
              </div>
            </div>
            {manualOverride && (
              <button
                type="button"
                onClick={() => setManualOverride(false)}
                className="text-sm font-medium text-[#0D9488] hover:underline"
              >
                Re-sync from symptoms
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            {[
              { label: 'ICU Bed', checked: reqIcu, setter: setReqIcu },
              { label: 'Ventilator Ready', checked: reqVentilator, setter: setReqVentilator },
              { label: 'Oxygen Supply', checked: reqOxygen, setter: setReqOxygen },
              { label: 'Emergency Physician', checked: reqPhysician, setter: setReqPhysician },
            ].map((item) => (
              <label
                key={item.label}
                className={`flex items-center gap-3 p-3.5 rounded-lg border cursor-pointer text-[15px] font-medium transition-colors ${
                  item.checked
                    ? 'bg-[#F0FDFA] border-[#0D9488] text-[#16324F]'
                    : 'bg-white border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => {
                    setManualOverride(true);
                    item.setter(e.target.checked);
                  }}
                  className="h-4 w-4 rounded border-[#E2E8F0] text-[#0D9488] focus:ring-[#0D9488]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>

          <div className="max-w-md">
            <Input
              label="Preferred Specialist (Optional)"
              value={specialistType}
              onChange={(e) => {
                setManualOverride(true);
                setSpecialistType(e.target.value);
              }}
              placeholder="e.g. Cardiologist, Trauma Surgeon, Intensivist"
            />
          </div>
        </Card>

        <Card>
          <div className="flex items-center gap-2.5 pb-3.5 mb-4 border-b border-[#E2E8F0]">
            <CheckCircle2 className="h-5 w-5 text-[#16A34A]" />
            <h3 className="typo-card-title">
              5 &amp; 6. Clinical Consent &amp; Hospital Recommendations
            </h3>
          </div>

          <div className="p-4 rounded-lg bg-[#F5F7FA] border border-[#E2E8F0] flex items-start gap-3 text-base text-[#1E293B]">
            <input
              id="dpdp-consent"
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-[#E2E8F0] text-[#0D9488] focus:ring-[#0D9488]"
            />
            <label htmlFor="dpdp-consent" className="cursor-pointer leading-relaxed">
              <strong className="inline-flex items-center gap-1.5 text-[#16324F]">
                <ShieldCheck className="h-4 w-4 text-[#0D9488]" /> Emergency Data Sharing Consent (DPDP / ABDM):
              </strong>{' '}
              Patient or authorized attendant consents to sharing vital signs and clinical summary with candidate receiving hospitals and assigned ambulance personnel.
            </label>
          </div>

          <div className="mt-5 pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[#64748B]">
              Next step ranks regional hospitals by capability match, ICU/ventilator capacity, and road ETA.
            </p>
            <Button
              type="submit"
              variant="teal"
              size="lg"
              loading={loading}
              rightIcon={<ArrowRight className="h-5 w-5" />}
            >
              {loading ? 'Evaluating Hospitals...' : 'Continue to Hospital Recommendations'}
            </Button>
          </div>
        </Card>
      </form>
    </div>
  );
};
