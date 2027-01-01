import { useEffect, type ReactNode } from "react";
import { setTitle } from "../trail";

/** Large title on the left, the page's actions on the right. `name` is what the path at the top and the back button call this page. */
export default function PageHeader({ title, name, subtitle, children }: { title: ReactNode; name?: string; subtitle?: ReactNode; children?: ReactNode }) {
  const called = name ?? (typeof title === "string" ? title : undefined);
  useEffect(() => { if (called) setTitle(called); }, [called]);
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {subtitle && <div className="subtitle">{subtitle}</div>}
      </div>
      {children && <div className="toolbar">{children}</div>}
    </div>
  );
}
