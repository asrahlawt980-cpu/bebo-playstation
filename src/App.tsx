
import { useState } from "react";
import { Gamepad2, Eye, EyeOff, LockKeyhole, UserRound, Zap } from "lucide-react";

export default function App() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    alert("هنربط تسجيل الدخول بقاعدة البيانات في الخطوة القادمة");
  }

  return (
    <main className="login-page">
      <div className="glow glow-one" />
      <div className="glow glow-two" />

      <section className="login-card">
        <div className="brand-icon">
          <Gamepad2 size={38} />
          <span className="brand-zap"><Zap size={15} fill="currentColor" /></span>
        </div>

        <div className="brand-name">BeBo <span>PlayStation</span></div>
        <div className="brand-subtitle">MANAGEMENT SYSTEM</div>

        <div className="welcome">
          <h1>أهلاً بيك من جديد</h1>
          <p>سجّل دخولك لإدارة المكان</p>
        </div>

        <form onSubmit={handleLogin}>
          <label>اسم المستخدم</label>
          <div className="input-wrap">
            <UserRound size={19} />
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="اكتب اسم المستخدم"
              required
            />
          </div>

          <label>كلمة المرور</label>
          <div className="input-wrap">
            <LockKeyhole size={19} />
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="اكتب كلمة المرور"
              required
            />
            <button type="button" className="eye" onClick={() => setShowPassword(!showPassword)}>
              {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
            </button>
          </div>

          <button className="login-button" type="submit">
            تسجيل الدخول <span>←</span>
          </button>
        </form>

        <div className="secure-note">
          <LockKeyhole size={14} />
          نظام دخول آمن ومخصص لفريق BeBo
        </div>
      </section>

      <footer>BeBo PlayStation © 2026</footer>
    </main>
  );
}
