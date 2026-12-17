CREATE TABLE IF NOT EXISTS workspace_state (
    id TEXT PRIMARY KEY,
    orders_json TEXT NOT NULL,
    calendar_json TEXT NOT NULL,
    suppliers_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
