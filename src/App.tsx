import { FormEvent, useEffect, useState } from "react";
import { Gamepad2, Eye, EyeOff, LockKeyhole, UserRound, Zap, LayoutDashboard, Monitor, Timer, ShoppingCart, Receipt, Wallet, Users, Menu, LogOut, Bell } from "lucide-react";
import { supabase } from "./lib/supabase";

export default function App() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [profile, setProfile] = useState<{full_name:string; role:string} | null>(null);
  const [resetMode, setResetMode] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [notice, setNotice] = useState("");
  const [activeSection, setActiveSection] = useState("الرئيسية");
  const [mobileMenu, setMobileMenu] = useState(false);

  useEffect(() => {
    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setRecoveryMode(true);
        setResetMode(false);
        setError("");
        setNotice("");
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke("quick-function", {
        body: { username: username.trim().toLowerCase(), password }
      });
      if (invokeError) throw new Error("خدمة تسجيل الدخول غير منشورة أو تعذر الاتصال بها.");
      if (data?.error) throw new Error(data.error);
      if (!data?.session?.access_token || !data?.session?.refresh_token || !data?.profile) {
        throw new Error("استجابة تسجيل الدخول غير مكتملة.");
      }
      const { error: sessionError } = await supabase.auth.setSession(data.session);
      if (sessionError) throw sessionError;
      setProfile(data.profile);
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "حدث خطأ أثناء تسجيل الدخول.");
    } finally {
      setLoading(false);
    }
  }

  async function sendResetEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: "https://bebo-playstation.vercel.app"
      });
      if (error) throw error;
      setNotice("لو البريد مسجل عندنا، هيوصلك رابط استعادة كلمة المرور. راجع الوارد والرسائل غير المرغوب فيها.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إرسال رابط الاستعادة.");
    } finally {
      setLoading(false);
    }
  }

  async function saveNewPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      await supabase.auth.signOut();
      setRecoveryMode(false);
      setNewPassword("");
      setResetEmail("");
      setNotice("تم تغيير كلمة المرور بنجاح. تقدر تسجل دخولك بكلمة المرور الجديدة.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تغيير كلمة المرور.");
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    await supabase.auth.signOut();
    setProfile(null);
    setUsername("");
    setPassword("");
  }

  if (profile) {
    const sections = [{name:"الرئيسية",icon:LayoutDashboard},{name:"الأجهزة",icon:Monitor},{name:"الجلسات",icon:Timer},{name:"المبيعات",icon:ShoppingCart},{name:"المصروفات",icon:Receipt},{name:"الخزنة والتقارير",icon:Wallet},{name:"الموظفين",icon:Users}];
    const CurrentIcon = sections.find(x=>x.name===activeSection)?.icon || LayoutDashboard;
    return <main className="dashboard" dir="rtl">
      <aside className={mobileMenu?"sidebar sidebar-open":"sidebar"}>
        <div className="side-brand"><div className="side-brand-icon"><Gamepad2/></div><div><b>BeBo <span>PlayStation</span></b><small>MANAGEMENT SYSTEM</small></div></div>
        <div className="side-caption">القائمة الرئيسية</div>
        <nav>{sections.map(item=>{const Icon=item.icon;return <button key={item.name} className={activeSection===item.name?"nav-item active":"nav-item"} onClick={()=>{setActiveSection(item.name);setMobileMenu(false);}}><Icon size={19}/>{item.name}</button>;})}</nav>
        <div className="sidebar-bottom"><div className="user-mini"><div className="avatar">{profile.full_name.slice(0,1)}</div><div><b>{profile.full_name}</b><small>{profile.role==="owner"?"المالك":profile.role==="admin"?"الأدمن":"الموظف"}</small></div></div><button className="logout-button" onClick={logout}><LogOut size={17}/> تسجيل الخروج</button></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><button className="mobile-menu" onClick={()=>setMobileMenu(!mobileMenu)}><Menu/></button><div><h1>{activeSection}</h1><p>أهلاً بيك يا {profile.full_name}، نورت BeBo PlayStation</p></div><div className="topbar-actions"><span className="live-indicator">النظام يعمل</span><Bell size={19}/></div></header>
        {activeSection==="الرئيسية"?<>
          <div className="dashboard-welcome"><div><span>لوحة التحكم</span><h2>كل شغلك في مكان واحد 🎮</h2><p>تابع الأجهزة والجلسات والمبيعات وإدارة المكان بسهولة.</p></div><Gamepad2 className="welcome-gamepad" size={72}/></div>
          <div className="section-heading"><div><h2>نظرة عامة</h2><p>ملخص أقسام النظام</p></div></div>
          <div className="stats-grid">
            <div className="stat-card"><Monitor/><span>الأجهزة</span><strong>—</strong><small>بانتظار إضافة الأجهزة</small></div>
            <div className="stat-card"><Timer/><span>الجلسات النشطة</span><strong>—</strong><small>متابعة وقت اللعب</small></div>
            <div className="stat-card"><ShoppingCart/><span>مبيعات اليوم</span><strong>—</strong><small>إجمالي المبيعات</small></div>
            <div className="stat-card"><Wallet/><span>صافي اليوم</span><strong>—</strong><small>بعد المصروفات</small></div>
          </div>
          <div className="section-heading"><div><h2>الوصول السريع</h2><p>اختار القسم اللي عايز تشتغل عليه</p></div></div>
          <div className="quick-grid">{sections.slice(1).map(item=>{const Icon=item.icon;return <button className="quick-card" key={item.name} onClick={()=>setActiveSection(item.name)}><Icon size={23}/><b>{item.name}</b><small>فتح القسم ←</small></button>;})}</div>
        </>:<div className="coming-panel"><CurrentIcon size={38}/><h2>قسم {activeSection}</h2><p>هنبدأ تجهيز وظائف القسم وربطه بقاعدة البيانات في الخطوة التالية.</p><button onClick={()=>setActiveSection("الرئيسية")}>الرجوع للرئيسية</button></div>}
        <footer className="dashboard-footer">BeBo PlayStation © 2026 <span>نسخة الإدارة</span></footer>
      </section>
    </main>;
  }

  return (
    <main className="login-page">
      <div className="glow glow-one" /><div className="glow glow-two" />
      <section className="login-card">
        <div className="brand-icon"><Gamepad2 size={38}/><span className="brand-zap"><Zap size={15} fill="currentColor"/></span></div>
        <div className="brand-name">BeBo <span>PlayStation</span></div>
        <div className="brand-subtitle">MANAGEMENT SYSTEM</div>
        <div className="welcome">
          <h1>{recoveryMode ? "تعيين كلمة مرور جديدة" : resetMode ? "استعادة كلمة المرور" : "أهلاً بيك من جديد"}</h1>
          <p>{recoveryMode ? "اكتب كلمة المرور الجديدة لحسابك" : resetMode ? "اكتب البريد الإلكتروني المرتبط بحسابك" : "سجّل دخولك لإدارة المكان"}</p>
        </div>

        {recoveryMode ? (
          <form onSubmit={saveNewPassword}>
            <label htmlFor="new-password">كلمة المرور الجديدة</label>
            <div className="input-wrap"><LockKeyhole size={19}/><input id="new-password" type="password" autoComplete="new-password" minLength={6} value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="اكتب كلمة مرور جديدة" required/></div>
            <button className="login-button" type="submit" disabled={loading}>{loading ? "جاري الحفظ..." : "حفظ كلمة المرور"}</button>
          </form>
        ) : resetMode ? (
          <form onSubmit={sendResetEmail}>
            <label htmlFor="reset-email">البريد الإلكتروني</label>
            <div className="input-wrap"><UserRound size={19}/><input id="reset-email" type="email" autoComplete="email" value={resetEmail} onChange={e=>setResetEmail(e.target.value)} placeholder="اكتب بريدك الإلكتروني" required/></div>
            {error && <div className="error-message" role="alert">{error}</div>}
            {notice && <div className="success-message" role="status">{notice}</div>}
            <button className="login-button" type="submit" disabled={loading}>{loading ? "جاري الإرسال..." : "إرسال رابط الاستعادة"}</button>
            <button className="text-button" type="button" onClick={()=>{setResetMode(false);setError("");setNotice("");}}>رجوع لتسجيل الدخول</button>
          </form>
        ) : (
          <form onSubmit={handleLogin}>
            <label htmlFor="username">اسم المستخدم</label>
            <div className="input-wrap"><UserRound size={19}/><input id="username" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} placeholder="اكتب اسم المستخدم" required/></div>
            <label htmlFor="password">كلمة المرور</label>
            <div className="input-wrap"><LockKeyhole size={19}/><input id="password" autoComplete="current-password" type={showPassword?"text":"password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder="اكتب كلمة المرور" required/><button type="button" className="eye" aria-label="إظهار كلمة المرور" onClick={()=>setShowPassword(!showPassword)}>{showPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></div>
            {error && <div className="error-message" role="alert">{error}</div>}
            {notice && <div className="success-message" role="status">{notice}</div>}
            <button className="login-button" type="submit" disabled={loading}>{loading?"جاري تسجيل الدخول...":"تسجيل الدخول"} <span>←</span></button>
            <button className="text-button" type="button" onClick={()=>{setResetMode(true);setError("");setNotice("");}}>نسيت كلمة المرور؟</button>
          </form>
        )}
        {!resetMode && !recoveryMode && <div className="secure-note"><LockKeyhole size={14}/> دخول آمن باسم المستخدم وكلمة المرور</div>}
      </section>
      <footer>BeBo PlayStation © 2026</footer>
    </main>
  );
}
