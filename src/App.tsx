import { FormEvent, useState } from "react";
import { Gamepad2, Eye, EyeOff, LockKeyhole, UserRound, Zap } from "lucide-react";
import { supabase } from "./lib/supabase";

export default function App() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [profile, setProfile] = useState<{full_name:string; role:string} | null>(null);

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

  async function logout() {
    await supabase.auth.signOut();
    setProfile(null);
    setUsername("");
    setPassword("");
  }

  if (profile) return (
    <main className="login-page">
      <section className="login-card">
        <div className="brand-icon"><Gamepad2 size={38}/><span className="brand-zap"><Zap size={15}/></span></div>
        <div className="brand-name">BeBo <span>PlayStation</span></div>
        <div className="welcome"><h1>أهلاً {profile.full_name}</h1><p>تم تسجيل الدخول بنجاح</p></div>
        <div className="secure-note">صلاحية الحساب: {profile.role === "owner" ? "المالك" : profile.role === "admin" ? "الأدمن" : "الموظف"}</div>
        <button className="login-button" onClick={logout}>تسجيل الخروج</button>
        <p className="secure-note">لوحة التحكم والأقسام هتتضاف في المرحلة التالية</p>
      </section>
    </main>
  );

  return (
    <main className="login-page">
      <div className="glow glow-one" /><div className="glow glow-two" />
      <section className="login-card">
        <div className="brand-icon"><Gamepad2 size={38}/><span className="brand-zap"><Zap size={15} fill="currentColor"/></span></div>
        <div className="brand-name">BeBo <span>PlayStation</span></div>
        <div className="brand-subtitle">MANAGEMENT SYSTEM</div>
        <div className="welcome"><h1>أهلاً بيك من جديد</h1><p>سجّل دخولك لإدارة المكان</p></div>
        <form onSubmit={handleLogin}>
          <label htmlFor="username">اسم المستخدم</label>
          <div className="input-wrap"><UserRound size={19}/><input id="username" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} placeholder="اكتب اسم المستخدم" required/></div>
          <label htmlFor="password">كلمة المرور</label>
          <div className="input-wrap"><LockKeyhole size={19}/><input id="password" autoComplete="current-password" type={showPassword?"text":"password"} value={password} onChange={e=>setPassword(e.target.value)} placeholder="اكتب كلمة المرور" required/><button type="button" className="eye" aria-label="إظهار كلمة المرور" onClick={()=>setShowPassword(!showPassword)}>{showPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></div>
          {error && <div className="error-message" role="alert">{error}</div>}
          <button className="login-button" type="submit" disabled={loading}>{loading?"جاري تسجيل الدخول...":"تسجيل الدخول"} <span>←</span></button>
        </form>
        <div className="secure-note"><LockKeyhole size={14}/> دخول آمن باسم المستخدم وكلمة المرور</div>
      </section>
      <footer>BeBo PlayStation © 2026</footer>
    </main>
  );
}