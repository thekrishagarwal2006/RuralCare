export type UserRole = 'PHC_DOCTOR' | 'HOSPITAL_STAFF' | 'AMBULANCE_OPERATOR' | 'COMMAND_CENTER' | 'ADMIN';

export type ReferralStatus =
  | 'PENDING'
  | 'HOSPITAL_ACCEPTED'
  | 'ACCEPTED'
  | 'AMBULANCE_ASSIGNED'
  | 'IN_TRANSIT'
  | 'AT_RISK'
  | 'REROUTING'
  | 'ARRIVED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'CONNECTION_LOST';

export type RerouteDecision = 'CONTINUE' | 'WAIT_AND_STABILIZE' | 'REROUTE';

export interface User {
  id: string;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  associated_entity_id?: string;
  created_at: string;
}

export interface PHCCenter {
  id: string;
  name: string;
  city?: string;
  district: string;
  state: string;
  latitude: number;
  longitude: number;
  contact_number: string;
}

export interface HospitalResource {
  id: string;
  hospital_id: string;
  icu_total: number;
  icu_occupied: number;
  icu_reserved?: number;
  icu_available: number;
  general_beds_total: number;
  general_beds_occupied: number;
  general_beds_available: number;
  ventilators_total: number;
  ventilators_occupied: number;
  ventilators_reserved?: number;
  ventilators_available: number;
  oxygen_available: boolean;
  blood_units_available: number;
  emergency_doctors_available: number;
  specialists_available: number;
  last_updated: string;
}

export interface Hospital {
  id: string;
  hospital_code?: string;
  osm_id?: string;
  name: string;
  city?: string;
  district: string;
  state: string;
  address?: string;
  pincode?: string;
  tier: string;
  latitude: number;
  longitude: number;
  contact_number: string;
  is_active: boolean;
  is_demo?: boolean;
  resources?: HospitalResource;
}

export interface Patient {
  id: string;
  name: string;
  age: number;
  gender: string;
  contact_number?: string;
  medical_history?: string;
}

export interface ReferralRequirement {
  requires_icu: boolean;
  requires_ventilator: boolean;
  requires_oxygen: boolean;
  requires_emergency_physician: boolean;
  specialist_type?: string;
}

export interface Referral {
  id: string;
  referral_code: string;
  patient_id: string;
  phc_id: string;
  origin_doctor_id?: string;
  assigned_hospital_id?: string;
  assigned_ambulance_id?: string;
  status: ReferralStatus;
  emergency_type: string;
  priority: string;
  symptoms: string;
  spo2?: number;
  heart_rate?: number;
  blood_pressure?: string;
  notes?: string;
  handover_pin?: string;
  handover_verified_at?: string;
  created_at: string;
  patient?: Patient;
  requirements?: ReferralRequirement;
  hospital?: Hospital;
  phc?: PHCCenter;
}

export interface ScoreBreakdown {
  eta_score: number;
  capacity_score: number;
  tier_specialist_score: number;
  load_stability_score: number;
}

export interface HospitalSurgeForecast {
  hospital_id: string;
  hospital_name: string;
  icu_available: number;
  icu_total: number;
  ventilators_available: number;
  inbound_active_referrals: number;
  inbound_icu_referrals: number;
  inbound_vent_referrals: number;
  projected_icu_after_inbound: number;
  surge_risk: 'NORMAL' | 'WATCH' | 'CRITICAL' | string;
  forecast_message: string;
}

export interface HospitalCandidate {
  hospital?: Hospital;
  hospital_id: string;
  hospital_name: string;
  distance_km: number;
  eta_minutes: number;
  capability_match: boolean;
  missing_capabilities: string[];
  icu_available: number;
  ventilators_available: number;
  oxygen_available: boolean;
  score: number;
  recommendation_reason: string;
  score_breakdown?: ScoreBreakdown;
  surge_risk?: string;
  inbound_icu_count?: number;
  projected_icu_after_inbound?: number;
}

export interface Ambulance {
  id: string;
  vehicle_number: string;
  driver_name: string;
  driver_phone: string;
  ambulance_type?: string;
  has_ventilator?: boolean;
  has_oxygen_cylinder?: boolean;
  has_cardiac_monitor?: boolean;
  has_defibrillator?: boolean;
  home_hospital_id?: string;
  current_latitude: number;
  current_longitude: number;
  last_speed?: number;
  last_heading?: number;
  last_accuracy?: number | null;
  last_location_at?: string | null;
  connection_status?: string;
  is_available: boolean;
  completed_trips_count?: number;
  active_trips_count?: number;
  total_trips_count?: number;
  heading?: number;
  speed?: number;
}

export interface AmbulanceLocationPoint {
  id?: string;
  latitude: number;
  longitude: number;
  speed: number;
  heading: number;
  accuracy?: number | null;
  is_simulated?: boolean;
  timestamp: string;
}

export interface OSRMRouteResponse {
  source: 'osrm' | 'fallback';
  distance_km: number;
  eta_minutes: number;
  traffic_eta_minutes?: number;
  polyline: [number, number][];
  duration_sec: number;
  distance_m: number;
  destination_hospital_id?: string;
  destination_hospital_name?: string;
  steps?: any[];
}

export interface RerouteAlternativeSummary {
  hospital_id: string;
  hospital_name: string;
  distance_km: number;
  eta_minutes: number;
  icu_available: number;
  ventilators_available: number;
  oxygen_available: boolean;
  is_demo?: boolean;
}

export interface RerouteEvaluationResult {
  decision_id?: string;
  referral_id: string;
  referral_code: string;
  decision: RerouteDecision;
  reason: string;
  current_hospital_id: string;
  current_hospital_name: string;
  current_hospital_eta: number;
  recommended_hospital_id?: string;
  recommended_hospital_name?: string;
  recommended_hospital_eta?: number;
  alternatives?: RerouteAlternativeSummary[];
  polyline?: [number, number][];
  status: string;
  approval_status?: string;
  hospital_confirmed?: boolean;
  deduplicated?: boolean;
  timestamp?: string;
}

export interface ReferralEvent {
  id: string;
  referral_id: string;
  referral_code?: string;
  event_type: string;
  description: string;
  actor_id?: string;
  actor_name?: string;
  actor_role?: string;
  timestamp: string;
}

export interface AdminUserRecord {
  id: string;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  associated_entity_id?: string | null;
  created_at: string;
}

export interface WebSocketEventEnvelope {
  event_id?: string;
  seq?: number;
  timestamp?: string;
  event_type: string;
  channel?: string;
  data: any;
}
