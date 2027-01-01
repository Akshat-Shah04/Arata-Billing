import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, getToken, setComputerHandler, setToken, setUnauthorizedHandler } from "./api";
import type { User } from "./types";

/** What this copy of the software is called and which parts it has. */
export interface AppInfo {
  /** The version of the server. The screens carry their own (__APP_VERSION__), which must be the same. */
  version: string;
  name: string;
  /** One administrator account and no staff accounts. */
  single_admin: boolean;
  payroll: boolean;
  /** Changes with the firm's mark; 0 when none is uploaded. */
  mark_version: number;
  /** What this computer may open. main: the one the software runs on. billing: allowed for everything. staff: the staff desk only. new: nothing yet. */
  place: "main" | "billing" | "staff" | "new";
  /** Waiting for the administrator to allow this computer. */
  asked: { name: string; code: string } | null;
  desk_on: boolean;
  attend_on: boolean;
}

interface AuthState {
  app: AppInfo;
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  /** After changing your own details: the new name, and the new login token. */
  refresh: (user: User, token: string) => void;
  /** After the firm's mark was changed in Settings. */
  setMark: (version: number) => void;
  /** Asks again what this computer may open. */
  recheck: () => Promise<void>;
}

/** The firm's mark as the browser tab's icon. */
function showTabIcon(version: number) {
  document.querySelector("link[rel=icon]")?.remove();
  if (!version) return;
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = `/api/app/mark?v=${version}`;
  document.head.appendChild(link);
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [app, setApp] = useState<AppInfo>({ version: __APP_VERSION__, name: "Billing Software", single_admin: false, payroll: false, mark_version: 0, place: "main", asked: null, desk_on: false, attend_on: false });

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  const recheck = useCallback(
    () =>
      api<AppInfo>("/app")
        .then((a) => {
          setApp(a);
          document.title = a.name;
          showTabIcon(a.mark_version);
          // A login left on a computer that is for the staff only is of no use there, and is not kept.
          if (a.place === "staff" || a.place === "new") logout();
        })
        .catch(() => {}), // what is known is kept
    [logout],
  );

  useEffect(() => {
    setUnauthorizedHandler(logout);
    setComputerHandler(() => void recheck());
    const me = () =>
      getToken()
        ? api<{ user: User }>("/auth/me")
            .then((r) => setUser(r.user))
            .catch(() => setToken(null))
        : undefined;
    void recheck()
      .then(me)
      .finally(() => setLoading(false));
  }, [logout, recheck]);

  const login = useCallback(async (username: string, password: string) => {
    const r = await api<{ token: string; user: User }>("/auth/login", { method: "POST", body: { username, password } });
    setToken(r.token);
    setUser(r.user);
  }, []);

  const refresh = useCallback((u: User, token: string) => {
    setToken(token);
    setUser(u);
  }, []);

  const setMark = useCallback((version: number) => {
    setApp((a) => ({ ...a, mark_version: version }));
    showTabIcon(version);
  }, []);

  const value = useMemo(() => ({ app, user, loading, login, logout, refresh, setMark, recheck }), [app, user, loading, login, logout, refresh, setMark, recheck]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
