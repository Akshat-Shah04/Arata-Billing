import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useAuth, type AppInfo } from "../auth";
import type { SetupState } from "../pages/Setup";
import ComputerAlert from "./ComputerAlert";
import Icon, { type IconName } from "./Icon";
import Message from "./Message";
import { useLoad } from "../hooks";
import { above, useScrollPlace, useTrail } from "../trail";
import FirmLogo from "./FirmLogo";
import Caught from "./Caught";
import Glide from "./Glide";
import { Avatar } from "./Rows";
import TopBar from "./TopBar";

/** One client with a bill past its due date. */
export interface Dues { today: string; clients: { client_id: number; client_name: string; overdue_paise: number }[] }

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

/** What waits in each part, for the small numbers in the menu. */
interface Waiting { late: number; notes_open: number; visits_waiting: number }
function useWaiting(): Waiting | null {
  const { pathname } = useLocation();
  return useLoad(() => api<Waiting>("/work/alerts"), `waiting-${pathname}`, true).data;
}

type Item = [path: string, label: string, icon: IconName, count?: number, late?: boolean];
export default function Layout() {
  const updated = useUpdated();
  const dues = useDues();
  const waiting = useWaiting();
  const { app, user, logout } = useAuth();
  const { pathname } = useLocation();
  const { setup, setSetup } = useSetup(user?.role === "admin");
  useTrail();
  useScrollPlace();
  const todo = setup?.items.filter((i) => i.required && (i.state === "missing" || i.state === "problem")) ?? [];
  const admin = user?.role === "admin";
  const groups: [string, (Item | false)[]][] = [
    ["Every day", [["/status", "Status", "status", waiting?.visits_waiting], ["/clients", "Clients", "clients"], ["/work", "Work", "work", waiting?.late, true], ["/office", "Office", "office", waiting?.notes_open]]],
    ["Money", [["/bills", "Bills", "bills"], ["/reminders", "Reminders", "bell", dues?.clients.length, true], ["/services", "Services", "services"], admin && ["/accounts", "Accounts", "accounts"], admin && ["/reports", "Reports", "report"]]],
    ["Staff", [admin && app.payroll && ["/payroll", "Payroll", "payroll"], admin && !app.single_admin && ["/staff", "Staff logins", "staff"]]],
    ["Software", [admin && ["/settings", "Settings", "settings"]]],
  ];
  // Pages that are opened from another one keep that one marked in the menu.
  const inside = (to: string) => pathname === to || pathname.startsWith(`${to}/`) || above(pathname) === to;

  return (
    <div className="app">
      <aside className="sidebar">
        <FirmLogo />
        <div className="scroll">
          <nav className="nav" aria-label="Main">
            <Glide chosen="a.active" />
            {groups.map(([title, items]) => {
              const list = items.filter((x): x is Item => !!x);
              return list.length > 0 && (
                <Fragment key={title}>
                  <div className="nav-heading">{title}</div>
                  {list.map(([to, label, icon, count, late]) => (
                    <Link key={to} to={to} className={inside(to) ? "active" : ""} aria-current={inside(to) ? "page" : undefined}>
                      <Icon name={icon} />
                      {label}
                      {!!count && <span className={`nav-count${late ? " late" : ""}`}>{count}</span>}
                    </Link>
                  ))}
                </Fragment>
              );
            })}
          </nav>
        </div>
        <div className="account">
          <Avatar name={user?.full_name} small />
          <span className="account-name" title={user?.full_name}>{user?.full_name}<small>Version {__APP_VERSION__}</small></span>
          <button className="icon-only" style={{ background: "transparent" }} onClick={logout} aria-label="Log out" title="Log out"><Icon name="logout" /></button>
        </div>
      </aside>
      <div className="content">
        <main>
          <TopBar />
          {updated && (
            <Message kind="warn">
              The software has been updated. Finish what you are typing, then{" "}
              <button className="link" onClick={() => location.reload()}>
                reload this page
              </button>{" "}
              to use the new version.
            </Message>
          )}
          {app.single_admin && admin && <ComputerAlert />}
          {todo.length > 0 && pathname !== "/setup" && (pathname !== "/status" || !!setup!.problems) && (
            <Message kind={setup!.problems ? "error" : "warn"}>
              <strong>{setup!.problems ? todo.find((i) => i.state === "problem")!.detail : "Setup is not finished."}</strong>{" "}
              {todo.length > (setup!.problems ? 1 : 0) && `Still needed: ${todo.filter((i) => i.state === "missing").map((i) => i.title.toLowerCase()).join(", ")}. `}
              <Link to="/setup">{setup!.problems ? "Fix it now" : "Finish setup"}</Link>
            </Message>
          )}
          <div className="page" key={pathname}>
            <Caught where={pathname}><Outlet context={{ dues, setup, setSetup } satisfies Shell} /></Caught>
          </div>
        </main>
      </div>
    </div>
  );
}
