import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) return reply({ error: "إعدادات الخادم غير مكتملة." }, 500);

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) return reply({ error: "يلزم تسجيل الدخول أولاً." }, 401);

    const authClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: userResult, error: authError } = await authClient.auth.getUser(token);
    if (authError || !userResult.user) return reply({ error: "جلسة الدخول غير صالحة. سجل الدخول مرة أخرى." }, 401);

    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: caller, error: callerError } = await admin.from("profiles")
      .select("id, role, is_active").eq("id", userResult.user.id).maybeSingle();
    if (callerError || !caller || caller.role !== "owner" || !caller.is_active) {
      return reply({ error: "إدارة الموظفين متاحة للمالك فقط." }, 403);
    }

    const body = await req.json();
    const action = String(body.action || "");

    if (action === "clear_all_employees") {
      // Remove non-owner profile rows first so stale usernames cannot block new accounts.
      const { data: oldEmployees, error: listError } = await admin.from("profiles")
        .select("id").neq("role", "owner");
      if (listError) return reply({ error: "تعذر قراءة حسابات الموظفين قبل المسح.", details: listError.message }, 500);

      const ids = (oldEmployees || []).map((employee: { id: string }) => employee.id);
      if (ids.length === 0) {
        return reply({ success: true, deletedProfiles: 0, deletedAuthUsers: 0, authCleanupFailures: [], message: "لا توجد سجلات موظفين قديمة." });
      }

      const { data: removedProfiles, error: profileDeleteError } = await admin.from("profiles")
        .delete().neq("role", "owner").select("id");
      if (profileDeleteError) {
        console.error("employee profile cleanup error:", profileDeleteError);
        return reply({ error: "تعذر حذف سجلات الموظفين من قاعدة البيانات.", details: profileDeleteError.message, code: profileDeleteError.code }, 500);
      }

      let deletedAuthUsers = 0;
      const authCleanupFailures: string[] = [];
      for (const employee of ids) {
        const { error: deleteError } = await admin.auth.admin.deleteUser(employee);
        if (deleteError) {
          console.error("employee auth cleanup error:", employee, deleteError);
          authCleanupFailures.push(employee + ": " + deleteError.message);
        } else {
          deletedAuthUsers++;
        }
      }

      return reply({
        success: true,
        deletedProfiles: (removedProfiles || []).length,
        deletedAuthUsers,
        authCleanupFailures,
        message: "تم حذف سجلات الموظفين القديمة. حساب المالك محفوظ."
      });
    }

    if (action === "list") {
      const { data, error } = await admin.from("profiles")
        .select("id, full_name, username, role, is_active, created_at")
        .neq("role", "owner").order("created_at", { ascending: false });
      if (error) return reply({ error: "تعذر تحميل الموظفين." }, 500);
      return reply({ employees: data || [] });
    }

    if (action === "create") {
      const full_name = String(body.full_name || "").trim();
      const username = String(body.username || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!full_name || !/^[a-z0-9_]{3,25}$/.test(username) || password.length < 6) {
        return reply({ error: "اكتب الاسم، واسم مستخدم من 3 إلى 25 حرفًا إنجليزيًا أو رقمًا أو _، وكلمة مرور 6 أحرف على الأقل." }, 400);
      }
      const email = username + "@bebo.local";
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name, username }
      });
      if (createError || !created.user) { console.error("employee create auth error:", createError); return reply({ error: createError?.message?.includes("already") ? "اسم المستخدم مستخدم بالفعل." : "تعذر إنشاء حساب الموظف.", details: createError?.message || "Auth user was not returned" }, 400); }

      // Some projects have an auth.users trigger that creates the profile automatically.
      // Reuse that row when it belongs to the user just created instead of inserting a duplicate username.
      const { data: existingProfile, error: existingProfileError } = await admin.from("profiles")
        .select("id, full_name, username, role, is_active, created_at")
        .eq("username", username).maybeSingle();

      if (existingProfileError) {
        console.error("employee create profile lookup error:", existingProfileError);
        await admin.auth.admin.deleteUser(created.user.id);
        return reply({ error: "تعذر التحقق من سجل الموظف.", details: existingProfileError.message, code: existingProfileError.code }, 500);
      }

      let profile = existingProfile;
      let profileError: any = null;

      if (existingProfile && existingProfile.id === created.user.id) {
        const result = await admin.from("profiles")
          .update({ full_name, username, role: "employee", is_active: true })
          .eq("id", created.user.id)
          .select("id, full_name, username, role, is_active, created_at").single();
        profile = result.data;
        profileError = result.error;
      } else if (existingProfile) {
        await admin.auth.admin.deleteUser(created.user.id);
        return reply({
          error: "اسم المستخدم مستخدم بالفعل.",
          details: "يوجد سجل بهذا الاسم في profiles بالفعل.",
          code: "23505"
        }, 400);
      } else {
        const result = await admin.from("profiles").insert({
          id: created.user.id, full_name, username, role: "employee", is_active: true
        }).select("id, full_name, username, role, is_active, created_at").single();
        profile = result.data;
        profileError = result.error;
      }

      if (profileError || !profile) {
        console.error("employee create profile save error:", { message: profileError?.message, code: profileError?.code, details: profileError?.details, hint: profileError?.hint });
        await admin.auth.admin.deleteUser(created.user.id);
        return reply({ error: profileError?.code === "23505" ? "اسم المستخدم مستخدم بالفعل." : "تعذر حفظ بيانات الموظف.", details: profileError?.message || "Profile row was not returned", code: profileError?.code || null }, 400);
      }
      return reply({ employee: profile });
    }

    if (action === "update") {
      const id = String(body.id || "");
      const full_name = String(body.full_name || "").trim();
      const username = String(body.username || "").trim().toLowerCase();
      const password = String(body.password || "");
      const is_active = body.is_active;
      if (!id || !full_name || !/^[a-z0-9_]{3,25}$/.test(username) ||
          typeof is_active !== "boolean" || (password && password.length < 6)) {
        return reply({ error: "راجع الاسم واسم المستخدم وحالة الحساب. كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف." }, 400);
      }

      const { data: target, error: targetError } = await admin.from("profiles")
        .select("id, role").eq("id", id).maybeSingle();
      if (targetError || !target || target.role === "owner") return reply({ error: "الموظف غير موجود أو لا يمكن تعديل هذا الحساب." }, 404);

      const { data: authTarget, error: authTargetError } = await admin.auth.admin.getUserById(id);
      if (authTargetError || !authTarget.user) return reply({ error: "تعذر العثور على حساب تسجيل الدخول." }, 404);

      const updates: Record<string, unknown> = {
        email: username + "@bebo.local",
        user_metadata: { ...(authTarget.user.user_metadata || {}), full_name, username },
      };
      if (password) updates.password = password;
      const { error: authUpdateError } = await admin.auth.admin.updateUserById(id, updates);
      if (authUpdateError) return reply({ error: authUpdateError.message }, 400);

      const { data: profile, error: profileUpdateError } = await admin.from("profiles")
        .update({ full_name, username, is_active })
        .eq("id", id)
        .select("id, full_name, username, role, is_active, created_at").single();
      if (profileUpdateError || !profile) return reply({ error: profileUpdateError?.code === "23505" ? "اسم المستخدم مستخدم بالفعل." : "تعذر تحديث بيانات الموظف." }, 400);
      return reply({ employee: profile });
    }

    return reply({ error: "طلب غير معروف." }, 400);
  } catch (err) {
    console.error("employee-management unexpected error:", err);
    return reply({ error: "حدث خطأ غير متوقع أثناء إدارة الموظفين.", details: err instanceof Error ? err.message : String(err) }, 500);
  }
});