/**
 * Cloudflare Pages Function: /api/workspace
 * Connects the Prelux / ECI Order & Schedule Management System to Cloudflare D1 (SQLite).
 *
 * Endpoints:
 *  - GET  /api/workspace  : Fetch all orders, 2027 calendar events, and suppliers from D1
 *  - PUT  /api/workspace  : Save full workspace to D1 (Admin credentials required)
 *  - POST /api/workspace  : Handle 'login' and 'updatePasswords' actions against D1 users table
 */

const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Prelux-User, X-Prelux-Pass"
};

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            ...CORS_HEADERS
        }
    });
}

/**
 * Helper: Execute D1 prepared statements in safe batches (max 80 per batch)
 * to support large Excel imports (e.g., 500+ rows from 12.xlsx).
 */
async function runChunkedBatch(db, statements, chunkSize = 80) {
    for (let i = 0; i < statements.length; i += chunkSize) {
        const chunk = statements.slice(i, i + chunkSize);
        await db.batch(chunk);
    }
}

/**
 * Helper: Verify Admin credentials against D1 `users` table
 */
async function verifyAdmin(db, username, password) {
    if (!username || !password) return false;
    const row = await db
        .prepare("SELECT role FROM users WHERE username = ? AND password = ?")
        .bind(username.trim().toLowerCase(), password)
        .first();
    return Boolean(row && row.role === "admin");
}

/**
 * OPTIONS /api/workspace — Handle CORS preflight
 */
export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * GET /api/workspace — Load Orders, Calendar Events & Suppliers from D1
 */
export async function onRequestGet(context) {
    const { env } = context;
    if (!env.DB) {
        return jsonResponse({ ok: false, error: "D1 database binding 'DB' is not configured." }, 500);
    }

    try {
        const [ordersRes, eventsRes, suppliersRes] = await Promise.all([
            env.DB.prepare("SELECT * FROM orders ORDER BY sort_index ASC, rowid ASC").all(),
            env.DB.prepare("SELECT month, day, supplier, event_text FROM calendar_events").all(),
            env.DB.prepare("SELECT name FROM calendar_suppliers ORDER BY sort_order ASC").all()
        ]);

        // Map SQLite snake_case columns to frontend camelCase objects
        const orders = (ordersRes.results || []).map((r) => ({
            id: r.id,
            eciOrderNo: r.eci_order_no || "",
            supplier: r.supplier || "",
            orderDate: r.order_date || "",
            piNo: r.pi_no || "",
            code: r.code || "",
            description: r.description || "",
            orderQty: Number(r.order_qty) || 0,
            shippedQty: Number(r.shipped_qty) || 0,
            piShipDate: r.pi_ship_date || "",
            remark: r.remark || "",
            etd: r.etd || "",
            eta: r.eta || "",
            vessel: r.vessel || "",
            containerNo: r.container_no || "",
            status: r.status || "Pending"
        }));

        // Reconstruct nested calendar matrix: { [month]: { [day]: { [supplier]: eventText } } }
        const calendarData = {};
        for (const ev of eventsRes.results || []) {
            if (!calendarData[ev.month]) calendarData[ev.month] = {};
            if (!calendarData[ev.month][ev.day]) calendarData[ev.month][ev.day] = {};
            calendarData[ev.month][ev.day][ev.supplier] = ev.event_text;
        }

        const calendarSuppliers = (suppliersRes.results || []).map((s) => s.name);

        return jsonResponse({
            ok: true,
            orders,
            calendarData,
            calendarSuppliers
        });
    } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "Failed to query D1 database." }, 500);
    }
}

/**
 * PUT /api/workspace — Persist full workspace state to D1 (Admin only)
 */
