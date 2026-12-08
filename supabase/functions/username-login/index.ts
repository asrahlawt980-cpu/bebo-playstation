import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) return json({ error: "إعدادات تسجيل الدخول غير مكتملة على الخادم." }, 500);
    const body = await req.json();
    const username = String(body.username ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    if (!/^[a-z0-9_]{3,25}$/.test(username) || !password) return json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." }, 400);
    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("id,username,full_name,role,is_active").eq("username", username).maybeSingle();
    if (profileError || !profile || !profile.is_active) return json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة، أو الحساب موقوف." }, 401);
    const { data: authUser, error: userError } = await admin.auth.admin.getUserById(profile.id);
    const email = authUser.user?.email;
    if (userError || !email) return json({ error: "تعذر التحقق من الحساب. تواصل مع المالك." }, 401);
    const loginClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: login, error: loginError } = await loginClient.auth.signInWithPassword({ email, password });
    if (loginError || !login.session) return json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." }, 401);
    return json({ session: { access_token: login.session.access_token, refresh_token: login.session.refresh_token }, profile });
  } catch {
    return json({ error: "حدث خطأ غير متوقع أثناء تسجيل الدخول." }, 500);
  }
});