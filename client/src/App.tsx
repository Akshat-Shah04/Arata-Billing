import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth";
import Layout from "./components/Layout";
import BillForm from "./pages/BillForm";
import BillView from "./pages/BillView";
import Bills from "./pages/Bills";
import Clients from "./pages/Clients";
import { ForgotPassword, ResetPassword } from "./pages/ForgotPassword";
import Login from "./pages/Login";
import Payroll from "./pages/Payroll";
import { Bank, Expenses, ProfitSummary } from "./pages/Accounts";
import Attend from "./pages/Attend";
import Activity from "./pages/Activity";
import ClientPage from "./pages/ClientPage";
import Connect from "./pages/Connect";
import Desk from "./pages/Desk";
import Office from "./pages/Office";
import StatusPage from "./pages/Status";
import Dsc from "./pages/Dsc";
import Work from "./pages/Work";
import WorkOne from "./pages/WorkOne";
import Advances from "./pages/Advances";
import { AgesReport, TdsReport } from "./pages/MoneyReports";
import RepeatBills from "./pages/RepeatBills";
import Reminders from "./pages/Reminders";
import Reports from "./pages/Reports";
import Services from "./pages/Services";
import Setup from "./pages/Setup";
import SettingsPage from "./pages/SettingsPage";
import Tally from "./pages/Tally";
import Staff from "./pages/Staff";

export default function App() {
  const { app, user, loading } = useAuth();
  const { pathname } = useLocation();
  if (loading) return <p className="muted" style={{ padding: "2rem" }}>Loading…</p>;
  if (app.place === "new") return <Connect />;
  // A staff computer shows the staff pages whatever address is typed. The server refuses it everything else as well.
  if (app.place === "staff") return pathname === "/attend" || (!app.desk_on && app.attend_on) ? <Attend /> : <Desk />;
  // The staff pages need no login; the computer they are on has to be connected (pages/Attend.tsx, pages/Desk.tsx).
  if (app.payroll && pathname === "/attend") return <Attend />;
  if (app.payroll && pathname === "/desk") return <Desk />;
  if (!user) {
    // Logged out: the login page, plus the two "forgot password" pages (the reset link from the email opens the second).
    return (
      <Routes>
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }

  const isAdmin = user.role === "admin";
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/bills" element={<Bills />} />
        <Route path="/bills/new" element={<BillForm />} />
        <Route path="/bills/:id" element={<BillView />} />
        <Route path="/bills/:id/edit" element={<BillForm />} />
        <Route path="/status" element={<StatusPage />} />
        <Route path="/office" element={<Office />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/clients/:id" element={<ClientPage />} />
        <Route path="/reminders" element={<Reminders />} />
        <Route path="/repeat-bills" element={<RepeatBills />} />
        <Route path="/work" element={<Work />} />
        <Route path="/work/dsc" element={<Dsc />} />
        <Route path="/work/:id" element={<WorkOne />} />
        <Route path="/advances" element={<Advances />} />
        <Route path="/services" element={<Services />} />
        {isAdmin && <Route path="/reports" element={<Reports />} />}
        {isAdmin && <Route path="/accounts" element={<Navigate to="/accounts/bank" replace />} />}
        {isAdmin && <Route path="/accounts/bank" element={<Bank />} />}
        {isAdmin && <Route path="/accounts/expenses" element={<Expenses />} />}
        {isAdmin && <Route path="/accounts/profit" element={<ProfitSummary />} />}
        {isAdmin && <Route path="/activity" element={<Activity />} />}
        {isAdmin && <Route path="/reports/ages" element={<AgesReport />} />}
        {isAdmin && <Route path="/reports/tds" element={<TdsReport />} />}
        {isAdmin && <Route path="/reports/tally" element={<Tally />} />}
        {isAdmin && app.payroll && <Route path="/payroll" element={<Payroll />} />}
        {isAdmin && !app.single_admin && <Route path="/staff" element={<Staff />} />}
        {isAdmin && <Route path="/setup" element={<Setup />} />}
        {isAdmin && <Route path="/settings" element={<SettingsPage />} />}
        <Route path="*" element={<Navigate to="/status" replace />} />
      </Route>
    </Routes>
  );
}
