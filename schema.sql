-- ============================================================================
-- Prelux / ECI Order & Schedule Management System
-- Cloudflare D1 (SQLite) Database Schema
-- Execute via: wrangler d1 execute prelux-eci-db --remote --file=./schema.sql
-- ============================================================================

-- 1. Orders Table (Table 1: 15 fields + sort order & timestamp)
CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    eci_order_no TEXT DEFAULT '',
    supplier TEXT NOT NULL DEFAULT '',
    order_date TEXT DEFAULT '',
    pi_no TEXT DEFAULT '',
    code TEXT NOT NULL DEFAULT '',
    description TEXT DEFAULT '',
    order_qty INTEGER NOT NULL DEFAULT 0,
    shipped_qty INTEGER NOT NULL DEFAULT 0,
    pi_ship_date TEXT DEFAULT '',
    remark TEXT DEFAULT '',
    etd TEXT DEFAULT '',
    eta TEXT DEFAULT '',
    vessel TEXT DEFAULT '',
    container_no TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Pending',
    sort_index INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Indexes for fast filtering, sorting & Product Code aggregation
CREATE INDEX IF NOT EXISTS idx_orders_eci_no ON orders(eci_order_no);
CREATE INDEX IF NOT EXISTS idx_orders_supplier ON orders(supplier);
CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(code);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_etd ON orders(etd);
CREATE INDEX IF NOT EXISTS idx_orders_eta ON orders(eta);

-- 2. Calendar Suppliers Table (Ordered columns for Table 2 Matrix)
CREATE TABLE IF NOT EXISTS calendar_suppliers (
    name TEXT PRIMARY KEY,
    sort_order INTEGER NOT NULL DEFAULT 0
);

-- 3. 2027 Master Calendar Events Table (Table 2: Month x Day x Supplier)
CREATE TABLE IF NOT EXISTS calendar_events (
    month TEXT NOT NULL,
    day TEXT NOT NULL,
    supplier TEXT NOT NULL,
    event_text TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (month, day, supplier)
);

CREATE INDEX IF NOT EXISTS idx_calendar_month ON calendar_events(month);
CREATE INDEX IF NOT EXISTS idx_calendar_supplier ON calendar_events(supplier);

-- 4. Users Table (Admin & Guest Role-Based Access Control)
CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'guest')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seed default built-in accounts (Admin: full write access, Guest: read-only)
INSERT OR IGNORE INTO users (username, password, role) VALUES
    ('admin', 'admin123', 'admin'),
    ('guest', 'guest123', 'guest');