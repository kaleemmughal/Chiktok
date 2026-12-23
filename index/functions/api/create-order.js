// File: functions/api/create-order.js (Day 10 — Validate & Price)
const PK_PHONE_REGEX = /^(?:03\d{2}-?\d{7}|\+923\d{9})$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHADOW_MODE = true;

function normalizeLineNote(raw) {
  return raw
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
}

// Earth radius 6371 km; e.g. haversineKm(0, 0, 0, 1) is about 111.19.
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const la1 = toRad(lat1);
  const la2 = toRad(lat2);
  const dLat = toRad(Number(lat2) - Number(lat1));
  const dLng = toRad(Number(lng2) - Number(lng1));
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const round2 = (x) => Math.round(x * 100) / 100;

function parseCoord(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null; // null, undefined, "", booleans, arrays, objects are all rejected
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

  // 2. Validate customer fields
  const customer_name = String(body.customer_name || "").trim();
  const rawPhone = String(body.phone || "").trim().replace(/\s+/g, "");
  const order_type = body.order_type;
  const address = String(body.address || "").trim();
  const notes = String(body.notes || "").trim().slice(0, 500);

  if (customer_name.length < 2 || customer_name.length > 100) {
    return Response.json({ error: "Please enter your full name (2-100 characters)." }, { status: 400 });
  }
  if (!PK_PHONE_REGEX.test(rawPhone)) {
    return Response.json(
      { error: "Please enter a valid Pakistani mobile number (e.g. 03001234567 or +923001234567)." },
      { status: 400 }
    );
  }
  if (order_type !== "delivery" && order_type !== "pickup") {
    return Response.json({ error: "order_type must be 'delivery' or 'pickup'." }, { status: 400 });
  }
  if (order_type === "delivery" && address.length < 5) {
    return Response.json({ error: "Delivery address is required for delivery orders." }, { status: 400 });
  }
  if (address.length > 300) {
    return Response.json({ error: "Address is too long (max 300 characters)." }, { status: 400 });
  }

  let lat = null;
  let lng = null;
  if (order_type === "delivery") {
    const parsedLat = parseCoord(body.lat);
    const parsedLng = parseCoord(body.lng);
    if (parsedLat === null || parsedLng === null) {
      return Response.json({ error: "Please set your delivery location on the map." }, { status: 400 });
    }
    if (
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180 ||
      (parsedLat === 0 && parsedLng === 0)
    ) {
      return Response.json(
        { error: "Your delivery location is not valid. Please move the pin and try again." },
        { status: 400 }
      );
    }
    lat = Math.round(parsedLat * 1e6) / 1e6;
    lng = Math.round(parsedLng * 1e6) / 1e6;
  }

  // 3. Validate cart items array & merge duplicate lines (id + sorted option_ids + normalized note)
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
    return Response.json({ error: "Cart must contain between 1 and 30 items." }, { status: 400 });
  }

  const qtyById = new Map();
  const lineMap = new Map();
  const mergedLines = [];
  for (const entry of body.items) {
    const rawId = entry?.id;
    const rawQty = entry?.qty;
    const id = typeof rawId === "boolean" || rawId === null || rawId === "" || Array.isArray(rawId) ? NaN : Number(rawId);
    const qty = typeof rawQty === "boolean" || rawQty === null || rawQty === "" || Array.isArray(rawQty) ? NaN : Number(rawQty);
    if (!Number.isInteger(id) || id <= 0) {
      return Response.json({ error: `Invalid item id: ${entry?.id}` }, { status: 400 });
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
      return Response.json({ error: `Quantity for item #${id} must be a whole number between 1 and 20.` }, { status: 400 });
    }

    let sortedOptionIds = [];
    if (entry?.option_ids !== undefined && entry?.option_ids !== null) {
      if (!Array.isArray(entry.option_ids) || entry.option_ids.length > 20) {
        return Response.json({ error: `Invalid options for item #${id}.` }, { status: 400 });
      }
      for (const optId of entry.option_ids) {
        if (typeof optId !== "number" || !Number.isInteger(optId) || optId <= 0) {
          return Response.json({ error: `Invalid option id for item #${id}.` }, { status: 400 });
        }
      }
      sortedOptionIds = [...entry.option_ids].sort((a, b) => a - b);
    }

    let normalizedNote = "";
    if (entry?.note !== undefined && entry?.note !== null) {
      if (typeof entry.note !== "string") {
        return Response.json({ error: `Invalid note for item #${id}.` }, { status: 400 });
      }
      normalizedNote = normalizeLineNote(entry.note);
      if (normalizedNote.length > 140) {
        return Response.json({ error: `Note for item #${id} cannot exceed 140 characters.` }, { status: 400 });
      }
    }

    let expectedUnitPrice = null;
    if (entry?.expected_unit_price !== undefined && entry?.expected_unit_price !== null) {
      if (
        typeof entry.expected_unit_price !== "number" ||
        !Number.isInteger(entry.expected_unit_price) ||
        entry.expected_unit_price < 0
      ) {
        return Response.json({ error: `Invalid expected price for item #${id}.` }, { status: 400 });
      }
      expectedUnitPrice = entry.expected_unit_price;
    }

    const mergedQty = (qtyById.get(id) || 0) + qty;
    if (mergedQty > 20) {
      return Response.json({ error: `Total quantity for item #${id} cannot exceed 20.` }, { status: 400 });
    }
    qtyById.set(id, mergedQty);

    const mergeKey = `${id}|${sortedOptionIds.join(",")}|${normalizedNote}`;
    const existingLine = lineMap.get(mergeKey);
    if (existingLine) {
      existingLine.quantity += qty;
      if (expectedUnitPrice !== null && existingLine.expected_unit_price === null) {
        existingLine.expected_unit_price = expectedUnitPrice;
      }
    } else {
      const line = {
        item_id: id,
        quantity: qty,
        option_ids: sortedOptionIds,
        note: normalizedNote,
        expected_unit_price: expectedUnitPrice
      };
      lineMap.set(mergeKey, line);
      mergedLines.push(line);
    }
  }

  // 3b. Resolve optional authenticated user from Authorization header
  const authHeader = request.headers.get("Authorization");
  let userId = null;

  if (authHeader !== null) {
    const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
    const token = match ? match[1] : "";
    if (!match || token.length > 4096) {
      return Response.json(
        { error: "Invalid login session.", code: "invalid_session" },
        { status: 401 }
      );
    }

    let authRes;
    try {
      authRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: {
          apikey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${token}`
        },
        signal: AbortSignal.timeout(5000)
      });
    } catch (err) {
      console.error("Supabase Auth verification failed:", err?.message || err);
      return Response.json(
        { error: "We could not verify your login right now. Please try again.", code: "auth_unavailable" },
        { status: 503 }
      );
    }

    if (authRes.status === 401 || authRes.status === 403) {
      return Response.json(
        { error: "Your login session has expired. Please log in again.", code: "invalid_session" },
        { status: 401 }
      );
    }

    if (!authRes.ok) {
      console.error("Supabase Auth verification returned error status:", authRes.status);
      return Response.json(
        { error: "We could not verify your login right now. Please try again.", code: "auth_unavailable" },
        { status: 503 }
      );
    }

    let user;
    try {
      user = await authRes.json();
    } catch (err) {
      console.error("Supabase Auth verification returned invalid JSON:", err?.message || err);
      return Response.json(
        { error: "We could not verify your login right now. Please try again.", code: "auth_unavailable" },
        { status: 503 }
      );
    }

    if (typeof user?.id !== "string" || !UUID_REGEX.test(user.id)) {
      console.error("Supabase Auth verification returned invalid user id");
      return Response.json(
        { error: "We could not verify your login right now. Please try again.", code: "auth_unavailable" },
        { status: 503 }
      );
    }

    userId = user.id;
  }

  // 3c. Verify Turnstile & enforce phone / IP rate limits
  if (!env.TURNSTILE_SECRET_KEY) {
    console.error("TURNSTILE_SECRET_KEY is not configured.");
    return Response.json({ error: "Store is not configured correctly." }, { status: 500 });
  }

  const token = typeof body.turnstile_token === "string" ? body.turnstile_token : "";
  if (!token || token.length > 2048) {
    return Response.json(
      { error: "Please complete the security check.", code: "captcha_failed" },
      { status: 400 }
    );
  }

  const connectingIp = request.headers.get("CF-Connecting-IP");
  const turnstileForm = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token
  });
  if (connectingIp) {
    turnstileForm.set("remoteip", connectingIp);
  }

  let turnstileData;
  try {
    const turnstileRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: turnstileForm.toString(),
      signal: AbortSignal.timeout(5000)
    });
    if (!turnstileRes.ok) {
      console.error("Turnstile siteverify returned HTTP", turnstileRes.status);
      return Response.json(
        { error: "Security check is unavailable. Please try again.", code: "captcha_unavailable" },
        { status: 503 }
      );
    }
    turnstileData = await turnstileRes.json();
  } catch (err) {
    console.error("Turnstile siteverify failed:", err?.message || err);
    return Response.json(
      { error: "Security check is unavailable. Please try again.", code: "captcha_unavailable" },
      { status: 503 }
    );
  }

  if (turnstileData?.success !== true) {
    return Response.json(
      { error: "Security check failed. Please try again.", code: "captcha_failed" },
      { status: 400 }
    );
  }

  const rateLimitHeaders = {
    apikey: env.SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
  };
  const tenMinAgoIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();

  const last10 = rawPhone.replace(/\D/g, "").slice(-10);
  const variants = [`0${last10}`, `0${last10.slice(0, 3)}-${last10.slice(3)}`, `+92${last10}`];
  let phoneRows;
  try {
    const phoneLimitRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/orders?phone=in.(${variants.map(encodeURIComponent).join(",")})&created_at=gte.${encodeURIComponent(tenMinAgoIso)}&select=id&limit=3`,
      { headers: rateLimitHeaders }
    );
    if (!phoneLimitRes.ok) {
      const errText = await phoneLimitRes.text();
      console.error("Phone rate limit query failed:", errText);
      return Response.json(
        { error: "Could not verify order limits. Please try again." },
        { status: 500 }
      );
    }
    phoneRows = await phoneLimitRes.json();
  } catch (err) {
    console.error("Phone rate limit query error:", err?.message || err);
    return Response.json(
      { error: "Could not verify order limits. Please try again." },
      { status: 500 }
    );
  }

  if (phoneRows.length >= 3) {
    return Response.json(
      {
        error: "Too many recent orders for this phone number. Please wait 10 minutes or call the restaurant.",
        code: "rate_limited"
      },
      { status: 429, headers: { "Retry-After": "600" } }
    );
  }

  let ipHash = null;
  if (connectingIp && env.IP_HASH_SALT) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${connectingIp}|${env.IP_HASH_SALT}`)
    );
    ipHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } else if (!env.IP_HASH_SALT) {
    console.warn("IP_HASH_SALT is not configured; skipping IP rate limit.");
  }

  if (ipHash) {
    let ipRows;
    try {
      const ipLimitRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/orders?ip_hash=eq.${ipHash}&created_at=gte.${encodeURIComponent(tenMinAgoIso)}&select=id&limit=10`,
        { headers: rateLimitHeaders }
      );
      if (!ipLimitRes.ok) {
        const errText = await ipLimitRes.text();
        console.error("IP rate limit query failed:", errText);
        return Response.json(
          { error: "Could not verify order limits. Please try again." },
          { status: 500 }
        );
      }
      ipRows = await ipLimitRes.json();
    } catch (err) {
      console.error("IP rate limit query error:", err?.message || err);
      return Response.json(
        { error: "Could not verify order limits. Please try again." },
        { status: 500 }
      );
    }

    if (ipRows.length >= 10) {
      return Response.json(
        {
          error: "Too many orders from your network. Please wait 10 minutes or call the restaurant.",
          code: "rate_limited"
        },
        { status: 429, headers: { "Retry-After": "600" } }
      );
    }
  }

  // 4. Fetch store settings (accepting_orders, branch_mode, default_branch_id, promo_enabled)
  const settingsRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/settings?key=in.(accepting_orders,branch_mode,default_branch_id,promo_enabled)&select=key,value`,
    {
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
      }
    }
  );

  if (!settingsRes.ok) {
    const errText = await settingsRes.text();
    console.error("Store settings lookup failed:", errText);
    return Response.json({ error: "Could not verify store status." }, { status: 500 });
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

  // Refuse the order while the store is closed (accepting_orders !== 'true')
  if (settingsMap.accepting_orders !== "true") {
    return Response.json(
      { error: "Sorry, we are currently closed and not accepting orders right now." },
      { status: 400 }
    );
  }

  // Optional promo code validation (ignore body.discount and body.total completely)
  const promoCodeRaw = typeof body.promo_code === "string" ? body.promo_code.trim() : "";
  if (promoCodeRaw.length > 40) {
    return Response.json(
      { error: "Invalid promo code.", code: "promo_invalid" },
      { status: 400 }
    );
  }
  if (promoCodeRaw && settingsMap.promo_enabled !== "true") {
    return Response.json(
      { error: "Promo codes are not available.", code: "promo_invalid" },
      { status: 400 }
    );
  }

  // 5. Resolve and validate branch
  const mode = settingsMap.branch_mode === "multi" ? "multi" : "single";
  const branchId =
    mode === "multi" ? Number(body.branch_id) : Number(settingsMap.default_branch_id);

  if (!Number.isInteger(branchId) || branchId <= 0) {
    if (mode === "multi") {
      return Response.json(
        { error: "Please select a restaurant branch before ordering." },
        { status: 400 }
      );
    }
    console.error("Invalid default_branch_id in settings:", settingsMap.default_branch_id);
    return Response.json({ error: "Store is not configured correctly." }, { status: 500 });
  }

  const branchRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/branches?id=eq.${branchId}&select=id,name,is_active,accepting_orders,open_time,close_time,lat,lng,max_delivery_km,base_delivery_km,base_delivery_fee,extra_km_fee,min_delivery_order,free_delivery_enabled,free_delivery_over`,
    {
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
      }
    }
  );

  if (!branchRes.ok) {
    console.error("Branch lookup failed:", await branchRes.text());
    return Response.json({ error: "Could not verify restaurant branch." }, { status: 500 });
  }

  const branchRows = await branchRes.json();
  const branch = Array.isArray(branchRows) ? branchRows[0] : branchRows;

  if (!branch || !branch.is_active) {
    if (mode === "multi") {
      return Response.json({ error: "That branch is not available." }, { status: 400 });
    }
    console.error("Default branch not found or inactive:", branchId);
    return Response.json({ error: "Store is not configured correctly." }, { status: 500 });
  }

  if (!branch.accepting_orders) {
    return Response.json(
      { error: `Sorry, ${branch.name} is not accepting orders right now.` },
      { status: 400 }
    );
  }

  const hoursStatus = checkBranchOpeningHours(branch.open_time, branch.close_time);
  if (!hoursStatus.isOpen) {
    const parts = [`Sorry, ${branch.name} is currently closed.`];
    if (hoursStatus.hoursText) parts.push(`Opening hours: ${hoursStatus.hoursText}.`);
    if (hoursStatus.nextOpenText) parts.push(`${hoursStatus.nextOpenText}.`);
    return Response.json(
      { error: parts.join(" "), code: "branch_closed_hours" },
      { status: 400 }
    );
  }

  // 6 & 7. Price & validate cart lines via price_cart_lines RPC (with legacy shadow pricing)
  async function legacyPlainPrice(items, resolvedBranch) {
    const uniqueIds = Array.from(new Set(items.map(item => item.item_id)));
    if (uniqueIds.length === 0) return new Map();

    const inFilter = `(${uniqueIds.join(",")})`;
    const dbRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/menu_items?id=in.${inFilter}&select=id,name,price,is_available`,
      {
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
        }
      }
    );

    if (!dbRes.ok) {
      throw new Error("Database lookup failed.");
    }
    const dbItems = await dbRes.json();
    const dbMap = new Map(dbItems.map(item => [item.id, item]));

    const branchMenuRes = await fetch(
      `${env.SUPABASE_URL}/rest/v1/branch_menu_items?branch_id=eq.${resolvedBranch.id}&menu_item_id=in.${inFilter}&select=menu_item_id,is_available,price_override`,
      {
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
        }
      }
    );

    if (!branchMenuRes.ok) {
      console.error("Branch menu lookup failed:", await branchMenuRes.text());
      throw new Error("Database lookup failed.");
    }
    const branchMenuItems = await branchMenuRes.json();
    const branchMenuMap = new Map(
      (Array.isArray(branchMenuItems) ? branchMenuItems : []).map(row => [row.menu_item_id, row])
    );

    const priceMap = new Map();
    for (const id of uniqueIds) {
      const dbItem = dbMap.get(id);
      if (!dbItem) continue;
      const override = branchMenuMap.get(id);
      const unitPrice =
        override && override.price_override != null ? override.price_override : dbItem.price;
      priceMap.set(id, unitPrice);
    }
    return priceMap;
  }

  let priceRes;
  try {
    priceRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/price_cart_lines`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        p_branch_id: branchId,
        p_lines: mergedLines.map((line, index) => ({
          line_ref: index,
          item_id: line.item_id,
          quantity: line.quantity,
          option_ids: line.option_ids,
          expected_unit_price: line.expected_unit_price
        }))
      })
    });
  } catch (err) {
    console.error("price_cart_lines RPC failed:", err?.message || err);
    return Response.json({ error: "Database lookup failed." }, { status: 500 });
  }

  if (!priceRes.ok) {
    console.error("price_cart_lines RPC error:", priceRes.status, await priceRes.text().catch(() => ""));
    return Response.json({ error: "Database lookup failed." }, { status: 500 });
  }

  let priceResult;
  try {
    priceResult = await priceRes.json();
  } catch (err) {
    console.error("price_cart_lines RPC invalid JSON:", err?.message || err);
    return Response.json({ error: "Database lookup failed." }, { status: 500 });
  }

  if (!priceResult || typeof priceResult !== "object") {
    console.error("price_cart_lines RPC returned unexpected payload");
    return Response.json({ error: "Database lookup failed." }, { status: 500 });
  }

  if (priceResult.error) {
    if (priceResult.error === "branch_unavailable") {
      return Response.json({ error: "That branch is not available." }, { status: 400 });
    }
    return Response.json({ error: "Invalid cart." }, { status: 400 });
  }

  const rpcLines = Array.isArray(priceResult.lines) ? priceResult.lines : [];

  for (const rpcLine of rpcLines) {
    const issues = Array.isArray(rpcLine?.issues) ? rpcLine.issues : [];
    for (const issue of issues) {
      const code = typeof issue === "string" ? issue : issue?.code;
      if (code === "bad_input") {
        return Response.json({ error: "Invalid cart." }, { status: 400 });
      }
    }
  }

  for (const rpcLine of rpcLines) {
    const issues = Array.isArray(rpcLine?.issues) ? rpcLine.issues : [];
    for (const issue of issues) {
      const code = typeof issue === "string" ? issue : issue?.code;
      if (code === "item_missing") {
        return Response.json({ error: `Menu item #${rpcLine.item_id} does not exist.` }, { status: 400 });
      }
      if (code === "item_unavailable") {
        return Response.json({ error: `Sorry, "${rpcLine.item_name}" is currently sold out.` }, { status: 400 });
      }
      if (code === "item_unavailable_branch") {
        return Response.json(
          { error: `Sorry, "${rpcLine.item_name}" is not available at ${branch.name}.` },
          { status: 400 }
        );
      }
    }
  }

  const cartInvalidLines = [];
  const priceChangedLines = [];
  for (const rpcLine of rpcLines) {
    const issues = Array.isArray(rpcLine?.issues) ? rpcLine.issues : [];
    if (issues.length === 0) continue;
    const hasOtherIssue = issues.some(issue => {
      const code = typeof issue === "string" ? issue : issue?.code;
      return code !== "price_changed";
    });
    const hasPriceChanged = issues.some(issue => {
      const code = typeof issue === "string" ? issue : issue?.code;
      return code === "price_changed";
    });
    if (hasOtherIssue) {
      cartInvalidLines.push({
        line_ref: rpcLine.line_ref,
        item_id: rpcLine.item_id,
        issues: rpcLine.issues
      });
    } else if (hasPriceChanged) {
      priceChangedLines.push({
        line_ref: rpcLine.line_ref,
        item_id: rpcLine.item_id,
        item_name: rpcLine.item_name,
        expected_unit_price: issues.find(i => i.code === "price_changed")?.expected_unit_price,
        unit_price: rpcLine.unit_price
      });
    }
  }

  if (cartInvalidLines.length > 0) {
    return Response.json(
      {
        error: "Some items in your cart changed. Please review your cart.",
        code: "cart_invalid",
        lines: cartInvalidLines
      },
      { status: 409 }
    );
  }

  if (priceChangedLines.length > 0) {
    return Response.json(
      {
        error: "Some prices changed. Please review and confirm.",
        code: "price_changed",
        lines: priceChangedLines,
        subtotal: priceResult.subtotal
      },
      { status: 409 }
    );
  }

  let legacyPriceMap = null;
  if (SHADOW_MODE) {
    const plainLines = mergedLines.filter(line => line.option_ids.length === 0);
    if (plainLines.length > 0) {
      try {
        legacyPriceMap = await legacyPlainPrice(plainLines, branch);
      } catch (err) {
        console.error("Legacy shadow pricing failed:", err?.message || err);
        return Response.json({ error: "Database lookup failed." }, { status: 500 });
      }
    }
  }

  const verifiedItems = [];
  for (let i = 0; i < rpcLines.length; i++) {
    const rpcLine = rpcLines[i];
    const lineIndex = Number(rpcLine.line_ref);
    const mergedLine = Number.isInteger(lineIndex) && mergedLines[lineIndex]
      ? mergedLines[lineIndex]
      : mergedLines[i];
    const hasOptions = mergedLine ? mergedLine.option_ids.length > 0 : false;

    let unitPrice = rpcLine.unit_price;
    if (SHADOW_MODE && !hasOptions && legacyPriceMap && legacyPriceMap.has(rpcLine.item_id)) {
      const legacyUnitPrice = legacyPriceMap.get(rpcLine.item_id);
      if (legacyUnitPrice !== rpcLine.unit_price) {
        console.error("PRICE_SHADOW_MISMATCH", rpcLine.item_id, legacyUnitPrice, rpcLine.unit_price);
      }
      unitPrice = legacyUnitPrice;
    }

    verifiedItems.push({
      menu_item_id: rpcLine.item_id,
      name: rpcLine.item_name,
      unit_price: unitPrice,
      quantity: rpcLine.quantity,
      options: hasOptions && rpcLine.snapshot != null ? rpcLine.snapshot : {},
      note: mergedLine && mergedLine.note ? mergedLine.note : null
    });
  }

  const subtotal = SHADOW_MODE
    ? verifiedItems.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)
    : priceResult.subtotal;

  // 8. Compute server-authoritative delivery fee & total, then insert into `orders`
  let delivery_fee = 0;
  let distance_km = null;

  if (order_type === "delivery") {
    const branchLat = parseCoord(branch.lat);
    const branchLng = parseCoord(branch.lng);
    const max_delivery_km = Number(branch.max_delivery_km);
    const base_delivery_km = Number(branch.base_delivery_km);
    const base_delivery_fee = Number(branch.base_delivery_fee);
    const extra_km_fee = Number(branch.extra_km_fee);
    const min_delivery_order = Number(branch.min_delivery_order);
    const free_delivery_enabled = branch.free_delivery_enabled === true;
    const rawFreeOver =
      branch.free_delivery_over !== null &&
      branch.free_delivery_over !== undefined &&
      branch.free_delivery_over !== ""
        ? Number(branch.free_delivery_over)
        : null;
    const free_delivery_over =
      rawFreeOver !== null && Number.isFinite(rawFreeOver) ? rawFreeOver : null;

    if (branchLat === null || branchLng === null) {
      return Response.json(
        { error: `Delivery is not available from ${branch.name} right now. Please choose pickup.` },
        { status: 400 }
      );
    }

    distance_km = round2(haversineKm(branchLat, branchLng, lat, lng));

    if (distance_km > max_delivery_km) {
      return Response.json(
        {
          error: `Sorry, this location is ${distance_km.toFixed(1)} km away from ${branch.name} (max delivery radius is ${max_delivery_km} km).`
        },
        { status: 400 }
      );
    }

    if (subtotal < min_delivery_order) {
      return Response.json(
        {
          error: `Minimum subtotal for delivery from ${branch.name} is Rs. ${min_delivery_order}.`
        },
        { status: 400 }
      );
    }

    const dH = Math.round(distance_km * 100);
    const bH = Math.round(base_delivery_km * 100);
    const extraKm = dH <= bH ? 0 : Math.ceil((dH - bH) / 100);
    delivery_fee = base_delivery_fee + extraKm * extra_km_fee;

    if (
      free_delivery_enabled === true &&
      free_delivery_over !== null &&
      subtotal >= free_delivery_over
    ) {
      delivery_fee = 0;
    }
  }

  let discount = 0;
  let appliedPromo = null;
  if (promoCodeRaw) {
    let promoRes;
    try {
      promoRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/apply_promo`, {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          p_code: promoCodeRaw,
          p_subtotal: subtotal,
          p_branch_id: branch.id,
          p_redeem: true
        })
      });
    } catch (err) {
      console.error("apply_promo RPC failed:", err?.message || err);
      return Response.json(
        { error: "Could not apply the promo code. Please try again." },
        { status: 500 }
      );
    }

    if (!promoRes.ok) {
      console.error("apply_promo RPC error:", promoRes.status, await promoRes.text().catch(() => ""));
      return Response.json(
        { error: "Could not apply the promo code. Please try again." },
        { status: 500 }
      );
    }

    let promoResult;
    try {
      promoResult = await promoRes.json();
    } catch (err) {
      console.error("apply_promo RPC invalid JSON:", err?.message || err);
      return Response.json(
        { error: "Could not apply the promo code. Please try again." },
        { status: 500 }
      );
    }

    if (!promoResult || typeof promoResult !== "object") {
      console.error("apply_promo RPC returned unexpected payload");
      return Response.json(
        { error: "Could not apply the promo code. Please try again." },
        { status: 500 }
      );
    }

    if (promoResult.valid !== true) {
      console.log("Promo rejected:", promoResult.reason);
      return Response.json(
        { error: "Invalid or expired promo code.", code: "promo_invalid" },
        { status: 400 }
      );
    }

    discount = promoResult.discount;
    appliedPromo = promoResult.code;
  }

  async function releasePromo() {
    if (!appliedPromo) return;
    try {
      const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/release_promo`, {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ p_code: appliedPromo })
      });
      if (!res.ok) {
        console.error("release_promo RPC error:", res.status, await res.text().catch(() => ""));
      }
    } catch (err) {
      console.error("release_promo RPC failed:", err?.message || err);
    }
  }

  const tax = 0;
  const total = subtotal + delivery_fee + tax - discount;

  const supaHeaders = {
    apikey: env.SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };

  const orderRes = await fetch(`${env.SUPABASE_URL}/rest/v1/orders`, {
    method: "POST",
    headers: supaHeaders,
    body: JSON.stringify({
      user_id: userId,
      customer_name,
      phone: rawPhone,
      order_type,
      address: order_type === "delivery" ? address : "",
      lat,
      lng,
      notes,
      branch_id: branch.id,
      subtotal,
      delivery_fee,
      distance_km,
      tax,
      discount,
      promo_code: appliedPromo,
      total,
      status: "received",
      ip_hash: ipHash ?? null
    })
  });

  if (!orderRes.ok) {
    const errText = await orderRes.text();
    console.error("Order insert failed:", errText);
    await releasePromo();
    return Response.json({ error: "Could not save order." }, { status: 500 });
  }

  const [createdOrder] = await orderRes.json();

  // 8. Insert all `order_items` rows in one bulk POST using DB-verified names & prices
  const orderItemsPayload = verifiedItems.map(item => ({
    order_id: createdOrder.id,
    menu_item_id: item.menu_item_id,
    name: item.name,
    unit_price: item.unit_price,
    quantity: item.quantity,
    options: item.options,
    note: item.note
  }));

  const itemsRes = await fetch(`${env.SUPABASE_URL}/rest/v1/order_items`, {
    method: "POST",
    headers: supaHeaders,
    body: JSON.stringify(orderItemsPayload)
  });

  // 9. Compensating rollback: if order_items fails, delete the orphan order row!
  if (!itemsRes.ok) {
    const errText = await itemsRes.text();
    console.error("Order items insert failed, rolling back order:", errText);
    await fetch(`${env.SUPABASE_URL}/rest/v1/orders?id=eq.${createdOrder.id}`, {
      method: "DELETE",
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
      }
    });
    await releasePromo();
    return Response.json({ error: "Could not save order items." }, { status: 500 });
  }

  // 10. Return ONLY safe confirmation identifiers to the browser
  return Response.json(
    {
      ok: true,
      order_number: createdOrder.order_number,
      tracking_token: createdOrder.tracking_token,
      total: createdOrder.total,
      delivery_fee: createdOrder.delivery_fee ?? delivery_fee,
      distance_km:
        createdOrder.distance_km !== undefined ? createdOrder.distance_km : distance_km,
      discount: createdOrder.discount ?? discount,
      promo_code: createdOrder.promo_code ?? appliedPromo,
      branch_id: branch.id,
      branch_name: branch.name
    },
    { status: 201 }
  );
}

