use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sqlx::{Column, Row};
use tauri::{AppHandle, Manager};
use tauri_plugin_sql::{DbInstances, DbPool};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalSqlStatement {
    query: String,
    #[serde(default)]
    values: Vec<Value>,
    #[serde(default)]
    fetch_rows: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalSqlResult {
    rows_affected: u64,
    rows: Vec<Value>,
}

/// Run a batch on the exact SQLite pool used by @tauri-apps/plugin-sql.
/// Each plugin-sql execute() call is an independent pool operation, so a
/// BEGIN/COMMIT issued as separate JS calls is not a reliable transaction.
/// This command pins all statements to one SQLx transaction/connection.
#[tauri::command]
async fn execute_local_transaction(
    app: AppHandle,
    statements: Vec<LocalSqlStatement>,
) -> Result<Vec<LocalSqlResult>, String> {
    let pool = {
        let instances = app.state::<DbInstances>();
        let guard = instances.0.read().await;
        match guard.get("sqlite:bebo-local.db") {
            Some(DbPool::Sqlite(pool)) => pool.clone(),
            _ => return Err("BeBo local SQLite database is not loaded".to_string()),
        }
    };

    let mut transaction = pool.begin().await.map_err(|error| error.to_string())?;
    let mut results = Vec::with_capacity(statements.len());

    for statement in statements {
        let mut query = sqlx::query(sqlx::AssertSqlSafe(statement.query.as_str()));
        for value in statement.values {
            query = match value {
                Value::Null => query.bind(None::<String>),
                Value::Bool(value) => query.bind(value),
                Value::Number(value) if value.is_i64() => {
                    query.bind(value.as_i64().unwrap_or_default())
                }
                Value::Number(value) if value.is_u64() => {
                    query.bind(value.as_u64().unwrap_or_default() as i64)
                }
                Value::Number(value) => query.bind(value.as_f64().unwrap_or_default()),
                Value::String(value) => query.bind(value),
                other => query.bind(other.to_string()),
            };
        }

        if statement.fetch_rows {
            let rows = query.fetch_all(&mut *transaction).await.map_err(|error| error.to_string())?;
            let mut json_rows = Vec::with_capacity(rows.len());
            for row in &rows {
                let mut object = Map::new();
                for (index, column) in row.columns().iter().enumerate() {
                    let value = if let Ok(value) = row.try_get::<Option<String>, _>(index) {
                        value.map(Value::String).unwrap_or(Value::Null)
                    } else if let Ok(value) = row.try_get::<Option<i64>, _>(index) {
                        value.map(Value::from).unwrap_or(Value::Null)
                    } else if let Ok(value) = row.try_get::<Option<f64>, _>(index) {
                        value.map(Value::from).unwrap_or(Value::Null)
                    } else {
                        Value::Null
                    };
                    object.insert(column.name().to_string(), value);
                }
                json_rows.push(Value::Object(object));
            }
            results.push(LocalSqlResult {
                rows_affected: json_rows.len() as u64,
                rows: json_rows,
            });
        } else {
            let result = query.execute(&mut *transaction).await.map_err(|error| error.to_string())?;
            results.push(LocalSqlResult {
                rows_affected: result.rows_affected(),
                rows: Vec::new(),
            });
        }
    }

    transaction.commit().await.map_err(|error| error.to_string())?;
    Ok(results)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![execute_local_transaction])
        .run(tauri::generate_context!())
        .expect("error while running BeBo PlayStation desktop app");
}
