/* ============================================================
   Shared cart, branding & config utilities
   Loaded on every page AFTER js/restaurant-config.js and BEFORE
   page-specific scripts.
   ------------------------------------------------------------
   Important: the cart stored in localStorage contains ONLY
   { id, quantity } pairs. Prices are NEVER persisted client-side
   — they are always resolved from Supabase at render time.
   ============================================================ */

const BASE_CONFIG =
  typeof window !== "undefined" && window.RESTAURANT_CONFIG
    ? window.RESTAURANT_CONFIG
    : {};

const STORAGE_PREFIX = BASE_CONFIG.storagePrefix || "restaurant-app";
const CART_KEY = `${STORAGE_PREFIX}-cart`;
const BRANCH_KEY = `${STORAGE_PREFIX}-branch`;
const BRANCH_INFO_KEY = `${STORAGE_PREFIX}-branch-info`;
const ORDER_KEY = `${STORAGE_PREFIX}-order`;
const FLASH_KEY = `${STORAGE_PREFIX}-flash`;

const CONFIG = Object.assign(
  {
    restaurantName: "Restaurant",
    websiteName: "Restaurant",
    tagline: "Freshly Prepared, Served Hot",
    shortTagline: "Authentic Cuisine",
    description: "Order freshly prepared food online. Delivery and pickup available.",
    logoUrl: "assets/logo.svg",
    colors: {},
    currencySymbol: "Rs",
    currencyLocale: "en-PK",
    supabaseUrl: "",
    supabaseKey: "",
    deliveryFee: 150,
    freeDeliveryThreshold: 1500,
    minOrder: 300,
    phone: "",
    email: "",
    adminEmailPlaceholder: "admin@example.com",
    address: "",
    hours: "",
    openingHours: [],
    hero: {},
    prepTime: "25–35 min",
    deliveryTime: "40–50 min",
    emptyCartMessage: "Add some delicious items to get started!",
    social: {},
    footerDescription: "",
    footerCopyrightSuffix: "All rights reserved.",
    mapDefaultCenter: [33.5651, 73.0169],
    mapDefaultZoom: 13,
    mapTileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    mapAttribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  },
  BASE_CONFIG
);

if (typeof window !== "undefined") {
  window.CONFIG = CONFIG;
}

/* ---------- Supabase Client ---------- */
const supabaseClient =
  typeof window !== "undefined" && window.supabase?.createClient
    ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey)
    : null;

if (typeof window !== "undefined") {
  window.supabaseClient = supabaseClient;
  window.__passwordRecoveryActive = false;
  if (supabaseClient && supabaseClient.auth && typeof supabaseClient.auth.onAuthStateChange === "function") {
    supabaseClient.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        window.__passwordRecoveryActive = true;
      } else if (event === "SIGNED_OUT") {
        window.__passwordRecoveryActive = false;
      }
    });
  }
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
  const locale = CONFIG.currencyLocale || "en-PK";
  return CONFIG.currencySymbol + " " + Number(n).toLocaleString(locale);
}

function formatOrderItemOptions(snapshot) {
  try {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      return [];
    }
    const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
    const lines = [];
    for (const group of groups) {
      if (!group || typeof group !== "object") continue;
      const selections = Array.isArray(group.selections) ? group.selections : [];
      const names = [];
      for (const sel of selections) {
        if (!sel || typeof sel !== "object") continue;
        const name = typeof sel.name === "string" ? sel.name.trim() : "";
        if (!name) continue;
        const qty = Number(sel.qty);
        if (Number.isFinite(qty) && qty > 1) {
          names.push(`${name} x${qty}`);
        } else {
          names.push(name);
        }
      }
      if (names.length === 0) continue;
      const rawLabel =
        typeof group.label === "string" && group.label.trim()
          ? group.label.trim()
          : typeof group.group_name === "string" && group.group_name.trim()
          ? group.group_name.trim()
          : "";
      lines.push(rawLabel ? `${rawLabel}: ${names.join(", ")}` : names.join(", "));
    }
    return lines;
  } catch (e) {
    return [];
  }
}

if (typeof window !== "undefined") {
  window.formatOrderItemOptions = formatOrderItemOptions;
}

