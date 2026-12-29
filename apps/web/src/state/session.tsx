import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  login as apiLogin,
  logout as apiLogout,
  rpcCall,
  type CommandPayload,
  type CommandType,
  type CompanyRecord,
  type UserRecord,
} from "../api/rpc";

export interface SessionState {
  token: string | null;
  user: UserRecord | null;
  companies: CompanyRecord[];
  activeCompany: CompanyRecord | null;
  year: number;
  month: number;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => void;
  selectCompany: (cod: string) => void;
  setPeriod: (year: number, month: number) => void;
  refreshCompanies: () => Promise<void>;
  rpc: <T = unknown, C extends CommandType = CommandType>(type: C, payload?: CommandPayload<C>) => Promise<T>;
}

const SESSION_KEY = "libreconta.session.v1";

interface PersistedSession {
  token: string;
  user: UserRecord;
  activeCompanyCod: string | null;
  year: number;
  month: number;
}

function readPersistedSession(): PersistedSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedSession>;
    if (!parsed.token || !parsed.user) return null;
    return {
      token: parsed.token,
      user: parsed.user,
      activeCompanyCod: parsed.activeCompanyCod ?? null,
      year: typeof parsed.year === "number" ? parsed.year : new Date().getFullYear(),
      month: typeof parsed.month === "number" ? parsed.month : new Date().getMonth() + 1,
    };
  } catch {
    return null;
  }
}

function writePersistedSession(data: PersistedSession | null): void {
  try {
    if (!data) {
      window.sessionStorage.removeItem(SESSION_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const now = new Date();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserRecord | null>(null);
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [activeCompany, setActiveCompany] = useState<CompanyRecord | null>(null);
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);

  // Restore saved session on page reload if token is still valid in config.db
  useEffect(() => {
    const saved = readPersistedSession();
    if (!saved) return;
    let cancelled = false;
    rpcCall<CompanyRecord[]>(saved.token, "", "company.list")
      .then((list) => {
        if (cancelled) return;
        setToken(saved.token);
        setUser(saved.user);
        setCompanies(list);
        setYear(saved.year);
        setMonth(saved.month);
        const match = (saved.activeCompanyCod && list.find((c) => c.cod === saved.activeCompanyCod)) || list[0] || null;
        setActiveCompany(match);
      })
      .catch(() => {
        if (!cancelled) writePersistedSession(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep persisted session in sync when active company or period changes
  useEffect(() => {
    if (!token || !user) return;
    writePersistedSession({
      token,
      user,
      activeCompanyCod: activeCompany?.cod ?? null,
      year,
      month,
    });
  }, [token, user, activeCompany, year, month]);

  const signIn = useCallback(async (username: string, password: string) => {
    const res = await apiLogin(username, password);
    setToken(res.token);
    setUser(res.user);
    const list = await rpcCall<CompanyRecord[]>(res.token, "", "company.list");
    setCompanies(list);
    const first = list[0] ?? null;
    setActiveCompany(first);
    writePersistedSession({
      token: res.token,
      user: res.user,
      activeCompanyCod: first?.cod ?? null,
      year,
      month,
    });
  }, [year, month]);

  const signOut = useCallback(() => {
    if (token) void apiLogout(token);
    writePersistedSession(null);
    setToken(null);
    setUser(null);
    setCompanies([]);
    setActiveCompany(null);
  }, [token]);

  const selectCompany = useCallback(
    (cod: string) => {
      const hit = companies.find((c) => c.cod === cod) ?? null;
      setActiveCompany(hit);
    },
    [companies]
  );

  const setPeriod = useCallback((y: number, m: number) => {
    setYear(y);
    setMonth(m);
  }, []);

  const refreshCompanies = useCallback(async () => {
    if (!token) return;
    const list = await rpcCall<CompanyRecord[]>(token, "", "company.list");
    setCompanies(list);
    if (activeCompany) {
      const updated = list.find((c) => c.cod === activeCompany.cod);
      setActiveCompany(updated ?? list[0] ?? null);
    } else if (list.length > 0) {
      setActiveCompany(list[0]!);
    }
  }, [token, activeCompany]);

  const rpc = useCallback(
    async <T = unknown, C extends CommandType = CommandType>(
      type: C,
      payload?: CommandPayload<C>
    ): Promise<T> => {
      if (!token) throw new Error("Neautentificat");
      return rpcCall<T, C>(token, activeCompany?.cod ?? "", type, payload);
    },
    [token, activeCompany]
  );

  return (
    <SessionContext.Provider
      value={{
        token,
        user,
        companies,
        activeCompany,
        year,
        month,
        signIn,
        signOut,
        selectCompany,
        setPeriod,
        refreshCompanies,
        rpc,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
