import { FormEvent, useEffect, useRef, useState } from "react";
import { Gamepad2, Eye, EyeOff, LockKeyhole, UserRound, Zap, LayoutDashboard, Monitor, Timer, ShoppingCart, Receipt, Wallet, Users, Menu, LogOut, Bell, Palette, Download, ShieldCheck } from "lucide-react";
import { supabase } from "./lib/supabase";
import CashierShiftPanel from "./CashierShiftPanel";
import { initializeDesktopOfflineStore, isTauriDesktop, readLocalTableSnapshot, saveLocalTableSnapshot, queueLocalChangeWithSnapshot, queueLocalChangesWithSnapshots, newLocalUUID, syncPendingLocalChanges, countPendingLocalChanges, upsertLocalCacheRows, applyLocalChangeToSnapshot, hasPendingLocalChange, clearLegacyTrialSnapshotsForRelease } from "./lib/desktopOffline";

function cairoMonth(value: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit"
  }).format(new Date(value));
}

function cairoDayRange(day: string) {
  const noonUtc = new Date(day + "T12:00:00Z");
  const offsetLabel = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", timeZoneName: "shortOffset" }).formatToParts(noonUtc).find(part => part.type === "timeZoneName")?.value || "GMT+2";
  const match = offsetLabel.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  const offset = match ? `${match[1]}${match[2].padStart(2,"0")}:${(match[3] || "00").padStart(2,"0")}` : "+02:00";
  const [year, month, date] = day.split("-").map(Number);
  const nextDay = new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0,10);
  return { start: new Date(`${day}T00:00:00${offset}`).toISOString(), end: new Date(`${nextDay}T00:00:00${offset}`).toISOString() };
}