export async function onRequestPut(context) {
    const { request, env } = context;
    if (!env.DB) {
        return jsonResponse({ ok: false, error: "D1 database binding 'DB' is not configured." }, 500);
    }

    try {
        // Enforce Admin authentication on all write operations
        const user = request.headers.get("X-Prelux-User") || "";
        const pass = request.headers.get("X-Prelux-Pass") || "";
        const authorized = await verifyAdmin(env.DB, user, pass);
        if (!authorized) {
            return jsonResponse({ ok: false, error: "Unauthorized: Administrator credentials required." }, 403);
        }

        const body = await request.json();
        const orders = Array.isArray(body.orders) ? body.orders : [];
        const calendarData = body.calendarData && typeof body.calendarData === "object" ? body.calendarData : {};
        const calendarSuppliers = Array.isArray(body.calendarSuppliers) ? body.calendarSuppliers : [];

        // 1. Clear existing tables before bulk re-sync
        await env.DB.batch([
            env.DB.prepare("DELETE FROM orders"),
            env.DB.prepare("DELETE FROM calendar_suppliers"),
            env.DB.prepare("DELETE FROM calendar_events")
        ]);

        // 2. Insert Orders
        const orderInsertSql = `
            INSERT INTO orders (
                id, eci_order_no, supplier, order_date, pi_no, code, description,
                order_qty, shipped_qty, pi_ship_date, remark, etd, eta,
                vessel, container_no, status, sort_index, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `;
        const orderStmts = orders.map((o, idx) =>
            env.DB.prepare(orderInsertSql).bind(
                String(o.id || `ord_${Date.now()}_${idx}`),
                String(o.eciOrderNo || ""),
                String(o.supplier || ""),
                String(o.orderDate || ""),
                String(o.piNo || ""),
                String(o.code || ""),
                String(o.description || ""),
                Number(o.orderQty) || 0,
                Number(o.shippedQty) || 0,
                String(o.piShipDate || ""),
                String(o.remark || ""),
                String(o.etd || ""),
                String(o.eta || ""),
                String(o.vessel || ""),
                String(o.containerNo || ""),
                String(o.status || "Pending"),
                idx
            )
        );
        if (orderStmts.length > 0) await runChunkedBatch(env.DB, orderStmts);

        // 3. Insert Calendar Suppliers
        const supStmts = calendarSuppliers.map((name, idx) =>
            env.DB.prepare("INSERT INTO calendar_suppliers (name, sort_order) VALUES (?, ?)").bind(String(name), idx)
        );
        if (supStmts.length > 0) await runChunkedBatch(env.DB, supStmts);

        // 4. Insert Calendar Events
        const eventStmts = [];
        const eventInsertSql = `
            INSERT INTO calendar_events (month, day, supplier, event_text, updated_at)
            VALUES (?, ?, ?, ?, datetime('now'))
        `;
        for (const [month, daysObj] of Object.entries(calendarData)) {
            if (!daysObj || typeof daysObj !== "object") continue;
            for (const [day, supObj] of Object.entries(daysObj)) {
                if (!supObj || typeof supObj !== "object") continue;
                for (const [supplier, eventText] of Object.entries(supObj)) {
                    const cleanText = String(eventText || "").trim();
                    if (cleanText) {
                        eventStmts.push(
                            env.DB.prepare(eventInsertSql).bind(month, String(day), supplier, cleanText)
                        );
                    }
                }
            }
        }
        if (eventStmts.length > 0) await runChunkedBatch(env.DB, eventStmts);

        return jsonResponse({
            ok: true,
            savedOrders: orders.length,
            savedEvents: eventStmts.length,
            updatedAt: new Date().toISOString()
        });
    } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "Failed to save workspace to D1." }, 500);
    }
}

/**
 * POST /api/workspace — Login verification & Admin password updates
 */
export async function onRequestPost(context) {
    const { request, env } = context;
    if (!env.DB) {
        return jsonResponse({ ok: false, error: "D1 database binding 'DB' is not configured." }, 500);
    }

    try {
        const body = await request.json();

        // Action 1: Sign-In Authentication
        if (body.action === "login") {
            const username = String(body.username || "").trim().toLowerCase();
            const password = String(body.password || "");
            const row = await env.DB
                .prepare("SELECT username, role FROM users WHERE username = ? AND password = ?")
                .bind(username, password)
                .first();

            if (!row) {
                return jsonResponse({ ok: false, error: "Invalid username or password." }, 401);
            }
            return jsonResponse({ ok: true, user: { username: row.username, role: row.role } });
        }

        // Action 2: Update Account Passwords (Admin only)
        if (body.action === "updatePasswords") {
            const user = request.headers.get("X-Prelux-User") || "";
            const pass = request.headers.get("X-Prelux-Pass") || "";
            const authorized = await verifyAdmin(env.DB, user, pass);
            if (!authorized) {
                return jsonResponse({ ok: false, error: "Unauthorized." }, 403);
            }

            const newAdminPwd = String(body.adminPassword || "").trim();
            const newGuestPwd = String(body.guestPassword || "").trim();
            if (!newAdminPwd || !newGuestPwd) {
                return jsonResponse({ ok: false, error: "Passwords cannot be empty." }, 400);
            }

            await env.DB.batch([
                env.DB.prepare("UPDATE users SET password = ?, updated_at = datetime('now') WHERE username = 'admin'").bind(newAdminPwd),
                env.DB.prepare("UPDATE users SET password = ?, updated_at = datetime('now') WHERE username = 'guest'").bind(newGuestPwd)
            ]);
            return jsonResponse({ ok: true });
        }

        return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
    } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "Request failed." }, 500);
    }
}