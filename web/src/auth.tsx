import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { get, post, setToken, getToken } from './api';
import { syncServerTime } from './time';

export interface Me {
  user_id: number;
  account: string;
  name: string;
  role: 'student' | 'teacher' | 'lab_admin' | 'sys_admin';
  dept_name: string;
  email: string | null;
  phone: string | null;
  credit: { recent_points: number; recent_count: number; suspended_until: string | null; credit_state: string };
  unread: number;
  managedLabs: { lab_id: number; name: string }[];
}

export interface Meta {
  departments: { dept_id: number; code: string; name: string }[];
  labs: { lab_id: number; name: string; building: string; room: string; manager_id: number; manager_name: string; device_count: number }[];
  categories: { category_id: number; name: string; description: string }[];
  certTypes: { cert_type_id: number; code: string; name: string; description: string; max_level: number; validity_months: number }[];
  violationTypes: { code: string; name: string; default_points: number; description: string }[];
  params: Record<string, number>;
  now: string;
}

interface AuthState {
  me?: Me;
  meta?: Meta;
  ready: boolean;
  isAdmin: boolean;
  isSys: boolean;
  login: (account: string, password: string) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthState>(null as unknown as AuthState);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me>();
  const [meta, setMeta] = useState<Meta>();
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setMe(undefined);
      return;
    }
    const [m, mt] = await Promise.all([get<Me>('/api/auth/me'), get<Meta>('/api/meta')]);
    syncServerTime(mt.now);
    setMe(m);
    setMeta(mt);
  }, []);

  useEffect(() => {
    refresh()
      .catch(() => setToken(null))
      .finally(() => setReady(true));
    const onLogout = () => setMe(undefined);
    window.addEventListener('labreserve:logout', onLogout);
    return () => window.removeEventListener('labreserve:logout', onLogout);
  }, [refresh]);

  const login = useCallback(
    async (account: string, password: string) => {
      const r = await post<{ token: string }>('/api/auth/login', { account, password });
      setToken(r.token);
      await refresh();
    },
    [refresh],
  );

  const logout = useCallback(() => {
    setToken(null);
    setMe(undefined);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      me,
      meta,
      ready,
      isAdmin: me?.role === 'lab_admin' || me?.role === 'sys_admin',
      isSys: me?.role === 'sys_admin',
      login,
      logout,
      refresh,
    }),
    [me, meta, ready, login, logout, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