/* ---------- Central Branding & Theme ---------- */
function applyBrandTheme() {
  if (typeof document === "undefined" || !CONFIG.colors) return;
  const root = document.documentElement;
  const colorMap = {
    primary: "--primary",
    primaryDark: "--primary-dark",
    primaryDeep: "--primary-deep",
    primaryHover: "--primary-hover",
    accent: "--accent",
    accentSoft: "--accent-soft",
  };
  Object.entries(colorMap).forEach(([key, cssVar]) => {
    if (CONFIG.colors[key]) {
      root.style.setProperty(cssVar, CONFIG.colors[key]);
    }
  });
}

function applyRestaurantBranding() {
  if (typeof document === "undefined") return;

  const titleEl = document.querySelector("title[data-page-title]");
  if (titleEl) {
    const pageTitle = titleEl.getAttribute("data-page-title");
    if (pageTitle === "home") {
      document.title = `${CONFIG.websiteName} — ${CONFIG.tagline} | Order Online`;
    } else if (pageTitle) {
      document.title = `${pageTitle} — ${CONFIG.websiteName}`;
    }
  }

  const descMeta = document.querySelector('meta[name="description"][data-brand-description]');
  if (descMeta) {
    const template = descMeta.getAttribute("data-brand-description");
    if (template === "home") {
      descMeta.setAttribute("content", CONFIG.description);
    } else if (template) {
      descMeta.setAttribute("content", template.replace(/\{restaurantName\}/g, CONFIG.restaurantName));
    }
  }

  const safeLogoUrl = safeUrl(CONFIG.logoUrl);
  if (safeLogoUrl) {
    document.querySelectorAll('link[rel="icon"]').forEach((link) => {
      link.setAttribute("href", safeLogoUrl);
    });
    document.querySelectorAll("[data-brand-logo]").forEach((img) => {
      img.setAttribute("src", safeLogoUrl);
      img.setAttribute("alt", `${CONFIG.restaurantName} logo`);
    });
  }

  document.querySelectorAll("[data-brand-name]").forEach((el) => {
    el.textContent = CONFIG.restaurantName;
  });

  document.querySelectorAll("[data-brand-tag]").forEach((el) => {
    el.textContent = CONFIG.shortTagline;
  });

  document.querySelectorAll("[data-contact-phone]").forEach((el) => {
    el.textContent = CONFIG.phone;
  });

  document.querySelectorAll("[data-contact-address]").forEach((el) => {
    el.textContent = CONFIG.address;
  });

  document.querySelectorAll("[data-contact-email]").forEach((el) => {
    el.textContent = CONFIG.email;
  });

  document.querySelectorAll("[data-admin-email-input]").forEach((el) => {
    if (CONFIG.adminEmailPlaceholder) {
      el.setAttribute("placeholder", CONFIG.adminEmailPlaceholder);
    }
  });

  const hero = CONFIG.hero || {};
  document.querySelectorAll("[data-hero-eyebrow]").forEach((el) => {
    if (hero.eyebrow) el.textContent = hero.eyebrow;
  });
  document.querySelectorAll("[data-hero-headline]").forEach((el) => {
    if (hero.headline) el.textContent = hero.headline;
  });
  document.querySelectorAll("[data-hero-subtitle]").forEach((el) => {
    if (hero.subtitle) el.textContent = hero.subtitle;
  });
  document.querySelectorAll("[data-hero-image]").forEach((img) => {
    const safeHeroUrl = safeUrl(hero.imageUrl);
    if (safeHeroUrl) {
      img.setAttribute("src", safeHeroUrl);
      if (hero.imageAlt) img.setAttribute("alt", hero.imageAlt);
    } else {
      if (img.parentElement && img.parentElement.classList.contains("hero-media")) {
        img.parentElement.classList.add("no-img");
      }
      img.hidden = true;
    }
  });
  document.querySelectorAll("[data-stat-prep]").forEach((el) => {
    el.textContent = CONFIG.prepTime;
  });
  document.querySelectorAll("[data-stat-delivery]").forEach((el) => {
    el.textContent = CONFIG.deliveryTime;
  });
  document.querySelectorAll("[data-stat-rating]").forEach((el) => {
    if (hero.rating) el.textContent = hero.rating;
  });
  document.querySelectorAll("[data-cart-empty-text]").forEach((el) => {
    el.textContent = CONFIG.emptyCartMessage;
  });

  document.querySelectorAll("[data-footer-description]").forEach((el) => {
    el.textContent = CONFIG.footerDescription;
  });

  document.querySelectorAll("[data-footer-hours]").forEach((ul) => {
    if (Array.isArray(CONFIG.openingHours) && CONFIG.openingHours.length > 0) {
      ul.innerHTML = CONFIG.openingHours.map((line) => `<li>${escapeHTML(line)}</li>`).join("");
    }
  });

  document.querySelectorAll("[data-footer-social]").forEach((wrap) => {
    const labels = {
      instagram: "Instagram",
      facebook: "Facebook",
      whatsapp: "WhatsApp",
      tiktok: "TikTok",
    };
    const links = Object.entries(CONFIG.social || {})
      .map(([key, url]) => [key, typeof url === "string" ? safeUrl(url) : ""])
      .filter(([, url]) => url !== "")
      .map(
        ([key, url]) =>
          `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(
            labels[key] || key
          )}</a>`
      );
    if (links.length > 0) {
      wrap.innerHTML = links.join(" · ");
      wrap.hidden = false;
    } else {
      wrap.hidden = true;
    }
  });

  const year = new Date().getFullYear();
  document.querySelectorAll("[data-footer-copyright]").forEach((el) => {
    const suffix = CONFIG.footerCopyrightSuffix ? ` ${CONFIG.footerCopyrightSuffix}` : "";
    el.innerHTML = `© <span id="year">${year}</span> ${escapeHTML(CONFIG.restaurantName)}.${escapeHTML(suffix)}`;
  });

  document.querySelectorAll("[data-currency-symbol]").forEach((el) => {
    el.textContent = CONFIG.currencySymbol;
  });
  document.querySelectorAll("[data-currency-template]").forEach((el) => {
    const tpl = el.getAttribute("data-currency-template");
    if (tpl) el.textContent = tpl.replace(/\{currency\}/g, CONFIG.currencySymbol);
  });
  document.querySelectorAll("[data-zero-price]").forEach((el) => {
    el.textContent = formatPrice(0);
  });
  document.querySelectorAll("[data-negative-zero-price]").forEach((el) => {
    el.textContent = "-" + formatPrice(0);
  });

  applyBranchFooter(readCachedBranchInfo());
}

