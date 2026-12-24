import type Database from "@tauri-apps/plugin-sql";

type LocalDb = InstanceType<typeof Database>;
type QueueOperation = "insert" | "update" | "delete" | "upsert";

export type QueuedLocalChange = {
  id: string;
  idempotency_key: string;
  table_name: string;
  operation: QueueOperation;
  payload: Record<string, unknown>;
  actor_user_id: string;
  created_at: string;
  attempts: number;
  last_error: string | null;
};

// Tables that can receive queued writes through the Supabase Data API.
const OFFLINE_TABLES = new Set([
  "devices",
  "device_sessions",
  "session_orders",
  "sales",
  "expenses",
  "products",
  "bebo_menu",
  "fridge_inventory_items",
  "fridge_stocktakes",
  "fridge_stocktake_items",
  "fridge_stock_movements",
  "drink_accounts",
  "drink_account_orders",
]);

// Additional keys are local-only snapshots; they must never be sent as
// remote table names to the generic synchronization RPC.
const LOCAL_CACHE_TABLES = new Set([
  ...OFFLINE_TABLES,
  "device_sessions_archive",
  "session_orders_archive",
  "drink_accounts_archive",
  "drink_account_orders_archive",
]);

let databasePromise: Promise<LocalDb> | null = null;
let initializationPromise: Promise<void> | null = null;

declare const __BEBO_DESKTOP__: boolean;

export function isTauriDesktop(): boolean {
  if (typeof window === "undefined") return false;
  // Production desktop bundles receive this constant from Vite desktop mode.
  // The runtime marker remains as a fallback for tauri dev mode.
  const runtimeWindow = window as Window & {
    __TAURI__?: unknown;
    __TAURI_INTERNALS__?: unknown;
  };
  return (typeof __BEBO_DESKTOP__ !== "undefined" && __BEBO_DESKTOP__) ||
    Boolean(runtimeWindow.__TAURI__) ||
    Boolean(runtimeWindow.__TAURI_INTERNALS__);
}

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "bebo-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

