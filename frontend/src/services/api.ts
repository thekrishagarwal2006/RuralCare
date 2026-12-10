import axios from 'axios';
import { getStoredToken } from '../utils/authStorage';
import {
  Hospital,
  HospitalResource,
  PHCCenter,
  Referral,
  HospitalCandidate,
  Ambulance,
  AmbulanceLocationPoint,
  RerouteEvaluationResult,
  OSRMRouteResponse,
  ReferralEvent,
} from '../types';

const getDefaultApiBaseUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  if (
    import.meta.env.PROD ||
    (typeof window !== 'undefined' &&
      (window.location.port === '3000' ||
        window.location.port === '' ||
        window.location.port === '80' ||
        window.location.protocol === 'https:'))
  ) {
    return '/api/v1';
  }
  return 'http://127.0.0.1:8001/api/v1';
};

export const API_BASE_URL = getDefaultApiBaseUrl();

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 65000,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const authApi = {
  login: async (username: string, password: string) => {
    const res = await api.post('/auth/login', { username, password });
    return res.data;
  },
  changePassword: async (currentPassword: string, newPassword: string) => {
    const res = await api.post('/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    });
    return res.data;
  },
};

export const phcApi = {
  getCenters: async (filters?: { state?: string; district?: string; city?: string }): Promise<PHCCenter[]> => {
    const res = await api.get('/phc/centers', { params: filters });
    return res.data;
  },
  getCenter: async (id: string): Promise<PHCCenter> => {
    const res = await api.get(`/phc/centers/${id}`);
    return res.data;
  },
};

export const hospitalApi = {
  getHospitals: async (
    includeDemo = true,
    filters?: { state?: string; district?: string; city?: string }
  ): Promise<Hospital[]> => {
    const res = await api.get('/hospitals', { params: { include_demo: includeDemo, ...filters } });
    return res.data;
  },
  getLocationHierarchy: async (): Promise<{
    default_state: string;
    default_district: string;
    hierarchy: Record<string, Record<string, string[]>>;
  }> => {
    const res = await api.get('/hospitals/locations/hierarchy');
    return res.data;
  },
  getHospital: async (id: string): Promise<Hospital> => {
    const res = await api.get(`/hospitals/${id}`);
    return res.data;
  },
  getStats: async (id: string) => {
    const res = await api.get(`/hospitals/${id}/stats`);
    return res.data;
  },
  getResources: async (id: string): Promise<HospitalResource> => {
    const res = await api.get(`/hospitals/${id}/resources`);
    return res.data;
  },
  updateResources: async (id: string, updateData: Partial<HospitalResource>): Promise<HospitalResource> => {
    const res = await api.put(`/hospitals/${id}/resources`, updateData);
    return res.data;
  },
};

export const referralApi = {
  parseClinical: async (data: {
    symptoms: string;
    spo2?: number | null;
    heart_rate?: number | null;
    blood_pressure?: string | null;
  }) => {
    const res = await api.post('/referrals/parse-clinical', data);
    return res.data;
  },
  createReferral: async (data: any): Promise<Referral> => {
    const res = await api.post('/referrals', data);
    return res.data;
  },
  uploadAttachment: async (referralId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await api.post(`/referrals/${referralId}/attachments`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },
  getAttachments: async (referralId: string) => {
    const res = await api.get(`/referrals/${referralId}/attachments`);
    return res.data;
  },
  getReferral: async (id: string): Promise<Referral> => {
    const res = await api.get(`/referrals/${id}`);
    return res.data;
  },
  getEvents: async (id: string): Promise<ReferralEvent[]> => {
    const res = await api.get(`/referrals/${id}/events`);
    return res.data;
  },
  getForPhc: async (phcId: string): Promise<Referral[]> => {
    const res = await api.get(`/referrals/phc/${phcId}/list`);
    return res.data;
  },
  getRecommendations: async (id: string): Promise<HospitalCandidate[]> => {
    const res = await api.post(`/referrals/${id}/recommendations`);
    return res.data;
  },
  acceptHospital: async (referralId: string, hospitalId: string, ambulanceId?: string) => {
    const params: any = { hospital_id: hospitalId };
    if (ambulanceId) params.ambulance_id = ambulanceId;
    const res = await api.post(`/referrals/${referralId}/accept`, null, { params });
    return res.data;
  },
  hospitalDecision: async (referralId: string, action: 'ACCEPT' | 'REJECT', reason?: string) => {
    const res = await api.post(`/referrals/${referralId}/hospital-decision`, null, {
      params: { action, reason },
    });
    return res.data;
  },
  verifyHandover: async (referralId: string, pin: string) => {
    const res = await api.post(`/referrals/${referralId}/verify-handover`, { pin });
    return res.data;
  },
  completeReferral: async (
    referralId: string,
    payload?: { outcome_status?: string; outcome_notes?: string; feedback_rating?: number }
  ) => {
    const res = await api.post(`/referrals/${referralId}/complete`, payload ?? {});
    return res.data;
  },
  cancelReferral: async (referralId: string, reason?: string) => {
    const res = await api.post(`/referrals/${referralId}/cancel`, null, { params: { reason } });
    return res.data;
  },
  getIncomingForHospital: async (hospitalId: string): Promise<Referral[]> => {
    const res = await api.get(`/referrals/hospital/${hospitalId}/incoming`);
    return res.data;
  },
  getHistorySummary: async (
    entityType: 'phc' | 'hospital' | 'ambulance',
    entityId?: string,
    period: 'day' | 'month' | 'year' | 'all' = 'all'
  ) => {
    const res = await api.get('/referrals/history/summary', {
      params: { entity_type: entityType, entity_id: entityId, period },
    });
    return res.data;
  },
  getActiveForAmbulance: async (ambulanceId: string): Promise<Referral | null> => {
    const res = await api.get(`/referrals/ambulance/${ambulanceId}/active`);
    return res.data;
  },
};

export const ambulanceApi = {
  getAmbulances: async (): Promise<Ambulance[]> => {
    const res = await api.get('/ambulances');
    return res.data;
  },
  getAmbulance: async (id: string): Promise<Ambulance> => {
    const res = await api.get(`/ambulances/${id}`);
    return res.data;
  },
  getLocationHistory: async (id: string, limit = 200): Promise<AmbulanceLocationPoint[]> => {
    const res = await api.get(`/ambulances/${id}/locations`, { params: { limit } });
    return res.data;
  },
  updateLocation: async (
    id: string,
    lat: number,
    lon: number,
    speed = 0,
    heading = 0,
    accuracy?: number | null,
    timestamp?: string,
    isSimulated = false
  ) => {
    const res = await api.post(`/ambulances/${id}/location`, {
      latitude: lat,
      longitude: lon,
      speed,
      heading,
      accuracy: accuracy ?? null,
      timestamp: timestamp || new Date().toISOString(),
      is_simulated: isSimulated,
    });
    return res.data;
  },
  syncLocationBatch: async (id: string, locations: AmbulanceLocationPoint[]) => {
    const res = await api.post(`/ambulances/${id}/locations/batch`, { locations });
    return res.data;
  },
  controlJourney: async (id: string, action: 'start' | 'pause' | 'stop' | 'arrive' | 'connection_lost') => {
    const res = await api.post(`/ambulances/${id}/journey/${action}`);
    return res.data;
  },
  getRoute: async (
    id: string,
    params?: { start_lat?: number; start_lon?: number; end_lat?: number; end_lon?: number }
  ): Promise<OSRMRouteResponse> => {
    const res = await api.get(`/ambulances/${id}/route`, { params });
    return res.data;
  },
  getDispatchRecommendations: async (phcLat: number, phcLon: number, requiresVentilator = false, requiresOxygen = true) => {
    const res = await api.get('/ambulances/dispatch/recommendations', {
      params: { phc_lat: phcLat, phc_lon: phcLon, requires_ventilator: requiresVentilator, requires_oxygen: requiresOxygen },
    });
    return res.data;
  },
};

export const reroutingApi = {
  evaluate: async (referralId: string, lat?: number, lon?: number): Promise<RerouteEvaluationResult> => {
    const res = await api.post('/rerouting/evaluate', {
      referral_id: referralId,
      current_latitude: lat,
      current_longitude: lon,
    });
    return res.data;
  },
  getHistory: async (referralId: string) => {
    const res = await api.get(`/rerouting/referral/${referralId}`);
    return res.data;
  },
  accept: async (referralId: string, targetHospitalId: string, hospitalConfirmed = false) => {
    const res = await api.post(
      `/rerouting/${referralId}/approve`,
      { hospital_confirmed: hospitalConfirmed },
      { params: { target_hospital_id: targetHospitalId, hospital_confirmed: hospitalConfirmed } }
    );
    return res.data;
  },
  approve: async (referralId: string, targetHospitalId: string, hospitalConfirmed = false) => {
    const res = await api.post(
      `/rerouting/${referralId}/approve`,
      { hospital_confirmed: hospitalConfirmed },
      { params: { target_hospital_id: targetHospitalId, hospital_confirmed: hospitalConfirmed } }
    );
    return res.data;
  },
  confirmHospital: async (referralId: string) => {
    const res = await api.post(`/rerouting/${referralId}/hospital-confirm`);
    return res.data;
  },
  reject: async (referralId: string, targetHospitalId?: string, reason?: string) => {
    const res = await api.post(
      `/rerouting/${referralId}/reject`,
      { reason },
      { params: { target_hospital_id: targetHospitalId, reevaluate_next: true } }
    );
    return res.data;
  },
};

export const commandCenterApi = {
  getOverview: async (filters?: { state?: string; district?: string; city?: string }) => {
    const res = await api.get('/command-center/overview', { params: filters });
    return res.data;
  },
  getAnalytics: async () => {
    const res = await api.get('/command-center/analytics');
    return res.data;
  },
  exportAnalyticsCsv: async () => {
    const res = await api.get('/command-center/analytics/export-csv', { responseType: 'blob' });
    return res.data as Blob;
  },
};

export const demoApi = {
  triggerIcuDepletion: async (hospitalId: string) => {
    const res = await api.post(`/demo/trigger-icu-depletion/${hospitalId}`);
    return res.data;
  },
  restoreResources: async (hospitalId: string) => {
    const res = await api.post(`/demo/trigger-resource-restore/${hospitalId}`);
    return res.data;
  },
  triggerRerouteEval: async (referralId: string) => {
    const res = await api.post(`/demo/trigger-reroute-evaluation/${referralId}`);
    return res.data;
  },
};

export const adminApi = {
  getStats: async () => {
    const res = await api.get('/admin/stats');
    return res.data;
  },
  getHospitals: async (filters?: { state?: string; district?: string; city?: string }) => {
    const res = await api.get('/admin/hospitals', { params: filters });
    return res.data;
  },
  registerHospital: async (data: any) => {
    const res = await api.post('/admin/hospitals', data);
    return res.data;
  },
  updateHospital: async (hospitalId: string, data: any) => {
    const res = await api.put(`/admin/hospitals/${hospitalId}`, data);
    return res.data;
  },
  resetUserPassword: async (username: string) => {
    const res = await api.post(`/admin/users/${username}/reset-password`);
    return res.data;
  },
  getAmbulances: async () => {
    const res = await api.get('/admin/ambulances');
    return res.data;
  },
  registerAmbulance: async (data: any) => {
    const res = await api.post('/admin/ambulances', data);
    return res.data;
  },
  getPhcs: async () => {
    const res = await api.get('/admin/phcs');
    return res.data;
  },
  registerPhc: async (data: any) => {
    const res = await api.post('/admin/phcs', data);
    return res.data;
  },
  importHospitalsCsv: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await api.post('/admin/hospitals/import-csv', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },
  importAmbulancesCsv: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await api.post('/admin/ambulances/import-csv', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },
  anonymizeArchivedPii: async (olderThanDays = 30) => {
    const res = await api.post('/admin/privacy/anonymize-archived', null, {
      params: { older_than_days: olderThanDays },
    });
    return res.data;
  },
  getUsers: async () => {
    const res = await api.get('/admin/users');
    return res.data;
  },
  getSystemHealth: async () => {
    const res = await api.get('/admin/health');
    return res.data;
  },
};
