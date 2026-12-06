import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Robot } from "../components/Characters";
import { ArrowLeft, Camera, Check, Download, ImageIcon, Pencil, Shield } from "../components/Icons";
import { Logo } from "../components/Shell";
import { challengeLabels, statusLabels } from "../data/labels";
import {
  AdminError, adminLogin, approveAllPending, countPendingSamples, adminLogout, deleteSamples, getAdminSession, getAdminStatistics, getHandwritingSamples,
  downloadSampleImage, getSampleImageUrl, getSignedUrls, updateSampleReview,
  type AdminSample, type AdminStatistics, type SampleFilters,
} from "../services/adminService";
import {
  buildCsv, buildZipResponse, cancelZipTarget, fetchExportSamples, openZipTarget, probeExport, saveBlob, writeZip,
  type ExportScope, type ZipReport, type ZipTarget,
} from "../services/datasetExport";
import type { DbChallenge, DbMethod } from "../services/mappers";
import { isSupabaseConfigured } from "../lib/supabase";
import type { ReviewStatus } from "../types/game";

const PAGE_SIZE = 12;
const nf = new Intl.NumberFormat("en-US");
const pct = (part: number, total: number) => (total ? `${nf.format(Math.round((part / total) * 100))}%` : "0%");
const errText = (e: unknown, fallback: string) => (e instanceof AdminError || e instanceof Error ? e.message : fallback);
const statusClass = (s: ReviewStatus) => (s === "rejected" ? "needs-review" : s); // reuses the existing red-ish badge style

// ------------------------------------------------------------------------------------------------

export default function Admin() {
  const [session, setSession] = useState<{ email: string } | null>(null);
  const [checking, setChecking] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    getAdminSession().then(setSession).catch(() => setSession(null)).finally(() => setChecking(false));
  }, []);

  if (checking) return <main className="admin-login" dir="rtl"><div className="login-form"><p>جارٍ التحقق…</p></div></main>;
  if (!session) return <Login onLoggedIn={setSession} />;
  return <Dashboard email={session.email} onLogout={async () => { await adminLogout(); setSession(null); }} />;
}

// ------------------------------------------------------------------------------------------------