async function getDatabase(): Promise<LocalDb> {
  if (!isTauriDesktop()) throw new Error("local_database_available_only_in_desktop_app");
  if (!databasePromise) {
    databasePromise = import("@tauri-apps/plugin-sql").then(async ({ default: DatabasePlugin }) => {
      return await DatabasePlugin.load("sqlite:bebo-local.db") as LocalDb;
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

type LocalSqlStatement = {
  query: string;
  values?: unknown[];
  fetchRows?: boolean;
};

type LocalSqlResult = {
  rowsAffected: number;
  rows: Array<Record<string, unknown>>;
};

async function executeLocalTransaction(
  statements: LocalSqlStatement[]
): Promise<LocalSqlResult[]> {
  if (!statements.length) return [];
  if (!isTauriDesktop()) throw new Error("local_database_available_only_in_desktop_app");
  const runtimeWindow = window as Window & {
    __TAURI__?: {
      core?: {
        invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
      };
    };
  };
  const invoke = runtimeWindow.__TAURI__?.core?.invoke;
  if (!invoke) throw new Error("desktop_transaction_command_unavailable");
  return await invoke<LocalSqlResult[]>("execute_local_transaction", { statements });
}

/**
 * Creates only local desktop tables. It never connects to Supabase and never
 * changes remote application data.
 */
export async function initializeDesktopOfflineStore(): Promise<void> {
  if (!isTauriDesktop()) return;
  if (!initializationPromise) {
    initializationPromise = (async () => {
      const db = await getDatabase();
      const statements = [
        `CREATE TABLE IF NOT EXISTS local_meta (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS local_sync_queue (
          id TEXT PRIMARY KEY NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          table_name TEXT NOT NULL,
          operation TEXT NOT NULL CHECK (operation IN ('insert','update','delete','upsert')),
          payload_json TEXT NOT NULL,
          actor_user_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','syncing','failed')),
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          last_attempt_at TEXT,
          last_error TEXT,
          synced_at TEXT
        )`,
        "CREATE INDEX IF NOT EXISTS idx_local_sync_queue_status_created ON local_sync_queue(status, created_at)",
        `CREATE TABLE IF NOT EXISTS local_cached_records (
          table_name TEXT NOT NULL,
          record_id TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          cached_at TEXT NOT NULL,
          PRIMARY KEY (table_name, record_id)
        )`,
        "CREATE INDEX IF NOT EXISTS idx_local_cached_records_table ON local_cached_records(table_name)",
        `CREATE TABLE IF NOT EXISTS local_sync_conflicts (
          id TEXT PRIMARY KEY NOT NULL,
          queue_id TEXT NOT NULL,
          table_name TEXT NOT NULL,
          remote_payload_json TEXT,
          local_payload_json TEXT NOT NULL,
          detected_at TEXT NOT NULL,
          resolution TEXT
        )`
      ];
      for (const statement of statements) await db.execute(statement);
      // A desktop crash can leave an operation marked as syncing. It is safe
      // to retry it because queue entries carry stable idempotency keys.
      await db.execute(
        "UPDATE local_sync_queue SET status = 'pending', last_error = COALESCE(last_error, 'Recovered after an interrupted desktop run') WHERE status = 'syncing'"
      );
      const now = new Date().toISOString();
      await db.execute(
        "INSERT INTO local_meta (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at",
        ["schema_version", "1", now]
      );
      await db.execute(
        "INSERT INTO local_meta (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at",
        ["database_ready", "true", now]
      );
    })().catch((error) => {
      initializationPromise = null;
      throw error;
    });
  }
  await initializationPromise;
}


/**
 * One-time 1.0.1 cleanup for pre-release transactional snapshots.
 * It never deletes queued work. If any operation is pending, it waits until
 * synchronization finishes before removing old cached transaction history.
 * Master data (devices, menu, products and fridge item definitions) is kept.
 */
export async function clearLegacyTrialSnapshotsForRelease(): Promise<boolean> {
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  const marker = "release_1_0_1_trial_cache_cleanup";
  const completed = await db.select<Array<{ value: string }>>(
    "SELECT value FROM local_meta WHERE key = $1",
    [marker]
  );
  if (completed[0]?.value === "done") return false;

  const operationalTables = [
    "sales",
    "expenses",
    "device_sessions",
    "session_orders",
    "drink_accounts",
    "drink_account_orders",
    "fridge_stocktakes",
    "fridge_stocktake_items",
    "fridge_stock_movements",
    "device_sessions_archive",
    "session_orders_archive",
    "drink_accounts_archive",
    "drink_account_orders_archive"
  ];
  const placeholders = operationalTables.map((_, index) => "$" + (index + 1)).join(",");
  const now = new Date().toISOString();
  await executeLocalTransaction([
    {
      query: `DELETE FROM local_cached_records
        WHERE table_name IN (${placeholders})
          AND NOT EXISTS (
            SELECT 1 FROM local_sync_queue
            WHERE status IN ('pending','syncing','failed')
          )`,
      values: operationalTables
    },
    {
      query: `INSERT INTO local_meta (key,value,updated_at)
        SELECT $1,$2,$3
        WHERE NOT EXISTS (
          SELECT 1 FROM local_sync_queue
          WHERE status IN ('pending','syncing','failed')
        )
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at`,
      values: [marker, "done", now]
    }
  ]);
  const result = await db.select<Array<{ value: string }>>(
    "SELECT value FROM local_meta WHERE key = $1",
    [marker]
  );
  return result[0]?.value === "done";
}

export function newLocalUUID(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, character => {
    const random = Math.floor(Math.random() * 16);
    return (character === "x" ? random : (random & 0x3) | 0x8).toString(16);
  });
}

export async function queueLocalChangeWithSnapshot(input: {
  table: string;
  operation: QueueOperation;
  payload: Record<string, unknown>;
  actorUserId: string;
  idempotencyKey?: string;
  additionalSnapshots?: Array<{
    table: string;
    operation: QueueOperation;
    payload: Record<string, unknown>;
  }>;
}): Promise<{ id: string; idempotencyKey: string }> {
  if (!OFFLINE_TABLES.has(input.table)) throw new Error("table_not_allowed_for_offline_queue");
  if (!input.actorUserId.trim()) throw new Error("offline_actor_required");
  if (typeof input.payload.id !== "string") throw new Error("local_change_record_id_required");
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  const id = makeId();
  const idempotencyKey = input.idempotencyKey || makeId();
  const createdAt = new Date().toISOString();
  const payloadJson = JSON.stringify(input.payload);
  const statements: LocalSqlStatement[] = [{
    query: `INSERT INTO local_sync_queue
      (id,idempotency_key,table_name,operation,payload_json,actor_user_id,status,attempts,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,'pending',0,$7)
      ON CONFLICT(idempotency_key) DO UPDATE SET
        payload_json = CASE
          WHEN local_sync_queue.table_name=excluded.table_name
           AND local_sync_queue.operation=excluded.operation
           AND local_sync_queue.actor_user_id=excluded.actor_user_id
           AND local_sync_queue.payload_json=excluded.payload_json
          THEN local_sync_queue.payload_json
          ELSE NULL
        END`,
    values:[id,idempotencyKey,input.table,input.operation,payloadJson,input.actorUserId,createdAt]
  }];

  const snapshotChanges = [
    {table:input.table,operation:input.operation,payload:input.payload},
    ...(input.additionalSnapshots || [])
  ];
  for (const change of snapshotChanges) {
    if (!LOCAL_CACHE_TABLES.has(change.table)) throw new Error("table_not_allowed_for_local_cache");
    if (typeof change.payload.id !== "string") throw new Error("local_change_record_id_required");
    const snapshotId=change.payload.id;
    if(change.operation==="delete"){
      statements.push({
        query:"DELETE FROM local_cached_records WHERE table_name=$1 AND record_id=$2",
        values:[change.table,snapshotId]
      });
    }else{
      let cachedPayload=change.payload;
      if(change.operation==="update"){
        const existing=await db.select<Array<{payload_json:string}>>(
          "SELECT payload_json FROM local_cached_records WHERE table_name=$1 AND record_id=$2",
          [change.table,snapshotId]
        );
        if(!existing[0])throw new Error("local_cached_record_not_found");
        cachedPayload={...JSON.parse(existing[0].payload_json),...change.payload};
      }
      statements.push({
        query:"INSERT OR REPLACE INTO local_cached_records (table_name,record_id,payload_json,cached_at) VALUES ($1,$2,$3,$4)",
        values:[change.table,snapshotId,JSON.stringify(cachedPayload),createdAt]
      });
    }
  }

  await executeLocalTransaction(statements);
  return {id,idempotencyKey};
}

export async function queueLocalChangesWithSnapshots(inputs: Array<{
  table: string;
  operation: QueueOperation;
  payload: Record<string, unknown>;
  actorUserId: string;
  idempotencyKey?: string;
  additionalSnapshots?: Array<{
    table: string;
    operation: QueueOperation;
    payload: Record<string, unknown>;
  }>;
}>): Promise<Array<{id:string;idempotencyKey:string}>> {
  if(!inputs.length)return [];
  const actorIds=new Set(inputs.map(item=>item.actorUserId));
  if(actorIds.size!==1||![...actorIds][0]?.trim())throw new Error("offline_actor_required");
  for(const item of inputs){
    if(!OFFLINE_TABLES.has(item.table))throw new Error("table_not_allowed_for_offline_queue");
    if(typeof item.payload.id!=="string")throw new Error("local_change_record_id_required");
  }

  const db=await getDatabase();
  await initializeDesktopOfflineStore();
  const createdAt=new Date().toISOString();
  const statements:LocalSqlStatement[]=[];
  const results:Array<{id:string;idempotencyKey:string}>=[];
  const snapshotState=new Map<string,{table:string;recordId:string;payload:Record<string,unknown>|null}>();

  const stageSnapshot=async(change:{
    table:string;operation:QueueOperation;payload:Record<string,unknown>;
  })=>{
    if(!LOCAL_CACHE_TABLES.has(change.table)||typeof change.payload.id!=="string"){
      throw new Error("invalid_local_snapshot_change");
    }
    const recordId=change.payload.id;
    const key=change.table+"|"+recordId;
    const current=snapshotState.get(key);
    if(change.operation==="delete"){
      snapshotState.set(key,{table:change.table,recordId,payload:null});
      return;
    }
    if(change.operation==="update"){
      let base=current?.payload;
      if(!current){
        const existing=await db.select<Array<{payload_json:string}>>(
          "SELECT payload_json FROM local_cached_records WHERE table_name=$1 AND record_id=$2",
          [change.table,recordId]
        );
        if(!existing[0])throw new Error("local_cached_record_not_found");
        base=JSON.parse(existing[0].payload_json) as Record<string,unknown>;
      }
      if(!base)throw new Error("local_cached_record_not_found");
      snapshotState.set(key,{table:change.table,recordId,payload:{...base,...change.payload}});
      return;
    }
    snapshotState.set(key,{table:change.table,recordId,payload:change.payload});
  };

  for(const item of inputs){
    const id=makeId();
    const idempotencyKey=item.idempotencyKey||makeId();
    const payloadJson=JSON.stringify(item.payload);
    statements.push({
      query:`INSERT INTO local_sync_queue
        (id,idempotency_key,table_name,operation,payload_json,actor_user_id,status,attempts,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,'pending',0,$7)
        ON CONFLICT(idempotency_key) DO UPDATE SET
          payload_json = CASE
            WHEN local_sync_queue.table_name=excluded.table_name
             AND local_sync_queue.operation=excluded.operation
             AND local_sync_queue.actor_user_id=excluded.actor_user_id
             AND local_sync_queue.payload_json=excluded.payload_json
            THEN local_sync_queue.payload_json
            ELSE NULL
          END`,
      values:[id,idempotencyKey,item.table,item.operation,payloadJson,item.actorUserId,createdAt]
    });
    results.push({id,idempotencyKey});
    await stageSnapshot({table:item.table,operation:item.operation,payload:item.payload});
    for(const snapshot of item.additionalSnapshots||[])await stageSnapshot(snapshot);
  }

  for(const snapshot of snapshotState.values()){
    if(snapshot.payload===null){
      statements.push({
        query:"DELETE FROM local_cached_records WHERE table_name=$1 AND record_id=$2",
        values:[snapshot.table,snapshot.recordId]
      });
    }else{
      statements.push({
        query:"INSERT OR REPLACE INTO local_cached_records (table_name,record_id,payload_json,cached_at) VALUES ($1,$2,$3,$4)",
        values:[snapshot.table,snapshot.recordId,JSON.stringify(snapshot.payload),createdAt]
      });
    }
  }

  await executeLocalTransaction(statements);
  return results;
}

export async function enqueueLocalChange(input: {
  table: string;
  operation: QueueOperation;
  payload: Record<string, unknown>;
  actorUserId: string;
  idempotencyKey?: string;
}): Promise<string> {
  if (!OFFLINE_TABLES.has(input.table)) throw new Error("table_not_allowed_for_offline_queue");
  if (!input.actorUserId.trim()) throw new Error("offline_actor_required");
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  const id = makeId();
  const createdAt = new Date().toISOString();
  const idempotencyKey = input.idempotencyKey || makeId();
  const payloadJson = JSON.stringify(input.payload);
  await db.execute(
    `INSERT INTO local_sync_queue
      (id, idempotency_key, table_name, operation, payload_json, actor_user_id, status, attempts, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,'pending',0,$7)
      ON CONFLICT(idempotency_key) DO NOTHING`,
    [id, idempotencyKey, input.table, input.operation, payloadJson, input.actorUserId, createdAt]
  );
  const rows = await db.select<Array<{
    id: string; table_name: string; operation: QueueOperation;
    payload_json: string; actor_user_id: string;
  }>>(
    "SELECT id, table_name, operation, payload_json, actor_user_id FROM local_sync_queue WHERE idempotency_key = $1",
    [idempotencyKey]
  );
  const existing = rows[0];
  if (!existing) throw new Error("local_queue_insert_failed");
  if (existing.table_name !== input.table ||
      existing.operation !== input.operation ||
      existing.payload_json !== payloadJson ||
      existing.actor_user_id !== input.actorUserId) {
    throw new Error("local_idempotency_key_reused_with_different_payload");
  }
  return existing.id;
}

export async function listPendingLocalChanges(limit = 100): Promise<QueuedLocalChange[]> {
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  const rows = await db.select<Array<{
    id: string; idempotency_key: string; table_name: string; operation: QueueOperation;
    payload_json: string; actor_user_id: string; created_at: string; attempts: number; last_error: string | null;
  }>>(
    "SELECT id, idempotency_key, table_name, operation, payload_json, actor_user_id, created_at, attempts, last_error FROM local_sync_queue WHERE status = 'pending' OR (status = 'failed' AND (last_attempt_at IS NULL OR last_attempt_at <= $2)) ORDER BY created_at, rowid LIMIT $1",
    [Math.max(1, Math.min(500, Math.floor(limit))), new Date(Date.now()-30_000).toISOString()]
  );
  return rows.map(row => ({
    id: row.id,
    idempotency_key: row.idempotency_key,
    table_name: row.table_name,
    operation: row.operation,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    actor_user_id: row.actor_user_id,
    created_at: row.created_at,
    attempts: row.attempts,
    last_error: row.last_error
  }));
}

export async function setLocalChangeStatus(
  id: string,
  status: "pending" | "syncing" | "failed",
  errorMessage?: string
): Promise<void> {
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  await db.execute(
    "UPDATE local_sync_queue SET status = $1, attempts = attempts + CASE WHEN $1 = 'syncing' THEN 1 ELSE 0 END, last_attempt_at = CASE WHEN $1 IN ('syncing','failed') THEN $2 ELSE last_attempt_at END, last_error = $3 WHERE id = $4",
    [status, new Date().toISOString(), errorMessage || null, id]
  );
}

export async function acknowledgeLocalChange(id: string): Promise<void> {
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  await db.execute("DELETE FROM local_sync_queue WHERE id = $1", [id]);
}

export async function saveLocalTableSnapshot(table: string, rows: Array<Record<string, unknown>>): Promise<void> {
  if(!LOCAL_CACHE_TABLES.has(table))throw new Error("table_not_allowed_for_local_cache");
  const db=await getDatabase();
  await initializeDesktopOfflineStore();
  const cachedAt=new Date().toISOString();
  const archiveDependencies:Record<string,string[]> = {
    device_sessions_archive:["device_sessions","session_orders"],
    session_orders_archive:["device_sessions","session_orders"],
    drink_accounts_archive:["drink_accounts","drink_account_orders"],
    drink_account_orders_archive:["drink_accounts","drink_account_orders"],
    fridge_stock_movements:["sales","session_orders","drink_account_orders","fridge_stock_movements"]
  };
  const protectedTables=[...new Set([table,...(archiveDependencies[table]||[])])];
  const protectedPlaceholders=protectedTables.map((_,index)=>"$"+(index+2)).join(",");
  const pending=await db.select<Array<{count:number}>>(
    `SELECT COUNT(*) AS count FROM local_sync_queue
      WHERE status IN ('pending','syncing','failed')
        AND table_name IN (${protectedTables.map((_,index)=>"$"+(index+1)).join(",")})`,
    protectedTables
  );
  if(Number(pending[0]?.count||0)>0)return;

  const guard=`NOT EXISTS (
    SELECT 1 FROM local_sync_queue
    WHERE status IN ('pending','syncing','failed')
      AND table_name IN (${protectedPlaceholders})
  )`;
  const statements:LocalSqlStatement[]=[{
    query:`DELETE FROM local_cached_records WHERE table_name=$1 AND ${guard}`,
    values:[table,...protectedTables]
  }];
  for(const row of rows){
    const recordId=typeof row.id==="string"?row.id:null;
    if(!recordId)continue;
    statements.push({
      query:`INSERT OR REPLACE INTO local_cached_records
        (table_name,record_id,payload_json,cached_at)
        SELECT $1,$2,$3,$4 WHERE ${guard}`,
      values:[table,recordId,JSON.stringify(row),cachedAt,...protectedTables]
    });
  }
  await executeLocalTransaction(statements);
}

export async function upsertLocalCacheRows(
  table:string,
  rows:Array<Record<string,unknown>>
):Promise<void>{
  if(!LOCAL_CACHE_TABLES.has(table))throw new Error("table_not_allowed_for_local_cache");
  if(!rows.length)return;
  await initializeDesktopOfflineStore();
  const cachedAt=new Date().toISOString();
  const statements:LocalSqlStatement[]=rows.map(row=>{
    const recordId=typeof row.id==="string"?row.id:null;
    if(!recordId)throw new Error("local_cache_record_id_required");
    return {
      query:"INSERT OR REPLACE INTO local_cached_records (table_name,record_id,payload_json,cached_at) VALUES ($1,$2,$3,$4)",
      values:[table,recordId,JSON.stringify(row),cachedAt]
    };
  });
  await executeLocalTransaction(statements);
}

export async function applyLocalChangeToSnapshot(input:{
  table:string;
  operation:QueueOperation;
  payload:Record<string,unknown>;
}):Promise<void>{
  if(!LOCAL_CACHE_TABLES.has(input.table))throw new Error("table_not_allowed_for_local_cache");
  const recordId=typeof input.payload.id==="string"?input.payload.id:null;
  if(!recordId)throw new Error("local_change_record_id_required");
  await initializeDesktopOfflineStore();
  if(input.operation==="delete"){
    await executeLocalTransaction([{
      query:"DELETE FROM local_cached_records WHERE table_name=$1 AND record_id=$2",
      values:[input.table,recordId]
    }]);
    return;
  }
  let payload=input.payload;
  if(input.operation==="update"){
    const db=await getDatabase();
    const rows=await db.select<Array<{payload_json:string}>>(
      "SELECT payload_json FROM local_cached_records WHERE table_name=$1 AND record_id=$2",
      [input.table,recordId]
    );
    if(!rows[0])throw new Error("local_cached_record_not_found");
    payload={...JSON.parse(rows[0].payload_json),...input.payload};
  }
  await executeLocalTransaction([{
    query:"INSERT OR REPLACE INTO local_cached_records (table_name,record_id,payload_json,cached_at) VALUES ($1,$2,$3,$4)",
    values:[input.table,recordId,JSON.stringify(payload),new Date().toISOString()]
  }]);
}

export async function readLocalTableSnapshot<T extends Record<string, unknown> = Record<string, unknown>>(table: string): Promise<T[]> {
  if (!LOCAL_CACHE_TABLES.has(table)) throw new Error("table_not_allowed_for_local_cache");
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  const rows = await db.select<Array<{ payload_json: string }>>(
    "SELECT payload_json FROM local_cached_records WHERE table_name = $1 ORDER BY record_id",
    [table]
  );
  return rows.map(row => JSON.parse(row.payload_json) as T);
}

export async function hasPendingLocalChange(
  table: string,
  recordId: string,
  referenceField = "id"
): Promise<boolean> {
  if (!OFFLINE_TABLES.has(table) || !recordId) return false;
  if (!/^[a-zA-Z0-9_]+$/.test(referenceField)) throw new Error("invalid_local_queue_reference_field");
  const db=await getDatabase();
  await initializeDesktopOfflineStore();
  const rows=await db.select<Array<{payload_json:string}>>(
    "SELECT payload_json FROM local_sync_queue WHERE table_name=$1 AND status IN ('pending','syncing','failed')",
    [table]
  );
  return rows.some(row=>{
    try {
      const payload=JSON.parse(row.payload_json) as Record<string,unknown>;
      return String(payload[referenceField]??"")===recordId;
    } catch { return false; }
  });
}

export async function countPendingLocalChanges(): Promise<number> {
  const db = await getDatabase();
  await initializeDesktopOfflineStore();
  const rows = await db.select<Array<{ count: number }>>(
    "SELECT COUNT(*) AS count FROM local_sync_queue"
  );
  return Number(rows[0]?.count || 0);
}

export type DesktopSyncSummary = {
  processed: number;
  pending: number;
  failed: number;
  lastError: string | null;
};

/**
 * Replays queued changes in creation order through authenticated Supabase RPCs.
 * Server-side operation receipts make retries safe if the HTTP response is lost.
 */
export async function syncPendingLocalChanges(
  client: {
    rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: any; error: any }>;
    auth?: {
      refreshSession: () => Promise<{ data: { session?: unknown } | null; error: any }>;
    };
  },
  actorUserId: string,
  limit = 25
): Promise<DesktopSyncSummary> {
  if (!actorUserId.trim()) throw new Error("desktop_sync_actor_required");
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { processed: 0, pending: await countPendingLocalChanges(), failed: 0, lastError: null };
  }

  const pending = await listPendingLocalChanges(limit);
  let processed = 0;
  let failed = 0;
  let lastError: string | null = null;
  const blockedDependencies = new Set<string>();
  const dependenciesFor = (change: QueuedLocalChange): string[] => {
    const payload=change.payload;
    const keys:string[]=[];
    if(Array.isArray(payload.__bebo_dependencies)) {
      payload.__bebo_dependencies.forEach((key:any)=>{
        if(typeof key==="string" && key.length>0) keys.push(key);
      });
    }
    // Every update/delete must wait for an earlier insert of the same row.
    // This prevents a failed local create from being followed by a no-op
    // delete that would otherwise be acknowledged under row-level security.
    if(typeof payload.id==="string") keys.push("record:"+change.table_name+":"+payload.id);

    if(change.table_name==="devices" && typeof payload.id==="string") keys.push("device:"+payload.id);
    if(change.table_name==="products" && typeof payload.id==="string") keys.push("product:"+payload.id);
    if(change.table_name==="sales"){
      if(typeof payload.product_id==="string") keys.push("product:"+payload.product_id);
      if(typeof payload.id==="string") keys.push("sale:"+payload.id);
    }
    if(change.table_name==="expenses" && typeof payload.id==="string") keys.push("expense:"+payload.id);
    if(change.table_name==="device_sessions"){
      const sessionId=typeof payload.session_id==="string"?payload.session_id:
        typeof payload.id==="string"?payload.id:null;
      if(sessionId)keys.push("session:"+sessionId);
      if(typeof payload.device_id==="string")keys.push("device:"+payload.device_id);
    }
    if(change.table_name==="session_orders") {
      if(typeof payload.session_id==="string") keys.push("session:"+payload.session_id);
      if(typeof payload.menu_item_id==="string") keys.push("menu:"+payload.menu_item_id);
    }
    if(change.table_name==="drink_accounts" && typeof payload.id==="string") {
      keys.push("account:"+payload.id);
    }
    if(change.table_name==="drink_account_orders") {
      if(typeof payload.account_id==="string") keys.push("account:"+payload.account_id);
      if(typeof payload.menu_item_id==="string") keys.push("menu:"+payload.menu_item_id);
    }
    if(change.table_name==="bebo_menu" && typeof payload.id==="string") {
      keys.push("menu:"+payload.id);
    }
    if(change.table_name==="fridge_inventory_items") {
      if(typeof payload.id==="string") keys.push("fridge-item:"+payload.id);
      if(typeof payload.menu_item_id==="string") keys.push("menu:"+payload.menu_item_id);
    }
    if(change.table_name==="fridge_stock_movements" && typeof payload.item_id==="string") {
      keys.push("fridge-item:"+payload.item_id);
    }
    if(change.table_name==="fridge_stocktakes" && typeof payload.id==="string") {
      keys.push("stocktake:"+payload.id);
    }
    if(change.table_name==="fridge_stocktake_items" && typeof payload.stocktake_id==="string") {
      keys.push("stocktake:"+payload.stocktake_id);
      if(typeof payload.item_id==="string") keys.push("fridge-item:"+payload.item_id);
    }
    return keys;
  };

  for (const change of pending) {
    const dependencies=dependenciesFor(change);
    if(dependencies.some(key=>blockedDependencies.has(key))){
      await setLocalChangeStatus(change.id,"failed","مؤجل لأن عملية سابقة مرتبطة به لم تتم مزامنتها بعد.");
      failed++;
      lastError=lastError||"dependent_operation_waiting_for_previous_sync";
      continue;
    }
    if (change.actor_user_id !== actorUserId) {
      // Never replay an employee's pending work under a different login.
      await setLocalChangeStatus(change.id, "failed", "العملية محفوظة لحساب موظف آخر. سجّل الدخول بالحساب الأصلي لمزامنتها.");
      failed++;
      lastError = lastError || "pending_change_belongs_to_another_user";
      // This employee's work stays queued, but independent rows owned by the
      // currently signed-in employee can still synchronize.
      for(const key of dependencies) blockedDependencies.add(key);
      continue;
    }

    await setLocalChangeStatus(change.id, "syncing");
    let rpcName = "apply_desktop_change";
    const remotePayload={...change.payload};
    delete remotePayload.__bebo_dependencies;
    let rpcArgs: Record<string, unknown> = {
      p_operation_id: change.idempotency_key,
      p_table: change.table_name,
      p_operation: change.operation,
      p_payload: remotePayload
    };

    if (change.payload.__bebo_sync_action === "start_device_session") {
      rpcName = "start_device_session_offline";
      rpcArgs = {
        p_operation_id: change.idempotency_key,
        p_device_id: change.payload.device_id,
        p_session_id: change.payload.id,
        p_mode: change.payload.session_mode,
        p_minutes: change.payload.planned_duration_minutes ?? null,
        p_started_at: change.payload.started_at,
        p_hourly_rate: change.payload.hourly_rate
      };
    } else if (change.payload.__bebo_sync_action === "close_device_session") {
      rpcName = "close_device_session_offline";
      rpcArgs = {
        p_operation_id: change.idempotency_key,
        p_session_id: change.payload.session_id,
        p_device_id: change.payload.device_id,
        p_ended_at: change.payload.ended_at,
        p_play_charge: change.payload.play_charge,
        p_drinks_charge: change.payload.drinks_charge,
        p_discount_amount: change.payload.discount_amount ?? 0,
        p_discount_reason: change.payload.discount_reason ?? null
      };
    } else if (change.payload.__bebo_sync_action === "update_device_session") {
      rpcName = "update_device_session_offline";
      rpcArgs = {
        p_operation_id: change.idempotency_key,
        p_session_id: change.payload.id,
        p_device_id: change.payload.device_id,
        p_session_patch: change.payload.session_patch,
        p_device_patch: change.payload.device_patch
      };
    }

    let syncError: any = null;
    try {
      let response = await client.rpc(rpcName, rpcArgs);
      syncError = response.error;
      const authExpired = syncError && (
        syncError.code === "PGRST303" ||
        syncError.code === "PGRST301" ||
        syncError.status === 401 ||
        String(syncError.message || "").toLowerCase().includes("jwt expired")
      );
      if (authExpired && client.auth?.refreshSession) {
        const refreshed = await client.auth.refreshSession();
        if (!refreshed.error && refreshed.data?.session) {
          response = await client.rpc(rpcName, rpcArgs);
          syncError = response.error;
        }
      }
    } catch (error) {
      syncError = error;
    }
    if (syncError) {
      const errorText = typeof syncError.message === "string" ? syncError.message : "desktop_sync_failed";
      await setLocalChangeStatus(change.id, "failed", errorText);
      failed++;
      lastError = lastError || errorText;
      for(const key of dependencies) blockedDependencies.add(key);
      const lowerError = errorText.toLowerCase();
      const mustStop = /failed to fetch|networkerror|network request failed|fetch failed|err_internet_disconnected|err_network_changed|load failed|jwt expired|invalid jwt|unauthorized|401/.test(lowerError);
      // A real connectivity/auth failure should pause the worker. Business or
      // RLS failures are isolated to their dependency group so unrelated
      // sales/expenses keep synchronizing without breaking session order.
      if (mustStop) break;
      continue;
    }

    await acknowledgeLocalChange(change.id);
    processed++;
  }

  return {
    processed,
    pending: await countPendingLocalChanges(),
    failed,
    lastError
  };
}
