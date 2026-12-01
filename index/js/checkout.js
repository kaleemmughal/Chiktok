/* ============================================================
   Dera Karahi — checkout page logic (checkout.html)
   ============================================================ */

document.addEventListener("DOMContentLoaded", init);

let menu = { categories: [], menu_items: [] };
let orderType = "delivery";
let lines = [];
let subtotal = 0;
let deliveryFee = 0;
let total = 0;
let isSubmitting = false;
let isStoreClosed = false;
let hasUnavailableItems = false;
let savedAddresses = [];
let isSignedInCustomer = false;
let deliveryPin = null; // { lat, lng } or null
let deliveryMap = null;
let customerMarker = null;
let branchMarker = null;
let mapInitialized = false;
let mapResizeBound = false;

const form = document.getElementById("checkoutForm");

async function init() {
  document.getElementById("year").textContent = new Date().getFullYear();
  updateCartBadge();
  showFlashNotice();

  await initBranchContext();
  applyStoreStatus();

  if (window.BranchStore && typeof BranchStore.onBranchChange === "function") {
    BranchStore.onBranchChange(async (branch) => {
      applyStoreStatus();
      renderBranchInfo();
      updateBranchMarker(branch);
      if (deliveryMap && !deliveryPin) {
        const coords = getBranchCoords(branch);
        if (coords) {
          deliveryMap.setView(coords, 15);
        } else {
          deliveryMap.setView(CONFIG.mapDefaultCenter, CONFIG.mapDefaultZoom);
        }
      }
      if (savedAddresses.length > 0) renderSavedAddressOptions();
      if (getCartCount() === 0) return;
      try {
        menu = await getEffectiveMenu(branch ? branch.id : null);
        computeTotals();
        renderSummary();
      } catch (err) {
        console.error("Failed to refresh checkout for branch:", err);
      }
    });
  }

  if (getCartCount() === 0) {
    renderEmptyCheckout();
    return;
  }

  try {
    const activeBranch =
      window.BranchStore && typeof BranchStore.getActiveBranch === "function"
        ? BranchStore.getActiveBranch()
        : null;
    menu = await getEffectiveMenu(activeBranch ? activeBranch.id : null);
    computeTotals();
    renderBranchInfo();
    renderSummary();
    bindOrderType();
    bindSummaryEvents();
    bindForm();
    initDeliveryMap();
    prefillFromProfile();
  } catch (err) {
    console.error(err);
    document.getElementById("checkoutRoot").innerHTML = `
      <div class="load-error">Could not load the menu. <a href="index.html">Go back to menu</a>.</div>`;
  }
}

function showFlashNotice() {
  const el = document.getElementById("checkoutNotice");
  if (!el) return;

  const message = takeFlashMessage();
  if (!message) {
    el.hidden = true;
    return;
  }

  el.textContent = message;
  el.hidden = false;
}

function renderEmptyCheckout() {
  const infoEl = document.getElementById("checkoutBranchInfo");
  if (infoEl) infoEl.hidden = true;
  document.getElementById("checkoutRoot").innerHTML = `
    <div class="empty-state">
      <span class="emoji">🛒</span>
      <h1>Your cart is empty</h1>
      <p>Add some delicious karahi before checking out.</p>
      <a href="index.html" class="btn btn-primary">Browse Menu</a>
    </div>`;
}

/* ---------- Optional signed-in prefill (guests unaffected) ---------- */
async function prefillFromProfile() {
  const auth = window.DeraAuth;
  if (!auth || typeof auth.getSignedInProfile !== "function") return;

  try {
    const ctx = await auth.getSignedInProfile();
    if (!ctx) {
      isSignedInCustomer = false;
      updateSaveAddressVisibility();
      return;
    }

    isSignedInCustomer = true;
    updateSaveAddressVisibility();

    const profile = ctx.profile || {};
    const meta = (ctx.user && ctx.user.user_metadata) || {};
    const name = String(profile.full_name || meta.full_name || "").trim();
    const phone = String(profile.phone || meta.phone || "").trim();

    const nameInput = document.getElementById("name");
    const phoneInput = document.getElementById("phone");

    // Only fill empty fields — never overwrite what the customer already typed.
    if (nameInput && !nameInput.value.trim() && name) nameInput.value = name;
    if (phoneInput && !phoneInput.value.trim() && phone) phoneInput.value = phone;

    await loadSavedAddresses();
  } catch (err) {
    // Prefill is a convenience only; checkout must keep working for guests.
    console.warn("Could not prefill checkout from profile:", err);
  }
}

