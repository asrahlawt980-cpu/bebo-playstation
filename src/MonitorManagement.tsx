import { useCallback, useEffect, useState } from "react";
import {
  Ban,
  CheckCircle2,
  Clock3,
  Copy,
  KeyRound,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";
import { supabase } from "./lib/supabase";
import "./MonitorManagement.css";

type MonitorDevice = {
  id: string;
  nickname: string;
  status: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
};

type InviteResponse = {
  code: string;
  expires_in_seconds: number;
};

async function invokeMonitor<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("bebo-monitor", {
    body: { action, ...payload },
  });

  if (error) {
    const context = (error as { context?: Response }).context;
    if (context && typeof context.clone === "function") {
      try {
        const response = await context.clone().json() as { error?: string };
        if (response?.error) throw new Error(response.error);
      } catch (readError) {
        if (readError instanceof Error && readError.message !== "Unexpected end of JSON input") {
          throw readError;
        }
      }
    }
    throw new Error(error.message || "تعذر الاتصال بخدمة المراقبة.");
  }

  if (data?.error) throw new Error(String(data.error));
  return data as T;
}

function formatDate(value: string | null): string {
  if (!value) return "لم يتصل حتى الآن";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "غير متاح";
  return new Intl.DateTimeFormat("ar-EG", {
    timeZone: "Africa/Cairo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function MonitorManagement() {
  const [devices, setDevices] = useState<MonitorDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ code: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadDevices = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setError("");
    try {
      const result = await invokeMonitor<{ devices?: MonitorDevice[] }>("list_devices");
      setDevices(Array.isArray(result.devices) ? result.devices : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تحميل الأجهزة المرتبطة.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    if (!invite) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [invite]);

  const activeCount = devices.filter((device) => device.status === "active").length;
  const secondsLeft = invite ? Math.max(0, Math.ceil((invite.expiresAt - now) / 1000)) : 0;
  const inviteExpired = Boolean(invite && secondsLeft === 0);

  async function createInvite() {
    if (creating) return;
    setCreating(true);
    setError("");
    setNotice("");
    setCopied(false);
    try {
      const result = await invokeMonitor<InviteResponse>("create_invite");
      const lifetime = Number(result.expires_in_seconds) > 0 ? Number(result.expires_in_seconds) : 600;
      setInvite({ code: result.code, expiresAt: Date.now() + lifetime * 1000 });
      setNow(Date.now());
      setNotice("تم إنشاء كود ربط جديد. استخدمه على جهاز المشاهدة خلال 10 دقائق.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إنشاء كود الربط.");
    } finally {
      setCreating(false);
    }
  }

  async function copyInvite() {
    if (!invite || inviteExpired) return;
    try {
      await navigator.clipboard.writeText(invite.code);
      setCopied(true);
      setNotice("تم نسخ كود الربط.");
    } catch {
      setError("تعذر النسخ تلقائيًا. اكتب الكود الظاهر على شاشة الربط يدويًا.");
    }
  }

  async function revokeDevice(device: MonitorDevice) {
    if (device.status !== "active" || revokingId) return;
    const confirmed = window.confirm("إيقاف جهاز «" + device.nickname + "»؟ لن يستطيع عرض البيانات بعد الإيقاف.");
    if (!confirmed) return;
    setRevokingId(device.id);
    setError("");
    setNotice("");
    try {
      await invokeMonitor<{ device: MonitorDevice }>("revoke_device", { device_id: device.id });
      setDevices((current) => current.map((item) =>
        item.id === device.id ? { ...item, status: "revoked", revoked_at: new Date().toISOString() } : item
      ));
      setNotice("تم إيقاف الجهاز بنجاح.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إيقاف الجهاز.");
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="devices-section monitor-management">
      <div className="devices-intro monitor-intro">
        <div>
          <h2>إدارة BeBo Monitor</h2>
          <p>إنشاء أكواد الربط وإدارة الأجهزة التي تملك صلاحية مشاهدة بيانات المحل.</p>
        </div>
        <span className="monitor-owner-mark"><ShieldCheck size={16} /> المالك فقط</span>
      </div>

      <section className="monitor-summary-grid">
        <article className="monitor-summary-card">
          <span className="monitor-summary-icon"><Smartphone size={20} /></span>
          <div><small>كل الأجهزة المسجلة</small><strong>{devices.length}</strong></div>
        </article>
        <article className="monitor-summary-card">
          <span className="monitor-summary-icon is-active"><Wifi size={20} /></span>
          <div><small>أجهزة مسموح لها بالمشاهدة</small><strong>{activeCount}</strong></div>
        </article>
        <article className="monitor-summary-card">
          <span className="monitor-summary-icon"><ShieldCheck size={20} /></span>
          <div><small>صلاحية التطبيق</small><strong>مشاهدة فقط</strong></div>
        </article>
      </section>

      {error && <div className="device-error" role="alert">{error}</div>}
      {notice && <div className="employee-notice monitor-notice" role="status">{notice}</div>}

      <section className="monitor-invite-panel">
        <div className="monitor-invite-copy">
          <span className="monitor-kicker"><KeyRound size={14} /> ربط جهاز جديد</span>
          <h3>إنشاء كود ربط من 8 أرقام</h3>
          <p>أنشئ كودًا، ثم اكتبه في تطبيق BeBo Monitor مع اسم الجهاز. الكود يستخدم مرة واحدة وتنتهي صلاحيته بعد 10 دقائق.</p>
          <button type="button" className="monitor-primary-button" onClick={createInvite} disabled={creating}>
            <KeyRound size={17} />
            {creating ? "جاري إنشاء الكود..." : invite && !inviteExpired ? "إنشاء كود جديد" : "إنشاء كود ربط"}
          </button>
        </div>

        <div className={invite ? "monitor-code-box has-code" : "monitor-code-box"}>
          {invite ? (
            <>
              <span className="monitor-code-label">{inviteExpired ? "انتهت صلاحية الكود" : "كود الربط الخاص بك"}</span>
              <strong className={inviteExpired ? "monitor-code expired" : "monitor-code"} dir="ltr">{invite.code}</strong>
              <div className="monitor-code-footer">
                <span className={inviteExpired ? "monitor-expiry expired" : "monitor-expiry"}>
                  <Clock3 size={15} />
                  {inviteExpired ? "أنشئ كودًا جديدًا" : "متبقي " + Math.floor(secondsLeft / 60) + ":" + String(secondsLeft % 60).padStart(2, "0")}
                </span>
                <button type="button" className="monitor-copy-button" onClick={copyInvite} disabled={inviteExpired}>
                  {copied ? <CheckCircle2 size={16} /> : <Copy size={16} />}
                  {copied ? "تم النسخ" : "نسخ"}
                </button>
              </div>
            </>
          ) : (
            <div className="monitor-code-empty">
              <span><KeyRound size={25} /></span>
              <strong>الكود هيظهر هنا</strong>
              <small>صالح لمدة 10 دقائق بعد إنشائه</small>
            </div>
          )}
        </div>
      </section>

      <section className="monitor-devices-panel">
        <div className="monitor-panel-heading">
          <div><h3>الأجهزة المرتبطة</h3><p>يمكنك إيقاف أي جهاز في أي وقت.</p></div>
          <button type="button" className="monitor-refresh-button" onClick={() => void loadDevices()} disabled={loading}>
            <RefreshCw size={16} className={loading ? "monitor-spin" : ""} />
            تحديث
          </button>
        </div>

        {loading ? (
          <div className="monitor-empty-state">جاري تحميل الأجهزة...</div>
        ) : devices.length === 0 ? (
          <div className="monitor-empty-state">
            <Monitor size={30} />
            <strong>لسه مفيش أجهزة مرتبطة</strong>
            <span>أنشئ كود ربط، وبعدها اربط أول موبايل من تطبيق BeBo Monitor.</span>
          </div>
        ) : (
          <div className="monitor-device-list">
            {devices.map((device) => {
              const isActive = device.status === "active";
              return (
                <article className="monitor-device-card" key={device.id}>
                  <div className="monitor-device-icon"><Smartphone size={22} /></div>
                  <div className="monitor-device-details">
                    <strong>{device.nickname || "جهاز مشاهدة"}</strong>
                    <span className={isActive ? "monitor-device-status active" : "monitor-device-status revoked"}>
                      <i /> {isActive ? "مسموح له بالمشاهدة" : "موقوف"}
                    </span>
                    <small>آخر اتصال: {formatDate(device.last_seen_at)}</small>
                    <small>تاريخ الربط: {formatDate(device.created_at)}</small>
                  </div>
                  {isActive ? (
                    <button
                      type="button"
                      className="monitor-revoke-button"
                      onClick={() => void revokeDevice(device)}
                      disabled={revokingId !== null}
                    >
                      <Ban size={16} />
                      {revokingId === device.id ? "جاري الإيقاف..." : "إيقاف الجهاز"}
                    </button>
                  ) : (
                    <span className="monitor-revoked-label">تم إيقافه</span>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div className="monitor-security-note">
        <ShieldCheck size={18} />
        <p>أجهزة BeBo Monitor تعرض البيانات فقط. لا يمكنها فتح أو قفل الرومات أو تعديل المبيعات أو المصروفات. إيقاف الجهاز يمنع تحديث بياناته من جديد.</p>
      </div>
    </div>
  );
}