/* ---------- Branch-Aware Footer ---------- */
function cleanBranchText(val) {
  if (val === null || val === undefined) return "";
  const str = String(val).trim();
  if (!str || str === "null" || str === "undefined") return "";
  return str;
}

function formatBranchTime(timeStr) {
  const raw = cleanBranchText(timeStr);
  if (!raw) return "";
  const match = raw.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return raw;
  let hours = Number(match[1]);
  const minutes = match[2];
  if (!Number.isFinite(hours) || hours < 0 || hours > 23) return raw;
  const period = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${hours}:${minutes} ${period}`;
}

function formatBranchHoursRange(openTime, closeTime) {
  const open = formatBranchTime(openTime);
  const close = formatBranchTime(closeTime);
  if (open && close) return `${open} – ${close}`;
  return open || close || "";
}

function getKarachiMinutesNow(nowDate = new Date()) {
  try {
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
  } catch (e) {
    return null;
  }
}

function parseTimeToMinutes(timeStr) {
  const raw = cleanBranchText(timeStr);
  if (!raw) return null;
  const match = raw.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function getBranchOpenStatus(branch, nowDate = new Date()) {
  if (!branch) {
    return { isOpen: true, hoursText: "", nextOpenText: "" };
  }

  const openMin = parseTimeToMinutes(branch.open_time);
  const closeMin = parseTimeToMinutes(branch.close_time);
  const hoursText = formatBranchHoursRange(branch.open_time, branch.close_time);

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

  const openLabel = formatBranchTime(branch.open_time);
  const opensToday = nowMin < openMin;
  const nextOpenText = openLabel
    ? `Opens ${opensToday ? "today" : "tomorrow"} at ${openLabel}`
    : "";

  return { isOpen: false, hoursText, nextOpenText };
}

function saveCachedBranchInfo(branch) {
  try {
    if (!branch || branch.id == null) {
      localStorage.removeItem(BRANCH_INFO_KEY);
      return;
    }
    const snapshot = {
      id: branch.id,
      name: cleanBranchText(branch.name),
      city: cleanBranchText(branch.city),
      address: cleanBranchText(branch.address),
      phone: cleanBranchText(branch.phone),
      open_time: cleanBranchText(branch.open_time),
      close_time: cleanBranchText(branch.close_time),
      accepting_orders: branch.accepting_orders !== false,
    };
    localStorage.setItem(BRANCH_INFO_KEY, JSON.stringify(snapshot));
  } catch (e) {
    /* storage unavailable */
  }
}

function readCachedBranchInfo() {
  try {
    const raw = localStorage.getItem(BRANCH_INFO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const savedId = localStorage.getItem(BRANCH_KEY);
    if (savedId && parsed.id != null && String(parsed.id) !== String(savedId)) {
      return null;
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

function applyBranchFooter(branch) {
  if (typeof document === "undefined") return;

  const bName = cleanBranchText(branch?.name);
  const bCity = cleanBranchText(branch?.city);
  const bAddress = cleanBranchText(branch?.address);
  const bPhone = cleanBranchText(branch?.phone);
  const bEmail = cleanBranchText(branch?.email);
  const bHours = formatBranchHoursRange(branch?.open_time, branch?.close_time);
  const bAccepting = branch ? branch.accepting_orders !== false : true;

  const displayBranchName =
    bName && bCity && !bName.toLowerCase().includes(bCity.toLowerCase())
      ? `${bName} · ${bCity}`
      : bName;

  document.querySelectorAll("[data-branch-footer-name-row]").forEach((row) => {
    const target = row.querySelector("[data-branch-footer-name]");
    if (displayBranchName) {
      if (target) target.textContent = displayBranchName;
      row.hidden = false;
    } else {
      if (target) target.textContent = "";
      row.hidden = true;
    }
  });

  const resolvedPhone = bPhone || cleanBranchText(CONFIG.phone);
  document.querySelectorAll("[data-contact-phone]").forEach((el) => {
    el.textContent = resolvedPhone;
    const row = el.closest("[data-contact-phone-row]");
    if (row) row.hidden = !resolvedPhone;
  });

  const resolvedAddress = bAddress || cleanBranchText(CONFIG.address);
  document.querySelectorAll("[data-contact-address]").forEach((el) => {
    el.textContent = resolvedAddress;
    const row = el.closest("[data-contact-address-row]");
    if (row) row.hidden = !resolvedAddress;
  });

  const resolvedEmail = bEmail || cleanBranchText(CONFIG.email);
  document.querySelectorAll("[data-contact-email]").forEach((el) => {
    el.textContent = resolvedEmail;
    const row = el.closest("[data-contact-email-row]");
    if (row) row.hidden = !resolvedEmail;
  });

  document.querySelectorAll("[data-footer-hours]").forEach((ul) => {
    if (bHours) {
      const items = [`<li>Daily · ${escapeHTML(bHours)}</li>`];
      if (branch && !bAccepting) {
        items.push(`<li class="footer-status-closed">Currently not accepting orders</li>`);
      }
      ul.innerHTML = items.join("");
    } else if (Array.isArray(CONFIG.openingHours) && CONFIG.openingHours.length > 0) {
      ul.innerHTML = CONFIG.openingHours.map((line) => `<li>${escapeHTML(line)}</li>`).join("");
    } else {
      ul.innerHTML = "";
    }
  });

  document.querySelectorAll("[data-footer-branch-bar]").forEach((bar) => {
    if (!branch || (!displayBranchName && !bAddress && !bPhone && !bHours)) {
      bar.innerHTML = "";
      bar.hidden = true;
      return;
    }

    const parts = [];
    if (displayBranchName) {
      parts.push(
        `<span class="footer-branch-item"><strong>${escapeHTML(displayBranchName)}</strong></span>`
      );
    }
    if (bAddress) {
      parts.push(
        `<span class="footer-branch-item">📍 ${escapeHTML(bAddress)}</span>`
      );
    }
    if (bPhone) {
      parts.push(
        `<span class="footer-branch-item">📞 ${escapeHTML(bPhone)}</span>`
      );
    }
    if (bHours) {
      parts.push(
        `<span class="footer-branch-item">🕒 ${escapeHTML(bHours)}</span>`
      );
    }
    bar.innerHTML = parts.join("");
    bar.hidden = parts.length === 0;
  });
}

if (typeof window !== "undefined") {
  window.applyBranchFooter = applyBranchFooter;
  window.saveCachedBranchInfo = saveCachedBranchInfo;
  window.readCachedBranchInfo = readCachedBranchInfo;
  window.getBranchOpenStatus = getBranchOpenStatus;
}

applyBrandTheme();
if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyRestaurantBranding);
  } else {
    applyRestaurantBranding();
  }
}

function escapeHTML(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function safeUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "https://localhost";
    const parsed = new URL(raw, base);
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:" ||
      parsed.protocol === "tel:"
    ) {
      return raw;
    }
  } catch (e) {
    return "";
  }
  return "";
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
