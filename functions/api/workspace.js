export async function onRequestGet(context) {
  const { env } = context;
  try {
    const row = await env.DB.prepare(
      "SELECT orders_json, calendar_json, suppliers_json, updated_at FROM workspace_state WHERE id = 'main'"
    ).first();

    if (!row) {
      return Response.json({ empty: true }, { status: 200 });
    }

    return Response.json({
      empty: false,
      orders: JSON.parse(row.orders_json),
      calendarData: JSON.parse(row.calendar_json),
      calendarSuppliers: JSON.parse(row.suppliers_json),
      updatedAt: row.updated_at
    });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    // 简单的角色校验：拦截非管理员写入
    const role = request.headers.get("X-User-Role");
    if (role !== "admin") {
      return Response.json({ error: "Unauthorized: Admin role required" }, { status: 403 });
    }

    const body = await request.json();
    const updatedAt = new Date().toISOString();

    await env.DB.prepare(`
      INSERT INTO workspace_state (id, orders_json, calendar_json, suppliers_json, updated_at)
      VALUES ('main', ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        orders_json = excluded.orders_json,
        calendar_json = excluded.calendar_json,
        suppliers_json = excluded.suppliers_json,
        updated_at = excluded.updated_at
    `)
      .bind(
        JSON.stringify(body.orders || []),
        JSON.stringify(body.calendarData || {}),
        JSON.stringify(body.calendarSuppliers || []),
        updatedAt
      )
      .run();

    return Response.json({ success: true, updatedAt });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
