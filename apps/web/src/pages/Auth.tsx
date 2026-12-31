import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, Server, Copy, Check, KeyRound } from 'lucide-react';
import { useAuth, useToast } from '../lib/context.tsx';
import { api, isDesktop, initApiBase, getApiBase } from '../lib/api.ts';
import { Button, Input, Modal } from '../components/ui.tsx';

export function AuthPage({ initialMode = 'login' }: { initialMode?: 'login' | 'register' }) {
  const { appConfig, login, register, serverReady } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register' | 'recover'>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Register fields
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  // Recovery fields
  const [recIdentifier, setRecIdentifier] = useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // One-time credential confirmation after registration / recovery
  const [issuedCreds, setIssuedCreds] = useState<{ userCode?: string; recoveryCode: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Desktop server config modal
  const [serverModal, setServerModal] = useState(false);
  const [serverUrl, setServerUrl] = useState(getApiBase() || 'http://localhost:4000');

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(identifier, password);
      push('Signed in successfully', 'success');
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await register({ fullName, username, password: regPassword, confirmPassword, email, phone });
      setIssuedCreds({ userCode: res.userCode, recoveryCode: res.recoveryCode });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api<{ recoveryCode: string }>('/api/auth/recover', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          identifier: recIdentifier,
          recoveryCode: recoveryCodeInput,
          newPassword,
        }),
      });
      setIssuedCreds({ recoveryCode: res.recoveryCode });
      push('Password reset! Save your new recovery code.', 'success');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveServerUrl = async () => {
    if (window.connectDesk) {
      await window.connectDesk.setServerUrl(serverUrl.trim());
      await initApiBase();
      push('Server address updated. Reloading...', 'success');
      window.location.reload();
    }
  };

  const copyRecovery = async () => {
    if (!issuedCreds) return;
    await navigator.clipboard.writeText(
      `${issuedCreds.userCode ? `User ID: ${issuedCreds.userCode}\n` : ''}Recovery Code: ${issuedCreds.recoveryCode}`,
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex min-h-full bg-navy-950">
      {/* Left branding panel */}
      <div className="hidden w-1/2 flex-col justify-between bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold shadow-lg">
            {appConfig.appName.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="text-xl font-bold tracking-tight">{appConfig.appName}</div>
            <div className="text-xs text-slate-300">Classroom & Enterprise Collaboration</div>
          </div>
        </div>

        <div className="max-w-md space-y-5">
          <h1 className="text-3xl font-bold leading-tight">
            Independent meetings, multi-PC screen sharing, files & live instructions.
          </h1>
          <p className="text-sm leading-relaxed text-slate-300">
            No Gmail or social login required. Connect with your unique User ID over classroom LAN or
            encrypted Internet with explicit screen-sharing consent.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-2 text-xs text-slate-200">
            {['Unique User IDs', 'SFU Multi-PC Screens', 'Full-Screen Viewer', 'Marathi / Hindi / English'].map(
              (feat) => (
                <div key={feat} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2">
                  <Shield className="h-3.5 w-3.5 text-blue-400" />
                  <span>{feat}</span>
                </div>
              ),
            )}
          </div>
        </div>

        <div className="text-xs text-slate-400">
          Secured with Argon2id • JWT Rotation • DTLS-SRTP WebRTC
        </div>
      </div>

      {/* Right form panel */}
      <div className="flex w-full items-center justify-center bg-slate-50 p-6 lg:w-1/2">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="mb-6 flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold text-navy-950">
                {mode === 'login' ? 'Sign In' : mode === 'register' ? 'Create Account' : 'Recover Password'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {mode === 'login'
                  ? 'Use your User ID (e.g. CD100001) or username'
                  : mode === 'register'
                    ? 'Email and mobile number are completely optional'
                    : 'Reset password using your saved one-time recovery code'}
              </p>
            </div>
            {isDesktop && (
              <button
                type="button"
                onClick={() => setServerModal(true)}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
                title="Configure server URL"
              >
                <Server className="h-4 w-4" />
              </button>
            )}
          </div>

          {!serverReady && (
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Cannot reach the backend server right now. Check that the server is running and database is online.
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <Input
                label="User ID or Username"
                placeholder="CD100001 or abhijeet"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
                autoFocus
              />
              <Input
                label="Password"
                type="password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <Button type="submit" className="w-full" size="lg" disabled={busy}>
                {busy ? 'Signing in...' : 'Sign In'}
              </Button>
              <div className="flex items-center justify-between pt-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setMode('recover');
                  }}
                  className="font-medium text-slate-600 hover:text-brand-600"
                >
                  Forgot password?
                </button>
                {appConfig.publicRegistrationEnabled ? (
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setMode('register');
                    }}
                    className="font-semibold text-brand-600 hover:underline"
                  >
                    Create account
                  </button>
                ) : (
                  <span className="text-slate-400">Accounts created by admin</span>
                )}
              </div>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <Input
                label="Full Name"
                placeholder="e.g. Abhijeet Talekar"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
              <Input
                label="Username"
                placeholder="e.g. abhijeet"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Password"
                  type="password"
                  placeholder="Min 8 chars"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  required
                />
                <Input
                  label="Confirm Password"
                  type="password"
                  placeholder="Repeat password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  label="Email (Optional)"
                  type="email"
                  placeholder="optional@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Input
                  label="Mobile (Optional)"
                  placeholder="+91..."
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" size="lg" disabled={busy}>
                {busy ? 'Creating account...' : 'Create Independent Account'}
              </Button>
              <div className="pt-1 text-center text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setMode('login');
                  }}
                  className="font-medium text-brand-600 hover:underline"
                >
                  Already have a User ID? Sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'recover' && (
            <form onSubmit={handleRecover} className="space-y-4">
              <Input
                label="User ID or Username"
                placeholder="CD100001 or abhijeet"
                value={recIdentifier}
                onChange={(e) => setRecIdentifier(e.target.value)}
                required
              />
              <Input
                label="Recovery Code"
                placeholder="XXXX-XXXX-XXXX"
                value={recoveryCodeInput}
                onChange={(e) => setRecoveryCodeInput(e.target.value)}
                required
              />
              <Input
                label="New Password"
                type="password"
                placeholder="Min 8 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
              <Button type="submit" className="w-full" size="lg" disabled={busy}>
                <KeyRound className="h-4 w-4" />
                {busy ? 'Resetting...' : 'Reset Password'}
              </Button>
              <div className="pt-1 text-center text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setMode('login');
                  }}
                  className="font-medium text-brand-600 hover:underline"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* One-time User ID & recovery code modal */}
      <Modal
        open={Boolean(issuedCreds)}
        title="Save Your Account Credentials"
        onClose={() => {
          setIssuedCreds(null);
          navigate(mode === 'register' ? '/' : '/login');
          setMode('login');
        }}
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Because email is optional, store your recovery code safely. You will need it if you ever forget your
            password without contacting an administrator.
          </p>
          <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4 font-mono text-sm">
            {issuedCreds?.userCode && (
              <div>
                <span className="text-xs font-sans font-semibold uppercase text-slate-500">Your Unique User ID</span>
                <div className="text-lg font-bold text-navy-950">{issuedCreds.userCode}</div>
              </div>
            )}
            <div>
              <span className="text-xs font-sans font-semibold uppercase text-slate-500">One-Time Recovery Code</span>
              <div className="text-lg font-bold tracking-wider text-brand-700">{issuedCreds?.recoveryCode}</div>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={copyRecovery}>
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button
              onClick={() => {
                setIssuedCreds(null);
                if (mode === 'register') {
                  navigate('/');
                } else {
                  setMode('login');
                }
              }}
            >
              I Have Saved It
            </Button>
          </div>
        </div>
      </Modal>

      {/* Electron Desktop server URL modal */}
      <Modal open={serverModal} title="Desktop Server Address" onClose={() => setServerModal(false)}>
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Enter your classroom LAN server (e.g. <code>http://192.168.1.100:3000</code>) or your HTTPS Internet
            server URL.
          </p>
          <Input
            label="Server URL"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="http://192.168.1.100:3000"
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setServerModal(false)}>
              Cancel
            </Button>
            <Button onClick={saveServerUrl}>Save & Connect</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