async function loadSavedAddresses() {
  const wrap = document.getElementById("savedAddressWrap");
  const select = document.getElementById("savedAddressSelect");
  if (!wrap || !select || !window.supabaseClient) return;

  try {
    const { data, error } = await supabaseClient
      .from("addresses")
      .select("id, label, city, address, lat, lng")
      .order("created_at", { ascending: false });

    if (error || !Array.isArray(data) || data.length === 0) {
      savedAddresses = [];
      wrap.hidden = true;
      return;
    }

    savedAddresses = data;
    renderSavedAddressOptions();
    updateSavedAddressVisibility();

    if (!select.dataset.bound) {
      select.dataset.bound = "1";
      select.addEventListener("change", () => {
        const chosenId = select.value;
        if (!chosenId) return;

        const chosen = savedAddresses.find((a) => String(a.id) === chosenId);
        if (!chosen) return;

        const addressEl = document.getElementById("address");
        if (!addressEl) return;

        const nextText = String(chosen.address || "");
        const currentText = addressEl.value.trim();
        if (currentText && currentText !== nextText.trim()) {
          if (!window.confirm("Replace your current delivery address with this saved address?")) {
            select.value = "";
            return;
          }
        }

        addressEl.value = nextText;
        clearFieldError("address");
        hideFormError();

        const addrLat = toFiniteCoord(chosen.lat);
        const addrLng = toFiniteCoord(chosen.lng);
        if (addrLat !== null && addrLng !== null) {
          setCustomerPin(addrLat, addrLng);
          if (deliveryMap) {
            deliveryMap.setView([roundCoord(addrLat), roundCoord(addrLng)], 16);
          }
        }
      });
    }
  } catch (err) {
    savedAddresses = [];
    wrap.hidden = true;
    console.warn("Could not load saved addresses:", err);
  }
}

function renderSavedAddressOptions() {
  const select = document.getElementById("savedAddressSelect");
  if (!select) return;

  const activeCity = (
    (window.BranchStore &&
      typeof BranchStore.getActiveBranch === "function" &&
      BranchStore.getActiveBranch()?.city) ||
    ""
  )
    .trim()
    .toLowerCase();

  const sorted = savedAddresses
    .map((addr, idx) => {
      const addrCity = String(addr.city || "").trim().toLowerCase();
      const matchesCity = Boolean(activeCity && addrCity && addrCity === activeCity);
      return { addr, idx, matchesCity };
    })
    .sort((a, b) => {
      if (a.matchesCity !== b.matchesCity) return a.matchesCity ? -1 : 1;
      return a.idx - b.idx;
    });

  const previousValue = select.value;
  select.textContent = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Choose a saved address...";
  select.appendChild(placeholder);

  sorted.forEach(({ addr, matchesCity }) => {
    const opt = document.createElement("option");
    opt.value = String(addr.id);
    const label = String(addr.label || "Address").trim();
    const snippet = String(addr.address || "").slice(0, 40);
    const suffix = matchesCity ? " (this branch's city)" : "";
    opt.textContent = `${label}: ${snippet}${suffix}`;
    select.appendChild(opt);
  });

  if (previousValue && sorted.some(({ addr }) => String(addr.id) === previousValue)) {
    select.value = previousValue;
  } else {
    select.value = "";
  }
}

function updateSavedAddressVisibility() {
  const wrap = document.getElementById("savedAddressWrap");
  if (!wrap) return;
  wrap.hidden = orderType !== "delivery" || savedAddresses.length === 0;
}

