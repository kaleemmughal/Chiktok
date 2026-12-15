// File: functions/api/check-promo.js (Day 26 — Promo Code Preview)

export function onRequest() {
  return Response.json({ error: "Method not allowed." }, { status: 405 });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // 1. Safely parse JSON body
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  // 2. Validate code & subtotal
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (code.length < 1 || code.length > 40) {
    return Response.json({ error: "Please enter a promo code." }, { status: 400 });
  }

  const subtotal = body.subtotal;
  if (!Number.isInteger(subtotal) || subtotal < 0 || subtotal > 10000000) {
    return Response.json({ error: "Invalid cart total." }, { status: 400 });
  }

  // 3. Fetch store settings (promo_enabled, branch_mode, default_branch_id)
  let settingsRes;
  try {
    settingsRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/settings?key=in.(promo_enabled,branch_mode,default_branch_id)&select=key,value`,
      {
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
        }
      }
    );
  } catch (err) {
    console.error("Promo settings lookup failed:", err?.message || err);
    return Response.json({ error: "Could not check the promo code right now." }, { status: 500 });
  }

  if (!settingsRes.ok) {
    console.error("Promo settings lookup error:", settingsRes.status, await settingsRes.text().catch(() => ""));
    return Response.json({ error: "Could not check the promo code right now." }, { status: 500 });
  }

  const settingsData = await settingsRes.json();
  const settingsMap = {};
  if (Array.isArray(settingsData)) {
    for (const row of settingsData) {
      if (row && row.key != null) {
        settingsMap[row.key] =
          row.value !== undefined && row.value !== null ? String(row.value) : "";
      }
    }
  }

  if (settingsMap.promo_enabled !== "true") {
    return Response.json({ error: "Promo codes are not available." }, { status: 400 });
  }

  // 3b. Per-IP rate limit (10 hits / 60s)
  const connectingIp = request.headers.get("CF-Connecting-IP");
  if (!connectingIp || !env.IP_HASH_SALT) {
    console.warn("CF-Connecting-IP or IP_HASH_SALT missing; skipping promo rate limit.");
  } else {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${connectingIp}|${env.IP_HASH_SALT}`)
    );
    const ipHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    let rlRes;
    try {
      rlRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/rate_limit_hit`, {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          p_route: "check-promo",
          p_ip_hash: ipHash,
          p_limit: 10,
          p_window_seconds: 60
        })
      });
    } catch (err) {
      console.error("rate_limit_hit RPC failed:", err?.message || err);
      return Response.json(
        { error: "Could not check the promo code right now." },
        { status: 503 }
      );
    }

    if (!rlRes.ok) {
      console.error(
        "rate_limit_hit RPC error:",
        rlRes.status,
        await rlRes.text().catch(() => "")
      );
      return Response.json(
        { error: "Could not check the promo code right now." },
        { status: 503 }
      );
    }

    let allowed;
    try {
      allowed = await rlRes.json();
    } catch (err) {
      console.error("rate_limit_hit RPC invalid JSON:", err?.message || err);
      return Response.json(
        { error: "Could not check the promo code right now." },
        { status: 503 }
      );
    }

    if (allowed === false) {
      return Response.json(
        {
          error: "Too many promo attempts. Please wait a minute and try again.",
          code: "rate_limited"
        },
        {
          status: 429,
          headers: { "Retry-After": "60" }
        }
      );
    }
    if (allowed !== true) {
      console.error("rate_limit_hit RPC returned unexpected payload:", allowed);
      return Response.json(
        { error: "Could not check the promo code right now." },
        { status: 503 }
      );
    }
  }

  // 4. Resolve branch exactly like create-order.js (no fallback to branch 1)
  const mode = settingsMap.branch_mode === "multi" ? "multi" : "single";
  const branchId =
    mode === "multi" ? Number(body.branch_id) : Number(settingsMap.default_branch_id);

  if (!Number.isInteger(branchId) || branchId <= 0) {
    return Response.json(
      { error: "Please select a restaurant branch first." },
      { status: 400 }
    );
  }

  // 5. Preview promo via apply_promo RPC (p_redeem = false)
  let rpcRes;
  try {
    rpcRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/apply_promo`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        p_code: code,
        p_subtotal: subtotal,
        p_branch_id: branchId,
        p_redeem: false
      })
    });
  } catch (err) {
    console.error("apply_promo RPC failed:", err?.message || err);
    return Response.json({ error: "Could not check the promo code right now." }, { status: 500 });
  }

  if (!rpcRes.ok) {
    console.error("apply_promo RPC error:", rpcRes.status, await rpcRes.text().catch(() => ""));
    return Response.json({ error: "Could not check the promo code right now." }, { status: 500 });
  }

  let result;
  try {
    result = await rpcRes.json();
  } catch (err) {
    console.error("apply_promo RPC invalid JSON:", err?.message || err);
    return Response.json({ error: "Could not check the promo code right now." }, { status: 500 });
  }

  if (!result || typeof result !== "object") {
    console.error("apply_promo RPC returned unexpected payload");
    return Response.json({ error: "Could not check the promo code right now." }, { status: 500 });
  }

  if (result.valid !== true) {
    console.log("Promo rejected:", result.reason);
    return Response.json(
      { error: "Invalid or expired promo code.", code: "promo_invalid" },
      { status: 400 }
    );
  }

  return Response.json(
    {
      valid: true,
      code: result.code,
      type: result.type,
      value: result.value,
      discount: result.discount
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store"
      }
    }
  );
}
