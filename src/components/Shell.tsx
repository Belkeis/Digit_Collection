import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ArrowRight, Grid } from "./Icons";

export function Logo() {
  return <Link to="/" className="logo" aria-label="الصفحة الرئيسية"><span>١٢٣</span> مغامرة الأرقام</Link>;
}

export function Shell({ children, title, step, wide = false, back = true, compact = false }: { children: ReactNode; title?: string; step?: number; wide?: boolean; back?: boolean; compact?: boolean }) {
  const navigate = useNavigate();
  return (
    <main className={compact ? "app-shell compact" : "app-shell"} dir="rtl">
      <header className="topbar">
        <Logo />
        <div className="top-actions">
          {step ? <span className="step-pill">المحطة {step} من ٤</span> : null}
          <Link to="/admin" className="icon-link" aria-label="لوحة المشرف"><Grid /></Link>
        </div>
      </header>
      <section className={wide ? "page-card wide" : "page-card"}>
        {back && <button className="back-button" onClick={() => navigate(-1)}><ArrowRight /> رجوع</button>}
        {title && <h1 className="page-title">{title}</h1>}
        {children}
      </section>
    </main>
  );
}