function updateSaveAddressVisibility() {
  const wrap = document.getElementById("saveAddressWrap");
  if (!wrap) return;
  wrap.hidden = !isSignedInCustomer || orderType !== "delivery";
}

/* ---------- Store open/closed status ---------- */
function applyStoreStatus() {
  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;
  const globalAccepting =
    window.BranchStore && typeof BranchStore.getGlobalAccepting === "function"
      ? BranchStore.getGlobalAccepting()
      : true;

  isStoreClosed =
    !globalAccepting || (activeBranch !== null && activeBranch.accepting_orders === false);

  const banner = document.getElementById("storeClosedBanner");
  if (banner) banner.hidden = !isStoreClosed;

  updatePlaceOrderButton();
}

function updatePlaceOrderButton() {
  const btn = document.getElementById("placeOrder");
  if (!btn || isSubmitting) return;

  const disabled = isStoreClosed || hasUnavailableItems;
  btn.disabled = disabled;
  if (disabled) {
    btn.setAttribute("aria-disabled", "true");
    btn.title = isStoreClosed
      ? "We are currently closed for orders."
      : "Remove unavailable items from your cart before ordering.";
  } else {
    btn.removeAttribute("aria-disabled");
    btn.removeAttribute("title");
  }
}

function renderBranchInfo() {
  const infoEl = document.getElementById("checkoutBranchInfo");
  if (!infoEl) return;

  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;

  infoEl.textContent = "";
  if (!activeBranch) {
    infoEl.hidden = true;
    return;
  }

  const name = String(activeBranch.name || "").trim();
  const city = String(activeBranch.city || "").trim();
  const label = city ? `${name}, ${city}` : name;
  if (!label) {
    infoEl.hidden = true;
    return;
  }

  infoEl.hidden = false;
  const heading = document.createElement("strong");
  heading.textContent = "Ordering from: " + label;
  infoEl.appendChild(heading);

  if (orderType === "pickup") {
    const address = String(activeBranch.address || "").trim();
    const phone = String(activeBranch.phone || "").trim();
    if (address || phone) {
      const details = document.createElement("div");
      details.className = "checkout-branch-pickup";
      if (address) {
        const addrSpan = document.createElement("span");
        addrSpan.textContent = "Pickup address: " + address;
        details.appendChild(addrSpan);
      }
      if (phone) {
        const telDigits = phone.replace(/[^\d+]/g, "");
        if (telDigits) {
          const phoneLink = document.createElement("a");
          phoneLink.className = "track-contact-link";
          phoneLink.href = "tel:" + telDigits;
          phoneLink.textContent = phone;
          details.appendChild(phoneLink);
        }
      }
      infoEl.appendChild(details);
    }
  }
}

/* ---------- Totals (prices always from Supabase) ---------- */
function computeTotals() {
  lines = getCart()
    .map((entry) => {
      const item = getItemById(menu, entry.id);
      if (!item) return null;
      const qty = Number(entry.quantity) || 0;
      const price = item.effectivePrice != null ? item.effectivePrice : item.price;
      const available = item.effectiveAvailable !== false;
      return {
        id: item.id,
        name: item.name,
        price,
        available,
        quantity: qty,
        lineTotal: price * qty,
      };
    })
    .filter(Boolean);

  hasUnavailableItems = lines.some((l) => !l.available);
  subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);

  if (orderType === "delivery") {
    deliveryFee =
      subtotal >= CONFIG.freeDeliveryThreshold || subtotal === 0
        ? 0
        : CONFIG.deliveryFee;
  } else {
    deliveryFee = 0;
  }

  total = subtotal + deliveryFee;
}

