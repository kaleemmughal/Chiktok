/* ============================================================
   Dera Karahi — shared cart & config utilities
   Loaded on every page BEFORE page-specific scripts.
   ------------------------------------------------------------
   Important: the cart stored in localStorage contains ONLY
   { id, quantity } pairs. Prices are NEVER persisted client-side
   — they are always resolved from Supabase at render time.
   ============================================================ */

const CART_KEY = "dera-karahi-cart";
const BRANCH_KEY = "dera-karahi-branch";
const ORDER_KEY = "dera-karahi-order";
const FLASH_KEY = "dera-karahi-flash";

const CONFIG = {
  restaurantName: "Dera Karahi",
  tagline: "Authentic Desi Karahi, Served Sizzling Hot",
  currencySymbol: "Rs",
  supabaseUrl: "https://gwvzjazdwrkuzuijjzrb.supabase.co",
  supabaseKey: "sb_publishable_2CggYIxbMk87FfYKc2Xt5A_RdNTGjjZ",

  // Ordering rules (edit these freely)
  deliveryFee: 150,
  freeDeliveryThreshold: 1500,
  minOrder: 300,

  // Restaurant details (placeholder — update later)
  phone: "+92 300 1234567",
  email: "hello@derakarahi.pk",
  address: "Shop #12, G.T. Road, Rawalpindi",
  hours: "Mon–Sun · 12:00 PM – 12:00 AM",
  prepTime: "25–35 min",
  deliveryTime: "40–50 min",

  // Delivery map defaults
  mapDefaultCenter: [33.5651, 73.0169], // fallback only (Rawalpindi). Edit per client.
  mapDefaultZoom: 13,
  mapTileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  mapAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
};

/* ---------- Supabase Client ---------- */
const supabaseClient =
  typeof window !== "undefined" && window.supabase?.createClient
    ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey)
    : null;

if (typeof window !== "undefined") {
  window.supabaseClient = supabaseClient;
  // Also expose helper on window.supabase for browser console access
  if (window.supabase && supabaseClient) {
    if (!window.supabase.from) {
      window.supabase.from = (...args) => supabaseClient.from(...args);
    }
    if (!window.supabase.auth) {
      window.supabase.auth = supabaseClient.auth;
    }
  }
}

/* ---------- Formatting ---------- */
function formatPrice(n) {
  return CONFIG.currencySymbol + " " + Number(n).toLocaleString("en-PK");
}

function escapeHTML(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function imgUrl(url, w = 640) {
  if (!url) return "";
  if (url.includes("?")) return url;
  return `${url}?auto=format&fit=crop&w=${w}&q=80`;
}

/* ---------- Cart (id + quantity ONLY) ---------- */
function getCart() {
  try {
    const raw = localStorage.getItem(CART_KEY);
    const cart = raw ? JSON.parse(raw) : [];
    return Array.isArray(cart) ? cart : [];
  } catch (e) {
    return [];
  }
}

function saveCart(cart) {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
  } catch (e) {
    /* storage unavailable — fail silently */
  }
}

function getCartCount() {
  return getCart().reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
}

function getCartQuantity(id) {
  const entry = getCart().find((i) => String(i.id) === String(id));
  return entry ? Number(entry.quantity) || 0 : 0;
}

function addToCart(id, qty = 1) {
  setCartQuantity(id, getCartQuantity(id) + qty);
}

function setCartQuantity(id, qty) {
  let cart = getCart();
  if (qty <= 0) {
    cart = cart.filter((i) => String(i.id) !== String(id));
  } else {
    const existing = cart.find((i) => String(i.id) === String(id));
    if (existing) existing.quantity = qty;
    else cart.push({ id: String(id), quantity: qty });
  }
  saveCart(cart);
  updateCartBadge();
  return cart;
}

function clearCart() {
  try {
    localStorage.removeItem(CART_KEY);
  } catch (e) {}
  updateCartBadge();
}

/* ---------- Temporary messages (survive a page redirect) ---------- */
function setFlashMessage(message) {
  try {
    sessionStorage.setItem(FLASH_KEY, String(message || ""));
  } catch (e) {
    /* storage unavailable — ignore */
  }
}

function takeFlashMessage() {
  try {
    const message = sessionStorage.getItem(FLASH_KEY);
    if (message) sessionStorage.removeItem(FLASH_KEY);
    return message || "";
  } catch (e) {
    return "";
  }
}