export default function App() {
  const [username, setUsername] = useState("");
  const [savedUsernames, setSavedUsernames] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("bebo_saved_usernames") || "[]");
      return Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string").slice(0, 12) : [];
    } catch { return []; }
  });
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
  const [loginFeedback, setLoginFeedback] = useState<"idle"|"error"|"success">("idle");
  const [loginIntroStage, setLoginIntroStage] = useState<"wake"|"brand"|"exit"|"off">("wake");
  const [activeSection, setActiveSection] = useState(() => { try { const saved = localStorage.getItem("bebo_active_section"); return saved || "الرئيسية"; } catch { return "الرئيسية"; } });
  const [dashboardStats, setDashboardStats] = useState({devices:0,activeSessions:0,sales:0,net:0});
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState("");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [colorTheme, setColorTheme] = useState<"midnight"|"classic">(() => {
    try { return localStorage.getItem("bebo_color_theme") === "classic" ? "classic" : "midnight"; }
    catch { return "midnight"; }
  });
  useEffect(() => {
    document.documentElement.dataset.beboTheme = colorTheme;
    try { localStorage.setItem("bebo_color_theme", colorTheme); } catch {}
  }, [colorTheme]);

  // Login-only startup animation. The authenticated dashboard is not affected.
  useEffect(() => {
    if (profile) { setLoginIntroStage("off"); return; }
    setLoginIntroStage("wake");
    const brandTimer = window.setTimeout(() => setLoginIntroStage("brand"), 520);
    const exitTimer = window.setTimeout(() => setLoginIntroStage("exit"), 1750);
    const offTimer = window.setTimeout(() => setLoginIntroStage("off"), 2350);
    return () => {
      window.clearTimeout(brandTimer);
      window.clearTimeout(exitTimer);
      window.clearTimeout(offTimer);
    };
  }, [profile]);
  const [devices, setDevices] = useState<{id:string;name:string;hourly_rate:number;status:string;session_started_at?:string|null;session_mode?:string|null;session_end_at?:string|null}[]>([]);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [deviceError, setDeviceError] = useState("");
  const [deviceOfflineReadOnly, setDeviceOfflineReadOnly] = useState(false);
  const [savingDevice, setSavingDevice] = useState<string | null>(null);
  const [devicePrices, setDevicePrices] = useState<Record<string,string>>({});
  const [deviceAddModalOpen, setDeviceAddModalOpen] = useState(false);
  const [newDeviceName, setNewDeviceName] = useState("");
  const [newDeviceRate, setNewDeviceRate] = useState("80");
  const [addingDevice, setAddingDevice] = useState(false);
  const [sessionMode, setSessionMode] = useState<Record<string,"open"|"timed">>({});
  const [sessionMinutes, setSessionMinutes] = useState<Record<string,string>>({});
  const [sessionConvertMinutes, setSessionConvertMinutes] = useState<Record<string,string>>({});
  const [durationModalDeviceId, setDurationModalDeviceId] = useState<string | null>(null);
  const [durationChoice, setDurationChoice] = useState(60);
  const [clockNow, setClockNow] = useState(Date.now());
  const [dismissedExpiryAlerts, setDismissedExpiryAlerts] = useState<Record<string,boolean>>({});
  const [menuItems, setMenuItems] = useState<{id:string;category_ar:string;name_ar:string;price:number;is_active:boolean}[]>([]);
  const [activeSessions, setActiveSessions] = useState<Record<string,any>>({});
  const [sessionOrders, setSessionOrders] = useState<Record<string,any[]>>({});
  const [drinkModalDeviceId, setDrinkModalDeviceId] = useState<string | null>(null);
  const [drinkDrafts, setDrinkDrafts] = useState<Record<string,{itemId:string;quantity:number}[]>>({});
  const [drinkReviewOpen, setDrinkReviewOpen] = useState(false);
  const [drinkSaving, setDrinkSaving] = useState(false);
  const [drinkAccounts, setDrinkAccounts] = useState<Record<string,any|null>>({mohamed:null,external:null});
  const [drinkAccountOrders, setDrinkAccountOrders] = useState<Record<string,any[]>>({mohamed:[],external:[]});
  const [closedDrinkAccounts, setClosedDrinkAccounts] = useState<any[]>([]);
  const [closedDrinkAccountOrders, setClosedDrinkAccountOrders] = useState<Record<string,any[]>>({});
  const [drinkAccountsHistoryMonth, setDrinkAccountsHistoryMonth] = useState("");
  const [drinkAccountsHistoryLoading, setDrinkAccountsHistoryLoading] = useState(false);
  const [drinkAccountsHistoryError, setDrinkAccountsHistoryError] = useState("");
  const [drinkAccountModalType, setDrinkAccountModalType] = useState<"mohamed"|"external"|null>(null);
  const [drinkAccountDrafts, setDrinkAccountDrafts] = useState<Record<string,{itemId:string;quantity:number}[]>>({mohamed:[],external:[]});
  const [drinkAccountReviewOpen, setDrinkAccountReviewOpen] = useState(false);
  const [drinkAccountError, setDrinkAccountError] = useState("");
  const [drinkAccountNotice, setDrinkAccountNotice] = useState("");
  const [drinkAccountSaving, setDrinkAccountSaving] = useState(false);
  const [drinkAccountClosingReview, setDrinkAccountClosingReview] = useState<"mohamed"|"external"|null>(null);
  const [manualAdditionTarget, setManualAdditionTarget] = useState<{kind:"device";id:string}|{kind:"account";type:"mohamed"|"external"}|null>(null);
  const [manualAdditionName, setManualAdditionName] = useState("");
  const [manualAdditionPrice, setManualAdditionPrice] = useState("");
  const [manualAdditionQuantity, setManualAdditionQuantity] = useState(1);
  const [manualAdditionSaving, setManualAdditionSaving] = useState(false);
  const [menuPrices, setMenuPrices] = useState<Record<string,string>>({});
  const [newDrinkName, setNewDrinkName] = useState("");
  const [newDrinkPrice, setNewDrinkPrice] = useState("");
  const [newDrinkCategory, setNewDrinkCategory] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [menuAddModalOpen, setMenuAddModalOpen] = useState(false);
  const [fridgeAddModalOpen, setFridgeAddModalOpen] = useState(false);
  const [addingDrink, setAddingDrink] = useState(false);
  const [closedInvoice, setClosedInvoice] = useState<any|null>(null);
  const [pendingInvoice, setPendingInvoice] = useState<any|null>(null);
  const [invoiceDiscount, setInvoiceDiscount] = useState("0");
  const [invoiceDiscountReason, setInvoiceDiscountReason] = useState("");
  const [invoiceSaving, setInvoiceSaving] = useState(false);
  const [archivedSessions, setArchivedSessions] = useState<any[]>([]);
  const [archivedOrders, setArchivedOrders] = useState<Record<string,any[]>>({});
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  const [archiveMonth, setArchiveMonth] = useState("");
  const [archiveDeviceSearch, setArchiveDeviceSearch] = useState("");
  const [sales, setSales] = useState<any[]>([]);
  const [salesMonth, setSalesMonth] = useState("");
  const [salesView, setSalesView] = useState<"history"|"new">("history");
  const [ledgerEdit, setLedgerEdit] = useState<{
    kind:"sale"|"expense"; id:string; title:string; category:string;
    quantity:string; unitPrice:string; amount:string;
    paymentMethod:"cash"|"card"|"instapay"; notes:string;
  }|null>(null);
  const [ledgerEditSaving, setLedgerEditSaving] = useState(false);
  const [saleProducts, setSaleProducts] = useState<any[]>([]);
  const [saleProductId, setSaleProductId] = useState("__manual__");
  const [saleManualName, setSaleManualName] = useState("");
  const [saleManualAmount, setSaleManualAmount] = useState("");
  const [saleQuantity, setSaleQuantity] = useState("1");
  const [salePaymentMethod, setSalePaymentMethod] = useState<"cash"|"card"|"instapay">("cash");
  const [saleNotes, setSaleNotes] = useState("");
  const [salesLoading, setSalesLoading] = useState(false);
  const [saleSaving, setSaleSaving] = useState(false);
  const [salesError, setSalesError] = useState("");
  const [expenses, setExpenses] = useState<any[]>([]);
  const [expensesMonth, setExpensesMonth] = useState("");
  const [expensesView, setExpensesView] = useState<"history"|"new">("history");
  const [expenseTitle, setExpenseTitle] = useState("");
  const [expenseCategory, setExpenseCategory] = useState("مشتريات");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expensePaymentMethod, setExpensePaymentMethod] = useState<"cash"|"card"|"instapay">("cash");
  const [expenseNotes, setExpenseNotes] = useState("");
  const [expensesLoading, setExpensesLoading] = useState(false);
  const [expenseSaving, setExpenseSaving] = useState(false);
  const [expensesError, setExpensesError] = useState("");
  const [cashReportDate, setCashReportDate] = useState(new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()));
  const [cashReportSessions, setCashReportSessions] = useState<any[]>([]);
  const [cashReportSales, setCashReportSales] = useState<any[]>([]);
  const [cashReportExpenses, setCashReportExpenses] = useState<any[]>([]);
  const [cashReportLoading, setCashReportLoading] = useState(false);
  const [cashReportError, setCashReportError] = useState("");
  const [fridgeItems, setFridgeItems] = useState<any[]>([]);
  const [fridgeProducts, setFridgeProducts] = useState<any[]>([]);
  const [fridgeMenuItems, setFridgeMenuItems] = useState<any[]>([]);
  const [fridgeMovements, setFridgeMovements] = useState<any[]>([]);
  const [fridgeStocktakeItems, setFridgeStocktakeItems] = useState<any[]>([]);
  const [fridgeMonth, setFridgeMonth] = useState(new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit"}).format(new Date()));
  const [fridgeNewName, setFridgeNewName] = useState("");
  const [fridgeNewOpeningQuantity, setFridgeNewOpeningQuantity] = useState("0");
  const [fridgeNewPrice, setFridgeNewPrice] = useState("");
  const [fridgeNewCategory, setFridgeNewCategory] = useState("");
  const [fridgeNewProductId, setFridgeNewProductId] = useState("");
  const [fridgeNewMenuId, setFridgeNewMenuId] = useState("");
  const [fridgeMovementItemId, setFridgeMovementItemId] = useState("");
  const [fridgeMovementQuantity, setFridgeMovementQuantity] = useState("1");
  const [fridgeActualCounts, setFridgeActualCounts] = useState<Record<string,string>>({});
  const [fridgeLoading, setFridgeLoading] = useState(false);
  const [fridgeSaving, setFridgeSaving] = useState(false);
  const [fridgeError, setFridgeError] = useState("");
  const [employees, setEmployees] = useState<any[]>([]);
  const [employeeLoading, setEmployeeLoading] = useState(false);
  const [employeeSaving, setEmployeeSaving] = useState(false);
  const [employeeError, setEmployeeError] = useState("");
  const [employeeNotice, setEmployeeNotice] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [employeeUsername, setEmployeeUsername] = useState("");
  const [employeePassword, setEmployeePassword] = useState("");
  const [editingEmployee, setEditingEmployee] = useState<any | null>(null);
  const employeeFormRef = useRef<HTMLFormElement | null>(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupProgress, setBackupProgress] = useState("");
  const [backupError, setBackupError] = useState("");
  const [backupNotice, setBackupNotice] = useState("");
  const [desktopStorageStatus, setDesktopStorageStatus] = useState<"browser"|"loading"|"ready"|"error">("browser");
  const [desktopSyncPending, setDesktopSyncPending] = useState(0);
  const [desktopSyncError, setDesktopSyncError] = useState("");
  const [desktopCloudUnavailable, setDesktopCloudUnavailable] = useState(false);
  const isDesktopApp = desktopStorageStatus !== "browser";
  const isOwner = profile?.role === "owner";
  const isAdmin = profile?.role === "owner" || profile?.role === "admin";

  function isDesktopConnectivityError(error: any): boolean {
    if (!isTauriDesktop()) return false;
    const message = String(error?.message || error || "").toLowerCase();
    return error?.name === "TypeError" ||
      /failed to fetch|networkerror|network request failed|fetch failed|err_internet_disconnected|err_network_changed|load failed|connection reset|connection refused|timed out/.test(message);
  }

  async function getDesktopActorUserId(): Promise<string | null> {
    try {
      const { data } = await supabase.auth.getSession();
      const authenticatedId = data.session?.user?.id;
      if (authenticatedId) return authenticatedId;
    } catch (error) {
      if (isDesktopConnectivityError(error)) setDesktopCloudUnavailable(true);
    }
    if (isDesktopNetworkOffline()) {
      const cachedId = localStorage.getItem("bebo_actor_user_id");
      const checkedAt = Number(localStorage.getItem("bebo_profile_checked_at") || 0);
      const hasVerifiedOfflineLease = cachedId && checkedAt > 0 &&
        Date.now()-checkedAt <= 12*60*60*1000 &&
        Boolean(localStorage.getItem("bebo_profile"));
      if (hasVerifiedOfflineLease) return cachedId;
    }
    return null;
  }

  function isDesktopNetworkOffline(): boolean {
    return isTauriDesktop() && desktopStorageStatus === "ready" &&
      ((typeof navigator !== "undefined" && navigator.onLine === false) || desktopCloudUnavailable);
  }

  async function shouldQueueDesktopChange(table:string,recordId:string,referenceField="id"):Promise<boolean>{
    if(isDesktopNetworkOffline())return true;
    if(!isTauriDesktop())return false;
    return await hasPendingLocalChange(table,recordId,referenceField);
  }

  async function queueDesktopOfflineChange(
    table: string,
    operation: "insert"|"update"|"delete"|"upsert",
    payload: Record<string, unknown>,
    additionalSnapshots: Array<{table:string;operation:"insert"|"update"|"delete"|"upsert";payload:Record<string,unknown>}> = [],
    idempotencyKey: string = newLocalUUID()
  ) {
    if (!isTauriDesktop() || desktopStorageStatus !== "ready") {
      throw new Error("التخزين المحلي غير جاهز.");
    }
    const actorUserId = await getDesktopActorUserId();
    if (!actorUserId) throw new Error("جلسة الدخول غير متاحة محليًا. اتصل بالإنترنت وسجّل الدخول مرة أخرى.");
    return await queueLocalChangeWithSnapshot({
      table, operation, payload, actorUserId,
      idempotencyKey,
      additionalSnapshots
    });
  }

  async function queueDesktopOfflineBatch(changes: Array<{
    table:string;
    operation:"insert"|"update"|"delete"|"upsert";
    payload:Record<string,unknown>;
    additionalSnapshots?:Array<{table:string;operation:"insert"|"update"|"delete"|"upsert";payload:Record<string,unknown>}>;
    idempotencyKey?:string;
  }>) {
    if (!isTauriDesktop() || desktopStorageStatus !== "ready") throw new Error("التخزين المحلي غير جاهز.");
    const actorUserId = await getDesktopActorUserId();
    if (!actorUserId) throw new Error("جلسة الدخول غير متاحة محليًا.");
    return await queueLocalChangesWithSnapshots(changes.map(change=>({
      ...change,actorUserId,idempotencyKey:change.idempotencyKey||newLocalUUID()
    })));
  }

  async function buildFridgeMovementSnapshots(input:{
    matchBy:"product_id"|"menu_item_id";
    matchId:string|null;
    movementType:string;
    quantity:number;
    sourceTable:string;
    sourceId:string;
    createdBy:string|null|undefined;
    createdAt:string;
  }):Promise<Array<{table:string;operation:"insert";payload:Record<string,unknown>}>>{
    if(!isTauriDesktop()||!input.matchId||!Number.isFinite(input.quantity)||input.quantity<=0)return [];
    const items=await readLocalTableSnapshot<any>("fridge_inventory_items");
    // Match the database triggers, which link a sale/order to the first
    // active fridge item for its product or menu item.
    const item=items.find(row=>row.is_active!==false&&row[input.matchBy]===input.matchId);
    return item?[{
      table:"fridge_stock_movements" as const,
      operation:"insert" as const,
      payload:{
        id:newLocalUUID(),item_id:item.id,movement_type:input.movementType,
        quantity:input.quantity,period_month:cairoMonth(input.createdAt)+"-01",
        source_table:input.sourceTable,source_id:input.sourceId,
        created_by:input.createdBy||null,created_at:input.createdAt
      }
    }]:[];
  }

  function ensureDeviceOnlineForWrite(): boolean {
    if (!deviceOfflineReadOnly) return true;
    setDeviceError("أنت تعمل على آخر نسخة محفوظة محليًا للقراءة فقط. لا يمكن تعديل الأجهزة أو الجلسات حتى يعود الاتصال وتُحدّث البيانات.");
    return false;
  }

  useEffect(() => {
    if (!profile) return;
    const allowedSections = ["الرئيسية","الأجهزة","منيو بيبو","الجلسات","سجل حسابات المشروبات","المبيعات","جرد التلاجة","المصروفات","الخزنة والتقارير", ...(profile.role === "owner" ? ["الموظفين","النسخ الاحتياطي"] : [])];
    if (!allowedSections.includes(activeSection)) setActiveSection("الرئيسية");
    else localStorage.setItem("bebo_active_section", activeSection);
  }, [profile, activeSection]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    let alive = true;
    setDesktopStorageStatus("loading");
    initializeDesktopOfflineStore()
      .then(() => { if (alive) setDesktopStorageStatus("ready"); })
      .catch(() => { if (alive) setDesktopStorageStatus("error"); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!isTauriDesktop() || desktopStorageStatus !== "ready") return;
    let alive = true;
    let running = false;

    const refreshPendingCount = async () => {
      try {
        const total = await countPendingLocalChanges();
        if (alive) setDesktopSyncPending(total);
      } catch { /* Keep local storage status separate from sync status. */ }
    };

    const synchronize = async () => {
      if (running || !navigator.onLine) {
        await refreshPendingCount();
        return;
      }
      running = true;
      try {
        // navigator.onLine only means the local network adapter is connected.
        // Probe Supabase itself so a restored connection clears offline mode
        // even when no queued records are waiting to synchronize.
        const connectivity = await supabase.from("devices").select("id").limit(1);
        if (connectivity.error && isDesktopConnectivityError(connectivity.error)) {
          if (alive) {
            setDesktopCloudUnavailable(true);
            setDesktopSyncError("الاتصال بالسحابة غير متاح حاليًا.");
          }
          await refreshPendingCount();
          return;
        }
        if (!connectivity.error && alive) setDesktopCloudUnavailable(false);
        const { data } = await supabase.auth.getSession();
        const actorId = data.session?.user?.id;
        if (!actorId) {
          await refreshPendingCount();
          return;
        }
        const summary = await syncPendingLocalChanges(supabase as any, actorId, 25);
        if (summary.pending === 0) {
          try { await clearLegacyTrialSnapshotsForRelease(); }
          catch (cleanupError) { console.warn("BeBo release cache cleanup deferred", cleanupError); }
        }
        if (alive) {
          setDesktopSyncPending(summary.pending);
          setDesktopSyncError(summary.lastError || "");
          if (summary.lastError && isDesktopConnectivityError({message:summary.lastError})) {
            setDesktopCloudUnavailable(true);
          } else if (summary.processed > 0) {
            setDesktopCloudUnavailable(false);
          }
        }
      } catch (syncError) {
        if (alive) {
          setDesktopSyncError(syncError instanceof Error ? syncError.message : "تعذر تشغيل المزامنة.");
          if (isDesktopConnectivityError(syncError)) setDesktopCloudUnavailable(true);
        }
        await refreshPendingCount();
      } finally {
        running = false;
      }
    };

    refreshPendingCount();
    synchronize();
    const timer = window.setInterval(synchronize, 7000);
    window.addEventListener("online", synchronize);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("online", synchronize);
    };
  }, [desktopStorageStatus, profile]);

  useEffect(() => {
    let alive = true;
    async function restoreLogin() {
      let restoredSession: any = null;
      try {
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        restoredSession = session;
        if (!alive) return;
        if (sessionError) throw sessionError;
        if (!session) {
          localStorage.removeItem("bebo_profile");
          localStorage.removeItem("bebo_profile_checked_at");
          localStorage.removeItem("bebo_actor_user_id");
          setProfile(null);
          return;
        }
        const { data, error: profileError } = await supabase.from("profiles")
          .select("full_name,role,is_active").eq("id", session.user.id).maybeSingle();
        if (profileError) throw profileError;
        if (!data || data.is_active !== true) {
          await supabase.auth.signOut();
          localStorage.removeItem("bebo_profile");
          localStorage.removeItem("bebo_profile_checked_at");
          localStorage.removeItem("bebo_actor_user_id");
          if (alive) {
            setProfile(null);
            setError(data ? "الحساب موقوف. تواصل مع الإدارة لتفعيله." : "الحساب غير موجود. سجّل الدخول مرة أخرى.");
          }
          return;
        }
        if (alive) {
          const safeProfile = { full_name: data.full_name, role: data.role };
          setProfile(safeProfile);
          localStorage.setItem("bebo_profile", JSON.stringify(safeProfile));
          localStorage.setItem("bebo_profile_checked_at", String(Date.now()));
          localStorage.setItem("bebo_actor_user_id", session.user.id);
        }
      } catch (restoreError: any) {
        const cloudUnavailable = isDesktopConnectivityError(restoreError);
        if (cloudUnavailable) setDesktopCloudUnavailable(true);
        const cachedProfile = (() => {
          try { return JSON.parse(localStorage.getItem("bebo_profile") || "null"); }
          catch { return null; }
        })();
        const checkedAt = Number(localStorage.getItem("bebo_profile_checked_at") || 0);
        const cachedActorId = localStorage.getItem("bebo_actor_user_id");
        const recentlyVerified = checkedAt > 0 && Date.now()-checkedAt <= 12*60*60*1000;
        const sessionIdentityMatches = !restoredSession?.user?.id ||
          !cachedActorId || restoredSession.user.id === cachedActorId;
        const canUseOfflineProfile = isTauriDesktop() &&
          ((typeof navigator !== "undefined" && navigator.onLine === false) || cloudUnavailable) &&
          Boolean(cachedActorId) && recentlyVerified && sessionIdentityMatches &&
          cachedProfile && typeof cachedProfile.full_name === "string" &&
          ["owner","admin","employee"].includes(cachedProfile.role);

        if (alive && canUseOfflineProfile) {
          setProfile({full_name:cachedProfile.full_name,role:cachedProfile.role});
          setError("");
          setNotice("تم فتح التطبيق بآخر صلاحيات تم التحقق منها. ستتم مزامنة العمليات عند عودة الإنترنت.");
          return;
        }
        if (alive) {
          localStorage.removeItem("bebo_profile");
          localStorage.removeItem("bebo_profile_checked_at");
          localStorage.removeItem("bebo_actor_user_id");
          setProfile(null);
          setError("تعذر التحقق من صلاحيات الحساب. اتصل بالإنترنت ثم سجّل الدخول مرة أخرى.");
        }
      }
    }
    restoreLogin();
    return () => { alive = false; };
  }, []);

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
    setNotice("");
    setLoginFeedback("idle");
    if (!username.trim() || !password) {
      setError("اكتب اسم المستخدم وكلمة المرور أولاً.");
      setLoginFeedback("error");
      return;
    }
    setLoading(true);
    try {
      const normalizedUsername = username.trim().toLowerCase();
      const { data, error: invokeError } = await supabase.functions.invoke("quick-function", {
        body: { username: normalizedUsername, password }
      });
      if (invokeError) throw new Error("تعذر الاتصال بخدمة تسجيل الدخول: " + (invokeError.message || "خطأ غير معروف") + (invokeError.name ? " [" + invokeError.name + "]" : ""));
      if (data?.error) throw new Error(data.error);
      if (!data?.session?.access_token || !data?.session?.refresh_token || !data?.profile) {
        throw new Error("استجابة تسجيل الدخول غير مكتملة.");
      }
      const { data: sessionData, error: sessionError } = await supabase.auth.setSession(data.session);
      if (sessionError) throw sessionError;
      const sessionUserId = sessionData.session?.user?.id;
      const profileUserId = typeof data.profile.id === "string" ? data.profile.id : "";
      const authenticatedUserId = sessionUserId || profileUserId;
      if (!authenticatedUserId || (sessionUserId && profileUserId && sessionUserId !== profileUserId)) {
        await supabase.auth.signOut().catch(() => undefined);
        throw new Error("تعذر مطابقة جلسة الدخول مع الحساب. حاول مرة أخرى.");
      }
      localStorage.setItem("bebo_profile", JSON.stringify(data.profile));
      localStorage.setItem("bebo_profile_checked_at", String(Date.now()));
      localStorage.setItem("bebo_actor_user_id", authenticatedUserId);
      setSavedUsernames(current => {
        const next = [normalizedUsername, ...current.filter(value => value !== normalizedUsername)].slice(0, 12);
        try { localStorage.setItem("bebo_saved_usernames", JSON.stringify(next)); } catch { /* Keep login usable when storage is unavailable. */ }
        return next;
      });
      setPassword("");
      setLoginFeedback("success");
      await new Promise<void>(resolve => window.setTimeout(resolve, 1450));
      setProfile(data.profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : "حدث خطأ أثناء تسجيل الدخول.");
      setLoginFeedback("error");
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

  useEffect(() => {
    if (!profile || activeSection !== "الرئيسية") return;
    let alive = true;
    async function loadDashboard() {
      setDashboardLoading(true);
      setDashboardError("");
      const today = new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
      const range = cairoDayRange(today);
      const [devicesResult, activeResult, salesResult, sessionsResult, expensesResult] = await Promise.all([
        supabase.from("devices").select("id"),
        supabase.from("device_sessions").select("id").is("ended_at",null),
        supabase.from("sales").select("total_amount,unit_price,quantity").gte("created_at",range.start).lt("created_at",range.end),
        supabase.from("device_sessions").select("total_charge").not("ended_at","is",null).gte("ended_at",range.start).lt("ended_at",range.end),
        supabase.from("expenses").select("amount").gte("created_at",range.start).lt("created_at",range.end)
      ]);
      if (!alive) return;
      const failures = [
        devicesResult.error ? "الأجهزة" : "",
        activeResult.error ? "الجلسات النشطة" : "",
        salesResult.error ? "المبيعات" : "",
        sessionsResult.error ? "إيرادات الرومات" : "",
        expensesResult.error ? "المصروفات" : ""
      ].filter(Boolean);
      if (failures.length && isTauriDesktop()) {
        try {
          const [cachedDevices,cachedActiveSessions,cachedSales,cachedArchivedSessions,cachedExpenses]=await Promise.all([
            readLocalTableSnapshot<any>("devices"),
            readLocalTableSnapshot<any>("device_sessions"),
            readLocalTableSnapshot<any>("sales"),
            readLocalTableSnapshot<any>("device_sessions_archive"),
            readLocalTableSnapshot<any>("expenses")
          ]);
          const inRange=(value:any)=> {
            const time=new Date(value||0).getTime();
            return Number.isFinite(time)&&time>=new Date(range.start).getTime()&&time<new Date(range.end).getTime();
          };
          const salesTotal=cachedSales.filter((row:any)=>inRange(row.created_at))
            .reduce((sum:number,row:any)=>sum+Number(row.total_amount||Number(row.unit_price||0)*Number(row.quantity||0)),0);
          const roomTotal=cachedArchivedSessions.filter((row:any)=>row.ended_at&&inRange(row.ended_at))
            .reduce((sum:number,row:any)=>sum+Number(row.total_charge||0),0);
          const expenseTotal=cachedExpenses.filter((row:any)=>inRange(row.created_at))
            .reduce((sum:number,row:any)=>sum+Number(row.amount||0),0);
          setDashboardStats({
            devices:cachedDevices.length,
            activeSessions:cachedActiveSessions.filter((row:any)=>!row.ended_at).length,
            sales:salesTotal,
            net:roomTotal+salesTotal-expenseTotal
          });
          setDashboardError("الاتصال بالسحابة غير متاح. المؤشرات تعرض آخر بيانات محفوظة محليًا فقط.");
        } catch {
          setDashboardError("تعذر تحميل المؤشرات أو قراءة النسخة المحلية. اتصل بالإنترنت ثم حدّث الصفحة.");
        }
      } else if (failures.length) {
        setDashboardError("تعذر تحميل بعض مؤشرات الرئيسية: " + failures.join("، "));
      } else {
        const salesTotal = (salesResult.data||[]).reduce((sum:number,row:any)=>sum+Number(row.total_amount||Number(row.unit_price||0)*Number(row.quantity||0)),0);
        const roomTotal = (sessionsResult.data||[]).reduce((sum:number,row:any)=>sum+Number(row.total_charge||0),0);
        const expenseTotal = (expensesResult.data||[]).reduce((sum:number,row:any)=>sum+Number(row.amount||0),0);
        setDashboardStats({
          devices:(devicesResult.data||[]).length,
          activeSessions:(activeResult.data||[]).length,
          sales:salesTotal,
          net:roomTotal+salesTotal-expenseTotal
        });
      }
      setDashboardLoading(false);
    }
    loadDashboard();
    return ()=>{alive=false;};
  }, [profile, activeSection]);

  useEffect(() => {
    if (!profile || !["الأجهزة","منيو بيبو"].includes(activeSection)) return;
    let alive = true;
    setDeviceLoading(true);
    setDeviceError("");
    setDeviceOfflineReadOnly(false);
    Promise.resolve(supabase.from("devices").select("id,name,hourly_rate,status,session_started_at,session_mode,session_end_at").order("name"))
      .then(async ({data,error}) => {
        if (!alive) return;
        if (error) {
          if (isDesktopConnectivityError(error)) setDesktopCloudUnavailable(true);
          setDeviceOfflineReadOnly(true);
          if (isTauriDesktop()) {
            try {
              const [cachedDevices, cachedSessions, cachedOrders, cachedMenu] = await Promise.all([
                readLocalTableSnapshot<any>("devices"),
                readLocalTableSnapshot<any>("device_sessions"),
                readLocalTableSnapshot<any>("session_orders"),
                readLocalTableSnapshot<any>("bebo_menu")
              ]);
              const rows = [...cachedDevices].sort((a:any,b:any) => {
                const aName = String(a.name || "").trim().toUpperCase();
                const bName = String(b.name || "").trim().toUpperCase();
                const aVip = /\bVIP\b/.test(aName);
                const bVip = /\bVIP\b/.test(bName);
                if (aVip !== bVip) return aVip ? 1 : -1;
                const aPs = aName.match(/^PS\s*([0-9]+)$/);
                const bPs = bName.match(/^PS\s*([0-9]+)$/);
                if (aPs && bPs) return Number(aPs[1]) - Number(bPs[1]);
                if (aPs) return -1;
                if (bPs) return 1;
                return aName.localeCompare(bName, "en", { numeric: true });
              });
              setDevices(rows);
              setDevicePrices(Object.fromEntries(rows.map((d:any)=>[d.id,String(d.hourly_rate)])));
              setSessionMode(Object.fromEntries(rows.map((d:any)=>[d.id,"open"])));
              setSessionMinutes(Object.fromEntries(rows.map((d:any)=>[d.id,"60"])));
              const openSessions = cachedSessions.filter((x:any)=>!x.ended_at);
              setActiveSessions(Object.fromEntries(openSessions.map((x:any)=>[x.device_id,x])));
              const openIds = new Set(openSessions.map((x:any)=>x.id));
              const grouped:Record<string,any[]> = {};
              cachedOrders.filter((o:any)=>openIds.has(o.session_id)).forEach((o:any)=>{(grouped[o.session_id] ||= []).push(o);});
              setSessionOrders(grouped);
              setMenuItems(cachedMenu);
              setMenuPrices(Object.fromEntries(cachedMenu.map((x:any)=>[x.id,String(x.price)])));
              setDeviceError("الاتصال بالسحابة غير متاح. تم عرض آخر نسخة محفوظة من الأجهزة والجلسات للقراءة فقط؛ لا تبدأ أو تغلق جلسات حتى عودة الإنترنت.");
            } catch (cacheError) {
              setDeviceOfflineReadOnly(true);
              setDeviceError("تعذر الاتصال بالسحابة أو قراءة النسخة المحلية. اتصل بالإنترنت ثم حدّث الصفحة.");
            }
          } else {
            setDeviceError("تعذر تحميل الأجهزة: " + error.message + (error.code ? " (كود: " + error.code + ")" : ""));
          }
        } else {
          setDesktopCloudUnavailable(false);
          const rows = [...(data || [])].sort((a:any,b:any) => {
            const aName = String(a.name || "").trim().toUpperCase();
            const bName = String(b.name || "").trim().toUpperCase();
            const aVip = /\bVIP\b/.test(aName);
            const bVip = /\bVIP\b/.test(bName);
            if (aVip !== bVip) return aVip ? 1 : -1;
            const aPs = aName.match(/^PS\s*([0-9]+)$/);
            const bPs = bName.match(/^PS\s*([0-9]+)$/);
            if (aPs && bPs) return Number(aPs[1]) - Number(bPs[1]);
            if (aPs) return -1;
            if (bPs) return 1;
            return aName.localeCompare(bName, "en", { numeric: true });
          });
          setDevices(rows);
          setDevicePrices(Object.fromEntries(rows.map((d:any)=>[d.id,String(d.hourly_rate)])));
          setSessionMode(Object.fromEntries(rows.map((d:any)=>[d.id,"open"])));
          setSessionMinutes(Object.fromEntries(rows.map((d:any)=>[d.id,"60"])));
          const [sessionsResult, menuResult] = await Promise.all([
            supabase.from("device_sessions").select("*").is("ended_at", null),
            supabase.from("bebo_menu").select("id,category_ar,name_ar,price,is_active").eq("is_active",true).order("category_ar").order("name_ar")
          ]);
          const dependencyErrors: { name: string; error: any }[] = [];
          if (sessionsResult.error) dependencyErrors.push({ name: "الجلسات المفتوحة", error: sessionsResult.error });
          if (menuResult.error) dependencyErrors.push({ name: "منيو بيبو", error: menuResult.error });

          let sessionRows:any[] = sessionsResult.data || [];
          let menu:any[] = menuResult.data || [];
          if (isTauriDesktop() && sessionsResult.error) {
            try { sessionRows = await readLocalTableSnapshot<any>("device_sessions"); }
            catch { /* Keep the app safe with an empty read-only session list if no local snapshot exists. */ }
          }
          if (isTauriDesktop() && menuResult.error) {
            try { menu = await readLocalTableSnapshot<any>("bebo_menu"); }
            catch { /* Menu will remain empty until cloud access returns. */ }
          }

          const sessionMap = Object.fromEntries(sessionRows.filter((x:any)=>!x.ended_at).map((x:any)=>[x.device_id,x]));
          setActiveSessions(sessionMap);
          setMenuItems(menu);
          setMenuPrices(Object.fromEntries(menu.map((x:any)=>[x.id,String(x.price)])));

          let orderRows:any[] = [];
          let orderLoadError:any = null;
          if (sessionsResult.error && isTauriDesktop()) {
            try { orderRows = await readLocalTableSnapshot<any>("session_orders"); }
            catch { orderRows = []; }
            orderLoadError = sessionsResult.error;
          } else if (sessionRows.length) {
            const orderResult = await supabase.from("session_orders").select("*")
              .in("session_id",sessionRows.map((x:any)=>x.id)).order("created_at");
            orderRows = orderResult.data || [];
            orderLoadError = orderResult.error;
            if (orderLoadError && isTauriDesktop()) {
              try { orderRows = await readLocalTableSnapshot<any>("session_orders"); }
              catch { orderRows = []; }
            }
          }
          const openIds = new Set(sessionRows.filter((x:any)=>!x.ended_at).map((x:any)=>x.id));
          const grouped:Record<string,any[]> = {};
          orderRows.filter((o:any)=>openIds.has(o.session_id)).forEach((o:any)=>{(grouped[o.session_id] ||= []).push(o);});
          setSessionOrders(grouped);

          const hasCloudReadFailure = Boolean(sessionsResult.error || menuResult.error || orderLoadError);
          setDeviceOfflineReadOnly(hasCloudReadFailure);
          if (dependencyErrors.length || orderLoadError) {
            const names = dependencyErrors.map(({ name, error }) => name + ": " + error.message);
            if (orderLoadError) names.push("طلبات الجلسات: " + orderLoadError.message);
            setDeviceError("تم تحميل الأجهزة، لكن بعض البيانات لم تصل من السحابة. " +
              (isTauriDesktop() ? "تم استخدام آخر نسخة محفوظة محليًا للقراءة فقط." : names.join(" | ")));
          }

          // Cache only complete, successful cloud reads. Never replace a good
          // local snapshot with an empty array produced by a failed request.
          if (isTauriDesktop()) {
            const cacheTasks:Promise<void>[] = [];
            cacheTasks.push(saveLocalTableSnapshot("devices", rows));
            if (!sessionsResult.error) cacheTasks.push(saveLocalTableSnapshot("device_sessions", sessionRows));
            if (!menuResult.error) cacheTasks.push(saveLocalTableSnapshot("bebo_menu", menu));
            if (!sessionsResult.error && !orderLoadError) cacheTasks.push(saveLocalTableSnapshot("session_orders", orderRows));
            try { await Promise.all(cacheTasks); }
            catch (cacheError) { console.warn("BeBo local snapshot cache failed", cacheError); }
          }
        }
      }).finally(()=>{if(alive)setDeviceLoading(false);});
    return ()=>{alive=false;};
  }, [profile, activeSection]);

  useEffect(() => {
    if (!profile || activeSection !== "الجلسات") return;
    let alive = true;
    async function loadArchive() {
      setArchiveLoading(true); setArchiveError("");
      let rows:any[] = [];
      let archiveQueryError:any = null;
      for (let from=0;;from+=1000) {
        const page = await supabase.from("device_sessions").select("*")
          .not("ended_at","is",null).order("ended_at",{ascending:false})
          .range(from,from+999);
        if (page.error) { archiveQueryError=page.error; break; }
        rows=rows.concat(page.data||[]);
        if (!page.data || page.data.length<1000) break;
      }
      if (!alive) return;
      if (archiveQueryError) {
        if (isTauriDesktop()) {
          try {
            const cachedSessions = await readLocalTableSnapshot<any>("device_sessions_archive");
            const cachedOrders = await readLocalTableSnapshot<any>("session_orders_archive");
            const grouped:Record<string,any[]> = {};
            cachedOrders.forEach((o:any)=>{(grouped[o.session_id] ||= []).push(o);});
            if (!alive) return;
            setArchivedSessions(cachedSessions);
            setArchivedOrders(grouped);
            setArchiveError("الاتصال بالسحابة غير متاح. تم عرض آخر سجل جلسات محفوظ محليًا.");
            setArchiveLoading(false);
            return;
          } catch {
            setArchiveError("تعذر تحميل سجل الجلسات أو قراءة النسخة المحلية.");
            setArchivedSessions([]); setArchiveLoading(false); return;
          }
        }
        setArchiveError("تعذر تحميل سجل الجلسات: " + archiveQueryError.message + (archiveQueryError.code ? " (كود: " + archiveQueryError.code + ")" : ""));
        setArchivedSessions([]); setArchiveLoading(false); return;
      }
      setArchivedSessions(rows);
      if (rows.length) {
        const grouped:Record<string,any[]> = {};
        let ordersError:any = null;
        for (let offset=0;offset<rows.length;offset+=100) {
          const sessionIds=rows.slice(offset,offset+100).map((x:any)=>x.id);
          for (let from=0;;from+=1000) {
            const page=await supabase.from("session_orders").select("*")
              .in("session_id",sessionIds).order("created_at").range(from,from+999);
            if (page.error) { ordersError=page.error; break; }
            (page.data||[]).forEach((o:any)=>{(grouped[o.session_id] ||= []).push(o);});
            if (!page.data || page.data.length<1000) break;
          }
          if (ordersError) break;
        }
        if (!alive) return;
        if (ordersError && isTauriDesktop()) {
          try {
            const cachedOrders = await readLocalTableSnapshot<any>("session_orders_archive");
            const cachedGrouped:Record<string,any[]> = {};
            cachedOrders.forEach((o:any)=>{(cachedGrouped[o.session_id] ||= []).push(o);});
            setArchivedOrders(cachedGrouped);
            setArchiveError("تم تحميل الجلسات، لكن تفاصيل الطلبات من آخر نسخة محلية محفوظة.");
          } catch {
            setArchiveError("تم تحميل الجلسات لكن تعذر تحميل تفاصيل بعض الطلبات: "+ordersError.message);
            setArchivedOrders(grouped);
          }
        } else if (ordersError) {
          setArchiveError("تم تحميل الجلسات لكن تعذر تحميل تفاصيل بعض الطلبات: "+ordersError.message);
          setArchivedOrders(grouped);
        } else {
          setArchivedOrders(grouped);
          if (isTauriDesktop()) {
            try { await saveLocalTableSnapshot("session_orders_archive",Object.values(grouped).flat()); }
            catch (cacheError) { console.warn("BeBo archived orders cache failed",cacheError); }
          }
        }
      } else { setArchivedOrders({}); }
      if (isTauriDesktop()) {
        try { await saveLocalTableSnapshot("device_sessions_archive",rows); }
        catch (cacheError) { console.warn("BeBo archived sessions cache failed",cacheError); }
      }
      setArchiveLoading(false);
    }
    loadArchive();
    return ()=>{alive=false;};
  }, [profile, activeSection]);
  useEffect(() => {
    if (!profile || activeSection !== "المبيعات") return;
    let alive = true;
    async function loadSales() {
      setSalesLoading(true);
      setSalesError("");
      let salesRows:any[] = [];
      let salesErrorResult:any = null;
      for (let from = 0; ; from += 1000) {
        const page = await supabase.from("sales").select("*").order("created_at", {ascending:false}).range(from, from + 999);
        if (page.error) { salesErrorResult = page.error; break; }
        salesRows = salesRows.concat(page.data || []);
        if (!page.data || page.data.length < 1000) break;
      }
      const productsResult = await supabase.from("products").select("id,name,category,price,stock,is_active").eq("is_active",true).order("name");
      if (!alive) return;
      let visibleSales = salesRows;
      let visibleProducts = productsResult.data || [];
      if (isTauriDesktop()) {
        try {
          if (salesErrorResult) {
            if (isDesktopConnectivityError(salesErrorResult)) setDesktopCloudUnavailable(true);
            visibleSales = await readLocalTableSnapshot<any>("sales");
          } else {
            await saveLocalTableSnapshot("sales",salesRows);
            visibleSales = await readLocalTableSnapshot<any>("sales");
          }
          if (productsResult.error) {
            if (isDesktopConnectivityError(productsResult.error)) setDesktopCloudUnavailable(true);
            visibleProducts = await readLocalTableSnapshot<any>("products");
          } else {
            await saveLocalTableSnapshot("products",productsResult.data || []);
            visibleProducts = await readLocalTableSnapshot<any>("products");
          }
          if (salesErrorResult || productsResult.error) {
            if (isDesktopConnectivityError(salesErrorResult || productsResult.error)) setDesktopCloudUnavailable(true);
            setSalesError("الاتصال بالسحابة غير متاح. تم عرض آخر بيانات محفوظة محليًا.");
          }
        } catch {
          setSalesError("تعذر تحميل المبيعات أو قراءة النسخة المحلية. اتصل بالإنترنت ثم حدّث الصفحة.");
          if (salesErrorResult) visibleSales = [];
          if (productsResult.error) visibleProducts = [];
        }
      } else {
        if (salesErrorResult) {
          setSalesError("تعذر تحميل سجل المبيعات. راجع صلاحيات قاعدة البيانات.");
          visibleSales = [];
        }
        if (productsResult.error) visibleProducts = [];
      }
      setSales(visibleSales);
      setSaleProducts(visibleProducts);
      setSalesLoading(false);
    }
    loadSales();
    return () => { alive = false; };
  }, [profile, activeSection]);

  useEffect(() => {
    if (!profile || activeSection !== "المصروفات") return;
    let alive = true;
    async function loadExpenses() {
      setExpensesLoading(true);
      setExpensesError("");
      async function fetchAllExpenses() {
        let rows:any[] = [];
        for (let from = 0; ; from += 1000) {
          const page = await supabase.from("expenses").select("*").order("created_at",{ascending:false}).range(from,from+999);
          if (page.error) return {data:null,error:page.error};
          rows = rows.concat(page.data || []);
          if (!page.data || page.data.length < 1000) break;
        }
        return {data:rows,error:null};
      }
      let result = await fetchAllExpenses();
      let loadError = result.error;
      let loadData = result.data;
      if (loadError?.code === "PGRST303" || loadError?.message?.toLowerCase().includes("jwt expired")) {
        const {data: refreshed, error: refreshError} = await supabase.auth.refreshSession();
        if (!refreshError && refreshed.session) {
          result = await fetchAllExpenses();
          loadError = result.error;
          loadData = result.data;
        } else {
          loadError = loadError || new Error("انتهت صلاحية جلسة الدخول.");
        }
      }
      if (!alive) return;
      if (loadError) {
        if (isTauriDesktop()) {
          if (isDesktopConnectivityError(loadError)) setDesktopCloudUnavailable(true);
          try {
            const cachedExpenses = await readLocalTableSnapshot<any>("expenses");
            if (!alive) return;
            setExpenses(cachedExpenses);
            setExpensesError("الاتصال بالسحابة غير متاح. تم عرض آخر مصروفات محفوظة محليًا.");
          } catch {
            const authExpired = loadError.code === "PGRST303" || loadError.message?.toLowerCase().includes("jwt expired");
            setExpensesError(authExpired
              ? "انتهت صلاحية جلسة الدخول. اتصل بالإنترنت لتجديدها."
              : "تعذر تحميل المصروفات أو قراءة النسخة المحلية: " + loadError.message);
            setExpenses([]);
          }
        } else {
          const authExpired = loadError.code === "PGRST303" || loadError.message?.toLowerCase().includes("jwt expired");
          setExpensesError(authExpired
            ? "انتهت صلاحية جلسة الدخول. اعمل تسجيل خروج ثم ادخل تاني، وبعدها افتح المصروفات."
            : "تعذر تحميل المصروفات: " + loadError.message + (loadError.code ? " (كود: " + loadError.code + ")" : "") + (loadError.hint ? " — " + loadError.hint : ""));
          setExpenses([]);
        }
      } else {
        setDesktopCloudUnavailable(false);
        let visibleExpenses=loadData || [];
        if (isTauriDesktop()) {
          try {
            await saveLocalTableSnapshot("expenses",loadData || []);
            visibleExpenses=await readLocalTableSnapshot<any>("expenses");
          } catch (cacheError) { console.warn("BeBo expenses cache failed",cacheError); }
        }
        setExpenses(visibleExpenses);
      }
      setExpensesLoading(false);
    }
    loadExpenses();
    return () => { alive = false; };
  }, [profile, activeSection]);

  useEffect(() => {
    if (!profile || activeSection !== "الخزنة والتقارير") return;
    let alive = true;
    async function loadCashReport() {
      setCashReportLoading(true);
      setCashReportError("");
      const range = cairoDayRange(cashReportDate);
      async function fetchAllRows(buildPage:(from:number,to:number)=>any) {
        let rows:any[]=[];
        for(let from=0;;from+=1000) {
          const page=await buildPage(from,from+999);
          if(page.error) return {data:null,error:page.error};
          rows=rows.concat(page.data||[]);
          if(!page.data||page.data.length<1000) break;
        }
        return {data:rows,error:null};
      }
      const [sessionsResult,salesResult,expensesResult]=await Promise.all([
        fetchAllRows((from,to)=>supabase.from("device_sessions")
          .select("id,device_name,play_charge,drinks_charge,total_charge,discount_amount,discount_reason,ended_at")
          .not("ended_at","is",null).gte("ended_at",range.start).lt("ended_at",range.end)
          .order("ended_at",{ascending:false}).range(from,to)),
        fetchAllRows((from,to)=>supabase.from("sales").select("*")
          .gte("created_at",range.start).lt("created_at",range.end)
          .order("created_at",{ascending:false}).range(from,to)),
        fetchAllRows((from,to)=>supabase.from("expenses").select("*")
          .gte("created_at",range.start).lt("created_at",range.end)
          .order("created_at",{ascending:false}).range(from,to))
      ]);      if (!alive) return;
      const failures = [
        sessionsResult.error ? "الجلسات: " + sessionsResult.error.message : "",
        salesResult.error ? "المبيعات: " + salesResult.error.message : "",
        expensesResult.error ? "المصروفات: " + expensesResult.error.message : ""
      ].filter(Boolean);
      if (failures.length && isTauriDesktop()) {
        try {
          const [allSessions,allSales,allExpenses] = await Promise.all([
            readLocalTableSnapshot<any>("device_sessions_archive"),
            readLocalTableSnapshot<any>("sales"),
            readLocalTableSnapshot<any>("expenses")
          ]);
          const inRange = (value:any) => {
            const time = new Date(value || 0).getTime();
            return Number.isFinite(time) && time >= new Date(range.start).getTime() && time < new Date(range.end).getTime();
          };
          setCashReportSessions(allSessions.filter((row:any)=>row.ended_at && inRange(row.ended_at)));
          setCashReportSales(allSales.filter((row:any)=>inRange(row.created_at)));
          setCashReportExpenses(allExpenses.filter((row:any)=>inRange(row.created_at)));
          setCashReportError("الاتصال بالسحابة غير متاح. التقرير يعرض البيانات المحفوظة محليًا فقط.");
        } catch {
          setCashReportError("تعذر تحميل تقرير الخزنة أو قراءة النسخة المحلية.");
          setCashReportSessions([]);setCashReportSales([]);setCashReportExpenses([]);
        }
      } else {
        if (failures.length) setCashReportError("تعذر تحميل التقرير بالكامل. " + failures.join(" | "));
        setCashReportSessions(sessionsResult.data || []);
        setCashReportSales(salesResult.data || []);
        setCashReportExpenses(expensesResult.data || []);
      }
      setCashReportLoading(false);
    }
    loadCashReport();
    return () => { alive = false; };
  }, [profile, activeSection, cashReportDate]);

  useEffect(() => {
    if (!profile || activeSection !== "جرد التلاجة") return;
    let alive = true;
    async function loadFridge() {
      setFridgeLoading(true);
      setFridgeError("");
      const period = fridgeMonth + "-01";
      const [itemsResult, stocktakeResult, menuResult, productsResult] = await Promise.all([
        supabase.from("fridge_inventory_items").select("*").eq("is_active",true).order("name"),
        supabase.from("fridge_stocktakes").select("*").eq("period_month",period).maybeSingle(),
        supabase.from("bebo_menu").select("id,category_ar,name_ar,price,is_active").eq("is_active",true).order("category_ar").order("name_ar"),
        supabase.from("products").select("id,name,category,price,is_active").eq("is_active",true).eq("category","cold").order("name")
      ]);
      let movementRows:any[] = [];
      let movementError:any = null;
      for (let from=0;;from+=1000) {
        const page=await supabase.from("fridge_stock_movements").select("*")
          .eq("period_month",period).order("created_at").range(from,from+999);
        if (page.error) { movementError=page.error; break; }
        movementRows=movementRows.concat(page.data||[]);
        if (!page.data || page.data.length<1000) break;
      }
      const movementsResult={data:movementRows,error:movementError};
      if (!alive) return;
      const failedChecks: { name: string; error: any }[] = [];
      if (itemsResult.error) failedChecks.push({ name: "أصناف الجرد", error: itemsResult.error });
      if (movementsResult.error) failedChecks.push({ name: "حركات المخزون", error: movementsResult.error });
      if (stocktakeResult.error) failedChecks.push({ name: "الجرد الفعلي", error: stocktakeResult.error });
      if (menuResult.error) failedChecks.push({ name: "منيو الرومات", error: menuResult.error });
      if (productsResult.error) failedChecks.push({ name: "منتجات المبيعات", error: productsResult.error });
      if (failedChecks.length && isTauriDesktop()) {
        try {
          const [cachedItems,cachedMovements,cachedStocktakes,cachedDetails,cachedMenu,cachedProducts] = await Promise.all([
            readLocalTableSnapshot<any>("fridge_inventory_items"),
            readLocalTableSnapshot<any>("fridge_stock_movements"),
            readLocalTableSnapshot<any>("fridge_stocktakes"),
            readLocalTableSnapshot<any>("fridge_stocktake_items"),
            readLocalTableSnapshot<any>("bebo_menu"),
            readLocalTableSnapshot<any>("products")
          ]);
          const stocktake = cachedStocktakes.find((x:any)=>x.period_month===period) || null;
          const details = stocktake ? cachedDetails.filter((x:any)=>x.stocktake_id===stocktake.id) : [];
          const inventory = cachedItems.filter((x:any)=>x.is_active!==false);
          setFridgeItems(inventory);
          setFridgeMovements(cachedMovements.filter((x:any)=>x.period_month===period));
          setFridgeStocktakeItems(details);
          setFridgeActualCounts(Object.fromEntries(details.map((x:any)=>[x.item_id,String(x.actual_quantity)])));
          setFridgeMenuItems(cachedMenu.filter((x:any)=>x.is_active!==false));
          setFridgeProducts(cachedProducts.filter((x:any)=>x.is_active!==false && x.category==="cold"));
          setFridgeError("الاتصال بالسحابة غير متاح. تم عرض آخر بيانات الجرد المحفوظة محليًا.");
        } catch {
          setFridgeError("تعذر تحميل بيانات الجرد أو قراءة النسخة المحلية.");
          setFridgeItems([]);setFridgeMovements([]);setFridgeStocktakeItems([]);
        }
      } else if (failedChecks.length) {
        const details = failedChecks.map(({ name, error }) => name + ": " + error.message + (error.code ? " (كود: " + error.code + ")" : "")).join(" | ");
        setFridgeError("تعذر تحميل بيانات الجرد: " + details);
        setFridgeItems([]); setFridgeMovements([]); setFridgeStocktakeItems([]);
      } else {
        const stocktakeId = stocktakeResult.data?.id;
        const detailsResult = stocktakeId
          ? await supabase.from("fridge_stocktake_items").select("*").eq("stocktake_id",stocktakeId)
          : {data:[],error:null};
        if (!alive) return;
        if (detailsResult.error) {
          setFridgeError("تعذر تحميل تفاصيل الجرد الفعلي.");
        } else {
          const details = detailsResult.data || [];
          setFridgeItems(itemsResult.data || []);
          setFridgeMovements(movementsResult.data || []);
          setFridgeStocktakeItems(details);
          setFridgeActualCounts(Object.fromEntries(details.map((x:any)=>[x.item_id,String(x.actual_quantity)])));
          setFridgeMenuItems(menuResult.data || []);
          setFridgeProducts(productsResult.data || []);
          const inventoryItems = itemsResult.data || [];
          if (!fridgeMovementItemId && inventoryItems.length) setFridgeMovementItemId(inventoryItems[0].id);
          if (isTauriDesktop()) {
            try {
              await Promise.all([
                saveLocalTableSnapshot("fridge_inventory_items",inventoryItems),
                saveLocalTableSnapshot("fridge_stock_movements",movementsResult.data || []),
                saveLocalTableSnapshot("fridge_stocktakes",stocktakeResult.data ? [stocktakeResult.data] : []),
                saveLocalTableSnapshot("fridge_stocktake_items",details),
                saveLocalTableSnapshot("bebo_menu",menuResult.data || []),
                saveLocalTableSnapshot("products",productsResult.data || [])
              ]);
            } catch (cacheError) { console.warn("BeBo fridge cache failed",cacheError); }
          }
        }
      }
      setFridgeLoading(false);
    }
    loadFridge();
    return () => { alive = false; };
  }, [profile, activeSection, fridgeMonth]);

  useEffect(() => {
    if (!profile || activeSection !== "الأجهزة") return;
    let alive = true;
    async function loadDrinkAccounts() {
      setDrinkAccountError("");
      const accountsResult=await supabase.from("drink_accounts").select("*")
        .is("closed_at",null).order("opened_at",{ascending:false});
      if (!alive) return;
      let accountRows:any[] = accountsResult.data || [];
      let usedCachedAccounts = false;
      if (accountsResult.error) {
        if (!isTauriDesktop()) {
          setDrinkAccountError("تعذر تحميل حسابات المشروبات. تأكد من تنفيذ تحديث قاعدة البيانات.");
          return;
        }
        try {
          accountRows = (await readLocalTableSnapshot<any>("drink_accounts")).filter((a:any)=>!a.closed_at);
          usedCachedAccounts = true;
        } catch {
          setDrinkAccountError("تعذر تحميل حسابات المشروبات أو قراءة النسخة المحلية.");
          return;
        }
      }
      const current:Record<string,any|null>={mohamed:null,external:null};
      const grouped:Record<string,any[]>={mohamed:[],external:[]};
      accountRows.forEach((account:any)=>{current[account.account_type]=account;});
      const openIds=accountRows.map((account:any)=>account.id);
      let orderRows:any[]=[];
      let ordersError:any=null;
      if (openIds.length) {
        for (let from=0;;from+=1000) {
          const page=await supabase.from("drink_account_orders").select("*")
            .in("account_id",openIds).order("created_at",{ascending:true})
            .range(from,from+999);
          if (page.error) { ordersError=page.error; break; }
          orderRows=orderRows.concat(page.data||[]);
          if (!page.data || page.data.length<1000) break;
        }
      }
      if (!alive) return;
      if (ordersError && isTauriDesktop()) {
        try {
          orderRows = (await readLocalTableSnapshot<any>("drink_account_orders")).filter((o:any)=>openIds.includes(o.account_id));
        } catch {
          setDrinkAccountError("تعذر تحميل كل طلبات حسابات المشروبات أو قراءة النسخة المحلية.");
          return;
        }
      } else if (ordersError) {
        setDrinkAccountError("تعذر تحميل كل طلبات حسابات المشروبات: "+ordersError.message);
        return;
      }
      orderRows.forEach((order:any)=>{
        const type=accountRows.find((account:any)=>account.id===order.account_id)?.account_type;
        if(type) grouped[type].push(order);
      });
      setDrinkAccounts(current);
      setDrinkAccountOrders(grouped);
      if (isTauriDesktop() && !usedCachedAccounts && !ordersError) {
        try {
          await Promise.all([
            saveLocalTableSnapshot("drink_accounts",accountRows),
            saveLocalTableSnapshot("drink_account_orders",orderRows)
          ]);
        } catch (cacheError) { console.warn("BeBo drink accounts cache failed",cacheError); }
      }
      if (usedCachedAccounts || ordersError) {
        setDrinkAccountError("الاتصال بالسحابة غير متاح. تم عرض آخر حسابات مشروبات محفوظة محليًا.");
      }
    }
    loadDrinkAccounts();
    return ()=>{alive=false;};
  },[profile,activeSection]);

  useEffect(() => {
    if(!profile || activeSection!=="سجل حسابات المشروبات") return;
    let alive=true;
    async function loadClosedDrinkAccounts() {
      setDrinkAccountsHistoryLoading(true);
      setDrinkAccountsHistoryError("");
      let accounts:any[]=[];
      let accountError:any=null;
      for(let from=0;;from+=1000) {
        const page=await supabase.from("drink_accounts").select("*").not("closed_at","is",null)
          .order("closed_at",{ascending:false}).range(from,from+999);
        if(page.error){accountError=page.error;break;}
        accounts=accounts.concat(page.data||[]);
        if(!page.data||page.data.length<1000)break;
      }
      if(!alive)return;
      let usedLocalHistory=false;
      if(accountError && isTauriDesktop()) {
        try {
          accounts=await readLocalTableSnapshot<any>("drink_accounts_archive");
          usedLocalHistory=true;
        } catch {
          setDrinkAccountsHistoryError("تعذر تحميل سجل الحسابات أو قراءة النسخة المحلية.");
          setClosedDrinkAccounts([]);setClosedDrinkAccountOrders({});
          setDrinkAccountsHistoryLoading(false);return;
        }
      } else if(accountError) {
        setDrinkAccountsHistoryError("تعذر تحميل سجل الحسابات المقفولة: "+accountError.message);
        setClosedDrinkAccounts([]);setClosedDrinkAccountOrders({});
        setDrinkAccountsHistoryLoading(false);return;
      }
      const grouped:Record<string,any[]>={};
      let ordersError:any=null;
      if(usedLocalHistory) {
        try {
          const cachedOrders=await readLocalTableSnapshot<any>("drink_account_orders_archive");
          const ids=new Set(accounts.map((account:any)=>account.id));
          cachedOrders.filter((order:any)=>ids.has(order.account_id)).forEach((order:any)=>{(grouped[order.account_id]||=[]).push(order);});
        } catch {
          setDrinkAccountsHistoryError("تم تحميل الحسابات المحلية لكن تعذر قراءة طلباتها.");
        }
      } else {
        for(let offset=0;offset<accounts.length;offset+=100) {
          const ids=accounts.slice(offset,offset+100).map((account:any)=>account.id);
          for(let from=0;;from+=1000) {
            const page=await supabase.from("drink_account_orders").select("*")
              .in("account_id",ids).order("created_at",{ascending:true}).range(from,from+999);
            if(page.error){ordersError=page.error;break;}
            (page.data||[]).forEach((order:any)=>{(grouped[order.account_id]||=[]).push(order);});
            if(!page.data||page.data.length<1000)break;
          }
          if(ordersError)break;
        }
      }
      if(!alive)return;
      if(ordersError && isTauriDesktop()) {
        try {
          const cachedOrders=await readLocalTableSnapshot<any>("drink_account_orders_archive");
          const ids=new Set(accounts.map((account:any)=>account.id));
          cachedOrders.filter((order:any)=>ids.has(order.account_id)).forEach((order:any)=>{(grouped[order.account_id]||=[]).push(order);});
          usedLocalHistory=true;
        } catch {
          setDrinkAccountsHistoryError("تم تحميل الحسابات لكن تعذر قراءة تفاصيلها المحلية.");
        }
      } else if(ordersError) {
        setDrinkAccountsHistoryError("تم تحميل الحسابات لكن تعذر تحميل تفاصيل بعض الطلبات: "+ordersError.message);
      }
      setClosedDrinkAccounts(accounts);
      setClosedDrinkAccountOrders(grouped);
      if(isTauriDesktop() && !usedLocalHistory && !ordersError) {
        try {
          await Promise.all([
            saveLocalTableSnapshot("drink_accounts_archive",accounts),
            saveLocalTableSnapshot("drink_account_orders_archive",Object.values(grouped).flat())
          ]);
        } catch(cacheError) { console.warn("BeBo closed drink history cache failed",cacheError); }
      }
      if(usedLocalHistory) setDrinkAccountsHistoryError("الاتصال بالسحابة غير متاح. تم عرض آخر سجل محفوظ محليًا.");
      setDrinkAccountsHistoryLoading(false);
    }
    loadClosedDrinkAccounts();
    return ()=>{alive=false;};
  },[profile,activeSection]);

  async function ensureDrinkAccount(type:"mohamed"|"external") {
    if (drinkAccounts[type]) return drinkAccounts[type];
    const actorId=await getDesktopActorUserId();
    if(!actorId)throw new Error("جلسة الدخول غير متاحة.");
    const operationId=newLocalUUID();
    const account={
      id:newLocalUUID(),account_type:type,opened_at:new Date().toISOString(),
      closed_at:null,created_by:actorId
    };
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("drink_accounts","insert",account,[],operationId);
      setDrinkAccounts(old=>({...old,[type]:account}));
      setDrinkAccountOrders(old=>({...old,[type]:[]}));
      return account;
    };
    if(isDesktopNetworkOffline()) return await applyLocal();

    const {data,error}=await supabase.rpc("apply_desktop_change",{
      p_operation_id:operationId,p_table:"drink_accounts",p_operation:"insert",p_payload:account
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        return await applyLocal();
      }
      if(error.code==="23505"){
        const retry=await supabase.from("drink_accounts").select("*")
          .eq("account_type",type).is("closed_at",null).maybeSingle();
        if(retry.data){
          setDrinkAccounts(old=>({...old,[type]:retry.data}));
          return retry.data;
        }
      }
      throw error;
    }
    setDesktopCloudUnavailable(false);
    const saved=data?.result||data;
    setDrinkAccounts(old=>({...old,[type]:saved}));
    setDrinkAccountOrders(old=>({...old,[type]:[]}));
    try{await upsertLocalCacheRows("drink_accounts",[saved]);}
    catch(cacheError){console.warn("BeBo drink account cache failed",cacheError);}
    return saved;
  }

  function addDrinkAccountDraft(type:"mohamed"|"external",itemId:string) {
    setDrinkAccountDrafts(old=>{
      const current=old[type]||[];
      const exists=current.find(x=>x.itemId===itemId);
      return {...old,[type]:exists
        ?current.map(x=>x.itemId===itemId?{...x,quantity:x.quantity+1}:x)
        :[...current,{itemId,quantity:1}]};
    });
  }

  function changeDrinkAccountDraftQuantity(type:"mohamed"|"external",itemId:string,delta:number) {
    setDrinkAccountDrafts(old=>{
      const current=old[type]||[];
      const next=current.map(x=>x.itemId===itemId?{...x,quantity:x.quantity+delta}:x).filter(x=>x.quantity>0);
      return {...old,[type]:next};
    });
  }

  async function saveDrinkAccountDraft(type:"mohamed"|"external") {
    if(drinkAccountSaving)return;
    const drafts=drinkAccountDrafts[type]||[];
    if(drafts.length===0)return;
    setDrinkAccountSaving(true);setDrinkAccountError("");
    try {
      const account=await ensureDrinkAccount(type);
      const accountHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("drink_accounts",account.id):false;
      const accountHasPendingOrders=isTauriDesktop()?await hasPendingLocalChange("drink_account_orders",account.id,"account_id"):false;
      const actorId=await getDesktopActorUserId();
      if(!actorId)throw new Error("جلسة الدخول غير متاحة.");
      const rows=drafts.flatMap(draft=>{
        const item=menuItems.find(x=>x.id===draft.itemId);
        return item?[{id:newLocalUUID(),account_id:account.id,menu_item_id:item.id,item_name:item.name_ar,quantity:draft.quantity,unit_price:Number(item.price),note:null,created_by:actorId,created_at:new Date().toISOString()}]:[];
      });
      if(rows.length!==drafts.length)throw new Error("menu_item_unavailable");
      const buildChanges=async(sourceRows:any[])=>Promise.all(sourceRows.map(async row=>({
        table:"drink_account_orders" as const,operation:"insert" as const,payload:row,
        additionalSnapshots:await buildFridgeMovementSnapshots({
          matchBy:"menu_item_id",matchId:row.menu_item_id,movementType:"account_sale",
          quantity:Number(row.quantity),sourceTable:"drink_account_orders",sourceId:row.id,
          createdBy:row.created_by,createdAt:row.created_at
        })
      })));
      let savedRows = rows;
      if (isDesktopNetworkOffline() || accountHasPendingCreate || accountHasPendingOrders) {
        const changes=await buildChanges(rows);
        await queueDesktopOfflineBatch(changes);
        const movements=changes.flatMap(change=>change.additionalSnapshots||[]).map(x=>x.payload);
        if(movements.length)setFridgeMovements(old=>[...old,...movements].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
      } else {
        const {data,error}=await supabase.from("drink_account_orders").insert(rows).select("*");
        if(error){
          if(isDesktopConnectivityError(error)){
            setDesktopCloudUnavailable(true);
            const changes=await buildChanges(rows);
            await queueDesktopOfflineBatch(changes);
            const movements=changes.flatMap(change=>change.additionalSnapshots||[]).map(x=>x.payload);
            if(movements.length)setFridgeMovements(old=>[...old,...movements].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
          }else throw error;
        }else{
          setDesktopCloudUnavailable(false);
          savedRows=data||[];
          try{
            const changes=await buildChanges(savedRows);
            const movements=changes.flatMap(change=>change.additionalSnapshots||[]).map(x=>x.payload);
            await Promise.all([
              upsertLocalCacheRows("drink_account_orders",savedRows),
              ...(movements.length?[upsertLocalCacheRows("fridge_stock_movements",movements)]:[])
            ]);
            if(movements.length)setFridgeMovements(old=>[...old,...movements].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
          }catch(cacheError){console.warn("BeBo drink-account order cache failed",cacheError);}
        }
      }
      setDrinkAccountOrders(old=>({...old,[type]:[...(old[type]||[]),...savedRows]}));
      setDrinkAccountDrafts(old=>({...old,[type]:[]}));
      setDrinkAccountReviewOpen(false);
      setDrinkAccountModalType(null);
    } catch {
      setDrinkAccountError("تعذر إضافة الطلبات. راجع المنيو وحاول مرة أخرى.");
    } finally {
      setDrinkAccountSaving(false);
    }
  }

  async function confirmCloseDrinkAccount() {
    const type=drinkAccountClosingReview;
    if(!type||drinkAccountSaving)return;
    const account=drinkAccounts[type];
    if(!account) {
      setDrinkAccountClosingReview(null);
      setDrinkAccountError("الحساب ده مش مفتوح حاليًا. حدّث الصفحة وحاول مرة أخرى.");
      return;
    }
    setDrinkAccountSaving(true);setDrinkAccountError("");setDrinkAccountNotice("");
    const closedAt=new Date().toISOString();
    const operationId=newLocalUUID();
    const patch={id:account.id,closed_at:closedAt};
    const archivedAccount={...account,closed_at:closedAt};
    const archivedOrders=(drinkAccountOrders[type]||[]).map((order:any)=>({
      table:"drink_account_orders_archive" as const,operation:"insert" as const,payload:order
    }));
    const accountHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("drink_accounts",account.id):false;
    const accountHasPendingOrders=isTauriDesktop()?await hasPendingLocalChange("drink_account_orders",account.id,"account_id"):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("drink_accounts","update",patch,[
        {table:"drink_accounts_archive",operation:"insert",payload:archivedAccount},
        ...archivedOrders
      ],operationId);
    };
    let closeError:any=null;
    if(isDesktopNetworkOffline()||accountHasPendingCreate||accountHasPendingOrders){
      try{await applyLocal();}catch(error){closeError=error;}
    }else{
      const {error}=await supabase.rpc("apply_desktop_change",{
        p_operation_id:operationId,p_table:"drink_accounts",p_operation:"update",p_payload:patch
      });
      if(error){
        if(isDesktopConnectivityError(error)){
          setDesktopCloudUnavailable(true);
          try{await applyLocal();}catch(queueError){closeError=queueError;}
        }else closeError=error;
      }else{
        setDesktopCloudUnavailable(false);
        try{
          await Promise.all([
            upsertLocalCacheRows("drink_accounts",[archivedAccount]),
            upsertLocalCacheRows("drink_accounts_archive",[archivedAccount]),
            ...(drinkAccountOrders[type]||[]).length
              ?[
                upsertLocalCacheRows("drink_account_orders",drinkAccountOrders[type]||[]),
                upsertLocalCacheRows("drink_account_orders_archive",drinkAccountOrders[type]||[])
              ]
              :[]
          ]);
        }catch(cacheError){console.warn("BeBo drink account archive cache failed",cacheError);}
      }
    }
    if(closeError) {
      setDrinkAccountError(closeError instanceof Error?closeError.message:"تعذر إغلاق الحساب. الطلبات محفوظة كما هي، حاول مرة أخرى.");
    } else {
      setDrinkAccounts(old=>({...old,[type]:null}));
      setDrinkAccountOrders(old=>({...old,[type]:[]}));
      setDrinkAccountNotice(type==="mohamed"
        ?"تم حفظ حساب محمد الحلاق وإغلاقه. الحساب الجديد هيبدأ مع أول إضافة جاية."
        :"تم حفظ الحساب الخارجي وإغلاقه. الحساب الجديد هيبدأ مع أول إضافة جاية.");
      setDrinkAccountClosingReview(null);
    }
    setDrinkAccountSaving(false);
  }

  async function deleteDrinkAccountOrder(type:"mohamed"|"external",order:any) {
    if(!isOwner)return;
    if(!window.confirm("حذف الطلب ده؟"))return;
    const movementSnapshots=order.menu_item_id
      ?await buildFridgeMovementSnapshots({
        matchBy:"menu_item_id",matchId:order.menu_item_id,movementType:"account_return",
        quantity:Number(order.quantity),sourceTable:"drink_account_orders_deleted",sourceId:order.id,
        createdBy:order.created_by,createdAt:order.created_at
      }):[];
    const movementRows=movementSnapshots.map(x=>x.payload);
    const operationId=newLocalUUID();
    const recordHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("drink_account_orders",order.id):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("drink_account_orders","delete",{id:order.id},movementSnapshots,operationId);
      setDrinkAccountOrders(old=>({...old,[type]:(old[type]||[]).filter(x=>x.id!==order.id)}));
      if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
    };
    if(isDesktopNetworkOffline()||recordHasPendingCreate){
      try{await applyLocal();}catch{setDrinkAccountError("تعذر حذف الطلب محليًا.");}
      return;
    }
    const {error}=await supabase.rpc("apply_desktop_change",{
      p_operation_id:operationId,p_table:"drink_account_orders",p_operation:"delete",p_payload:{id:order.id}
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{await applyLocal();}catch{setDrinkAccountError("الاتصال انقطع وتعذر حفظ الحذف محليًا.");}
      }else setDrinkAccountError("تعذر حذف الطلب.");
    }else{
      setDesktopCloudUnavailable(false);
      setDrinkAccountOrders(old=>({...old,[type]:(old[type]||[]).filter(x=>x.id!==order.id)}));
      try{
        await Promise.all([
          applyLocalChangeToSnapshot({table:"drink_account_orders",operation:"delete",payload:{id:order.id}}),
          ...(movementRows.length?[upsertLocalCacheRows("fridge_stock_movements",movementRows)]:[])
        ]);
        if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
      }catch(cacheError){console.warn("BeBo drink-account order delete cache failed",cacheError);}
    }
  }

  async function addFridgeItem() {
    if (!isAdmin) { setFridgeError("إضافة أصناف الجرد متاحة للأدمن فقط."); return; }
    const name=fridgeNewName.trim();
    const openingQuantity=Number(fridgeNewOpeningQuantity);
    const price=Number(fridgeNewPrice);
    const category=fridgeNewCategory.trim();
    if(!name){setFridgeError("اكتب اسم الصنف الأول.");return;}
    if(!category){setFridgeError("اختار قسم الصنف في المنيو.");return;}
    if(fridgeNewPrice.trim()===""||!Number.isFinite(price)||price<0){setFridgeError("اكتب سعرًا صحيحًا للصنف.");return;}
    if(!Number.isInteger(openingQuantity)||openingQuantity<0){setFridgeError("اكتب عددًا صحيحًا من صفر أو أكثر.");return;}

    setFridgeSaving(true);setFridgeError("");
    try{
      const actorId=await getDesktopActorUserId();
      if(isTauriDesktop()&&!actorId)throw new Error("جلسة الدخول غير متاحة.");
      const now=new Date().toISOString();
      const menuItem={
        id:newLocalUUID(),name_ar:name,category_ar:category,price,is_active:true,created_at:now
      };
      const inventoryItem={
        id:newLocalUUID(),name,product_id:fridgeNewProductId||null,
        menu_item_id:menuItem.id,is_active:true,created_at:now
      };
      const openingMovement=openingQuantity>0?{
        id:newLocalUUID(),item_id:inventoryItem.id,movement_type:"opening",
        quantity:openingQuantity,period_month:fridgeMonth+"-01",
        source_table:null,source_id:null,notes:null,created_by:actorId,created_at:now
      }:null;

      if(isTauriDesktop()){
        const changes:any[]=[
          {table:"bebo_menu",operation:"insert",payload:menuItem},
          {table:"fridge_inventory_items",operation:"insert",payload:inventoryItem}
        ];
        if(openingMovement)changes.push({table:"fridge_stock_movements",operation:"insert",payload:openingMovement});

        const queueRemaining=async(from:number)=>{
          await queueDesktopOfflineBatch(changes.slice(from));
          setDesktopCloudUnavailable(true);
        };
        if(isDesktopNetworkOffline()){
          await queueRemaining(0);
        }else{
          let completed=0;
          for(let i=0;i<changes.length;i++){
            const change=changes[i];
            const {data,error}=await supabase.rpc("apply_desktop_change",{
              p_operation_id:newLocalUUID(),p_table:change.table,p_operation:change.operation,p_payload:change.payload
            });
            if(error){
              if(isDesktopConnectivityError(error)){
                await queueRemaining(i);
                break;
              }
              if(error.code==="23505")throw new Error("الصنف موجود بالفعل في المنيو أو جرد التلاجة.");
              throw new Error("تعذر إضافة الصنف: "+(error.message||"راجع الصلاحيات."));
            }
            completed++;
            setDesktopCloudUnavailable(false);
            try{await upsertLocalCacheRows(change.table,[change.payload]);}
            catch(cacheError){console.warn("BeBo fridge item cache failed",cacheError);}
          }
        }
      }else{
        const {data:menuData,error:menuError}=await supabase.from("bebo_menu").insert({
          name_ar:name,category_ar:category,price,is_active:true
        }).select("id,category_ar,name_ar,price,is_active").single();
        if(menuError)throw new Error(menuError.code==="23505"?"الصنف موجود بالفعل في نفس قسم المنيو.":"تعذر إضافة الصنف للمنيو.");
        const {data:inventoryData,error:inventoryError}=await supabase.from("fridge_inventory_items").insert({
          name,product_id:fridgeNewProductId||null,menu_item_id:menuData.id,is_active:true
        }).select("*").single();
        if(inventoryError){
          await supabase.from("bebo_menu").delete().eq("id",menuData.id);
          throw new Error("تعذر ربط الصنف بجرد التلاجة، وتم التراجع عن إضافته للمنيو.");
        }
        setFridgeMenuItems(old=>[...old,menuData]);
        setFridgeItems(old=>[...old,inventoryData]);
        if(openingQuantity>0){
          const {data:movement,error:movementError}=await supabase.from("fridge_stock_movements").insert({
            item_id:inventoryData.id,movement_type:"opening",quantity:openingQuantity,
            period_month:fridgeMonth+"-01",created_by:actorId
          }).select("*").single();
          if(movementError)setFridgeError("اتضاف الصنف للمنيو والجرد، لكن تعذر حفظ رصيد البداية. استخدم إضافة كمية لتسجيل العدد.");
          else setFridgeMovements(old=>[...old,movement]);
        }
        setFridgeMovementItemId(old=>old||inventoryData.id);
        setFridgeNewName("");setFridgeNewOpeningQuantity("0");setFridgeNewPrice("");
        setFridgeNewCategory("");setFridgeNewProductId("");setFridgeAddModalOpen(false);
        setFridgeSaving(false);
        return;
      }

      setFridgeItems(old=>[...old,inventoryItem].sort((a,b)=>a.name.localeCompare(b.name,"ar")));
      setFridgeMenuItems(old=>[...old,menuItem].sort((a,b)=>a.category_ar.localeCompare(b.category_ar,"ar")||a.name_ar.localeCompare(b.name_ar,"ar")));
      if(openingMovement)setFridgeMovements(old=>[...old,openingMovement].sort((a,b)=>a.created_at.localeCompare(b.created_at)));
      setFridgeMovementItemId(old=>old||inventoryItem.id);
      setFridgeNewName("");setFridgeNewOpeningQuantity("0");setFridgeNewPrice("");
      setFridgeNewCategory("");setFridgeNewProductId("");setFridgeAddModalOpen(false);
    }catch(error){
      setFridgeError(error instanceof Error?error.message:"تعذر إضافة الصنف للمنيو والجرد.");
    }finally{setFridgeSaving(false);}
  }

  async function addFridgeMovement(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const quantity = Number(fridgeMovementQuantity);
    if (!fridgeMovementItemId || !Number.isInteger(quantity) || quantity < 1) {
      setFridgeError("اختار الصنف واكتب كمية صحيحة أكبر من صفر."); return;
    }
    setFridgeSaving(true); setFridgeError("");
    const itemHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("fridge_inventory_items",fridgeMovementItemId):false;
    if (isDesktopNetworkOffline()||itemHasPendingCreate) {
      try {
        const actorId=await getDesktopActorUserId();
        if(!actorId) throw new Error("جلسة الدخول غير متاحة.");
        const row={
          id:newLocalUUID(),item_id:fridgeMovementItemId,movement_type:"addition",quantity,
          period_month:fridgeMonth+"-01",source_table:null,source_id:null,notes:null,
          created_by:actorId,created_at:new Date().toISOString()
        };
        await queueDesktopOfflineChange("fridge_stock_movements","insert",row);
        setFridgeMovements(old=>[...old,row].sort((a,b)=>a.created_at.localeCompare(b.created_at)));
        setFridgeMovementQuantity("1");
      } catch(offlineError) {
        setFridgeError(offlineError instanceof Error?offlineError.message:"تعذر حفظ الحركة محليًا.");
      }
      setFridgeSaving(false);
      return;
    }
    const actorId=await getDesktopActorUserId();
    const row={
      id:newLocalUUID(),item_id:fridgeMovementItemId,movement_type:"addition",quantity,
      period_month:fridgeMonth+"-01",source_table:null,source_id:null,notes:null,
      created_by:actorId,created_at:new Date().toISOString()
    };
    const {data,error}=await supabase.from("fridge_stock_movements").insert(row).select("*").single();
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{
          if(!actorId)throw new Error("جلسة الدخول غير متاحة.");
          await queueDesktopOfflineChange("fridge_stock_movements","insert",row);
          setFridgeMovements(old=>[...old,row].sort((a,b)=>a.created_at.localeCompare(b.created_at)));
          setFridgeMovementQuantity("1");
        }catch(queueError){
          setFridgeError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ الحركة محليًا.");
        }
      }else setFridgeError("تعذر تسجيل الكمية. حاول مرة تانية.");
    }else{
      setDesktopCloudUnavailable(false);
      setFridgeMovements(old=>[...old,data].sort((a,b)=>a.created_at.localeCompare(b.created_at)));
      setFridgeMovementQuantity("1");
      try{await upsertLocalCacheRows("fridge_stock_movements",[data]);}
      catch(cacheError){console.warn("BeBo fridge movement cache failed",cacheError);}
    }
    setFridgeSaving(false);
  }

  async function saveFridgeStocktake() {
    if(!isOwner){setFridgeError("إنشاء وتعديل الجرد الفعلي متاح للمالك فقط.");return;}
    if(!fridgeItems.length){setFridgeError("أضف أصناف التلاجة الأول.");return;}
    const missing=fridgeItems.find(item=>fridgeActualCounts[item.id]===undefined||fridgeActualCounts[item.id].trim()==="");
    if(missing){setFridgeError("اكتب العدد الفعلي لكل الأصناف قبل حفظ الجرد.");return;}
    const invalid=fridgeItems.find(item=>!Number.isInteger(Number(fridgeActualCounts[item.id]))||Number(fridgeActualCounts[item.id])<0);
    if(invalid){setFridgeError("العدد الفعلي لازم يكون رقم صحيح من صفر أو أكثر.");return;}

    setFridgeSaving(true);setFridgeError("");
    try{
      const actorId=await getDesktopActorUserId();
      if(isTauriDesktop()&&!actorId)throw new Error("جلسة الدخول غير متاحة.");
      const period=fridgeMonth+"-01";
      const [cachedHeaders,cachedDetails]=isTauriDesktop()
        ?await Promise.all([
          readLocalTableSnapshot<any>("fridge_stocktakes"),
          readLocalTableSnapshot<any>("fridge_stocktake_items")
        ])
        :[[],[]] as any;
      let existingHeader=cachedHeaders.find((x:any)=>x.period_month===period)||null;
      let existingDetails=existingHeader
        ?cachedDetails.filter((x:any)=>x.stocktake_id===existingHeader.id):[];
      const pendingStocktakeHeader=isTauriDesktop()&&existingHeader
        ?await hasPendingLocalChange("fridge_stocktakes",existingHeader.id):false;
      const pendingStocktakeDetails=isTauriDesktop()
        ?(await Promise.all(existingDetails.map((row:any)=>hasPendingLocalChange("fridge_stocktake_items",row.id)))).some(Boolean)
        :false;
      const pendingFridgeItems=isTauriDesktop()
        ?(await Promise.all(fridgeItems.map((item:any)=>hasPendingLocalChange("fridge_inventory_items",item.id)))).some(Boolean)
        :false;
      const extraDependencies=new Set<string>();
      if(isTauriDesktop()){
        for(const item of fridgeItems){
          if(item.product_id&&await hasPendingLocalChange("sales",item.product_id,"product_id")) {
            extraDependencies.add("product:"+item.product_id);
          }
          if(item.menu_item_id){
            if(await hasPendingLocalChange("session_orders",item.menu_item_id,"menu_item_id") ||
               await hasPendingLocalChange("drink_account_orders",item.menu_item_id,"menu_item_id")) {
              extraDependencies.add("menu:"+item.menu_item_id);
            }
          }
          if(await hasPendingLocalChange("fridge_inventory_items",item.id) ||
             await hasPendingLocalChange("fridge_stock_movements",item.id,"item_id")) {
            extraDependencies.add("fridge-item:"+item.id);
          }
        }
      }
      let cloudUnavailable=isDesktopNetworkOffline()||pendingStocktakeHeader||pendingStocktakeDetails||pendingFridgeItems||extraDependencies.size>0;

      if(isTauriDesktop()&&!cloudUnavailable){
        const remoteHeader=await supabase.from("fridge_stocktakes").select("*").eq("period_month",period).maybeSingle();
        if(remoteHeader.error){
          if(isDesktopConnectivityError(remoteHeader.error)){
            cloudUnavailable=true;setDesktopCloudUnavailable(true);
          }else throw new Error("تعذر قراءة سجل الجرد: "+remoteHeader.error.message);
        }else{
          existingHeader=remoteHeader.data||existingHeader;
          if(existingHeader){
            const remoteDetails=await supabase.from("fridge_stocktake_items").select("*").eq("stocktake_id",existingHeader.id);
            if(remoteDetails.error){
              if(isDesktopConnectivityError(remoteDetails.error)){
                cloudUnavailable=true;setDesktopCloudUnavailable(true);
              }else throw new Error("تعذر قراءة تفاصيل الجرد: "+remoteDetails.error.message);
            }else{
              existingDetails=remoteDetails.data||[];
              await Promise.all([
                upsertLocalCacheRows("fridge_stocktakes",[existingHeader]),
                ...(existingDetails.length?[upsertLocalCacheRows("fridge_stocktake_items",existingDetails)]:[])
              ]);
            }
          }
        }
      }

      const countedAt=new Date().toISOString();
      const headerId=existingHeader?.id||newLocalUUID();
      const headerRow=existingHeader
        ?{id:headerId,counted_at:countedAt}
        :{id:headerId,period_month:period,counted_at:countedAt,created_by:actorId};
      const existingByItem=new Map(existingDetails.map((row:any)=>[row.item_id,row]));
      const detailRows=fridgeItems.map(item=>{
        const movements=fridgeMovements.filter(x=>x.item_id===item.id);
        const expected=movements.reduce((sum:number,m:any)=>sum+
          (m.movement_type==="opening"||m.movement_type==="addition"||m.movement_type==="sale_return"||m.movement_type==="room_return"||m.movement_type==="account_return"?Number(m.quantity):-Number(m.quantity)),0);
        const old:any=existingByItem.get(item.id);
        return old
          ?{id:old.id,stocktake_id:headerId,item_id:item.id,expected_quantity:expected,actual_quantity:Number(fridgeActualCounts[item.id]),__operation:"update"}
          :{id:newLocalUUID(),stocktake_id:headerId,item_id:item.id,expected_quantity:expected,actual_quantity:Number(fridgeActualCounts[item.id]),__operation:"insert"};
      });
      const queueDependencies=[...extraDependencies];
      const headerQueuePayload=cloudUnavailable&&queueDependencies.length
        ?{...headerRow,__bebo_dependencies:queueDependencies}:headerRow;
      const headerChange={table:"fridge_stocktakes",operation:existingHeader?"update":"insert",payload:headerQueuePayload};
      const detailChanges=detailRows.map(row=>{
        const {__operation,...payload}=row;
        const queuedPayload=cloudUnavailable&&queueDependencies.length
          ?{...payload,__bebo_dependencies:queueDependencies}:payload;
        return {table:"fridge_stocktake_items",operation:row.__operation,payload:queuedPayload};
      });
      const changes:any[]=[headerChange,...detailChanges];

      if(!isTauriDesktop()){
        const {data:header,error:headerError}=await supabase.from("fridge_stocktakes").upsert({
          period_month:period,counted_at:countedAt,created_by:actorId
        },{onConflict:"period_month"}).select("id").single();
        if(headerError||!header)throw new Error("تعذر حفظ سجل الجرد. راجع صلاحيات قاعدة البيانات.");
        const details=fridgeItems.map(item=>{
          const movements=fridgeMovements.filter(x=>x.item_id===item.id);
          const expected=movements.reduce((sum:number,m:any)=>sum+
            (m.movement_type==="opening"||m.movement_type==="addition"||m.movement_type==="sale_return"||m.movement_type==="room_return"||m.movement_type==="account_return"?Number(m.quantity):-Number(m.quantity)),0);
          return {stocktake_id:header.id,item_id:item.id,expected_quantity:expected,actual_quantity:Number(fridgeActualCounts[item.id])};
        });
        const {data,error}=await supabase.from("fridge_stocktake_items").upsert(details,{onConflict:"stocktake_id,item_id"}).select("*");
        if(error)throw new Error("تعذر حفظ أعداد الجرد الفعلي.");
        setFridgeStocktakeItems(data||details);
      }else if(cloudUnavailable){
        await queueDesktopOfflineBatch(changes);
        setFridgeStocktakeItems(detailRows.map(row=>{const {__operation,...payload}=row;return payload;}));
      }else{
        for(let index=0;index<changes.length;index++){
          const change=changes[index];
          const {data,error}=await supabase.rpc("apply_desktop_change",{
            p_operation_id:newLocalUUID(),p_table:change.table,p_operation:change.operation,p_payload:change.payload
          });
          if(error){
            if(isDesktopConnectivityError(error)){
              setDesktopCloudUnavailable(true);
              await queueDesktopOfflineBatch(changes.slice(index));
              break;
            }
            throw new Error("تعذر حفظ الجرد: "+(error.message||"راجع الصلاحيات."));
          }
          setDesktopCloudUnavailable(false);
          const saved=data?.result||data;
          try{await upsertLocalCacheRows(change.table,[saved]);}
          catch(cacheError){console.warn("BeBo stocktake cache failed",cacheError);}
        }
        setFridgeStocktakeItems(detailRows.map(row=>{const {__operation,...payload}=row;return payload;}));
      }
      const headerForCache={...headerRow,id:headerId,period_month:period,counted_at:countedAt};
      try{await upsertLocalCacheRows("fridge_stocktakes",[headerForCache]);}
      catch(cacheError){console.warn("BeBo stocktake header cache failed",cacheError);}
      setFridgeError("");
    }catch(error){
      setFridgeError(error instanceof Error?error.message:"تعذر حفظ الجرد الفعلي.");
    }finally{setFridgeSaving(false);}
  }

  async function addExpense(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isTauriDesktop() && isDesktopNetworkOffline()) {
      let cachedShift:any=null;
      try { cachedShift=JSON.parse(localStorage.getItem("bebo_active_cashier_shift")||"null"); } catch {}
      if (cachedShift?.status !== "open") {
        setExpensesError("افتح الوردية قبل تسجيل المصروف. لازم تكون الوردية مفتوحة حتى لو الإنترنت فاصل.");
        return;
      }
    }
    const amount = Number(expenseAmount);
    if (!expenseTitle.trim() || !Number.isFinite(amount) || amount <= 0) {
      setExpensesError("اكتب اسم المصروف ومبلغًا صحيحًا أكبر من صفر.");
      return;
    }
    setExpenseSaving(true);
    setExpensesError("");

    if(isTauriDesktop()){
      try{
        const actorId=await getDesktopActorUserId();
        if(!actorId)throw new Error("جلسة الدخول غير متاحة.");
        const operationId=newLocalUUID();
        const row={
          id:newLocalUUID(),title:expenseTitle.trim(),category:expenseCategory,amount,
          payment_method:expensePaymentMethod,notes:expenseNotes.trim()||null,
          created_by:actorId,created_at:new Date().toISOString()
        };
        const saveLocally=async()=>{
          await queueDesktopOfflineChange("expenses","insert",row,[],operationId);
          setExpenses(old=>[row,...old]);
        };
        if(isDesktopNetworkOffline()){
          await saveLocally();
        }else{
          const {data,error}=await supabase.rpc("apply_desktop_change",{
            p_operation_id:operationId,p_table:"expenses",p_operation:"insert",p_payload:row
          });
          if(error){
            if(isDesktopConnectivityError(error)){
              setDesktopCloudUnavailable(true);
              await saveLocally();
            }else{
              throw new Error("تعذر حفظ المصروف: "+(error.message||"راجع الاتصال والصلاحيات."));
            }
          }else{
            setDesktopCloudUnavailable(false);
            const saved=data?.result||data;
            setExpenses(old=>[saved,...old]);
            try{await upsertLocalCacheRows("expenses",[saved]);}
            catch(cacheError){console.warn("BeBo online expense cache failed",cacheError);}
          }
        }
        setExpenseTitle("");setExpenseAmount("");setExpenseNotes("");
        setExpensePaymentMethod("cash");setExpensesView("history");
      }catch(error){
        setExpensesError(error instanceof Error?error.message:"تعذر حفظ المصروف محليًا أو على السحابة.");
      }finally{
        setExpenseSaving(false);
      }
      return;
    }

    const {data:userData} = await supabase.auth.getUser();
    const {data,error} = await supabase.from("expenses").insert({
      title: expenseTitle.trim(), category: expenseCategory, amount,
      payment_method: expensePaymentMethod, notes: expenseNotes.trim() || null,
      created_by: userData.user?.id
    }).select("*").single();
    if (error) {
      setExpensesError("تعذر حفظ المصروف. تأكد من تنفيذ ملف إعداد المصروفات في قاعدة البيانات.");
    } else {
      setExpenses(old => [data,...old]);
      setExpenseTitle(""); setExpenseAmount(""); setExpenseNotes(""); setExpensePaymentMethod("cash");
      setExpensesView("history");
    }
    setExpenseSaving(false);
  }

  function editSale(sale:any) {
    if (!isOwner) return;
    setLedgerEdit({
      kind:"sale",id:sale.id,title:String(sale.product_name||""),category:String(sale.category||"other"),
      quantity:String(sale.quantity??1),unitPrice:String(sale.unit_price??0),amount:"",
      paymentMethod:sale.payment_method==="card"||sale.payment_method==="instapay"?sale.payment_method:"cash",
      notes:String(sale.notes||"")
    });
  }

  function editExpense(item:any) {
    if (!isOwner) return;
    setLedgerEdit({
      kind:"expense",id:item.id,title:String(item.title||""),category:String(item.category||"أخرى"),
      quantity:"1",unitPrice:"",amount:String(item.amount??0),
      paymentMethod:item.payment_method==="card"||item.payment_method==="instapay"?item.payment_method:"cash",
      notes:String(item.notes||"")
    });
  }

  async function saveLedgerEdit() {
    if (!isOwner || !ledgerEdit || ledgerEditSaving) return;
    const title=ledgerEdit.title.trim();
    if (!title) {
      if (ledgerEdit.kind==="sale") setSalesError("اكتب اسم الصنف.");
      else setExpensesError("اكتب اسم المصروف.");
      return;
    }
    setLedgerEditSaving(true);
    let table:"sales"|"expenses";
    let patch:Record<string,unknown>;
    if (ledgerEdit.kind==="sale") {
      const quantity=Number(ledgerEdit.quantity);
      const unitPrice=Number(ledgerEdit.unitPrice);
      if (!Number.isInteger(quantity)||quantity<1||!Number.isFinite(unitPrice)||unitPrice<=0) {
        setSalesError("راجع الكمية وسعر الوحدة.");setLedgerEditSaving(false);return;
      }
      table="sales";
      // total_amount is generated by PostgreSQL from quantity * unit_price.
      patch={
        product_name:title,quantity,unit_price:unitPrice,
        payment_method:ledgerEdit.paymentMethod,notes:ledgerEdit.notes.trim()||null
      };
      setSalesError("");
    } else {
      const amount=Number(ledgerEdit.amount);
      const category=ledgerEdit.category.trim();
      if (!category||!Number.isFinite(amount)||amount<=0) {
        setExpensesError("راجع نوع المصروف والمبلغ.");setLedgerEditSaving(false);return;
      }
      table="expenses";
      patch={title,category,amount,payment_method:ledgerEdit.paymentMethod,notes:ledgerEdit.notes.trim()||null};
      setExpensesError("");
    }

    if(isTauriDesktop()){
      const operationId=newLocalUUID();
      const payload={id:ledgerEdit.id,...patch};
      const originalSale=table==="sales"?sales.find((x:any)=>x.id===ledgerEdit.id):null;
      const newQuantity=table==="sales"?Number(patch.quantity):0;
      const oldQuantity=Number(originalSale?.quantity||0);
      const movementSnapshots=originalSale?.product_id&&newQuantity!==oldQuantity
        ?await buildFridgeMovementSnapshots({
          matchBy:"product_id",matchId:originalSale.product_id,
          movementType:newQuantity>oldQuantity?"sale":"sale_return",
          quantity:Math.abs(newQuantity-oldQuantity),sourceTable:"sales_adjustment",
          sourceId:newLocalUUID(),createdBy:originalSale.created_by,
          createdAt:originalSale.created_at
        }):[];
      const movementRows=movementSnapshots.map(x=>x.payload);
      const recordHasPendingCreate=await hasPendingLocalChange(table,ledgerEdit.id);
      const applyLocal=async()=>{
        await queueDesktopOfflineChange(table,"update",payload,movementSnapshots,operationId);
        if(table==="sales")setSales(old=>old.map(x=>x.id===ledgerEdit.id?{...x,...patch}:x));
        else setExpenses(old=>old.map(x=>x.id===ledgerEdit.id?{...x,...patch}:x));
        if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
      };
      try{
        if(isDesktopNetworkOffline()||recordHasPendingCreate){
          await applyLocal();
        }else{
          const {data,error}=await supabase.rpc("apply_desktop_change",{
            p_operation_id:operationId,p_table:table,p_operation:"update",p_payload:payload
          });
          if(error){
            if(isDesktopConnectivityError(error)){
              setDesktopCloudUnavailable(true);
              await applyLocal();
            }else throw error;
          }else{
            setDesktopCloudUnavailable(false);
            const saved=data?.result||data;
            if(table==="sales")setSales(old=>old.map(x=>x.id===ledgerEdit.id?saved:x));
            else setExpenses(old=>old.map(x=>x.id===ledgerEdit.id?saved:x));
            try{
              await Promise.all([
                upsertLocalCacheRows(table,[saved]),                ...(movementRows.length?[upsertLocalCacheRows("fridge_stock_movements",movementRows)]:[])
              ]);
              if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
            }catch(cacheError){console.warn("BeBo ledger edit cache failed",cacheError);}
          }
        }
        setLedgerEdit(null);
      }catch(error){
        const message=error instanceof Error?error.message:"تعذر تعديل العملية.";
        if(table==="sales")setSalesError("تعذر تعديل عملية البيع: "+message);
        else setExpensesError("تعذر تعديل المصروف: "+message);
      }finally{setLedgerEditSaving(false);}
      return;
    }

    if (ledgerEdit.kind==="sale") {
      const {data,error}=await supabase.from("sales").update(patch).eq("id",ledgerEdit.id).select("*").single();
      if (error) setSalesError("تعذر تعديل عملية البيع. راجع الاتصال والصلاحيات.");
      else {setSales(old=>old.map(x=>x.id===ledgerEdit.id?data:x));setLedgerEdit(null);}
    } else {
      const {data,error}=await supabase.from("expenses").update(patch).eq("id",ledgerEdit.id).select("*").single();
      if (error) setExpensesError("تعذر تعديل المصروف. راجع الاتصال والصلاحيات.");
      else {setExpenses(old=>old.map(x=>x.id===ledgerEdit.id?data:x));setLedgerEdit(null);}
    }
    setLedgerEditSaving(false);
  }

  async function deleteSale(sale:any) {
    if(!isOwner||!window.confirm("متأكد إنك عايز تحذف عملية البيع دي؟"))return;
    setSalesError("");
    try{
      const movementSnapshots=sale.product_id
        ?await buildFridgeMovementSnapshots({
          matchBy:"product_id",matchId:sale.product_id,movementType:"sale_return",
          quantity:Number(sale.quantity),sourceTable:"sales_deleted",sourceId:sale.id,
          createdBy:sale.created_by,createdAt:sale.created_at
        }):[];
      const movementRows=movementSnapshots.map(x=>x.payload);
      const operationId=newLocalUUID();
      const recordHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("sales",sale.id):false;
      const applyLocal=async()=>{
        await queueDesktopOfflineChange("sales","delete",{id:sale.id},movementSnapshots,operationId);
        setSales(old=>old.filter(x=>x.id!==sale.id));
        if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
      };
      if(isDesktopNetworkOffline()||recordHasPendingCreate){
        await applyLocal();return;
      }
      const {error}=await supabase.rpc("apply_desktop_change",{
        p_operation_id:operationId,p_table:"sales",p_operation:"delete",p_payload:{id:sale.id}
      });
      if(error){
        if(isDesktopConnectivityError(error)){
          setDesktopCloudUnavailable(true);
          await applyLocal();
        }else throw new Error("تعذر حذف عملية البيع. راجع صلاحيات قاعدة البيانات.");
      }else{
        setDesktopCloudUnavailable(false);
        setSales(old=>old.filter(x=>x.id!==sale.id));
        try{
          await Promise.all([
            applyLocalChangeToSnapshot({table:"sales",operation:"delete",payload:{id:sale.id}}),
            ...(movementRows.length?[upsertLocalCacheRows("fridge_stock_movements",movementRows)]:[])
          ]);
          if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
        }catch(cacheError){console.warn("BeBo sales delete cache failed",cacheError);}
      }
    }catch(error){
      setSalesError(error instanceof Error?error.message:"تعذر حذف عملية البيع.");
    }
  }

  async function deleteExpense(item:any) {
    if (!isOwner || !window.confirm("متأكد إنك عايز تحذف المصروف ده؟")) return;
    setExpensesError("");
    if(isTauriDesktop()){
      const operationId=newLocalUUID();
      const recordHasPendingCreate=await hasPendingLocalChange("expenses",item.id);
      const applyLocal=async()=>{
        await queueDesktopOfflineChange("expenses","delete",{id:item.id},[],operationId);
        setExpenses(old=>old.filter(x=>x.id!==item.id));
      };
      if(isDesktopNetworkOffline()||recordHasPendingCreate){
        try{await applyLocal();}catch(error){setExpensesError(error instanceof Error?error.message:"تعذر حذف المصروف محليًا.");}
        return;
      }
      const {error}=await supabase.rpc("apply_desktop_change",{
        p_operation_id:operationId,p_table:"expenses",p_operation:"delete",p_payload:{id:item.id}
      });
      if(error){
        if(isDesktopConnectivityError(error)){
          setDesktopCloudUnavailable(true);
          try{await applyLocal();}catch(queueError){setExpensesError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ الحذف محليًا.");}
        }else setExpensesError("تعذر حذف المصروف. راجع صلاحيات قاعدة البيانات.");
      }else{
        setDesktopCloudUnavailable(false);
        setExpenses(old=>old.filter(x=>x.id!==item.id));
        try{await applyLocalChangeToSnapshot({table:"expenses",operation:"delete",payload:{id:item.id}});}
        catch(cacheError){console.warn("BeBo expenses cache delete failed",cacheError);}
      }
      return;
    }
    const {error} = await supabase.from("expenses").delete().eq("id",item.id);
    if (error) setExpensesError("تعذر حذف المصروف. راجع صلاحيات قاعدة البيانات.");
    else setExpenses(old=>old.filter(x=>x.id!==item.id));
  }

  async function addSale(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSalesError("");
    if (isTauriDesktop() && isDesktopNetworkOffline()) {
      let cachedShift:any=null;
      try { cachedShift=JSON.parse(localStorage.getItem("bebo_active_cashier_shift")||"null"); } catch {}
      if (cachedShift?.status !== "open") {
        setSalesError("افتح الوردية قبل تسجيل البيع. لازم تكون الوردية مفتوحة حتى لو الإنترنت فاصل.");
        return;
      }
    }
    const quantity = Number(saleQuantity);
    const manual = saleProductId === "__manual__";
    const product = saleProducts.find(item => item.id === saleProductId);
    const amount = manual ? Number(saleManualAmount) : Number(product?.price);
    const productName = manual ? saleManualName.trim() : product?.name;
    if (!manual && !product) {
      setSalesError("اختار صنف صحيح من القائمة.");
      return;
    }
    if (!productName || !Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(amount) || amount <= 0) {
      setSalesError("راجع اسم الصنف والكمية والسعر.");
      return;
    }
    setSaleSaving(true);

    if (isTauriDesktop()) {
      try {
        const actorId=await getDesktopActorUserId();
        if(!actorId) throw new Error("جلسة الدخول غير متاحة.");
        const operationId=newLocalUUID();
        const row={
          id:newLocalUUID(),
          product_id:manual?null:product.id,
          product_name:productName,
          category:manual?"other":product.category,
          quantity,unit_price:amount,payment_method:salePaymentMethod,
          notes:saleNotes.trim()||null,created_by:actorId,created_at:new Date().toISOString()
        };
        const movementSnapshots=manual?[]:await buildFridgeMovementSnapshots({
          matchBy:"product_id",matchId:product.id,movementType:"sale",quantity,
          sourceTable:"sales",sourceId:row.id,createdBy:actorId,createdAt:row.created_at
        });
        const movementRows=movementSnapshots.map(change=>change.payload);
        const saveLocally=async()=>{
          await queueDesktopOfflineChange("sales","insert",row,movementSnapshots,operationId);
          setSales(old=>[row,...old]);
          if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
        };
        if(isDesktopNetworkOffline()){
          await saveLocally();
        }else{
          const {data,error}=await supabase.rpc("apply_desktop_change",{
            p_operation_id:operationId,p_table:"sales",p_operation:"insert",p_payload:row
          });
          if(error){
            if(isDesktopConnectivityError(error)){
              setDesktopCloudUnavailable(true);
              await saveLocally();
            }else{
              throw new Error(error.message?.includes("row-level security")
                ?"مش مسموح بتسجيل العملية بالحساب الحالي. راجع صلاحيات الموظفين."
                :"تعذر حفظ البيع: "+(error.message||"راجع البيانات والصلاحيات."));
            }
          }else{
            setDesktopCloudUnavailable(false);
            const saved=data?.result||data;
            setSales(old=>[saved,...old]);
            try{
              await Promise.all([
                upsertLocalCacheRows("sales",[saved]),
                ...(movementRows.length?[upsertLocalCacheRows("fridge_stock_movements",movementRows)]:[])
              ]);
              if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
            }catch(cacheError){console.warn("BeBo online sale cache failed",cacheError);}
          }
        }
        setSaleManualName("");setSaleManualAmount("");setSaleQuantity("1");
        setSaleNotes("");setSaleProductId("__manual__");setSalesView("history");
      }catch(error){
        setSalesError(error instanceof Error?error.message:"تعذر حفظ البيع محليًا أو على السحابة.");
      }finally{
        setSaleSaving(false);
      }
      return;
    }

    const {data:userData} = await supabase.auth.getUser();
    const payload = {
      product_id: manual ? null : product.id,
      product_name: productName,
      category: manual ? "other" : product.category,
      quantity,
      unit_price: amount,
      payment_method: salePaymentMethod,
      notes: saleNotes.trim() || null,
      created_by: userData.user?.id
    };
    const {data,error} = await supabase.from("sales").insert(payload).select("*").single();
    if (error) {
      setSalesError(error.message?.includes("row-level security")
        ? "مش مسموح بتسجيل العملية بالحساب الحالي. راجع صلاحيات الموظفين."
        : "تعذر حفظ البيع. راجع البيانات وحاول مرة أخرى.");
    } else {
      setSales(old => [data, ...old]);
      setSaleManualName("");
      setSaleManualAmount("");
      setSaleQuantity("1");
      setSaleNotes("");
      setSaleProductId("__manual__");
      setSalesView("history");
    }
    setSaleSaving(false);
  }

  async function addDevice() {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const name=newDeviceName.trim().toUpperCase();
    const hourlyRate=Number(newDeviceRate);
    if(!name) {setDeviceError("اكتب اسم الجهاز.");return;}
    if(!Number.isFinite(hourlyRate)||hourlyRate<1) {setDeviceError("اكتب سعر ساعة صحيح أكبر من صفر.");return;}
    if(devices.some(device=>device.name.toUpperCase()===name)) {setDeviceError("اسم الجهاز موجود بالفعل.");return;}

    setAddingDevice(true);setDeviceError("");
    const actorId=await getDesktopActorUserId();
    if(!actorId){setDeviceError("جلسة الدخول غير متاحة.");setAddingDevice(false);return;}
    const operationId=newLocalUUID();
    const now=new Date().toISOString();
    const row={
      id:newLocalUUID(),name,hourly_rate:hourlyRate,status:"available",
      session_started_at:null,session_mode:null,session_end_at:null,
      created_at:now,updated_at:now
    };
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("devices","insert",row,[],operationId);
      setDevices(old=>[...old,row].sort((a:any,b:any)=>{
        const an=String(a.name||"").trim().toUpperCase(),bn=String(b.name||"").trim().toUpperCase();
        const av=/\bVIP\b/.test(an),bv=/\bVIP\b/.test(bn);
        if(av!==bv)return av?1:-1;
        const ap=an.match(/^PS\s*([0-9]+)$/),bp=bn.match(/^PS\s*([0-9]+)$/);
        if(ap&&bp)return Number(ap[1])-Number(bp[1]);
        if(ap)return -1;if(bp)return 1;
        return an.localeCompare(bn,"en",{numeric:true});
      }));
      setDevicePrices(old=>({...old,[row.id]:String(row.hourly_rate)}));
      setSessionMode(old=>({...old,[row.id]:"open"}));
      setSessionMinutes(old=>({...old,[row.id]:"60"}));
    };
    try{
      if(isDesktopNetworkOffline()){
        await applyLocal();
      }else{
        const {data,error}=await supabase.rpc("apply_desktop_change",{
          p_operation_id:operationId,p_table:"devices",p_operation:"insert",p_payload:row
        });
        if(error){
          if(isDesktopConnectivityError(error)){
            setDesktopCloudUnavailable(true);
            await applyLocal();
          }else if(error.code==="23505"){
            throw new Error("اسم الجهاز موجود بالفعل.");
          }else{
            throw new Error("تعذر إضافة الجهاز: "+(error.message||"راجع الصلاحيات."));
          }
        }else{
          setDesktopCloudUnavailable(false);
          const saved=data?.result||data;
          setDevices(old=>[...old,saved].sort((a:any,b:any)=>{
            const an=String(a.name||"").trim().toUpperCase(),bn=String(b.name||"").trim().toUpperCase();
            const av=/\bVIP\b/.test(an),bv=/\bVIP\b/.test(bn);
            if(av!==bv)return av?1:-1;
            const ap=an.match(/^PS\s*([0-9]+)$/),bp=bn.match(/^PS\s*([0-9]+)$/);
            if(ap&&bp)return Number(ap[1])-Number(bp[1]);
            if(ap)return -1;if(bp)return 1;
            return an.localeCompare(bn,"en",{numeric:true});
          }));
          setDevicePrices(old=>({...old,[saved.id]:String(saved.hourly_rate)}));
          setSessionMode(old=>({...old,[saved.id]:"open"}));
          setSessionMinutes(old=>({...old,[saved.id]:"60"}));
          try{await upsertLocalCacheRows("devices",[saved]);}
          catch(cacheError){console.warn("BeBo new device cache failed",cacheError);}
        }
      }
      setNewDeviceName("");setNewDeviceRate("80");setDeviceAddModalOpen(false);
    }catch(error){
      setDeviceError(error instanceof Error?error.message:"تعذر إضافة الجهاز.");
    }finally{
      setAddingDevice(false);
    }
  }

  async function saveDevice(deviceId:string) {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const value = Number(devicePrices[deviceId]);
    if (!Number.isFinite(value) || value < 1) { setDeviceError("اكتب سعرًا صحيحًا أكبر من صفر."); return; }
    const operationId=newLocalUUID();
    const patch={id:deviceId,hourly_rate:value};
    const recordHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("devices",deviceId):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("devices","update",patch,[],operationId);
      setDevices(old=>old.map(d=>d.id===deviceId?{...d,hourly_rate:value}:d));
    };
    setSavingDevice(deviceId);setDeviceError("");
    try{
      if(isDesktopNetworkOffline()||recordHasPendingCreate){
        await applyLocal();
      }else{
        const {data,error}=await supabase.rpc("apply_desktop_change",{
          p_operation_id:operationId,p_table:"devices",p_operation:"update",p_payload:patch
        });
        if(error){
          if(isDesktopConnectivityError(error)){
            setDesktopCloudUnavailable(true);
            await applyLocal();
          }else throw new Error("تعذر حفظ السعر: "+(error.message||"راجع الصلاحيات."));
        }else{
          setDesktopCloudUnavailable(false);
          const saved=data?.result||data;
          setDevices(old=>old.map(d=>d.id===deviceId?saved:d));
          try{await upsertLocalCacheRows("devices",[saved]);}
          catch(cacheError){console.warn("BeBo device price cache failed",cacheError);}
        }
      }
    }catch(error){
      setDeviceError(error instanceof Error?error.message:"تعذر حفظ السعر.");
    }finally{
      setSavingDevice(null);
    }
  }

  async function changeDeviceStatus(deviceId:string,status:string) {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    setDeviceError("");
    const patch=status==="available"
      ?{id:deviceId,status,session_started_at:null,session_mode:null,session_end_at:null}
      :{id:deviceId,status};
    const operationId=newLocalUUID();
    const recordHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("devices",deviceId):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("devices","update",patch,[],operationId);
      setDevices(old=>old.map(d=>d.id===deviceId?{...d,...patch}:d));
    };
    try{
      if(isDesktopNetworkOffline()||recordHasPendingCreate){
        await applyLocal();
      }else{
        const {data,error}=await supabase.rpc("apply_desktop_change",{
          p_operation_id:operationId,p_table:"devices",p_operation:"update",p_payload:patch
        });
        if(error){
          if(isDesktopConnectivityError(error)){
            setDesktopCloudUnavailable(true);
            await applyLocal();
          }else throw new Error("تعذر تحديث حالة الجهاز: "+(error.message||"راجع الصلاحيات."));
        }else{
          setDesktopCloudUnavailable(false);
          const saved=data?.result||data;
          setDevices(old=>old.map(d=>d.id===deviceId?saved:d));
          try{await upsertLocalCacheRows("devices",[saved]);}
          catch(cacheError){console.warn("BeBo device status cache failed",cacheError);}
        }
      }
    }catch(error){
      setDeviceError(error instanceof Error?error.message:"تعذر تحديث حالة الجهاز.");
    }
  }

  async function startDeviceSession(device:any) {
    if (isTauriDesktop() && isDesktopNetworkOffline()) {
      let cachedShift:any=null;
      try { cachedShift=JSON.parse(localStorage.getItem("bebo_active_cashier_shift")||"null"); } catch {}
      if (cachedShift?.status !== "open") {
        setDeviceError("افتح الوردية قبل تشغيل أي روم. الوردية المفتوحة هي اللي هتجمع حساب الجلسة.");
        return;
      }
    }
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const mode = sessionMode[device.id] || "open";
    const minutes = Number(sessionMinutes[device.id] || 60);
    if (mode === "timed" && (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440)) {
      setDeviceError("حدد مدة صحيحة من دقيقة إلى 24 ساعة."); return;
    }
    if (device.status !== "available") {
      setDeviceError("الجهاز مش متاح لبدء جلسة جديدة."); return;
    }

    setDeviceError("");
    const actorId = await getDesktopActorUserId();
    if (!actorId) {
      setDeviceError("جلسة الدخول غير متاحة. اتصل بالإنترنت وسجّل الدخول مرة أخرى.");
      return;
    }

    // Keep one stable operation/session ID across the network request and any
    // local retry. If the server commits but its response is lost, the same
    // receipt returns the original session instead of starting a second one.
    const operationId = newLocalUUID();
    const sessionId = newLocalUUID();
    const startedAt = new Date().toISOString();
    const plannedEnd = mode === "timed" ? new Date(Date.now()+minutes*60000).toISOString() : null;
    const hourlyRate = Number(device.hourly_rate);
    const session = {
      id: sessionId, device_id: device.id, device_name: device.name,
      hourly_rate: hourlyRate, session_mode: mode,
      started_at: startedAt, planned_end_at: plannedEnd, ended_at: null,
      planned_duration_minutes: mode === "timed" ? minutes : null,
      paused_at: null, paused_duration_seconds: 0,
      play_charge: 0, drinks_charge: 0, total_charge: 0,
      discount_amount: 0, discount_reason: null, created_by: actorId,
      created_at: startedAt, __bebo_sync_action: "start_device_session"
    };
    const updatedDevice = {
      id: device.id, status: "busy", session_started_at: startedAt,
      session_mode: mode, session_end_at: plannedEnd
    };

    const deviceHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("devices",device.id):false;
    const applyLocal = async () => {
      await queueDesktopOfflineChange("device_sessions","insert",session,[{
        table:"devices",operation:"update",payload:updatedDevice
      }],operationId);
      setDevices(old=>old.map(d=>d.id===device.id?{...d,...updatedDevice}:d));
      setActiveSessions(old=>({...old,[device.id]:session}));
      setSessionOrders(old=>({...old,[sessionId]:[]}));
    };

    if (isDesktopNetworkOffline() || deviceHasPendingCreate) {
      try { await applyLocal(); }
      catch (offlineError) {
        setDeviceError(offlineError instanceof Error ? offlineError.message : "تعذر بدء الجلسة محليًا.");
      }
      return;
    }

    const {data,error} = await supabase.rpc("start_device_session_offline", {
      p_operation_id: operationId,
      p_device_id: device.id,
      p_session_id: sessionId,
      p_mode: mode,
      p_minutes: mode === "timed" ? minutes : null,
      p_started_at: startedAt,
      p_hourly_rate: hourlyRate
    });

    if (error) {
      if (isDesktopConnectivityError(error)) {
        setDesktopCloudUnavailable(true);
        try { await applyLocal(); }
        catch (offlineError) {
          setDeviceError(offlineError instanceof Error ? offlineError.message : "الاتصال انقطع وتعذر حفظ الجلسة محليًا.");
        }
      } else {
        setDeviceError(error.message?.includes("already") || error.message?.includes("غير متاح")
          ? "الجهاز مش متاح لبدء جلسة جديدة."
          : "تعذر بدء الجلسة. " + (error.message || "راجع الاتصال والصلاحيات."));
      }
      return;
    }
    if (!data?.session || !data?.device) {
      setDeviceError("استجابة بدء الجلسة غير مكتملة. حدّث الصفحة قبل أي محاولة أخرى.");
      return;
    }

    setDesktopCloudUnavailable(false);
    setDevices(old=>old.map(d=>d.id===device.id?data.device:d));
    setActiveSessions(old=>({...old,[device.id]:data.session}));
    setSessionOrders(old=>({...old,[data.session.id]:[]}));
    try {
      await Promise.all([
        upsertLocalCacheRows("devices",[data.device]),
        upsertLocalCacheRows("device_sessions",[data.session])
      ]);
    } catch (cacheError) { console.warn("BeBo session start cache failed",cacheError); }
  }

  function getElapsedSessionMs(session:any, at=clockNow) {
    if (!session?.started_at) return 0;
    const endAt=session.paused_at?Math.min(at,new Date(session.paused_at).getTime()):at;
    return Math.max(0,endAt-new Date(session.started_at).getTime()-Number(session.paused_duration_seconds||0)*1000);
  }

  async function pauseDeviceSession(device:any) {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const session=activeSessions[device.id];
    if(!session||session.paused_at)return;
    const actorId=await getDesktopActorUserId();
    if(!actorId){setDeviceError("جلسة الدخول غير متاحة.");return;}
    const pausedAt=new Date().toISOString();
    const operationId=newLocalUUID();
    const sessionPatch={paused_at:pausedAt};
    const devicePatch={session_end_at:null};
    const queuedPayload={
      id:session.id,device_id:device.id,...sessionPatch,
      __bebo_sync_action:"update_device_session",session_patch:sessionPatch,device_patch:devicePatch
    };
    const sessionHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("device_sessions",session.id):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("device_sessions","update",queuedPayload,[
        {table:"devices",operation:"update",payload:{id:device.id,...devicePatch}}
      ],operationId);
      setActiveSessions(old=>({...old,[device.id]:{...session,...sessionPatch}}));
      setDevices(old=>old.map(d=>d.id===device.id?{...d,...devicePatch}:d));
    };
    setDeviceError("");
    if(isDesktopNetworkOffline()||sessionHasPendingCreate){
      try{await applyLocal();}catch(error){setDeviceError(error instanceof Error?error.message:"تعذر إيقاف التايم محليًا.");}
      return;
    }
    const {data,error}=await supabase.rpc("update_device_session_offline",{
      p_operation_id:operationId,p_session_id:session.id,p_device_id:device.id,
      p_session_patch:sessionPatch,p_device_patch:devicePatch
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{await applyLocal();}catch(queueError){setDeviceError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ الإيقاف محليًا.");}
      }else setDeviceError("تعذر إيقاف التايم مؤقتًا: "+(error.message||"راجع الصلاحيات."));
      return;
    }
    setDesktopCloudUnavailable(false);
    setActiveSessions(old=>({...old,[device.id]:data.session}));
    setDevices(old=>old.map(d=>d.id===device.id?data.device:d));
    try{await Promise.all([upsertLocalCacheRows("device_sessions",[data.session]),upsertLocalCacheRows("devices",[data.device])]);}
    catch(cacheError){console.warn("BeBo pause cache failed",cacheError);}
  }

  async function resumeDeviceSession(device:any) {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const session=activeSessions[device.id];
    if(!session?.paused_at)return;
    const actorId=await getDesktopActorUserId();
    if(!actorId){setDeviceError("جلسة الدخول غير متاحة.");return;}
    const now=Date.now();
    const pausedSeconds=Number(session.paused_duration_seconds||0)+Math.max(0,Math.floor((now-new Date(session.paused_at).getTime())/1000));
    const plannedEnd=session.session_mode==="timed"&&session.planned_duration_minutes
      ?new Date(new Date(session.started_at).getTime()+Number(session.planned_duration_minutes)*60000+pausedSeconds*1000).toISOString()
      :null;
    const operationId=newLocalUUID();
    const sessionPatch={paused_at:null,paused_duration_seconds:pausedSeconds,planned_end_at:plannedEnd};
    const devicePatch={session_end_at:plannedEnd};
    const queuedPayload={
      id:session.id,device_id:device.id,...sessionPatch,
      __bebo_sync_action:"update_device_session",session_patch:sessionPatch,device_patch:devicePatch
    };
    const sessionHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("device_sessions",session.id):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("device_sessions","update",queuedPayload,[
        {table:"devices",operation:"update",payload:{id:device.id,...devicePatch}}
      ],operationId);
      setActiveSessions(old=>({...old,[device.id]:{...session,...sessionPatch}}));
      setDevices(old=>old.map(d=>d.id===device.id?{...d,...devicePatch}:d));
    };
    setDeviceError("");
    if(isDesktopNetworkOffline()||sessionHasPendingCreate){
      try{await applyLocal();}catch(error){setDeviceError(error instanceof Error?error.message:"تعذر استكمال التايم محليًا.");}
      return;
    }
    const {data,error}=await supabase.rpc("update_device_session_offline",{
      p_operation_id:operationId,p_session_id:session.id,p_device_id:device.id,
      p_session_patch:sessionPatch,p_device_patch:devicePatch
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{await applyLocal();}catch(queueError){setDeviceError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ الاستكمال محليًا.");}
      }else setDeviceError("تعذر استكمال التايم: "+(error.message||"راجع الصلاحيات."));
      return;
    }
    setDesktopCloudUnavailable(false);
    setActiveSessions(old=>({...old,[device.id]:data.session}));
    setDevices(old=>old.map(d=>d.id===device.id?data.device:d));
    try{await Promise.all([upsertLocalCacheRows("device_sessions",[data.session]),upsertLocalCacheRows("devices",[data.device])]);}
    catch(cacheError){console.warn("BeBo resume cache failed",cacheError);}
  }

  async function convertSessionToTimed(device:any,selectedMinutes?:number) {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const session=activeSessions[device.id];
    const minutes=Number(selectedMinutes??sessionConvertMinutes[device.id]??60);
    if(!session||!Number.isInteger(minutes)||minutes<1||minutes>1440){
      setDeviceError("حدد مدة صحيحة من دقيقة إلى 24 ساعة.");return;
    }
    const actorId=await getDesktopActorUserId();
    if(!actorId){setDeviceError("جلسة الدخول غير متاحة.");return;}
    const pausedNow=session.paused_at?Math.max(0,Math.floor((Date.now()-new Date(session.paused_at).getTime())/1000)):0;
    const totalPaused=Number(session.paused_duration_seconds||0)+pausedNow;
    const plannedEnd=new Date(new Date(session.started_at).getTime()+minutes*60000+totalPaused*1000).toISOString();
    const operationId=newLocalUUID();
    const sessionPatch={session_mode:"timed",planned_duration_minutes:minutes,planned_end_at:plannedEnd};
    const devicePatch={session_mode:"timed",session_end_at:session.paused_at?null:plannedEnd};
    const queuedPayload={
      id:session.id,device_id:device.id,...sessionPatch,
      __bebo_sync_action:"update_device_session",session_patch:sessionPatch,device_patch:devicePatch
    };
    const sessionHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("device_sessions",session.id):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("device_sessions","update",queuedPayload,[
        {table:"devices",operation:"update",payload:{id:device.id,...devicePatch}}
      ],operationId);
      setActiveSessions(old=>({...old,[device.id]:{...session,...sessionPatch}}));
      setDevices(old=>old.map(d=>d.id===device.id?{...d,...devicePatch}:d));
    };
    setDeviceError("");
    if(isDesktopNetworkOffline()||sessionHasPendingCreate){
      try{await applyLocal();}catch(error){setDeviceError(error instanceof Error?error.message:"تعذر تحويل الجلسة محليًا.");}
      return;
    }
    const {data,error}=await supabase.rpc("update_device_session_offline",{
      p_operation_id:operationId,p_session_id:session.id,p_device_id:device.id,
      p_session_patch:sessionPatch,p_device_patch:devicePatch
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{await applyLocal();}catch(queueError){setDeviceError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ تحويل الوقت محليًا.");}
      }else setDeviceError("تعذر تحويل الجلسة إلى وقت محدد: "+(error.message||"راجع الصلاحيات."));
      return;
    }
    setDesktopCloudUnavailable(false);
    setDevices(old=>old.map(d=>d.id===device.id?data.device:d));
    setActiveSessions(old=>({...old,[device.id]:data.session}));
    try{await Promise.all([upsertLocalCacheRows("device_sessions",[data.session]),upsertLocalCacheRows("devices",[data.device])]);}
    catch(cacheError){console.warn("BeBo session conversion cache failed",cacheError);}
    setDeviceError("");
  }

  async function addDrink(deviceId:string) {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const session=activeSessions[deviceId];
    const drafts=drinkDrafts[deviceId]||[];
    if(!session || drafts.length===0) { setDeviceError("اختار مشروب واحد على الأقل."); return; }
    setDrinkSaving(true);
    const sessionHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("device_sessions",session.id):false;
    if (isDesktopNetworkOffline() || sessionHasPendingCreate) {
      try {
        const actorId = await getDesktopActorUserId();
        if (!actorId) throw new Error("جلسة الدخول غير متاحة.");
        const rows = drafts.flatMap(draft=>{
          const item=menuItems.find(x=>x.id===draft.itemId);
          return item?[{
            id:newLocalUUID(),session_id:session.id,menu_item_id:item.id,item_name_ar:item.name_ar,
            unit_price:item.price,quantity:draft.quantity,created_by:actorId,created_at:new Date().toISOString()
          }]:[];
        });
        if(rows.length!==drafts.length) throw new Error("فيه صنف لم يعد متاحًا في المنيو.");
        const changes=await Promise.all(rows.map(async row=>({
          table:"session_orders" as const,operation:"insert" as const,payload:row,
          additionalSnapshots:await buildFridgeMovementSnapshots({
            matchBy:"menu_item_id",matchId:row.menu_item_id,movementType:"room_sale",
            quantity:Number(row.quantity),sourceTable:"session_orders",sourceId:row.id,
            createdBy:actorId,createdAt:row.created_at
          })
        })));
        await queueDesktopOfflineBatch(changes);
        const movementRows=changes.flatMap(change=>change.additionalSnapshots||[]);
        if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows.map(x=>x.payload)].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
        setSessionOrders(old=>({...old,[session.id]:[...(old[session.id]||[]),...rows]}));
        setDrinkDrafts(old=>({...old,[deviceId]:[]}));
        setDrinkReviewOpen(false);
        setDrinkModalDeviceId(null);
        setDeviceError("");
      } catch (offlineError) {
        setDeviceError(offlineError instanceof Error ? offlineError.message : "تعذر إضافة الطلب محليًا.");
      }
      setDrinkSaving(false);
      return;
    }
    const {data:userData}=await supabase.auth.getUser();
    const rows=drafts.flatMap(draft=>{
      const item=menuItems.find(x=>x.id===draft.itemId);
      return item?[{
        id:newLocalUUID(),session_id:session.id,menu_item_id:item.id,item_name_ar:item.name_ar,
        unit_price:item.price,quantity:draft.quantity,created_by:userData.user?.id,created_at:new Date().toISOString()
      }]:[];
    });
    if(rows.length!==drafts.length){
      setDrinkSaving(false);
      setDeviceError("فيه صنف لم يعد متاحًا في المنيو. راجع الطلب وحاول مرة أخرى.");
      return;
    }
    const {data,error}=await supabase.from("session_orders").insert(rows).select("*");
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{
          const changes=await Promise.all(rows.map(async row=>({
            table:"session_orders" as const,operation:"insert" as const,payload:row,
            additionalSnapshots:await buildFridgeMovementSnapshots({
              matchBy:"menu_item_id",matchId:row.menu_item_id,movementType:"room_sale",
              quantity:Number(row.quantity),sourceTable:"session_orders",sourceId:row.id,
              createdBy:row.created_by,createdAt:row.created_at
            })
          })));
          await queueDesktopOfflineBatch(changes);
          const movementRows=changes.flatMap(change=>change.additionalSnapshots||[]);
          if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows.map(x=>x.payload)].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
          setSessionOrders(old=>({...old,[session.id]:[...(old[session.id]||[]),...rows]}));
          setDrinkDrafts(old=>({...old,[deviceId]:[]}));
          setDrinkReviewOpen(false);setDrinkModalDeviceId(null);setDeviceError("");
        }catch(queueError){
          setDeviceError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ الطلب محليًا.");
        }
      }else{
        setDeviceError("تعذر إضافة الطلب. لم يتم اعتماد الطلبات، حاول مرة أخرى.");
      }
      setDrinkSaving(false);
      return;
    }
    setDesktopCloudUnavailable(false);
    setSessionOrders(old=>({...old,[session.id]:[...(old[session.id]||[]),...(data||[])]}));
    try{
      const movementRows=(await Promise.all((data||[]).map((row:any)=>buildFridgeMovementSnapshots({
        matchBy:"menu_item_id",matchId:row.menu_item_id,movementType:"room_sale",
        quantity:Number(row.quantity),sourceTable:"session_orders",sourceId:row.id,
        createdBy:row.created_by,createdAt:row.created_at
      })))).flat().map(x=>x.payload);
      await Promise.all([
        upsertLocalCacheRows("session_orders",data||[]),
        ...(movementRows.length?[upsertLocalCacheRows("fridge_stock_movements",movementRows)]:[])
      ]);
      if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
    }catch(cacheError){console.warn("BeBo session order cache failed",cacheError);}
    setDrinkDrafts(old=>({...old,[deviceId]:[]}));
    setDrinkReviewOpen(false);
    setDrinkModalDeviceId(null);
    setDeviceError("");
    setDrinkSaving(false);
  }

  function addDrinkDraft(deviceId:string,itemId:string) {
    setDrinkDrafts(old=>{
      const current=old[deviceId]||[];
      const exists=current.find(x=>x.itemId===itemId);
      return {...old,[deviceId]:exists
        ?current.map(x=>x.itemId===itemId?{...x,quantity:x.quantity+1}:x)
        :[...current,{itemId,quantity:1}]};
    });
  }

  function changeDrinkDraftQuantity(deviceId:string,itemId:string,delta:number) {
    setDrinkDrafts(old=>{
      const current=old[deviceId]||[];
      const next=current.map(x=>x.itemId===itemId?{...x,quantity:x.quantity+delta}:x).filter(x=>x.quantity>0);
      return {...old,[deviceId]:next};
    });
  }
  async function removeDrink(sessionId:string,orderId:string) {
    if(!isOwner){setDeviceError("حذف طلبات الروم متاح للمالك فقط.");return;}
    const order=(sessionOrders[sessionId]||[]).find((x:any)=>x.id===orderId);
    if(!order){setDeviceError("الطلب غير موجود في النسخة الحالية.");return;}
    const movementSnapshots=order.menu_item_id
      ?await buildFridgeMovementSnapshots({
        matchBy:"menu_item_id",matchId:order.menu_item_id,movementType:"room_return",
        quantity:Number(order.quantity),sourceTable:"session_orders_deleted",sourceId:order.id,
        createdBy:order.created_by,createdAt:order.created_at
      }):[];
    const movementRows=movementSnapshots.map(x=>x.payload);
    const operationId=newLocalUUID();
    const recordHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("session_orders",orderId):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("session_orders","delete",{id:orderId},movementSnapshots,operationId);
      setSessionOrders(old=>({...old,[sessionId]:(old[sessionId]||[]).filter(x=>x.id!==orderId)}));
      if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
    };
    if(isDesktopNetworkOffline()||recordHasPendingCreate){
      try{await applyLocal();}catch(error){setDeviceError(error instanceof Error?error.message:"تعذر حذف الطلب محليًا.");}
      return;
    }
    const {error}=await supabase.rpc("apply_desktop_change",{
      p_operation_id:operationId,p_table:"session_orders",p_operation:"delete",p_payload:{id:orderId}
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{await applyLocal();}catch(queueError){setDeviceError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ الحذف محليًا.");}
      }else setDeviceError("تعذر حذف الطلب.");
    }else{
      setDesktopCloudUnavailable(false);
      setSessionOrders(old=>({...old,[sessionId]:(old[sessionId]||[]).filter(x=>x.id!==orderId)}));
      try{
        await Promise.all([
          applyLocalChangeToSnapshot({table:"session_orders",operation:"delete",payload:{id:orderId}}),
          ...(movementRows.length?[upsertLocalCacheRows("fridge_stock_movements",movementRows)]:[])
        ]);
        if(movementRows.length)setFridgeMovements(old=>[...old,...movementRows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
      }catch(cacheError){console.warn("BeBo room order delete cache failed",cacheError);}
    }
  }

  async function saveMenuPrice(itemId:string) {
    if(!isAdmin){setDeviceError("تعديل الأسعار متاح للأدمن فقط.");return;}
    const price=Number(menuPrices[itemId]);
    if(!Number.isFinite(price)||price<0){setDeviceError("اكتب سعرًا صحيحًا.");return;}
    const current=menuItems.find(x=>x.id===itemId);
    if(!current){setDeviceError("الصنف غير موجود في القائمة.");return;}
    const recordHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("bebo_menu",itemId):false;
    const operationId=newLocalUUID();
    const patch={id:itemId,price};
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("bebo_menu","update",patch,[],operationId);
      setMenuItems(old=>old.map(x=>x.id===itemId?{...x,price}:x));
      setFridgeMenuItems(old=>old.map(x=>x.id===itemId?{...x,price}:x));
    };
    if(isDesktopNetworkOffline()||recordHasPendingCreate){
      try{await applyLocal();setDeviceError("");}
      catch(error){setDeviceError(error instanceof Error?error.message:"تعذر حفظ السعر محليًا.");}
      return;
    }
    const {data,error}=await supabase.rpc("apply_desktop_change",{
      p_operation_id:operationId,p_table:"bebo_menu",p_operation:"update",p_payload:patch
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{await applyLocal();setDeviceError("");}
        catch(queueError){setDeviceError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ السعر محليًا.");}
      }else setDeviceError("تعديل الأسعار متاح للأدمن فقط أو تعذر حفظ السعر.");
      return;
    }
    setDesktopCloudUnavailable(false);
    const saved=data?.result||data;
    setMenuItems(old=>old.map(x=>x.id===itemId?saved:x));
    setFridgeMenuItems(old=>old.map(x=>x.id===itemId?saved:x));
    try{await upsertLocalCacheRows("bebo_menu",[saved]);}
    catch(cacheError){console.warn("BeBo menu price cache failed",cacheError);}
    setDeviceError("");
  }

  async function addNewDrink() {
    const name=newDrinkName.trim();
    const price=Number(newDrinkPrice);
    const category=(newDrinkCategory==="__new__"?newCategoryName:newDrinkCategory).trim();
    if(!isAdmin){setDeviceError("إضافة الأصناف متاحة للأدمن فقط.");return;}
    if(!name||!category||newDrinkPrice.trim()===""||!Number.isFinite(price)||price<0){setDeviceError("اكتب اسم الصنف والقسم والسعر بشكل صحيح.");return;}
    setAddingDrink(true);setDeviceError("");
    const actorId=await getDesktopActorUserId();
    if(isTauriDesktop()&&!actorId){setDeviceError("جلسة الدخول غير متاحة.");setAddingDrink(false);return;}
    const operationId=newLocalUUID();
    const row={id:newLocalUUID(),category_ar:category,name_ar:name,price,is_active:true,created_at:new Date().toISOString()};
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("bebo_menu","insert",row,[],operationId);
      setMenuItems(old=>[...old,row].sort((a,b)=>a.category_ar.localeCompare(b.category_ar,"ar")||a.name_ar.localeCompare(b.name_ar,"ar")));
      setFridgeMenuItems(old=>[...old,row].sort((a,b)=>a.category_ar.localeCompare(b.category_ar,"ar")||a.name_ar.localeCompare(b.name_ar,"ar")));
      setMenuPrices(old=>({...old,[row.id]:String(row.price)}));
    };
    try{
      if(isTauriDesktop()){
        if(isDesktopNetworkOffline()){
          await applyLocal();
        }else{
          const {data,error}=await supabase.rpc("apply_desktop_change",{
            p_operation_id:operationId,p_table:"bebo_menu",p_operation:"insert",p_payload:row
          });
          if(error){
            if(isDesktopConnectivityError(error)){
              setDesktopCloudUnavailable(true);
              await applyLocal();
            }else if(error.code==="23505")throw new Error("الصنف ده موجود بالفعل في نفس القسم.");
            else throw new Error("إضافة الأصناف متاحة للأدمن فقط أو تعذر حفظ الصنف.");
          }else{
            setDesktopCloudUnavailable(false);
            const saved=data?.result||data;
            setMenuItems(old=>[...old,saved].sort((a,b)=>a.category_ar.localeCompare(b.category_ar,"ar")||a.name_ar.localeCompare(b.name_ar,"ar")));
            setFridgeMenuItems(old=>[...old,saved].sort((a,b)=>a.category_ar.localeCompare(b.category_ar,"ar")||a.name_ar.localeCompare(b.name_ar,"ar")));
            setMenuPrices(old=>({...old,[saved.id]:String(saved.price)}));
            try{await upsertLocalCacheRows("bebo_menu",[saved]);}
            catch(cacheError){console.warn("BeBo new menu item cache failed",cacheError);}
          }
        }
      }else{
        const {data,error}=await supabase.from("bebo_menu").insert({category_ar:category,name_ar:name,price,is_active:true}).select("id,category_ar,name_ar,price,is_active").single();
        if(error)throw new Error(error.code==="23505"?"الصنف ده موجود بالفعل في نفس القسم.":"تعذر إضافة الصنف. تأكد من البيانات والصلاحيات.");
        setMenuItems(old=>[...old,data].sort((a,b)=>a.category_ar.localeCompare(b.category_ar,"ar")||a.name_ar.localeCompare(b.name_ar,"ar")));
        setMenuPrices(old=>({...old,[data.id]:String(data.price)}));
      }
      setNewDrinkName("");setNewDrinkPrice("");setNewCategoryName("");setNewDrinkCategory("");
      setMenuAddModalOpen(false);
    }catch(error){
      setDeviceError(error instanceof Error?error.message:"تعذر إضافة الصنف.");
    }finally{setAddingDrink(false);}
  }


  async function saveManualAddition() {
    if(!manualAdditionTarget || manualAdditionSaving) return;
    const name=manualAdditionName.trim();
    const price=Number(manualAdditionPrice);
    if(!name || manualAdditionPrice.trim()==="" || !Number.isFinite(price) || price<0 || manualAdditionQuantity<1) {
      setDeviceError("اكتب اسم الإضافة وسعر صحيح وحدد الكمية."); return;
    }
    setManualAdditionSaving(true); setDeviceError(""); setDrinkAccountError("");
    try {
      const actorId=await getDesktopActorUserId();
      if(!actorId)throw new Error("جلسة الدخول غير متاحة.");
      if(manualAdditionTarget.kind==="device") {
        const session=activeSessions[manualAdditionTarget.id];
        if(!session)throw new Error("session_missing");
        const row={
          id:newLocalUUID(),session_id:session.id,menu_item_id:null,item_name_ar:name,
          unit_price:price,quantity:manualAdditionQuantity,created_by:actorId,created_at:new Date().toISOString()
        };
        if(isDesktopNetworkOffline()){
          await queueDesktopOfflineChange("session_orders","insert",row);
        }else{
          const {data,error}=await supabase.from("session_orders").insert(row).select("*").single();
          if(error){
            if(isDesktopConnectivityError(error)){
              setDesktopCloudUnavailable(true);
              await queueDesktopOfflineChange("session_orders","insert",row);
            }else throw error;
          }else{
            setDesktopCloudUnavailable(false);
            try{await upsertLocalCacheRows("session_orders",[data]);}
            catch(cacheError){console.warn("BeBo manual room order cache failed",cacheError);}
          }
        }
        setSessionOrders(old=>({...old,[session.id]:[...(old[session.id]||[]),row]}));
      } else {
        const type=manualAdditionTarget.type;
        const account=await ensureDrinkAccount(type);
        const row={
          id:newLocalUUID(),account_id:account.id,item_name:name,quantity:manualAdditionQuantity,
          unit_price:price,note:null,created_by:actorId,created_at:new Date().toISOString()
        };
        if(isDesktopNetworkOffline()){
          await queueDesktopOfflineChange("drink_account_orders","insert",row);
        }else{
          const {data,error}=await supabase.from("drink_account_orders").insert(row).select("*").single();
          if(error){
            if(isDesktopConnectivityError(error)){
              setDesktopCloudUnavailable(true);
              await queueDesktopOfflineChange("drink_account_orders","insert",row);
            }else throw error;
          }else{
            setDesktopCloudUnavailable(false);
            try{await upsertLocalCacheRows("drink_account_orders",[data]);}
            catch(cacheError){console.warn("BeBo manual drink-account cache failed",cacheError);}
          }
        }
        setDrinkAccountOrders(old=>({...old,[type]:[...(old[type]||[]),row]}));
      }
      setManualAdditionTarget(null);setManualAdditionName("");setManualAdditionPrice("");setManualAdditionQuantity(1);
    } catch(error) {
      const message=error instanceof Error?error.message:"تعذر حفظ الإضافة. راجع الاتصال وحاول مرة أخرى.";
      if(manualAdditionTarget.kind==="device")setDeviceError(message);else setDrinkAccountError(message);
    } finally { setManualAdditionSaving(false); }
  }

  async function finishDeviceSession(device:any) {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    const session=activeSessions[device.id];
    if(!session){setDeviceError("سجل الجلسة غير موجود. حدّث الصفحة وحاول مرة أخرى.");return;}
    if(pendingInvoice?.sessionId===session.id) return;
    const endedAt=new Date();
    const elapsedMs=getElapsedSessionMs(session,endedAt.getTime());
    const playCharge=Math.round((Number(session.hourly_rate)*Math.max(1,elapsedMs/3600000))*100)/100;
    const orders=sessionOrders[session.id]||[];
    const drinksCharge=Math.round(orders.reduce((sum:number,o:any)=>sum+Number(o.unit_price)*Number(o.quantity),0)*100)/100;
    const totalCharge=Math.round((playCharge+drinksCharge)*100)/100;
    setInvoiceDiscount("0"); setInvoiceDiscountReason("");
    setPendingInvoice({deviceId:device.id,sessionId:session.id,deviceName:device.name,startedAt:session.started_at,endedAt:endedAt.toISOString(),playCharge,drinksCharge,totalCharge,orders});
    setDeviceError("");
  }

  async function confirmCloseSession() {
    if (!isDesktopNetworkOffline() && !ensureDeviceOnlineForWrite()) return;
    if(!pendingInvoice) return;
    const discount=Number(invoiceDiscount);
    if(!Number.isFinite(discount)||discount<0||discount>pendingInvoice.totalCharge) {
      setDeviceError("الخصم لازم يكون من صفر وحتى إجمالي الفاتورة."); return;
    }

    setInvoiceSaving(true); setDeviceError("");
    const netTotal=Math.round((pendingInvoice.totalCharge-discount)*100)/100;
    const actorId=await getDesktopActorUserId();
    if(!actorId){
      setDeviceError("جلسة الدخول غير متاحة.");
      setInvoiceSaving(false);
      return;
    }
    const operationId=newLocalUUID();
    const closedSession={
      id:pendingInvoice.sessionId,session_id:pendingInvoice.sessionId,device_id:pendingInvoice.deviceId,
      ended_at:pendingInvoice.endedAt,
      play_charge:pendingInvoice.playCharge,drinks_charge:pendingInvoice.drinksCharge,
      total_charge:netTotal,discount_amount:discount,
      discount_reason:invoiceDiscountReason.trim()||null,
      __bebo_sync_action:"close_device_session"
    };
    const availableDevice={
      id:pendingInvoice.deviceId,status:"available",
      session_started_at:null,session_mode:null,session_end_at:null
    };
    const archivedOrders=(pendingInvoice.orders||[]).map((order:any)=>({
      table:"session_orders_archive" as const,operation:"insert" as const,payload:order
    }));
    const sessionHasPendingCreate=isTauriDesktop()?await hasPendingLocalChange("device_sessions",pendingInvoice.sessionId):false;
    const sessionHasPendingOrders=isTauriDesktop()?await hasPendingLocalChange("session_orders",pendingInvoice.sessionId,"session_id"):false;
    const applyLocal=async()=>{
      await queueDesktopOfflineChange("device_sessions","update",closedSession,[
        {table:"devices",operation:"update",payload:availableDevice},
        {table:"device_sessions_archive",operation:"insert",payload:closedSession},
        ...archivedOrders
      ],operationId);
      setDevices(old=>old.map(d=>d.id===pendingInvoice.deviceId?{...d,...availableDevice}:d));
      setActiveSessions(old=>{const next={...old};delete next[pendingInvoice.deviceId];return next;});
      setClosedInvoice({...pendingInvoice,discountAmount:discount,discountReason:invoiceDiscountReason.trim(),totalCharge:netTotal});
      setPendingInvoice(null);
    };
    if(isDesktopNetworkOffline()||sessionHasPendingCreate||sessionHasPendingOrders){
      try{await applyLocal();setDeviceError("");}
      catch(error){setDeviceError(error instanceof Error?error.message:"تعذر حفظ الفاتورة محليًا.");}
      setInvoiceSaving(false);
      return;
    }

    const {data,error}=await supabase.rpc("close_device_session_offline",{
      p_operation_id:operationId,
      p_session_id:pendingInvoice.sessionId,
      p_device_id:pendingInvoice.deviceId,
      p_ended_at:pendingInvoice.endedAt,
      p_play_charge:pendingInvoice.playCharge,
      p_drinks_charge:pendingInvoice.drinksCharge,
      p_discount_amount:discount,
      p_discount_reason:invoiceDiscountReason.trim()||null
    });
    if(error){
      if(isDesktopConnectivityError(error)){
        setDesktopCloudUnavailable(true);
        try{await applyLocal();setDeviceError("");}
        catch(queueError){setDeviceError(queueError instanceof Error?queueError.message:"الاتصال انقطع وتعذر حفظ الفاتورة محليًا.");}
      }else{
        setDeviceError("تعذر حفظ الفاتورة: "+(error.message||"راجع الاتصال والصلاحيات."));
      }
      setInvoiceSaving(false);
      return;
    }
    if(!data?.session||!data?.device){
      setDeviceError("استجابة إغلاق الفاتورة غير مكتملة. راجع حالة الجهاز قبل أي محاولة أخرى.");
      setInvoiceSaving(false);
      return;
    }

    setDesktopCloudUnavailable(false);
    setDevices(old=>old.map(d=>d.id===pendingInvoice.deviceId?data.device:d));
    setActiveSessions(old=>{const next={...old};delete next[pendingInvoice.deviceId];return next;});
    setClosedInvoice({...pendingInvoice,discountAmount:discount,discountReason:invoiceDiscountReason.trim(),totalCharge:netTotal});
    setPendingInvoice(null);
    try{
      await Promise.all([
        upsertLocalCacheRows("devices",[data.device]),
        upsertLocalCacheRows("device_sessions",[data.session]),
        upsertLocalCacheRows("device_sessions_archive",[data.session]),
        upsertLocalCacheRows("session_orders_archive",pendingInvoice.orders||[])
      ]);
    }catch(cacheError){console.warn("BeBo closed session cache failed",cacheError);}
    setInvoiceSaving(false);
  }

  function formatElapsed(start:string, at=clockNow) {
    const seconds=Math.max(0,Math.floor((at-new Date(start).getTime())/1000));
    return [Math.floor(seconds/3600),Math.floor((seconds%3600)/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
  }

  function formatRemaining(end:string) {
    const seconds=Math.max(0,Math.ceil((new Date(end).getTime()-clockNow)/1000));
    return [Math.floor(seconds/3600),Math.floor((seconds%3600)/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
  }

  function playAlarm(deviceId:string) {
    const key="bebo_alarm_"+deviceId;
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const beep=(at:number)=>{const osc=ctx.createOscillator();const gain=ctx.createGain();osc.connect(gain);gain.connect(ctx.destination);osc.frequency.value=880;gain.gain.setValueAtTime(0.0001,at);gain.gain.exponentialRampToValueAtTime(0.35,at+0.03);gain.gain.exponentialRampToValueAtTime(0.0001,at+0.35);osc.start(at);osc.stop(at+0.36);};
      ctx.resume().then(()=>{beep(ctx.currentTime);beep(ctx.currentTime+0.5);beep(ctx.currentTime+1);window.setTimeout(()=>ctx.close(),1800);});
      localStorage.setItem(key,"1");
    } catch { /* Audio may be blocked by browser settings. */ }
  }

  useEffect(() => {
    devices.forEach((d:any)=>{
      if(d.status==="busy" && d.session_mode==="timed" && d.session_end_at && !activeSessions[d.id]?.paused_at && clockNow>=new Date(d.session_end_at).getTime()) {
        const key="bebo_alarm_"+d.id+"_"+d.session_end_at;
        if(localStorage.getItem(key)!=="1") { playAlarm(d.id); localStorage.setItem(key,"1"); }
      }
    });
  },[clockNow,devices]);


  async function loadEmployees() {
    if (!isOwner) return;
    setEmployeeLoading(true); setEmployeeError(""); setEmployeeNotice("");
    const { data, error } = await supabase.functions.invoke("employee-management", { body: { action: "list" } });
    if (error) setEmployeeError("تعذر الاتصال بخدمة إدارة الموظفين. تأكد من نشر الخدمة الجديدة.");
    else if (data?.error) setEmployeeError(data.error);
    else setEmployees(data?.employees || []);
    setEmployeeLoading(false);
  }

  async function clearTestEmployees() {
    if (!isOwner || !window.confirm("تأكيد حذف جميع حسابات الموظفين الحالية؟ سيتم الحفاظ على حساب المالك، ولا يمكن التراجع عن الحذف.")) return;
    setEmployeeSaving(true); setEmployeeError(""); setEmployeeNotice("");
    const { data, error } = await supabase.functions.invoke("employee-management", { body: { action: "clear_all_employees" } });
    if (error || data?.error) {
      setEmployeeError(data?.error || "تعذر حذف حسابات الموظفين.");
    } else {
      setEmployees([]);
      setEditingEmployee(null); setEmployeeName(""); setEmployeeUsername(""); setEmployeePassword("");
      const removed = data?.deletedProfiles ?? 0;
      const leftovers = data?.authCleanupFailures?.length ?? 0;
      setEmployeeNotice("تم تنظيف " + removed + " سجل موظف قديم من قاعدة البيانات. حساب المالك محفوظ." + (leftovers ? " تعذر حذف " + leftovers + " حساب دخول قديم، لكنه لم يعد يحجز اسم المستخدم داخل النظام." : ""));
    }
    setEmployeeSaving(false);
  }

  async function saveEmployee(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!isOwner) return;
    setEmployeeSaving(true); setEmployeeError(""); setEmployeeNotice("");
    const payload = editingEmployee
      ? { action: "update", id: editingEmployee.id, full_name: employeeName.trim(), username: employeeUsername.trim().toLowerCase(), password: employeePassword, is_active: editingEmployee.is_active }
      : { action: "create", full_name: employeeName.trim(), username: employeeUsername.trim().toLowerCase(), password: employeePassword };
    const { data, error } = await supabase.functions.invoke("employee-management", { body: payload });
    if (error || data?.error) {
      let message = data?.error || error?.message || "تعذر حفظ بيانات الموظف.";
      try {
        const response = (error as any)?.context;
        if (response && typeof response.json === "function") {
          const errorBody = await response.clone().json();
          message = [errorBody?.error || message, errorBody?.details, errorBody?.code ? "Code: " + errorBody.code : ""].filter(Boolean).join(" — ");
        } else if (data?.details) {
          message = [message, data.details, data.code ? "Code: " + data.code : ""].filter(Boolean).join(" — ");
        }
      } catch { /* Keep the best available error message. */ }
      setEmployeeError(message);
    } else {
      if (editingEmployee) setEmployees(old => old.map(x => x.id === data.employee.id ? data.employee : x));
      else setEmployees(old => [data.employee, ...old]);
      setEmployeeNotice(editingEmployee ? "تم تحديث بيانات الموظف." : "تم إنشاء حساب الموظف بنجاح.");
      setEmployeeName(""); setEmployeeUsername(""); setEmployeePassword(""); setEditingEmployee(null);
    }
    setEmployeeSaving(false);
  }

  async function toggleEmployee(employee: any) {
    if (!isOwner) return;
    setEmployeeError(""); setEmployeeNotice("");
    const { data, error } = await supabase.functions.invoke("employee-management", {
      body: { action: "update", id: employee.id, full_name: employee.full_name, username: employee.username, password: "", is_active: !employee.is_active }
    });
    if (error || data?.error) setEmployeeError(data?.error || "تعذر تغيير حالة الحساب.");
    else {
      setEmployees(old => old.map(x => x.id === employee.id ? data.employee : x));
      setEmployeeNotice(data.employee.is_active ? "تم تفعيل الحساب." : "تم إيقاف الحساب.");
    }
  }

  function startEditEmployee(employee: any) {
    setEditingEmployee(employee); setEmployeeName(employee.full_name);
    setEmployeeUsername(employee.username || ""); setEmployeePassword("");
    setEmployeeError(""); setEmployeeNotice("");
    setEmployeeNotice("تم تحميل بيانات الموظف. غيّر كلمة المرور إذا أردت، ثم اضغط حفظ التعديلات.");
    window.requestAnimationFrame(() => employeeFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  useEffect(() => {
    if (profile?.role === "owner" && activeSection === "الموظفين") loadEmployees();
  }, [profile, activeSection]);

  async function logout() {
    try {
      if (desktopSyncPending > 0) {
        window.alert("فيه عمليات محفوظة ولسه ما اترفعتش. خلّص المزامنة الأول قبل تسجيل الخروج.");
        return;
      }
      if (isTauriDesktop() && isDesktopNetworkOffline()) {
        window.alert("لازم يرجع الإنترنت عشان نتحقق من الوردية ونقفلها قبل تسجيل الخروج.");
        return;
      }
      const {data:shift,error:shiftError}=await supabase
        .from("cashier_shifts").select("id,opened_by_username").eq("status","open").maybeSingle();
      if (shiftError) {
        window.alert("تعذر التأكد من حالة الوردية. مش هنسجل خروج قبل ما نضمن حفظ الحسابات.\n"+shiftError.message);
        return;
      }
      if (shift) {
        const {count:activeRooms,error:roomsError}=await supabase
          .from("device_sessions").select("id",{count:"exact",head:true}).is("ended_at",null);
        if (roomsError) {
          window.alert("تعذر التأكد إن كل الرومات مقفولة. جرّب مرة تانية قبل تسجيل الخروج.");
          return;
        }
        if ((activeRooms||0)>0) {
          window.alert("مينفعش تسجل خروج والوردية مفتوحة وفيه روم شغال. اقفل كل الرومات الأول.");
          setActiveSection("الأجهزة");
          return;
        }
        const rawCount=window.prompt(
          "كل الرومات مقفولة. قبل تسجيل الخروج هنقفل الوردية المفتوحة باسم "+(shift.opened_by_username||"اليوزر المسجل")+" .\nاكتب إجمالي النقدي الموجود معاك + التحويلات (إنستا باي / فيزا) بالجنيه:",
          ""
        );
        if (rawCount===null) return;
        if (rawCount.trim()==="" || !Number.isFinite(Number(rawCount)) || Number(rawCount)<0) {
          window.alert("اكتب إجماليًا صحيحًا للنقدي والتحويلات. الوردية ما زالت مفتوحة ولم يتم تسجيل الخروج.");
          return;
        }
        const {data:closedResult,error:closeError}=await supabase.rpc("close_cashier_shift",{
          p_shift_id:shift.id,p_counted_cash:Number(rawCount),p_notes:"إغلاق تلقائي عند تسجيل الخروج بعد التأكد من إغلاق كل الرومات."
        });
        if (closeError || !(closedResult?.shift||closedResult)?.id || (closedResult?.shift||closedResult).status!=="closed") {
          window.alert("تعذر قفل الوردية، لذلك لم يتم تسجيل الخروج.\n"+(closeError?.message||"الخادم لم يؤكد إغلاق الوردية."));
          return;
        }
        localStorage.removeItem("bebo_active_cashier_shift");
      }
      await supabase.auth.signOut();
      localStorage.removeItem("bebo_profile");
      localStorage.removeItem("bebo_profile_checked_at");
      localStorage.removeItem("bebo_actor_user_id");
      localStorage.removeItem("bebo_active_section");
      localStorage.removeItem("bebo_active_cashier_shift");
      setLoginFeedback("idle");
      setError("");
      setNotice("");
      setProfile(null);
      setUsername("");
      setPassword("");
    } catch (err:any) {
      window.alert("تعذر تسجيل الخروج بأمان: "+(err?.message||"خطأ غير معروف"));
    }
  }

  async function downloadFullBackup() {
    if (!isOwner || backupLoading) return;
    const tables = [
      {name:"devices",label:"الأجهزة والأسعار"},
      {name:"device_sessions",label:"الجلسات والفواتير"},
      {name:"session_orders",label:"طلبات الرومات"},
      {name:"sales",label:"المبيعات"},
      {name:"expenses",label:"المصروفات"},
      {name:"bebo_menu",label:"قائمة المنيو"},
      {name:"products",label:"الأصناف"},
      {name:"fridge_inventory_items",label:"أصناف مخزون التلاجة"},
      {name:"fridge_stocktakes",label:"عمليات الجرد الفعلي"},
      {name:"fridge_stocktake_items",label:"تفاصيل الجرد الفعلي"},
      {name:"fridge_stock_movements",label:"حركة المخزون"},
      {name:"drink_accounts",label:"حسابات المشروبات"},
      {name:"drink_account_orders",label:"طلبات حسابات المشروبات"}
    ];
    setBackupLoading(true);
    setBackupError("");
    setBackupNotice("");
    setBackupProgress("بدء تجهيز النسخة الاحتياطية...");
    try {
      const exported:Record<string,any[]> = {};
      let totalRows = 0;
      for (let index=0;index<tables.length;index++) {
        const table=tables[index];
        setBackupProgress("جاري تصدير "+table.label+" ("+(index+1)+"/"+tables.length+")");
        const rows:any[]=[];
        for (let offset=0;;offset+=1000) {
          const {data,error}=await supabase.from(table.name).select("*").range(offset,offset+999);
          if (error) throw new Error("تعذر تصدير "+table.label+": "+error.message);
          const batch=data||[];
          rows.push(...batch);
          if (batch.length<1000) break;
        }
        exported[table.name]=rows;
        totalRows+=rows.length;
      }
      const exportedAt=new Date().toISOString();
      const backup={
        application:"BeBo PlayStation",
        backupVersion:1,
        exportedAt,
        note:"نسخة بيانات التشغيل. لا تشمل حسابات الدخول أو كلمات المرور.",
        tableCount:tables.length,
        totalRows,
        tables:exported
      };
      const blob=new Blob([JSON.stringify(backup,null,2)],{type:"application/json;charset=utf-8"});
      const url=window.URL.createObjectURL(blob);
      const link=document.createElement("a");
      const stamp=new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date()).replace(" ","_").replace(/:/g,"-");
      link.href=url;
      link.download="BeBo-Backup-"+stamp+".json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(()=>window.URL.revokeObjectURL(url),1500);
      setBackupNotice("تم تنزيل النسخة الاحتياطية بنجاح: "+tables.length+" جدول و"+totalRows.toLocaleString("ar-EG")+" سجل.");
      setBackupProgress("");
    } catch (error:any) {
      setBackupError(error?.message||"تعذر إنشاء النسخة الاحتياطية. لم يتم تنزيل ملف ناقص.");
      setBackupProgress("");
    } finally {
      setBackupLoading(false);
    }
  }

  if (profile) {
    const sections = [{name:"الرئيسية",icon:LayoutDashboard},{name:"الأجهزة",icon:Monitor},{name:"منيو بيبو",icon:ShoppingCart},{name:"الجلسات",icon:Timer},{name:"سجل حسابات المشروبات",icon:Receipt},{name:"المبيعات",icon:ShoppingCart},{name:"جرد التلاجة",icon:ShoppingCart},{name:"المصروفات",icon:Receipt},{name:"الخزنة والتقارير",icon:Wallet},...(isOwner?[{name:"الموظفين",icon:Users},{name:"النسخ الاحتياطي",icon:ShieldCheck}]:[])];
    const CurrentIcon = sections.find(x=>x.name===activeSection)?.icon || LayoutDashboard;
    const roomRevenue = cashReportSessions.reduce((sum:number,row:any)=>sum+Number(row.total_charge||0),0);
    const salesAmount = (method:string) => cashReportSales.filter((row:any)=>row.payment_method===method)
      .reduce((sum:number,row:any)=>sum+Number(row.total_amount||Number(row.unit_price||0)*Number(row.quantity||0)),0);
    const expensesAmount = (method:string) => cashReportExpenses.filter((row:any)=>row.payment_method===method)
      .reduce((sum:number,row:any)=>sum+Number(row.amount||0),0);
    const salesCash = salesAmount("cash"), salesCard = salesAmount("card"), salesInstapay = salesAmount("instapay");
    const expensesCash = expensesAmount("cash"), expensesCard = expensesAmount("card"), expensesInstapay = expensesAmount("instapay");
    const cashExpected = roomRevenue + salesCash - expensesCash;
    const reportMoney = (value:number) => value.toLocaleString("ar-EG",{minimumFractionDigits:2,maximumFractionDigits:2});
    const visibleClosedDrinkAccounts = drinkAccountsHistoryMonth
      ? closedDrinkAccounts.filter((account:any)=>cairoMonth(account.closed_at)===drinkAccountsHistoryMonth)
      : closedDrinkAccounts;
    const closedDrinkAccountsTotal = visibleClosedDrinkAccounts.reduce((sum:number,account:any)=>
      sum+(closedDrinkAccountOrders[account.id]||[]).reduce((subtotal:number,order:any)=>subtotal+Number(order.unit_price||0)*Number(order.quantity||0),0),0);
    const visibleArchivedSessions = archivedSessions.filter((session:any)=>{
      const monthMatches=!archiveMonth||cairoMonth(session.ended_at)===archiveMonth;
      const searchMatches=!archiveDeviceSearch.trim()||String(session.device_name||"").toLocaleLowerCase("ar").includes(archiveDeviceSearch.trim().toLocaleLowerCase("ar"));
      return monthMatches&&searchMatches;
    });
    const visibleSales = salesMonth ? sales.filter((row:any)=>cairoMonth(row.created_at)===salesMonth) : sales;
    const visibleExpenses = expensesMonth ? expenses.filter((row:any)=>cairoMonth(row.created_at)===expensesMonth) : expenses;
    const monthSalesTotal = visibleSales.reduce((sum:number,row:any)=>sum+Number(row.total_amount||Number(row.unit_price||0)*Number(row.quantity||0)),0);
    const monthSalesCash = visibleSales.filter((row:any)=>row.payment_method==="cash").reduce((sum:number,row:any)=>sum+Number(row.total_amount||Number(row.unit_price||0)*Number(row.quantity||0)),0);
    const monthSalesDigital = monthSalesTotal-monthSalesCash;
    const monthExpensesTotal = visibleExpenses.reduce((sum:number,row:any)=>sum+Number(row.amount||0),0);
    const monthExpensesCash = visibleExpenses.filter((row:any)=>row.payment_method==="cash").reduce((sum:number,row:any)=>sum+Number(row.amount||0),0);
    const fridgeReportRows = fridgeItems.map((item:any)=>{
      const moves=fridgeMovements.filter((m:any)=>m.item_id===item.id);
      const total=(type:string)=>moves.filter((m:any)=>m.movement_type===type).reduce((sum:number,m:any)=>sum+Number(m.quantity),0);
      const opening=total("opening"), additions=total("addition"), sold=total("sale"), roomSold=total("room_sale"), accountSales=total("account_sale");
      const returned=total("sale_return")+total("room_return")+total("account_return");
      const expectedRaw=opening+additions+returned-sold-roomSold-accountSales;
      const expected=expectedRaw;
      const counted=fridgeStocktakeItems.find((x:any)=>x.item_id===item.id);
      const actual=counted?Number(counted.actual_quantity):null;
      return {item,opening,additions,sold,roomSold,accountSales,returned,expected,expectedRaw,actual,difference:actual===null?null:expected-actual};
    });
    return <main className="dashboard" dir="rtl">
      <aside className={mobileMenu?"sidebar sidebar-open":"sidebar"}>
        <div className="side-brand"><div className="side-brand-icon"><Gamepad2/></div><div><b>BeBo <span>PlayStation</span></b><small>MANAGEMENT SYSTEM</small></div></div>
        <div className="side-caption">القائمة الرئيسية</div>
        <nav>{sections.map(item=>{const Icon=item.icon;return <button key={item.name} className={activeSection===item.name?"nav-item active":"nav-item"} onClick={()=>{setActiveSection(item.name);if(item.name==="المبيعات")setSalesView("history");if(item.name==="المصروفات")setExpensesView("history");setMobileMenu(false);}}><Icon size={19}/>{item.name}</button>;})}</nav>
        <div className="sidebar-bottom"><div className="user-mini"><div className="avatar">{profile.full_name.slice(0,1)}</div><div><b>{profile.full_name}</b><small>{profile.role==="owner"?"المالك":profile.role==="admin"?"الأدمن":"الموظف"}</small></div></div><button className="logout-button" onClick={logout}><LogOut size={17}/> تسجيل الخروج</button></div>
      </aside>
      <section className="dashboard-main">
        <header className="topbar"><button className="mobile-menu" onClick={()=>setMobileMenu(!mobileMenu)}><Menu/></button><div><h1>{activeSection}</h1><p>أهلاً بيك يا {profile.full_name}، نورت BeBo PlayStation</p></div><div className="topbar-actions"><button type="button" className="theme-toggle-button" onClick={()=>setColorTheme(current=>current==="midnight"?"classic":"midnight")} title="تبديل ألوان النظام"><Palette size={17}/><span>{colorTheme==="midnight"?"الألوان الأصلية":"ألوان الصورة"}</span></button>{isDesktopApp && <span className={`desktop-storage-indicator ${desktopStorageStatus}`} title="التخزين المحلي على جهاز الكاشير">{desktopStorageStatus==="ready"?"التخزين المحلي جاهز":desktopStorageStatus==="loading"?"تهيئة التخزين المحلي...":"تعذر تهيئة التخزين المحلي"}</span>}{isDesktopApp && isDesktopNetworkOffline() && <span className="desktop-network-indicator">غير متصل — العمل محليًا</span>}{isDesktopApp && desktopSyncPending>0 && <span className={`desktop-sync-indicator ${desktopSyncError?"error":"pending"}`} title={desktopSyncError || "عمليات محفوظة محليًا وتنتظر المزامنة"}>{desktopSyncError?"مزامنة معلقة بسبب خطأ":`عمليات معلقة: ${desktopSyncPending}`}</span>}<span className="live-indicator">النظام يعمل</span><Bell size={19}/></div></header>
        {activeSection==="الرئيسية"?<>
          <CashierShiftPanel pendingSync={desktopSyncPending} offline={isDesktopNetworkOffline()} />
          <div className="section-heading"><div><h2>نظرة عامة</h2><p>ملخص أقسام النظام</p></div></div>
          {dashboardError && <div className="device-error" role="alert">{dashboardError}</div>}
          <div className="stats-grid">
            <div className="stat-card"><Monitor/><span>الأجهزة</span><strong>{dashboardLoading?"...":dashboardStats.devices}</strong><small>إجمالي الأجهزة المسجلة</small></div>
            <div className="stat-card"><Timer/><span>الجلسات النشطة</span><strong>{dashboardLoading?"...":dashboardStats.activeSessions}</strong><small>جلسات مفتوحة حاليًا</small></div>
            <div className="stat-card"><ShoppingCart/><span>مبيعات اليوم</span><strong>{dashboardLoading?"...":reportMoney(dashboardStats.sales)+" ج"}</strong><small>المبيعات المباشرة اليوم</small></div>
            <div className="stat-card"><Wallet/><span>صافي اليوم</span><strong>{dashboardLoading?"...":reportMoney(dashboardStats.net)+" ج"}</strong><small>إيرادات الرومات والمبيعات بعد المصروفات</small></div>
          </div>
          <div className="section-heading"><div><h2>الوصول السريع</h2><p>اختار القسم اللي عايز تشتغل عليه</p></div></div>
          <div className="quick-grid">{sections.slice(1).map(item=>{const Icon=item.icon;return <button className="quick-card" key={item.name} onClick={()=>{setActiveSection(item.name);if(item.name==="المبيعات")setSalesView("history");if(item.name==="المصروفات")setExpensesView("history");}}><Icon size={23}/><b>{item.name}</b><small>فتح القسم ←</small></button>;})}</div>
        </>:activeSection==="الأجهزة"?<div className="devices-section">
          <div className="devices-intro"><div><h2>إدارة الأجهزة</h2><p>الأجهزة المسجلة — السعر الافتراضي 80 جنيه للساعة، ويمكنك تعديل سعر كل جهاز.</p></div><div className="device-intro-actions"><span>عدد الأجهزة: {devices.length}</span><button type="button" onClick={()=>{setDeviceError("");setNewDeviceName("");setNewDeviceRate("80");setDeviceAddModalOpen(true);}}>＋ إضافة جهاز</button></div></div>
          {deviceError && <div className="device-error" role="alert">{deviceError}</div>}
          {deviceLoading?<div className="devices-loading">جاري تحميل الأجهزة...</div>:<div className="devices-grid">{devices.map(device=><article className={`device-card ${activeSessions[device.id]?.paused_at?"device-card-paused":""}`} key={device.id}>
            <div className="device-card-head"><div className="device-icon"><Monitor/></div><span className={device.status==="available"?"device-status available":device.status==="maintenance"?"device-status maintenance":"device-status busy"}>{device.status==="available"?"متاح":device.status==="maintenance"?"صيانة":"مشغول"}</span></div>
            <h3>{device.name}</h3><p>سعر الساعة</p>
            <div className="device-price-edit"><input type="text" inputMode="decimal" value={devicePrices[device.id]??String(device.hourly_rate)} onChange={e=>setDevicePrices(old=>({...old,[device.id]:e.target.value}))}/><b>جنيه</b><button disabled={savingDevice===device.id} onClick={()=>saveDevice(device.id)}>{savingDevice===device.id?"حفظ...":"حفظ السعر"}</button></div>
            {device.status==="busy" && device.session_started_at ? <div className={`session-live ${activeSessions[device.id]?.paused_at?"session-live-paused":""}`}>{activeSessions[device.id]?.paused_at && <div className="paused-state-banner"><span className="paused-state-icon">Ⅱ</span><div><strong>التايم متوقف مؤقتًا</strong><small>الوقت والتكلفة متجمدين</small></div><span className="paused-state-dot"></span></div>}<strong>{device.session_mode==="timed"?"جلسة بوقت محدد":"جلسة مفتوحة"}</strong><span>الوقت: {(()=>{const session=activeSessions[device.id];const at=pendingInvoice?.deviceId===device.id?new Date(pendingInvoice.endedAt).getTime():clockNow;const elapsed=session?getElapsedSessionMs(session,at):Math.max(0,at-new Date(device.session_started_at).getTime());const seconds=Math.floor(elapsed/1000);return [Math.floor(seconds/3600),Math.floor((seconds%3600)/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");})()}</span><span>حساب اللعب الحالي: {((activeSessions[device.id]?.hourly_rate??device.hourly_rate)*Math.max(1,getElapsedSessionMs(activeSessions[device.id],pendingInvoice?.deviceId===device.id?new Date(pendingInvoice.endedAt).getTime():clockNow)/3600000)).toFixed(2)} جنيه</span>{activeSessions[device.id]?.paused_at ? <span className="time-left">التايم متوقف مؤقتًا — التكلفة متوقفة</span> : device.session_mode==="timed" && device.session_end_at && <span className={clockNow>=new Date(device.session_end_at).getTime()?"time-expired":"time-left"}>{clockNow>=new Date(device.session_end_at).getTime()?"انتهى الوقت":"متبقي "+formatRemaining(device.session_end_at)}</span>}
              {activeSessions[device.id] && <div className="session-start"><button type="button" className="duration-open-button" onClick={()=>{setDurationChoice(Number(activeSessions[device.id].planned_duration_minutes||60));setDurationModalDeviceId(device.id);}}>◷ تحويل المدة / تعديلها</button><button type="button" className={`start-session pause-resume-button ${activeSessions[device.id].paused_at?"is-paused":"is-running"}`} onClick={()=>activeSessions[device.id].paused_at?resumeDeviceSession(device):pauseDeviceSession(device)}>{activeSessions[device.id].paused_at?"▶ استكمال التايم":"⏸ إيقاف مؤقت"}</button></div>}
              {activeSessions[device.id] && <div className="room-orders"><b>طلبات الروم</b>{(sessionOrders[activeSessions[device.id].id]||[]).map((order:any)=><div className="room-order" key={order.id}><span>{order.item_name_ar} × {order.quantity}</span><strong>{(Number(order.unit_price)*Number(order.quantity)).toFixed(2)} ج</strong>{isOwner && <button type="button" onClick={()=>removeDrink(activeSessions[device.id].id,order.id)}>×</button>}</div>)}
              <div className="drink-add"><button type="button" onClick={()=>{setDrinkDrafts(old=>({...old,[device.id]:[]}));setDrinkReviewOpen(false);setDrinkModalDeviceId(device.id);}}>＋ إضافة مشروب للروم</button></div>
              <div className="drink-add manual-add-area"><button type="button" onClick={()=>{setManualAdditionTarget({kind:"device",id:device.id});setManualAdditionName("");setManualAdditionPrice("");setManualAdditionQuantity(1);}}>＋ إضافة بند يدوي</button></div>
              <div className="room-total"><span>إجمالي الطلبات</span><b>{(sessionOrders[activeSessions[device.id].id]||[]).reduce((sum:number,o:any)=>sum+Number(o.unit_price)*Number(o.quantity),0).toFixed(2)} ج</b></div>
              <div className="room-total"><span>الإجمالي الحالي شامل اللعب</span><b>{((activeSessions[device.id]?.hourly_rate??device.hourly_rate)*Math.max(1,getElapsedSessionMs(activeSessions[device.id],clockNow)/3600000)+(sessionOrders[activeSessions[device.id].id]||[]).reduce((sum:number,o:any)=>sum+Number(o.unit_price)*Number(o.quantity),0)).toFixed(2)} ج</b></div></div>}
              <button className="finish-session" onClick={()=>finishDeviceSession(device)}>مراجعة الحساب وإنهاء التايم</button></div> : device.status==="available" ? <div className="session-start"><label>نوع الجلسة</label><select value={sessionMode[device.id]||"open"} onChange={e=>setSessionMode(old=>({...old,[device.id]:e.target.value as "open"|"timed"}))}><option value="open">مفتوحة لحد ما أقفلها</option><option value="timed">بوقت محدد</option></select>{sessionMode[device.id]==="timed" && <><label>المدة بالدقائق</label><input type="number" min="1" max="1440" value={sessionMinutes[device.id]||"60"} onChange={e=>setSessionMinutes(old=>({...old,[device.id]:e.target.value}))}/></>}<button className="start-session" onClick={()=>startDeviceSession(device)}>▶ تشغيل التايم</button></div> : <div className="session-start"><label>حالة الجهاز</label><select value={device.status} onChange={e=>changeDeviceStatus(device.id,e.target.value)}><option value="available">متاح</option><option value="maintenance">صيانة</option></select></div>}
          </article>)}</div>}

          <div className="devices-intro"><div><h2>حسابات المشروبات المستقلة</h2><p>اختار المشروب من المنيو واضغط عليه لإضافته — من غير كتابة أو تايم.</p></div><span>حسابات منفصلة عن الرومات</span></div>
          {drinkAccountError&&<div className="device-error" role="alert">{drinkAccountError}</div>}
          {drinkAccountNotice&&<div className="drink-account-notice" role="status">{drinkAccountNotice}</div>}
          <div className="devices-grid drink-account-grid">
            {([{type:"mohamed",title:"محمد الحلاق",subtitle:"حساب مفتوح بدون مدة زمنية"},{type:"external",title:"خارجي",subtitle:"طلبات المشروبات التي تخرج خارج المكان"}] as const).map(({type,title,subtitle})=>{
              const account=drinkAccounts[type];
              const orders=drinkAccountOrders[type]||[];
              const total=orders.reduce((sum:number,o:any)=>sum+Number(o.unit_price)*Number(o.quantity),0);
              return <section className="device-card drink-account-card" key={type}>
                <div className="device-card-head"><div className="device-icon drink-account-icon"><ShoppingCart/></div><span className={`device-status ${account?"available":"maintenance"}`}>{account?"الحساب مفتوح":"جاهز للبدء"}</span></div><h3 className="drink-account-title">{title}</h3><p className="drink-account-subtitle">{subtitle}</p>
                <div className="drink-account-add-area">
                  <button type="button" className="drink-account-add-button manual-account-add-button" onClick={()=>{setManualAdditionTarget({kind:"account",type});setManualAdditionName("");setManualAdditionPrice("");setManualAdditionQuantity(1);}}>
                    <span>＋</span> إضافة بند يدوي
                  </button>
                  <button type="button" className="drink-account-add-button" disabled={drinkAccountSaving||menuItems.length===0} onClick={()=>{setDrinkAccountDrafts(old=>({...old,[type]:[]}));setDrinkAccountReviewOpen(false);setDrinkAccountModalType(type);}}>
                    <span>＋</span> إضافة مشروبات
                  </button>
                  <small>{menuItems.length===0?"لا توجد مشروبات مفعّلة في المنيو حاليًا.":"اختار المشروبات والكميات من المنيو عند الضغط على الزر."}</small>
                </div>
                <div className="drink-orders-panel"><div className="drink-orders-heading"><h4>الطلبات المضافة</h4><span>{orders.length} طلب</span></div>
                  {orders.length===0?<p>لسه مفيش طلبات في الحساب.</p>:<div className="sales-table-wrap"><table className="sales-table"><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th>{isOwner&&<th>حذف</th>}</tr></thead><tbody>{orders.map((o:any)=><tr key={o.id}><td>{o.item_name}</td><td>{o.quantity}</td><td>{Number(o.unit_price).toFixed(2)} ج</td><td>{(Number(o.unit_price)*Number(o.quantity)).toFixed(2)} ج</td>{isOwner&&<td><button type="button" onClick={()=>deleteDrinkAccountOrder(type,o)}>حذف</button></td>}</tr>)}</tbody></table></div>}
                  <div className="drink-account-total"><span>إجمالي الحساب</span><strong>{total.toFixed(2)} <small>جنيه</small></strong></div>
                  <button type="button" className="invoice-close-button" disabled={!account||drinkAccountSaving} onClick={()=>setDrinkAccountClosingReview(type)}>إغلاق الحساب وحفظه</button>
                </div>
              </section>;
            })}
          </div>
        
        </div>:activeSection==="منيو بيبو"?<div className="devices-section">
          <section className="menu-admin-panel">
            <div className="menu-admin-head"><div><h3>منيو بيبو كافيه</h3><p>إدارة الأصناف والأسعار — الموظفون يقدروا يضيفوا الطلبات من داخل الروم</p></div><span>{menuItems.length} صنف</span></div>
            {deviceError && <div className="device-error" role="alert">{deviceError}</div>}
            {deviceLoading?<div className="devices-loading">جاري تحميل المنيو...</div>:<>
              {isAdmin && <div className="simple-add-launch">
                <div><strong>إضافة صنف جديد</strong><small>اكتب الاسم والسعر واختار القسم.</small></div>
                <button type="button" onClick={()=>setMenuAddModalOpen(true)}>＋ إضافة مشروب أو صنف</button>
              </div>}
              {isAdmin && menuAddModalOpen && <div className="invoice-overlay" role="presentation">
                <section className="simple-item-modal" role="dialog" aria-modal="true" aria-labelledby="menu-add-title" onClick={e=>e.stopPropagation()}>
                  <div className="simple-item-modal-head"><div><span>BEBO MENU</span><h2 id="menu-add-title">إضافة صنف جديد</h2><p>3 بيانات بسيطة وهيظهر الصنف في المنيو فور الحفظ.</p></div><button type="button" disabled={addingDrink} onClick={()=>{setMenuAddModalOpen(false);setNewDrinkName("");setNewDrinkPrice("");setNewCategoryName("");setNewDrinkCategory("");}}>×</button></div>
                  <label>اسم المشروب أو الصنف<input autoFocus value={newDrinkName} onChange={e=>setNewDrinkName(e.target.value)} placeholder="مثال: شاي أو مياه"/></label>
                  <label>القسم<select value={newDrinkCategory} onChange={e=>setNewDrinkCategory(e.target.value)}><option value="">اختار القسم</option>{[...new Set(menuItems.map(item=>item.category_ar))].map(category=><option key={category} value={category}>{category}</option>)}<option value="__new__">＋ إنشاء قسم جديد</option></select></label>
                  {newDrinkCategory==="__new__" && <label>اسم القسم الجديد<input value={newCategoryName} onChange={e=>setNewCategoryName(e.target.value)} placeholder="اكتب اسم القسم"/></label>}
                  <label>السعر بالجنيه<input type="number" min="0" step="0.5" value={newDrinkPrice} onChange={e=>setNewDrinkPrice(e.target.value)} placeholder="مثال: 15"/></label>
                  <div className="simple-item-modal-actions"><button type="button" className="simple-item-cancel" disabled={addingDrink} onClick={()=>{setMenuAddModalOpen(false);setNewDrinkName("");setNewDrinkPrice("");setNewCategoryName("");setNewDrinkCategory("");}}>إلغاء</button><button type="button" className="simple-item-save" disabled={addingDrink} onClick={addNewDrink}>{addingDrink?"جاري الحفظ...":"حفظ الصنف"}</button></div>
                </section>
              </div>}
              {[...new Set(menuItems.map(item=>item.category_ar))].map(category=><div className="menu-category" key={category}>
                <h4>{category}</h4>
                <div className="menu-items-grid">{menuItems.filter(item=>item.category_ar===category).map(item=><div className="menu-item-row" key={item.id}>
                  <span>{item.name_ar}</span>
                  {isAdmin ? <><input type="number" min="0" step="0.5" value={menuPrices[item.id]??String(item.price)} onChange={e=>setMenuPrices(old=>({...old,[item.id]:e.target.value}))}/><b>ج</b><button onClick={()=>saveMenuPrice(item.id)}>حفظ</button></> : <strong>{item.price} ج</strong>}
                </div>)}</div>
              </div>)}
              {!isAdmin && <small className="menu-readonly-note">تعديل الأسعار متاح للأدمن فقط.</small>}
            </>}
          </section>
        </div>:activeSection==="الجلسات"?<div className="devices-section">
          <div className="devices-intro"><div><h2>سجل الجلسات المقفولة</h2><p>كل الجلسات القديمة محفوظة ومتقسمة حسب تاريخ الإغلاق — عرض فقط بدون تعديل أو حذف.</p></div><span>{visibleArchivedSessions.length} جلسة معروضة</span></div>
          {archiveError && <div className="device-error" role="alert">{archiveError}</div>}
          <div className="fridge-toolbar archive-filters">
            <label>الشهر<input type="month" value={archiveMonth} onChange={e=>setArchiveMonth(e.target.value)}/></label>
            <label className="archive-search-label">بحث باسم الجهاز<input type="search" value={archiveDeviceSearch} onChange={e=>setArchiveDeviceSearch(e.target.value)} placeholder="مثال: PS5 أو VIP"/></label>
            {(archiveMonth||archiveDeviceSearch)&&<button type="button" onClick={()=>{setArchiveMonth("");setArchiveDeviceSearch("");}}>عرض كل الجلسات</button>}
          </div>
          {archiveLoading?<div className="devices-loading">جاري تحميل سجل الجلسات...</div>:visibleArchivedSessions.length===0?<div className="devices-loading">{archivedSessions.length===0?"لسه مفيش جلسات مقفولة محفوظة.":"مفيش جلسات مطابقة للفلاتر المحددة."}</div>:<div className="archive-days">{Object.entries(visibleArchivedSessions.reduce((groups:Record<string,any[]>,session:any)=>{const key=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(session.ended_at));(groups[key] ||= []).push(session);return groups;},{})).sort(([a],[b])=>b.localeCompare(a)).map(([day,sessions])=>{
            const dayTotal=(sessions as any[]).reduce((sum:number,x:any)=>sum+Number(x.total_charge||0),0);
            return <section className="archive-day" key={day}>
              <div className="archive-day-head"><div><span>تاريخ اليوم</span><h3>{new Date(day+"T12:00:00").toLocaleDateString("ar-EG",{weekday:"long",year:"numeric",month:"long",day:"numeric",timeZone:"Africa/Cairo"})}</h3></div><div className="archive-day-summary"><b>{(sessions as any[]).length} جلسة</b><strong>{dayTotal.toFixed(2)} جنيه</strong></div></div>
              <div className="archive-list">{(sessions as any[]).map((session:any)=>{
                const orders=archivedOrders[session.id]||[];
                return <article className="archive-card" key={session.id}>
                  <div className="archive-card-head"><div><span className="archive-tag">جلسة محفوظة</span><h3>{session.device_name}</h3></div><strong>{Number(session.total_charge||0).toFixed(2)} جنيه</strong></div>
                  <div className="archive-dates"><span>البداية: {new Date(session.started_at).toLocaleString("ar-EG",{timeZone:"Africa/Cairo"})}</span><span>النهاية: {new Date(session.ended_at).toLocaleString("ar-EG",{timeZone:"Africa/Cairo"})}</span></div>
                  <div className="archive-charges"><div><span>حساب اللعب</span><b>{Number(session.play_charge||0).toFixed(2)} ج</b></div><div><span>المشروبات والطلبات</span><b>{Number(session.drinks_charge||0).toFixed(2)} ج</b></div></div>{Number(session.discount_amount||0)>0 && <div className="archive-charges"><div><span>الخصم {session.discount_reason?("("+session.discount_reason+")"):""}</span><b>{Number(session.discount_amount).toFixed(2)} ج</b></div></div>}
                  <div className="archive-orders"><b>تفاصيل الطلبات ({orders.length})</b>{orders.length?orders.map((order:any)=><div key={order.id}><span>{order.item_name_ar} × {order.quantity}</span><strong>{(Number(order.unit_price)*Number(order.quantity)).toFixed(2)} ج</strong></div>):<small>لا توجد طلبات في الجلسة.</small>}</div>
                  <div className="archive-readonly"><LockKeyhole size={14}/> سجل محفوظ — للعرض فقط</div>
                </article>;
              })}</div>
            </section>;
          })}</div>}
                </div>:activeSection==="سجل حسابات المشروبات"?<div className="devices-section drink-account-history-section">
          <div className="ledger-page-header">
            <div className="ledger-page-title"><span className="ledger-eyebrow">BEBO ACCOUNT ARCHIVE</span><h2>سجل حسابات المشروبات</h2><p>كل الحسابات التي تم إغلاقها محفوظة هنا مع الأصناف والكميات والإجمالي. السجل للعرض فقط.</p></div>
            <div className="ledger-page-actions"><span className="drink-account-history-count">{visibleClosedDrinkAccounts.length} حساب محفوظ</span></div>
          </div>
          {drinkAccountsHistoryError&&<div className="device-error" role="alert">{drinkAccountsHistoryError}</div>}
          <div className="fridge-toolbar drink-history-toolbar">
            <label>تصفية بالشهر<input type="month" value={drinkAccountsHistoryMonth} onChange={e=>setDrinkAccountsHistoryMonth(e.target.value)}/></label>
            {drinkAccountsHistoryMonth&&<button type="button" className="sales-show-all" onClick={()=>setDrinkAccountsHistoryMonth("")}>عرض كل الفترات</button>}
          </div>
          <div className="sales-summary-grid drink-history-summary">
            <div className="sales-summary-card"><span>إجمالي الحسابات</span><strong>{visibleClosedDrinkAccounts.length}</strong></div>
            <div className="sales-summary-card"><span>إجمالي الطلبات المحفوظة</span><strong>{visibleClosedDrinkAccounts.reduce((sum:number,account:any)=>sum+(closedDrinkAccountOrders[account.id]||[]).length,0)}</strong></div>
            <div className="sales-summary-card"><span>إجمالي قيمة الحسابات</span><strong>{reportMoney(closedDrinkAccountsTotal)} ج</strong></div>
          </div>
          {drinkAccountsHistoryLoading?<div className="devices-loading">جاري تحميل الحسابات القديمة...</div>:visibleClosedDrinkAccounts.length===0?<div className="ledger-empty-state"><span>📚</span><strong>{drinkAccountsHistoryMonth?"مفيش حسابات مقفولة في الشهر ده":"مفيش حسابات مقفولة محفوظة حتى الآن"}</strong><p>بعد إغلاق حساب محمد الحلاق أو الحساب الخارجي هتلاقيه هنا.</p></div>:<div className="drink-history-list">
            {visibleClosedDrinkAccounts.map((account:any)=>{
              const orders=closedDrinkAccountOrders[account.id]||[];
              const total=orders.reduce((sum:number,order:any)=>sum+Number(order.unit_price||0)*Number(order.quantity||0),0);
              const quantity=orders.reduce((sum:number,order:any)=>sum+Number(order.quantity||0),0);
              const title=account.account_type==="mohamed"?"محمد الحلاق":"خارجي";
              return <article className="drink-history-card" key={account.id}>
                <div className="drink-history-head">
                  <div><span className={"drink-history-type "+(account.account_type==="mohamed"?"mohamed":"external")}>{account.account_type==="mohamed"?"حساب محمد الحلاق":"حساب خارجي"}</span><h3>{title}</h3></div>
                  <div className="drink-history-total"><small>إجمالي الحساب</small><strong>{reportMoney(total)} ج</strong></div>
                </div>
                <div className="drink-history-meta"><span>فتح: {new Date(account.opened_at).toLocaleString("ar-EG",{timeZone:"Africa/Cairo"})}</span><span>إغلاق: {new Date(account.closed_at).toLocaleString("ar-EG",{timeZone:"Africa/Cairo"})}</span><span>{orders.length} طلب · {quantity} قطعة</span></div>
                <div className="drink-history-orders">
                  <div className="drink-history-orders-title">تفاصيل الطلبات</div>
                  {orders.length===0?<p>الحساب اتقفل من غير طلبات.</p>:orders.map((order:any)=><div className="drink-history-order" key={order.id}>
                    <div><strong>{order.item_name}</strong><small>{reportMoney(Number(order.unit_price||0))} ج × {order.quantity}</small>{order.note&&<small>ملاحظة: {order.note}</small>}</div>
                    <b>{reportMoney(Number(order.unit_price||0)*Number(order.quantity||0))} ج</b>
                  </div>)}
                </div>
                <div className="drink-history-readonly"><LockKeyhole size={14}/> حساب محفوظ ومغلق — لا يمكن تعديل الطلبات</div>
              </article>;
            })}
          </div>}
        </div>:activeSection==="جرد التلاجة"?<div className="devices-section fridge-section">
          <div className="devices-intro"><div><h2>جرد التلاجة</h2><p>متابعة المشروبات الساقعة والمياه — الخصم تلقائي من المبيعات وطلبات الرومات وحسابات المشروبات.</p></div><span>{fridgeItems.length} صنف</span></div>
          {fridgeError && <div className="device-error" role="alert">{fridgeError}</div>}
          <div className="fridge-toolbar">
            <label>الشهر
              <input type="month" value={fridgeMonth} onChange={e=>setFridgeMonth(e.target.value)}/>
            </label>
            <span>كل شهر له رصيد أول مدة تسجله بنفسك، ومفيش ترحيل تلقائي من الشهر السابق.</span>
          </div>
          {isAdmin && <section className="fridge-panel fridge-add-launch">
            <div><h3>إضافة صنف جديد</h3><p>اسم الصنف والقسم والسعر والكمية الموجودة، وربط المبيعات اختياري.</p></div>
            <button type="button" onClick={()=>setFridgeAddModalOpen(true)}>＋ إضافة صنف للمنيو والجرد</button>
          </section>}
          {isAdmin && fridgeAddModalOpen && <div className="invoice-overlay" role="presentation">
            <section className="simple-item-modal simple-fridge-modal" role="dialog" aria-modal="true" aria-labelledby="fridge-add-title" onClick={e=>e.stopPropagation()}>
              <div className="simple-item-modal-head"><div><span>BEBO INVENTORY</span><h2 id="fridge-add-title">إضافة صنف للمنيو والجرد</h2><p>املأ البيانات المطلوبة، والربط بمنتج المبيعات اختياري.</p></div><button type="button" disabled={fridgeSaving} onClick={()=>{setFridgeAddModalOpen(false);setFridgeNewName("");setFridgeNewPrice("");setFridgeNewCategory("");setFridgeNewProductId("");setFridgeNewOpeningQuantity("0");}}>×</button></div>
              <label>اسم الصنف<input autoFocus value={fridgeNewName} onChange={e=>setFridgeNewName(e.target.value)} placeholder="مثال: مياه"/></label>
              <label>قسم المنيو<select value={fridgeNewCategory} onChange={e=>setFridgeNewCategory(e.target.value)} required><option value="">اختار القسم</option>{[...new Set(fridgeMenuItems.map((item:any)=>item.category_ar))].map((category:any)=><option key={category} value={category}>{category}</option>)}</select></label>
              <label>ربط بمنتج المبيعات <small>اختياري — عشان البيع يخصم من المخزون تلقائيًا</small><select value={fridgeNewProductId} onChange={e=>setFridgeNewProductId(e.target.value)}><option value="">من غير ربط</option>{fridgeProducts.filter((product:any)=>!fridgeItems.some((item:any)=>item.product_id===product.id)).map((product:any)=><option key={product.id} value={product.id}>{product.name} — {Number(product.price).toFixed(2)} ج</option>)}</select></label>
              <div className="simple-fridge-pair"><label>السعر بالجنيه<input type="number" min="0" step="0.5" value={fridgeNewPrice} onChange={e=>setFridgeNewPrice(e.target.value)} placeholder="مثال: 15"/></label><label>الكمية الموجودة<input type="number" min="0" step="1" value={fridgeNewOpeningQuantity} onChange={e=>setFridgeNewOpeningQuantity(e.target.value)} placeholder="مثال: 24"/></label></div>
              <div className="simple-item-modal-actions"><button type="button" className="simple-item-cancel" disabled={fridgeSaving} onClick={()=>{setFridgeAddModalOpen(false);setFridgeNewName("");setFridgeNewPrice("");setFridgeNewCategory("");setFridgeNewProductId("");setFridgeNewOpeningQuantity("0");}}>إلغاء</button><button type="button" className="simple-item-save" disabled={fridgeSaving} onClick={addFridgeItem}>{fridgeSaving?"جاري الحفظ...":"حفظ الصنف"}</button></div>
              <small className="simple-item-footnote">تعديل السعر بعد الإضافة متاح من صفحة منيو بيبو.</small>
            </section>
          </div>}
          <section className="fridge-panel">
            <div className="sales-panel-title"><h3>إضافة كمية للتلاجة</h3><span>اختار الصنف واكتب الكمية اللي دخلت التلاجة</span></div>
            <form className="fridge-add-grid" onSubmit={addFridgeMovement}>
              <select value={fridgeMovementItemId} onChange={e=>setFridgeMovementItemId(e.target.value)} required>
                <option value="">اختار الصنف</option>
                {fridgeItems.map((item:any)=><option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              <input type="number" min="1" step="1" value={fridgeMovementQuantity} onChange={e=>setFridgeMovementQuantity(e.target.value)} placeholder="الكمية اللي دخلت" required/>
              <button type="submit" disabled={fridgeSaving || !fridgeItems.length}>{fridgeSaving?"جاري الحفظ...":"تسجيل الكمية"}</button>
            </form>
          </section>
          <section className="fridge-panel">
            <div className="sales-panel-title"><h3>ملخص حركة الشهر</h3><span>{fridgeMonth}</span></div>
            {fridgeLoading?<div className="devices-loading">جاري تحميل بيانات التلاجة...</div>:fridgeItems.length===0?<div className="devices-loading">مفيش أصناف في الجرد. الأدمن يقدر يضيف الأصناف ويربطها بالمبيعات والمنيو.</div>:<div className="sales-table-wrap"><table className="sales-table fridge-table">
              <thead><tr><th>الصنف</th><th>رصيد أول المدة</th><th>إضافات</th><th>مبيعات مباشرة</th><th>طلبات رومات</th><th>حسابات المشروبات</th><th>مرتجع / ملغي</th><th>الرصيد المفروض</th><th>العدد الفعلي</th><th>العجز / الزيادة</th></tr></thead>
              <tbody>{fridgeReportRows.map((row:any)=><tr key={row.item.id}>
                <td>{row.item.name}</td><td>{row.opening}</td><td>{row.additions}</td><td>{row.sold}</td><td>{row.roomSold}</td><td>{row.accountSales}</td><td>{row.returned}</td><td className="fridge-expected">{row.expected}</td>
                <td>{row.actual===null?"—":row.actual}</td>
                <td className={row.expectedRaw<0?"fridge-shortage":row.difference===null?"":row.difference>0?"fridge-shortage":row.difference<0?"fridge-surplus":"fridge-match"}>{row.expectedRaw<0?"رصيد سالب "+Math.abs(row.expectedRaw):row.difference===null?"لم يتم الجرد":row.difference>0?"عجز "+row.difference:row.difference<0?"زيادة "+Math.abs(row.difference):"مطابق"}</td>
              </tr>)}</tbody>
            </table></div>}
          </section>
          {fridgeItems.length>0 && <section className="fridge-panel">
            <div className="sales-panel-title"><h3>الجرد الفعلي آخر الشهر</h3><span>اكتب العدد اللي موجود قدامك في التلاجة</span></div>
            {isOwner ? <><div className="fridge-count-grid">{fridgeItems.map((item:any)=><label key={item.id}>{item.name}<input type="number" min="0" step="1" value={fridgeActualCounts[item.id]??""} onChange={e=>setFridgeActualCounts(old=>({...old,[item.id]:e.target.value}))} placeholder="العدد الفعلي"/></label>)}</div>
            <button className="fridge-save-count" type="button" disabled={fridgeSaving} onClick={saveFridgeStocktake}>{fridgeSaving?"جاري الحفظ...":"حفظ الجرد الفعلي للشهر"}</button></> : <p>عرض الجرد الفعلي متاح للموظفين، أما إدخال الأعداد وحفظها فللمالك فقط.</p>}
          </section>}
        </div>:activeSection==="المبيعات"?<div className="devices-section sales-section ledger-section">
          <div className="ledger-page-header">
            <div className="ledger-page-title"><span className="ledger-eyebrow">BEBO FINANCIALS</span><h2>{salesView==="history"?"سجل عمليات البيع":"تسجيل عملية بيع"}</h2><p>{salesView==="history"?"كل عمليات البيع المسجلة بالتفاصيل، مرتبة من الأحدث إلى الأقدم.":"أدخل بيانات العملية واحفظها لتظهر مباشرة في سجل المبيعات."}</p></div>
            <div className="ledger-page-actions">
              <button type="button" className={salesView==="history"?"selected":""} onClick={()=>setSalesView("history")}><Receipt size={17}/> سجل المبيعات</button>
              <button type="button" className={salesView==="new"?"selected primary":""} onClick={()=>setSalesView("new")}>＋ تسجيل عملية بيع</button>
            </div>
          </div>
          {salesError && <div className="device-error" role="alert">{salesError}</div>}
          {salesView==="history" ? <>
            <div className="sales-summary-grid ledger-summary-grid">
              <div className="sales-summary-card"><span>{salesMonth ? "إجمالي مبيعات الشهر" : "إجمالي المبيعات"}</span><strong>{reportMoney(monthSalesTotal)} ج</strong></div>
              <div className="sales-summary-card"><span>المبيعات النقدية</span><strong>{reportMoney(monthSalesCash)} ج</strong></div>
              <div className="sales-summary-card"><span>{salesMonth ? "الدفع الإلكتروني للشهر" : "الدفع الإلكتروني"}</span><strong>{reportMoney(monthSalesDigital)} ج</strong></div>
              <div className="sales-summary-card"><span>عدد العمليات</span><strong>{visibleSales.length}</strong></div>
            </div>
            <section className="sales-history-panel ledger-history-panel">
              <div className="ledger-history-toolbar">
                <div><h3>كل عمليات البيع</h3><p>{visibleSales.length} عملية {salesMonth?"في الشهر المحدد":"من كل الفترات"}</p></div>
                <div className="ledger-filters"><label>الشهر <input type="month" value={salesMonth} onChange={e=>setSalesMonth(e.target.value)}/></label>{salesMonth&&<button type="button" className="sales-show-all" onClick={()=>setSalesMonth("")}>عرض كل الفترات</button>}</div>
              </div>
              {salesLoading?<div className="devices-loading">جاري تحميل المبيعات...</div>:visibleSales.length===0?<div className="ledger-empty-state"><span>🧾</span><strong>{salesMonth?"مفيش عمليات بيع في الشهر ده":"لسه مفيش عمليات بيع مسجلة"}</strong><p>أول عملية بيع هتظهر هنا بكل تفاصيلها.</p><button type="button" onClick={()=>setSalesView("new")}>＋ تسجيل عملية بيع</button></div>:<div className="ledger-record-list">
                {visibleSales.map((sale:any)=><article className="ledger-record-card" key={sale.id}>
                  <div className="ledger-record-head">
                    <div className="ledger-record-name"><span className="ledger-record-icon sale-icon">↗</span><div><h4>{sale.product_name||"بيع"}</h4><small>{new Date(sale.created_at).toLocaleString("ar-EG",{timeZone:"Africa/Cairo"})}</small></div></div>
                    <div className="ledger-record-total"><small>إجمالي العملية</small><strong>{reportMoney(Number(sale.total_amount||Number(sale.unit_price||0)*Number(sale.quantity||0)))} ج</strong></div>
                  </div>
                  <div className="ledger-record-details">
                    <div><small>الكمية</small><strong>{sale.quantity}</strong></div>
                    <div><small>سعر الوحدة</small><strong>{reportMoney(Number(sale.unit_price||0))} ج</strong></div>
                    <div><small>طريقة الدفع</small><strong><span className={"ledger-payment-badge "+(sale.payment_method||"cash")}>{sale.payment_method==="cash"?"نقدي":sale.payment_method==="card"?"فيزا / بطاقة":"إنستا باي"}</span></strong></div>
                    <div><small>التصنيف</small><strong>{sale.category||"—"}</strong></div>
                  </div>
                  {sale.notes&&<div className="ledger-record-notes"><b>ملاحظات:</b> {sale.notes}</div>}
                  {isOwner&&<div className="ledger-record-actions"><button type="button" onClick={()=>editSale(sale)}>تعديل العملية</button><button type="button" className="danger" onClick={()=>deleteSale(sale)}>حذف العملية</button></div>}
                </article>)}
              </div>}
            </section>
          </> : <form className="sales-entry-panel ledger-entry-page" onSubmit={addSale}>
            <div className="sales-panel-title"><div><h3>بيانات عملية البيع</h3><span>التاريخ والوقت بيتسجلوا تلقائيًا</span></div><button type="button" className="ledger-back-button" onClick={()=>setSalesView("history")}>← رجوع للسجل</button></div>
            <div className="sales-form-grid">
              <label>الصنف
                <select value={saleProductId} onChange={e=>setSaleProductId(e.target.value)}>
                  <option value="__manual__">بيع بمبلغ يدوي</option>
                  {saleProducts.map(product=><option key={product.id} value={product.id}>{product.name} — {Number(product.price).toFixed(2)} ج</option>)}
                </select>
              </label>
              {saleProductId==="__manual__" ? <>
                <label>اسم البيع<input value={saleManualName} onChange={e=>setSaleManualName(e.target.value)} placeholder="مثال: بيع كارت شحن" required/></label>
                <label>المبلغ بالجنيه<input type="number" min="0.01" step="0.01" value={saleManualAmount} onChange={e=>setSaleManualAmount(e.target.value)} placeholder="0.00" required/></label>
              </> : <label>سعر الوحدة<input value={saleProducts.find(p=>p.id===saleProductId)?Number(saleProducts.find(p=>p.id===saleProductId).price).toFixed(2)+" جنيه":"—"} readOnly/></label>}
              <label>الكمية<input type="number" min="1" step="1" value={saleQuantity} onChange={e=>setSaleQuantity(e.target.value)} required/></label>
              <label>طريقة الدفع<select value={salePaymentMethod} onChange={e=>setSalePaymentMethod(e.target.value as "cash"|"card"|"instapay")}><option value="cash">نقدي</option><option value="card">فيزا / بطاقة</option><option value="instapay">إنستا باي</option></select></label>
              <label className="sales-notes-field">ملاحظات (اختياري)<input value={saleNotes} onChange={e=>setSaleNotes(e.target.value)} placeholder="أي تفاصيل إضافية"/></label>
            </div>
            <div className="sales-form-footer"><strong>الإجمالي: {((saleProductId==="__manual__"?Number(saleManualAmount)||0:Number(saleProducts.find(p=>p.id===saleProductId)?.price)||0)*(Number(saleQuantity)||0)).toFixed(2)} جنيه</strong><button type="submit" disabled={saleSaving}>{saleSaving?"جاري الحفظ...":"حفظ عملية البيع"}</button></div>
            {saleProducts.length===0&&<small className="sales-hint">لا توجد منتجات مسجلة حاليًا؛ تقدر تسجل البيع بالمبلغ اليدوي.</small>}
          </form>}
        </div>:activeSection==="المصروفات"?<div className="devices-section sales-section ledger-section">
          <div className="ledger-page-header">
            <div className="ledger-page-title"><span className="ledger-eyebrow">BEBO FINANCIALS</span><h2>{expensesView==="history"?"سجل المصروفات":"تسجيل مصروف جديد"}</h2><p>{expensesView==="history"?"كل المصروفات المسجلة بالتفاصيل، مرتبة من الأحدث إلى الأقدم.":"أدخل بيانات المصروف واحفظه ليظهر مباشرة في سجل المصروفات."}</p></div>
            <div className="ledger-page-actions">
              <button type="button" className={expensesView==="history"?"selected":""} onClick={()=>setExpensesView("history")}><Receipt size={17}/> سجل المصروفات</button>
              <button type="button" className={expensesView==="new"?"selected primary":""} onClick={()=>setExpensesView("new")}>＋ تسجيل مصروف</button>
            </div>
          </div>
          {expensesError && <div className="device-error" role="alert">{expensesError}</div>}
          {expensesView==="history" ? <>
            <div className="sales-summary-grid ledger-summary-grid">
              <div className="sales-summary-card"><span>{expensesMonth?"إجمالي مصروفات الشهر":"إجمالي المصروفات"}</span><strong>{reportMoney(monthExpensesTotal)} ج</strong></div>
              <div className="sales-summary-card"><span>المصروفات النقدية</span><strong>{reportMoney(monthExpensesCash)} ج</strong></div>
              <div className="sales-summary-card"><span>عدد العمليات</span><strong>{visibleExpenses.length}</strong></div>
            </div>
            <section className="sales-history-panel ledger-history-panel">
              <div className="ledger-history-toolbar">
                <div><h3>كل المصروفات</h3><p>{visibleExpenses.length} عملية {expensesMonth?"في الشهر المحدد":"من كل الفترات"}</p></div>
                <div className="ledger-filters"><label>الشهر <input type="month" value={expensesMonth} onChange={e=>setExpensesMonth(e.target.value)}/></label>{expensesMonth&&<button type="button" className="sales-show-all" onClick={()=>setExpensesMonth("")}>عرض كل الفترات</button>}</div>
              </div>
              {expensesLoading?<div className="devices-loading">جاري تحميل المصروفات...</div>:visibleExpenses.length===0?<div className="ledger-empty-state"><span>📒</span><strong>{expensesMonth?"مفيش مصروفات في الشهر ده":"لسه مفيش مصروفات مسجلة"}</strong><p>أي مصروف جديد هتلاقي تفاصيله هنا.</p><button type="button" onClick={()=>setExpensesView("new")}>＋ تسجيل مصروف</button></div>:<div className="ledger-record-list">
                {visibleExpenses.map((item:any)=><article className="ledger-record-card expense-record" key={item.id}>
                  <div className="ledger-record-head">
                    <div className="ledger-record-name"><span className="ledger-record-icon expense-icon">↙</span><div><h4>{item.title||"مصروف"}</h4><small>{new Date(item.created_at).toLocaleString("ar-EG",{timeZone:"Africa/Cairo"})}</small></div></div>
                    <div className="ledger-record-total expense-total"><small>قيمة المصروف</small><strong>{reportMoney(Number(item.amount||0))} ج</strong></div>
                  </div>
                  <div className="ledger-record-details">
                    <div><small>نوع المصروف</small><strong>{item.category||"—"}</strong></div>
                    <div><small>طريقة الدفع</small><strong><span className={"ledger-payment-badge "+(item.payment_method||"cash")}>{item.payment_method==="cash"?"نقدي":item.payment_method==="card"?"فيزا / بطاقة":"إنستا باي"}</span></strong></div>
                    <div><small>رقم العملية</small><strong className="ledger-id-value">{String(item.id).slice(0,8).toUpperCase()}</strong></div>
                  </div>
                  {item.notes&&<div className="ledger-record-notes"><b>ملاحظات:</b> {item.notes}</div>}
                  {isOwner&&<div className="ledger-record-actions"><button type="button" onClick={()=>editExpense(item)}>تعديل المصروف</button><button type="button" className="danger" onClick={()=>deleteExpense(item)}>حذف المصروف</button></div>}
                </article>)}
              </div>}
            </section>
          </> : <form className="sales-entry-panel ledger-entry-page" onSubmit={addExpense}>
            <div className="sales-panel-title"><div><h3>بيانات المصروف</h3><span>التاريخ والوقت بيتسجلوا تلقائيًا</span></div><button type="button" className="ledger-back-button" onClick={()=>setExpensesView("history")}>← رجوع للسجل</button></div>
            <div className="sales-form-grid">
              <label>اسم المصروف<input value={expenseTitle} onChange={e=>setExpenseTitle(e.target.value)} placeholder="مثال: شراء مشروبات أو كهرباء" required/></label>
              <label>نوع المصروف<select value={expenseCategory} onChange={e=>setExpenseCategory(e.target.value)}><option>مشتريات</option><option>كهرباء</option><option>إيجار</option><option>إنترنت</option><option>صيانة</option><option>رواتب</option><option>نظافة</option><option>أخرى</option></select></label>
              <label>المبلغ بالجنيه<input type="number" min="0.01" step="0.01" value={expenseAmount} onChange={e=>setExpenseAmount(e.target.value)} placeholder="0.00" required/></label>
              <label>طريقة الدفع<select value={expensePaymentMethod} onChange={e=>setExpensePaymentMethod(e.target.value as "cash"|"card"|"instapay")}><option value="cash">نقدي</option><option value="card">فيزا / بطاقة</option><option value="instapay">إنستا باي</option></select></label>
              <label className="sales-notes-field">ملاحظات (اختياري)<input value={expenseNotes} onChange={e=>setExpenseNotes(e.target.value)} placeholder="أي تفاصيل إضافية"/></label>
            </div>
            <div className="sales-form-footer"><strong>المبلغ: {(Number(expenseAmount)||0).toFixed(2)} جنيه</strong><button type="submit" disabled={expenseSaving}>{expenseSaving?"جاري الحفظ...":"حفظ المصروف"}</button></div>
          </form>}
        </div>:activeSection==="الخزنة والتقارير"?<div className="devices-section sales-section cash-report-section">
          <div className="devices-intro"><div><h2>الخزنة والتقارير</h2><p>ملخص الإيرادات والمصروفات ورصيد النقدية المتوقع حسب اليوم.</p></div></div>
          <div className="fridge-toolbar">
            <label>تاريخ التقرير<input type="date" value={cashReportDate} onChange={e=>setCashReportDate(e.target.value)}/></label>
            <span>إيرادات الرومات تُحسب نقدي داخل الخزنة، حتى لو التحصيل الفعلي كان بفيزا.</span>
          </div>
          {cashReportError && <div className="device-error" role="alert">{cashReportError}</div>}
          {cashReportLoading?<div className="devices-loading">جاري تحميل تقرير الخزنة...</div>:<>
            <div className="sales-summary-grid">
              <div className="sales-summary-card"><span>إيرادات الرومات</span><strong>{reportMoney(roomRevenue)} ج</strong><small>{cashReportSessions.length} جلسة مقفولة</small></div>
              <div className="sales-summary-card"><span>المبيعات النقدية</span><strong>{reportMoney(salesCash)} ج</strong></div>
              <div className="sales-summary-card"><span>المصروفات النقدية</span><strong>{reportMoney(expensesCash)} ج</strong></div>
              <div className="sales-summary-card"><span>رصيد النقدية المتوقع</span><strong>{reportMoney(cashExpected)} ج</strong><small>الرومات + المبيعات النقدية − المصروفات النقدية</small></div>
            </div>
            <section className="sales-history-panel">
              <div className="sales-panel-title"><h3>تفصيل المبيعات</h3><span>إجمالي {reportMoney(salesCash+salesCard+salesInstapay)} جنيه</span></div>
              <div className="sales-summary-grid">
                <div className="sales-summary-card"><span>نقدي</span><strong>{reportMoney(salesCash)} ج</strong></div>
                <div className="sales-summary-card"><span>فيزا / بطاقة</span><strong>{reportMoney(salesCard)} ج</strong></div>
                <div className="sales-summary-card"><span>إنستا باي</span><strong>{reportMoney(salesInstapay)} ج</strong></div>
              </div>
            </section>
            <section className="sales-history-panel">
              <div className="sales-panel-title"><h3>تفصيل المصروفات</h3><span>إجمالي {reportMoney(expensesCash+expensesCard+expensesInstapay)} جنيه</span></div>
              <div className="sales-summary-grid">
                <div className="sales-summary-card"><span>نقدي</span><strong>{reportMoney(expensesCash)} ج</strong></div>
                <div className="sales-summary-card"><span>فيزا / بطاقة</span><strong>{reportMoney(expensesCard)} ج</strong></div>
                <div className="sales-summary-card"><span>إنستا باي</span><strong>{reportMoney(expensesInstapay)} ج</strong></div>
              </div>
            </section>
            <section className="sales-history-panel cash-detail-panel">
              <div className="sales-panel-title"><h3>تفاصيل مبيعات اليوم</h3><span>{cashReportSales.length} عملية بيع</span></div>
              {cashReportSales.length===0?<div className="devices-loading">لا توجد مبيعات مسجلة في هذا اليوم.</div>:<div className="sales-table-wrap"><table className="sales-table">
                <thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th><th>طريقة الدفع</th><th>الوقت</th><th>ملاحظات</th></tr></thead>
                <tbody>{cashReportSales.map((row:any)=><tr key={row.id}><td>{row.product_name||"بيع"}</td><td>{row.quantity}</td><td>{reportMoney(Number(row.unit_price||0))} ج</td><td className="sales-total-cell">{reportMoney(Number(row.total_amount||Number(row.unit_price||0)*Number(row.quantity||0)))} ج</td><td>{row.payment_method==="cash"?"نقدي":row.payment_method==="card"?"فيزا / بطاقة":"إنستا باي"}</td><td>{new Date(row.created_at).toLocaleTimeString("ar-EG",{timeZone:"Africa/Cairo"})}</td><td>{row.notes||"—"}</td></tr>)}</tbody>
              </table></div>}
            </section>
            <section className="sales-history-panel cash-detail-panel">
              <div className="sales-panel-title"><h3>تفاصيل مصروفات اليوم</h3><span>{cashReportExpenses.length} عملية مصروف</span></div>
              {cashReportExpenses.length===0?<div className="devices-loading">لا توجد مصروفات مسجلة في هذا اليوم.</div>:<div className="sales-table-wrap"><table className="sales-table">
                <thead><tr><th>المصروف</th><th>النوع</th><th>المبلغ</th><th>طريقة الدفع</th><th>الوقت</th><th>ملاحظات</th></tr></thead>
                <tbody>{cashReportExpenses.map((row:any)=><tr key={row.id}><td>{row.title||"مصروف"}</td><td>{row.category||"—"}</td><td className="sales-total-cell">{reportMoney(Number(row.amount||0))} ج</td><td>{row.payment_method==="cash"?"نقدي":row.payment_method==="card"?"فيزا / بطاقة":"إنستا باي"}</td><td>{new Date(row.created_at).toLocaleTimeString("ar-EG",{timeZone:"Africa/Cairo"})}</td><td>{row.notes||"—"}</td></tr>)}</tbody>
              </table></div>}
            </section>
            <section className="sales-history-panel cash-detail-panel">
              <div className="sales-panel-title"><h3>تفاصيل إيرادات الرومات المقفولة</h3><span>المبلغ الصافي بعد الخصم · {cashReportSessions.length} جلسة</span></div>
              {cashReportSessions.length===0?<div className="devices-loading">لا توجد جلسات مقفولة في هذا اليوم.</div>:<div className="sales-table-wrap"><table className="sales-table">
                <thead><tr><th>الروم</th><th>اللعب</th><th>الطلبات</th><th>الخصم</th><th>سبب الخصم</th><th>الإيراد</th><th>وقت الإغلاق</th></tr></thead>
                <tbody>{cashReportSessions.map((row:any)=><tr key={row.id}><td>{row.device_name}</td><td>{reportMoney(Number(row.play_charge||0))} ج</td><td>{reportMoney(Number(row.drinks_charge||0))} ج</td><td>{reportMoney(Number(row.discount_amount||0))} ج</td><td>{row.discount_reason||"—"}</td><td className="sales-total-cell">{reportMoney(Number(row.total_charge||0))} ج</td><td>{new Date(row.ended_at).toLocaleTimeString("ar-EG",{timeZone:"Africa/Cairo"})}</td></tr>)}</tbody>
              </table></div>}
            </section>
          </>}
        </div>:activeSection==="النسخ الاحتياطي" && isOwner?<div className="devices-section backup-section">
          <div className="devices-intro"><div><h2>النسخ الاحتياطي</h2><p>احتفظ بنسخة من بيانات التشغيل والسجلات في ملف على جهازك.</p></div><span><ShieldCheck size={15}/> للمالك فقط</span></div>
          {backupError && <div className="device-error" role="alert">{backupError}</div>}
          {backupNotice && <div className="employee-notice" role="status">{backupNotice}</div>}
          <section className="backup-main-card">
            <div className="backup-icon"><ShieldCheck size={30}/></div>
            <div className="backup-main-copy">
              <span className="backup-kicker">BEBO DATA PROTECTION</span>
              <h3>نسخة احتياطية شاملة</h3>
              <p>تجمع بيانات الأجهزة والجلسات والفواتير والمبيعات والمصروفات والمنيو والمخزون والجرد وحسابات المشروبات في ملف JSON واحد.</p>
            </div>
            <button type="button" className="backup-download-button" onClick={downloadFullBackup} disabled={backupLoading}>
              <Download size={18}/>{backupLoading?"جاري تجهيز النسخة...":"تنزيل النسخة الاحتياطية"}
            </button>
            {backupLoading && <div className="backup-progress"><span className="backup-spinner"/><span>{backupProgress}</span></div>}
          </section>
          <div className="backup-info-grid">
            <article className="backup-info-card"><strong>13 جدول بيانات</strong><span>سجلات التشغيل والمحاسبة والمخزون</span></article>
            <article className="backup-info-card"><strong>كل السجلات</strong><span>يتم تحميل البيانات على دفعات حتى لا يقتصر التصدير على أحدث 1000 سجل</span></article>
            <article className="backup-info-card"><strong>بدون تعديل</strong><span>التنزيل للقراءة والحفظ فقط ولا يحذف أو يغير أي بيانات</span></article>
          </div>
          <div className="backup-warning"><ShieldCheck size={17}/><p>احفظ الملف في مكان آمن. النسخة لا تحتوي على أسماء مستخدمي الموظفين أو كلمات المرور، ولا تستبدل النسخ الاحتياطية الرسمية لقاعدة البيانات.</p></div>
        </div>:activeSection==="الموظفين" && isOwner?<div className="devices-section employees-section">
          <div className="devices-intro"><div><h2>إدارة الموظفين</h2><p>إضافة الحسابات وتعديل بياناتها والتحكم في تفعيلها — المالك فقط.</p></div><span>{employees.length} موظف</span></div>
          {employeeError && <div className="device-error" role="alert">{employeeError}</div>}
          {employeeNotice && <div className="employee-notice" role="status">{employeeNotice}</div>}
          <form ref={employeeFormRef} className="sales-entry-panel" onSubmit={saveEmployee}>
            <div className="sales-panel-title"><h3>{editingEmployee?"تعديل بيانات الموظف":"إضافة موظف جديد"}</h3>{editingEmployee && <button type="button" className="employee-cancel" onClick={()=>{setEditingEmployee(null);setEmployeeName("");setEmployeeUsername("");setEmployeePassword("");}}>إلغاء التعديل</button>}</div>
            <div className="sales-form-grid">
              <label>اسم الموظف<input required value={employeeName} onChange={e=>setEmployeeName(e.target.value)} placeholder="الاسم الكامل"/></label>
              <label>اسم المستخدم<input required minLength={3} maxLength={25} pattern="[a-zA-Z0-9_]+" value={employeeUsername} onChange={e=>setEmployeeUsername(e.target.value.toLowerCase())} placeholder="مثال: ali_1"/></label>
              <label className="sales-notes-field">كلمة المرور {editingEmployee && <small>(اتركها فارغة للاحتفاظ بالحالية)</small>}<input type="password" required={!editingEmployee} minLength={editingEmployee?0:6} value={employeePassword} onChange={e=>setEmployeePassword(e.target.value)} placeholder={editingEmployee?"كلمة مرور جديدة اختيارية":"6 أحرف على الأقل"}/></label>
            </div>
            <div className="sales-form-footer"><strong>{editingEmployee?"تعديل بيانات الحساب":"إنشاء حساب بصلاحية موظف"}</strong><button type="submit" disabled={employeeSaving}>{employeeSaving?"جاري الحفظ...":editingEmployee?"حفظ التعديلات":"إضافة الموظف"}</button></div>
          </form>
          <section className="sales-history-panel">
            <div className="sales-panel-title"><h3>حسابات الموظفين</h3><div className="employee-actions"><button type="button" className="employee-refresh" onClick={loadEmployees}>تحديث القائمة</button><button type="button" className="employee-refresh" onClick={clearTestEmployees} disabled={employeeSaving || employeeLoading}>مسح الحسابات التجريبية</button></div></div>
            {employeeLoading?<div className="devices-loading">جاري تحميل الموظفين...</div>:employees.length===0?<div className="devices-loading">لا يوجد موظفون مضافون حتى الآن.</div>:<div className="sales-table-wrap"><table className="sales-table employee-table">
              <thead><tr><th>الاسم</th><th>اسم المستخدم</th><th>الصلاحية</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
              <tbody>{employees.map((employee:any)=><tr key={employee.id}><td>{employee.full_name}</td><td>{employee.username}</td><td>موظف</td><td><span className={employee.is_active?"employee-active":"employee-inactive"}>{employee.is_active?"نشط":"موقوف"}</span></td><td><div className="employee-actions"><button type="button" onClick={()=>startEditEmployee(employee)}>تعديل / تغيير كلمة المرور</button><button type="button" onClick={()=>toggleEmployee(employee)}>{employee.is_active?"إيقاف":"تفعيل"}</button></div></td></tr>)}</tbody>
            </table></div>}
          </section>
        </div>:<div className="coming-panel"><CurrentIcon size={38}/><h2>قسم {activeSection}</h2><p>هنبدأ تجهيز وظائف القسم وربطه بقاعدة البيانات في الخطوة التالية.</p><button onClick={()=>setActiveSection("الرئيسية")}>الرجوع للرئيسية</button></div>}
        <footer className="dashboard-footer">BeBo PlayStation © 2026 <span>نسخة الإدارة</span></footer>
        {(() => {
          const expiredDevice = !pendingInvoice ? devices.find((d:any) =>
            d.status==="busy" && d.session_mode==="timed" && d.session_end_at &&
            !activeSessions[d.id]?.paused_at && clockNow>=new Date(d.session_end_at).getTime() &&
            !dismissedExpiryAlerts[d.id+"_"+d.session_end_at]
          ) : null;
          if (!expiredDevice) return null;
          return <div className="invoice-overlay expiry-alert-overlay" role="presentation">
            <section className="expiry-alert-modal" role="alertdialog" aria-modal="true" aria-labelledby="expiry-alert-title">
              <div className="expiry-alert-symbol"><Bell size={34}/></div>
              <span className="expiry-alert-kicker">تنبيه انتهاء الوقت</span>
              <h2 id="expiry-alert-title">الوقت خلص!</h2>
              <p>مدة جهاز <strong>{expiredDevice.name}</strong> انتهت.</p>
              <div className="expiry-alert-time">انتهى التايم — برجاء مراجعة العميل</div>
              <div className="expiry-alert-actions">
                <button type="button" className="expiry-alert-dismiss" onClick={()=>setDismissedExpiryAlerts(old=>({...old,[expiredDevice.id+"_"+expiredDevice.session_end_at]:true}))}>إغلاق التنبيه</button>
                <button type="button" className="expiry-alert-finish" onClick={()=>{setDismissedExpiryAlerts(old=>({...old,[expiredDevice.id+"_"+expiredDevice.session_end_at]:true}));finishDeviceSession(expiredDevice);}}>مراجعة الحساب وإنهاء التايم</button>
              </div>
            </section>
          </div>;
        })()}
        {durationModalDeviceId && activeSessions[durationModalDeviceId] && <div className="invoice-overlay duration-overlay" role="presentation" onClick={()=>setDurationModalDeviceId(null)}>
          <section className="duration-modal" role="dialog" aria-modal="true" aria-labelledby="duration-modal-title" onClick={e=>e.stopPropagation()}>
            <div className="invoice-modal-head">
              <div><span>BeBo PlayStation</span><h2 id="duration-modal-title">اختار مدة الجلسة</h2><p>حدد الوقت المطلوب من الاختيارات الجاهزة</p></div>
              <button type="button" aria-label="إغلاق" onClick={()=>setDurationModalDeviceId(null)}>×</button>
            </div>
            <div className="duration-device-chip">{devices.find(d=>d.id===durationModalDeviceId)?.name}</div>
            <div className="duration-progress">
              <div><span>الوقت اللي عدى</span><strong>{(()=>{const ms=getElapsedSessionMs(activeSessions[durationModalDeviceId]);const sec=Math.floor(ms/1000);return [Math.floor(sec/3600),Math.floor((sec%3600)/60)].map(n=>String(n).padStart(2,"0")).join(":")+" ساعة";})()}</strong></div>
              <div><span>المدة المختارة</span><strong>{durationChoice<60?durationChoice+" دقيقة":durationChoice%60===0?durationChoice/60+" ساعة":Math.floor(durationChoice/60)+" ساعة ونصف"}</strong></div>
            </div>
            <div className="duration-choice-grid">
              {[30,60,90,120,180,240,360,480,720,1440].map(minutes=><button type="button" key={minutes} className={durationChoice===minutes?"duration-choice selected":"duration-choice"} onClick={()=>setDurationChoice(minutes)}>
                <strong>{minutes<60?minutes:minutes%60===0?minutes/60:Math.floor(minutes/60)+"½"}</strong>
                <span>{minutes<60?"دقيقة":minutes===90?"ساعة ونصف":minutes%60===0?"ساعة"+(minutes/60>1?"":""):"ساعة ونصف"}</span>
              </button>)}
            </div>
            <div className="duration-remaining">
              <span>المتبقي بعد تطبيق المدة</span>
              <strong>{(()=>{const remaining=durationChoice*60000-getElapsedSessionMs(activeSessions[durationModalDeviceId]);if(remaining<=0)return "انتهت المدة المحددة";const mins=Math.ceil(remaining/60000);return mins>=60?Math.floor(mins/60)+" ساعة"+(mins%60?" و "+mins%60+" دقيقة":""):mins+" دقيقة";})()}</strong>
              <small>الوقت السابق محسوب من بداية الجلسة، ولن يبدأ العداد من جديد.</small>
            </div>
            <div className="duration-actions">
              <button type="button" className="duration-cancel" onClick={()=>setDurationModalDeviceId(null)}>إلغاء</button>
              <button type="button" className="duration-confirm" onClick={async()=>{const device=devices.find(d=>d.id===durationModalDeviceId);if(!device)return;setSessionConvertMinutes(old=>({...old,[durationModalDeviceId]:String(durationChoice)}));await convertSessionToTimed(device,durationChoice);setDurationModalDeviceId(null);}}>تأكيد المدة</button>
            </div>
          </section>
        </div>}
        {drinkModalDeviceId && <div className="invoice-overlay" role="presentation" onClick={()=>{setDrinkModalDeviceId(null);setDrinkReviewOpen(false);}}>
          <section className="drink-menu-modal" role="dialog" aria-modal="true" aria-labelledby="drink-menu-title" onClick={e=>e.stopPropagation()}>
            <div className="invoice-modal-head">
              <div><span>BeBo PlayStation</span><h2 id="drink-menu-title">{drinkReviewOpen?"مراجعة طلبات المشروبات":"اختار مشروبات للروم"}</h2></div>
              <button type="button" aria-label="إغلاق قائمة المشروبات" onClick={()=>{setDrinkModalDeviceId(null);setDrinkReviewOpen(false);}}>×</button>
            </div>
            <div className="invoice-device-name">{devices.find(d=>d.id===drinkModalDeviceId)?.name}</div>
            {!drinkReviewOpen ? <>
              <p className="drink-draft-hint">اضغط على أي مشروب لإضافته للقائمة، وكل ضغطة إضافية تزود الكمية.</p>
              {menuItems.length===0 ? <div className="devices-loading">مفيش مشروبات مضافة للمنيو حاليًا.</div> : <div className="drink-menu-list">
                {[...new Set(menuItems.map(item=>item.category_ar))].map(category=><div className="drink-menu-category" key={category}>
                  <h3>{category}</h3>
                  <div className="drink-menu-grid">
                    {menuItems.filter(item=>item.category_ar===category).map(item=>{
                      const draft=(drinkDrafts[drinkModalDeviceId]||[]).find(x=>x.itemId===item.id);
                      return <button type="button" key={item.id} className={draft?"drink-menu-item selected":"drink-menu-item"} onClick={()=>addDrinkDraft(drinkModalDeviceId,item.id)}>
                        <span>{item.name_ar}</span><strong>{Number(item.price).toFixed(2)} ج</strong>
                        {draft&&<small>الكمية المختارة: {draft.quantity}</small>}
                      </button>;
                    })}
                  </div>
                </div>)}
              </div>}
              <div className="drink-menu-footer">
                <span>عدد الأصناف: {(drinkDrafts[drinkModalDeviceId]||[]).length} — إجمالي الكمية: {(drinkDrafts[drinkModalDeviceId]||[]).reduce((n,x)=>n+x.quantity,0)}</span>
                <button type="button" disabled={(drinkDrafts[drinkModalDeviceId]||[]).length===0} onClick={()=>setDrinkReviewOpen(true)}>مراجعة الطلب قبل الإضافة</button>
              </div>
            </> : <>
              <div className="drink-review-list">
                {(drinkDrafts[drinkModalDeviceId]||[]).map(draft=>{
                  const item=menuItems.find(x=>x.id===draft.itemId);
                  if(!item)return null;
                  return <div className="drink-review-row" key={draft.itemId}>
                    <div><strong>{item.name_ar}</strong><small>{Number(item.price).toFixed(2)} ج × {draft.quantity}</small></div>
                    <div className="drink-review-quantity">
                      <button type="button" onClick={()=>changeDrinkDraftQuantity(drinkModalDeviceId,draft.itemId,-1)}>−</button>
                      <b>{draft.quantity}</b>
                      <button type="button" onClick={()=>changeDrinkDraftQuantity(drinkModalDeviceId,draft.itemId,1)}>＋</button>
                    </div>
                    <strong>{(Number(item.price)*draft.quantity).toFixed(2)} ج</strong>
                  </div>;
                })}
              </div>
              <div className="drink-review-total"><span>الإجمالي قبل الإضافة</span><strong>{(drinkDrafts[drinkModalDeviceId]||[]).reduce((sum,draft)=>{const item=menuItems.find(x=>x.id===draft.itemId);return sum+(item?Number(item.price)*draft.quantity:0);},0).toFixed(2)} جنيه</strong></div>
              <div className="drink-menu-footer">
                <button type="button" className="drink-review-back" disabled={drinkSaving} onClick={()=>setDrinkReviewOpen(false)}>رجوع للتعديل</button>
                <button type="button" disabled={drinkSaving||(drinkDrafts[drinkModalDeviceId]||[]).length===0} onClick={()=>addDrink(drinkModalDeviceId)}>{drinkSaving?"جاري الإضافة...":"تأكيد وإضافة للروم"}</button>
              </div>
            </>}
          </section>
        </div>}
        {drinkAccountModalType && <div className="invoice-overlay" role="presentation" onClick={()=>{if(!drinkAccountSaving){setDrinkAccountModalType(null);setDrinkAccountReviewOpen(false);}}}>
          <section className="drink-menu-modal" role="dialog" aria-modal="true" aria-labelledby="drink-account-menu-title" onClick={e=>e.stopPropagation()}>
            <div className="invoice-modal-head">
              <div><span>BeBo PlayStation</span><h2 id="drink-account-menu-title">{drinkAccountReviewOpen?"مراجعة المشروبات":"إضافة مشروبات للحساب"}</h2></div>
              <button type="button" aria-label="إغلاق قائمة المشروبات" disabled={drinkAccountSaving} onClick={()=>{setDrinkAccountModalType(null);setDrinkAccountReviewOpen(false);}}>×</button>
            </div>
            <div className="invoice-device-name">{drinkAccountModalType==="mohamed"?"محمد الحلاق":"خارجي"}</div>
            {!drinkAccountReviewOpen ? <>
              <p className="drink-draft-hint">اضغط على المشروب لإضافته، وكل ضغطة إضافية تزود الكمية.</p>
              {menuItems.length===0 ? <div className="devices-loading">مفيش مشروبات مضافة للمنيو حاليًا.</div> : <div className="drink-menu-list">
                {[...new Set(menuItems.map(item=>item.category_ar))].map(category=><div className="drink-menu-category" key={category}>
                  <h3>{category}</h3>
                  <div className="drink-menu-grid">
                    {menuItems.filter(item=>item.category_ar===category).map(item=>{
                      const draft=(drinkAccountDrafts[drinkAccountModalType]||[]).find(x=>x.itemId===item.id);
                      return <button type="button" key={item.id} className={draft?"drink-menu-item selected":"drink-menu-item"} onClick={()=>addDrinkAccountDraft(drinkAccountModalType,item.id)}>
                        <span>{item.name_ar}</span><strong>{Number(item.price).toFixed(2)} ج</strong>
                        {draft&&<small>الكمية المختارة: {draft.quantity}</small>}
                      </button>;
                    })}
                  </div>
                </div>)}
              </div>}
              <div className="drink-menu-footer">
                <span>عدد الأصناف: {(drinkAccountDrafts[drinkAccountModalType]||[]).length} — إجمالي الكمية: {(drinkAccountDrafts[drinkAccountModalType]||[]).reduce((n,x)=>n+x.quantity,0)}</span>
                <button type="button" disabled={(drinkAccountDrafts[drinkAccountModalType]||[]).length===0} onClick={()=>setDrinkAccountReviewOpen(true)}>مراجعة الطلب</button>
              </div>
            </> : <>
              <div className="drink-review-list">
                {(drinkAccountDrafts[drinkAccountModalType]||[]).map(draft=>{
                  const item=menuItems.find(x=>x.id===draft.itemId);
                  if(!item)return null;
                  return <div className="drink-review-row" key={draft.itemId}>
                    <div><strong>{item.name_ar}</strong><small>{Number(item.price).toFixed(2)} ج × {draft.quantity}</small></div>
                    <div className="drink-review-quantity">
                      <button type="button" onClick={()=>changeDrinkAccountDraftQuantity(drinkAccountModalType,draft.itemId,-1)}>−</button>
                      <b>{draft.quantity}</b>
                      <button type="button" onClick={()=>changeDrinkAccountDraftQuantity(drinkAccountModalType,draft.itemId,1)}>＋</button>
                    </div>
                    <strong>{(Number(item.price)*draft.quantity).toFixed(2)} ج</strong>
                  </div>;
                })}
              </div>
              <div className="drink-review-total"><span>الإجمالي قبل الإضافة</span><strong>{(drinkAccountDrafts[drinkAccountModalType]||[]).reduce((sum,draft)=>{const item=menuItems.find(x=>x.id===draft.itemId);return sum+(item?Number(item.price)*draft.quantity:0);},0).toFixed(2)} جنيه</strong></div>
              <div className="drink-menu-footer">
                <button type="button" className="drink-review-back" disabled={drinkAccountSaving} onClick={()=>setDrinkAccountReviewOpen(false)}>رجوع للتعديل</button>
                <button type="button" disabled={drinkAccountSaving||(drinkAccountDrafts[drinkAccountModalType]||[]).length===0} onClick={()=>saveDrinkAccountDraft(drinkAccountModalType)}>{drinkAccountSaving?"جاري الإضافة...":"تأكيد وإضافة للحساب"}</button>
              </div>
            </>}
          </section>
        </div>}

        {ledgerEdit && <div className="invoice-overlay" role="presentation" onClick={()=>{if(!ledgerEditSaving)setLedgerEdit(null);}}>
          <section className="simple-item-modal ledger-edit-modal" role="dialog" aria-modal="true" aria-labelledby="ledger-edit-title" onClick={e=>e.stopPropagation()}>
            <div className="simple-item-modal-head">
              <div><span>BEBO RECORDS</span><h2 id="ledger-edit-title">{ledgerEdit.kind==="sale"?"تعديل عملية بيع":"تعديل مصروف"}</h2><p>عدّل البيانات المطلوبة ثم احفظ التغييرات.</p></div>
              <button type="button" disabled={ledgerEditSaving} onClick={()=>setLedgerEdit(null)}>×</button>
            </div>
            <label>{ledgerEdit.kind==="sale"?"اسم الصنف":"اسم المصروف"}
              <input autoFocus value={ledgerEdit.title} onChange={e=>setLedgerEdit(old=>old?{...old,title:e.target.value}:old)} placeholder={ledgerEdit.kind==="sale"?"اسم الصنف":"اسم المصروف"}/>
            </label>
            {ledgerEdit.kind==="sale" ? <>
              <div className="simple-fridge-pair ledger-edit-pair">
                <label>الكمية<input type="number" min="1" step="1" value={ledgerEdit.quantity} onChange={e=>setLedgerEdit(old=>old?{...old,quantity:e.target.value}:old)}/></label>
                <label>سعر الوحدة<input type="number" min="0.01" step="0.01" value={ledgerEdit.unitPrice} onChange={e=>setLedgerEdit(old=>old?{...old,unitPrice:e.target.value}:old)}/></label>
              </div>
              <label>طريقة الدفع<select value={ledgerEdit.paymentMethod} onChange={e=>setLedgerEdit(old=>old?{...old,paymentMethod:e.target.value as "cash"|"card"|"instapay"}:old)}><option value="cash">نقدي</option><option value="card">فيزا / بطاقة</option><option value="instapay">إنستا باي</option></select></label>
              <div className="ledger-edit-total"><span>الإجمالي بعد التعديل</span><strong>{((Number(ledgerEdit.quantity)||0)*(Number(ledgerEdit.unitPrice)||0)).toFixed(2)} جنيه</strong></div>
            </> : <>
              <div className="simple-fridge-pair ledger-edit-pair">
                <label>نوع المصروف<input value={ledgerEdit.category} onChange={e=>setLedgerEdit(old=>old?{...old,category:e.target.value}:old)} placeholder="مثال: مشتريات"/></label>
                <label>المبلغ بالجنيه<input type="number" min="0.01" step="0.01" value={ledgerEdit.amount} onChange={e=>setLedgerEdit(old=>old?{...old,amount:e.target.value}:old)}/></label>
              </div>
              <label>طريقة الدفع<select value={ledgerEdit.paymentMethod} onChange={e=>setLedgerEdit(old=>old?{...old,paymentMethod:e.target.value as "cash"|"card"|"instapay"}:old)}><option value="cash">نقدي</option><option value="card">فيزا / بطاقة</option><option value="instapay">إنستا باي</option></select></label>
            </>}
            <label>ملاحظات (اختياري)<input value={ledgerEdit.notes} onChange={e=>setLedgerEdit(old=>old?{...old,notes:e.target.value}:old)} placeholder="أضف ملاحظة لو محتاج"/></label>
            <div className="simple-item-modal-actions"><button type="button" className="simple-item-cancel" disabled={ledgerEditSaving} onClick={()=>setLedgerEdit(null)}>إلغاء</button><button type="button" className="simple-item-save" disabled={ledgerEditSaving||!ledgerEdit.title.trim()} onClick={saveLedgerEdit}>{ledgerEditSaving?"جاري الحفظ...":"حفظ التعديلات"}</button></div>
          </section>
        </div>}
        {deviceAddModalOpen && <div className="invoice-overlay" role="presentation" onClick={()=>{if(!addingDevice)setDeviceAddModalOpen(false);}}>
          <section className="simple-item-modal" role="dialog" aria-modal="true" aria-labelledby="device-add-title" onClick={e=>e.stopPropagation()}>
            <div className="simple-item-modal-head"><div><span>BEBO DEVICES</span><h2 id="device-add-title">إضافة جهاز جديد</h2><p>اكتب اسم الجهاز وسعر الساعة، والجهاز هيبدأ متاح.</p></div><button type="button" disabled={addingDevice} onClick={()=>setDeviceAddModalOpen(false)}>×</button></div>
            <label>اسم الجهاز<input autoFocus value={newDeviceName} onChange={e=>setNewDeviceName(e.target.value)} placeholder="مثال: PS7 أو VIP"/></label>
            <label>سعر الساعة بالجنيه<input type="number" min="1" step="1" value={newDeviceRate} onChange={e=>setNewDeviceRate(e.target.value)} placeholder="80"/></label>
            <div className="simple-item-footnote">الحالة عند الإضافة: متاح. تقدر تغيّر السعر والحالة بعد الحفظ من بطاقة الجهاز.</div>
            <div className="simple-item-modal-actions"><button type="button" className="simple-item-cancel" disabled={addingDevice} onClick={()=>setDeviceAddModalOpen(false)}>إلغاء</button><button type="button" className="simple-item-save" disabled={addingDevice||!newDeviceName.trim()||!newDeviceRate.trim()} onClick={addDevice}>{addingDevice?"جاري الإضافة...":"حفظ الجهاز"}</button></div>
          </section>
        </div>}
        {manualAdditionTarget && <div className="invoice-overlay" role="presentation" onClick={()=>{if(!manualAdditionSaving)setManualAdditionTarget(null);}}>
          <section className="manual-addition-modal" role="dialog" aria-modal="true" aria-labelledby="manual-addition-title" onClick={e=>e.stopPropagation()}>
            <div className="invoice-modal-head">
              <div><span>BeBo PlayStation</span><h2 id="manual-addition-title">إضافة بند يدوي</h2></div>
              <button type="button" aria-label="إغلاق" disabled={manualAdditionSaving} onClick={()=>setManualAdditionTarget(null)}>×</button>
            </div>
            <label>اسم الإضافة<input autoFocus value={manualAdditionName} onChange={e=>setManualAdditionName(e.target.value)} placeholder="اكتب اسم الإضافة"/></label>
            <label>السعر<input type="number" min="0" step="0.01" value={manualAdditionPrice} onChange={e=>setManualAdditionPrice(e.target.value)} placeholder="0.00"/></label>
            <div className="manual-add-quantity"><span>الكمية</span><div><button type="button" disabled={manualAdditionQuantity<=1} onClick={()=>setManualAdditionQuantity(q=>Math.max(1,q-1))}>−</button><strong>{manualAdditionQuantity}</strong><button type="button" onClick={()=>setManualAdditionQuantity(q=>q+1)}>＋</button></div></div>
            <div className="manual-add-total"><span>الإجمالي</span><strong>{((Number(manualAdditionPrice)||0)*manualAdditionQuantity).toFixed(2)} جنيه</strong></div>
            <div className="duration-actions"><button type="button" className="duration-cancel" disabled={manualAdditionSaving} onClick={()=>setManualAdditionTarget(null)}>إلغاء</button><button type="button" className="duration-confirm" disabled={manualAdditionSaving||!manualAdditionName.trim()||manualAdditionPrice.trim()===""||!Number.isFinite(Number(manualAdditionPrice))||Number(manualAdditionPrice)<0} onClick={saveManualAddition}>{manualAdditionSaving?"جاري الحفظ...":"إضافة"}</button></div>
          </section>
        </div>}
        {drinkAccountClosingReview && (() => {
          const type=drinkAccountClosingReview;
          const title=type==="mohamed"?"محمد الحلاق":"خارجي";
          const orders=drinkAccountOrders[type]||[];
          const total=orders.reduce((sum:number,o:any)=>sum+Number(o.unit_price)*Number(o.quantity),0);
          const quantity=orders.reduce((sum:number,o:any)=>sum+Number(o.quantity),0);
          return <div className="invoice-overlay drink-account-closing-overlay" role="presentation" onClick={()=>{if(!drinkAccountSaving)setDrinkAccountClosingReview(null);}}>
            <section className="invoice-modal drink-account-closing-modal" role="dialog" aria-modal="true" aria-labelledby="drink-account-closing-title" onClick={e=>e.stopPropagation()}>
              <div className="invoice-modal-head">
                <div><span>BEBO ACCOUNT REVIEW</span><h2 id="drink-account-closing-title">مراجعة الحساب قبل الإغلاق</h2></div>
                <button type="button" aria-label="إغلاق المراجعة" disabled={drinkAccountSaving} onClick={()=>setDrinkAccountClosingReview(null)}>×</button>
              </div>
              <div className="invoice-device-name">{title}</div>
              <div className="drink-account-review-stats">
                <div><small>عدد الطلبات</small><strong>{orders.length}</strong></div>
                <div><small>إجمالي الكمية</small><strong>{quantity}</strong></div>
              </div>
              <div className="drink-account-review-list">
                <h3>تفاصيل المطلوب</h3>
                {orders.length===0?<p className="drink-account-review-empty">لا توجد طلبات مضافة على الحساب.</p>:orders.map((order:any)=>(
                  <div className="drink-account-review-row" key={order.id}>
                    <div><strong>{order.item_name}</strong><small>{Number(order.unit_price).toFixed(2)} جنيه × {order.quantity}</small></div>
                    <b>{(Number(order.unit_price)*Number(order.quantity)).toFixed(2)} جنيه</b>
                  </div>
                ))}
              </div>
              <div className="drink-account-review-total"><span>المطلوب من الزبون</span><strong>{total.toFixed(2)} جنيه</strong></div>
              <p className="drink-account-review-note">راجع الأصناف والكميات والإجمالي. بعد التأكيد سيتم حفظ الحساب كسجل مغلق، ولن تُحذف طلباته.</p>
              <div className="invoice-action-buttons">
                <button type="button" className="invoice-back-button" disabled={drinkAccountSaving} onClick={()=>setDrinkAccountClosingReview(null)}>رجوع للحساب</button>
                <button type="button" className="invoice-close-button" disabled={drinkAccountSaving} onClick={confirmCloseDrinkAccount}>{drinkAccountSaving?"جاري حفظ الحساب...":"تأكيد الإغلاق والحفظ"}</button>
              </div>
            </section>
          </div>;
        })()}
        {pendingInvoice && <div className="invoice-overlay" role="presentation" >
          <section className="invoice-modal" role="dialog" aria-modal="true" aria-labelledby="pending-invoice-title" onClick={e=>e.stopPropagation()}>
            <div className="invoice-modal-head"><div><span>BeBo PlayStation</span><h2 id="pending-invoice-title">مراجعة الحساب قبل إغلاق الروم</h2></div></div>
            <div className="invoice-device-name">{pendingInvoice.deviceName} — الجلسة ما زالت مفتوحة</div>
            <div className="invoice-dates"><span>بداية: {new Date(pendingInvoice.startedAt).toLocaleString("ar-EG")}</span><span>نهاية الحساب: {new Date(pendingInvoice.endedAt).toLocaleString("ar-EG")}</span></div>
            <div className="invoice-line"><span>حساب اللعب</span><b>{pendingInvoice.playCharge.toFixed(2)} جنيه</b></div>
            <div className="invoice-line"><span>المشروبات والطلبات</span><b>{pendingInvoice.drinksCharge.toFixed(2)} جنيه</b></div>
            {pendingInvoice.orders.length>0 && <div className="invoice-orders"><strong>تفاصيل الطلبات</strong>{pendingInvoice.orders.map((order:any)=><div key={order.id}><span>{order.item_name_ar} × {order.quantity}</span><b>{(Number(order.unit_price)*Number(order.quantity)).toFixed(2)} ج</b></div>)}</div>}
            <div className="invoice-line"><span>الإجمالي قبل الخصم</span><b>{pendingInvoice.totalCharge.toFixed(2)} جنيه</b></div>
            <label className="invoice-discount-field">الخصم (اختياري)<input type="number" min="0" max={pendingInvoice.totalCharge} step="0.01" value={invoiceDiscount} onChange={e=>setInvoiceDiscount(e.target.value)} placeholder="0.00"/></label>
            <label className="invoice-discount-field">سبب الخصم (اختياري)<input value={invoiceDiscountReason} onChange={e=>setInvoiceDiscountReason(e.target.value)} placeholder="مثال: خصم للزبون"/></label>
            <div className="invoice-grand-total"><span>المطلوب من الزبون</span><strong>{Math.max(0,pendingInvoice.totalCharge-(Number(invoiceDiscount)||0)).toFixed(2)} جنيه</strong></div>
            <p className="invoice-pending-note">الروم لن تُغلق إلا بعد الضغط على «تم وتأكيد الإغلاق». يمكنك إغلاق النافذة للرجوع للجلسة.</p>
            <div className="invoice-action-buttons"><button type="button" className="invoice-back-button" disabled={invoiceSaving} onClick={()=>setPendingInvoice(null)}>رجوع للجلسة</button><button type="button" className="invoice-close-button" disabled={invoiceSaving} onClick={confirmCloseSession}>{invoiceSaving?"جاري حفظ الفاتورة...":"تم وتأكيد الإغلاق"}</button></div>
          </section>
        </div>}
        {closedInvoice && <div className="invoice-overlay" role="presentation" onClick={()=>setClosedInvoice(null)}>
          <section className="invoice-modal" role="dialog" aria-modal="true" aria-labelledby="invoice-title" onClick={e=>e.stopPropagation()}>
            <div className="invoice-modal-head"><div><span>BeBo PlayStation</span><h2 id="invoice-title">فاتورة الجلسة</h2></div><button aria-label="إغلاق الفاتورة" onClick={()=>setClosedInvoice(null)}>×</button></div>
            <div className="invoice-device-name">{closedInvoice.deviceName}</div>
            <div className="invoice-dates"><span>بداية: {new Date(closedInvoice.startedAt).toLocaleString("ar-EG")}</span><span>نهاية: {new Date(closedInvoice.endedAt).toLocaleString("ar-EG")}</span></div>
            <div className="invoice-line"><span>حساب اللعب</span><b>{closedInvoice.playCharge.toFixed(2)} جنيه</b></div>
            <div className="invoice-line"><span>المشروبات والطلبات</span><b>{closedInvoice.drinksCharge.toFixed(2)} جنيه</b></div>
            {closedInvoice.orders.length>0 && <div className="invoice-orders"><strong>تفاصيل الطلبات</strong>{closedInvoice.orders.map((order:any)=><div key={order.id}><span>{order.item_name_ar} × {order.quantity}</span><b>{(Number(order.unit_price)*Number(order.quantity)).toFixed(2)} ج</b></div>)}</div>}
            <div className="invoice-grand-total"><span>الإجمالي النهائي</span><strong>{closedInvoice.totalCharge.toFixed(2)} جنيه</strong></div>
            {Number(closedInvoice.discountAmount||0)>0 && <div className="invoice-line"><span>الخصم {closedInvoice.discountReason?("("+closedInvoice.discountReason+")"):""}</span><b>{Number(closedInvoice.discountAmount).toFixed(2)} جنيه</b></div>}
            <button className="invoice-close-button" onClick={()=>setClosedInvoice(null)}>تم</button>
          </section>
        </div>}
      </section>
    </main>;
  }

  return (
    <main className="login-page login-page-midnight" dir="rtl">
      <div className="glow glow-one" /><div className="glow glow-two" />
      {loginIntroStage !== "off" && (
        <div className={`login-intro-overlay phase-${loginIntroStage}`} aria-hidden="true">
          <div className="login-intro-light" /><div className="login-intro-sweep" />
          <div className="login-intro-brand"><div className="login-intro-mark">B</div><strong>BeBo</strong><small>PLAYSTATION MANAGEMENT</small><span className="login-intro-progress"><i /></span></div>
        </div>
      )}
      <section className={loginFeedback === "error" ? "login-card login-card-error" : "login-card"}>
        <div className="brand-icon"><span className="brand-letter">B</span></div>
        <div className="brand-name">BeBo</div>
        <div className="brand-subtitle">PLAYSTATION MANAGEMENT</div>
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
            <button className="text-button" type="button" onClick={()=>{setResetMode(false);setError("");setNotice("");setLoginFeedback("idle");}}>رجوع لتسجيل الدخول</button>
          </form>
        ) : (
          <form onSubmit={handleLogin} noValidate>
            {savedUsernames.length > 0 && <>
              <label htmlFor="saved-username">اختيار اسم محفوظ</label>
              <div className="input-wrap saved-username-wrap"><UserRound size={19}/><select id="saved-username" value="" onChange={e=>{if(e.target.value)setUsername(e.target.value);}}>
                <option value="">اختار من الأسماء السابقة</option>
                {savedUsernames.map(savedName=><option key={savedName} value={savedName}>{savedName}</option>)}
              </select></div>
            </>}
            <label htmlFor="username">اسم المستخدم</label>
            <div className="input-wrap"><UserRound size={19}/><input id="username" autoComplete="username" value={username} onChange={e=>{setUsername(e.target.value);if(loginFeedback==="error"){setLoginFeedback("idle");setError("");}}} placeholder="اكتب اسم المستخدم" required/></div>
            <label htmlFor="password">كلمة المرور</label>
            <div className="input-wrap"><LockKeyhole size={19}/><input id="password" autoComplete="current-password" type={showPassword?"text":"password"} value={password} onChange={e=>{setPassword(e.target.value);if(loginFeedback==="error"){setLoginFeedback("idle");setError("");}}} placeholder="اكتب كلمة المرور" required/><button type="button" className="eye" aria-label="إظهار كلمة المرور" onClick={()=>setShowPassword(!showPassword)}>{showPassword?<EyeOff size={19}/>:<Eye size={19}/>}</button></div>
            {error && <div className="error-message" role="alert">{error}</div>}
            {notice && <div className="success-message" role="status">{notice}</div>}
            <button className="login-button" type="submit" disabled={loading}>{loading?"جاري التحقق...":"تسجيل الدخول"} <span>←</span></button>
            <button className="text-button" type="button" onClick={()=>{setResetMode(true);setError("");setNotice("");setLoginFeedback("idle");}}>نسيت كلمة المرور؟</button>
          </form>
        )}
        {!resetMode && !recoveryMode && <div className="secure-note"><LockKeyhole size={14}/> دخول آمن باسم المستخدم وكلمة المرور</div>}
      </section>
      {loginFeedback === "success" && (
        <div className="login-success-overlay" role="status" aria-live="assertive">
          <div className="login-success-content">
            <div className="login-success-symbol"><div className="login-success-ring" /><div className="login-success-particles">{Array.from({length:12},(_,index)=><i key={index}/>)}</div><div className="login-success-check"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M10 25.5 20 35 39 14"/></svg></div></div>
            <h2>تم تسجيل الدخول بنجاح</h2><p>جاري فتح مساحة العمل...</p>
          </div>
        </div>
      )}
      <footer>BeBo PlayStation © 2026</footer>
    </main>
  );
}