/* ---------- Render ---------- */
function renderSummary() {
  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;
  const branchName = activeBranch ? String(activeBranch.name || "").trim() : "this branch";

  document.getElementById("summaryList").innerHTML = lines
    .map(
      (l) => `
      <li class="summary-item${l.available ? "" : " summary-item--unavailable"}">
        <div class="summary-item-main">
          <span class="name">${escapeHTML(l.name)} <span class="qty">× ${l.quantity}</span></span>
          ${
            l.available
              ? ""
              : `<div class="summary-item-unavailable">Not available at ${escapeHTML(branchName)} <button type="button" class="summary-remove-btn" data-remove-item="${l.id}">Remove</button></div>`
          }
        </div>
        <span class="total">${formatPrice(l.lineTotal)}</span>
      </li>`
    )
    .join("");

  document.getElementById("summarySubtotal").textContent = formatPrice(subtotal);
  document.getElementById("summaryFee").textContent =
    deliveryFee === 0 ? "FREE" : formatPrice(deliveryFee);
  document.getElementById("summaryTotal").textContent = formatPrice(total);
  document.getElementById("placeOrderTotal").textContent = formatPrice(total);
  updatePlaceOrderButton();
}

function bindSummaryEvents() {
  const listEl = document.getElementById("summaryList");
  if (!listEl) return;
  listEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-item]");
    if (!btn) return;
    setCartQuantity(btn.dataset.removeItem, 0);
    if (getCartCount() === 0) {
      renderEmptyCheckout();
      return;
    }
    computeTotals();
    renderSummary();
  });
}

function bindOrderType() {
  document.querySelectorAll('input[name="orderType"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      orderType = radio.value;
      document.getElementById("addressField").style.display =
        orderType === "delivery" ? "" : "none";
      updateSavedAddressVisibility();
      updateSaveAddressVisibility();
      computeTotals();
      renderBranchInfo();
      renderSummary();
      clearFieldError("address");
      if (orderType === "delivery") {
        if (!mapInitialized) {
          initDeliveryMap();
        } else if (deliveryMap) {
          setTimeout(() => {
            if (deliveryMap) deliveryMap.invalidateSize();
          }, 50);
        }
      }
    });
  });
}

