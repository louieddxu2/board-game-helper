import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { api } from '../lib/api';
import type { SessionUser } from '../shared/types';
import type { WriteBudgetStatus } from '../lib/writeBudget';
import { flushPendingSubmissions, stopPendingSubmissions } from '../lib/pendingSync';

export type MockRole = 'unauthenticated' | 'user' | 'editor' | 'admin' | null;

interface SessionState {
  user: SessionUser | null;
  realUser: SessionUser | null;
  loading: boolean;
  googleClientId: string | null;
  localDevLogin: boolean;
  uncertainSubmissions?: boolean;
  /** Only sent to admins: today's shared write budget for visitors and members. */
  writeBudget: WriteBudgetStatus | null;
  refresh(): Promise<void>;
  devLogin(): Promise<void>;
  /** Resolves true when this sign-in created the account. */
  googleLogin(credential: string): Promise<boolean>;
  logout(): Promise<void>;
  canEdit: boolean;
  isAdmin: boolean;
  realIsAdmin: boolean;
  mockRole: MockRole;
  setMockRole(role: MockRole): void;
}

export const SessionContext = createContext<SessionState | null>(null);

export const SessionProvider = ({ children }: PropsWithChildren) => {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [localDevLogin, setLocalDevLogin] = useState(false);
  const [uncertainSubmissions, setUncertainSubmissions] = useState(false);
  const [writeBudget, setWriteBudget] = useState<WriteBudgetStatus | null>(null);
  const [mockRole, setMockRoleState] = useState<MockRole>(() => {
    try {
      const saved = sessionStorage.getItem('mock_role_override');
      return (saved as MockRole) ?? null;
    } catch { return null; }
  });

  const setMockRole = useCallback((role: MockRole) => {
    setMockRoleState(role);
    try {
      if (role) sessionStorage.setItem('mock_role_override', role);
      else sessionStorage.removeItem('mock_role_override');
    } catch { /* ignore */ }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.session();
      setUser(response.user);
      setGoogleClientId(response.googleClientId);
      setLocalDevLogin(response.localDevLogin);
      setUncertainSubmissions(Boolean(response.uncertainSubmissions));
      setWriteBudget(response.writeBudget ?? null);
    } catch {
      // The local Workspace must still boot when the app shell is opened offline.
      // Keep any already-known session state; an unavailable network is not a logout.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!user) return;
    const synchronize = () => { void flushPendingSubmissions(user.id).catch(() => undefined); };
    synchronize();
    window.addEventListener('online', synchronize);
    return () => { stopPendingSubmissions(user.id); window.removeEventListener('online', synchronize); };
  }, [user]);

  const realIsAdmin = Boolean(user?.roles.includes('admin'));
  const activeMockRole = realIsAdmin ? mockRole : null;

  const effectiveUser = useMemo<SessionUser | null>(() => {
    if (!activeMockRole) return user;
    if (activeMockRole === 'unauthenticated') return null;
    if (activeMockRole === 'user') return { id: user?.id || 'mock_user', maskedEmail: user?.maskedEmail || 'u***r@example.com', roles: [] };
    if (activeMockRole === 'editor') return { id: user?.id || 'mock_editor', maskedEmail: user?.maskedEmail || 'e***r@example.com', roles: ['editor'] };
    if (activeMockRole === 'admin') return { id: user?.id || 'mock_admin', maskedEmail: user?.maskedEmail || 'a***n@example.com', roles: ['admin'] };
    return user;
  }, [user, activeMockRole]);

  const canEdit = Boolean(effectiveUser?.roles.some((role) => role === 'admin' || role === 'editor'));
  const isAdmin = Boolean(effectiveUser?.roles.includes('admin'));

  const value = useMemo<SessionState>(() => ({
    user: effectiveUser,
    realUser: user,
    loading,
    googleClientId,
    localDevLogin,
    uncertainSubmissions,
    writeBudget,
    refresh,
    canEdit,
    isAdmin,
    realIsAdmin,
    mockRole: activeMockRole,
    setMockRole,
    devLogin: async () => { if (user) stopPendingSubmissions(user.id); const response = await api.devLogin(); setUser(response.user); },
    googleLogin: async (credential) => {
      if (user) stopPendingSubmissions(user.id);
      const response = await api.googleLogin(credential);
      setUser(response.user);
      return Boolean(response.firstLogin);
    },
    logout: async () => {
      if (user) stopPendingSubmissions(user.id);
      setMockRole(null);
      setUser(null);
      setWriteBudget(null);
      await api.logout();
    },
  }), [effectiveUser, user, loading, googleClientId, localDevLogin, uncertainSubmissions, writeBudget, refresh, canEdit, isAdmin, realIsAdmin, activeMockRole, setMockRole]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
};

export const useSession = () => {
  const context = useContext(SessionContext);
  if (!context) throw new Error('SessionProvider is missing');
  return context;
};