function Login({ onLoggedIn }: { onLoggedIn: (s: { email: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isSupabaseConfigured) { setError("لم يتم ربط الخدمة بعد. أضف إعدادات Supabase أولاً."); return; }
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try { onLoggedIn(await adminLogin(String(form.get("email")).trim(), String(form.get("password")))); }
    catch (e) { setError(errText(e, "تعذّر تسجيل الدخول.")); }
    finally { setBusy(false); }
  };

  return (
    <main className="admin-login" dir="rtl">
      <Link to="/" className="close-login">×</Link>
      <div className="login-art"><Robot /><h1>منطقة المشرف</h1><p>نظرة آمنة وواضحة على رحلة جمع الأرقام.</p></div>
      <form onSubmit={submit} className="login-form">
        <Logo /><span className="eyebrow"><Shield /> دخول آمن</span><h2>مرحباً بعودتك</h2><p>سجّل الدخول لمراجعة العينات والإحصاءات.</p>
        <label><span>البريد الإلكتروني</span><input required type="email" name="email" autoComplete="username" placeholder="admin@example.com" /></label>
        <label><span>كلمة المرور</span><input required type="password" name="password" autoComplete="current-password" placeholder="••••••••" /></label>
        {error && <p className="submit-error" role="alert">{error}</p>}
        <button className="primary-button" disabled={busy}>{busy ? "جارٍ الدخول…" : "دخول لوحة المشرف"} <ArrowLeft /></button>
      </form>
    </main>
  );
}

// ------------------------------------------------------------------------------------------------

function Dashboard({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [stats, setStats] = useState<AdminStatistics | null>(null);
  const [statsError, setStatsError] = useState("");

  const [filters, setFilters] = useState<SampleFilters>({ sort: "newest", page: 1 });
  const [data, setData] = useState<{ items: AdminSample[]; total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());

  const [selected, setSelected] = useState<AdminSample | null>(null);
  const [includeOriginals, setIncludeOriginals] = useState(true);
  const [exportScope, setExportScope] = useState<ExportScope>("all");
  const [exporting, setExporting] = useState<"" | "csv" | "zip">("");
  const [exportMessage, setExportMessage] = useState("");
  const [view, setView] = useState<"overview" | "samples" | "reports">("overview");
  const [bulk, setBulk] = useState<{ count: number } | null>(null); // set while the confirm bar is open
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMessage, setBulkMessage] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null); // card whose inline delete confirmation is open
  const [cardBusy, setCardBusy] = useState<string | null>(null);
  const [cardMessage, setCardMessage] = useState("");

  const loadStats = useCallback(() => {
    getAdminStatistics().then((s) => { setStats(s); setStatsError(""); }).catch((e) => setStatsError(errText(e, "تعذّر تحميل الإحصاءات.")));
  }, []);
  useEffect(loadStats, [loadStats]);

  const loadList = useCallback(async () => {
    setLoading(true); setListError("");
    try {
      const page = await getHandwritingSamples({ ...filters, pageSize: PAGE_SIZE });
      setData(page);
      // One batched request for all thumbnails on this page.
      getSignedUrls("cropped", page.items.map((s) => s.croppedPath)).then(setThumbs).catch(() => setThumbs(new Map()));
    } catch (e) { setListError(errText(e, "تعذّر تحميل العينات.")); }
    finally { setLoading(false); }
  }, [filters]);
  useEffect(() => { loadList(); }, [loadList]);

  const setFilter = (patch: Partial<SampleFilters>) => setFilters((f) => ({ ...f, ...patch, page: 1 }));
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const page = filters.page ?? 1;

  const exportFilters = { digit: filters.digit, challenge: filters.challenge, method: filters.method };
  const fetchPage = async (f: SampleFilters) => getHandwritingSamples(f);

  const exportCsv = async () => {
    setExporting("csv"); setExportMessage("");
    try {
      const rows = await fetchExportSamples(exportFilters, fetchPage, exportScope);
      if (rows.length === 0) { setExportMessage("لا توجد عينات مطابقة للتصفية."); return; }
      saveBlob(new Blob([buildCsv(rows, { zip: false })], { type: "text/csv;charset=utf-8" }), "number-adventure-approved.csv");
    } catch (e) { setExportMessage(errText(e, "تعذّر التصدير.")); }
    finally { setExporting(""); }
  };

  const exportZip = async () => {
    setExporting("zip"); setExportMessage("");
    const fileName = "number-adventure-dataset.zip";
    let target: ZipTarget | null = null;
    try {
      // The save dialog has to open straight after the click, BEFORE any loading.
      target = await openZipTarget(fileName);
      const rows = await fetchExportSamples(exportFilters, fetchPage, exportScope);
      if (rows.length === 0) { await cancelZipTarget(target); target = null; setExportMessage("لا توجد عينات مطابقة للتصفية."); return; }
      const report: ZipReport = { added: 0, failed: [] };
      const deps = { signUrls: getSignedUrls, fetchImage: (url: string) => fetch(url), download: downloadSampleImage };
      // Make sure images can really be fetched BEFORE creating a file, so we never save an empty ZIP.
      const problem = await probeExport(rows, deps);
      if (problem) { await cancelZipTarget(target); target = null; setExportMessage(`تعذّر تنزيل الصور من التخزين، لذلك لم يُكتب ملف ZIP. السبب: ${problem}`); return; }
      const response = buildZipResponse(rows, deps, { includeOriginals, report });
      const t = target; target = null;
      await writeZip(t, response, fileName, rows.length * (includeOriginals ? 2 : 1));
      setExportMessage(report.failed.length === 0
        ? `تم تصدير ${nf.format(report.added)} صورة داخل مجلدي pictures و handwritten.`
        : `تم تصدير ${nf.format(report.added)} صورة، وتعذّر ${nf.format(report.failed.length)} (السبب: ${report.firstError}). التفاصيل في _missing.txt داخل الـ ZIP.`);
    } catch (e) {
      if (target) await cancelZipTarget(target);
      if ((e as Error).name === "AbortError") return; // user cancelled the save dialog
      setExportMessage((e as Error).message === "LARGE_EXPORT_NEEDS_CHROMIUM"
        ? "المجموعة كبيرة؛ استخدم متصفح Chrome أو Edge لتصدير ZIP مباشرة إلى القرص."
        : errText(e, "تعذّر إنشاء ملف ZIP."));
    } finally { setExporting(""); }
  };

  const onReviewed = (updated: AdminSample) => {
    setData((d) => d && { ...d, items: d.items.map((s) => (s.id === updated.id ? updated : s)) });
    setSelected(updated);
    loadStats();
  };
  const askApproveAll = async () => {
    setBulkMessage(""); setBulkBusy(true);
    try {
      const count = await countPendingSamples(exportFilters);
      if (count === 0) setBulkMessage("لا توجد عينات قيد المراجعة مطابقة للتصفية.");
      else setBulk({ count });
    } catch (e) { setBulkMessage(errText(e, "تعذّر العدّ.")); }
    finally { setBulkBusy(false); }
  };
  const confirmApproveAll = async () => {
    setBulkBusy(true); setBulkMessage("");
    try {
      const n = await approveAllPending(exportFilters);
      setBulk(null); setBulkMessage(`تم قبول ${nf.format(n)} عينة.`);
      loadList(); loadStats();
    } catch (e) { setBulkMessage(errText(e, "تعذّر القبول.")); }
    finally { setBulkBusy(false); }
  };
  const onDeleted = () => { setSelected(null); loadList(); loadStats(); };

  const quickReview = async (sample: AdminSample, status: ReviewStatus) => {
    setCardBusy(sample.id); setCardMessage("");
    try {
      const updated = await updateSampleReview(sample.id, status, sample.note ?? "");
      setData((d) => d && { ...d, items: d.items.map((x) => (x.id === updated.id ? updated : x)) });
      loadStats();
    } catch (e) { setCardMessage(errText(e, "تعذّر حفظ المراجعة.")); }
    finally { setCardBusy(null); }
  };
  const quickDelete = async (sample: AdminSample) => {
    setCardBusy(sample.id); setCardMessage("");
    try { await deleteSamples([sample.id], "حذف من معرض المشرف"); setConfirmId(null); loadList(); loadStats(); setCardMessage("تم حذف العينة والصور المرتبطة بها."); }
    catch (e) { setCardMessage(errText(e, "تعذّر حذف العينة.")); }
    finally { setCardBusy(null); }
  };

  const maxDigit = Math.max(1, ...(stats?.byDigit ?? [1]));
  const challengeEntries = stats ? (Object.entries(stats.byChallenge) as [DbChallenge, number][]) : [];
  const maxChallenge = Math.max(1, ...challengeEntries.map(([, n]) => n));

  return (
    <main className="admin" dir="rtl">
      <aside><Logo /><nav>
          <button type="button" className={view === "overview" ? "active" : ""} onClick={() => setView("overview")}><span>⌂</span> نظرة عامة</button>
          <button type="button" className={view === "samples" ? "active" : ""} onClick={() => setView("samples")}><ImageIcon /> العينات</button>
          <button type="button" className={view === "reports" ? "active" : ""} onClick={() => setView("reports")}><span>▥</span> التقارير</button>
        </nav><div className="admin-user"><span>م</span><div><b>مشرف المحتوى</b><small>{email}</small></div></div></aside>
      <section className="admin-main">
        <header><div><small>لوحة التحكم</small><h1>صباح الخير</h1></div><div className="header-actions"><button className="secondary-button" onClick={onLogout}>تسجيل الخروج</button><Link to="/" className="secondary-button">عرض اللعبة</Link></div></header>

        {statsError && <p className="submit-error" role="alert">{statsError}</p>}
        {view !== "samples" && <div className="stats-row">
          <div><span className="stat-icon purple"><ImageIcon /></span><small>إجمالي العينات</small><strong>{stats ? nf.format(stats.total) : "…"}</strong><em>{stats ? `${nf.format(stats.uniqueWriters)} كاتب مجهول · +${nf.format(stats.last7Days)} هذا الأسبوع` : ""}</em></div>
          <div><span className="stat-icon mint"><Check /></span><small>تمت المراجعة</small><strong>{stats ? nf.format(stats.approved) : "…"}</strong><em>{stats ? `${pct(stats.approved, stats.total)} · ${nf.format(stats.pending)} قيد المراجعة · ${nf.format(stats.rejected)} مرفوضة` : ""}</em></div>
          <div><span className="stat-icon pink"><Camera /></span><small>عينات مصوّرة</small><strong>{stats ? nf.format(stats.paper) : "…"}</strong><em>{stats ? `${pct(stats.paper, stats.total)} من العينات` : ""}</em></div>
          <div><span className="stat-icon yellow"><Pencil /></span><small>رسومات رقمية</small><strong>{stats ? nf.format(stats.digital) : "…"}</strong><em>{stats ? `${pct(stats.digital, stats.total)} من العينات` : ""}</em></div>
        </div>}

        {view !== "samples" && <>
        <section className="distribution">
          <div className="section-heading"><div><h2>توزيع الأرقام</h2><p>عدد العينات المجموعة لكل رقم</p></div><span>كل الأوقات</span></div>
          <div className="bars">{(stats?.byDigit ?? Array(10).fill(0)).map((count, digit) => <div key={digit} className="bar-item"><b>{count}</b><i style={{ height: `${Math.max(3, (count / maxDigit) * 150)}px` }} /><span>{digit}</span></div>)}</div>
        </section>

        <section className="distribution">
          <div className="section-heading"><div><h2>توزيع التحديات</h2><p>عدد العينات لكل نوع تحدٍّ</p></div></div>
          <div className="bars challenge-bars">{challengeEntries.map(([type, count]) => <div key={type} className="bar-item"><b>{count}</b><i style={{ height: `${Math.max(3, (count / maxChallenge) * 130)}px` }} /><span>{challengeLabels[type]}</span></div>)}</div>
        </section>

        </>}

        {view !== "reports" && <section className="gallery-section">
          <div className="section-heading">
            <div><h2>معرض العينات</h2><p>راجع القصاصات مع الاحتفاظ بالأصل منفصلاً</p></div>
            <div className="export-actions">
              <button className="primary-button compact" onClick={exportCsv} disabled={!!exporting}><Download /> {exporting === "csv" ? "جارٍ التصدير…" : "تصدير CSV"}</button>
              <button className="primary-button compact" onClick={exportZip} disabled={!!exporting}><Download /> {exporting === "zip" ? "جارٍ إنشاء ZIP…" : "تصدير ZIP"}</button>
              <button className="primary-button compact" onClick={askApproveAll} disabled={bulkBusy || !!bulk}><Check /> قبول الكل</button>
              <select aria-label="نطاق التصدير" value={exportScope} onChange={(e) => setExportScope(e.target.value as ExportScope)}><option value="all">تصدير كل العينات</option><option value="approved">المقبولة فقط</option></select>
              <label className="export-originals"><input type="checkbox" checked={includeOriginals} onChange={(e) => setIncludeOriginals(e.target.checked)} /> تضمين الصور الأصلية</label>
            </div>
          </div>
          <p className="export-note">{exportScope === "all" ? "تُصدَّر كل العينات" : "تُصدَّر العينات المقبولة فقط"} مع تطبيق تصفية الرقم والتحدي والطريقة. يُنظَّم الـ ZIP هكذا: pictures/الرقم/… للصور الورقية و handwritten/الرقم/… للرسم على الشاشة.</p>
          {bulk && <div className="submit-error" role="alert" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span>سيتم قبول {nf.format(bulk.count)} عينة قيد المراجعة (حسب التصفية الحالية). متأكد؟</span>
            <button className="primary-button compact" disabled={bulkBusy} onClick={confirmApproveAll}>{bulkBusy ? "جارٍ القبول…" : "نعم، اقبل الكل"}</button>
            <button className="secondary-button compact" disabled={bulkBusy} onClick={() => setBulk(null)}>إلغاء</button>
          </div>}
          {bulkMessage && <p className="export-note" role="status">{bulkMessage}</p>}
          {exportMessage && <p className="submit-error" role="alert">{exportMessage}</p>}

          <div className="filters">
            <select aria-label="الرقم" value={filters.digit ?? "all"} onChange={(e) => setFilter({ digit: e.target.value === "all" ? undefined : Number(e.target.value) })}><option value="all">كل الأرقام</option>{Array.from({ length: 10 }, (_, i) => <option key={i} value={i}>الرقم {i}</option>)}</select>
            <select aria-label="التحدي" value={filters.challenge ?? "all"} onChange={(e) => setFilter({ challenge: e.target.value === "all" ? undefined : (e.target.value as DbChallenge) })}><option value="all">كل التحديات</option>{(Object.keys(challengeLabels) as DbChallenge[]).map((c) => <option key={c} value={c}>{challengeLabels[c]}</option>)}</select>
            <select aria-label="الطريقة" value={filters.method ?? "all"} onChange={(e) => setFilter({ method: e.target.value === "all" ? undefined : (e.target.value as DbMethod) })}><option value="all">كل الطرق</option><option value="paper">صورة ورقية</option><option value="digital">رسم رقمي</option></select>
            <select aria-label="الحالة" value={filters.status ?? "all"} onChange={(e) => setFilter({ status: e.target.value === "all" ? undefined : (e.target.value as ReviewStatus) })}><option value="all">كل الحالات</option><option value="pending">بانتظار المراجعة</option><option value="approved">مقبولة</option><option value="rejected">مرفوضة</option></select>
            <select aria-label="الترتيب" value={filters.sort} onChange={(e) => setFilter({ sort: e.target.value as "newest" | "oldest" })}><option value="newest">الأحدث أولاً</option><option value="oldest">الأقدم أولاً</option></select>
            <span>{data ? `${nf.format(data.total)} عينات ظاهرة` : ""}</span>
          </div>

          {listError && <p className="submit-error" role="alert">{listError} <button className="link-button" onClick={loadList}>إعادة المحاولة</button></p>}
          {loading && !data && <p className="admin-empty">جارٍ التحميل…</p>}
          {data && data.items.length === 0 && !loading && <p className="admin-empty">لا توجد عينات مطابقة.</p>}

          {cardMessage && <p className="export-note" role="status">{cardMessage}</p>}
          <div className={`sample-grid ${loading ? "is-loading" : ""}`}>
            {data?.items.map((sample) => (
              <article key={sample.id}>
                <button type="button" className="thumb-button" onClick={() => setSelected(sample)} aria-label="تكبير الصورة">
                  {thumbs.get(sample.croppedPath) ? <img src={thumbs.get(sample.croppedPath)} alt={`عينة الرقم ${sample.digit}`} /> : <div className="thumb-placeholder" />}
                </button>
                <div><b>الرقم {sample.digit}</b><span className={`status ${statusClass(sample.status)}`}>{statusLabels[sample.status]}</span></div>
                <small>{sample.method === "paper" ? "صورة ورقية" : "رسم رقمي"} · {challengeLabels[sample.challenge]}</small>
                {confirmId === sample.id ? (
                  <div className="card-confirm" role="alert">
                    <span>حذف هذه الصورة نهائياً؟</span>
                    <div><button className="danger-fill" disabled={cardBusy === sample.id} onClick={() => quickDelete(sample)}>{cardBusy === sample.id ? "…" : "نعم، احذف"}</button><button disabled={cardBusy === sample.id} onClick={() => setConfirmId(null)}>إلغاء</button></div>
                  </div>
                ) : (
                  <div className="card-actions">
                    <button type="button" className="ok" title="قبول" disabled={cardBusy === sample.id || sample.status === "approved"} onClick={() => quickReview(sample, "approved")}>✓ قبول</button>
                    <button type="button" className="no" title="رفض" disabled={cardBusy === sample.id || sample.status === "rejected"} onClick={() => quickReview(sample, "rejected")}>✕ رفض</button>
                    <button type="button" className="del" title="حذف" disabled={cardBusy === sample.id} onClick={() => { setCardMessage(""); setConfirmId(sample.id); }}>🗑 حذف</button>
                  </div>
                )}
                <button onClick={() => setSelected(sample)}>مراجعة العينة</button>
              </article>
            ))}
          </div>

          {data && data.total > PAGE_SIZE && (
            <div className="pager">
              <button className="secondary-button compact" disabled={page <= 1 || loading} onClick={() => setFilters((f) => ({ ...f, page: page - 1 }))}>السابق</button>
              <span>صفحة {nf.format(page)} من {nf.format(totalPages)}</span>
              <button className="secondary-button compact" disabled={page >= totalPages || loading} onClick={() => setFilters((f) => ({ ...f, page: page + 1 }))}>التالي</button>
            </div>
          )}
        </section>}
      </section>
      {selected && <ReviewDialog sample={selected} onClose={() => setSelected(null)} onReviewed={onReviewed} onDeleted={onDeleted} />}
    </main>
  );
}