/* ---------- Delivery map & location pin ---------- */
function toFiniteCoord(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function roundCoord(n) {
  return Math.round(n * 1e6) / 1e6;
}

function getBranchCoords(branch) {
  if (!branch) return null;
  const lat = toFiniteCoord(branch.lat);
  const lng = toFiniteCoord(branch.lng);
  return lat !== null && lng !== null ? [lat, lng] : null;
}

function setPinStatus(message, isError = false) {
  const el = document.getElementById("pinStatus");
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("is-error", Boolean(isError));
}

function updateBranchMarker(branch) {
  if (!deliveryMap || typeof window.L === "undefined") return;
  if (branchMarker) {
    branchMarker.remove();
    branchMarker = null;
  }
  const coords = getBranchCoords(branch);
  if (!coords) return;

  const icon = L.divIcon({
    className: "branch-icon",
    html: "🍴",
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
  branchMarker = L.marker(coords, { icon }).addTo(deliveryMap);
  const tooltipEl = document.createElement("span");
  tooltipEl.textContent = String(branch.name || "Restaurant");
  branchMarker.bindTooltip(tooltipEl);
}

function setCustomerPin(lat, lng, statusOverride) {
  const rLat = roundCoord(lat);
  const rLng = roundCoord(lng);
  deliveryPin = { lat: rLat, lng: rLng };

  if (deliveryMap && typeof window.L !== "undefined") {
    if (customerMarker) {
      customerMarker.setLatLng([rLat, rLng]);
    } else {
      const pinIcon = L.divIcon({
        className: "pin-icon",
        html: "📍",
        iconSize: [32, 32],
        iconAnchor: [16, 32],
      });
      customerMarker = L.marker([rLat, rLng], {
        draggable: true,
        icon: pinIcon,
      }).addTo(deliveryMap);
      customerMarker.on("dragend", () => {
        const pos = customerMarker.getLatLng();
        setCustomerPin(pos.lat, pos.lng);
      });
    }
  }

  setPinStatus(statusOverride || "Pin set. Drag it to adjust.", false);
  hideFormError();
}

function bindUseMyLocationButton() {
  const btn = document.getElementById("useMyLocationBtn");
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = "1";

  btn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      setPinStatus("Your browser does not support location.", true);
      return;
    }

    btn.disabled = true;
    setPinStatus("Finding your location...", false);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        btn.disabled = false;
        const { latitude, longitude, accuracy } = position.coords;
        const lat = toFiniteCoord(latitude);
        const lng = toFiniteCoord(longitude);
        if (lat === null || lng === null) {
          setPinStatus("Your location is unavailable. Tap the map to set your pin.", true);
          return;
        }

        const baseMsg = deliveryMap ? "Pin set. Drag it to adjust." : "Location saved.";
        const accuracyNote =
          Number.isFinite(accuracy) && accuracy > 200
            ? ` Location accuracy is about ${Math.round(accuracy)} m. Please drag the pin to your exact gate.`
            : "";
        setCustomerPin(lat, lng, baseMsg + accuracyNote);

        if (deliveryMap) {
          deliveryMap.setView([roundCoord(lat), roundCoord(lng)], 17);
        }
      },
      (err) => {
        btn.disabled = false;
        const code = err && err.code;
        let msg = "Your location is unavailable. Tap the map to set your pin.";
        if (code === 1) {
          msg =
            "Location permission was denied. Please allow location access or tap the map instead.";
        } else if (code === 3) {
          msg = "Finding your location timed out. Tap the map to set your pin.";
        }
        setPinStatus(msg, true);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

function initDeliveryMap() {
  if (mapInitialized) return;
  if (orderType !== "delivery") return;

  const mapEl = document.getElementById("deliveryMap");
  if (!mapEl) return;

  bindUseMyLocationButton();

  if (typeof window.L === "undefined") {
    mapInitialized = true;
    const wrap = mapEl.closest(".delivery-map-wrap");
    if (wrap) wrap.hidden = true;
    mapEl.hidden = true;
    setPinStatus("Map could not load. Use My Current Location, or choose Pickup.", true);
    return;
  }

  mapInitialized = true;
  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;
  const branchCoords = getBranchCoords(activeBranch);
  const center = branchCoords || CONFIG.mapDefaultCenter;
  const zoom = branchCoords ? 15 : CONFIG.mapDefaultZoom;

  deliveryMap = L.map("deliveryMap", { scrollWheelZoom: false }).setView(center, zoom);
  L.tileLayer(CONFIG.mapTileUrl, {
    maxZoom: 19,
    attribution: CONFIG.mapAttribution,
  }).addTo(deliveryMap);

  updateBranchMarker(activeBranch);

  if (!deliveryPin) {
    setPinStatus("Tap the map to drop a pin on your gate, or use My Current Location.", false);
  }

  deliveryMap.on("click", (e) => {
    setCustomerPin(e.latlng.lat, e.latlng.lng);
  });

  setTimeout(() => {
    if (deliveryMap) deliveryMap.invalidateSize();
  }, 50);

  if (!mapResizeBound) {
    mapResizeBound = true;
    const refreshSize = () => {
      if (deliveryMap && orderType === "delivery") {
        deliveryMap.invalidateSize();
      }
    };
    window.addEventListener("resize", refreshSize);
    window.addEventListener("orientationchange", refreshSize);
  }
}

/* ---------- Form & validation ---------- */
function bindForm() {
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (isStoreClosed) {
      showFormError(
        "Sorry, we are currently closed and not accepting orders right now."
      );
      return;
    }

    if (hasUnavailableItems) {
      showFormError(
        "Please remove items that are unavailable at the selected branch before placing your order."
      );
      return;
    }

    hideFormError();
    if (validate()) placeOrder();
  });

  form.addEventListener("input", hideFormError);
}

function validate() {
  const name = document.getElementById("name").value.trim();
  const phone = document.getElementById("phone").value.trim();
  const address = document.getElementById("address").value.trim();
  let valid = true;

  if (!name) {
    setFieldError("name", "Please enter your name.");
    valid = false;
  } else if (name.length < 2) {
    setFieldError("name", "Please enter your full name (at least 2 characters).");
    valid = false;
  } else if (name.length > 100) {
    setFieldError("name", "Name must be 100 characters or fewer.");
    valid = false;
  } else {
    clearFieldError("name");
  }

  const digits = phone.replace(/\D/g, "");
  const phoneOk = /^(0?3\d{9}|92\d{10})$/.test(digits);
  if (!phone) {
    setFieldError("phone", "Please enter your phone number.");
    valid = false;
  } else if (!phoneOk) {
    setFieldError("phone", "Enter a valid Pakistani phone number (e.g. 03XX-XXXXXXX).");
    valid = false;
  } else {
    clearFieldError("phone");
  }

  if (orderType === "delivery" && !address) {
    setFieldError("address", "Please enter your delivery address.");
    valid = false;
  } else if (orderType === "delivery" && address.length < 5) {
    setFieldError("address", "Please enter your complete delivery address.");
    valid = false;
  } else {
    clearFieldError("address");
  }

  if (orderType === "delivery" && !deliveryPin) {
    setPinStatus("Please set your delivery location on the map.", true);
    const mapBlock = document.getElementById("deliveryMapBlock");
    if (mapBlock) mapBlock.scrollIntoView({ behavior: "smooth", block: "center" });
    valid = false;
  }

  return valid;
}

function setFieldError(name, message) {
  const field = document.querySelector(`[data-field="${name}"]`);
  const error = document.querySelector(`[data-error="${name}"]`);
  if (field) field.classList.add("has-error");
  if (error) error.textContent = message;
}

function clearFieldError(name) {
  const field = document.querySelector(`[data-field="${name}"]`);
  const error = document.querySelector(`[data-error="${name}"]`);
  if (field) field.classList.remove("has-error");
  if (error) error.textContent = "";
}

/* ---------- Place order (POST /api/create-order) ---------- */
async function placeOrder() {
  if (isSubmitting || isStoreClosed || hasUnavailableItems) return;
  isSubmitting = true;

  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;

  const btn = document.getElementById("placeOrder");
  const originalLabel = btn.innerHTML;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.textContent = "Placing order…";

  const payload = {
    customer_name: document.getElementById("name").value.trim(),
    phone: normalizePhone(document.getElementById("phone").value),
    order_type: orderType,
    address:
      orderType === "delivery"
        ? document.getElementById("address").value.trim()
        : "",
    notes: document.getElementById("notes").value.trim(),
    branch_id: activeBranch ? activeBranch.id : undefined,
    // Cart contains ids + quantities only; the server re-prices everything.
    items: lines.map((l) => ({ id: Number(l.id), qty: Number(l.quantity) })),
    ...(orderType === "delivery" && deliveryPin
      ? { lat: deliveryPin.lat, lng: deliveryPin.lng }
      : {}),
  };

  let redirecting = false;

  const sendOrder = async (authToken) => {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    const response = await fetch("/api/create-order", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const body = await readJson(response);
    return { res: response, data: body };
  };

  try {
    let token = null;
    if (window.supabaseClient) {
      const { data: sessionData } = await window.supabaseClient.auth.getSession();
      token = sessionData?.session?.access_token || null;
    }

    let { res, data } = await sendOrder(token);

    if (res.status === 401 && data?.code === "invalid_session" && window.supabaseClient) {
      let refreshedSession = null;
      try {
        const { data: refreshData, error: refreshError } =
          await window.supabaseClient.auth.refreshSession();
        if (!refreshError) {
          refreshedSession = refreshData?.session || null;
        }
      } catch (e) {
        refreshedSession = null;
      }

      if (refreshedSession?.access_token) {
        ({ res, data } = await sendOrder(refreshedSession.access_token));
      }

      if (!refreshedSession?.access_token || res.status === 401) {
        try {
          await window.supabaseClient.auth.signOut();
        } catch (e) {
          /* ignore signOut errors */
        }
        showFormError(
          "Your login session expired and you were signed out. Press Place Order again to order as a guest, or log in again."
        );
        return;
      }
    }

    if (res.status === 503 && data?.code === "auth_unavailable") {
      showFormError(
        data.error || "We could not verify your login right now. Please try again."
      );
      return;
    }

    if (!res.ok) {
      const message =
        data?.error ||
        `We couldn't place your order (server error ${res.status}). Please try again.`;
      showFormError(message);
      return;
    }

    const orderNumber = data?.order_number;
    const trackingToken = data?.tracking_token;

    if (!orderNumber || !trackingToken) {
      showFormError(
        "Your order was received, but we couldn't get a confirmation number. Please contact us before ordering again."
      );
      return;
    }

    // Success — clear the local cart and save order snapshot (including branch_name)
    clearCart();
    try {
      localStorage.setItem(
        ORDER_KEY,
        JSON.stringify({
          order_number: orderNumber,
          tracking_token: trackingToken,
          total: data?.total,
          branch_id: data?.branch_id ?? (activeBranch ? activeBranch.id : null),
          branch_name: data?.branch_name || (activeBranch ? activeBranch.name : ""),
        })
      );
    } catch (e) {
      /* storage unavailable — ignore */
    }

    await maybeSaveCheckoutAddress(activeBranch, payload.address);

    redirecting = true;
    window.location.href =
      `confirmation.html?order=${encodeURIComponent(orderNumber)}` +
      `&token=${encodeURIComponent(trackingToken)}`;
  } catch (err) {
    console.error("Order submission failed:", err);
    showFormError(
      "Could not reach the order server. Please check your connection and try again."
    );
  } finally {
    if (!redirecting) {
      isSubmitting = false;
      btn.removeAttribute("aria-busy");
      btn.innerHTML = originalLabel;
      updatePlaceOrderButton();
    }
  }
}

async function maybeSaveCheckoutAddress(activeBranch, addressText) {
  const checkEl = document.getElementById("saveAddressCheck");
  if (
    orderType !== "delivery" ||
    !isSignedInCustomer ||
    !checkEl?.checked ||
    !deliveryPin ||
    !window.supabaseClient
  ) {
    return;
  }

  const trimmed = String(addressText || "").trim();
  if (!trimmed) return;

  const normalized = trimmed.toLowerCase();
  const alreadyExists = savedAddresses.some(
    (a) => String(a.address || "").trim().toLowerCase() === normalized
  );
  if (alreadyExists) return;

  const labelEl = document.getElementById("saveAddressLabel");
  const label = String(labelEl?.value || "").trim() || "Home";

  let timeoutId;
  try {
    const insertPromise = supabaseClient.from("addresses").insert({
      label,
      city: activeBranch?.city || null,
      address: trimmed,
      lat: deliveryPin.lat,
      lng: deliveryPin.lng,
    });
    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(resolve, 2500);
    });
    await Promise.race([insertPromise, timeoutPromise]);
  } catch (e) {
    // Ignore all errors silently so order confirmation is never blocked or delayed
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function readJson(res) {
  try {
    return await res.json();
  } catch (e) {
    return null;
  }
}

/* Normalise to a format the API accepts: 03XXXXXXXXX or +92XXXXXXXXXX */
function normalizePhone(value) {
  const raw = String(value || "").trim();
  const digits = raw.replace(/\D/g, "");

  if (digits.length === 12 && digits.startsWith("92")) return "+" + digits;
  if (digits.length === 11 && digits.startsWith("0")) return digits;
  if (digits.length === 10 && digits.startsWith("3")) return "0" + digits;
  return raw.replace(/\s+/g, "");
}

/* ---------- Form-level error banner ---------- */
function showFormError(message) {
  const el = document.getElementById("checkoutError");
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function hideFormError() {
  const el = document.getElementById("checkoutError");
  if (!el) return;
  el.textContent = "";
  el.hidden = true;
}
