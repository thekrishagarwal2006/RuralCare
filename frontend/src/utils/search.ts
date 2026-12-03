import { Ambulance, Hospital, PHCCenter, Referral, AdminUserRecord } from '../types';

const STOP_WORDS = new Set([
  'find',
  'show',
  'search',
  'for',
  'with',
  'in',
  'at',
  'on',
  'the',
  'all',
  'me',
  'list',
  'get',
  'available',
  'hospital',
  'hospitals',
  'center',
  'centers',
  'centre',
  'centres',
  'phc',
  'phcs',
  'ambulance',
  'ambulances',
  'patient',
  'patients',
  'referral',
  'referrals',
  'beds',
  'bed',
  'records',
  'record',
  'having',
  'near',
  'nearby',
  'खोजो',
  'दिखाओ',
  'अस्पताल',
  'एम्बुलेंस',
  'में',
  'के',
  'साथ',
  'और',
]);

const normalizeCompact = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '');

export interface ParsedSearchIntent {
  raw: string;
  tokens: string[];
  requireIcu: boolean;
  requireVentilator: boolean;
  requireOxygen: boolean;
  requireActive: boolean;
  requireCritical: boolean;
  requireOffline: boolean;
}

export function parseSearchIntent(query: string): ParsedSearchIntent {
  const lower = query.trim().toLowerCase();
  const requireIcu = /\bicu\b|आईसीयू/.test(lower);
  const requireVentilator = /\bventilator|ventilators|वेंटिलेटर/.test(lower);
  const requireOxygen = /\boxygen|o2|ऑक्सीजन/.test(lower);
  const requireActive = /\bactive\b|सक्रिय/.test(lower);
  const requireCritical = /\bcritical|urgent|emergency|गंभीर/.test(lower);
  const requireOffline = /\boffline\b/.test(lower);

  const rawWords = lower
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const tokens = rawWords.filter(
    (w) =>
      !STOP_WORDS.has(w) &&
      !['icu', 'ventilator', 'ventilators', 'oxygen', 'o2', 'active', 'offline'].includes(w)
  );

  return {
    raw: lower,
    tokens,
    requireIcu,
    requireVentilator,
    requireOxygen,
    requireActive,
    requireCritical,
    requireOffline,
  };
}

function matchesFields(fields: (string | number | undefined | null)[], intent: ParsedSearchIntent): boolean {
  if (!intent.raw) return true;
  const joined = fields.filter(Boolean).join(' ').toLowerCase();
  const compactJoined = normalizeCompact(joined);

  if (joined.includes(intent.raw) || compactJoined.includes(normalizeCompact(intent.raw))) {
    return true;
  }
  if (intent.tokens.length === 0) {
    return true;
  }
  return intent.tokens.every(
    (tok) => joined.includes(tok) || compactJoined.includes(normalizeCompact(tok))
  );
}

export function matchesHospitalSearch(
  hosp: Hospital & { icu_available?: number; admin_username?: string },
  query: string
): boolean {
  const intent = parseSearchIntent(query);
  if (!intent.raw) return true;

  const icuAvail = hosp.resources?.icu_available ?? hosp.icu_available ?? 0;
  const ventAvail = hosp.resources?.ventilators_available ?? 0;
  const o2Avail = hosp.resources?.oxygen_available ?? true;

  if (intent.requireIcu && icuAvail <= 0) return false;
  if (intent.requireVentilator && ventAvail <= 0) return false;
  if (intent.requireOxygen && !o2Avail) return false;

  return matchesFields(
    [hosp.name, hosp.city, hosp.district, hosp.state, hosp.tier, hosp.hospital_code, hosp.admin_username],
    intent
  );
}

export function matchesReferralSearch(ref: Referral, query: string): boolean {
  const intent = parseSearchIntent(query);
  if (!intent.raw) return true;

  if (intent.requireActive && ['COMPLETED', 'CANCELLED'].includes(ref.status)) return false;
  if (intent.requireCritical && ref.priority !== 'CRITICAL' && ref.status !== 'AT_RISK') return false;

  return matchesFields(
    [
      ref.referral_code,
      ref.patient?.name,
      ref.emergency_type,
      ref.symptoms,
      ref.hospital?.name,
      ref.phc?.name,
      ref.status,
      ref.priority,
    ],
    intent
  );
}

export function matchesPhcSearch(
  phc: PHCCenter & { doctor_username?: string },
  query: string
): boolean {
  const intent = parseSearchIntent(query);
  if (!intent.raw) return true;
  return matchesFields([phc.name, phc.city, phc.district, phc.state, phc.doctor_username], intent);
}

export function matchesAmbulanceSearch(
  amb: Ambulance & { home_hospital_name?: string; operator_username?: string },
  query: string
): boolean {
  const intent = parseSearchIntent(query);
  if (!intent.raw) return true;

  const status = amb.connection_status || 'OFFLINE';
  if (intent.requireActive && status !== 'ONLINE') return false;
  if (intent.requireOffline && status !== 'OFFLINE') return false;

  return matchesFields(
    [amb.vehicle_number, amb.driver_name, amb.driver_phone, amb.ambulance_type, amb.home_hospital_name, amb.operator_username, status],
    intent
  );
}

export function matchesAuditEventSearch(ev: any, query: string): boolean {
  const intent = parseSearchIntent(query);
  if (!intent.raw) return true;
  return matchesFields(
    [ev.event_type, ev.description, ev.referral_code, ev.referral_id, ev.actor_name, ev.actor_role],
    intent
  );
}

export function matchesUserSearch(u: AdminUserRecord, query: string): boolean {
  const intent = parseSearchIntent(query);
  if (!intent.raw) return true;
  return matchesFields([u.username, u.full_name, u.email, u.role, u.associated_entity_id], intent);
}