/* ---------- Opening Hours Helpers (Asia/Karachi) ---------- */
function parseTimeToMinutes(timeStr) {
  if (timeStr === null || timeStr === undefined) return null;
  const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function formatTimeLabel(timeStr) {
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return "";
  const h24 = Math.floor(mins / 60);
  const m = String(mins % 60).padStart(2, "0");
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${h12}:${m} ${period}`;
}

function getKarachiMinutesNow(nowDate = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(nowDate);
  const hourPart = parts.find((p) => p.type === "hour")?.value;
  const minPart = parts.find((p) => p.type === "minute")?.value;
  let hour = Number(hourPart);
  const minute = Number(minPart);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (hour === 24) hour = 0;
  return hour * 60 + minute;
}

function checkBranchOpeningHours(openTime, closeTime, nowDate = new Date()) {
  const openMin = parseTimeToMinutes(openTime);
  const closeMin = parseTimeToMinutes(closeTime);
  const openLabel = formatTimeLabel(openTime);
  const closeLabel = formatTimeLabel(closeTime);
  const hoursText = openLabel && closeLabel ? `${openLabel} – ${closeLabel}` : "";

  if (openMin === null || closeMin === null) {
    return { isOpen: true, hoursText, nextOpenText: "" };
  }

  // Identical open_time and close_time represents a zero-length window (closed, not 24-hour open).
  if (openMin === closeMin) {
    return { isOpen: false, hoursText, nextOpenText: "" };
  }

  const nowMin = getKarachiMinutesNow(nowDate);
  if (nowMin === null) {
    return { isOpen: true, hoursText, nextOpenText: "" };
  }

  const isOvernight = openMin > closeMin;
  const isOpen = isOvernight
    ? nowMin >= openMin || nowMin < closeMin
    : nowMin >= openMin && nowMin < closeMin;

  if (isOpen) {
    return { isOpen: true, hoursText, nextOpenText: "" };
  }

  const opensToday = nowMin < openMin;
  const nextOpenText = openLabel
    ? `Opens ${opensToday ? "today" : "tomorrow"} at ${openLabel}`
    : "";

  return { isOpen: false, hoursText, nextOpenText };
}