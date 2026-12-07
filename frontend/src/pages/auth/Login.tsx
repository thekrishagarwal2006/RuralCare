import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Lock,
  User as UserIcon,
  Eye,
  EyeOff,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { API_BASE_URL } from '../../services/api';
import { Button } from '../../components/ui/Button';

export const Login: React.FC = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [slowBootHint, setSlowBootHint] = useState(false);
  const [showDemoDrawer, setShowDemoDrawer] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();

  // Proactively wake up sleeping cloud backend (e.g. Render free tier) as soon as /login opens
  useEffect(() => {
    const healthUrl = `${API_BASE_URL.replace(/\/api\/v1\/?$/, '')}/health`;
    fetch(healthUrl, { method: 'GET', mode: 'cors' }).catch(() => {});
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Please enter both your username and password.');
      return;
    }
    setLoading(true);
    setSlowBootHint(false);
    const slowTimer = window.setTimeout(() => setSlowBootHint(true), 3000);
    try {
      const user = await login(username.trim(), password, rememberMe);
      switch (user.role) {
        case 'PHC_DOCTOR':
          navigate('/phc');
          break;
        case 'HOSPITAL_STAFF':
          navigate('/hospital');
          break;
        case 'AMBULANCE_OPERATOR':
          navigate('/ambulance');
          break;
        case 'COMMAND_CENTER':
        case 'ADMIN':
        default:
          navigate('/command');
          break;
      }
    } catch (err: any) {
      if (err?.code === 'ECONNABORTED' || !err?.response) {
        setError(
          'Backend server is still waking up or unreachable. Please wait 20–30 seconds and click Sign In again.'
        );
      } else {
        setError(
          err?.response?.data?.detail ||
            'Authentication failed. Please check your credentials and try again.'
        );
      }
    } finally {
      window.clearTimeout(slowTimer);
      setLoading(false);
      setSlowBootHint(false);
    }
  };

  const applyDemoCredential = (u: string, p: string) => {
    setUsername(u);
    setPassword(p);
    setError('');
  };

  const demoPresetsEnabled =
    import.meta.env.VITE_ENABLE_DEMO_PRESETS !== 'false';

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex items-stretch">
      <div className="w-full grid grid-cols-1 lg:grid-cols-12 min-h-screen">
        {/* LEFT SECTION: Real Clinical Photography + Subtle Navy Overlay */}
        <div className="lg:col-span-6 xl:col-span-7 relative bg-[#16324F] text-white flex flex-col justify-between overflow-hidden min-h-[300px] lg:min-h-screen">
          <img
            src="/images/login-doctor.jpg"
            alt="Hospital physicians reviewing emergency patient care at bedside"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg, rgba(22, 50, 79, 0.72) 0%, rgba(22, 50, 79, 0.58) 45%, rgba(16, 37, 59, 0.92) 100%)',
            }}
          />

          {/* Top Identity Strip */}
          <div className="relative z-10 p-6 sm:p-10 flex items-center gap-3">
            <div className="h-11 w-11 rounded-lg bg-[#0D9488] flex items-center justify-center shadow-sm shrink-0">
              <Activity className="h-6 w-6 text-white" />
            </div>
            <div>
              <div className="text-xl font-semibold tracking-tight text-white">RuralCare</div>
              <div className="text-sm text-slate-200">Emergency Care Network</div>
            </div>
          </div>

          {/* Bottom Clinical Value Statement */}
          <div className="relative z-10 p-6 sm:p-10 lg:p-12 max-w-2xl space-y-4">
            <p className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 border border-white/25 text-sm font-medium text-white">
              <ShieldCheck className="h-4 w-4 text-[#5EEAD4]" />
              Verified Healthcare Coordination Platform
            </p>
            <h1 className="text-[clamp(1.625rem,2.4vw,2.25rem)] font-semibold leading-tight text-white">
              AI-Powered Predictive Rural Hospital Referral System
            </h1>
            <p className="text-lg font-medium text-[#99F6E4]">
              “Connecting rural healthcare with timely emergency response.”
            </p>
            <p className="text-base text-slate-200 leading-relaxed">
              RuralCare connects Primary Health Centres, tertiary hospitals, and field ambulance units through live bed telemetry, road-time routing, and coordinated emergency dispatch.
            </p>
          </div>
        </div>

        {/* RIGHT SECTION: Clean Clinical Sign-In Panel */}
        <div className="lg:col-span-6 xl:col-span-5 bg-[#F5F7FA] flex items-center justify-center p-6 sm:p-10 lg:p-12">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-lg shadow-sm p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5 lg:hidden mb-2">
                <div className="h-9 w-9 rounded-lg bg-[#16324F] flex items-center justify-center">
                  <Activity className="h-5 w-5 text-white" />
                </div>
                <span className="text-lg font-semibold text-[#16324F]">RuralCare</span>
              </div>
              <h2 className="typo-page-title">Welcome Back</h2>
              <p className="text-base text-[#64748B] leading-relaxed">
                Sign in with your authorized healthcare facility or ambulance operator account.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-md bg-red-50 border border-red-200 text-sm font-medium text-[#DC2626]"
              >
                {error}
              </div>
            )}

            <form className="space-y-5" onSubmit={handleLogin} noValidate>
              <div>
                <label
                  htmlFor="login-username"
                  className="block text-[15px] font-medium text-[#1E293B] mb-1.5"
                >
                  Username
                </label>
                <div className="relative">
                  <UserIcon className="h-5 w-5 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter your username"
                    className="w-full h-11 pl-11 pr-3.5 bg-white border border-[#E2E8F0] rounded-md text-base text-[#1E293B] placeholder-[#64748B]/75 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30 focus:border-[#0D9488]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-[15px] font-medium text-[#1E293B] mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="h-5 w-5 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full h-11 pl-11 pr-11 bg-white border border-[#E2E8F0] rounded-md text-base text-[#1E293B] placeholder-[#64748B]/75 focus:outline-none focus:ring-2 focus:ring-[#0D9488]/30 focus:border-[#0D9488]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#1E293B]"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2.5 cursor-pointer text-[15px] text-[#1E293B]">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded border-[#E2E8F0] text-[#0D9488] focus:ring-[#0D9488]"
                  />
                  <span>Remember me on this device</span>
                </label>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={loading}
                className="w-full"
                rightIcon={<ArrowRight className="h-5 w-5" />}
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </Button>
              {slowBootHint && (
                <p className="text-sm text-[#0D9488] text-center font-medium">
                  Waking up cloud backend (first request after idle may take ~20–30s)...
                </p>
              )}
            </form>

            {demoPresetsEnabled && (
              <div className="pt-4 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setShowDemoDrawer((v) => !v)}
                  className="w-full flex items-center justify-between text-sm font-medium text-[#64748B] hover:text-[#1E293B]"
                >
                  <span>Pilot / Test Accounts (Non-Production)</span>
                  {showDemoDrawer ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>

                {showDemoDrawer && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                    {[
                      {
                        role: 'PHC Doctor',
                        sub: 'Shirur PHC (phc_shirur)',
                        u: 'phc_shirur',
                        p: 'ShirurDoctor@2026',
                      },
                      {
                        role: 'Hospital ER Staff',
                        sub: 'Sassoon Hospital (hosp_sassoon_1)',
                        u: 'hosp_sassoon_1',
                        p: 'Sassoon@2026Secure',
                      },
                      {
                        role: 'Ambulance Operator 1',
                        sub: 'MH-12-AM-1001 (driver1)',
                        u: 'driver1',
                        p: 'driver123',
                      },
                      {
                        role: 'Ambulance Operator 2',
                        sub: 'MH-12-AM-1002 (driver2)',
                        u: 'driver2',
                        p: 'driver123',
                      },
                      {
                        role: 'Ambulance Operator 3',
                        sub: 'MH-12-AM-1003 (driver3)',
                        u: 'driver3',
                        p: 'driver123',
                      },
                      {
                        role: 'Command Center',
                        sub: 'District Ops (command1)',
                        u: 'command1',
                        p: 'command123',
                      },
                      {
                        role: 'System Admin',
                        sub: 'Registry & RBAC (admin)',
                        u: 'admin',
                        p: 'admin123',
                      },
                    ].map((item) => (
                      <button
                        key={item.u}
                        type="button"
                        onClick={() => applyDemoCredential(item.u, item.p)}
                        className="p-2.5 rounded-md border border-[#E2E8F0] bg-[#F5F7FA] hover:border-[#0D9488] text-left transition-colors"
                      >
                        <div className="font-semibold text-[#1E293B]">{item.role}</div>
                        <div className="text-sm text-[#64748B] truncate">{item.sub}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