/* ---------- Menu loading (via Supabase) ---------- */
async function loadMenu() {
  const client =
    supabaseClient ||
    (typeof window !== "undefined" && window.supabase?.createClient
      ? (window.supabaseClient = window.supabase.createClient(
          CONFIG.supabaseUrl,
          CONFIG.supabaseKey
        ))
      : null);

  if (!client) {
    throw new Error(
      "Supabase client is not initialized. Please ensure the Supabase CDN script is included."
    );
  }

  // Fetch categories (ordered by sort_order) and available menu items (ordered by id)
  const [categoriesRes, menuItemsRes] = await Promise.all([
    client
      .from("categories")
      .select("id, name, sort_order")
      .order("sort_order", { ascending: true }),
    client
      .from("menu_items")
      .select("id, category_id, name, description, price, image_url, is_available")
      .eq("is_available", true)
      .order("id", { ascending: true }),
  ]);

  if (categoriesRes.error) {
    console.error("Error fetching categories:", categoriesRes.error);
    throw categoriesRes.error;
  }

  if (menuItemsRes.error) {
    console.error("Error fetching menu items:", menuItemsRes.error);
    throw menuItemsRes.error;
  }

  return {
    categories: categoriesRes.data || [],
    menu_items: menuItemsRes.data || [],
  };
}

function getMenuItems(menu) {
  return Array.isArray(menu?.menu_items) ? menu.menu_items : [];
}

function getCategoryById(menu, id) {
  return (menu?.categories || []).find((c) => String(c.id) === String(id)) || null;
}

function getItemById(menu, id) {
  return getMenuItems(menu).find((i) => String(i.id) === String(id));
}

/* ---------- Cart badge UI ---------- */
function updateCartBadge() {
  const count = getCartCount();
  document.querySelectorAll("[data-cart-badge]").forEach((el) => {
    el.textContent = count;
    el.classList.toggle("is-empty", count === 0);
    el.classList.remove("bump");
    void el.offsetWidth; // restart animation
    el.classList.add("bump");
  });
}

/* ---------- Delivery distance & quote (pure helpers) ---------- */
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

function computeDeliveryQuote(branch, pinLat, pinLng, subtotal) {
  const branchName = branch && branch.name ? String(branch.name).trim() : "this branch";
  const bLat =
    branch && branch.lat !== null && branch.lat !== undefined && branch.lat !== ""
      ? Number(branch.lat)
      : NaN;
  const bLng =
    branch && branch.lng !== null && branch.lng !== undefined && branch.lng !== ""
      ? Number(branch.lng)
      : NaN;
  const pLat =
    pinLat !== null && pinLat !== undefined && pinLat !== "" ? Number(pinLat) : NaN;
  const pLng =
    pinLng !== null && pinLng !== undefined && pinLng !== "" ? Number(pinLng) : NaN;
  const maxKm =
    branch &&
    branch.max_delivery_km !== null &&
    branch.max_delivery_km !== undefined &&
    branch.max_delivery_km !== ""
      ? Number(branch.max_delivery_km)
      : NaN;

  if (
    !branch ||
    !Number.isFinite(bLat) ||
    !Number.isFinite(bLng) ||
    !Number.isFinite(pLat) ||
    !Number.isFinite(pLng) ||
    !Number.isFinite(maxKm) ||
    maxKm <= 0
  ) {
    return {
      ok: false,
      code: "no_coords",
      message: `Delivery is not available from ${branchName} right now. Please choose Pickup.`,
    };
  }

  const rawDist = haversineKm(bLat, bLng, pLat, pLng);
  const distanceKm = Math.round(rawDist * 100) / 100;

  if (distanceKm > maxKm) {
    return {
      ok: false,
      code: "out_of_zone",
      distanceKm,
      message: `Sorry, this location is ${distanceKm.toFixed(1)} km away from ${branchName} (max delivery radius is ${maxKm} km).`,
    };
  }

  const minOrder = Number(branch.min_delivery_order) || 0;
  const sub = Number(subtotal) || 0;
  if (minOrder > 0 && sub < minOrder) {
    return {
      ok: false,
      code: "below_min",
      distanceKm,
      message:
        "Minimum subtotal for delivery from " +
        branchName +
        " is " +
        formatPrice(minOrder) +
        ".",
    };
  }

  const freeEnabled = branch.free_delivery_enabled === true;
  const freeOver =
    branch.free_delivery_over !== null &&
    branch.free_delivery_over !== undefined &&
    branch.free_delivery_over !== ""
      ? Number(branch.free_delivery_over)
      : NaN;

  if (freeEnabled && Number.isFinite(freeOver) && sub >= freeOver) {
    return { ok: true, distanceKm, fee: 0, free: true };
  }

  const baseKm = Number(branch.base_delivery_km) || 0;
  const baseFee = Number(branch.base_delivery_fee) || 0;
  const extraKmFee = Number(branch.extra_km_fee) || 0;
  const extraKm = distanceKm > baseKm ? Math.ceil(distanceKm - baseKm) : 0;
  const fee = Math.max(0, Math.round(baseFee + extraKm * extraKmFee));

  return { ok: true, distanceKm, fee, free: fee === 0 };
}