// ------------------------------------------------------------------------------------------------

function ReviewDialog({ sample, onClose, onReviewed, onDeleted }: { sample: AdminSample; onClose: () => void; onReviewed: (s: AdminSample) => void; onDeleted: () => void }) {
  const [note, setNote] = useState(sample.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [urls, setUrls] = useState<{ cropped?: string | null; original?: string | null }>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reason, setReason] = useState("حذف من لوحة المشرف");
  const [zoom, setZoom] = useState<string | null>(null);

  useEffect(() => { setNote(sample.note ?? ""); }, [sample.id, sample.note]);
  useEffect(() => {
    let cancelled = false;
    Promise.all([getSampleImageUrl(sample, "cropped"), getSampleImageUrl(sample, "original")])
      .then(([cropped, original]) => { if (!cancelled) setUrls({ cropped, original }); })
      .catch((e) => { if (!cancelled) setError(errText(e, "تعذّر عرض الصور.")); });
    return () => { cancelled = true; };
  }, [sample]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { if (zoom) setZoom(null); else onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, zoom]);

  const review = async (status: ReviewStatus) => {
    setBusy(true); setError("");
    try { onReviewed(await updateSampleReview(sample.id, status, note)); }
    catch (e) { setError(errText(e, "تعذّر حفظ المراجعة.")); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError("");
    try { await deleteSamples([sample.id], reason); onDeleted(); }
    catch (e) { setError(errText(e, "تعذّر الحذف.")); setBusy(false); }
  };

  return (
    <div className="review-backdrop" role="dialog" aria-modal="true" aria-label="مراجعة العينة" onClick={onClose}>
      <div className="review-dialog" dir="rtl" onClick={(e) => e.stopPropagation()}>
        <header><h2>مراجعة العينة · الرقم {sample.digit}</h2><button className="close-login" onClick={onClose} aria-label="إغلاق">×</button></header>
        <div className="review-images">
          <figure>{urls.cropped ? <img className="zoomable" src={urls.cropped} alt="القصاصة" onClick={() => setZoom(urls.cropped!)} /> : <div className="thumb-placeholder" />}<figcaption>القصاصة {urls.cropped && <a href={urls.cropped} target="_blank" rel="noreferrer">فتح ↗</a>}</figcaption></figure>
          {sample.originalPath && <figure>{urls.original ? <img className="zoomable" src={urls.original} alt="الصورة الأصلية" onClick={() => setZoom(urls.original!)} /> : <div className="thumb-placeholder" />}<figcaption>الصورة الأصلية {urls.original && <a href={urls.original} target="_blank" rel="noreferrer">فتح ↗</a>}</figcaption></figure>}
        </div>
        <dl className="review-meta">
          <div><dt>الطريقة</dt><dd>{sample.method === "paper" ? "صورة ورقية" : "رسم رقمي"}</dd></div>
          <div><dt>التحدي</dt><dd>{challengeLabels[sample.challenge]}</dd></div>
          <div><dt>الحالة</dt><dd><span className={`status ${statusClass(sample.status)}`}>{statusLabels[sample.status]}</span></dd></div>
          <div><dt>الأبعاد</dt><dd dir="ltr">{sample.width && sample.height ? `${sample.width}×${sample.height}` : "—"}</dd></div>
        </dl>
        <label className="review-note"><span>ملاحظة المراجع</span><textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} rows={3} /></label>
        {error && <p className="submit-error" role="alert">{error}</p>}
        <div className="tool-actions">
          <button className="primary-button" disabled={busy} onClick={() => review("approved")}><Check /> قبول</button>
          <button className="secondary-button" disabled={busy} onClick={() => review("rejected")}>رفض</button>
          <button className="secondary-button" disabled={busy || sample.status === "pending"} onClick={() => review("pending")}>إعادة للمراجعة</button>
        </div>
        <div className="danger-zone">
          {!confirmDelete
            ? <button className="link-button danger" onClick={() => setConfirmDelete(true)}>حذف العينة نهائياً…</button>
            : <>
              <label><span>سبب الحذف (يُسجَّل في سجل التدقيق)</span><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="مثال: طلب ولي الأمر" /></label>
              <div className="tool-actions"><button className="secondary-button danger" disabled={busy || reason.trim().length < 3} onClick={remove}>تأكيد الحذف النهائي</button><button className="secondary-button" onClick={() => setConfirmDelete(false)}>تراجع</button></div>
            </>}
        </div>
      </div>
      {zoom && <div className="lightbox" onClick={(e) => { e.stopPropagation(); setZoom(null); }}><img src={zoom} alt="صورة مكبّرة" /><button className="close-login" aria-label="إغلاق">×</button></div>}
    </div>
  );
}