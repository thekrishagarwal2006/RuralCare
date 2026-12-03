import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  Plus,
  Key,
  RefreshCw,
  Activity,
  Users,
  Truck,
  CheckCircle2,
  Edit3,
  Upload,
  Lock,
  Server,
  History,
  X,
} from 'lucide-react';
import { adminApi, hospitalApi } from '../../services/api';
import { useWebSocketContext } from '../../contexts/WebSocketContext';
import { AdminUserRecord } from '../../types';
import {
  matchesAmbulanceSearch,
  matchesHospitalSearch,
  matchesPhcSearch,
  matchesUserSearch,
} from '../../utils/search';
import {
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DashboardSkeleton,
  DataTable,
  ErrorState,
  Input,
  SearchBar,
  Select,
  StatCard,
  TableColumn,
} from '../../components/ui';

type AdminTab = 'hospitals' | 'phcs' | 'ambulances' | 'users' | 'health';

export const AdminPortal: React.FC = () => {
  const { lastEvent, reconnectVersion } = useWebSocketContext();
  const [stats, setStats] = useState<any>(null);
  const [hospitals, setHospitals] = useState<any[]>([]);
  const [phcs, setPhcs] = useState<any[]>([]);
  const [ambulances, setAmbulances] = useState<any[]>([]);
  const [usersList, setUsersList] = useState<AdminUserRecord[]>([]);
  const [sysHealth, setSysHealth] = useState<any>(null);
  const [hierarchy, setHierarchy] = useState<Record<string, Record<string, string[]>>>({});

  const [selectedState, setSelectedState] = useState<string>('Maharashtra');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('Pune');
  const [selectedCity, setSelectedCity] = useState<string>('');
  const [activeTab, setActiveTab] = useState<AdminTab>('hospitals');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [hospModalOpen, setHospModalOpen] = useState<boolean>(false);
  const [newHospData, setNewHospData] = useState({
    name: '',
    state: 'Maharashtra',
    district: 'Pune',
    city: 'Pune',
    tier: 'Tertiary Specialty',
    latitude: 18.5204,
    longitude: 73.8567,
    contact_number: '+91 20 2600 0000',
    icu_total: 10,
    general_beds_total: 50,
    ventilators_total: 5,
    emergency_doctors_available: 3,
  });
  const [regResult, setRegResult] = useState<any>(null);

  const [editingHosp, setEditingHosp] = useState<any>(null);

  const [phcModalOpen, setPhcModalOpen] = useState<boolean>(false);
  const [newPhcData, setNewPhcData] = useState({
    name: '',
    state: 'Maharashtra',
    district: 'Pune',
    city: 'Pune',
    latitude: 18.8286,
    longitude: 74.3789,
    contact_number: '+91 2138 220000',
  });
  const [phcRegResult, setPhcRegResult] = useState<any>(null);

  const [ambModalOpen, setAmbModalOpen] = useState<boolean>(false);
  const [newAmbData, setNewAmbData] = useState({
    vehicle_number: '',
    driver_name: '',
    driver_phone: '+91 ',
    ambulance_type: 'ALS',
    has_ventilator: true,
    has_oxygen_cylinder: true,
    home_hospital_id: '',
    latitude: 18.525143,
    longitude: 73.869566,
  });
  const [ambRegResult, setAmbRegResult] = useState<any>(null);

  const [resetTargetUser, setResetTargetUser] = useState<string | null>(null);
  const [dpdpConfirmOpen, setDpdpConfirmOpen] = useState<boolean>(false);
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [resetBanner, setResetBanner] = useState<{ username: string; password: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const filters: any = {};
      if (selectedState) filters.state = selectedState;
      if (selectedDistrict) filters.district = selectedDistrict;
      if (selectedCity) filters.city = selectedCity;
      const [statsRes, hospRes, phcRes, ambRes, usersRes, healthRes, hierRes] = await Promise.all([
        adminApi.getStats(),
        adminApi.getHospitals(filters),
        adminApi.getPhcs(),
        adminApi.getAmbulances(),
        adminApi.getUsers().catch(() => []),
        adminApi.getSystemHealth().catch(() => null),
        hospitalApi.getLocationHierarchy().catch(() => null),
      ]);
      setStats(statsRes);
      setHospitals(hospRes);
      setPhcs(phcRes);
      setAmbulances(ambRes);
      setUsersList(usersRes);
      setSysHealth(healthRes);
      if (hierRes?.hierarchy) setHierarchy(hierRes.hierarchy);
    } catch (err: any) {
      setError(err?.response?.data?.detail || 'Failed to load administrative registry.');
    } finally {
      setLoading(false);
    }
  }, [selectedState, selectedDistrict, selectedCity]);

  useEffect(() => {
    loadData();
  }, [loadData, reconnectVersion]);

  useEffect(() => {
    if (lastEvent && lastEvent.event_type !== 'AMBULANCE_LOCATION_UPDATED') {
      loadData();
    }
  }, [lastEvent, loadData]);

  const handleRegisterHospital = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await adminApi.registerHospital(newHospData);
      setRegResult(res);
      loadData();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Hospital registration failed');
    }
  };

  const handleSaveHospitalEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHosp) return;
    try {
      await adminApi.updateHospital(editingHosp.id, {
        contact_number: editingHosp.contact_number,
        icu_total: Number(editingHosp.icu_total),
        latitude: Number(editingHosp.latitude),
        longitude: Number(editingHosp.longitude),
        is_demo: Boolean(editingHosp.is_demo),
      });
      setEditingHosp(null);
      loadData();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Failed to update hospital');
    }
  };

  const handleRegisterPhc = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await adminApi.registerPhc(newPhcData);
      setPhcRegResult(res);
      loadData();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'PHC registration failed');
    }
  };

  const handleRegisterAmbulance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await adminApi.registerAmbulance({
        ...newAmbData,
        home_hospital_id: newAmbData.home_hospital_id || hospitals[0]?.id || null,
      });
      setAmbRegResult(res);
      loadData();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Failed to register ambulance');
    }
  };

  const executeResetPassword = async () => {
    if (!resetTargetUser || resetTargetUser === 'N/A') return;
    setActionBusy(true);
    try {
      const res = await adminApi.resetUserPassword(resetTargetUser);
      setResetBanner({ username: res.username, password: res.temporary_password });
      setResetTargetUser(null);
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Failed to reset password');
    } finally {
      setActionBusy(false);
    }
  };

  const executePrivacyPurge = async () => {
    setActionBusy(true);
    try {
      const res = await adminApi.anonymizeArchivedPii(30);
      setStatusMessage(
        `DPDP retention check complete: masked ${res.anonymized_patients} archived patient record(s) older than 30 days.`
      );
      setDpdpConfirmOpen(false);
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Privacy cleanup failed');
    } finally {
      setActionBusy(false);
    }
  };

  const handleBulkCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await adminApi.importHospitalsCsv(file);
      setStatusMessage(
        `Imported ${res.imported_count} hospital(s) cleanly (skipped ${res.skipped_count} duplicate or invalid rows).`
      );
      loadData();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'CSV import failed');
    } finally {
      e.target.value = '';
    }
  };

  const handleBulkAmbulanceCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await adminApi.importAmbulancesCsv(file);
      setStatusMessage(
        `Imported ${res.imported_count} ambulance(s) cleanly (skipped ${res.skipped_count} duplicate or invalid rows).`
      );
      loadData();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Ambulance CSV import failed');
    } finally {
      e.target.value = '';
    }
  };

  const filteredHospitals = useMemo(
    () => hospitals.filter((h) => matchesHospitalSearch(h, searchQuery)),
    [hospitals, searchQuery]
  );

  const filteredPhcs = useMemo(
    () => phcs.filter((p) => matchesPhcSearch(p, searchQuery)),
    [phcs, searchQuery]
  );

  const filteredAmbulances = useMemo(
    () => ambulances.filter((a) => matchesAmbulanceSearch(a, searchQuery)),
    [ambulances, searchQuery]
  );

  const filteredUsers = useMemo(
    () => usersList.filter((u) => matchesUserSearch(u, searchQuery)),
    [usersList, searchQuery]
  );

  const currentTabCounts =
    activeTab === 'hospitals'
      ? { count: filteredHospitals.length, total: hospitals.length }
      : activeTab === 'phcs'
      ? { count: filteredPhcs.length, total: phcs.length }
      : activeTab === 'ambulances'
      ? { count: filteredAmbulances.length, total: ambulances.length }
      : { count: filteredUsers.length, total: usersList.length };

  const hospitalColumns: TableColumn<any>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (h) => (
        <div>
          <span className="font-semibold text-[#16324F] tabular-nums">{h.hospital_code}</span>
          <div className="mt-1">
            <span
              className={`text-sm font-medium px-2 py-0.5 rounded border ${
                h.is_demo
                  ? 'bg-amber-50 text-[#D97706] border-amber-200'
                  : 'bg-green-50 text-[#16A34A] border-green-200'
              }`}
            >
              {h.is_demo ? 'Demo' : 'Verified'}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'facility',
      header: 'Facility',
      render: (h) => (
        <div>
          <div className="font-semibold text-[#1E293B]">{h.name}</div>
          <div className="text-sm text-[#64748B]">
            {h.tier} • {h.contact_number}
          </div>
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Location',
      render: (h) => (
        <div>
          <div>
            {h.city || h.district}, {h.district}
          </div>
          <div className="text-sm text-[#64748B] tabular-nums">
            {h.state} • {h.latitude.toFixed(4)}, {h.longitude.toFixed(4)}
          </div>
        </div>
      ),
    },
    {
      key: 'icu',
      header: 'ICU Available',
      render: (h) => (
        <span
          className={`px-2.5 py-0.5 rounded border font-semibold tabular-nums text-sm ${
            h.icu_available > 0
              ? 'bg-green-50 text-[#16A34A] border-green-200'
              : 'bg-red-50 text-[#DC2626] border-red-200'
          }`}
        >
          {h.icu_available} / {h.icu_total}
        </span>
      ),
    },
    {
      key: 'username',
      header: 'Admin User',
      render: (h) => <span className="font-mono text-[#16324F]">{h.admin_username}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (h) => (
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setEditingHosp({ ...h })}
            leftIcon={<Edit3 className="h-4 w-4" />}
          >
            Edit
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setResetTargetUser(h.admin_username)}
            leftIcon={<Key className="h-4 w-4" />}
          >
            Reset PW
          </Button>
        </div>
      ),
    },
  ];

  const phcColumns: TableColumn<any>[] = [
    {
      key: 'name',
      header: 'PHC Name',
      render: (p) => <span className="font-semibold text-[#1E293B]">{p.name}</span>,
    },
    {
      key: 'district',
      header: 'Location',
      render: (p) => (
        <span>
          {p.district}, {p.state}
        </span>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (p) => <span className="text-[#64748B]">{p.contact_number}</span>,
    },
    {
      key: 'username',
      header: 'Doctor Username',
      render: (p) => <span className="font-mono text-[#0D9488]">{p.doctor_username}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (p) => (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setResetTargetUser(p.doctor_username)}
          leftIcon={<Key className="h-4 w-4" />}
        >
          Reset PW
        </Button>
      ),
    },
  ];

  const ambulanceColumns: TableColumn<any>[] = [
    {
      key: 'vehicle',
      header: 'Vehicle',
      render: (a) => <span className="font-semibold text-[#16324F]">{a.vehicle_number}</span>,
    },
    {
      key: 'driver',
      header: 'Operator',
      render: (a) => (
        <div>
          <div className="font-medium text-[#1E293B]">{a.driver_name}</div>
          <div className="text-sm text-[#64748B]">{a.driver_phone}</div>
        </div>
      ),
    },
    {
      key: 'hub',
      header: 'Tier / Base Hub',
      render: (a) => (
        <span>
          {a.ambulance_type} • {a.home_hospital_name}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'GPS / Trips',
      render: (a) => (
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded border border-[#E2E8F0] bg-[#F5F7FA] font-medium text-sm">
            {a.connection_status}
          </span>
          <span className="text-sm text-[#0D9488] font-semibold tabular-nums">
            {a.completed_trips_count ?? 0} trips
          </span>
        </div>
      ),
    },
    {
      key: 'username',
      header: 'Operator Login',
      render: (a) => <span className="font-mono text-[#16324F]">{a.operator_username}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (a) => (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setResetTargetUser(a.operator_username)}
          leftIcon={<Key className="h-4 w-4" />}
        >
          Reset PW
        </Button>
      ),
    },
  ];

  const userColumns: TableColumn<AdminUserRecord>[] = [
    {
      key: 'username',
      header: 'Username',
      render: (u) => <span className="font-mono font-semibold text-[#16324F]">{u.username}</span>,
    },
    {
      key: 'name',
      header: 'Full Name',
      render: (u) => (
        <div>
          <div className="font-medium text-[#1E293B]">{u.full_name}</div>
          <div className="text-sm text-[#64748B]">{u.email}</div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (u) => (
        <span className="px-2.5 py-0.5 rounded border border-[#E2E8F0] bg-[#F5F7FA] text-sm font-medium">
          {u.role.replace(/_/g, ' ')}
        </span>
      ),
    },
    {
      key: 'entity',
      header: 'Entity ID',
      render: (u) => (
        <span className="font-mono text-sm text-[#64748B]">
          {u.associated_entity_id || 'Network-wide'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (u) => (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setResetTargetUser(u.username)}
          leftIcon={<Key className="h-4 w-4" />}
        >
          Reset PW
        </Button>
      ),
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
      {error && <ErrorState message={error} onRetry={loadData} />}

      {statusMessage && (
        <div className="p-4 rounded-lg bg-green-50 border border-green-200 text-base font-medium text-[#16A34A] flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-sm text-[#64748B] hover:text-[#1E293B]"
          >
            Dismiss
          </button>
        </div>
      )}

      {resetBanner && (
        <div className="p-4 rounded-lg bg-[#EEF3F8] border border-[#16324F]/30 flex flex-wrap items-center justify-between gap-3 text-base">
          <div>
            <span className="font-semibold text-[#16324F]">Temporary Password Issued for </span>
            <span className="font-mono font-semibold">{resetBanner.username}</span>:{' '}
            <span className="font-mono bg-white px-2.5 py-0.5 rounded border border-[#E2E8F0] text-[#D97706] font-semibold">
              {resetBanner.password}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setResetBanner(null)}
            className="text-sm font-medium text-[#64748B] hover:text-[#1E293B]"
          >
            Dismiss
          </button>
        </div>
      )}

      <Card padding="md" className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="typo-section-title">Registry, Fleet &amp; Access Administration</h2>
          <p className="text-base text-[#64748B] mt-0.5">
            Manage verified hospitals, PHCs, ambulances, user accounts, and system compliance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={loadData}
            leftIcon={<RefreshCw className="h-4 w-4" />}
          >
            Refresh
          </Button>
          <label className="inline-flex items-center justify-center min-h-[38px] px-3.5 py-1.5 rounded-md text-[15px] font-medium bg-white hover:bg-[#F5F7FA] text-[#1E293B] border border-[#E2E8F0] gap-1.5 cursor-pointer">
            <Upload className="h-4 w-4 text-[#0D9488]" />
            <span>Import Hospitals CSV</span>
            <input type="file" accept=".csv" onChange={handleBulkCsvUpload} className="hidden" />
          </label>
          <label className="inline-flex items-center justify-center min-h-[38px] px-3.5 py-1.5 rounded-md text-[15px] font-medium bg-white hover:bg-[#F5F7FA] text-[#1E293B] border border-[#E2E8F0] gap-1.5 cursor-pointer">
            <Upload className="h-4 w-4 text-[#16324F]" />
            <span>Import Fleet CSV</span>
            <input type="file" accept=".csv" onChange={handleBulkAmbulanceCsvUpload} className="hidden" />
          </label>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setDpdpConfirmOpen(true)}
            leftIcon={<Lock className="h-4 w-4 text-[#0D9488]" />}
          >
            DPDP Mask (&gt;30d)
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setPhcRegResult(null);
              setPhcModalOpen(true);
            }}
            leftIcon={<Plus className="h-4 w-4" />}
          >
            Add PHC
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setAmbRegResult(null);
              setAmbModalOpen(true);
            }}
            leftIcon={<Truck className="h-4 w-4" />}
          >
            Add Ambulance
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setRegResult(null);
              setHospModalOpen(true);
            }}
            leftIcon={<Plus className="h-4 w-4" />}
          >
            Add Hospital
          </Button>
        </div>
      </Card>

      {stats && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label="Registered Hospitals"
            value={stats.total_hospitals}
            helper="Salted bcrypt credentials active"
            icon={<Building2 className="h-5 w-5 text-[#16324F]" />}
          />
          <StatCard
            label="Primary Health Centres"
            value={stats.total_phcs}
            helper="Connected origin facilities"
            icon={<Activity className="h-5 w-5 text-[#0D9488]" />}
            tone="teal"
          />
          <StatCard
            label="Network ICU Pool"
            value={`${stats.icu_available} / ${stats.icu_total_capacity}`}
            helper={`${stats.icu_occupancy_pct}% current occupancy`}
            icon={<Users className="h-5 w-5 text-[#16A34A]" />}
            tone="success"
          />
          <StatCard
            label="Active Referrals / Fleet"
            value={`${stats.active_emergency_referrals} / ${stats.total_ambulances}`}
            helper="Live corridor transfers / units"
            icon={<Truck className="h-5 w-5 text-[#D97706]" />}
            tone="warning"
          />
        </div>
      )}

      <Card padding="md" className="space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
          <div className="flex flex-wrap gap-2 text-sm">
            {[
              { id: 'hospitals' as const, label: `Hospitals (${hospitals.length})` },
              { id: 'phcs' as const, label: `PHCs (${phcs.length})` },
              { id: 'ambulances' as const, label: `Ambulances (${ambulances.length})` },
              { id: 'users' as const, label: `Users (${usersList.length})` },
              { id: 'health' as const, label: 'System Health' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 rounded-md font-medium border transition-colors ${
                  activeTab === t.id
                    ? 'bg-[#16324F] text-white border-[#16324F]'
                    : 'bg-white text-[#64748B] border-[#E2E8F0] hover:text-[#1E293B]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {activeTab === 'hospitals' && (
              <>
                <select
                  value={selectedState}
                  onChange={(e) => {
                    setSelectedState(e.target.value);
                    setSelectedDistrict('');
                    setSelectedCity('');
                  }}
                  className="h-11 px-3 bg-white border border-[#E2E8F0] rounded-md text-[15px] text-[#1E293B]"
                >
                  <option value="">All States</option>
                  {Object.keys(hierarchy).map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedDistrict}
                  onChange={(e) => {
                    setSelectedDistrict(e.target.value);
                    setSelectedCity('');
                  }}
                  className="h-11 px-3 bg-white border border-[#E2E8F0] rounded-md text-[15px] text-[#1E293B]"
                >
                  <option value="">All Districts</option>
                  {(selectedState && hierarchy[selectedState]
                    ? Object.keys(hierarchy[selectedState])
                    : []
                  ).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedCity}
                  onChange={(e) => setSelectedCity(e.target.value)}
                  className="h-11 px-3 bg-white border border-[#E2E8F0] rounded-md text-[15px] text-[#1E293B]"
                >
                  <option value="">All Cities</option>
                  {(selectedState && selectedDistrict && hierarchy[selectedState]?.[selectedDistrict]
                    ? hierarchy[selectedState][selectedDistrict]
                    : []
                  ).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </>
            )}

            {activeTab !== 'health' && (
              <SearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={`Search ${activeTab} or speak...`}
                resultCount={currentTabCounts.count}
                totalCount={currentTabCounts.total}
                className="w-full sm:w-80"
              />
            )}
          </div>
        </div>

        {activeTab === 'hospitals' && (
          <DataTable
            columns={hospitalColumns}
            rows={filteredHospitals}
            rowKey={(h) => h.id}
            emptyTitle="No hospitals match filters"
          />
        )}

        {activeTab === 'phcs' && (
          <DataTable
            columns={phcColumns}
            rows={filteredPhcs}
            rowKey={(p) => p.id}
            emptyTitle="No PHC centers found"
          />
        )}

        {activeTab === 'ambulances' && (
          <DataTable
            columns={ambulanceColumns}
            rows={filteredAmbulances}
            rowKey={(a) => a.id}
            emptyTitle="No ambulances found"
          />
        )}

        {activeTab === 'users' && (
          <DataTable
            columns={userColumns}
            rows={filteredUsers}
            rowKey={(u) => u.id}
            emptyTitle="No user accounts found"
          />
        )}

        {activeTab === 'health' && (
          <div className="space-y-4">
            <CardHeader
              title="Backend & Real-Time Health Telemetry"
              subtitle="Live readout from /api/v1/admin/health"
              icon={<Server className="h-5 w-5 text-[#0D9488]" />}
              action={
                <div className="flex flex-wrap gap-2">
                  <Link to="/audit-logs">
                    <Button variant="secondary" size="sm" leftIcon={<History className="h-4 w-4" />}>
                      View Audit Logs
                    </Button>
                  </Link>
                  <Link to="/admin">
                    <Button variant="secondary" size="sm">
                      Open Simulation Sandbox
                    </Button>
                  </Link>
                </div>
              }
            />
            {sysHealth ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA]">
                  <div className="text-sm text-[#64748B]">Service Status</div>
                  <div className="text-lg font-semibold text-[#16A34A] mt-1 uppercase">
                    {sysHealth.status} ({sysHealth.environment})
                  </div>
                </div>
                <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA]">
                  <div className="text-sm text-[#64748B]">Database Connection</div>
                  <div
                    className={`text-lg font-semibold mt-1 ${
                      sysHealth.database_connected ? 'text-[#16A34A]' : 'text-[#DC2626]'
                    }`}
                  >
                    {sysHealth.database_connected ? 'Connected' : 'Disconnected'}
                  </div>
                </div>
                <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA]">
                  <div className="text-sm text-[#64748B]">Redis Pub/Sub</div>
                  <div
                    className={`text-lg font-semibold mt-1 ${
                      sysHealth.redis_connected ? 'text-[#16A34A]' : 'text-[#D97706]'
                    }`}
                  >
                    {sysHealth.redis_connected ? 'Connected' : 'Local Process Mode'}
                  </div>
                </div>
                <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F5F7FA] tabular-nums">
                  <div className="text-sm text-[#64748B]">Active WebSocket Clients</div>
                  <div className="text-lg font-semibold text-[#16324F] mt-1">
                    {sysHealth.active_ws_connections} clients ({sysHealth.active_ws_channels} channels)
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-base text-[#64748B]">System health readout unavailable.</p>
            )}
          </div>
        )}
      </Card>

      {hospModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-[110] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg max-w-lg w-full p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="typo-card-title">Register Hospital &amp; Provision Admin Login</h3>
              <button
                type="button"
                onClick={() => setHospModalOpen(false)}
                className="text-[#64748B] hover:text-[#1E293B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {regResult ? (
              <div className="space-y-3 text-base">
                <div className="p-3 bg-green-50 border border-green-200 rounded-md text-[#16A34A] font-medium">
                  Hospital {regResult.hospital_code} registered cleanly.
                </div>
                <div className="p-3.5 bg-[#F5F7FA] border border-[#E2E8F0] rounded font-mono text-sm space-y-1">
                  <div>Username: {regResult.provisioned_credentials.username}</div>
                  <div>Temp Password: {regResult.provisioned_credentials.temporary_password}</div>
                </div>
                <Button
                  variant="primary"
                  size="md"
                  className="w-full"
                  onClick={() => {
                    setHospModalOpen(false);
                    setRegResult(null);
                  }}
                >
                  Done
                </Button>
              </div>
            ) : (
              <form onSubmit={handleRegisterHospital} className="space-y-3">
                <Input
                  label="Hospital Name"
                  required
                  value={newHospData.name}
                  onChange={(e) => setNewHospData({ ...newHospData, name: e.target.value })}
                />
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    label="State"
                    required
                    value={newHospData.state}
                    onChange={(e) => setNewHospData({ ...newHospData, state: e.target.value })}
                  />
                  <Input
                    label="District"
                    required
                    value={newHospData.district}
                    onChange={(e) => setNewHospData({ ...newHospData, district: e.target.value })}
                  />
                  <Input
                    label="City"
                    required
                    value={newHospData.city}
                    onChange={(e) => setNewHospData({ ...newHospData, city: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    label="Latitude"
                    type="number"
                    step="0.000001"
                    required
                    value={newHospData.latitude}
                    onChange={(e) =>
                      setNewHospData({ ...newHospData, latitude: parseFloat(e.target.value) || 0 })
                    }
                  />
                  <Input
                    label="Longitude"
                    type="number"
                    step="0.000001"
                    required
                    value={newHospData.longitude}
                    onChange={(e) =>
                      setNewHospData({ ...newHospData, longitude: parseFloat(e.target.value) || 0 })
                    }
                  />
                  <Input
                    label="ER Contact"
                    required
                    value={newHospData.contact_number}
                    onChange={(e) =>
                      setNewHospData({ ...newHospData, contact_number: e.target.value })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Total ICU Beds"
                    type="number"
                    required
                    value={newHospData.icu_total}
                    onChange={(e) =>
                      setNewHospData({ ...newHospData, icu_total: parseInt(e.target.value) || 0 })
                    }
                  />
                  <Input
                    label="Total General Beds"
                    type="number"
                    required
                    value={newHospData.general_beds_total}
                    onChange={(e) =>
                      setNewHospData({
                        ...newHospData,
                        general_beds_total: parseInt(e.target.value) || 0,
                      })
                    }
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="secondary" size="sm" onClick={() => setHospModalOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm">
                    Register Hospital
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {editingHosp && (
        <div className="fixed inset-0 bg-slate-900/50 z-[110] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg max-w-md w-full p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="typo-card-title">Edit Facility: {editingHosp.name}</h3>
              <button
                type="button"
                onClick={() => setEditingHosp(null)}
                className="text-[#64748B] hover:text-[#1E293B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveHospitalEdit} className="space-y-3">
              <Input
                label="ER Contact Number"
                required
                value={editingHosp.contact_number}
                onChange={(e) =>
                  setEditingHosp({ ...editingHosp, contact_number: e.target.value })
                }
              />
              <div className="grid grid-cols-3 gap-2">
                <Input
                  label="ICU Total"
                  type="number"
                  required
                  value={editingHosp.icu_total}
                  onChange={(e) => setEditingHosp({ ...editingHosp, icu_total: e.target.value })}
                />
                <Input
                  label="Latitude"
                  type="number"
                  step="0.000001"
                  required
                  value={editingHosp.latitude}
                  onChange={(e) => setEditingHosp({ ...editingHosp, latitude: e.target.value })}
                />
                <Input
                  label="Longitude"
                  type="number"
                  step="0.000001"
                  required
                  value={editingHosp.longitude}
                  onChange={(e) => setEditingHosp({ ...editingHosp, longitude: e.target.value })}
                />
              </div>
              <label className="flex items-center gap-2 text-[15px] text-[#1E293B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={!editingHosp.is_demo}
                  onChange={(e) => setEditingHosp({ ...editingHosp, is_demo: !e.target.checked })}
                />
                <span>Verified Operational Facility (Unchecked = Demo Record)</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" size="sm" onClick={() => setEditingHosp(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="teal" size="sm">
                  Save Changes
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {phcModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-[110] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg max-w-md w-full p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="typo-card-title">Register Rural PHC &amp; Doctor Account</h3>
              <button
                type="button"
                onClick={() => setPhcModalOpen(false)}
                className="text-[#64748B] hover:text-[#1E293B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {phcRegResult ? (
              <div className="space-y-3 text-base">
                <div className="p-3 bg-green-50 border border-green-200 rounded-md text-[#16A34A] font-medium">
                  PHC {phcRegResult.name} registered.
                </div>
                <div className="p-3.5 bg-[#F5F7FA] border border-[#E2E8F0] rounded font-mono text-sm space-y-1">
                  <div>Username: {phcRegResult.provisioned_credentials?.username}</div>
                  <div>Temp Password: {phcRegResult.provisioned_credentials?.temporary_password}</div>
                </div>
                <Button
                  variant="primary"
                  size="md"
                  className="w-full"
                  onClick={() => {
                    setPhcModalOpen(false);
                    setPhcRegResult(null);
                  }}
                >
                  Done
                </Button>
              </div>
            ) : (
              <form onSubmit={handleRegisterPhc} className="space-y-3">
                <Input
                  label="PHC Name"
                  required
                  value={newPhcData.name}
                  onChange={(e) => setNewPhcData({ ...newPhcData, name: e.target.value })}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="District"
                    required
                    value={newPhcData.district}
                    onChange={(e) => setNewPhcData({ ...newPhcData, district: e.target.value })}
                  />
                  <Input
                    label="State"
                    required
                    value={newPhcData.state}
                    onChange={(e) => setNewPhcData({ ...newPhcData, state: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="Latitude"
                    type="number"
                    step="0.000001"
                    required
                    value={newPhcData.latitude}
                    onChange={(e) =>
                      setNewPhcData({ ...newPhcData, latitude: parseFloat(e.target.value) || 0 })
                    }
                  />
                  <Input
                    label="Longitude"
                    type="number"
                    step="0.000001"
                    required
                    value={newPhcData.longitude}
                    onChange={(e) =>
                      setNewPhcData({ ...newPhcData, longitude: parseFloat(e.target.value) || 0 })
                    }
                  />
                </div>
                <Input
                  label="Contact Number"
                  required
                  value={newPhcData.contact_number}
                  onChange={(e) => setNewPhcData({ ...newPhcData, contact_number: e.target.value })}
                />
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="secondary" size="sm" onClick={() => setPhcModalOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="teal" size="sm">
                    Register PHC
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {ambModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-[110] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg max-w-md w-full p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h3 className="typo-card-title">Register Field Ambulance &amp; Operator Login</h3>
              <button
                type="button"
                onClick={() => setAmbModalOpen(false)}
                className="text-[#64748B] hover:text-[#1E293B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {ambRegResult ? (
              <div className="space-y-3 text-base">
                <div className="p-3 bg-green-50 border border-green-200 rounded-md text-[#16A34A] font-medium">
                  Ambulance {ambRegResult.vehicle_number} provisioned.
                </div>
                <div className="p-3.5 bg-[#F5F7FA] border border-[#E2E8F0] rounded font-mono text-sm space-y-1">
                  <div>Username: {ambRegResult.provisioned_credentials.username}</div>
                  <div>Temp Password: {ambRegResult.provisioned_credentials.temporary_password}</div>
                </div>
                <Button
                  variant="primary"
                  size="md"
                  className="w-full"
                  onClick={() => {
                    setAmbModalOpen(false);
                    setAmbRegResult(null);
                  }}
                >
                  Done
                </Button>
              </div>
            ) : (
              <form onSubmit={handleRegisterAmbulance} className="space-y-3">
                <Input
                  label="Vehicle Registration Number"
                  required
                  placeholder="MH-12-PQ-4455"
                  value={newAmbData.vehicle_number}
                  onChange={(e) =>
                    setNewAmbData({ ...newAmbData, vehicle_number: e.target.value })
                  }
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="Driver Name"
                    required
                    value={newAmbData.driver_name}
                    onChange={(e) => setNewAmbData({ ...newAmbData, driver_name: e.target.value })}
                  />
                  <Input
                    label="Driver Phone"
                    required
                    value={newAmbData.driver_phone}
                    onChange={(e) =>
                      setNewAmbData({ ...newAmbData, driver_phone: e.target.value })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Select
                    label="Ambulance Tier"
                    value={newAmbData.ambulance_type}
                    onChange={(e) =>
                      setNewAmbData({ ...newAmbData, ambulance_type: e.target.value })
                    }
                  >
                    <option value="ALS">ALS (Ventilator + Cardiac)</option>
                    <option value="BLS">BLS (Oxygen Basic)</option>
                  </Select>
                  <Select
                    label="Base Hospital"
                    value={newAmbData.home_hospital_id || hospitals[0]?.id || ''}
                    onChange={(e) =>
                      setNewAmbData({ ...newAmbData, home_hospital_id: e.target.value })
                    }
                  >
                    {hospitals.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="secondary" size="sm" onClick={() => setAmbModalOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm">
                    Register Ambulance
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(resetTargetUser)}
        title={`Reset Password for ${resetTargetUser}?`}
        message="Generates a new temporary salted password and invalidates the old password immediately."
        confirmLabel="Issue Temporary Password"
        tone="warning"
        loading={actionBusy}
        onConfirm={executeResetPassword}
        onCancel={() => setResetTargetUser(null)}
      />

      <ConfirmDialog
        open={dpdpConfirmOpen}
        title="Run DPDP Patient PII Anonymization?"
        message="Masks patient names, phone numbers, and medical history on completed or cancelled referrals older than 30 days. This operation cannot be undone."
        confirmLabel="Run Anonymization"
        tone="danger"
        loading={actionBusy}
        onConfirm={executePrivacyPurge}
        onCancel={() => setDpdpConfirmOpen(false)}
      />
    </div>
  );
};
