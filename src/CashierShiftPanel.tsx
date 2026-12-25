import { useEffect, useState } from "react";
import { CheckCircle2, Clock3, LockKeyhole, UnlockKeyhole, UserRound, Wallet } from "lucide-react";
import { supabase } from "./lib/supabase";

type Props = { pendingSync?: number; offline?: boolean };
type ShiftRecord = Record<string, any>;
const CACHE_KEY = "bebo_active_cashier_shift";

function money(value: unknown) {
  return Number(value || 0).toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function dateTime(value?: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" });
}
function readCachedShift(): ShiftRecord | null {
  try {
    const value = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    return value?.status === "open" && value?.id ? value : null;
  } catch { return null; }
}
function rememberShift(shift: ShiftRecord | null) {
  try {
    if (shift?.status === "open") localStorage.setItem(CACHE_KEY, JSON.stringify(shift));
    else localStorage.removeItem(CACHE_KEY);
  } catch { /* Keep the online cashier workflow working without local storage. */ }
}

export default function CashierShiftPanel({ pendingSync = 0, offline = false }: Props) {
  const [activeShift, setActiveShift] = useState<ShiftRecord | null>(null);
  const [history, setHistory] = useState<ShiftRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [openingCash, setOpeningCash] = useState("0");
  const [countedCash, setCountedCash] = useState("");
  const [closeNotes, setCloseNotes] = useState("");
  const [closeFormOpen, setCloseFormOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [lastClosedShift, setLastClosedShift] = useState<ShiftRecord | null>(null);

  async function loadShiftData() {
    if (offline) {
      setActiveShift(readCachedShift());
      setLoading(false);
      return;
    }
    const [activeResult, historyResult] = await Promise.all([
      supabase.from("cashier_shifts").select("*").eq("status", "open").maybeSingle(),
      supabase.from("cashier_shifts").select("*").eq("status", "closed").order("closed_at", { ascending: false }).limit(12)
    ]);
    if (activeResult.error) {
      const cached = readCachedShift();
      setActiveShift(cached);
      setError(cached
        ? "تعذر تحديث حالة الوردية من الخادم. المعروض آخر وضع محفوظ على هذا الجهاز."
        : "تعذر تحميل حالة الوردية. تأكد من الاتصال وحاول مرة أخرى.");
    } else {
      const shift = activeResult.data || null;
      setActiveShift(shift);
      rememberShift(shift);
      setError("");
    }
    if (!historyResult.error) setHistory(historyResult.data || []);
    setLoading(false);
  }

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!alive) return;
      try {
        await loadShiftData();
      } catch {
        if (alive) {
          setActiveShift(offline ? readCachedShift() : null);
          setError("تعذر تحميل بيانات الوردية.");
          setLoading(false);
        }
      }
    };
    void load();
    const refresh = window.setInterval(() => void load(), 30000);
    return () => { alive = false; window.clearInterval(refresh); };
  }, [offline]);

  async function openShift() {
    if (saving) return;
    if (offline) { setError("لازم يكون فيه إنترنت لفتح وردية جديدة والتأكد إنها الوحيدة المفتوحة."); return; }
    if (pendingSync > 0) { setError("فيه عمليات محفوظة على الديسكتوب ولسه ما اترفعتش. لازم تكتمل المزامنة قبل فتح وردية جديدة."); return; }
    const amount = Number(openingCash);
    if (!Number.isFinite(amount) || amount < 0) { setError("رصيد بداية الوردية لازم يكون صفر أو أكبر."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const { data, error: rpcError } = await supabase.rpc("open_cashier_shift", { p_opening_cash: amount });
      if (rpcError) throw rpcError;
      const shift = data?.shift || data;
      if (!shift?.id || shift.status !== "open") throw new Error("الخادم لم يرجع بيانات وردية مفتوحة بشكل صحيح.");
      setActiveShift(shift); rememberShift(shift);
      setCloseFormOpen(false); setCountedCash(""); setOpeningCash("0");
      setNotice("تم فتح الوردية. كل العمليات من دلوقتي هتتحسب عليها حتى لو اليوم اتغير بعد الساعة 12.");
      void loadShiftData();
    } catch (err: any) {
      setError(err?.message || "تعذر فتح الوردية.");
    } finally { setSaving(false); }
  }

  async function closeShift() {
    if (!activeShift || saving) return;
    if (offline) { setError("لازم يرجع الإنترنت قبل قفل الوردية عشان التقرير يتقفل على كل العمليات بعد المزامنة."); return; }
    if (pendingSync > 0) { setError("لسه فيه عمليات ديسكتوب مستنية المزامنة. لازم تكتمل قبل قفل الوردية."); return; }
    const amount = Number(countedCash);
    if (countedCash.trim() === "" || !Number.isFinite(amount) || amount < 0) { setError("اكتب إجمالي النقدي والتحويلات الموجودة معاك."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const { data, error: rpcError } = await supabase.rpc("close_cashier_shift", {
        p_shift_id: activeShift.id, p_counted_cash: amount, p_notes: closeNotes.trim() || null
      });
      if (rpcError) throw rpcError;
      const closedShift = data?.shift || data;
      if (!closedShift?.id || closedShift.status !== "closed") throw new Error("الخادم لم يؤكد إغلاق الوردية.");
      setLastClosedShift({ ...closedShift, report: data?.report || null });
      setActiveShift(null); rememberShift(null); setCloseFormOpen(false);
      setCountedCash(""); setCloseNotes("");
      setNotice("تم قفل الوردية وحفظ تقريرها. تقدر تفتح وردية جديدة باسم اليوزر اللي هيبدأ الشغل.");
      void loadShiftData();
    } catch (err: any) {
      setError(err?.message || "تعذر قفل الوردية.");
    } finally { setSaving(false); }
  }

  const report = lastClosedShift?.report || lastClosedShift;
  const difference = Number(report?.cash_difference || 0);

  return (
    <section className="cashier-shift-panel">
      <div className="cashier-shift-header">
        <div>
          <span className="cashier-shift-kicker">نظام الكاشير</span>
          <h2>فتح وقفل الوردية</h2>
          <p>وردية واحدة للمحل، وتستمر بعد الساعة 12 لحد ما تقفلها بنفسك.</p>
        </div>
        <span className={"cashier-shift-status " + (activeShift ? "is-open" : "is-closed")}>
          {activeShift ? <UnlockKeyhole size={15}/> : <LockKeyhole size={15}/>}
          {activeShift ? "الوردية مفتوحة" : "مفيش وردية مفتوحة"}
        </span>
      </div>

      {error && <div className="cashier-shift-message is-error" role="alert">{error}</div>}
      {notice && <div className="cashier-shift-message is-success"><CheckCircle2 size={16}/>{notice}</div>}

      {loading ? <div className="cashier-shift-loading">جاري تحميل حالة الوردية...</div> : activeShift ? (
        <>
          <div className="cashier-shift-details">
            <div className="cashier-shift-detail"><UserRound size={17}/><span>فتح الوردية</span><strong>{activeShift.opened_by_username || "—"}</strong></div>
            <div className="cashier-shift-detail"><Clock3 size={17}/><span>وقت الفتح</span><strong>{dateTime(activeShift.opened_at)}</strong></div>
            <div className="cashier-shift-detail"><Wallet size={17}/><span>رصيد البداية</span><strong>{money(activeShift.opening_cash)} ج</strong></div>
          </div>
          {offline && <div className="cashier-shift-message is-warning">أنت غير متصل. الوردية المفتوحة محفوظة، وتقدر تكمل التسجيل محليًا. قفل الوردية متاح بعد رجوع الإنترنت والمزامنة.</div>}
          {pendingSync > 0 && <div className="cashier-shift-message is-warning">عمليات مستنية المزامنة: {pendingSync}. مش هنسمح بقفل الوردية قبل رفعها عشان كل الإيراد يدخل في التقرير.</div>}
          {closeFormOpen ? (
            <div className="cashier-shift-close-form">
              <label>إجمالي النقدي + التحويلات الموجودة معاك (جنيه)
                <input type="number" min="0" step="0.01" value={countedCash} onChange={event => setCountedCash(event.target.value)} placeholder="اكتب إجمالي النقدي والتحويلات اللي عديتهم فعليًا"/>
              </label>
              <label>ملاحظات (اختياري)
                <input value={closeNotes} onChange={event => setCloseNotes(event.target.value)} placeholder="ملاحظات على الوردية"/>
              </label>
              <div className="cashier-shift-actions">
                <button type="button" className="cashier-shift-button is-primary" onClick={closeShift} disabled={saving || offline || pendingSync > 0}>
                  {saving ? "جاري قفل الوردية..." : "تأكيد قفل الوردية"}
                </button>
                <button type="button" className="cashier-shift-button is-secondary" onClick={() => setCloseFormOpen(false)} disabled={saving}>رجوع</button>
              </div>
            </div>
          ) : (
            <div className="cashier-shift-actions">
              <button type="button" className="cashier-shift-button is-danger" onClick={() => { setError(""); setCloseFormOpen(true); }} disabled={saving}>
                <LockKeyhole size={16}/> قفل الوردية وعرض الحساب
              </button>
              {offline && <span className="cashier-shift-inline-note">قفل الوردية يحتاج اتصالًا بالإنترنت.</span>}
            </div>
          )}
        </>
      ) : (
        <div className="cashier-shift-open-form">
          <div className="cashier-shift-no-session">
            <strong>افتح الوردية قبل بدء البيع أو تشغيل الرومات.</strong>
            <span>اسم اليوزر اللي هيفتح الوردية هيتسجل تلقائيًا، والوردية مش هتقفل مع تغيير التاريخ عند الساعة 12.</span>
          </div>
          <label>رصيد بداية الخزنة (جنيه)
            <input type="number" min="0" step="0.01" value={openingCash} onChange={event => setOpeningCash(event.target.value)} placeholder="0"/>
          </label>
          <button type="button" className="cashier-shift-button is-primary" onClick={openShift} disabled={saving || offline || pendingSync > 0}>
            {saving ? "جاري فتح الوردية..." : "فتح وردية جديدة"}
          </button>
          {offline && <span className="cashier-shift-inline-note">افتح الوردية بعد رجوع الإنترنت للتأكد إنها الوردية الوحيدة على كل الأجهزة.</span>}
          {pendingSync > 0 && <span className="cashier-shift-inline-note">لازم تخلص المزامنة الحالية قبل فتح وردية جديدة.</span>}
        </div>
      )}

      {report && !activeShift && (
        <div className="cashier-shift-result">
          <div className="cashier-shift-result-title"><CheckCircle2 size={17}/> آخر وردية تم قفلها</div>
          <div className="cashier-shift-result-grid">
            <div><span>إجمالي الإيراد</span><strong>{money(report.total_revenue)} ج</strong></div>
            <div><span>إجمالي المصروفات</span><strong>{money(report.expenses_total)} ج</strong></div>
            <div><span>المفروض (نقدي + تحويلات)</span><strong>{money(report.expected_cash)} ج</strong></div>
            <div><span>الموجود (نقدي + تحويلات)</span><strong>{money(report.counted_cash)} ج</strong></div>
            <div className={difference < 0 ? "is-negative" : difference > 0 ? "is-positive" : ""}>
              <span>{difference < 0 ? "عجز" : difference > 0 ? "زيادة" : "فرق الخزنة"}</span>
              <strong>{money(Math.abs(difference))} ج</strong>
            </div>
          </div>
          {Number(report.pending_drink_accounts_total || 0) > 0 && (
            <small className="cashier-shift-inline-note">حسابات مشروبات مفتوحة وغير محصلة: {money(report.pending_drink_accounts_total)} ج — لم تدخل في الإيراد المحصل.</small>
          )}
        </div>
      )}

      {history.length > 0 && (
        <details className="cashier-shift-history">
          <summary>سجل الورديات السابقة ({history.length})</summary>
          <div className="cashier-shift-history-wrap">
            <table>
              <thead><tr><th>فتحها</th><th>وقت الفتح</th><th>وقت القفل</th><th>الإيراد</th><th>فرق الخزنة</th></tr></thead>
              <tbody>
                {history.map(shift => {
                  const delta = Number(shift.cash_difference || 0);
                  return (
                    <tr key={shift.id}>
                      <td>{shift.opened_by_username || "—"}</td>
                      <td>{dateTime(shift.opened_at)}</td>
                      <td>{dateTime(shift.closed_at)}</td>
                      <td>{money(shift.total_revenue)} ج</td>
                      <td className={delta < 0 ? "is-negative" : delta > 0 ? "is-positive" : ""}>
                        {delta === 0 ? "مطابق" : (delta < 0 ? "عجز " : "زيادة ") + money(Math.abs(delta)) + " ج"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
