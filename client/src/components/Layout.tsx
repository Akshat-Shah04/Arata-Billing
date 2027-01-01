import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth, type AppInfo } from "../auth";
import type { SetupState } from "../pages/Setup";
import BrandMark from "./BrandMark";
import ComputerAlert from "./ComputerAlert";
import type { Dues } from "./DuesAlert";
import Icon, { type IconName } from "./Icon";
import Message from "./Message";
import ThemeToggle from "./ThemeToggle";

const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/**
 * Clients with a bill past its due date, for the count in the menu and the alert on the main page. Loaded again on every
 * page change, when the window is used again, and every ten minutes, so a page left open overnight shows the new day's dues.
 */
function useDues(): Dues | null {
  const [dues, setDues] = useState<Dues | null>(null);
  const { pathname } = useLocation();
  const load = useCallback(() => {
    if (document.hidden) return;
    api<{ today: string; items: (Dues["clients"][number])[] }>("/reminders")
      .then((r) => setDues({ today: r.today, clients: r.items.filter((c) => c.overdue_paise > 0) }))
      .catch(() => {}); // the page's own requests report a lost connection
  }, []);
  useEffect(load, [load, pathname]);
  useEffect(() => {
    const timer = setInterval(load, 10 * 60_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [load]);
  return dues;
}

/** True once the server has been updated while this page stayed open with the older screens. */
function useUpdated(): boolean {
  const { app } = useAuth();
  const { pathname } = useLocation();
  const [version, setVersion] = useState(app.version);
  useEffect(() => {
    const check = () => {
      if (!document.hidden) api<AppInfo>("/app").then((a) => setVersion(a.version)).catch(() => {});
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [pathname]);
  return version !== __APP_VERSION__;
}

/** What the pages get from the frame around them. */
export interface Shell {
  dues: Dues | null;
  setup: SetupState | null;
  setSetup: (s: SetupState) => void;
}

/** For the administrator: is anything the software needs still empty, or has something stopped working? */
function useSetup(admin: boolean) {
  const [setup, setSetup] = useState<SetupState | null>(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const sent = useRef(false);
  useEffect(() => {
    if (!admin) return;
    api<SetupState>("/setup")
      .then((s) => {
        setSetup(s);
        // A new installation opens on the setup steps, once.
        if (s.fresh && !sent.current && pathname === "/") navigate("/setup", { replace: true });
        sent.current = true;
      })
      .catch(() => {});
  }, [admin, pathname, navigate]);
  return { setup, setSetup };
}

export default function Layout() {
  const updated = useUpdated();
  const dues = useDues();
  const overdue = dues?.clients.length ?? 0;
  const { app, user, logout } = useAuth();
  const { pathname } = useLocation();
  const { setup, setSetup } = useSetup(user?.role === "admin");
  const todo = setup?.items.filter((i) => i.required && (i.state === "missing" || i.state === "problem")) ?? [];
  const links: [string, string, IconName][] = [
    ["/status", "Status", "status"],
    ["/bills", "Bills", "bills"],
    ["/clients", "Clients", "clients"],
    ["/work", "Work", "work"],
    ["/office", "Office", "office"],
    ["/reminders", "Reminders", "bell"],
    ["/services", "Services", "services"],
  ];
  if (user?.role === "admin") {
    if (app.payroll) links.push(["/payroll", "Payroll", "payroll"]);
    links.push(["/accounts", "Accounts", "accounts"]);
    links.push(["/reports", "Reports", "report"]);
    if (!app.single_admin) links.push(["/staff", "Staff", "staff"]);
    links.push(["/settings", "Settings", "settings"]);
  }

  return (
    <div className="app">
      {/* Functional layer: translucent sidebar. Account controls sit right under the menu, not at the window's bottom. */}
      <aside className="sidebar material">
        <NavLink to="/bills" className="brand">
          <BrandMark size={30} />
          <span>
            {app.name}
            <small>{app.payroll ? "Office, billing and payroll" : "Bills, payments and clients"}</small>
          </span>
        </NavLink>

        <nav className="nav" aria-label="Main">
          {links.map(([to, label, icon]) => (
            <NavLink key={to} to={to}>
              <Icon name={icon} />
              {label}
              {to === "/reminders" && overdue > 0 && (
                <span className="nav-count" title={`${overdue} ${overdue === 1 ? "client has" : "clients have"} overdue bills`}>
                  {overdue}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="account">
          <div className="account-who">
            <span className="avatar" aria-hidden="true">
              {initials(user?.full_name)}
            </span>
            <span className="account-name" title={user?.full_name}>
              {user?.full_name}
              <small>{user?.role === "admin" ? "Administrator" : user?.role}</small>
            </span>
          </div>
          <div className="account-row">
            <ThemeToggle />
            <button className="icon-only" onClick={logout} aria-label="Log out" title="Log out">
              <Icon name="logout" />
            </button>
          </div>
          <div className="app-version">Version {__APP_VERSION__}</div>
        </div>
      </aside>
      <div className="content">
        <main>
          {updated && (
            <Message kind="warn">
              The software has been updated. Finish what you are typing, then{" "}
              <button className="link" onClick={() => location.reload()}>
                reload this page
              </button>{" "}
              to use the new version.
            </Message>
          )}
          {app.single_admin && user?.role === "admin" && <ComputerAlert />}
          {todo.length > 0 && pathname !== "/setup" && (pathname !== "/status" || !!setup!.problems) && (
            <Message kind={setup!.problems ? "error" : "warn"}>
              <strong>{setup!.problems ? todo.find((i) => i.state === "problem")!.detail : "Setup is not finished."}</strong>{" "}
              {todo.length > (setup!.problems ? 1 : 0) && `Still needed: ${todo.filter((i) => i.state === "missing").map((i) => i.title.toLowerCase()).join(", ")}. `}
              <Link to="/setup">{setup!.problems ? "Fix it now" : "Finish setup"}</Link>
            </Message>
          )}
          <Outlet context={{ dues, setup, setSetup } satisfies Shell} />
        </main>
      </div>
    </div>
  );
}
