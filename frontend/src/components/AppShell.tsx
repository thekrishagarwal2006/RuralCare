import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  LayoutDashboard,
  FilePlus2,
  Building2,
  ClipboardList,
  Boxes,
  Truck,
  Radio,
  Map as MapIcon,
  History,
  ShieldCheck,
  FlaskConical,
  KeyRound,
  LogOut,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ArrowLeft,
  Wifi,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useWebSocketContext } from '../contexts/WebSocketContext';
import { authApi, ambulanceApi, hospitalApi, phcApi } from '../services/api';
import { NotificationCenter } from './NotificationCenter';
import { Button } from './ui/Button';

interface NavItem {
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
}

const getPageTitle = (pathname: string): string => {
  if (pathname === '/phc') return 'PHC Doctor Dashboard';
  if (pathname.startsWith('/phc/create-referral')) return 'Create Emergency Referral';
  if (pathname.startsWith('/phc/recommendations')) return 'Hospital Recommendations';
  if (pathname.startsWith('/phc/track')) return 'Live Referral Tracking';
  if (pathname === '/hospital') return 'Hospital Operations';
  if (pathname.startsWith('/hospital/resources')) return 'Resource Management';
  if (pathname.startsWith('/hospital/incoming') || pathname.startsWith('/hospital/referrals')) {
    return 'Incoming Referrals';
  }
  if (pathname.startsWith('/ambulance')) return 'Ambulance Console';
  if (pathname.startsWith('/command-center') || pathname === '/command') {
    return 'Emergency Command Center';
  }
  if (pathname.startsWith('/command/map') || pathname.startsWith('/live-map')) {
    return 'Live Operations Map';
  }
  if (pathname.startsWith('/command/audit') || pathname.startsWith('/audit-logs')) {
    return 'System Audit Trail';
  }
  if (pathname.startsWith('/super-admin') || pathname.startsWith('/admin/manage')) {
    return 'Administration & Registry';
  }
  if (pathname === '/admin') return 'Simulation & Test Sandbox';
  return 'RuralCare Workspace';
};

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const { isConnected, latencyMs } = useWebSocketContext();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [entityLabel, setEntityLabel] = useState<string>('');
  const [networkOnline, setNetworkOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [currPw, setCurrPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  useEffect(() => {
    const onOnline = () => setNetworkOnline(true);
    const onOffline = () => setNetworkOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    setProfileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!user) {
      setEntityLabel('');
      return;
    }
    let cancelled = false;
    const resolveEntity = async () => {
      try {
        if (user.role === 'HOSPITAL_STAFF' && user.associated_entity_id) {
          const h = await hospitalApi.getHospital(user.associated_entity_id);
          if (!cancelled) setEntityLabel(h.name);
        } else if (user.role === 'PHC_DOCTOR' && user.associated_entity_id) {
          const p = await phcApi.getCenter(user.associated_entity_id);
          if (!cancelled) setEntityLabel(p.name);
        } else if (user.role === 'AMBULANCE_OPERATOR' && user.associated_entity_id) {
          const a = await ambulanceApi.getAmbulance(user.associated_entity_id);
          if (!cancelled) setEntityLabel(`${a.vehicle_number} (${a.ambulance_type || 'ALS'})`);
        } else if (user.role === 'COMMAND_CENTER') {
          if (!cancelled) setEntityLabel('Pune District Emergency Control');
        } else if (user.role === 'ADMIN') {
          if (!cancelled) setEntityLabel('Network Administration');
        }
      } catch {
        if (!cancelled) setEntityLabel('');
      }
    };
    resolveEntity();
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!user || location.pathname === '/login') {
    return <>{children}</>;
  }

  const getNavItems = (): NavItem[] => {
    switch (user.role) {
      case 'PHC_DOCTOR':
        return [
          { label: 'PHC Overview', path: '/phc', icon: LayoutDashboard },
          { label: 'New Referral', path: '/phc/create-referral', icon: FilePlus2 },
        ];
      case 'HOSPITAL_STAFF':
        return [
          { label: 'Hospital Overview', path: '/hospital', icon: Building2 },
          { label: 'Incoming Referrals', path: '/hospital/incoming', icon: ClipboardList },
          { label: 'Resource Capacity', path: '/hospital/resources', icon: Boxes },
        ];
      case 'AMBULANCE_OPERATOR':
        return [{ label: 'Navigation & Telemetry', path: '/ambulance', icon: Truck }];
      case 'COMMAND_CENTER':
        return [
          { label: 'Command Center', path: '/command-center', icon: Radio },
          { label: 'Live GIS Map', path: '/live-map', icon: MapIcon },
          { label: 'Audit Trail', path: '/audit-logs', icon: History },
        ];
      case 'ADMIN':
        return [
          { label: 'Command Center', path: '/command-center', icon: Radio },
          { label: 'Registry & Users', path: '/super-admin', icon: ShieldCheck },
          { label: 'Live GIS Map', path: '/live-map', icon: MapIcon },
          { label: 'Audit Trail', path: '/audit-logs', icon: History },
          { label: 'Simulation Sandbox', path: '/admin', icon: FlaskConical },
        ];
      default:
        return [];
    }
  };

  const navItems = getNavItems();
  const pageTitle = getPageTitle(location.pathname);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleBack = () => {
    if (
      typeof window !== 'undefined' &&
      window.history.state &&
      typeof window.history.state.idx === 'number' &&
      window.history.state.idx > 0
    ) {
      navigate(-1);
      return;
    }
    if (location.pathname.startsWith('/phc/')) {
      navigate('/phc');
    } else if (location.pathname.startsWith('/hospital/')) {
      navigate('/hospital');
    } else if (
      location.pathname.startsWith('/command/') ||
      location.pathname === '/live-map' ||
      location.pathname === '/audit-logs'
    ) {
      navigate('/command');
    } else {
      navigate('/login');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwSaving(true);
    setPwMsg(null);
    try {
      await authApi.changePassword(currPw, newPw);
      setPwMsg({ type: 'ok', text: 'Password updated securely.' });
      setCurrPw('');
      setNewPw('');
      setTimeout(() => {
        setPwModalOpen(false);
        setPwMsg(null);
      }, 1200);
    } catch (err: any) {
      setPwMsg({
        type: 'err',
        text: err?.response?.data?.detail || 'Failed to update password',
      });
    } finally {
      setPwSaving(false);
    }
  };

  const connBadge = !networkOnline
    ? {
        cls: 'bg-red-50 text-[#DC2626] border-red-200',
        dot: 'bg-[#DC2626]',
        icon: WifiOff,
        text: 'Disconnected',
      }
    : isConnected
    ? {
        cls: 'bg-green-50 text-[#16A34A] border-green-200',
        dot: 'bg-[#16A34A]',
        icon: Wifi,
        text: latencyMs ? `Live Sync (${latencyMs}ms)` : 'Live Connected',
      }
    : {
        cls: 'bg-amber-50 text-[#D97706] border-amber-200',
        dot: 'bg-[#D97706]',
        icon: RefreshCw,
        text: 'Reconnecting',
      };

  const ConnIcon = connBadge.icon;

  const isRouteActive = (path: string) => {
    if (path === '/command-center' && (location.pathname === '/command' || location.pathname === '/command-center')) {
      return true;
    }
    if (path === '/hospital/incoming' && (location.pathname === '/hospital/incoming' || location.pathname === '/hospital/referrals')) {
      return true;
    }
    if (path === '/live-map' && (location.pathname === '/live-map' || location.pathname === '/command/map')) {
      return true;
    }
    if (path === '/audit-logs' && (location.pathname === '/audit-logs' || location.pathname === '/command/audit')) {
      return true;
    }
    if (path === '/super-admin' && (location.pathname === '/super-admin' || location.pathname === '/admin/manage')) {
      return true;
    }
    return location.pathname === path;
  };

  const SidebarContent = (isMobile: boolean) => (
    <div className="flex flex-col h-full bg-[#16324F] text-white select-none">
      <div className="h-[72px] px-4 flex items-center justify-between border-b border-white/10 shrink-0">
        <Link to="/" className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-lg bg-[#0D9488] flex items-center justify-center shrink-0">
            <Activity className="h-5 w-5 text-white" />
          </div>
          {(!collapsed || isMobile) && (
            <div className="min-w-0">
              <div className="text-lg font-semibold tracking-tight leading-tight text-white">
                RuralCare
              </div>
              <div className="text-sm text-slate-300 truncate">Emergency Grid</div>
            </div>
          )}
        </Link>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="p-2 rounded-md text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:flex p-1.5 rounded-md text-slate-300 hover:bg-white/10 hover:text-white"
          >
            {collapsed ? <ChevronRight className="h-5 w-5" /> : <ChevronLeft className="h-5 w-5" />}
          </button>
        )}
      </div>

      {(!collapsed || isMobile) && (
        <div className="px-4 pt-5 pb-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {user.role.replace(/_/g, ' ')} Portal
          </p>
        </div>
      )}

      <nav className="flex-1 px-3 py-2 space-y-1.5 overflow-y-auto" aria-label="Primary navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = isRouteActive(item.path);
          return (
            <Link
              key={item.path}
              to={item.path}
              title={collapsed && !isMobile ? item.label : undefined}
              className={`flex items-center gap-3 px-3.5 py-3 rounded-lg text-[15px] font-medium transition-colors ${
                active
                  ? 'bg-[#0D9488] text-white'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              } ${collapsed && !isMobile ? 'justify-center px-2' : ''}`}
            >
              <Icon className="h-5 w-5 shrink-0" />
              {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setPwModalOpen(true)}
          title={collapsed && !isMobile ? 'Security Settings' : undefined}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-slate-200 hover:bg-white/10 hover:text-white transition-colors ${
            collapsed && !isMobile ? 'justify-center px-2' : ''
          }`}
        >
          <KeyRound className="h-5 w-5 shrink-0" />
          {(!collapsed || isMobile) && <span>Security Settings</span>}
        </button>

        <button
          type="button"
          onClick={handleLogout}
          title={collapsed && !isMobile ? 'Sign Out' : undefined}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[15px] font-medium text-slate-200 hover:bg-red-500/20 hover:text-red-200 transition-colors ${
            collapsed && !isMobile ? 'justify-center px-2' : ''
          }`}
        >
          <LogOut className="h-5 w-5 shrink-0" />
          {(!collapsed || isMobile) && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex">
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 z-30 ${
          collapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        {SidebarContent(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="relative w-72 max-w-[82vw] h-full z-10 shadow-xl">
            {SidebarContent(true)}
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="min-h-[72px] bg-white border-b border-[#E2E8F0] sticky top-0 z-40 px-4 sm:px-6 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden h-10 w-10 rounded-lg border border-[#E2E8F0] flex items-center justify-center text-[#1E293B] hover:bg-[#F5F7FA] shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={handleBack}
              aria-label="Go back"
              title="Go back"
              className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-[#E2E8F0] bg-white text-[#1E293B] hover:bg-[#F5F7FA] text-sm font-medium shrink-0 transition-colors"
            >
              <ArrowLeft className="h-4 w-4 text-[#64748B]" />
              <span className="hidden sm:inline">Back</span>
            </button>

            <div className="min-w-0">
              <h1 className="text-[20px] sm:typo-page-title font-semibold text-[#1E293B] leading-tight truncate">
                {pageTitle}
              </h1>
              {entityLabel && <p className="text-sm text-[#64748B] truncate">{entityLabel}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <div
              className={`hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm font-medium ${connBadge.cls}`}
              title={
                isConnected
                  ? 'Real-time WebSocket stream active'
                  : 'Real-time WebSocket reconnecting'
              }
            >
              <span className={`h-2.5 w-2.5 rounded-full ${connBadge.dot}`} />
              <ConnIcon className="h-4 w-4" />
              <span>{connBadge.text}</span>
            </div>

            <NotificationCenter />

            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2.5 pl-2.5 pr-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F5F7FA] transition-colors text-left"
              >
                <div className="h-8 w-8 rounded-full bg-[#16324F] text-white text-sm font-semibold flex items-center justify-center shrink-0">
                  {user.full_name?.charAt(0)?.toUpperCase() || 'U'}
                </div>
                <div className="hidden md:block leading-tight">
                  <div className="text-[15px] font-semibold text-[#1E293B] max-w-[160px] truncate">
                    {user.full_name}
                  </div>
                  <div className="text-xs text-[#64748B]">{user.role.replace(/_/g, ' ')}</div>
                </div>
                <ChevronDown className="h-4 w-4 text-[#64748B]" />
              </button>

              {profileOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setProfileOpen(false)} />
                  <div className="absolute right-0 mt-2 w-64 bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-50 py-2 text-[15px]">
                    <div className="px-4 py-2.5 border-b border-[#E2E8F0]">
                      <p className="font-semibold text-[#1E293B]">{user.full_name}</p>
                      <p className="text-sm text-[#64748B] truncate">{user.email}</p>
                      {entityLabel && (
                        <p className="text-sm text-[#0D9488] font-medium mt-1 truncate">
                          {entityLabel}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setPwModalOpen(true);
                      }}
                      className="w-full px-4 py-2.5 text-left text-[#1E293B] hover:bg-[#F5F7FA] flex items-center gap-2.5"
                    >
                      <KeyRound className="h-4 w-4 text-[#64748B]" />
                      Change Password
                    </button>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full px-4 py-2.5 text-left text-[#DC2626] hover:bg-red-50 flex items-center gap-2.5"
                    >
                      <LogOut className="h-4 w-4" />
                      Sign Out
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0">{children}</main>
      </div>

      {pwModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E2E8F0] rounded-lg max-w-md w-full p-6 space-y-4 shadow-lg">
            <div className="flex justify-between items-center border-b border-[#E2E8F0] pb-3">
              <h3 className="typo-card-title flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[#0D9488]" /> Update Account Password
              </h3>
              <button
                type="button"
                onClick={() => setPwModalOpen(false)}
                aria-label="Close modal"
                className="text-[#64748B] hover:text-[#1E293B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {pwMsg && (
              <div
                className={`text-sm p-3 rounded-md border ${
                  pwMsg.type === 'ok'
                    ? 'bg-green-50 border-green-200 text-[#16A34A]'
                    : 'bg-red-50 border-red-200 text-[#DC2626]'
                }`}
              >
                {pwMsg.text}
              </div>
            )}
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div>
                <label className="block text-[15px] font-medium text-[#1E293B] mb-1.5">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currPw}
                  onChange={(e) => setCurrPw(e.target.value)}
                  className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30 focus:border-[#0D9488]"
                />
              </div>
              <div>
                <label className="block text-[15px] font-medium text-[#1E293B] mb-1.5">
                  New Password (min 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="w-full h-11 px-3.5 bg-white border border-[#E2E8F0] rounded-md text-base text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30 focus:border-[#0D9488]"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <Button variant="secondary" size="sm" onClick={() => setPwModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={pwSaving}>
                  Save Password
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
