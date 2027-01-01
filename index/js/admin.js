/* ============================================================
   Dera Karahi — Admin authentication & dashboard logic
   File: js/admin.js
   ============================================================ */

(function () {
  "use strict";

  const cfg = window.RESTAURANT_CONFIG || {};
  const SUPABASE_URL = cfg.supabaseUrl || "";
  const SUPABASE_KEY = cfg.supabaseKey || "";

  // Provide dual ID access for input elements and buttons (e.g. login-email vs email)
  const aliases = {
    "login-email": "email",
    "email": "login-email",
    "login-password": "password",
    "password": "login-password",
    "login-button": "login-btn",
    "login-btn": "login-button",
    "loginBtn": "login-button",
    "loginForm": "login-form",
    "login-form": "loginForm",
    "logout-button": "logout-btn",
    "logout-btn": "logout-button",
    "logoutBtn": "logout-button",
    "login-error": "loginError",
    "loginError": "login-error",
    "admin-user-email": "user-email",
    "admin-email": "user-email",
    "start-orders-btn": "start-taking-orders-btn",
    "start-taking-orders-btn": "start-orders-btn",
    "startOrdersBtn": "start-orders-btn",
    "live-indicator": "live-status-indicator",
    "live-status-indicator": "live-indicator",
  };

  const origGetElementById = document.getElementById.bind(document);
  document.getElementById = function (id) {
    let el = origGetElementById(id);
    if (!el && aliases[id]) {
      el = origGetElementById(aliases[id]);
    }
    return el;
  };

  const origQuerySelector = document.querySelector.bind(document);
  document.querySelector = function (selector) {
    let el = origQuerySelector(selector);
    if (!el && typeof selector === "string" && selector.startsWith("#")) {
      const id = selector.slice(1);
      if (aliases[id]) {
        el = origQuerySelector("#" + aliases[id]);
      }
    }
    return el;
  };

  function getEscapeHTML() {
    if (typeof window.escapeHTML === "function") {
      return window.escapeHTML;
    }
    return function (str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    };
  }

  function getSupabaseClient() {
    if (window.supabaseClient) {
      return window.supabaseClient;
    }
    if (typeof supabaseClient !== "undefined" && supabaseClient) {
      return supabaseClient;
    }
    if (window.supabase && typeof window.supabase.createClient === "function") {
      const url = (window.CONFIG && window.CONFIG.supabaseUrl) || SUPABASE_URL;
      const key = (window.CONFIG && window.CONFIG.supabaseKey) || SUPABASE_KEY;
      window.supabaseClient = window.supabase.createClient(url, key);
      return window.supabaseClient;
    }
    return null;
  }

  document.addEventListener("DOMContentLoaded", initAdmin);

  function initAdmin() {
    // Set current year in footer
    const yearEl = document.getElementById("year");
    if (yearEl) {
      yearEl.textContent = new Date().getFullYear();
    }

    const loginSection = document.getElementById("login-section");
    const adminDashboard = document.getElementById("admin-dashboard");
    const loginForm = document.getElementById("login-form");
    const emailInput = document.getElementById("email");
    const passwordInput = document.getElementById("password");
    const loginButton = document.getElementById("login-button");
    const loginError = document.getElementById("login-error");
    const logoutButton = document.getElementById("logout-button");
    const userEmailEl = document.getElementById("user-email");
    const loggedInAsEl = document.getElementById("logged-in-as");
    const startOrdersBtn = document.getElementById("start-orders-btn");
    const liveIndicator = document.getElementById("live-indicator");

    const escapeHTML = getEscapeHTML();
    let isOverviewLoaded = false;
    let isOverviewLoading = false;
    let roleCheckInFlightUserId = null;

    // ---------- Menu Manager & Store Settings state ----------
    let menuCategories = [];
    let menuItems = [];
    let isMenuManagerLoaded = false;
    let isMenuManagerLoading = false;
    let adminBranchMode = "single";
    let menuManagerMode = "master";
    let menuManagerBranchId = null;
    let branchMenuOverrides = new Map();

    let storeSettings = {};
    let isStoreSettingsLoaded = false;
    let isStoreSettingsLoading = false;

    let isBranchesTabLoaded = false;
    let isBranchesTabLoading = false;

    // Promo tab state: must be declared up here because hideAdminContent() runs during start-up
    let isPromosTabLoaded = false;
    const promosTabBtn = document.getElementById("tab-promos");
    const promoSettingsCard = document.getElementById("promo-settings-card");
    let adminDefaultBranchId = null;
    let branchSecretsMap = new Map();

    // ---------- Web Audio API Synthesized Bells (No External MP3) ----------
    let audioCtx = null;
    let isAudioUnlocked = false;
    let hasStartedTakingOrders = false;
    let waitingAlarmIntervalId = null;
    let wakeLockSentinel = null;
    const originalDocumentTitle = document.title;

    function getAudioContext() {
      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) {
          audioCtx = new AudioContextClass();
        }
      }
      return audioCtx;
    }

    function unlockAudioContext() {
      const ctx = getAudioContext();
      if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(function (err) {
          console.warn("AudioContext resume failed:", err);
        });
      }
      isAudioUnlocked = true;
      return ctx;
    }

    function playBellTone(ctx, freq, startTime, duration, maxGain) {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, startTime);

        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.exponentialRampToValueAtTime(maxGain, startTime + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(startTime);
        osc.stop(startTime + duration + 0.05);
      } catch (err) {
        console.warn("Audio playback error:", err);
      }
    }

    // Short pleasant ascending confirmation chime for button activation
    function playConfirmationChime() {
      const ctx = unlockAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      // 2-tone ascending confirmation chime
      playBellTone(ctx, 523.25, now, 0.2, 0.45);        // C5
      playBellTone(ctx, 783.99, now + 0.12, 0.35, 0.5); // G5
    }

    // Clear, loud 2-tone kitchen service bell function (Ding-Dong)
    function playOrderBell() {
      const ctx = unlockAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;

      // Tone 1: High crisp ding (~880Hz / A5) with metallic shimmer overtone
      playBellTone(ctx, 880, now, 0.65, 0.75);
      playBellTone(ctx, 1760, now, 0.45, 0.22);

      // Tone 2: Rich lower dong (~659.25Hz / E5) starting after 0.32s
      playBellTone(ctx, 659.25, now + 0.32, 0.85, 0.8);
      playBellTone(ctx, 1318.5, now + 0.32, 0.55, 0.22);
    }

    // Expose globally for testing or external invocation
    window.playOrderBell = playOrderBell;
    window.playConfirmationChime = playConfirmationChime;
    window.showToast = showToast;
    window.showAdminToast = showToast;
    window.handleOrderStatusUpdate = handleOrderStatusUpdate;
    window.updateOrderStatus = handleOrderStatusUpdate;

    // ---------- Live Connection Status Indicator ----------
    function updateLiveIndicator(state) {
      const indicator = document.getElementById("live-indicator");
      if (!indicator) return;

      const textEl = indicator.querySelector(".live-text");
      if (state === "live") {
        indicator.classList.remove("is-offline");
        if (textEl) textEl.textContent = "LIVE";
        indicator.setAttribute("title", "Realtime connection active");
      } else if (state === "connecting") {
        indicator.classList.remove("is-offline");
        if (textEl) textEl.textContent = "CONNECTING...";
        indicator.setAttribute("title", "Connecting to live orders...");
      } else {
        indicator.classList.add("is-offline");
        if (textEl) textEl.textContent = "OFFLINE";
        indicator.setAttribute("title", "Realtime connection offline");
      }
    }

    // ---------- Kitchen Orders State & Queue ----------
    const ordersContainer = document.getElementById("admin-orders-container");
    const ordersCountEl = document.getElementById("orders-count");
    const refreshOrdersBtn = document.getElementById("refresh-orders-btn");
    const orderFilterButtons = Array.prototype.slice.call(
      document.querySelectorAll("[data-order-filter]")
    );

    const ACTIVE_ORDER_STATUSES = ["received", "accepted", "preparing", "out_for_delivery"];
    const COMPLETED_ORDER_STATUSES = ["delivered", "rejected"];
    const ORDER_STATUS_META = {
      received: { label: "Received", modifier: "received" },
      accepted: { label: "Accepted", modifier: "accepted" },
      preparing: { label: "Preparing", modifier: "preparing" },
      out_for_delivery: { label: "Out for Delivery", modifier: "out-for-delivery" },
      delivered: { label: "Delivered", modifier: "delivered" },
      rejected: { label: "Rejected", modifier: "rejected" },
    };

    let orders = [];
    let currentOrderFilter = "active";
    let ordersHaveLoaded = false;
    let isOrdersLoading = false;
    let ordersRequestId = 0;
    let lastHighlightedOrderId = null;
    let realtimeChannel = null;

    const ORDERS_POLL_INTERVAL_MS = 45000;
    const REALTIME_GRACE_MS = 10000;
    let ordersPollIntervalId = null;
    let isOrdersPollInFlight = false;
    let isRealtimeSubscribed = false;
    let isRealtimeTimedOut = false;
    let realtimeGraceTimerId = null;
    let lastPollFailed = false;
    let isConnectionLost = false;

    // ---------- Role & Branch state ----------
    let currentUserRole = null;
    let assignedBranchId = null;
    let adminBranches = [];
    let branchById = new Map();
    let selectedBranchFilter = "all";
    const branchFilterSelect = document.getElementById("admin-branch-filter");
    const dashboardTitleEl = document.querySelector(".admin-dashboard-header .page-title");

    function makeElement(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = String(text);
      return node;
    }

    function toOrderAmount(value, fallback) {
      const amount = Number(value);
      return Number.isFinite(amount) ? amount : fallback;
    }

    function formatOrderMoney(value) {
      const amount = toOrderAmount(value, 0);
      if (typeof window.formatPrice === "function") {
        return window.formatPrice(amount);
      }
      return CONFIG.currencySymbol + " " + amount.toLocaleString(CONFIG.currencyLocale || "en-PK");
    }

    function normalizeOrderStatus(value) {
      return (
        String(value || "unknown")
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, "_") || "unknown"
      );
    }

    function getOrderStatusMeta(status) {
      return ORDER_STATUS_META[status] || { label: "Unknown", modifier: "unknown" };
    }

    function formatRelativeTime(date) {
      const diffSeconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
      if (diffSeconds < 60) return "just now";

      const minutes = Math.floor(diffSeconds / 60);
      if (minutes < 60) return minutes + (minutes === 1 ? " min ago" : " mins ago");

      const hours = Math.floor(minutes / 60);
      if (hours < 24) return hours + (hours === 1 ? " hr ago" : " hrs ago");

      const days = Math.floor(hours / 24);
      return days + (days === 1 ? " day ago" : " days ago");
    }

    function getOrderTimeParts(value) {
      const date = value ? new Date(value) : null;
      if (!date || Number.isNaN(date.getTime())) {
        return { time: "Time unavailable", relative: "" };
      }

      return {
        time: date.toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        }),
        relative: formatRelativeTime(date),
      };
    }

    function getTelephoneHref(phone) {
      const digits = String(phone || "").replace(/[^\d+]/g, "");
      return digits ? "tel:" + digits : "";
    }

    function appendOrderTotal(parent, label, value, modifier) {
      const row = makeElement(
        "div",
        "order-total-row" + (modifier ? " order-total-row--" + modifier : "")
      );
      const valueTag = modifier === "grand" ? "strong" : "span";
      row.appendChild(makeElement("span", "order-total-label", label));
      row.appendChild(makeElement(valueTag, "order-total-value", value));
      parent.appendChild(row);
    }

    // ---------- Admin Toast Notifications ----------
    function showToast(message, type) {
      const toastType = type || "error";
      let container = document.getElementById("admin-toast-container");
      if (!container) {
        container = document.createElement("div");
        container.id = "admin-toast-container";
        container.className = "admin-toast-container";
        container.setAttribute("aria-live", "assertive");
        document.body.appendChild(container);
      }

      const toast = document.createElement("div");
      toast.className = "admin-toast admin-toast--" + toastType + " toast toast--" + toastType;
      toast.setAttribute("role", "alert");

      const icon = toastType === "error" ? "⚠️ " : "✓ ";
      const textSpan = document.createElement("span");
      textSpan.className = "admin-toast-message";
      textSpan.textContent = String(message || "");

      toast.appendChild(document.createTextNode(icon));
      toast.appendChild(textSpan);

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "admin-toast-close";
      closeBtn.setAttribute("aria-label", "Close notification");
      closeBtn.textContent = "×";
      closeBtn.onclick = function () {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      };
      toast.appendChild(closeBtn);

      container.appendChild(toast);

      setTimeout(function () {
        toast.classList.add("is-leaving");
        setTimeout(function () {
          if (toast.parentNode) {
            toast.parentNode.removeChild(toast);
          }
        }, 300);
      }, 4500);
    }

    // ---------- Order Status Workflow Transition Handler ----------
    async function handleOrderStatusUpdate(order, newStatus, clickedBtn) {
      if (!order || order.id === undefined || order.id === null) return;

      const orderId = order.id;

      // Disable the clicked button and sibling action buttons on this card briefly
      if (clickedBtn) {
        clickedBtn.disabled = true;
      }
      const cardEl = ordersContainer
        ? ordersContainer.querySelector(`[data-order-id="${orderId}"]`)
        : null;
      const allActionBtns = cardEl
        ? Array.prototype.slice.call(cardEl.querySelectorAll(".order-card-actions button"))
        : [];
      allActionBtns.forEach(function (btn) {
        btn.disabled = true;
      });

      const supabaseClient = getSupabaseClient() || window.supabaseClient;
      if (!supabaseClient) {
        allActionBtns.forEach(function (btn) {
          btn.disabled = false;
        });
        if (clickedBtn) clickedBtn.disabled = false;
        showToast("Database client is not available.", "error");
        return;
      }

      try {
        const { error } = await supabaseClient
          .from('orders')
          .update({ status: newStatus })
          .eq('id', order.id);

        if (error) {
          throw error;
        }

        // Update local memory
        const orderIndex = orders.findIndex(function (o) {
          return String(o.id) === String(orderId);
        });
        if (orderIndex !== -1) {
          orders[orderIndex] = {
            ...orders[orderIndex],
            status: newStatus,
          };
        }
        order.status = newStatus;

        // Update the card UI immediately (and move it between Active/Completed tabs cleanly)
        renderOrders();
      } catch (err) {
        console.error("Order status update failed:", err);
        allActionBtns.forEach(function (btn) {
          btn.disabled = false;
        });
        if (clickedBtn) {
          clickedBtn.disabled = false;
        }
        showToast(err.message || "Failed to update order status.", "error");
      }
    }

    function buildOrderCard(order) {
      const safeOrder = order || {};
      const status = normalizeOrderStatus(safeOrder.status);
      const statusMeta = getOrderStatusMeta(status);
      const rawType = String(safeOrder.order_type || "").trim().toLowerCase();
      const typeLabel =
        rawType === "delivery"
          ? "DELIVERY"
          : rawType === "pickup"
          ? "PICKUP"
          : rawType
          ? rawType.toUpperCase()
          : "—";
      const typeModifier =
        rawType === "delivery" ? "delivery" : rawType === "pickup" ? "pickup" : "unknown";
      const timeParts = getOrderTimeParts(safeOrder.created_at);

      const card = makeElement("article", "order-card order-card--" + statusMeta.modifier);
      card.setAttribute("data-status", status);
      if (safeOrder.id !== undefined && safeOrder.id !== null) {
        card.setAttribute("data-order-id", String(safeOrder.id));
      }
      if (lastHighlightedOrderId && String(safeOrder.id) === String(lastHighlightedOrderId)) {
        card.classList.add("order-card--highlight");
      }

      const head = makeElement("div", "order-card-head");
      const title = makeElement("div", "order-card-title");
      const orderNumber = safeOrder.order_number ?? safeOrder.id ?? "—";
      title.appendChild(makeElement("h3", "order-number", "#" + orderNumber));

      const timeEl = makeElement("span", "order-time", timeParts.time);
      if (timeParts.relative) {
        timeEl.appendChild(makeElement("span", "order-relative", " · " + timeParts.relative));
      }
      title.appendChild(timeEl);

      const badges = makeElement("div", "order-card-badges");
      badges.appendChild(
        makeElement(
          "span",
          "order-status order-status--" + statusMeta.modifier,
          statusMeta.label
        )
      );
      badges.appendChild(
        makeElement("span", "order-type-badge order-type-badge--" + typeModifier, typeLabel)
      );

      if (adminBranches.length > 1 && safeOrder.branch_id != null) {
        const b = branchById.get(String(safeOrder.branch_id));
        if (b) {
          const bName = String(b.name || "").trim();
          const bCity = String(b.city || "").trim();
          const bText = bCity ? bName + ", " + bCity : bName;
          if (bText) {
            badges.appendChild(makeElement("span", "order-branch-badge", bText));
          }
        }
      }

      head.append(title, badges);
      card.appendChild(head);

      const body = makeElement("div", "order-card-body");

      // Customer details — every value below is inserted with textContent only.
      const customer = makeElement("div", "order-customer");
      const customerTop = makeElement("div", "order-customer-top");
      const customerName = String(safeOrder.customer_name || "").trim() || "Customer";
      customerTop.appendChild(makeElement("div", "order-customer-name", customerName));

      const phone = String(safeOrder.phone || "").trim();
      if (phone) {
        const telHref = getTelephoneHref(phone);
        if (telHref) {
          const phoneLink = makeElement("a", "order-phone", phone);
          phoneLink.href = telHref;
          customerTop.appendChild(phoneLink);
        } else {
          customerTop.appendChild(makeElement("span", "order-phone", phone));
        }
      }
      customer.appendChild(customerTop);

      if (rawType === "delivery") {
        const address = String(safeOrder.address || "").trim();
        if (address) {
          customer.appendChild(makeElement("p", "order-address", address));
        }
        const lat =
          safeOrder.lat === null || safeOrder.lat === undefined || safeOrder.lat === ""
            ? NaN
            : Number(safeOrder.lat);
        const lng =
          safeOrder.lng === null || safeOrder.lng === undefined || safeOrder.lng === ""
            ? NaN
            : Number(safeOrder.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const pinRow = makeElement("div", "order-pin-row");
          const mapLink = document.createElement("a");
          mapLink.className = "order-map-link";
          mapLink.href =
            "https://www.google.com/maps/dir/?api=1&destination=" +
            lat.toFixed(6) +
            "," +
            lng.toFixed(6);
          mapLink.target = "_blank";
          mapLink.rel = "noopener noreferrer";
          mapLink.textContent = "Navigate to Customer Pin";
          pinRow.appendChild(mapLink);

          if (
            safeOrder.distance_km !== null &&
            safeOrder.distance_km !== undefined &&
            safeOrder.distance_km !== ""
          ) {
            const distNum = Number(safeOrder.distance_km);
            if (Number.isFinite(distNum)) {
              pinRow.appendChild(
                makeElement(
                  "span",
                  "order-distance",
                  "Distance: " + distNum.toFixed(1) + " km"
                )
              );
            }
          }
          customer.appendChild(pinRow);
        } else {
          customer.appendChild(makeElement("span", "text-muted", "No map pin saved"));
        }
      }

      const notes = String(safeOrder.notes || "").trim();
      if (notes) {
        const note = makeElement("div", "order-note");
        note.appendChild(makeElement("strong", "", "Note: "));
        note.appendChild(makeElement("span", "order-note-text", notes));
        customer.appendChild(note);
      }

      body.appendChild(customer);

      const orderItems = Array.isArray(safeOrder.order_items) ? safeOrder.order_items : [];
      const itemsList = makeElement("ul", "order-items");

      if (orderItems.length === 0) {
        itemsList.appendChild(
          makeElement("li", "order-item order-item--missing", "No items recorded")
        );
      } else {
        orderItems.forEach(function (item) {
          const safeItem = item || {};
          const quantity = Math.max(0, Number(safeItem.quantity) || 0);
          const unitPrice = toOrderAmount(safeItem.unit_price, 0);
          const row = makeElement("li", "order-item");

          row.appendChild(makeElement("span", "order-item-qty", quantity + "x "));
          row.appendChild(makeElement("span", "order-item-name", safeItem.name || "Item"));
          row.appendChild(makeElement("span", "order-item-dash", " — "));
          row.appendChild(
            makeElement("span", "order-item-price", formatOrderMoney(unitPrice * quantity))
          );

          const optionLines =
            typeof window.formatOrderItemOptions === "function"
              ? window.formatOrderItemOptions(safeItem.options)
              : [];
          const itemNote = typeof safeItem.note === "string" ? safeItem.note.trim() : "";

          optionLines.forEach(function (lineText) {
            const optEl = makeElement("div", "order-item-option", lineText);
            optEl.style.fontSize = "0.95rem";
            optEl.style.lineHeight = "1.35";
            optEl.style.marginTop = "2px";
            optEl.style.paddingLeft = "1.2rem";
            row.appendChild(optEl);
          });

          if (itemNote) {
            const noteEl = makeElement("div", "order-item-note", "Note: " + itemNote);
            noteEl.style.fontSize = "0.95rem";
            noteEl.style.lineHeight = "1.35";
            noteEl.style.fontStyle = "italic";
            noteEl.style.marginTop = "2px";
            noteEl.style.paddingLeft = "1.2rem";
            row.appendChild(noteEl);
          }

          itemsList.appendChild(row);
        });
      }

      body.appendChild(itemsList);

      const itemsSubtotal = orderItems.reduce(function (sum, item) {
        const safeItem = item || {};
        const quantity = Math.max(0, Number(safeItem.quantity) || 0);
        return sum + toOrderAmount(safeItem.unit_price, 0) * quantity;
      }, 0);
      const subtotal = toOrderAmount(safeOrder.subtotal, itemsSubtotal);
      const deliveryFee = toOrderAmount(safeOrder.delivery_fee, 0);
      const discount = toOrderAmount(safeOrder.discount, 0);
      const total = toOrderAmount(safeOrder.total, subtotal + deliveryFee - discount);

      const totals = makeElement("div", "order-totals");
      appendOrderTotal(totals, "Subtotal", formatOrderMoney(subtotal));
      appendOrderTotal(
        totals,
        "Delivery fee",
        deliveryFee > 0 ? formatOrderMoney(deliveryFee) : "Free"
      );
      appendOrderTotal(
        totals,
        "Discount",
        discount > 0 ? "- " + formatOrderMoney(discount) : formatOrderMoney(0)
      );
      const promoCode = String(safeOrder.promo_code || "").trim();
      if (promoCode || discount > 0) {
        totals.appendChild(
          makeElement(
            "div",
            "order-promo-line",
            `Promo: ${promoCode || "DISCOUNT"} (-${formatOrderMoney(discount)})`
          )
        );
      }
      appendOrderTotal(totals, "Total", formatOrderMoney(total), "grand");
      body.appendChild(totals);

      // Workflow actions / buttons based on current status
      const actions = makeElement("div", "order-card-actions");

      if (status === "received") {
        const acceptBtn = makeElement(
          "button",
          "btn btn-primary btn-sm order-action-btn",
          "Accept Order"
        );
        acceptBtn.type = "button";
        acceptBtn.setAttribute("data-action", "accept");
        acceptBtn.setAttribute("data-target-status", "accepted");
        acceptBtn.addEventListener("click", function () {
          handleOrderStatusUpdate(safeOrder, "accepted", acceptBtn);
        });

        const rejectBtn = makeElement(
          "button",
          "btn btn-danger-outline btn-sm order-action-btn",
          "Reject"
        );
        rejectBtn.type = "button";
        rejectBtn.setAttribute("data-action", "reject");
        rejectBtn.setAttribute("data-target-status", "rejected");
        rejectBtn.addEventListener("click", function () {
          const confirmed = window.confirm("Are you sure you want to reject this order?");
          if (!confirmed) return;
          handleOrderStatusUpdate(safeOrder, "rejected", rejectBtn);
        });

        actions.appendChild(acceptBtn);
        actions.appendChild(rejectBtn);
      } else if (status === "accepted") {
        const prepBtn = makeElement(
          "button",
          "btn btn-primary btn-sm order-action-btn",
          "Start Preparing"
        );
        prepBtn.type = "button";
        prepBtn.setAttribute("data-action", "start_preparing");
        prepBtn.setAttribute("data-target-status", "preparing");
        prepBtn.addEventListener("click", function () {
          handleOrderStatusUpdate(safeOrder, "preparing", prepBtn);
        });
        actions.appendChild(prepBtn);
      } else if (status === "preparing") {
        if (rawType === "delivery") {
          const outBtn = makeElement(
            "button",
            "btn btn-primary btn-sm order-action-btn",
            "Out for Delivery"
          );
          outBtn.type = "button";
          outBtn.setAttribute("data-action", "out_for_delivery");
          outBtn.setAttribute("data-target-status", "out_for_delivery");
          outBtn.addEventListener("click", function () {
            handleOrderStatusUpdate(safeOrder, "out_for_delivery", outBtn);
          });
          actions.appendChild(outBtn);
        } else {
          // pickup or non-delivery fallback
          const pickupBtn = makeElement(
            "button",
            "btn btn-primary btn-sm order-action-btn",
            "Mark Picked Up / Delivered"
          );
          pickupBtn.type = "button";
          pickupBtn.setAttribute("data-action", "mark_delivered");
          pickupBtn.setAttribute("data-target-status", "delivered");
          pickupBtn.addEventListener("click", function () {
            handleOrderStatusUpdate(safeOrder, "delivered", pickupBtn);
          });
          actions.appendChild(pickupBtn);
        }
      } else if (status === "out_for_delivery") {
        const deliveredBtn = makeElement(
          "button",
          "btn btn-primary btn-sm order-action-btn",
          "Mark Delivered"
        );
        deliveredBtn.type = "button";
        deliveredBtn.setAttribute("data-action", "mark_delivered");
        deliveredBtn.setAttribute("data-target-status", "delivered");
        deliveredBtn.addEventListener("click", function () {
          handleOrderStatusUpdate(safeOrder, "delivered", deliveredBtn);
        });
        actions.appendChild(deliveredBtn);
      } else if (status === "delivered" || status === "rejected") {
        actions.classList.add("order-card-actions--final");
        const finalBadge = makeElement(
          "span",
          "order-status order-status--" + statusMeta.modifier + " order-final-badge",
          statusMeta.label
        );
        actions.appendChild(finalBadge);
      }

      if (actions.childNodes.length > 0) {
        body.appendChild(actions);
      }

      card.appendChild(body);
      return card;
    }

    function getFilteredOrders() {
      if (currentOrderFilter === "all") return orders;

      const allowed =
        currentOrderFilter === "completed"
          ? COMPLETED_ORDER_STATUSES
          : ACTIVE_ORDER_STATUSES;

      return orders.filter(function (order) {
        return allowed.indexOf(normalizeOrderStatus(order && order.status)) !== -1;
      });
    }

    function renderOrdersMessage(message) {
      if (!ordersContainer) return;
      ordersContainer.textContent = "";
      ordersContainer.appendChild(makeElement("p", "order-empty", message));
    }

    function renderOrders() {
      if (!ordersContainer) return;

      const filteredOrders = getFilteredOrders();
      ordersContainer.textContent = "";

      if (ordersCountEl) {
        const noun = filteredOrders.length === 1 ? "order" : "orders";
        let qualifier = "";
        if (currentOrderFilter === "active") qualifier = "active ";
        else if (currentOrderFilter === "completed") qualifier = "completed ";
        ordersCountEl.textContent = filteredOrders.length + " " + qualifier + noun;
      }

      syncWaitingOrdersAlarm();

      if (filteredOrders.length === 0) {
        let message = "No orders yet.";
        if (orders.length > 0 && currentOrderFilter === "active") {
          message = "No active orders right now.";
        } else if (orders.length > 0 && currentOrderFilter === "completed") {
          message = "No completed orders yet.";
        }
        renderOrdersMessage(message);
        return;
      }

      const fragment = document.createDocumentFragment();
      filteredOrders.forEach(function (order) {
        fragment.appendChild(buildOrderCard(order));
      });
      ordersContainer.appendChild(fragment);
    }

    function setOrderFilter(filterName) {
      currentOrderFilter = filterName;
      orderFilterButtons.forEach(function (button) {
        const isActive = (button.getAttribute("data-order-filter") || "active") === filterName;
        button.classList.toggle("is-active", isActive);
        button.setAttribute("aria-pressed", isActive ? "true" : "false");
      });
      renderOrders();
    }

    function highlightOrderCard(orderId) {
      lastHighlightedOrderId = orderId;
      if (!ordersContainer) return;
      const card = ordersContainer.querySelector(`[data-order-id="${orderId}"]`);
      if (card) {
        card.classList.remove("order-card--highlight");
        // Force reflow to re-trigger CSS animation
        void card.offsetWidth;
        card.classList.add("order-card--highlight");
        card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }

    // Retries fetching full order with short delays if items are missing
    async function fetchCompleteOrderWithRetries(orderId, maxAttempts) {
      const attemptsLimit = typeof maxAttempts === "number" ? maxAttempts : 5;
      const supabaseClient = getSupabaseClient();
      if (!supabaseClient) return null;

      const delays = [150, 300, 600, 1000, 1500];
      let completeOrder = null;

      for (let attempt = 0; attempt < attemptsLimit; attempt++) {
        try {
          const { data, error } = await supabaseClient
            .from("orders")
            .select("*, order_items(*)")
            .eq("id", orderId)
            .single();

          if (!error && data) {
            completeOrder = data;
            // Complete order arrived with items populated
            if (Array.isArray(data.order_items) && data.order_items.length > 0) {
              return data;
            }
          }
        } catch (err) {
          console.warn("fetchCompleteOrderWithRetries attempt failed:", err);
        }

        if (attempt < attemptsLimit - 1) {
          const waitMs = delays[attempt] || 400;
          await new Promise(function (resolve) {
            setTimeout(resolve, waitMs);
          });
        }
      }

      return completeOrder;
    }

    function matchesSelectedBranch(row) {
      if (!row) return false;
      const effectiveSelected =
        currentUserRole === "branch_manager"
          ? String(assignedBranchId)
          : selectedBranchFilter;
      if (effectiveSelected === "all") return true;
      return Number(row.branch_id) === Number(effectiveSelected);
    }

    function getWaitingOrdersCount() {
      return orders.filter(function (order) {
        return order && order.status === "received" && matchesSelectedBranch(order);
      }).length;
    }

    function updateWaitingOrdersBanner(waitingCount) {
      const ordersCard = ordersContainer ? ordersContainer.closest(".admin-orders-card") : null;
      if (!ordersCard) return;

      let banner = document.getElementById("waiting-orders-banner");
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "waiting-orders-banner";
        banner.className = "promo-admin-warning";
        banner.setAttribute("role", "status");
        banner.setAttribute("aria-live", "polite");
        const filtersEl = document.getElementById("order-filters");
        if (filtersEl && filtersEl.parentNode === ordersCard) {
          ordersCard.insertBefore(banner, filtersEl);
        } else {
          ordersCard.insertBefore(banner, ordersContainer);
        }
      }

      if (waitingCount > 0) {
        const noun = waitingCount === 1 ? "order" : "orders";
        const suffix = hasStartedTakingOrders ? "" : " (sound is off)";
        banner.textContent = waitingCount + " new " + noun + " waiting" + suffix;
        banner.hidden = false;
      } else {
        banner.textContent = "";
        banner.hidden = true;
      }
    }

    function updateDocumentTitle(waitingCount) {
      const baseTitle =
        waitingCount > 0
          ? "(" + waitingCount + ") New orders - " + originalDocumentTitle
          : originalDocumentTitle;
      document.title = isConnectionLost ? "⚠ Offline - " + baseTitle : baseTitle;
    }

    function updateConnectionLostBanner() {
      const ordersCard = ordersContainer ? ordersContainer.closest(".admin-orders-card") : null;
      if (!ordersCard) return;

      let banner = document.getElementById("connection-lost-banner");
      if (!banner) {
        if (!isConnectionLost) return;
        banner = document.createElement("div");
        banner.id = "connection-lost-banner";
        banner.className = "connection-lost-banner";
        banner.setAttribute("role", "alert");
        banner.setAttribute("aria-live", "assertive");
        banner.textContent = "Connection lost. New orders may not appear. Retrying...";

        const waitingBanner = document.getElementById("waiting-orders-banner");
        const filtersEl = document.getElementById("order-filters");
        if (waitingBanner && waitingBanner.parentNode === ordersCard) {
          ordersCard.insertBefore(banner, waitingBanner);
        } else if (filtersEl && filtersEl.parentNode === ordersCard) {
          ordersCard.insertBefore(banner, filtersEl);
        } else {
          ordersCard.insertBefore(banner, ordersContainer);
        }
      }

      banner.hidden = !isConnectionLost;
    }

    function clearRealtimeGraceTimer() {
      if (realtimeGraceTimerId !== null) {
        window.clearTimeout(realtimeGraceTimerId);
        realtimeGraceTimerId = null;
      }
    }

    function startRealtimeGraceTimer() {
      if (realtimeGraceTimerId !== null) return;
      realtimeGraceTimerId = window.setTimeout(function () {
        realtimeGraceTimerId = null;
        if (!verifiedAdminUserId || isRealtimeSubscribed) return;
        isRealtimeTimedOut = true;
        updateConnectionState();
      }, REALTIME_GRACE_MS);
    }

    function updateConnectionState(options) {
      const reloadOnRecover = !options || options.reloadOnRecover !== false;
      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      const nextLost =
        Boolean(verifiedAdminUserId) && (isRealtimeTimedOut || lastPollFailed || isOffline);
      const wasLost = isConnectionLost;
      isConnectionLost = nextLost;

      updateConnectionLostBanner();
      updateDocumentTitle(getWaitingOrdersCount());

      if (wasLost && !nextLost && reloadOnRecover && verifiedAdminUserId) {
        pollAdminOrders();
      }
    }

    function resetConnectionState() {
      clearRealtimeGraceTimer();
      isRealtimeSubscribed = false;
      isRealtimeTimedOut = false;
      lastPollFailed = false;
      isConnectionLost = false;
      updateConnectionLostBanner();
      updateDocumentTitle(getWaitingOrdersCount());
    }

    async function pollAdminOrders() {
      if (!verifiedAdminUserId) return;
      if (isOrdersPollInFlight || isOrdersLoading) return;

      isOrdersPollInFlight = true;
      try {
        const previousOrderIds = new Set(
          orders.map(function (order) {
            return String(order && order.id);
          })
        );

        const succeeded = await loadAdminOrders(true, { quiet: true });
        if (!verifiedAdminUserId) return;

        if (succeeded) {
          syncWaitingOrdersAlarm();

          if (hasStartedTakingOrders) {
            const hasNewReceivedOrder = orders.some(function (order) {
              return (
                order &&
                order.status === "received" &&
                matchesSelectedBranch(order) &&
                !previousOrderIds.has(String(order.id))
              );
            });
            if (hasNewReceivedOrder) {
              playOrderBell();
            }
          }
        }
      } finally {
        isOrdersPollInFlight = false;
      }
    }

    function startOrdersPolling() {
      if (ordersPollIntervalId !== null) return;
      ordersPollIntervalId = window.setInterval(function () {
        pollAdminOrders();
      }, ORDERS_POLL_INTERVAL_MS);
    }

    function stopOrdersPolling() {
      if (ordersPollIntervalId !== null) {
        window.clearInterval(ordersPollIntervalId);
        ordersPollIntervalId = null;
      }
      isOrdersPollInFlight = false;
    }

    function syncWaitingOrdersAlarm() {
      const waitingCount = getWaitingOrdersCount();

      updateDocumentTitle(waitingCount);
      updateWaitingOrdersBanner(waitingCount);

      if (waitingCount > 0 && hasStartedTakingOrders) {
        if (waitingAlarmIntervalId === null) {
          waitingAlarmIntervalId = window.setInterval(function () {
            if (!hasStartedTakingOrders || getWaitingOrdersCount() === 0) {
              if (waitingAlarmIntervalId !== null) {
                window.clearInterval(waitingAlarmIntervalId);
                waitingAlarmIntervalId = null;
              }
              return;
            }
            playOrderBell();
          }, 20000);
        }
      } else if (waitingAlarmIntervalId !== null) {
        window.clearInterval(waitingAlarmIntervalId);
        waitingAlarmIntervalId = null;
      }
    }

    async function requestScreenWakeLock() {
      if (
        !("wakeLock" in navigator) ||
        !navigator.wakeLock ||
        typeof navigator.wakeLock.request !== "function"
      ) {
        return;
      }
      if (wakeLockSentinel && !wakeLockSentinel.released) return;
      try {
        wakeLockSentinel = await navigator.wakeLock.request("screen");
        if (wakeLockSentinel && typeof wakeLockSentinel.addEventListener === "function") {
          wakeLockSentinel.addEventListener("release", function () {
            wakeLockSentinel = null;
          });
        }
      } catch (err) {
        // Ignore silently if unsupported or denied
      }
    }

    async function releaseScreenWakeLock() {
      if (!wakeLockSentinel) return;
      try {
        await wakeLockSentinel.release();
      } catch (err) {
        // Ignore silently
      } finally {
        wakeLockSentinel = null;
      }
    }

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        if (hasStartedTakingOrders) {
          requestScreenWakeLock();
        }
        if (verifiedAdminUserId) {
          pollAdminOrders();
        }
      }
    });

    window.addEventListener("online", function () {
      if (!verifiedAdminUserId) return;
      updateConnectionState({ reloadOnRecover: false });
      pollAdminOrders();
    });

    window.addEventListener("offline", function () {
      if (!verifiedAdminUserId) return;
      updateConnectionState({ reloadOnRecover: false });
    });

    // Handles Realtime INSERT event on schema: 'public', table: 'orders'
    async function handleRealtimeInsert(payload) {
      if (!payload || !payload.new || !payload.new.id) return;
      if (!matchesSelectedBranch(payload.new)) return;
      const orderId = payload.new.id;

      if (hasStartedTakingOrders) {
        playOrderBell();
      }

      // Fetch the complete order with retries if items are missing
      const completeOrder = await fetchCompleteOrderWithRetries(orderId);
      if (!completeOrder) {
        console.warn("Could not retrieve complete order for id:", orderId);
        await loadAdminOrders(true);
        syncWaitingOrdersAlarm();
        return;
      }

      // Avoid duplicates if already rendered/present in orders list
      const existingIdx = orders.findIndex(function (o) {
        return String(o.id) === String(completeOrder.id);
      });

      if (existingIdx !== -1) {
        orders[existingIdx] = completeOrder;
      } else {
        // Insert it at the top of the list
        orders.unshift(completeOrder);
      }

      ordersHaveLoaded = true;

      // Ensure active tab view displays the newly arrived active order
      if (currentOrderFilter === "completed") {
        setOrderFilter("active");
      } else {
        renderOrders();
      }

      syncWaitingOrdersAlarm();

      // Highlight the new card
      highlightOrderCard(completeOrder.id);
    }

    // Handles Realtime UPDATE event on schema: 'public', table: 'orders'
    async function handleRealtimeUpdate(payload) {
      if (!payload || !payload.new || !payload.new.id) return;
      if (!matchesSelectedBranch(payload.new)) return;
      const updatedId = payload.new.id;

      const existingIndex = orders.findIndex(function (o) {
        return String(o.id) === String(updatedId);
      });

      if (existingIndex !== -1) {
        const existing = orders[existingIndex];
        // Merge updated columns while preserving order_items from existing order
        orders[existingIndex] = {
          ...existing,
          ...payload.new,
          order_items:
            Array.isArray(payload.new.order_items) && payload.new.order_items.length > 0
              ? payload.new.order_items
              : existing.order_items || [],
        };
      } else {
        // Order was not in memory, fetch with short retries
        const fullOrder = await fetchCompleteOrderWithRetries(updatedId, 2);
        if (fullOrder) {
          orders.unshift(fullOrder);
        }
      }

      // Update the existing order card and move it into the correct Active or Completed tab
      renderOrders();
      syncWaitingOrdersAlarm();
      // Crucial: Do NOT play the new-order chime for updates
    }

    // Subscribes to Supabase Realtime postgres_changes
    function subscribeToLiveOrders() {
      if (realtimeChannel) return;

      isRealtimeSubscribed = false;
      isRealtimeTimedOut = false;
      startRealtimeGraceTimer();

      const supabaseClient = getSupabaseClient();
      if (!supabaseClient || typeof supabaseClient.channel !== "function") {
        console.warn("Supabase Realtime is not available.");
        return;
      }

      updateLiveIndicator("connecting");

      realtimeChannel = supabaseClient
        .channel("admin-orders-realtime")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "orders" },
          function (payload) {
            handleRealtimeInsert(payload);
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "orders" },
          function (payload) {
            handleRealtimeUpdate(payload);
          }
        )
        .subscribe(function (status, err) {
          if (status === "SUBSCRIBED") {
            isRealtimeSubscribed = true;
            isRealtimeTimedOut = false;
            clearRealtimeGraceTimer();
            updateLiveIndicator("live");
            updateConnectionState();
          } else {
            isRealtimeSubscribed = false;
            if (status === "CLOSED" || status === "CHANNEL_ERROR") {
              updateLiveIndicator("offline");
              if (err) console.error("Realtime subscription error:", err);
            } else {
              updateLiveIndicator("connecting");
            }
            startRealtimeGraceTimer();
          }
        });
    }

    // Cleanly unsubscribes from the Realtime channel on logout or session reset
    function unsubscribeFromLiveOrders() {
      clearRealtimeGraceTimer();
      isRealtimeSubscribed = false;
      isRealtimeTimedOut = false;
      if (realtimeChannel) {
        try {
          const supabaseClient = getSupabaseClient();
          if (supabaseClient && typeof supabaseClient.removeChannel === "function") {
            supabaseClient.removeChannel(realtimeChannel);
          } else if (typeof realtimeChannel.unsubscribe === "function") {
            realtimeChannel.unsubscribe();
          }
        } catch (e) {
          console.warn("Error unsubscribing from realtime orders channel:", e);
        }
        realtimeChannel = null;
      }
      updateLiveIndicator("offline");
    }

    async function loadAdminOrders(force, options) {
      const quiet = Boolean(options && options.quiet);
      const supabase = getSupabaseClient();
      if (!ordersContainer || !supabase) return false;
      if (isOrdersLoading) return false;
      if (ordersHaveLoaded && !force) return true;

      const requestId = ++ordersRequestId;
      isOrdersLoading = true;
      if (!quiet) {
        ordersContainer.setAttribute("aria-busy", "true");

        if (refreshOrdersBtn) {
          refreshOrdersBtn.disabled = true;
          refreshOrdersBtn.textContent = "Refreshing…";
        }
        if (!ordersHaveLoaded) {
          renderOrdersMessage("Loading orders…");
        }
      }

      try {
        let query = supabase
          .from("orders")
          .select("*, order_items(*)")
          .order("created_at", { ascending: false })
          .limit(100);

        const targetBranchId =
          currentUserRole === "branch_manager"
            ? assignedBranchId
            : selectedBranchFilter !== "all"
            ? Number(selectedBranchFilter)
            : null;

        if (targetBranchId) {
          query = query.eq("branch_id", targetBranchId);
        }

        const { data, error } = await query;

        if (requestId !== ordersRequestId) return false;
        if (error) throw error;

        orders = Array.isArray(data) ? data : [];
        ordersHaveLoaded = true;
        lastPollFailed = false;
        renderOrders();
        updateConnectionState({ reloadOnRecover: false });
        return true;
      } catch (err) {
        if (requestId !== ordersRequestId) return false;
        console.error("Could not load orders in admin:", err);
        lastPollFailed = true;
        if (!quiet || !ordersHaveLoaded) {
          ordersHaveLoaded = false;
          if (ordersCountEl) ordersCountEl.textContent = "";
          renderOrdersMessage("Could not load orders. Use Refresh to try again.");
        }
        updateConnectionState({ reloadOnRecover: false });
        return false;
      } finally {
        if (requestId === ordersRequestId) {
          isOrdersLoading = false;
          if (!quiet) {
            ordersContainer.setAttribute("aria-busy", "false");
            if (refreshOrdersBtn) {
              refreshOrdersBtn.disabled = false;
              refreshOrdersBtn.textContent = "Refresh";
            }
          }
        }
      }
    }

    orderFilterButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        const filter = button.getAttribute("data-order-filter") || "active";
        setOrderFilter(filter);
      });
    });

    if (refreshOrdersBtn) {
      refreshOrdersBtn.addEventListener("click", function () {
        loadAdminOrders(true);
      });
    }

    if (branchFilterSelect) {
      branchFilterSelect.addEventListener("change", function () {
        selectedBranchFilter = branchFilterSelect.value || "all";
        ordersHaveLoaded = false;
        loadAdminOrders(true);
      });
    }

    function setSoundAlertsButtonState(enabled) {
      if (!startOrdersBtn) return;
      startOrdersBtn.classList.toggle("is-active", enabled);
      startOrdersBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
      if (enabled) {
        startOrdersBtn.setAttribute("data-sound-enabled", "true");
        startOrdersBtn.textContent = "🔔 Sound Alerts On";
      } else {
        startOrdersBtn.removeAttribute("data-sound-enabled");
        startOrdersBtn.textContent = "🔕 Enable Sound Alerts";
      }
    }

    // Sound alerts toggle button interaction
    if (startOrdersBtn) {
      startOrdersBtn.addEventListener("click", function () {
        if (!hasStartedTakingOrders) {
          hasStartedTakingOrders = true;
          unlockAudioContext();
          playConfirmationChime();
          requestScreenWakeLock();
          syncWaitingOrdersAlarm();
          setSoundAlertsButtonState(true);
          return;
        }

        if (!window.confirm("Turn off sound alerts? You will not hear new orders.")) {
          return;
        }

        hasStartedTakingOrders = false;
        releaseScreenWakeLock();
        syncWaitingOrdersAlarm();
        setSoundAlertsButtonState(false);
      });
    }

    // Immediately hide admin content when there is no valid session
    hideAdminContent();

    async function loadAdminBranches() {
      const db = getSupabaseClient();
      if (!db) return;

      try {
        let branchesQuery = db.from("branches").select("*");
        if (currentUserRole === "branch_manager") {
          // Customers may read every active branch, so a manager must be limited here
          branchesQuery = branchesQuery.eq("id", assignedBranchId);
        }
        const { data, error } = await branchesQuery
          .order("city", { ascending: true })
          .order("sort_order", { ascending: true });

        if (error) throw error;

        adminBranches = Array.isArray(data) ? data : [];
        branchById = new Map(adminBranches.map((b) => [String(b.id), b]));
      } catch (err) {
        console.error("Could not load branches:", err);
        adminBranches = [];
        branchById = new Map();
      }

      if (currentUserRole === "branch_manager") {
        selectedBranchFilter = String(assignedBranchId);
        if (branchFilterSelect) {
          branchFilterSelect.hidden = true;
          branchFilterSelect.value = "all";
        }
        const myBranch = branchById.get(String(assignedBranchId));
        if (dashboardTitleEl) {
          dashboardTitleEl.textContent = myBranch
            ? "Kitchen: " + String(myBranch.name || "").trim()
            : "Kitchen";
        }
      } else {
        if (dashboardTitleEl) {
          dashboardTitleEl.textContent = "Admin Dashboard";
        }
        if (branchFilterSelect) {
          if (adminBranches.length > 1) {
            branchFilterSelect.textContent = "";
            const allOpt = document.createElement("option");
            allOpt.value = "all";
            allOpt.textContent = "All branches";
            branchFilterSelect.appendChild(allOpt);

            adminBranches.forEach((b) => {
              const opt = document.createElement("option");
              opt.value = String(b.id);
              const name = String(b.name || "").trim();
              const city = String(b.city || "").trim();
              opt.textContent = city ? `${name} (${city})` : name;
              branchFilterSelect.appendChild(opt);
            });

            if (
              selectedBranchFilter !== "all" &&
              !branchById.has(String(selectedBranchFilter))
            ) {
              selectedBranchFilter = "all";
            }
            branchFilterSelect.value = selectedBranchFilter;
            branchFilterSelect.hidden = false;
          } else {
            selectedBranchFilter = "all";
            branchFilterSelect.hidden = true;
          }
        }
      }
    }

    async function showAdminContent(session) {
      const email = (session && session.user && session.user.email) || "";

      // Hide the login form and show the admin content
      if (loginSection) {
        loginSection.hidden = true;
        loginSection.setAttribute("hidden", "");
        loginSection.style.display = "none";
      }

      if (adminDashboard) {
        adminDashboard.hidden = false;
        adminDashboard.removeAttribute("hidden");
        adminDashboard.style.display = "";
      }

      // Show the master switch card, promo settings card, and Promo Codes tab to admins only
      const isAdmin = currentUserRole === "admin";
      if (storeMasterCard) {
        storeMasterCard.hidden = !isAdmin;
      }
      if (promoSettingsCard) {
        promoSettingsCard.hidden = !isAdmin;
      }
      if (promosTabBtn) {
        promosTabBtn.hidden = !isAdmin;
      }

      // Display "Logged in as [email]"
      if (userEmailEl) {
        userEmailEl.textContent = email;
      }
      if (loggedInAsEl) {
        const strong = loggedInAsEl.querySelector("#user-email");
        if (strong) {
          strong.textContent = email;
        } else {
          loggedInAsEl.innerHTML = `Logged in as <strong id="user-email">${escapeHTML(email)}</strong>`;
        }
      }

      // Clear any pending login errors
      clearLoginError();

      // For branch managers, scope orders/Realtime to their assigned branch before starting
      if (currentUserRole === "branch_manager") {
        selectedBranchFilter = String(assignedBranchId);
      }

      const sessionUserId = verifiedAdminUserId;

      // Start branches, orders, overview, and Realtime in parallel
      const branchesPromise = loadAdminBranches();
      loadAdminOrders();
      loadAdminOverview();
      subscribeToLiveOrders();
      startOrdersPolling();
      updateConnectionState({ reloadOnRecover: false });

      // Wait for branches so order badges and reloaded manager tabs have branch data
      await branchesPromise;
      if (!verifiedAdminUserId || verifiedAdminUserId !== sessionUserId) return;
      if (ordersHaveLoaded) {
        renderOrders();
      }

      // If a manager tab is already visible (e.g. after re-authentication), reload it
      const activeTabButton = document.querySelector(".admin-tab.is-active");
      const activeTabName = activeTabButton
        ? activeTabButton.getAttribute("data-admin-tab")
        : "dashboard";
      if (activeTabName === "promos" && currentUserRole !== "admin") {
        activateAdminTab("dashboard");
      } else {
        if (activeTabName === "menu") loadMenuManager();
        if (activeTabName === "settings") loadStoreSettings();
        if (activeTabName === "branches") loadBranchesTab();
        if (activeTabName === "promos") loadPromosTab();
      }
    }

    function hideAdminContent() {
      // Invalidate any in-flight order request and clear cached order data
      ordersRequestId += 1;
      isOrdersLoading = false;
      stopOrdersPolling();
      orders = [];
      ordersHaveLoaded = false;
      hasStartedTakingOrders = false;
      releaseScreenWakeLock();
      resetConnectionState();
      syncWaitingOrdersAlarm();
      setSoundAlertsButtonState(false);
      currentUserRole = null;
      assignedBranchId = null;
      roleCheckInFlightUserId = null;
      adminBranches = [];
      branchById = new Map();
      selectedBranchFilter = "all";
      if (branchFilterSelect) {
        branchFilterSelect.hidden = true;
      }
      if (dashboardTitleEl) {
        dashboardTitleEl.textContent = "Admin Dashboard";
      }
      if (ordersContainer) {
        ordersContainer.setAttribute("aria-busy", "false");
      }
      if (refreshOrdersBtn) {
        refreshOrdersBtn.disabled = false;
        refreshOrdersBtn.textContent = "Refresh";
      }

      // Cleanly unsubscribe from the Realtime channel
      unsubscribeFromLiveOrders();

      // Force the manager tabs to refetch on the next sign-in
      isMenuManagerLoaded = false;
      isStoreSettingsLoaded = false;
      isBranchesTabLoaded = false;
      isPromosTabLoaded = false;
      if (promosTabBtn) promosTabBtn.hidden = true;
      if (promoSettingsCard) promoSettingsCard.hidden = true;
      adminBranchMode = "single";
      adminDefaultBranchId = null;
      branchSecretsMap = new Map();
      menuManagerMode = "master";
      menuManagerBranchId = null;
      branchMenuOverrides = new Map();

      // Hide admin content immediately when there is no valid session
      if (adminDashboard) {
        adminDashboard.hidden = true;
        adminDashboard.setAttribute("hidden", "");
        adminDashboard.style.display = "none";
      }

      // Show login form
      if (loginSection) {
        loginSection.hidden = false;
        loginSection.removeAttribute("hidden");
        loginSection.style.display = "";
      }

      if (userEmailEl) {
        userEmailEl.textContent = "";
      }
      if (loggedInAsEl) {
        const strong = loggedInAsEl.querySelector("#user-email");
        if (strong) {
          strong.textContent = "";
        } else {
          loggedInAsEl.textContent = "";
        }
      }
    }

    function showLoginError(msg) {
      if (!loginError) return;
      if (msg) {
        loginError.textContent = msg;
        loginError.hidden = false;
        loginError.removeAttribute("hidden");
        loginError.style.display = "";
      } else {
        clearLoginError();
      }
    }

    function clearLoginError() {
      if (!loginError) return;
      loginError.textContent = "";
      loginError.hidden = true;
      loginError.setAttribute("hidden", "");
      loginError.style.display = "none";
    }

    function setLoginLoading(isLoading) {
      if (!loginButton) return;
      loginButton.disabled = isLoading;
      loginButton.textContent = isLoading ? "Signing In..." : "Log In";
      if (emailInput) emailInput.disabled = isLoading;
      if (passwordInput) passwordInput.disabled = isLoading;
    }

    // ---------- Supabase Auth Integration ----------
    const supabase = getSupabaseClient();
    if (!supabase || !supabase.auth) {
      console.error("Supabase client is not available.");
      showLoginError("Unable to connect to authentication service. Please refresh.");
      return;
    }

    // ---------- Admin role verification ----------
    const ACCESS_DENIED_MESSAGE = "Access denied: This account does not have admin privileges.";

    // Guards against stale async role checks revealing the dashboard after a newer check
    let roleCheckId = 0;
    // User id whose admin role has already been confirmed during this page lifetime
    let verifiedAdminUserId = null;

    // Called whenever a session is active: the dashboard is only revealed for
    // role === "admin" or role === "branch_manager" with non-null assigned_branch_id
    async function handleActiveSession(session) {
      const userId = session && session.user ? session.user.id : null;

      if (!userId) {
        verifiedAdminUserId = null;
        roleCheckInFlightUserId = null;
        hideAdminContent();
        return;
      }

      // Already verified in this page load — do not re-run showAdminContent
      if (verifiedAdminUserId === userId) {
        return;
      }

      // In-flight guard so getSession and onAuthStateChange only query profiles once
      if (roleCheckInFlightUserId === userId) {
        return;
      }

      const checkId = ++roleCheckId;

      // Keep admin content hidden until the role has been confirmed
      hideAdminContent();
      roleCheckInFlightUserId = userId;

      let isAuthorized = false;
      let resolvedRole = null;
      let resolvedBranchId = null;
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("role, assigned_branch_id")
          .eq("id", userId)
          .single();

        if (error) {
          console.error("Error verifying admin role:", error);
        } else if (data && data.role === "admin") {
          isAuthorized = true;
          resolvedRole = "admin";
        } else if (
          data &&
          data.role === "branch_manager" &&
          data.assigned_branch_id !== null &&
          data.assigned_branch_id !== undefined
        ) {
          isAuthorized = true;
          resolvedRole = "branch_manager";
          resolvedBranchId = data.assigned_branch_id;
        }
      } catch (err) {
        console.error("Admin role check exception:", err);
        isAuthorized = false;
      } finally {
        if (checkId === roleCheckId) {
          roleCheckInFlightUserId = null;
        }
      }

      // A newer session check started while this one was in flight
      if (checkId !== roleCheckId) return;

      if (isAuthorized) {
        verifiedAdminUserId = userId;
        currentUserRole = resolvedRole;
        assignedBranchId = resolvedBranchId;
        showAdminContent(session);
      } else {
        verifiedAdminUserId = null;
        await denyAccess(checkId);
      }
    }

    // Signs the non-admin user out, keeps the dashboard hidden and reports why
    async function denyAccess(checkId) {
      hideAdminContent();

      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.error("Sign out after failed admin check exception:", err);
      }

      if (typeof checkId === "number" && checkId !== roleCheckId) return;

      hideAdminContent();
      showLoginError(ACCESS_DENIED_MESSAGE);
    }

    // 1. Listen for auth state changes using Supabase Auth session listener
    supabase.auth.onAuthStateChange(function (event, session) {
      // Defer the async role lookup so it never runs inside the auth callback
      window.setTimeout(function () {
        if (session && session.user) {
          handleActiveSession(session);
        } else {
          if (roleCheckInFlightUserId !== null) roleCheckId += 1;
          verifiedAdminUserId = null;
          roleCheckInFlightUserId = null;
          hideAdminContent();
        }
      }, 0);
    });

    // 2. Check the existing session when the page loads so refreshing does not log out
    async function checkExistingSession() {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          console.error("Error retrieving existing session:", error);
          hideAdminContent();
          return;
        }

        if (data && data.session && data.session.user) {
          await handleActiveSession(data.session);
        } else {
          hideAdminContent();
        }
      } catch (err) {
        console.error("Session check exception:", err);
        hideAdminContent();
      }
    }

    checkExistingSession();

    // 3. Login form submission
    if (loginForm) {
      loginForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        clearLoginError();

        const email = emailInput ? emailInput.value.trim() : "";
        const password = passwordInput ? passwordInput.value : "";

        if (!email) {
          showLoginError("Please enter your email address.");
          emailInput?.focus();
          return;
        }

        if (!password) {
          showLoginError("Please enter your password.");
          passwordInput?.focus();
          return;
        }

        setLoginLoading(true);

        try {
          const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password,
          });

          if (error) {
            showLoginError(error.message || "Invalid login credentials.");
            setLoginLoading(false);
            return;
          }

          if (data && data.session) {
            if (passwordInput) passwordInput.value = "";
            await handleActiveSession(data.session);
          }
        } catch (err) {
          console.error("Sign in exception:", err);
          showLoginError(err.message || "An unexpected error occurred during sign in.");
        } finally {
          setLoginLoading(false);
        }
      });
    }

    // 4. Logout action
    async function handleLogout() {
      try {
        roleCheckId += 1;
        verifiedAdminUserId = null;
        roleCheckInFlightUserId = null;
        unsubscribeFromLiveOrders();
        if (logoutButton) {
          logoutButton.disabled = true;
          logoutButton.textContent = "Logging Out...";
        }

        const { error } = await supabase.auth.signOut();
        if (error) {
          console.error("Sign out error:", error);
        }
      } catch (err) {
        console.error("Sign out exception:", err);
      } finally {
        if (logoutButton) {
          logoutButton.disabled = false;
          logoutButton.textContent = "Log Out";
        }
        hideAdminContent();
      }
    }

    if (logoutButton) {
      logoutButton.addEventListener("click", handleLogout);
    }

    // Also support any element with id="logout-btn"
    const logoutBtnAlt = document.getElementById("logout-btn");
    if (logoutBtnAlt && logoutBtnAlt !== logoutButton) {
      logoutBtnAlt.addEventListener("click", handleLogout);
    }

    // 5. Admin Dashboard Menu Overview
    async function loadAdminOverview() {
      if (isOverviewLoaded || isOverviewLoading) return;
      const menuContainer = document.getElementById("admin-menu-container");
      const statMenuCount = document.getElementById("stat-menu-count");
      if (!menuContainer) return;

      isOverviewLoading = true;
      try {
        const [catRes, itemRes] = await Promise.all([
          supabase.from("categories").select("id, name, sort_order").order("sort_order", { ascending: true }),
          supabase.from("menu_items").select("id, category_id, name, price, is_available").order("id", { ascending: true }),
        ]);

        const categories = catRes.data || [];
        const items = itemRes.data || [];

        if (statMenuCount) {
          statMenuCount.textContent = items.length;
        }

        if (items.length === 0) {
          menuContainer.innerHTML = `<p class="text-muted">No menu items found in the database.</p>`;
          return;
        }

        const catMap = new Map(categories.map((c) => [c.id, c.name]));

        const rows = items
          .map((item) => {
            const catName = catMap.get(item.category_id) || "—";
            const statusBadge = item.is_available
              ? `<span class="badge-status badge-status--active">Available</span>`
              : `<span class="badge-status badge-status--inactive">Sold Out</span>`;
            const priceStr =
              typeof window.formatPrice === "function"
                ? window.formatPrice(item.price)
                : `${CONFIG.currencySymbol} ${Number(item.price).toLocaleString(CONFIG.currencyLocale || "en-PK")}`;

            return `
              <tr>
                <td><strong>${escapeHTML(item.name)}</strong></td>
                <td>${escapeHTML(catName)}</td>
                <td>${priceStr}</td>
                <td>${statusBadge}</td>
              </tr>
            `;
          })
          .join("");

        menuContainer.innerHTML = `
          <div class="admin-table-wrap">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Item Name</th>
                  <th>Category</th>
                  <th>Price</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${rows}
              </tbody>
            </table>
          </div>
        `;
        isOverviewLoaded = true;
      } catch (err) {
        console.warn("Could not load menu items in admin:", err);
        menuContainer.innerHTML = `<p class="text-muted">Connected to Supabase. Menu overview will update automatically.</p>`;
      } finally {
        isOverviewLoading = false;
      }
    }

    const refreshBtn = document.getElementById("refresh-menu-btn");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", function () {
        isOverviewLoaded = false;
        loadAdminOverview();
      });
    }

    // ============================================================
    // Admin tabs (Dashboard / Menu Manager / Store Settings)
    // ============================================================
    const adminTabButtons = Array.prototype.slice.call(
      document.querySelectorAll("[data-admin-tab]")
    );
    const adminTabPanels = Array.prototype.slice.call(
      document.querySelectorAll("[data-admin-panel]")
    );

    const posPageTitle = document.getElementById("pos-page-title");
    const TAB_TITLES = {
      dashboard: "Live Kitchen & Overview",
      menu: "Menu Manager",
      settings: "Store Settings",
      branches: "Branches & Mode",
      promos: "Promo Codes",
    };

    function openAdminModal(modalId) {
      const modal = document.getElementById(modalId);
      if (!modal) return;
      modal.hidden = false;
      document.body.classList.add("no-scroll");
      const firstInput = modal.querySelector("input, select, textarea");
      if (firstInput) {
        setTimeout(function () {
          firstInput.focus();
        }, 40);
      }
    }

    function closeAdminModal(modalId) {
      const modal = document.getElementById(modalId);
      if (!modal) return;
      modal.hidden = true;
      const anyOpen = Array.prototype.some.call(
        document.querySelectorAll(".admin-modal-overlay"),
        function (el) {
          return !el.hidden;
        }
      );
      if (!anyOpen) {
        document.body.classList.remove("no-scroll");
      }
    }

    document.querySelectorAll("[data-close-modal]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        closeAdminModal(btn.getAttribute("data-close-modal"));
      });
    });

    document.querySelectorAll(".admin-modal-overlay").forEach(function (overlay) {
      overlay.addEventListener("click", function (e) {
        if (e.target === overlay) {
          closeAdminModal(overlay.id);
        }
      });
    });

    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      document.querySelectorAll(".admin-modal-overlay").forEach(function (overlay) {
        if (!overlay.hidden) closeAdminModal(overlay.id);
      });
    });

    const openAddDishModalBtn = document.getElementById("open-add-dish-modal-btn");
    if (openAddDishModalBtn) {
      openAddDishModalBtn.addEventListener("click", function () {
        setAddDishError("");
        updateDishImagePreview(dishImagePreview, dishImageUrlInput ? dishImageUrlInput.value : "");
        openAdminModal("add-dish-modal");
      });
    }

    const openAddBranchModalBtn = document.getElementById("open-add-branch-modal-btn");
    if (openAddBranchModalBtn) {
      openAddBranchModalBtn.addEventListener("click", function () {
        if (addBranchForm) {
          addBranchForm.innerHTML = buildBranchFormHTML({}, "", true);
          wireSlugAutoGen(addBranchForm, true);
          wireFreeDeliveryToggle(addBranchForm);
          addBranchForm.querySelectorAll("[data-close-modal]").forEach(function (b) {
            b.addEventListener("click", function () {
              closeAdminModal(b.getAttribute("data-close-modal"));
            });
          });
        }
        openAdminModal("add-branch-modal");
      });
    }

    const openCreatePromoModalBtn = document.getElementById("open-create-promo-modal-btn");
    if (openCreatePromoModalBtn) {
      openCreatePromoModalBtn.addEventListener("click", function () {
        setCreatePromoError("");
        openAdminModal("create-promo-modal");
      });
    }

    function activateAdminTab(tabName) {
      if (tabName === "promos" && currentUserRole !== "admin") {
        tabName = "dashboard";
      }
      if (posPageTitle) {
        posPageTitle.textContent = TAB_TITLES[tabName] || "Admin POS";
      }
      adminTabButtons.forEach(function (button) {
        const isActive = button.getAttribute("data-admin-tab") === tabName;
        button.classList.toggle("is-active", isActive);
        button.setAttribute("aria-selected", isActive ? "true" : "false");
        button.tabIndex = isActive ? 0 : -1;
      });

      adminTabPanels.forEach(function (panel) {
        const isActive = panel.getAttribute("data-admin-panel") === tabName;
        panel.hidden = !isActive;
      });

      // Lazy-load each tab the first time it is opened
      if (tabName === "menu") loadMenuManager();
      if (tabName === "settings") loadStoreSettings();
      if (tabName === "branches") loadBranchesTab();
      if (tabName === "promos") loadPromosTab();
    }

    adminTabButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        activateAdminTab(button.getAttribute("data-admin-tab") || "dashboard");
      });

      button.addEventListener("keydown", function (event) {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const visibleButtons = adminTabButtons.filter(function (b) {
          return !b.hidden;
        });
        const currentIndex = visibleButtons.indexOf(button);
        if (currentIndex === -1) return;
        const direction = event.key === "ArrowRight" ? 1 : -1;
        const nextIndex =
          (currentIndex + direction + visibleButtons.length) % visibleButtons.length;
        const nextButton = visibleButtons[nextIndex];
        nextButton.focus();
        activateAdminTab(nextButton.getAttribute("data-admin-tab") || "dashboard");
      });
    });

    // ============================================================
    // Menu Manager
    // ============================================================
    const menuManagerContainer = document.getElementById("admin-menu-manager");
    const menuModeBar = document.getElementById("menu-mode-bar");
    const menuModeMasterBtn = document.getElementById("menu-mode-master-btn");
    const menuModeBranchBtn = document.getElementById("menu-mode-branch-btn");
    const menuModeOptionsBtn = document.getElementById("menu-mode-options-btn");
    const optionAvailSoldOutBadge = document.getElementById("option-avail-sold-out-count");
    const menuBranchSelectWrap = document.getElementById("menu-branch-select-wrap");
    const menuBranchSelect = document.getElementById("menu-branch-select");
    const addDishCard = document.getElementById("add-dish-card");
    const addDishForm = document.getElementById("add-dish-form");
    const dishCategorySelect = document.getElementById("dish-category");
    const dishNameInput = document.getElementById("dish-name");
    const dishPriceInput = document.getElementById("dish-price");
    const dishDescriptionInput = document.getElementById("dish-description");
    const dishImageUrlInput = document.getElementById("dish-image-url");
    const dishImagePreview = document.getElementById("dish-image-preview");
    const addDishButton = document.getElementById("add-dish-btn");
    const addDishOptionsButton = document.getElementById("add-dish-options-btn");
    const addDishError = document.getElementById("add-dish-error");
    let isAddingDish = false;
    const refreshMenuManagerBtn = document.getElementById("refresh-menu-manager-btn");

    function updateDishImagePreview(previewEl, rawUrl) {
      if (!previewEl) return;
      previewEl.textContent = "";
      const cleaned = safeUrl(String(rawUrl || "").trim());
      if (!cleaned) {
        previewEl.textContent = "🍲";
        return;
      }
      const src = typeof imgUrl === "function" ? imgUrl(cleaned, 96) : cleaned;
      const img = document.createElement("img");
      img.src = src;
      img.alt = "";
      img.width = 44;
      img.height = 44;
      img.decoding = "async";
      img.addEventListener("error", function () {
        previewEl.textContent = "🍲";
      });
      previewEl.appendChild(img);
    }

    if (dishImageUrlInput) {
      dishImageUrlInput.addEventListener("input", function () {
        updateDishImagePreview(dishImagePreview, dishImageUrlInput.value);
      });
    }

    function setAddDishError(message) {
      if (!addDishError) return;
      if (message) {
        addDishError.textContent = message;
        addDishError.hidden = false;
        addDishError.removeAttribute("hidden");
      } else {
        addDishError.textContent = "";
        addDishError.hidden = true;
        addDishError.setAttribute("hidden", "");
      }
    }

    function getMenuCategoryName(categoryId) {
      const match = menuCategories.find(function (category) {
        return String(category.id) === String(categoryId);
      });
      return (match && match.name) || "Uncategorised";
    }

    function updateMenuStatCount() {
      const statMenuCount = document.getElementById("stat-menu-count");
      if (statMenuCount && isMenuManagerLoaded) {
        statMenuCount.textContent = menuItems.length;
      }
    }

    function populateDishCategorySelect() {
      if (!dishCategorySelect) return;

      const previousValue = dishCategorySelect.value;
      dishCategorySelect.textContent = "";

      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = menuCategories.length
        ? "Select a category"
        : "No categories available";
      dishCategorySelect.appendChild(placeholder);

      menuCategories.forEach(function (category) {
        const option = document.createElement("option");
        option.value = String(category.id);
        option.textContent = category.name || "Untitled category";
        dishCategorySelect.appendChild(option);
      });

      const stillExists = menuCategories.some(function (category) {
        return String(category.id) === previousValue;
      });
      if (previousValue && stillExists) {
        dishCategorySelect.value = previousValue;
      }
    }

    let activeEditDishItem = null;
    const editDishForm = document.getElementById("edit-dish-form");
    const editDishNameInput = document.getElementById("edit-dish-name");
    const editDishPriceInput = document.getElementById("edit-dish-price");
    const editDishDescInput = document.getElementById("edit-dish-description");
    const editDishImageInput = document.getElementById("edit-dish-image-url");
    const editDishImagePreview = document.getElementById("edit-dish-image-preview");
    const editDishErrorEl = document.getElementById("edit-dish-error");
    const editDishSaveBtn = document.getElementById("edit-dish-save-btn");
    const editDishModalSub = document.getElementById("edit-dish-modal-sub");
    const editDishDangerZone = document.getElementById("edit-dish-danger-zone");
    const editDishDeleteBtn = document.getElementById("edit-dish-delete-btn");
    const editDishDeleteErrorEl = document.getElementById("edit-dish-delete-error");
    let isDeletingDish = false;

    function setEditDishDeleteError(msg) {
      if (!editDishDeleteErrorEl) return;
      editDishDeleteErrorEl.textContent = msg || "";
      editDishDeleteErrorEl.hidden = !msg;
    }

    if (editDishImageInput) {
      editDishImageInput.addEventListener("input", function () {
        updateDishImagePreview(editDishImagePreview, editDishImageInput.value);
      });
    }

    function setEditDishError(msg) {
      if (!editDishErrorEl) return;
      editDishErrorEl.textContent = msg || "";
      editDishErrorEl.hidden = !msg;
    }

    function openEditDishModal(item, options) {
      activeEditDishItem = item;
      setEditDishError("");
      setEditDishDeleteError("");
      if (editDishDangerZone) {
        editDishDangerZone.hidden = currentUserRole !== "admin";
      }
      if (editDishModalSub) {
        editDishModalSub.textContent =
          "#" + item.id + " · " + getMenuCategoryName(item.category_id);
      }
      if (editDishNameInput) editDishNameInput.value = item.name || "";
      if (editDishPriceInput) {
        editDishPriceInput.value =
          item.price === null || item.price === undefined ? "" : String(item.price);
      }
      if (editDishDescInput) editDishDescInput.value = item.description || "";
      if (editDishImageInput) editDishImageInput.value = item.image_url || "";
      updateDishImagePreview(editDishImagePreview, item.image_url || "");
      resetDishOptionsEditor(item);
      openAdminModal("edit-dish-modal");
      if (options && options.expandOptions && editDishOptionsSection) {
        editDishOptionsSection.open = true;
        if (!optEditorState.loaded && !optEditorState.loading && optEditorState.itemId != null) {
          loadDishOptionsForEditor(optEditorState.itemId);
        }
      }
    }

    /* ---------- Edit Dish: Options & Add-ons Editor ---------- */
    const editDishOptionsSection = document.getElementById("edit-dish-options-section");
    const editDishOptionsSummary = document.getElementById("edit-dish-options-summary");
    const editDishOptionsBody = document.getElementById("edit-dish-options-body");
    const dishOptionsSummaryCache = new Map();
    const OPT_MAX_GROUPS = 6;
    const OPT_MAX_OPTIONS_PER_GROUP = 30;
    const OPT_MAX_PRICE = 1000000;
    let optClientSeq = 1;

    const optEditorState = {
      itemId: null,
      loaded: false,
      loading: false,
      saving: false,
      reusePanelOpen: false,
      hasBranchPriceOverride: false,
      groups: [],
      detachedGroupIds: [],
      allGroups: [],
      usedByMap: new Map(),
      saveError: "",
      loadError: "",
    };

    let branchSizeDataByItem = new Map();

    const optionLibraryList = document.getElementById("option-library-list");
    const optionLibraryError = document.getElementById("option-library-error");

    function nextOptClientId() {
      return "optc-" + optClientSeq++;
    }

    function deriveGroupUiKind(priceMode, minSel, maxSel) {
      const mode = priceMode === "replace" ? "replace" : "add";
      if (mode === "replace") {
        return minSel === 1 && maxSel === 1 ? "sizes" : "readonly";
      }
      if (
        !Number.isInteger(minSel) ||
        minSel < 0 ||
        !Number.isInteger(maxSel) ||
        maxSel < 1 ||
        minSel > maxSel
      ) {
        return "readonly";
      }
      return maxSel >= 2 ? "addons" : "choices";
    }

    function getGroupTypeLabel(group) {
      const kind = group.uiKind || deriveGroupUiKind(group.price_mode, group.min_select, group.max_select);
      if (kind === "sizes") return "Sizes";
      if (kind === "addons") return "Add-ons";
      if (kind === "choices") return "Choices";
      return group.price_mode === "replace" ? "Sizes" : "List";
    }

    function getGroupTypeBadgeClass(group) {
      const kind = group.uiKind || deriveGroupUiKind(group.price_mode, group.min_select, group.max_select);
      if (kind === "sizes" || group.price_mode === "replace") {
        return "opt-editor-group-badge opt-editor-group-badge--replace";
      }
      if (kind === "choices") {
        return "opt-editor-group-badge opt-editor-group-badge--choices";
      }
      return "opt-editor-group-badge";
    }

    function formatOptionsSummaryText(groups) {
      if (!Array.isArray(groups) || groups.length === 0) return "None";
      const listCount = groups.length;
      const optionCount = groups.reduce(
        (sum, g) => sum + (Array.isArray(g.options) ? g.options.length : 0),
        0
      );
      const lWord = listCount === 1 ? "list" : "lists";
      const oWord = optionCount === 1 ? "option" : "options";
      return `${listCount} ${lWord}, ${optionCount} ${oWord}`;
    }

    function updateOptionsSummaryEl() {
      if (!editDishOptionsSummary) return;
      if (optEditorState.loading) {
        editDishOptionsSummary.textContent = "Loading…";
        return;
      }
      if (optEditorState.loaded) {
        const text = formatOptionsSummaryText(optEditorState.groups);
        editDishOptionsSummary.textContent = text;
        if (optEditorState.itemId != null) {
          dishOptionsSummaryCache.set(String(optEditorState.itemId), text);
        }
        return;
      }
      const cached =
        optEditorState.itemId != null
          ? dishOptionsSummaryCache.get(String(optEditorState.itemId))
          : null;
      editDishOptionsSummary.textContent = cached || "Expand to load";
    }

    function resetDishOptionsEditor(item) {
      optEditorState.itemId = item ? item.id : null;
      optEditorState.loaded = false;
      optEditorState.loading = false;
      optEditorState.saving = false;
      optEditorState.reusePanelOpen = false;
      optEditorState.hasBranchPriceOverride = false;
      optEditorState.groups = [];
      optEditorState.detachedGroupIds = [];
      optEditorState.saveError = "";
      optEditorState.loadError = "";

      if (editDishOptionsSection) {
        editDishOptionsSection.open = false;
      }
      if (editDishOptionsBody) {
        editDishOptionsBody.textContent = "";
      }
      updateOptionsSummaryEl();
    }

    async function loadDishOptionsForEditor(itemId) {
      const db = getSupabaseClient();
      if (!db || itemId == null) {
        optEditorState.loadError = "Database client is not available.";
        renderDishOptionsEditor();
        return;
      }

      optEditorState.loading = true;
      optEditorState.loadError = "";
      optEditorState.saveError = "";
      updateOptionsSummaryEl();
      renderDishOptionsEditor();

      try {
        const [attachRes, branchOvRes, allGroupsRes, allAttachRes, optsRes] = await Promise.all([
          db
            .from("menu_item_option_groups")
            .select("menu_item_id, group_id, sort_order, min_select, max_select, label")
            .eq("menu_item_id", itemId)
            .order("sort_order", { ascending: true }),
          db
            .from("branch_menu_items")
            .select("id")
            .eq("menu_item_id", itemId)
            .not("price_override", "is", null)
            .limit(1),
          db
            .from("option_groups")
            .select("id, name, price_mode")
            .order("name", { ascending: true }),
          db
            .from("menu_item_option_groups")
            .select("group_id, menu_item_id"),
          db
            .from("options")
            .select("id, group_id, name, default_price, sort_order, is_active")
            .order("sort_order", { ascending: true })
            .order("id", { ascending: true }),
        ]);

        if (attachRes.error) throw attachRes.error;
        if (branchOvRes.error) {
          console.error("Could not check branch price overrides:", branchOvRes.error);
        }

        if (optEditorState.itemId !== itemId) return;

        optEditorState.allGroups =
          !allGroupsRes.error && Array.isArray(allGroupsRes.data)
            ? allGroupsRes.data
            : [];
        const usedByMap = new Map();
        if (!allAttachRes.error && Array.isArray(allAttachRes.data)) {
          allAttachRes.data.forEach((row) => {
            const key = String(row.group_id);
            usedByMap.set(key, (usedByMap.get(key) || 0) + 1);
          });
        }
        optEditorState.usedByMap = usedByMap;

        optEditorState.hasBranchPriceOverride =
          !branchOvRes.error &&
          Array.isArray(branchOvRes.data) &&
          branchOvRes.data.length > 0;

        const attachments = Array.isArray(attachRes.data) ? attachRes.data : [];
        const groupIds = attachments.map((a) => a.group_id).filter((id) => id != null);

        let groupMap = new Map();
        let optionsByGroup = new Map();
        let overrideByOption = new Map();

        if (groupIds.length > 0) {
          if (allGroupsRes.error) throw allGroupsRes.error;
          if (optsRes.error) throw optsRes.error;

          const attachedGroupIdSet = new Set(groupIds.map((id) => String(id)));

          (allGroupsRes.data || []).forEach((g) => {
            const key = String(g.id);
            if (attachedGroupIdSet.has(key)) {
              groupMap.set(key, g);
            }
          });

          const allOpts = Array.isArray(optsRes.data) ? optsRes.data : [];
          const optIds = [];

          allOpts.forEach((o) => {
            const key = String(o.group_id);
            if (!attachedGroupIdSet.has(key)) return;
            if (!optionsByGroup.has(key)) optionsByGroup.set(key, []);
            optionsByGroup.get(key).push(o);
            if (o.id != null) optIds.push(o.id);
          });

          if (optIds.length > 0) {
            const ovRes = await db
              .from("option_price_overrides")
              .select("id, option_id, price")
              .eq("menu_item_id", itemId)
              .is("branch_id", null)
              .in("option_id", optIds);

            if (ovRes.error) throw ovRes.error;
            (ovRes.data || []).forEach((ov) => {
              overrideByOption.set(String(ov.option_id), ov);
            });
          }
        }

        if (optEditorState.itemId !== itemId) return;

        optEditorState.groups = attachments
          .map((att, idx) => {
            const g = groupMap.get(String(att.group_id));
            if (!g) return null;
            const mode = g.price_mode === "replace" ? "replace" : "add";
            const rawOpts = optionsByGroup.get(String(g.id)) || [];
            const mappedOpts = rawOpts.map((o, oIdx) => {
              const ov = overrideByOption.get(String(o.id)) || null;
              let priceText = "";
              let itemPriceText = "";
              if (mode === "replace") {
                priceText =
                  ov && ov.price !== null && ov.price !== undefined
                    ? String(ov.price)
                    : "";
              } else {
                priceText =
                  o.default_price !== null && o.default_price !== undefined
                    ? String(o.default_price)
                    : "";
                itemPriceText =
                  ov && ov.price !== null && ov.price !== undefined
                    ? String(ov.price)
                    : "";
              }
              return {
                clientId: nextOptClientId(),
                id: o.id,
                isNew: false,
                name: String(o.name || ""),
                origName: String(o.name || ""),
                priceText,
                origDefaultPriceText: mode === "add" ? priceText : "",
                itemPriceText,
                default_price: o.default_price,
                override_id: ov ? ov.id : null,
                is_active: o.is_active !== false,
                origActive: o.is_active !== false,
                sort_order: Number.isInteger(Number(o.sort_order))
                  ? Number(o.sort_order)
                  : oIdx,
              };
            });
            const minSel = Number.isInteger(Number(att.min_select))
              ? Number(att.min_select)
              : mode === "replace"
              ? 1
              : 0;
            const maxSel = Number.isInteger(Number(att.max_select))
              ? Number(att.max_select)
              : 1;
            const uiKind = deriveGroupUiKind(mode, minSel, maxSel);
            return {
              clientId: nextOptClientId(),
              group_id: g.id,
              isNew: false,
              isNewAttachment: false,
              usedByCount: optEditorState.usedByMap.get(String(g.id)) || 1,
              name: String(g.name || ""),
              origName: String(g.name || ""),
              label: att.label ? String(att.label) : "",
              price_mode: mode,
              min_select: minSel,
              max_select: maxSel,
              sort_order: Number.isInteger(Number(att.sort_order))
                ? Number(att.sort_order)
                : idx,
              uiKind,
              showMoreRules: uiKind === "addons" && minSel >= 2,
              options: mappedOpts,
            };
          })
          .filter(Boolean);

        optEditorState.detachedGroupIds = [];
        optEditorState.loaded = true;
      } catch (err) {
        console.error("Could not load item options:", err);
        optEditorState.loadError =
          "Could not load options for this item. Please close and try again.";
      } finally {
        optEditorState.loading = false;
        updateOptionsSummaryEl();
        renderDishOptionsEditor();
      }
    }

    async function attachExistingGroup(groupId) {
      if (optEditorState.groups.length >= OPT_MAX_GROUPS) return;
      const g = optEditorState.allGroups.find(
        (row) => String(row.id) === String(groupId)
      );
      if (!g) return;
      const db = getSupabaseClient();
      if (!db) return;

      const mode = g.price_mode === "replace" ? "replace" : "add";
      const hasReplace = optEditorState.groups.some(
        (gr) => gr.price_mode === "replace"
      );
      if (mode === "replace" && hasReplace) {
        optEditorState.saveError =
          "A dish can have at most one Sizes list.";
        renderDishOptionsEditor();
        return;
      }

      try {
        const { data: optsData, error: optsErr } = await db
          .from("options")
          .select("id, group_id, name, default_price, sort_order, is_active")
          .eq("group_id", g.id)
          .order("sort_order", { ascending: true })
          .order("id", { ascending: true });
        if (optsErr) throw optsErr;

        const existingOpts = Array.isArray(optsData) ? optsData : [];
        const optIds = existingOpts.map((o) => o.id).filter((id) => id != null);
        const ovMap = new Map();
        if (optIds.length > 0 && optEditorState.itemId != null) {
          const { data: ovData, error: ovErr } = await db
            .from("option_price_overrides")
            .select("id, option_id, price")
            .eq("menu_item_id", optEditorState.itemId)
            .is("branch_id", null)
            .in("option_id", optIds);
          if (ovErr) throw ovErr;
          (ovData || []).forEach((ov) => ovMap.set(String(ov.option_id), ov));
        }

        const currentCount = optEditorState.usedByMap.get(String(g.id)) || 0;
        optEditorState.detachedGroupIds = optEditorState.detachedGroupIds.filter(
          (id) => String(id) !== String(g.id)
        );
        const initMin = mode === "replace" ? 1 : 0;
        const initMax = 1;
        optEditorState.groups.push({
          clientId: nextOptClientId(),
          group_id: g.id,
          isNew: false,
          isNewAttachment: true,
          usedByCount: currentCount + 1,
          name: String(g.name || ""),
          origName: String(g.name || ""),
          label: "",
          price_mode: mode,
          min_select: initMin,
          max_select: initMax,
          sort_order: optEditorState.groups.length,
          uiKind: deriveGroupUiKind(mode, initMin, initMax),
          showMoreRules: false,
          options: existingOpts.map((o, oIdx) => {
            const ov = ovMap.get(String(o.id)) || null;
            const defaultStr =
              o.default_price !== null && o.default_price !== undefined
                ? String(o.default_price)
                : "";
            const ovStr =
              ov && ov.price !== null && ov.price !== undefined
                ? String(ov.price)
                : "";
            return {
              clientId: nextOptClientId(),
              id: o.id,
              isNew: false,
              name: String(o.name || ""),
              origName: String(o.name || ""),
              priceText: mode === "replace" ? ovStr : defaultStr,
              origDefaultPriceText: mode === "add" ? defaultStr : "",
              itemPriceText: mode === "add" ? ovStr : "",
              default_price: o.default_price,
              override_id: ov ? ov.id : null,
              is_active: o.is_active !== false,
              origActive: o.is_active !== false,
              sort_order: Number.isInteger(Number(o.sort_order))
                ? Number(o.sort_order)
                : oIdx,
            };
          }),
        });
        optEditorState.saveError = "";
        updateOptionsSummaryEl();
        renderDishOptionsEditor();
      } catch (err) {
        console.error("Could not attach existing list:", err);
        optEditorState.saveError =
          "Could not add that list right now. Please try again.";
        renderDishOptionsEditor();
      }
    }

    async function lookupItemOverrideId(db, optionId, itemId, branchId) {
      let query = db
        .from("option_price_overrides")
        .select("id")
        .eq("option_id", optionId)
        .eq("menu_item_id", itemId);
      if (branchId == null) {
        query = query.is("branch_id", null);
      } else {
        query = query.eq("branch_id", Number(branchId));
      }
      const { data, error } = await query.maybeSingle();
      if (error) throw error;
      return data ? data.id : null;
    }

    async function saveOptionPriceOverride(db, optionId, itemId, branchId, priceVal) {
      const existingId = await lookupItemOverrideId(db, optionId, itemId, branchId);
      if (priceVal === null || priceVal === undefined) {
        if (existingId != null) {
          const { error: delErr } = await db
            .from("option_price_overrides")
            .delete()
            .eq("id", existingId);
          if (delErr) throw delErr;
        }
        return null;
      }
      if (existingId != null) {
        const { error: updErr } = await db
          .from("option_price_overrides")
          .update({ price: priceVal })
          .eq("id", existingId);
        if (updErr) throw updErr;
        return existingId;
      }
      const { data: created, error: insErr } = await db
        .from("option_price_overrides")
        .insert({
          option_id: optionId,
          menu_item_id: itemId,
          branch_id: branchId == null ? null : Number(branchId),
          price: priceVal,
        })
        .select("id")
        .single();
      if (insErr) throw insErr;
      return created ? created.id : null;
    }

    function openOptionLibraryModal() {
      if (optionLibraryError) {
        optionLibraryError.textContent = "";
        optionLibraryError.hidden = true;
      }
      openAdminModal("option-library-modal");
      loadOptionLibrary();
    }

    async function loadOptionLibrary() {
      if (!optionLibraryList) return;
      const db = getSupabaseClient();
      if (!db) return;

      optionLibraryList.textContent = "";
      optionLibraryList.appendChild(
        makeElement("p", "opt-editor-empty", "Loading lists…")
      );

      try {
        const [groupsRes, attachRes] = await Promise.all([
          db
            .from("option_groups")
            .select("id, name, price_mode")
            .order("name", { ascending: true }),
          db.from("menu_item_option_groups").select("group_id"),
        ]);
        if (groupsRes.error) throw groupsRes.error;
        if (attachRes.error) throw attachRes.error;

        const usedBy = new Map();
        (attachRes.data || []).forEach((row) => {
          const k = String(row.group_id);
          usedBy.set(k, (usedBy.get(k) || 0) + 1);
        });

        optEditorState.allGroups = Array.isArray(groupsRes.data)
          ? groupsRes.data
          : [];
        optEditorState.usedByMap = usedBy;

        renderOptionLibrary(optEditorState.allGroups, usedBy);
      } catch (err) {
        console.error("Could not load saved option lists:", err);
        optionLibraryList.textContent = "";
        if (optionLibraryError) {
          optionLibraryError.textContent =
            "Could not load saved lists right now.";
          optionLibraryError.hidden = false;
        }
      }
    }

    function renderOptionLibrary(groups, usedBy) {
      if (!optionLibraryList) return;
      optionLibraryList.textContent = "";
      if (!groups || groups.length === 0) {
        optionLibraryList.appendChild(
          makeElement("p", "opt-editor-empty", "No saved lists created yet.")
        );
        return;
      }

      groups.forEach((g) => {
        const count = usedBy.get(String(g.id)) || 0;
        const row = document.createElement("div");
        row.className = "opt-library-row";

        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.maxLength = 60;
        nameInput.value = String(g.name || "");
        nameInput.setAttribute("aria-label", "List name");

        const modeBadge = makeElement(
          "span",
          "opt-editor-group-badge" +
            (g.price_mode === "replace" ? " opt-editor-group-badge--replace" : ""),
          g.price_mode === "replace" ? "Sizes" : "Extra charge"
        );

        const meta = makeElement(
          "span",
          "opt-library-meta",
          `Used by ${count} ${count === 1 ? "dish" : "dishes"}`
        );

        const renameBtn = document.createElement("button");
        renameBtn.type = "button";
        renameBtn.className = "btn btn-ghost btn-sm";
        renameBtn.textContent = "Rename";
        renameBtn.addEventListener("click", async () => {
          const nextName = nameInput.value.trim();
          if (nextName.length < 1 || nextName.length > 60) {
            if (optionLibraryError) {
              optionLibraryError.textContent =
                "List name must be 1 to 60 characters.";
              optionLibraryError.hidden = false;
            }
            return;
          }
          if (count > 1) {
            const ok = window.confirm(
              `Used by ${count} dishes. Changes apply to all of them. Rename to "${nextName}"?`
            );
            if (!ok) return;
          }
          const db = getSupabaseClient();
          if (!db) return;
          renameBtn.disabled = true;
          try {
            const { error } = await db
              .from("option_groups")
              .update({ name: nextName })
              .eq("id", g.id);
            if (error) throw error;
            g.name = nextName;
            showToast("List renamed.", "success");
            if (optEditorState.loaded && optEditorState.itemId != null) {
              loadDishOptionsForEditor(optEditorState.itemId);
            }
          } catch (err) {
            console.error("Could not rename list:", err);
            if (optionLibraryError) {
              optionLibraryError.textContent =
                "Could not rename list right now.";
              optionLibraryError.hidden = false;
            }
          } finally {
            renameBtn.disabled = false;
          }
        });

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "btn btn-ghost btn-sm";
        deleteBtn.textContent = "Delete";
        deleteBtn.disabled = count > 0;
        deleteBtn.title =
          count > 0
            ? "Remove from all dishes before deleting."
            : "Delete unused list";
        deleteBtn.addEventListener("click", async () => {
          if (count > 0) return;
          if (!window.confirm(`Delete unused list "${g.name}"?`)) return;
          const db = getSupabaseClient();
          if (!db) return;
          deleteBtn.disabled = true;
          try {
            const { error } = await db
              .from("option_groups")
              .delete()
              .eq("id", g.id);
            if (error) throw error;
            showToast("List deleted.", "success");
            await loadOptionLibrary();
            if (optEditorState.loaded) renderDishOptionsEditor();
          } catch (err) {
            console.error("Could not delete list:", err);
            if (optionLibraryError) {
              optionLibraryError.textContent =
                "Could not delete list right now.";
              optionLibraryError.hidden = false;
            }
            deleteBtn.disabled = false;
          }
        });

        row.append(nameInput, modeBadge, meta, renameBtn, deleteBtn);
        optionLibraryList.appendChild(row);
      });
    }

    function addPresetGroup(preset) {
      if (optEditorState.groups.length >= OPT_MAX_GROUPS) return;
      let group;
      if (preset === "size") {
        group = {
          clientId: nextOptClientId(),
          group_id: null,
          isNew: true,
          name: "Sizes",
          origName: "",
          label: "",
          price_mode: "replace",
          min_select: 1,
          max_select: 1,
          sort_order: optEditorState.groups.length,
          uiKind: "sizes",
          showMoreRules: false,
          options: [
            {
              clientId: nextOptClientId(),
              id: null,
              isNew: true,
              name: "",
              priceText: "",
              default_price: null,
              override_id: null,
              is_active: true,
              sort_order: 0,
            },
          ],
        };
      } else if (preset === "extras") {
        group = {
          clientId: nextOptClientId(),
          group_id: null,
          isNew: true,
          name: "Add-ons",
          origName: "",
          label: "",
          price_mode: "add",
          min_select: 0,
          max_select: 5,
          sort_order: optEditorState.groups.length,
          uiKind: "addons",
          showMoreRules: false,
          options: [
            {
              clientId: nextOptClientId(),
              id: null,
              isNew: true,
              name: "",
              priceText: "",
              default_price: null,
              override_id: null,
              is_active: true,
              sort_order: 0,
            },
          ],
        };
      } else if (preset === "choose_one") {
        group = {
          clientId: nextOptClientId(),
          group_id: null,
          isNew: true,
          name: "",
          origName: "",
          label: "Choose one",
          price_mode: "add",
          min_select: 1,
          max_select: 1,
          sort_order: optEditorState.groups.length,
          uiKind: "choices",
          showMoreRules: false,
          options: [
            {
              clientId: nextOptClientId(),
              id: null,
              isNew: true,
              name: "",
              priceText: "",
              default_price: null,
              override_id: null,
              is_active: true,
              sort_order: 0,
            },
          ],
        };
      } else {
        return;
      }
      optEditorState.groups.push(group);
      optEditorState.saveError = "";
      updateOptionsSummaryEl();
      renderDishOptionsEditor();
    }

    function parseWholePrice(raw) {
      const trimmed = String(raw ?? "").trim();
      if (trimmed === "") return { empty: true, valid: false, value: null };
      if (!/^\d+$/.test(trimmed)) return { empty: false, valid: false, value: null };
      const num = Number(trimmed);
      if (!Number.isInteger(num)) return { empty: false, valid: false, value: null };
      return { empty: false, valid: true, value: num };
    }

    function validateDishOptionsState() {
      const globalErrors = [];
      const groupErrors = new Map();
      const optionErrors = new Map();

      if (optEditorState.groups.length > OPT_MAX_GROUPS) {
        globalErrors.push(`At most ${OPT_MAX_GROUPS} lists are allowed per dish.`);
      }

      const replaceCount = optEditorState.groups.filter(
        (g) => g.price_mode === "replace"
      ).length;
      if (replaceCount > 1) {
        globalErrors.push("A dish can have at most one Sizes list.");
      }

      optEditorState.groups.forEach((group) => {
        const gErrs = [];
        const gName = String(group.name || "").trim();
        const gLabel = String(group.label || "").trim();
        const mode = group.price_mode === "replace" ? "replace" : "add";
        const minSel = Number(group.min_select);
        const maxSel = Number(group.max_select);

        if (gName.length < 1 || gName.length > 60) {
          gErrs.push("List name must be 1 to 60 characters.");
        }
        if (gLabel.length > 60) {
          gErrs.push("Title shown to customers must be 60 characters or fewer.");
        }
        if (
          !Number.isInteger(minSel) ||
          minSel < 0 ||
          !Number.isInteger(maxSel) ||
          maxSel < 1
        ) {
          gErrs.push("Minimum must be 0 or more, and maximum must be 1 or more.");
        } else if (minSel > maxSel) {
          gErrs.push("Minimum cannot be above maximum.");
        }
        if (mode === "replace" && (minSel !== 1 || maxSel !== 1)) {
          gErrs.push("Sizes lists must be required with customers picking 1.");
        }

        const opts = Array.isArray(group.options) ? group.options : [];
        if (opts.length > OPT_MAX_OPTIONS_PER_GROUP) {
          gErrs.push(
            `At most ${OPT_MAX_OPTIONS_PER_GROUP} options are allowed per list.`
          );
        }

        const activeCount = opts.filter((o) => o.is_active !== false).length;
        if (Number.isInteger(minSel) && minSel >= 1 && activeCount < 1) {
          gErrs.push("A required list needs at least one available option.");
        }

        opts.forEach((opt) => {
          const oErrs = [];
          const oName = String(opt.name || "").trim();
          if (oName.length < 1 || oName.length > 60) {
            oErrs.push("Option name must be 1 to 60 characters.");
          }
          const parsed = parseWholePrice(opt.priceText);
          if (parsed.empty) {
            oErrs.push(
              mode === "replace"
                ? "Sizes need a price of at least 1."
                : "Enter a price of 0 or more (0 = free)."
            );
          } else if (!parsed.valid) {
            oErrs.push("Price must be a whole number.");
          } else if (mode === "replace" && (parsed.value < 1 || parsed.value > OPT_MAX_PRICE)) {
            oErrs.push("Sizes need a price of at least 1.");
          } else if (mode === "add" && (parsed.value < 0 || parsed.value > OPT_MAX_PRICE)) {
            oErrs.push("Extra charge must be 0 or more.");
          }
          if (mode === "add" && String(opt.itemPriceText ?? "").trim() !== "") {
            const itemParsed = parseWholePrice(opt.itemPriceText);
            if (
              !itemParsed.valid ||
              itemParsed.value < 0 ||
              itemParsed.value > OPT_MAX_PRICE
            ) {
              oErrs.push("This dish price must be a whole number of 0 or more.");
            }
          }
          if (oErrs.length > 0) {
            optionErrors.set(opt.clientId, oErrs);
          }
        });

        if (gErrs.length > 0) {
          groupErrors.set(group.clientId, gErrs);
        }
      });

      const valid =
        globalErrors.length === 0 &&
        groupErrors.size === 0 &&
        optionErrors.size === 0;

      return { valid, globalErrors, groupErrors, optionErrors };
    }

    function updateOptionsValidationUI() {
      if (!editDishOptionsBody) return;
      const result = validateDishOptionsState();

      const saveBtn = editDishOptionsBody.querySelector("[data-opt-save]");
      if (saveBtn) {
        saveBtn.disabled = !result.valid || optEditorState.saving;
      }

      const globalErrBox = editDishOptionsBody.querySelector("[data-opt-global-errors]");
      if (globalErrBox) {
        globalErrBox.textContent = result.globalErrors.join(" ");
        globalErrBox.hidden = result.globalErrors.length === 0;
      }

      const branchWarn = editDishOptionsBody.querySelector("[data-opt-branch-warning]");
      if (branchWarn) {
        const hasReplace = optEditorState.groups.some(
          (g) => g.price_mode === "replace"
        );
        branchWarn.hidden = !(optEditorState.hasBranchPriceOverride && hasReplace);
      }

      optEditorState.groups.forEach((group) => {
        const gEl = editDishOptionsBody.querySelector(
          `[data-opt-group-id="${group.clientId}"]`
        );
        if (gEl) {
          const gErrEl = gEl.querySelector("[data-opt-group-error]");
          if (gErrEl) {
            const errs = result.groupErrors.get(group.clientId) || [];
            gErrEl.textContent = errs.join(" ");
            gErrEl.hidden = errs.length === 0;
          }
        }
        group.options.forEach((opt) => {
          const oEl = editDishOptionsBody.querySelector(
            `[data-opt-row-id="${opt.clientId}"]`
          );
          if (!oEl) return;
          const missingEl = oEl.querySelector("[data-opt-missing-price]");
          if (missingEl) {
            missingEl.hidden = String(opt.priceText ?? "").trim() !== "";
          }
          const oErrEl = oEl.querySelector("[data-opt-row-error]");
          if (oErrEl) {
            const errs = result.optionErrors.get(opt.clientId) || [];
            oErrEl.textContent = errs.join(" ");
            oErrEl.hidden = errs.length === 0;
          }
        });
      });
    }

    function renderDishOptionsEditor() {
      if (!editDishOptionsBody) return;
      editDishOptionsBody.textContent = "";

      if (optEditorState.loading) {
        editDishOptionsBody.appendChild(
          makeElement("p", "opt-editor-empty", "Loading options…")
        );
        return;
      }

      if (optEditorState.loadError) {
        const errDiv = makeElement("div", "opt-editor-error", optEditorState.loadError);
        errDiv.setAttribute("role", "alert");
        editDishOptionsBody.appendChild(errDiv);
        return;
      }

      if (!optEditorState.loaded) {
        return;
      }

      const branchWarn = makeElement(
        "div",
        "opt-editor-warning",
        "Branch price overrides on this dish no longer apply; set size prices per branch instead."
      );
      branchWarn.setAttribute("data-opt-branch-warning", "");
      branchWarn.hidden = !(
        optEditorState.hasBranchPriceOverride &&
        optEditorState.groups.some((g) => g.price_mode === "replace")
      );
      editDishOptionsBody.appendChild(branchWarn);

      if (optEditorState.saveError) {
        const saveErr = makeElement("div", "opt-editor-error", optEditorState.saveError);
        saveErr.setAttribute("role", "alert");
        editDishOptionsBody.appendChild(saveErr);
      }

      const globalErrBox = makeElement("div", "opt-editor-error", "");
      globalErrBox.setAttribute("data-opt-global-errors", "");
      globalErrBox.hidden = true;
      editDishOptionsBody.appendChild(globalErrBox);

      // Add list preset chooser (+ Sizes, + Add-ons, + Choices) + single "Reuse a saved list" link
      const chooser = document.createElement("div");
      chooser.className = "opt-editor-chooser";
      const chooserLabel = makeElement("span", "opt-editor-chooser-label", "Add list:");
      chooser.appendChild(chooserLabel);

      const hasReplace = optEditorState.groups.some(
        (g) => g.price_mode === "replace"
      );
      const atMaxGroups = optEditorState.groups.length >= OPT_MAX_GROUPS;

      [
        { id: "size", label: "Sizes", disabled: atMaxGroups || hasReplace },
        { id: "extras", label: "Add-ons", disabled: atMaxGroups },
        { id: "choose_one", label: "Choices", disabled: atMaxGroups },
      ].forEach((preset) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-ghost btn-sm";
        btn.textContent = "+ " + preset.label;
        btn.disabled = preset.disabled || optEditorState.saving;
        btn.addEventListener("click", () => addPresetGroup(preset.id));
        chooser.appendChild(btn);
      });

      const reuseToggleBtn = document.createElement("button");
      reuseToggleBtn.type = "button";
      reuseToggleBtn.className = "opt-editor-reuse-toggle";
      reuseToggleBtn.textContent = optEditorState.reusePanelOpen
        ? "Hide saved lists"
        : "Reuse a saved list";
      reuseToggleBtn.setAttribute(
        "aria-expanded",
        optEditorState.reusePanelOpen ? "true" : "false"
      );
      reuseToggleBtn.disabled = optEditorState.saving;
      chooser.appendChild(reuseToggleBtn);
      editDishOptionsBody.appendChild(chooser);

      // Collapsible "Reuse a saved list" panel (picker + Manage saved lists)
      const reusePanel = document.createElement("div");
      reusePanel.className = "opt-editor-reuse-panel";
      reusePanel.hidden = !optEditorState.reusePanelOpen;

      reuseToggleBtn.addEventListener("click", () => {
        optEditorState.reusePanelOpen = !optEditorState.reusePanelOpen;
        reusePanel.hidden = !optEditorState.reusePanelOpen;
        reuseToggleBtn.textContent = optEditorState.reusePanelOpen
          ? "Hide saved lists"
          : "Reuse a saved list";
        reuseToggleBtn.setAttribute(
          "aria-expanded",
          optEditorState.reusePanelOpen ? "true" : "false"
        );
      });

      const attachedIds = new Set(
        optEditorState.groups
          .filter((g) => g.group_id != null)
          .map((g) => String(g.group_id))
      );
      const reusableGroups = optEditorState.allGroups.filter(
        (g) => !attachedIds.has(String(g.id))
      );

      if (reusableGroups.length > 0) {
        const reuseRow = document.createElement("div");
        reuseRow.className = "opt-editor-reuse-row";

        const select = document.createElement("select");
        select.setAttribute("aria-label", "Pick a saved list");
        const placeholderOpt = document.createElement("option");
        placeholderOpt.value = "";
        placeholderOpt.textContent = "Pick a saved list…";
        select.appendChild(placeholderOpt);

        reusableGroups.forEach((g) => {
          const count = optEditorState.usedByMap.get(String(g.id)) || 0;
          const opt = document.createElement("option");
          opt.value = String(g.id);
          opt.textContent = `${String(g.name || "")} (${g.price_mode === "replace" ? "Sizes" : "Extra charge"} · used by ${count} ${count === 1 ? "dish" : "dishes"})`;
          select.appendChild(opt);
        });

        const attachBtn = document.createElement("button");
        attachBtn.type = "button";
        attachBtn.className = "btn btn-ghost btn-sm";
        attachBtn.textContent = "Add list";
        attachBtn.disabled = true;
        select.addEventListener("change", () => {
          attachBtn.disabled =
            !select.value || atMaxGroups || optEditorState.saving;
        });
        attachBtn.addEventListener("click", () => {
          if (!select.value) return;
          attachExistingGroup(select.value);
        });

        reuseRow.append(select, attachBtn);
        reusePanel.appendChild(reuseRow);
      } else {
        reusePanel.appendChild(
          makeElement(
            "p",
            "opt-editor-empty",
            "No other saved lists available to add yet."
          )
        );
      }

      const reuseFooter = document.createElement("div");
      reuseFooter.className = "opt-editor-reuse-footer";
      const manageListsBtn = document.createElement("button");
      manageListsBtn.type = "button";
      manageListsBtn.className = "opt-editor-manage-link";
      manageListsBtn.textContent = "Manage saved lists →";
      manageListsBtn.disabled = optEditorState.saving;
      manageListsBtn.addEventListener("click", openOptionLibraryModal);
      reuseFooter.appendChild(manageListsBtn);
      reusePanel.appendChild(reuseFooter);

      editDishOptionsBody.appendChild(reusePanel);

      // Lists
      if (optEditorState.groups.length === 0) {
        editDishOptionsBody.appendChild(
          makeElement(
            "div",
            "opt-editor-empty-card",
            "No lists yet. Pick Sizes, Add-ons, or Choices above to let customers customize this dish."
          )
        );
      } else {
        optEditorState.groups.forEach((group, gIdx) => {
          const uiKind =
            group.uiKind ||
            deriveGroupUiKind(group.price_mode, group.min_select, group.max_select);
          group.uiKind = uiKind;

          const groupEl = document.createElement("div");
          groupEl.className = "opt-editor-group";
          groupEl.setAttribute("data-opt-group-id", group.clientId);

          const head = document.createElement("div");
          head.className = "opt-editor-group-head";

          const badgeWrap = document.createElement("div");
          badgeWrap.style.display = "flex";
          badgeWrap.style.alignItems = "center";
          badgeWrap.style.gap = "8px";

          const modeBadge = makeElement(
            "span",
            getGroupTypeBadgeClass(group),
            getGroupTypeLabel(group)
          );
          const titleSpan = makeElement(
            "strong",
            "",
            group.name.trim() || "Untitled list"
          );
          badgeWrap.append(modeBadge, titleSpan);

          const removeGroupBtn = document.createElement("button");
          removeGroupBtn.type = "button";
          removeGroupBtn.className = "btn btn-ghost btn-sm";
          removeGroupBtn.textContent = group.isNew ? "Remove" : "Remove from dish";
          removeGroupBtn.disabled = optEditorState.saving;
          removeGroupBtn.addEventListener("click", () => {
            if (!group.isNew && !group.isNewAttachment && group.group_id != null) {
              const ok = window.confirm(
                `Remove "${group.name.trim() || "this list"}" from this dish? Its dish-specific prices will stop applying.`
              );
              if (!ok) return;
              optEditorState.detachedGroupIds.push(group.group_id);
            }
            optEditorState.groups.splice(gIdx, 1);
            updateOptionsSummaryEl();
            renderDishOptionsEditor();
          });

          head.append(badgeWrap, removeGroupBtn);
          groupEl.appendChild(head);

          // Shared warning: N excludes the current dish
          const otherDishCount = !group.isNew
            ? Math.max(0, group.usedByCount - 1)
            : 0;
          if (otherDishCount > 0) {
            const sharedNotice = makeElement(
              "div",
              "opt-editor-shared-notice",
              `Also used by ${otherDishCount} ${otherDishCount === 1 ? "dish" : "dishes"}. Changes apply to all of them.`
            );
            groupEl.appendChild(sharedNotice);
          }

          // List name & customer-facing title
          const fields = document.createElement("div");
          fields.className = "opt-editor-group-fields";

          const nameField = document.createElement("div");
          nameField.className = "field";
          const nameLbl = document.createElement("label");
          nameLbl.textContent = "List name";
          const nameInput = document.createElement("input");
          nameInput.type = "text";
          nameInput.maxLength = 60;
          nameInput.value = group.name;
          nameInput.placeholder =
            uiKind === "sizes"
              ? "e.g. Pizza Sizes"
              : uiKind === "addons"
              ? "e.g. Extra Toppings"
              : "e.g. Spice Level";
          nameInput.disabled = optEditorState.saving;
          nameInput.addEventListener("input", () => {
            group.name = nameInput.value;
            titleSpan.textContent = group.name.trim() || "Untitled list";
            updateOptionsValidationUI();
          });
          nameField.append(nameLbl, nameInput);

          const labelField = document.createElement("div");
          labelField.className = "field";
          const shownLbl = document.createElement("label");
          shownLbl.textContent = "Title shown to customers (optional)";
          const labelInput = document.createElement("input");
          labelInput.type = "text";
          labelInput.maxLength = 60;
          labelInput.value = group.label;
          labelInput.placeholder = "Shown instead of list name";
          labelInput.disabled = optEditorState.saving;
          labelInput.addEventListener("input", () => {
            group.label = labelInput.value;
            updateOptionsValidationUI();
          });
          labelField.append(shownLbl, labelInput);

          fields.append(nameField, labelField);
          groupEl.appendChild(fields);

          // Selection rules (replaces Price mode dropdown, Min/Max select, and Advanced toggle)
          if (uiKind === "sizes") {
            groupEl.appendChild(
              makeElement(
                "div",
                "opt-editor-readonly-rule",
                "Required · Customers pick 1"
              )
            );
          } else if (uiKind === "readonly") {
            const minDisplay = Number.isFinite(Number(group.min_select))
              ? String(group.min_select)
              : "—";
            const maxDisplay = Number.isFinite(Number(group.max_select))
              ? String(group.max_select)
              : "—";
            groupEl.appendChild(
              makeElement(
                "div",
                "opt-editor-readonly-rule",
                `Current rule: pick ${minDisplay} to ${maxDisplay} (kept as is)`
              )
            );
          } else {
            const rulesRow = document.createElement("div");
            rulesRow.className = "opt-editor-rules-row";

            const reqLabel = document.createElement("label");
            reqLabel.className = "opt-editor-required-label";
            const reqCb = document.createElement("input");
            reqCb.type = "checkbox";
            reqCb.checked = Number(group.min_select) >= 1;
            reqCb.disabled = optEditorState.saving;
            const reqText = document.createElement("span");
            reqText.textContent = "Required?";
            reqLabel.append(reqCb, reqText);
            rulesRow.appendChild(reqLabel);

            let minInputRef = null;
            let moreWrap = null;
            let moreToggleBtn = null;

            if (group.price_mode !== "replace") {
              const maxWrap = document.createElement("label");
              maxWrap.className = "opt-editor-inline-num";
              const maxText = document.createElement("span");
              maxText.textContent = "Maximum they can pick";
              const maxInput = document.createElement("input");
              maxInput.type = "number";
              maxInput.min = "1";
              maxInput.step = "1";
              maxInput.inputMode = "numeric";
              maxInput.value = Number.isFinite(Number(group.max_select))
                ? String(group.max_select)
                : "";
              maxInput.disabled = optEditorState.saving;
              maxInput.addEventListener("input", () => {
                group.max_select =
                  maxInput.value === "" ? NaN : Number(maxInput.value);
                updateOptionsValidationUI();
              });
              maxWrap.append(maxText, maxInput);
              rulesRow.appendChild(maxWrap);

              moreToggleBtn = document.createElement("button");
              moreToggleBtn.type = "button";
              moreToggleBtn.className = "opt-editor-more-toggle";
              moreToggleBtn.textContent = group.showMoreRules
                ? "Hide more options"
                : "More options";
              moreToggleBtn.setAttribute(
                "aria-expanded",
                group.showMoreRules ? "true" : "false"
              );
              rulesRow.appendChild(moreToggleBtn);

              moreWrap = document.createElement("div");
              moreWrap.className = "opt-editor-more-rules";
              moreWrap.hidden = !group.showMoreRules;

              const minWrap = document.createElement("label");
              minWrap.className = "opt-editor-inline-num";
              const minText = document.createElement("span");
              minText.textContent = "Minimum they must pick";
              const minInput = document.createElement("input");
              minInput.type = "number";
              minInput.min = "0";
              minInput.step = "1";
              minInput.inputMode = "numeric";
              minInput.value = Number.isFinite(Number(group.min_select))
                ? String(group.min_select)
                : "";
              minInput.disabled = optEditorState.saving;
              minInput.addEventListener("input", () => {
                group.min_select =
                  minInput.value === "" ? NaN : Number(minInput.value);
                reqCb.checked = Number(group.min_select) >= 1;
                updateOptionsValidationUI();
              });
              minInputRef = minInput;
              minWrap.append(minText, minInput);
              moreWrap.appendChild(minWrap);

              moreToggleBtn.addEventListener("click", () => {
                group.showMoreRules = !group.showMoreRules;
                moreWrap.hidden = !group.showMoreRules;
                moreToggleBtn.textContent = group.showMoreRules
                  ? "Hide more options"
                  : "More options";
                moreToggleBtn.setAttribute(
                  "aria-expanded",
                  group.showMoreRules ? "true" : "false"
                );
              });
            }

            reqCb.addEventListener("change", () => {
              group.min_select = reqCb.checked ? 1 : 0;
              if (minInputRef) {
                minInputRef.value = String(group.min_select);
              }
              updateOptionsValidationUI();
            });

            groupEl.appendChild(rulesRow);
            if (moreWrap) {
              groupEl.appendChild(moreWrap);
            }
          }

          const groupErr = makeElement("div", "opt-editor-field-error", "");
          groupErr.setAttribute("data-opt-group-error", "");
          groupErr.hidden = true;
          groupEl.appendChild(groupErr);

          // Short price hint (replaces Price mode dropdown)
          const priceHint = makeElement(
            "p",
            "opt-editor-price-hint",
            group.price_mode === "replace"
              ? "Enter the full price of each size"
              : "Enter the extra charge"
          );
          groupEl.appendChild(priceHint);

          // Options list with column headers
          const optsList = document.createElement("div");
          optsList.className = "opt-editor-options-list";

          if (group.options.length > 0) {
            const colsHead = document.createElement("div");
            colsHead.className = "opt-editor-options-head";
            const currency = (window.CONFIG && window.CONFIG.currencySymbol) || "Rs";
            colsHead.append(
              makeElement(
                "span",
                "",
                group.price_mode === "replace" ? "Size" : "Option"
              ),
              makeElement(
                "span",
                "",
                group.price_mode === "replace"
                  ? `Price (${currency})`
                  : `Extra (${currency})`
              ),
              makeElement("span", "", "Available"),
              makeElement("span", "", "")
            );
            optsList.appendChild(colsHead);
          }

          group.options.forEach((opt, oIdx) => {
            const row = document.createElement("div");
            row.className =
              "opt-editor-option-row" + (opt.is_active ? "" : " is-inactive");
            row.setAttribute("data-opt-row-id", opt.clientId);

            const oNameInput = document.createElement("input");
            oNameInput.type = "text";
            oNameInput.maxLength = 60;
            oNameInput.placeholder =
              group.price_mode === "replace" ? "e.g. Small" : "e.g. Extra Cheese";
            oNameInput.value = opt.name;
            oNameInput.disabled = optEditorState.saving;
            oNameInput.setAttribute("aria-label", "Option name");
            oNameInput.addEventListener("input", () => {
              opt.name = oNameInput.value;
              updateOptionsValidationUI();
            });

            const oPriceInput = document.createElement("input");
            oPriceInput.type = "number";
            oPriceInput.min = group.price_mode === "replace" ? "1" : "0";
            oPriceInput.step = "1";
            oPriceInput.inputMode = "numeric";
            oPriceInput.placeholder =
              group.price_mode === "replace" ? "Full price" : "0 = free";
            oPriceInput.value = opt.priceText;
            oPriceInput.disabled = optEditorState.saving;
            oPriceInput.setAttribute("aria-label", "Option price");
            oPriceInput.addEventListener("input", () => {
              opt.priceText = oPriceInput.value;
              updateOptionsValidationUI();
            });

            const activeLabel = document.createElement("label");
            activeLabel.className = "opt-editor-active-label";
            const activeCb = document.createElement("input");
            activeCb.type = "checkbox";
            activeCb.checked = opt.is_active !== false;
            activeCb.disabled = optEditorState.saving;
            activeCb.addEventListener("change", () => {
              opt.is_active = activeCb.checked;
              row.classList.toggle("is-inactive", !opt.is_active);
              updateOptionsValidationUI();
            });
            const activeText = document.createElement("span");
            activeText.textContent = "Available";
            activeLabel.append(activeCb, activeText);

            const btns = document.createElement("div");
            btns.className = "opt-editor-row-btns";

            const upBtn = document.createElement("button");
            upBtn.type = "button";
            upBtn.className = "opt-editor-icon-btn";
            upBtn.title = "Move up";
            upBtn.setAttribute("aria-label", "Move option up");
            upBtn.textContent = "↑";
            upBtn.disabled = oIdx === 0 || optEditorState.saving;
            upBtn.addEventListener("click", () => {
              const tmp = group.options[oIdx - 1];
              group.options[oIdx - 1] = group.options[oIdx];
              group.options[oIdx] = tmp;
              renderDishOptionsEditor();
            });

            const downBtn = document.createElement("button");
            downBtn.type = "button";
            downBtn.className = "opt-editor-icon-btn";
            downBtn.title = "Move down";
            downBtn.setAttribute("aria-label", "Move option down");
            downBtn.textContent = "↓";
            downBtn.disabled =
              oIdx === group.options.length - 1 || optEditorState.saving;
            downBtn.addEventListener("click", () => {
              const tmp = group.options[oIdx + 1];
              group.options[oIdx + 1] = group.options[oIdx];
              group.options[oIdx] = tmp;
              renderDishOptionsEditor();
            });

            const remBtn = document.createElement("button");
            remBtn.type = "button";
            remBtn.className = "opt-editor-icon-btn";
            remBtn.title = opt.isNew ? "Remove option" : "Hide option";
            remBtn.setAttribute(
              "aria-label",
              opt.isNew ? "Remove option" : "Hide option"
            );
            remBtn.textContent = "✕";
            remBtn.disabled = optEditorState.saving || (!opt.isNew && !opt.is_active);
            remBtn.addEventListener("click", () => {
              if (opt.isNew) {
                group.options.splice(oIdx, 1);
                updateOptionsSummaryEl();
                renderDishOptionsEditor();
              } else {
                // Hide saved options instead of deleting them
                opt.is_active = false;
                renderDishOptionsEditor();
              }
            });

            btns.append(upBtn, downBtn, remBtn);

            const meta = document.createElement("div");
            meta.className = "opt-editor-option-meta";
            const missingBadge = makeElement(
              "span",
              "opt-editor-missing-price",
              "Missing price"
            );
            missingBadge.setAttribute("data-opt-missing-price", "");
            missingBadge.hidden = String(opt.priceText ?? "").trim() !== "";
            const rowErr = makeElement("span", "opt-editor-field-error", "");
            rowErr.setAttribute("data-opt-row-error", "");
            rowErr.hidden = true;
            meta.append(missingBadge, rowErr);

            if (group.price_mode === "add" && !group.isNew) {
              const ovWrap = document.createElement("div");
              ovWrap.className = "opt-editor-item-override";
              const defLabel = document.createElement("span");
              const defVal = String(opt.priceText ?? "").trim();
              defLabel.textContent =
                defVal !== ""
                  ? `Default: ${formatOrderMoney(Number(defVal))}`
                  : "Default: none";
              const thisItemLbl = document.createElement("label");
              thisItemLbl.textContent = "This dish only:";
              const itemPriceInput = document.createElement("input");
              itemPriceInput.type = "number";
              itemPriceInput.min = "0";
              itemPriceInput.step = "1";
              itemPriceInput.inputMode = "numeric";
              itemPriceInput.placeholder = defVal !== "" ? defVal : "Default";
              itemPriceInput.value = opt.itemPriceText || "";
              itemPriceInput.disabled = optEditorState.saving;
              itemPriceInput.addEventListener("input", () => {
                opt.itemPriceText = itemPriceInput.value;
                updateOptionsValidationUI();
              });
              const resetBtn = document.createElement("button");
              resetBtn.type = "button";
              resetBtn.className = "opt-editor-reset-btn";
              resetBtn.textContent = "Use default";
              resetBtn.disabled = optEditorState.saving;
              resetBtn.addEventListener("click", () => {
                opt.itemPriceText = "";
                itemPriceInput.value = "";
                updateOptionsValidationUI();
              });
              ovWrap.append(defLabel, thisItemLbl, itemPriceInput, resetBtn);
              meta.appendChild(ovWrap);
            }

            row.append(oNameInput, oPriceInput, activeLabel, btns, meta);
            optsList.appendChild(row);
          });

          groupEl.appendChild(optsList);

          const addOptBtn = document.createElement("button");
          addOptBtn.type = "button";
          addOptBtn.className = "btn btn-ghost btn-sm";
          addOptBtn.style.alignSelf = "flex-start";
          addOptBtn.textContent =
            uiKind === "sizes"
              ? "+ Add size"
              : uiKind === "addons"
              ? "+ Add add-on"
              : "+ Add choice";
          addOptBtn.disabled =
            group.options.length >= OPT_MAX_OPTIONS_PER_GROUP || optEditorState.saving;
          addOptBtn.addEventListener("click", () => {
            group.options.push({
              clientId: nextOptClientId(),
              id: null,
              isNew: true,
              name: "",
              priceText: "",
              default_price: null,
              override_id: null,
              is_active: true,
              sort_order: group.options.length,
            });
            updateOptionsSummaryEl();
            renderDishOptionsEditor();
          });
          groupEl.appendChild(addOptBtn);

          editDishOptionsBody.appendChild(groupEl);
        });
      }

      // Save bar
      const actions = document.createElement("div");
      actions.className = "opt-editor-actions";

      const helperText = makeElement(
        "span",
        "text-muted",
        "Saved options are hidden instead of deleted."
      );

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "btn btn-primary btn-sm";
      saveBtn.setAttribute("data-opt-save", "");
      saveBtn.textContent = optEditorState.saving ? "Saving options…" : "Save Options";
      saveBtn.addEventListener("click", saveDishOptions);

      actions.append(helperText, saveBtn);
      editDishOptionsBody.appendChild(actions);

      updateOptionsValidationUI();
    }

    async function saveDishOptions() {
      const validation = validateDishOptionsState();
      if (!validation.valid || optEditorState.saving || optEditorState.itemId == null) {
        updateOptionsValidationUI();
        return;
      }

      const db = getSupabaseClient();
      if (!db) {
        optEditorState.saveError =
          "Could not save options right now. Please try again.";
        renderDishOptionsEditor();
        return;
      }

      const itemId = optEditorState.itemId;

      // Confirm if editing any shared group's name, options, or default prices
      const sharedEdited = optEditorState.groups.filter((group) => {
        if (group.isNew || !(group.usedByCount > 1)) return false;
        const nameChanged = String(group.name || "").trim() !== group.origName;
        const optsChanged = group.options.some((opt) => {
          if (opt.isNew) return true;
          if (String(opt.name || "").trim() !== opt.origName) return true;
          if ((opt.is_active !== false) !== opt.origActive) return true;
          if (
            group.price_mode === "add" &&
            String(opt.priceText ?? "").trim() !== opt.origDefaultPriceText
          ) {
            return true;
          }
          return false;
        });
        return nameChanged || optsChanged;
      });
      if (sharedEdited.length > 0) {
        const names = sharedEdited
          .map((g) => {
            const others = Math.max(0, g.usedByCount - 1);
            return `"${g.name.trim()}" (also used by ${others} ${others === 1 ? "dish" : "dishes"})`;
          })
          .join(", ");
        const ok = window.confirm(
          `You are changing shared list(s): ${names}. Changes apply to all of them. Continue?`
        );
        if (!ok) return;
      }

      optEditorState.saving = true;
      optEditorState.saveError = "";
      renderDishOptionsEditor();

      try {
        // Detach any removed existing groups
        for (const detachedId of optEditorState.detachedGroupIds) {
          const { error: detachErr } = await db
            .from("menu_item_option_groups")
            .delete()
            .eq("menu_item_id", itemId)
            .eq("group_id", detachedId);
          if (detachErr) throw detachErr;
        }
        optEditorState.detachedGroupIds = [];

        // Save one group at a time
        for (let gIdx = 0; gIdx < optEditorState.groups.length; gIdx++) {
          const group = optEditorState.groups[gIdx];
          const gName = String(group.name || "").trim();
          const gLabel = String(group.label || "").trim() || null;
          const mode = group.price_mode === "replace" ? "replace" : "add";
          const minSel = mode === "replace" ? 1 : Number(group.min_select);
          const maxSel = mode === "replace" ? 1 : Number(group.max_select);

          if (group.isNew || group.group_id == null) {
            const { data: createdGroup, error: createGroupErr } = await db
              .from("option_groups")
              .insert({ name: gName, price_mode: mode })
              .select("id")
              .single();
            if (createGroupErr) throw createGroupErr;

            group.group_id = createdGroup.id;
            group.isNew = false;
            group.origName = gName;
            group.isNewAttachment = true;

            const { error: attachErr } = await db
              .from("menu_item_option_groups")
              .insert({
                menu_item_id: itemId,
                group_id: group.group_id,
                sort_order: gIdx,
                min_select: minSel,
                max_select: maxSel,
                label: gLabel,
              });
            if (attachErr) throw attachErr;
            group.isNewAttachment = false;
          } else {
            if (gName !== group.origName) {
              const { error: updGroupErr } = await db
                .from("option_groups")
                .update({ name: gName })
                .eq("id", group.group_id);
              if (updGroupErr) throw updGroupErr;
              group.origName = gName;
            }

            if (group.isNewAttachment) {
              const { error: attInsErr } = await db
                .from("menu_item_option_groups")
                .insert({
                  menu_item_id: itemId,
                  group_id: group.group_id,
                  sort_order: gIdx,
                  min_select: minSel,
                  max_select: maxSel,
                  label: gLabel,
                });
              if (attInsErr) throw attInsErr;
              group.isNewAttachment = false;
            } else {
              const { error: updAttachErr } = await db
                .from("menu_item_option_groups")
                .update({
                  sort_order: gIdx,
                  min_select: minSel,
                  max_select: maxSel,
                  label: gLabel,
                })
                .eq("menu_item_id", itemId)
                .eq("group_id", group.group_id);
              if (updAttachErr) throw updAttachErr;
            }
          }

          const optMetaList = group.options.map((opt, oIdx) => {
            const parsedPrice = parseWholePrice(opt.priceText);
            return {
              opt,
              oIdx,
              oName: String(opt.name || "").trim(),
              priceVal: parsedPrice.value,
              isActive: opt.is_active !== false,
              wasNew: opt.isNew || opt.id == null,
            };
          });

          const optResults = await Promise.allSettled(
            optMetaList.map(async ({ opt, oIdx, oName, priceVal, isActive, wasNew }) => {
              if (wasNew) {
                const defaultPrice = mode === "add" ? priceVal : null;
                const { data: createdOpt, error: createOptErr } = await db
                  .from("options")
                  .insert({
                    group_id: group.group_id,
                    name: oName,
                    default_price: defaultPrice,
                    sort_order: oIdx,
                    is_active: isActive,
                  })
                  .select("id")
                  .single();
                if (createOptErr) throw createOptErr;

                opt.id = createdOpt.id;
                opt.isNew = false;
                opt.default_price = defaultPrice;
              } else {
                const updatePayload = {
                  name: oName,
                  sort_order: oIdx,
                  is_active: isActive,
                };
                if (mode === "add") {
                  updatePayload.default_price = priceVal;
                }
                const { error: updOptErr } = await db
                  .from("options")
                  .update(updatePayload)
                  .eq("id", opt.id);
                if (updOptErr) throw updOptErr;
              }
            })
          );

          const overrideUpserts = [];
          const overrideDeleteIds = [];

          for (let i = 0; i < optMetaList.length; i++) {
            if (optResults[i].status !== "fulfilled") continue;
            const { opt, priceVal, wasNew } = optMetaList[i];
            if (mode === "replace") {
              if (priceVal === null || priceVal === undefined) {
                overrideDeleteIds.push(opt.id);
              } else {
                overrideUpserts.push({
                  option_id: opt.id,
                  menu_item_id: itemId,
                  branch_id: null,
                  price: priceVal,
                });
              }
            } else if (!wasNew) {
              const rawItemPrice = String(opt.itemPriceText ?? "").trim();
              const parsedItem = parseWholePrice(rawItemPrice);
              const nextOverridePrice =
                rawItemPrice === "" ||
                !parsedItem.valid ||
                parsedItem.value === priceVal
                  ? null
                  : parsedItem.value;
              if (nextOverridePrice === null || nextOverridePrice === undefined) {
                overrideDeleteIds.push(opt.id);
              } else {
                overrideUpserts.push({
                  option_id: opt.id,
                  menu_item_id: itemId,
                  branch_id: null,
                  price: nextOverridePrice,
                });
              }
            }
          }

          if (overrideUpserts.length > 0) {
            const { error: upsertOvErr } = await db
              .from("option_price_overrides")
              .upsert(overrideUpserts, {
                onConflict: "option_id,menu_item_id,branch_id",
              });
            if (upsertOvErr) throw upsertOvErr;
          }

          if (overrideDeleteIds.length > 0) {
            const { error: deleteOvErr } = await db
              .from("option_price_overrides")
              .delete()
              .eq("menu_item_id", itemId)
              .is("branch_id", null)
              .in("option_id", overrideDeleteIds);
            if (deleteOvErr) throw deleteOvErr;
          }

          const failedOpt = optResults.find((res) => res.status === "rejected");
          if (failedOpt) throw failedOpt.reason;
        }

        showToast("Options saved.", "success");
        optEditorState.saving = false;
        await loadDishOptionsForEditor(itemId);
      } catch (err) {
        console.error("Could not save item options:", err);
        optEditorState.saveError =
          "Could not save options right now. Please try again.";
        optEditorState.saving = false;
        renderDishOptionsEditor();
      }
    }

    if (editDishOptionsSection) {
      editDishOptionsSection.addEventListener("toggle", () => {
        if (
          editDishOptionsSection.open &&
          !optEditorState.loaded &&
          !optEditorState.loading &&
          optEditorState.itemId != null
        ) {
          loadDishOptionsForEditor(optEditorState.itemId);
        }
      });
    }

    if (editDishForm) {
      editDishForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        if (!activeEditDishItem) return;
        setEditDishError("");

        const name = editDishNameInput ? editDishNameInput.value.trim() : "";
        const priceText = editDishPriceInput ? editDishPriceInput.value.trim() : "";
        const description = editDishDescInput ? editDishDescInput.value.trim() : "";
        const imageUrl = editDishImageInput ? editDishImageInput.value.trim() : "";

        if (!name) {
          setEditDishError("Dish name cannot be empty.");
          if (editDishNameInput) editDishNameInput.focus();
          return;
        }

        const price = Number(priceText);
        if (priceText === "" || !Number.isInteger(price) || price < 0) {
          setEditDishError("Price must be a whole number of 0 or more.");
          if (editDishPriceInput) editDishPriceInput.focus();
          return;
        }

        const db = getSupabaseClient();
        if (!db) {
          setEditDishError("Database client is not available.");
          return;
        }

        if (editDishSaveBtn) {
          editDishSaveBtn.disabled = true;
          editDishSaveBtn.textContent = "Saving…";
        }

        try {
          const { error } = await db
            .from("menu_items")
            .update({
              name: name,
              price: price,
              description: description || null,
              image_url: imageUrl || null,
            })
            .eq("id", activeEditDishItem.id);

          if (error) throw error;

          activeEditDishItem.name = name;
          activeEditDishItem.price = price;
          activeEditDishItem.description = description || null;
          activeEditDishItem.image_url = imageUrl || null;

          closeAdminModal("edit-dish-modal");
          showToast("Dish updated.", "success");
          renderMenuManager();
        } catch (err) {
          console.error("Could not update dish:", err);
          setEditDishError(err.message || "Could not save dish changes.");
        } finally {
          if (editDishSaveBtn) {
            editDishSaveBtn.disabled = false;
            editDishSaveBtn.textContent = "Save Changes";
          }
        }
      });
    }

    if (editDishDeleteBtn) {
      editDishDeleteBtn.addEventListener("click", async function () {
        if (!activeEditDishItem || isDeletingDish) return;
        if (currentUserRole !== "admin") return;

        setEditDishDeleteError("");
        const targetItem = activeEditDishItem;
        const dishName = String(targetItem.name || "this dish").trim() || "this dish";

        const confirmed = window.confirm(
          `Delete ${dishName}? This can't be undone. To hide it temporarily, turn off Available instead.`
        );
        if (!confirmed) return;

        const db = getSupabaseClient();
        if (!db) {
          setEditDishDeleteError("Database client is not available.");
          return;
        }

        isDeletingDish = true;
        editDishDeleteBtn.disabled = true;
        editDishDeleteBtn.textContent = "Deleting…";
        if (editDishSaveBtn) editDishSaveBtn.disabled = true;

        try {
          const { data, error } = await db
            .from("menu_items")
            .delete()
            .eq("id", targetItem.id)
            .select("id");

          if (error) {
            if (String(error.code) === "23503") {
              setEditDishDeleteError(
                "This dish is used in an option list, so it can't be deleted. Remove that option link or turn off Available."
              );
              return;
            }
            throw error;
          }

          if (!Array.isArray(data) || data.length === 0) {
            setEditDishDeleteError(
              "Could not delete this dish. It may have already been removed or you don't have permission."
            );
            return;
          }

          activeEditDishItem = null;
          closeAdminModal("edit-dish-modal");
          showToast("Dish deleted.", "success");
          await loadMenuManager(true);
          isOverviewLoaded = false;
          loadAdminOverview();
        } catch (err) {
          console.error("Could not delete dish:", err);
          setEditDishDeleteError(
            err && err.message ? err.message : "Could not delete this dish. Please try again."
          );
        } finally {
          isDeletingDish = false;
          editDishDeleteBtn.disabled = false;
          editDishDeleteBtn.textContent = "Delete dish";
          if (editDishSaveBtn) editDishSaveBtn.disabled = false;
        }
      });
    }

    function buildMenuItemEditor(item) {
      const card = document.createElement("article");
      const isAvailable = item.is_available !== false;
      card.className = "menu-item-row" + (isAvailable ? "" : " menu-item-row--sold-out");
      card.setAttribute("data-item-id", String(item.id));

      const categoryName = getMenuCategoryName(item.category_id);
      const nameValue = escapeHTML(item.name || "");
      const descText = String(item.description || "").trim();
      const imageUrl = String(item.image_url || "").trim();
      const priceText = escapeHTML(formatOrderMoney(item.price || 0));

      const safeImageUrl = safeUrl(imageUrl);
      const thumbSrc = safeImageUrl
        ? typeof imgUrl === "function"
          ? imgUrl(safeImageUrl, 96)
          : safeImageUrl
        : "";
      const thumbHtml = thumbSrc
        ? `<img class="menu-item-thumb" src="${escapeHTML(thumbSrc)}" alt="${nameValue}" width="44" height="44" loading="lazy" decoding="async" onerror="this.style.display='none'" />`
        : `<div class="menu-item-thumb menu-item-thumb--placeholder" aria-hidden="true">🍲</div>`;

      card.innerHTML = `
        <div class="menu-item-main">
          ${thumbHtml}
          <div class="menu-item-info">
            <div class="menu-item-meta">
              <span class="menu-item-id">#${escapeHTML(item.id)}</span>
              <span class="menu-item-category">${escapeHTML(categoryName)}</span>
            </div>
            <div class="menu-item-name">${nameValue}</div>
            ${descText ? `<div class="menu-item-desc">${escapeHTML(descText)}</div>` : ""}
          </div>
        </div>
        <div class="menu-item-actions">
          <div class="menu-item-price">${priceText}</div>
          <div class="availability-control">
            <span class="availability-label${isAvailable ? "" : " is-sold-out"}">${
              isAvailable ? "Available" : "Sold Out"
            }</span>
            <label class="switch" title="Toggle availability">
              <input
                type="checkbox"
                class="availability-toggle"
                role="switch"
                aria-label="Availability for ${nameValue}"
                ${isAvailable ? "checked" : ""}
              />
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </label>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-edit-item>Edit</button>
        </div>
      `;

      // Instant availability toggle — writes to Supabase immediately
      const availabilityToggle = card.querySelector(".availability-toggle");
      const availabilityLabel = card.querySelector(".availability-label");

      if (availabilityToggle) {
        availabilityToggle.addEventListener("change", async function () {
          const nextValue = availabilityToggle.checked;
          const db = getSupabaseClient();

          if (!db) {
            availabilityToggle.checked = !nextValue;
            showToast("Database client is not available.", "error");
            return;
          }

          availabilityToggle.disabled = true;

          try {
            const { error } = await db
              .from("menu_items")
              .update({ is_available: nextValue })
              .eq("id", item.id);

            if (error) throw error;

            item.is_available = nextValue;
            card.classList.toggle("menu-item-row--sold-out", !nextValue);
            if (availabilityLabel) {
              availabilityLabel.textContent = nextValue ? "Available" : "Sold Out";
              availabilityLabel.classList.toggle("is-sold-out", !nextValue);
            }
            showToast(
              nextValue ? "Dish marked as available." : "Dish marked as sold out.",
              "success"
            );
          } catch (err) {
            console.error("Could not update availability:", err);
            availabilityToggle.checked = !nextValue;
            showToast(err.message || "Could not update availability.", "error");
          } finally {
            availabilityToggle.disabled = false;
          }
        });
      }

      const editBtn = card.querySelector("[data-edit-item]");
      if (editBtn) {
        editBtn.addEventListener("click", function () {
          openEditDishModal(item);
        });
      }

      return card;
    }

    function getSelectedMenuBranch() {
      if (!menuManagerBranchId) return null;
      return branchById.get(String(menuManagerBranchId)) || null;
    }

    function updateMenuModeUI() {
      const showModeBar =
        adminBranchMode === "multi" || currentUserRole === "branch_manager";

      if (!showModeBar) {
        menuManagerMode = "master";
        if (menuModeBar) menuModeBar.hidden = true;
        if (addDishCard) addDishCard.hidden = false;
        if (openAddDishModalBtn) openAddDishModalBtn.hidden = currentUserRole !== "admin";
        return;
      }

      if (currentUserRole === "branch_manager") {
        if (menuManagerMode !== "options") {
          menuManagerMode = "branch";
        }
        menuManagerBranchId = assignedBranchId;
      } else if (!menuManagerBranchId && adminBranches.length > 0) {
        menuManagerBranchId = adminBranches[0].id;
      }

      const selectedBranch = getSelectedMenuBranch();
      const branchLabel = selectedBranch
        ? "Branch: " + String(selectedBranch.name || "").trim()
        : "Branch";

      if (menuModeBar) menuModeBar.hidden = false;

      if (menuModeMasterBtn) {
        menuModeMasterBtn.hidden = currentUserRole !== "admin";
        menuModeMasterBtn.classList.toggle("is-active", menuManagerMode === "master");
      }

      if (menuModeBranchBtn) {
        menuModeBranchBtn.textContent = branchLabel;
        menuModeBranchBtn.classList.toggle("is-active", menuManagerMode === "branch");
      }

      if (menuModeOptionsBtn) {
        menuModeOptionsBtn.classList.toggle("is-active", menuManagerMode === "options");
      }
      updateOptionAvailSoldOutBadge();

      if (menuBranchSelectWrap && menuBranchSelect) {
        const showSelect =
          currentUserRole === "admin" &&
          (menuManagerMode === "branch" || menuManagerMode === "options") &&
          adminBranches.length > 0;
        menuBranchSelectWrap.hidden = !showSelect;

        if (currentUserRole === "admin") {
          menuBranchSelect.textContent = "";
          adminBranches.forEach(function (b) {
            const opt = document.createElement("option");
            opt.value = String(b.id);
            const name = String(b.name || "").trim();
            const city = String(b.city || "").trim();
            opt.textContent = city ? `${name} (${city})` : name;
            menuBranchSelect.appendChild(opt);
          });
          if (menuManagerBranchId != null) {
            menuBranchSelect.value = String(menuManagerBranchId);
          }
        }
      }

      if (addDishCard) {
        addDishCard.hidden =
          currentUserRole !== "admin" || menuManagerMode !== "master";
      }
      if (openAddDishModalBtn) {
        openAddDishModalBtn.hidden =
          currentUserRole !== "admin" || menuManagerMode !== "master";
      }
    }

    function buildBranchMenuItemEditor(item, override) {
      const card = document.createElement("article");
      const masterAvailable = item.is_available !== false;
      const branchAvailable = override ? override.is_available !== false : true;
      const effectiveAvailable = masterAvailable && branchAvailable;
      card.className = "menu-item-row" + (effectiveAvailable ? "" : " menu-item-row--sold-out");
      card.setAttribute("data-item-id", String(item.id));

      const priceOverride =
        override && override.price_override != null ? override.price_override : null;
      const effectivePrice = priceOverride != null ? priceOverride : item.price;
      const categoryName = getMenuCategoryName(item.category_id);

      const masterAvailText = masterAvailable ? "Master: Available" : "Sold out everywhere (master)";
      const availLabelText = !masterAvailable
        ? "Sold out everywhere"
        : branchAvailable
        ? "Available"
        : "Unavailable";

      const sizeGroup =
        currentUserRole === "admin"
          ? branchSizeDataByItem.get(String(item.id)) || null
          : null;

      const adminPriceHtml =
        currentUserRole === "admin" && !sizeGroup
          ? `<div class="branch-price-inline">
               <input type="number" min="0" step="1" inputmode="numeric" data-field="price_override" placeholder="Rs (${escapeHTML(
                 item.price
               )})" title="Branch price override (blank = inherit master)" value="${
                 priceOverride != null ? escapeHTML(priceOverride) : ""
               }" />
               <button type="button" class="btn btn-ghost btn-sm" data-save-branch-price>Save</button>
             </div>`
          : "";

      card.innerHTML = `
        <div class="menu-item-main">
          <div class="menu-item-info">
            <div class="menu-item-meta">
              <span class="menu-item-id">#${escapeHTML(item.id)}</span>
              <span class="menu-item-category">${escapeHTML(categoryName)}</span>
            </div>
            <div class="menu-item-name">${escapeHTML(item.name || "")}</div>
            <div class="branch-meta-pills">
              <span>Master: <strong>${escapeHTML(formatOrderMoney(item.price))}</strong></span>
              <span>Effective: <strong data-effective-price>${escapeHTML(
                formatOrderMoney(effectivePrice)
              )}</strong></span>
              <span>${escapeHTML(masterAvailText)}</span>
            </div>
          </div>
        </div>
        <div class="menu-item-actions">
          ${adminPriceHtml}
          <div class="availability-control">
            <span class="availability-label${effectiveAvailable ? "" : " is-sold-out"}">${escapeHTML(
              availLabelText
            )}</span>
            <label class="switch" title="Toggle branch availability">
              <input
                type="checkbox"
                class="availability-toggle"
                role="switch"
                aria-label="Branch availability for ${escapeHTML(item.name || "")}"
                ${branchAvailable ? "checked" : ""}
                ${masterAvailable ? "" : "disabled"}
              />
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </label>
          </div>
        </div>
      `;

      if (sizeGroup && currentUserRole === "admin") {
        const metaWrap = card.querySelector(".branch-meta-pills");
        if (metaWrap) {
          metaWrap.textContent = "";
          const noteSpan = document.createElement("span");
          noteSpan.textContent = "Sized item — set branch prices per size:";
          metaWrap.appendChild(noteSpan);
        }

        const infoWrap = card.querySelector(".menu-item-info");
        if (infoWrap) {
          const sizesWrap = document.createElement("div");
          sizesWrap.className = "branch-size-prices";

          sizeGroup.options.forEach((sz) => {
            const row = document.createElement("div");
            row.className = "branch-size-price-row";

            const label = document.createElement("span");
            label.className = "branch-size-price-label";
            label.textContent = String(sz.name || "");

            const input = document.createElement("input");
            input.type = "number";
            input.min = "1";
            input.step = "1";
            input.inputMode = "numeric";
            input.placeholder =
              sz.itemPrice != null ? String(sz.itemPrice) : "—";
            input.title =
              sz.itemPrice != null
                ? `Item price: ${formatOrderMoney(sz.itemPrice)} (blank = inherit)`
                : "Branch size price (blank = inherit item price)";
            input.value =
              sz.branchPrice != null ? String(sz.branchPrice) : "";
            input.setAttribute("aria-label", `Branch price for ${sz.name}`);

            const saveBtn = document.createElement("button");
            saveBtn.type = "button";
            saveBtn.className = "btn btn-ghost btn-sm";
            saveBtn.textContent = "Save";
            saveBtn.addEventListener("click", async function () {
              const rawText = input.value.trim();
              let nextPrice = null;
              if (rawText !== "") {
                if (!/^\d+$/.test(rawText)) {
                  showToast("Size price must be a whole number of 1 or more, or blank.", "error");
                  input.focus();
                  return;
                }
                const parsed = Number(rawText);
                if (!Number.isInteger(parsed) || parsed < 1 || parsed > OPT_MAX_PRICE) {
                  showToast("Size price must be between 1 and 1,000,000, or blank.", "error");
                  input.focus();
                  return;
                }
                nextPrice = parsed;
              }

              const db = getSupabaseClient();
              if (!db || !menuManagerBranchId) {
                showToast("Database client or branch is not available.", "error");
                return;
              }

              saveBtn.disabled = true;
              saveBtn.textContent = "Saving…";
              try {
                await saveOptionPriceOverride(
                  db,
                  sz.id,
                  item.id,
                  Number(menuManagerBranchId),
                  nextPrice
                );
                sz.branchPrice = nextPrice;
                showToast("Branch size price saved.", "success");
              } catch (err) {
                console.error("Could not save branch size price:", err);
                showToast("Could not save branch size price.", "error");
              } finally {
                saveBtn.disabled = false;
                saveBtn.textContent = "Save";
              }
            });

            row.append(label, input, saveBtn);
            sizesWrap.appendChild(row);
          });

          infoWrap.appendChild(sizesWrap);
        }
      }

      const availabilityToggle = card.querySelector(".availability-toggle");
      const availabilityLabel = card.querySelector(".availability-label");

      if (availabilityToggle && masterAvailable) {
        availabilityToggle.addEventListener("change", async function () {
          const nextValue = availabilityToggle.checked;
          const db = getSupabaseClient();
          if (!db || !menuManagerBranchId) {
            availabilityToggle.checked = !nextValue;
            showToast("Database client or branch is not available.", "error");
            return;
          }

          availabilityToggle.disabled = true;
          try {
            const { error } = await db
              .from("branch_menu_items")
              .upsert(
                {
                  branch_id: Number(menuManagerBranchId),
                  menu_item_id: item.id,
                  is_available: nextValue,
                },
                { onConflict: "branch_id,menu_item_id" }
              );

            if (error) throw error;

            const existing = branchMenuOverrides.get(String(item.id)) || {
              branch_id: Number(menuManagerBranchId),
              menu_item_id: item.id,
              price_override: null,
            };
            existing.is_available = nextValue;
            branchMenuOverrides.set(String(item.id), existing);

            if (availabilityLabel) {
              availabilityLabel.textContent = nextValue
                ? "Available at branch"
                : "Unavailable at branch";
              availabilityLabel.classList.toggle("is-sold-out", !nextValue);
            }
            showToast(
              nextValue ? "Item enabled for this branch." : "Item marked unavailable at this branch.",
              "success"
            );
          } catch (err) {
            console.error("Could not update branch availability:", err);
            availabilityToggle.checked = !nextValue;
            showToast(err.message || "Could not update branch availability.", "error");
          } finally {
            availabilityToggle.disabled = false;
          }
        });
      }

      const savePriceBtn = card.querySelector("[data-save-branch-price]");
      if (savePriceBtn && currentUserRole === "admin") {
        savePriceBtn.addEventListener("click", async function () {
          const priceInput = card.querySelector('[data-field="price_override"]');
          const rawText = priceInput ? priceInput.value.trim() : "";

          let nextOverride = null;
          if (rawText !== "") {
            const parsed = Number(rawText);
            if (!Number.isInteger(parsed) || parsed < 0) {
              showToast("Branch price must be a whole number of 0 or more, or blank.", "error");
              if (priceInput) priceInput.focus();
              return;
            }
            nextOverride = parsed;
          }

          const db = getSupabaseClient();
          if (!db || !menuManagerBranchId) {
            showToast("Database client or branch is not available.", "error");
            return;
          }

          const currentOverride = branchMenuOverrides.get(String(item.id));
          const currentBranchAvail = currentOverride
            ? currentOverride.is_available !== false
            : true;

          savePriceBtn.disabled = true;
          savePriceBtn.textContent = "Saving…";

          try {
            const { error } = await db
              .from("branch_menu_items")
              .upsert(
                {
                  branch_id: Number(menuManagerBranchId),
                  menu_item_id: item.id,
                  is_available: currentBranchAvail,
                  price_override: nextOverride,
                },
                { onConflict: "branch_id,menu_item_id" }
              );

            if (error) throw error;

            branchMenuOverrides.set(String(item.id), {
              branch_id: Number(menuManagerBranchId),
              menu_item_id: item.id,
              is_available: currentBranchAvail,
              price_override: nextOverride,
            });

            const effectiveEl = card.querySelector("[data-effective-price]");
            if (effectiveEl) {
              effectiveEl.textContent = formatOrderMoney(
                nextOverride != null ? nextOverride : item.price
              );
            }

            showToast("Branch price saved.", "success");
          } catch (err) {
            console.error("Could not save branch price:", err);
            showToast(err.message || "Could not save branch price.", "error");
          } finally {
            savePriceBtn.disabled = false;
            savePriceBtn.textContent = "Save Price";
          }
        });
      }

      return card;
    }

    async function loadBranchOverridesForMenu() {
      branchMenuOverrides = new Map();
      branchSizeDataByItem = new Map();
      const db = getSupabaseClient();
      if (!db || !menuManagerBranchId) return;

      const branchIdNum = Number(menuManagerBranchId);
      const branchItemsQuery = db
        .from("branch_menu_items")
        .select("menu_item_id, is_available, price_override")
        .eq("branch_id", branchIdNum);

      if (currentUserRole !== "admin") {
        const { data, error } = await branchItemsQuery;
        if (error) throw error;
        (Array.isArray(data) ? data : []).forEach(function (row) {
          branchMenuOverrides.set(String(row.menu_item_id), row);
        });
        return;
      }

      const [branchRes, attRes, grpRes, optsRes] = await Promise.all([
        branchItemsQuery,
        db
          .from("menu_item_option_groups")
          .select("menu_item_id, group_id"),
        db
          .from("option_groups")
          .select("id, name, price_mode")
          .eq("price_mode", "replace"),
        db
          .from("options")
          .select("id, group_id, name, sort_order, is_active")
          .order("sort_order", { ascending: true })
          .order("id", { ascending: true }),
      ]);

      if (branchRes.error) throw branchRes.error;
      (Array.isArray(branchRes.data) ? branchRes.data : []).forEach(function (row) {
        branchMenuOverrides.set(String(row.menu_item_id), row);
      });

      try {
        if (attRes.error || grpRes.error) {
          console.error(
            "Could not load replace groups for branch editor:",
            attRes.error || grpRes.error
          );
          return;
        }

        const replaceGroupMap = new Map();
        (grpRes.data || []).forEach((g) => replaceGroupMap.set(String(g.id), g));
        if (replaceGroupMap.size === 0) return;

        const replaceAttachments = (attRes.data || []).filter((a) =>
          replaceGroupMap.has(String(a.group_id))
        );
        if (replaceAttachments.length === 0) return;

        const replaceGroupIds = new Set(
          replaceAttachments.map((a) => String(a.group_id))
        );
        if (optsRes.error) {
          console.error("Could not load size options for branch editor:", optsRes.error);
          return;
        }

        const activeOptsByGroup = new Map();
        const optIds = [];
        (optsRes.data || []).forEach((o) => {
          if (o.is_active === false) return;
          const k = String(o.group_id);
          if (!replaceGroupIds.has(k)) return;
          if (!activeOptsByGroup.has(k)) activeOptsByGroup.set(k, []);
          activeOptsByGroup.get(k).push(o);
          optIds.push(o.id);
        });

        const itemPriceMap = new Map();
        const branchPriceMap = new Map();
        if (optIds.length > 0) {
          const [itemOvRes, branchOvRes] = await Promise.all([
            db
              .from("option_price_overrides")
              .select("option_id, menu_item_id, price")
              .is("branch_id", null)
              .in("option_id", optIds),
            db
              .from("option_price_overrides")
              .select("option_id, menu_item_id, price")
              .eq("branch_id", branchIdNum)
              .in("option_id", optIds),
          ]);
          if (!itemOvRes.error && Array.isArray(itemOvRes.data)) {
            itemOvRes.data.forEach((ov) => {
              itemPriceMap.set(
                `${ov.menu_item_id}:${ov.option_id}`,
                ov.price
              );
            });
          }
          if (!branchOvRes.error && Array.isArray(branchOvRes.data)) {
            branchOvRes.data.forEach((ov) => {
              branchPriceMap.set(
                `${ov.menu_item_id}:${ov.option_id}`,
                ov.price
              );
            });
          }
        }

        replaceAttachments.forEach((att) => {
          const g = replaceGroupMap.get(String(att.group_id));
          const rawOpts = activeOptsByGroup.get(String(att.group_id)) || [];
          if (!g || rawOpts.length === 0) return;
          branchSizeDataByItem.set(String(att.menu_item_id), {
            group_id: g.id,
            group_name: g.name,
            options: rawOpts.map((o) => ({
              id: o.id,
              name: o.name,
              itemPrice:
                itemPriceMap.has(`${att.menu_item_id}:${o.id}`)
                  ? itemPriceMap.get(`${att.menu_item_id}:${o.id}`)
                  : null,
              branchPrice:
                branchPriceMap.has(`${att.menu_item_id}:${o.id}`)
                  ? branchPriceMap.get(`${att.menu_item_id}:${o.id}`)
                  : null,
            })),
          });
        });
      } catch (err) {
        console.error("Could not load branch size prices:", err);
      }
    }

    let optionAvailGroups = [];
    let optionAvailRowsByOption = new Map();
    let optionAvailLoadedBranchId = null;

    function updateOptionAvailSoldOutBadge() {
      if (!optionAvailSoldOutBadge) return;
      if (
        optionAvailLoadedBranchId == null ||
        String(optionAvailLoadedBranchId) !== String(menuManagerBranchId)
      ) {
        optionAvailSoldOutBadge.textContent = "";
        optionAvailSoldOutBadge.hidden = true;
        return;
      }
      let soldOutCount = 0;
      optionAvailGroups.forEach(function (g) {
        (g.options || []).forEach(function (o) {
          const row = optionAvailRowsByOption.get(String(o.id));
          if (row && row.is_available === false) soldOutCount += 1;
        });
      });
      if (soldOutCount > 0) {
        optionAvailSoldOutBadge.textContent = `${soldOutCount} sold out here`;
        optionAvailSoldOutBadge.hidden = false;
      } else {
        optionAvailSoldOutBadge.textContent = "";
        optionAvailSoldOutBadge.hidden = true;
      }
    }

    async function loadOptionAvailabilityForBranch() {
      optionAvailGroups = [];
      optionAvailRowsByOption = new Map();
      optionAvailLoadedBranchId = null;

      const db = getSupabaseClient();
      const branchId = menuManagerBranchId != null ? Number(menuManagerBranchId) : null;
      if (!db || !branchId) {
        updateOptionAvailSoldOutBadge();
        return;
      }

      const [groupsRes, optsRes, availRes] = await Promise.all([
        db
          .from("option_groups")
          .select("id, name")
          .order("name", { ascending: true }),
        db
          .from("options")
          .select("id, group_id, name, sort_order, is_active")
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .order("id", { ascending: true }),
        db
          .from("branch_option_availability")
          .select("id, option_id, is_available")
          .eq("branch_id", branchId)
          .is("menu_item_id", null),
      ]);

      if (groupsRes.error) throw groupsRes.error;
      if (optsRes.error) throw optsRes.error;
      if (availRes.error) throw availRes.error;

      const optsByGroup = new Map();
      (optsRes.data || []).forEach(function (o) {
        if (o.is_active === false) return;
        const k = String(o.group_id);
        if (!optsByGroup.has(k)) optsByGroup.set(k, []);
        optsByGroup.get(k).push(o);
      });

      optionAvailGroups = (groupsRes.data || [])
        .map(function (g) {
          return {
            id: g.id,
            name: String(g.name || ""),
            options: optsByGroup.get(String(g.id)) || [],
          };
        })
        .filter(function (g) {
          return g.options.length > 0;
        });

      (availRes.data || []).forEach(function (row) {
        optionAvailRowsByOption.set(String(row.option_id), row);
      });
      optionAvailLoadedBranchId = branchId;
      updateOptionAvailSoldOutBadge();
    }

    function renderOptionAvailabilityManager() {
      if (!menuManagerContainer) return;

      if (!menuManagerBranchId) {
        menuManagerContainer.appendChild(
          makeElement("p", "text-muted", "Select a branch to manage option availability.")
        );
        return;
      }

      if (optionAvailGroups.length === 0) {
        menuManagerContainer.appendChild(
          makeElement("p", "text-muted", "No active options found.")
        );
        return;
      }

      const branchId = Number(menuManagerBranchId);
      const fragment = document.createDocumentFragment();

      optionAvailGroups.forEach(function (group) {
        const card = document.createElement("section");
        card.className = "opt-avail-group";

        const head = document.createElement("div");
        head.className = "opt-avail-group-head";
        const groupTitle = document.createElement("span");
        groupTitle.textContent = String(group.name || "");
        const countMeta = document.createElement("span");
        countMeta.className = "text-muted";
        const totalOpts = group.options.length;
        countMeta.textContent = `${totalOpts} ${totalOpts === 1 ? "option" : "options"}`;
        head.append(groupTitle, countMeta);
        card.appendChild(head);

        const list = document.createElement("div");
        list.className = "opt-avail-list";

        group.options.forEach(function (opt) {
          const availRow = optionAvailRowsByOption.get(String(opt.id));
          const isAvail = availRow ? availRow.is_available !== false : true;

          const rowEl = document.createElement("div");
          rowEl.className = "opt-avail-row" + (isAvail ? "" : " is-sold-out");

          const nameSpan = document.createElement("span");
          nameSpan.className = "opt-avail-name";
          nameSpan.textContent = String(opt.name || "");

          const control = document.createElement("div");
          control.className = "availability-control";

          const labelSpan = document.createElement("span");
          labelSpan.className = "availability-label" + (isAvail ? "" : " is-sold-out");
          labelSpan.textContent = isAvail ? "Available here" : "Sold out here";

          const switchLabel = document.createElement("label");
          switchLabel.className = "switch";
          switchLabel.title = "Available here";

          const toggle = document.createElement("input");
          toggle.type = "checkbox";
          toggle.className = "availability-toggle";
          toggle.setAttribute("role", "switch");
          toggle.setAttribute("aria-label", `Available here for ${String(opt.name || "")}`);
          toggle.checked = isAvail;

          const track = document.createElement("span");
          track.className = "switch-track";
          const thumb = document.createElement("span");
          thumb.className = "switch-thumb";
          track.appendChild(thumb);
          switchLabel.append(toggle, track);
          control.append(labelSpan, switchLabel);

          toggle.addEventListener("change", async function () {
            const nextVal = toggle.checked;
            const db = getSupabaseClient();
            if (!db) {
              toggle.checked = !nextVal;
              showToast("Database client is not available.", "error");
              return;
            }

            toggle.disabled = true;
            try {
              const { data: existing, error: lookupErr } = await db
                .from("branch_option_availability")
                .select("id")
                .eq("branch_id", branchId)
                .eq("option_id", opt.id)
                .is("menu_item_id", null)
                .maybeSingle();

              if (lookupErr) throw lookupErr;

              let savedId = null;
              if (existing && existing.id != null) {
                const { error: updErr } = await db
                  .from("branch_option_availability")
                  .update({ is_available: nextVal })
                  .eq("id", existing.id);
                if (updErr) throw updErr;
                savedId = existing.id;
              } else {
                const { data: inserted, error: insErr } = await db
                  .from("branch_option_availability")
                  .insert({
                    branch_id: branchId,
                    option_id: opt.id,
                    menu_item_id: null,
                    is_available: nextVal,
                  })
                  .select("id")
                  .single();
                if (insErr) throw insErr;
                savedId = inserted ? inserted.id : null;
              }

              optionAvailRowsByOption.set(String(opt.id), {
                id: savedId,
                option_id: opt.id,
                is_available: nextVal,
              });
              rowEl.classList.toggle("is-sold-out", !nextVal);
              labelSpan.textContent = nextVal ? "Available here" : "Sold out here";
              labelSpan.classList.toggle("is-sold-out", !nextVal);
              updateOptionAvailSoldOutBadge();
              showToast(
                nextVal
                  ? "Option marked available here."
                  : "Option marked sold out here.",
                "success"
              );
            } catch (err) {
              console.error("Could not update option availability:", err);
              toggle.checked = !nextVal;
              const code = String(err && err.code ? err.code : "");
              const msg = String(err && err.message ? err.message : "").toLowerCase();
              const isPermission =
                code === "42501" ||
                msg.includes("permission") ||
                msg.includes("row-level security") ||
                msg.includes("policy");
              showToast(
                isPermission
                  ? "You do not have permission to change option availability for this branch."
                  : "Could not update option availability right now. Please try again.",
                "error"
              );
            } finally {
              toggle.disabled = false;
            }
          });

          rowEl.append(nameSpan, control);
          list.appendChild(rowEl);
        });

        card.appendChild(list);
        fragment.appendChild(card);
      });

      menuManagerContainer.appendChild(fragment);
    }

    function renderMenuManager() {
      if (!menuManagerContainer) return;

      menuManagerContainer.textContent = "";
      updateMenuModeUI();

      if (menuManagerMode === "options") {
        renderOptionAvailabilityManager();
        return;
      }

      if (menuItems.length === 0) {
        menuManagerContainer.appendChild(
          makeElement(
            "p",
            "text-muted",
            "No dishes yet. Use the form above to add your first dish."
          )
        );
        return;
      }

      const fragment = document.createDocumentFragment();
      menuItems.forEach(function (item) {
        if (menuManagerMode === "branch") {
          fragment.appendChild(
            buildBranchMenuItemEditor(item, branchMenuOverrides.get(String(item.id)))
          );
        } else {
          fragment.appendChild(buildMenuItemEditor(item));
        }
      });
      menuManagerContainer.appendChild(fragment);
    }

    async function loadMenuManager(force) {
      if (!menuManagerContainer) return;
      if (isMenuManagerLoading) return;
      if (isMenuManagerLoaded && !force) return;

      const db = getSupabaseClient();
      if (!db) {
        menuManagerContainer.textContent = "";
        menuManagerContainer.appendChild(
          makeElement("p", "text-muted", "Database client is not available.")
        );
        return;
      }

      isMenuManagerLoading = true;
      menuManagerContainer.setAttribute("aria-busy", "true");
      menuManagerContainer.textContent = "";
      menuManagerContainer.appendChild(makeElement("p", "text-muted", "Loading menu items…"));

      if (refreshMenuManagerBtn) {
        refreshMenuManagerBtn.disabled = true;
        refreshMenuManagerBtn.textContent = "Refreshing…";
      }

      try {
        const [categoriesResult, itemsResult, modeResult] = await Promise.all([
          db
            .from("categories")
            .select("id, name, sort_order")
            .order("sort_order", { ascending: true }),
          db
            .from("menu_items")
            .select("id, category_id, name, description, price, image_url, is_available")
            .order("id", { ascending: true }),
          db
            .from("settings")
            .select("value")
            .eq("key", "branch_mode")
            .maybeSingle(),
        ]);

        if (categoriesResult.error) throw categoriesResult.error;
        if (itemsResult.error) throw itemsResult.error;

        adminBranchMode =
          !modeResult.error && modeResult.data && modeResult.data.value === "multi"
            ? "multi"
            : "single";

        menuCategories = Array.isArray(categoriesResult.data) ? categoriesResult.data : [];
        menuItems = Array.isArray(itemsResult.data) ? itemsResult.data : [];

        if (currentUserRole === "branch_manager") {
          menuManagerMode = "branch";
          menuManagerBranchId = assignedBranchId;
        } else if (adminBranchMode !== "multi") {
          menuManagerMode = "master";
        } else if (!menuManagerBranchId && adminBranches.length > 0) {
          menuManagerBranchId = adminBranches[0].id;
        }

        if (menuManagerMode === "branch" && menuManagerBranchId) {
          await loadBranchOverridesForMenu();
        } else if (menuManagerMode === "options" && menuManagerBranchId) {
          await loadOptionAvailabilityForBranch();
        }

        isMenuManagerLoaded = true;

        populateDishCategorySelect();
        renderMenuManager();
        updateMenuStatCount();
      } catch (err) {
        console.error("Could not load menu manager data:", err);
        isMenuManagerLoaded = false;
        menuManagerContainer.textContent = "";
        menuManagerContainer.appendChild(
          makeElement("p", "text-muted", "Could not load menu items. Use Refresh to try again.")
        );
        showToast(err.message || "Could not load menu items.", "error");
      } finally {
        isMenuManagerLoading = false;
        menuManagerContainer.setAttribute("aria-busy", "false");
        if (refreshMenuManagerBtn) {
          refreshMenuManagerBtn.disabled = false;
          refreshMenuManagerBtn.textContent = "↻ Refresh";
        }
      }
    }

    if (menuModeMasterBtn) {
      menuModeMasterBtn.addEventListener("click", function () {
        if (currentUserRole !== "admin" || menuManagerMode === "master") return;
        menuManagerMode = "master";
        renderMenuManager();
      });
    }

    if (menuModeBranchBtn) {
      menuModeBranchBtn.addEventListener("click", async function () {
        if (menuManagerMode === "branch") return;
        menuManagerMode = "branch";
        if (currentUserRole === "branch_manager") {
          menuManagerBranchId = assignedBranchId;
        } else if (!menuManagerBranchId && adminBranches.length > 0) {
          menuManagerBranchId = adminBranches[0].id;
        }
        try {
          await loadBranchOverridesForMenu();
          renderMenuManager();
        } catch (err) {
          console.error("Could not load branch overrides:", err);
          showToast(err.message || "Could not load branch menu.", "error");
        }
      });
    }

    if (menuModeOptionsBtn) {
      menuModeOptionsBtn.addEventListener("click", async function () {
        if (menuManagerMode === "options") return;
        menuManagerMode = "options";
        if (currentUserRole === "branch_manager") {
          menuManagerBranchId = assignedBranchId;
        } else if (!menuManagerBranchId && adminBranches.length > 0) {
          menuManagerBranchId = adminBranches[0].id;
        }
        try {
          await loadOptionAvailabilityForBranch();
          renderMenuManager();
        } catch (err) {
          console.error("Could not load option availability:", err);
          showToast("Could not load option availability right now.", "error");
        }
      });
    }

    if (menuBranchSelect) {
      menuBranchSelect.addEventListener("change", async function () {
        if (currentUserRole !== "admin") return;
        menuManagerBranchId = menuBranchSelect.value ? Number(menuBranchSelect.value) : null;
        try {
          if (menuManagerMode === "options") {
            await loadOptionAvailabilityForBranch();
          } else {
            await loadBranchOverridesForMenu();
          }
          renderMenuManager();
        } catch (err) {
          console.error("Could not load branch data:", err);
          showToast(err.message || "Could not load branch menu.", "error");
        }
      });
    }

    // Add New Dish — `id` is intentionally omitted so Postgres assigns it
    async function submitAddDish(openOptionsAfter) {
      if (isAddingDish) return;
      setAddDishError("");

      const categoryId = dishCategorySelect ? dishCategorySelect.value : "";
      const name = dishNameInput ? dishNameInput.value.trim() : "";
      const priceText = dishPriceInput ? dishPriceInput.value.trim() : "";
      const description = dishDescriptionInput ? dishDescriptionInput.value.trim() : "";
      const imageUrl = dishImageUrlInput ? dishImageUrlInput.value.trim() : "";

      if (!categoryId) {
        setAddDishError("Please choose a category.");
        if (dishCategorySelect) dishCategorySelect.focus();
        return;
      }

      if (!name) {
        setAddDishError("Please enter the dish name.");
        if (dishNameInput) dishNameInput.focus();
        return;
      }

      const price = Number(priceText);
      if (priceText === "" || !Number.isInteger(price) || price < 0) {
        setAddDishError("Price must be a whole number of 0 or more.");
        if (dishPriceInput) dishPriceInput.focus();
        return;
      }

      const db = getSupabaseClient();
      if (!db) {
        setAddDishError("Database client is not available.");
        return;
      }

      const payload = {
        category_id: Number(categoryId),
        name: name,
        price: price,
        description: description || null,
        image_url: imageUrl || null,
      };

      isAddingDish = true;
      if (addDishButton) {
        addDishButton.disabled = true;
        if (!openOptionsAfter) addDishButton.textContent = "Adding…";
      }
      if (addDishOptionsButton) {
        addDishOptionsButton.disabled = true;
        if (openOptionsAfter) addDishOptionsButton.textContent = "Adding…";
      }

      try {
        const { data: createdDish, error } = await db
          .from("menu_items")
          .insert(payload)
          .select("*")
          .single();
        if (error) throw error;

        if (createdDish && !menuItems.some((m) => String(m.id) === String(createdDish.id))) {
          menuItems.push(createdDish);
        }

        if (addDishForm) addDishForm.reset();
        updateDishImagePreview(dishImagePreview, "");
        setAddDishError("");
        closeAdminModal("add-dish-modal");
        showToast("Dish added to the menu.", "success");
        await loadMenuManager(true);

        if (openOptionsAfter && createdDish) {
          const refreshedDish =
            menuItems.find((m) => String(m.id) === String(createdDish.id)) || createdDish;
          openEditDishModal(refreshedDish, { expandOptions: true });
        }
      } catch (err) {
        console.error("Could not add dish:", err);
        setAddDishError(err.message || "Could not add the dish. Please try again.");
      } finally {
        isAddingDish = false;
        if (addDishButton) {
          addDishButton.disabled = false;
          addDishButton.textContent = "Add Dish";
        }
        if (addDishOptionsButton) {
          addDishOptionsButton.disabled = false;
          addDishOptionsButton.textContent = "Add Dish & Set Options →";
        }
      }
    }

    if (addDishForm) {
      addDishForm.addEventListener("submit", function (event) {
        event.preventDefault();
        submitAddDish(false);
      });
    }

    if (addDishOptionsButton) {
      addDishOptionsButton.addEventListener("click", function () {
        submitAddDish(true);
      });
    }

    if (refreshMenuManagerBtn) {
      refreshMenuManagerBtn.addEventListener("click", function () {
        loadMenuManager(true);
      });
    }

    // ============================================================
    // Store Settings
    // ============================================================
    const acceptingOrdersToggle = document.getElementById("setting-accepting-orders");
    const acceptingOrdersLabel = document.getElementById("accepting-orders-label");
    const storeMasterCard = document.getElementById("store-master-card");
    const promoEnabledToggle = document.getElementById("setting-promo-enabled");
    const promoEnabledLabel = document.getElementById("promo-enabled-label");

    function normalizeSettingTime(value) {
      const raw = String(value === undefined || value === null ? "" : value).trim();
      if (!raw) return "";

      // PostgreSQL "time" columns come back as "HH:MM:SS" (for example "12:00:00"): drop the seconds
      if (/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)) return raw.slice(0, 5);

      const match = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(am|pm)?$/i);
      if (!match) return "";

      let hours = Number(match[1]);
      const minutes = match[2];
      const meridiem = match[3] ? match[3].toLowerCase() : "";

      if (meridiem === "pm" && hours < 12) hours += 12;
      if (meridiem === "am" && hours === 12) hours = 0;
      if (hours < 0 || hours > 23) return "";

      return String(hours).padStart(2, "0") + ":" + minutes;
    }

    function updateAcceptingOrdersUI(isAccepting) {
      if (acceptingOrdersLabel) {
        acceptingOrdersLabel.textContent = isAccepting
          ? "Accepting orders"
          : "Not accepting orders";
        acceptingOrdersLabel.classList.toggle("is-off", !isAccepting);
      }
      if (storeMasterCard) {
        storeMasterCard.classList.toggle("is-closed", !isAccepting);
      }
    }

    function updatePromoEnabledUI(isEnabled) {
      if (promoEnabledLabel) {
        promoEnabledLabel.textContent = isEnabled ? "Enabled" : "Off";
        promoEnabledLabel.classList.toggle("is-off", !isEnabled);
      }
      if (promoDisabledWarning) {
        promoDisabledWarning.hidden = isEnabled;
      }
    }

    function applyStoreSettingsToForm() {
      const acceptingValue = String(
        storeSettings.accepting_orders === undefined || storeSettings.accepting_orders === null
          ? ""
          : storeSettings.accepting_orders
      )
        .trim()
        .toLowerCase();
      const isAccepting = acceptingValue === "true" || acceptingValue === "1";

      if (acceptingOrdersToggle) {
        acceptingOrdersToggle.checked = isAccepting;
      }
      updateAcceptingOrdersUI(isAccepting);

      const promoEnabled = String(storeSettings.promo_enabled || "").trim() === "true";
      if (promoEnabledToggle) {
        promoEnabledToggle.checked = promoEnabled;
      }
      updatePromoEnabledUI(promoEnabled);
    }

    async function loadStoreSettings(force) {
      if (isStoreSettingsLoading) return;
      if (isStoreSettingsLoaded && !force) return;

      const db = getSupabaseClient();
      if (!db) return;

      isStoreSettingsLoading = true;
      if (acceptingOrdersToggle) acceptingOrdersToggle.disabled = true;
      if (promoEnabledToggle) promoEnabledToggle.disabled = true;

      try {
        const { data, error } = await db.from("settings").select("key, value");
        if (error) throw error;

        storeSettings = {};
        (Array.isArray(data) ? data : []).forEach(function (row) {
          if (row && row.key !== undefined && row.key !== null) {
            storeSettings[String(row.key)] = row.value;
          }
        });

        isStoreSettingsLoaded = true;
        applyStoreSettingsToForm();
      } catch (err) {
        console.error("Could not load store settings:", err);
        isStoreSettingsLoaded = false;
        showToast(err.message || "Could not load store settings.", "error");
        if (acceptingOrdersLabel) {
          acceptingOrdersLabel.textContent = "Unavailable";
          acceptingOrdersLabel.classList.add("is-off");
        }
      } finally {
        isStoreSettingsLoading = false;
        if (acceptingOrdersToggle) acceptingOrdersToggle.disabled = false;
        if (promoEnabledToggle) promoEnabledToggle.disabled = false;
      }
    }

    async function upsertStoreSettings(entries) {
      const db = getSupabaseClient();
      if (!db) throw new Error("Database client is not available.");

      const payload = entries.map(function (entry) {
        const value = entry[1];
        return {
          key: entry[0],
          value: value === undefined || value === null ? "" : String(value),
        };
      });

      const { error } = await db.from("settings").upsert(payload, { onConflict: "key" });
      if (error) throw error;
    }

    // Master toggle — saved immediately
    if (acceptingOrdersToggle) {
      acceptingOrdersToggle.addEventListener("change", async function () {
        const isAccepting = acceptingOrdersToggle.checked;
        acceptingOrdersToggle.disabled = true;

        try {
          await upsertStoreSettings([
            ["accepting_orders", isAccepting ? "true" : "false"],
          ]);
          storeSettings.accepting_orders = isAccepting ? "true" : "false";
          updateAcceptingOrdersUI(isAccepting);
          showToast(
            isAccepting
              ? "Store is now accepting orders."
              : "Store is now closed for new orders.",
            "success"
          );
        } catch (err) {
          console.error("Could not update accepting_orders:", err);
          acceptingOrdersToggle.checked = !isAccepting;
          updateAcceptingOrdersUI(!isAccepting);
          showToast(err.message || "Could not update order acceptance.", "error");
        } finally {
          acceptingOrdersToggle.disabled = false;
        }
      });
    }

    // Promo codes master toggle — saved immediately (admin-only)
    if (promoEnabledToggle) {
      promoEnabledToggle.addEventListener("change", async function () {
        if (currentUserRole !== "admin") return;
        const isEnabled = promoEnabledToggle.checked;
        promoEnabledToggle.disabled = true;

        try {
          await upsertStoreSettings([
            ["promo_enabled", isEnabled ? "true" : "false"],
          ]);
          storeSettings.promo_enabled = isEnabled ? "true" : "false";
          updatePromoEnabledUI(isEnabled);
          showToast(
            isEnabled ? "Promo codes enabled." : "Promo codes switched off.",
            "success"
          );
        } catch (err) {
          console.error("Could not update promo_enabled:", err);
          promoEnabledToggle.checked = !isEnabled;
          updatePromoEnabledUI(!isEnabled);
          showToast(err.message || "Could not update promo code setting.", "error");
        } finally {
          promoEnabledToggle.disabled = false;
        }
      });
    }

    // ============================================================
    // Branches & Mode Tab
    // ============================================================
    const branchesModeCard = document.getElementById("branches-mode-card");
    const addBranchCard = document.getElementById("add-branch-card");
    const addBranchForm = document.getElementById("add-branch-form");
    const branchesListEl = document.getElementById("admin-branches-list");
    const refreshBranchesBtn = document.getElementById("refresh-branches-btn");
    const branchModeSelect = document.getElementById("setting-branch-mode");
    const defaultBranchSelect = document.getElementById("setting-default-branch");
    const branchModeWarningEl = document.getElementById("branch-mode-warning");
    const saveBranchModeBtn = document.getElementById("save-branch-mode-btn");
    const branchesListTitle = document.getElementById("branches-list-title");
    const branchesListSubtitle = document.getElementById("branches-list-subtitle");

    const BRANCH_PHONE_REGEX = /^(?:03\d{2}-?\d{7}|\+923\d{9})$/;
    const BRANCH_SLUG_REGEX = /^[a-z0-9-]+$/;

    function generateBranchSlug(city, name) {
      return (String(city || "") + " " + String(name || ""))
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    }

    function updateBranchModeWarning() {
      if (!branchModeWarningEl || !branchModeSelect) return;
      const activeCount = adminBranches.filter(function (b) {
        return b.is_active !== false;
      }).length;
      if (branchModeSelect.value === "multi" && activeCount < 2) {
        branchModeWarningEl.textContent =
          "Warning: Multi-branch mode requires at least 2 active branches. Currently you have " +
          activeCount +
          " active branch" +
          (activeCount === 1 ? "" : "es") +
          ", so the storefront will stay in single-branch behaviour until at least 2 branches are active.";
        branchModeWarningEl.hidden = false;
      } else {
        branchModeWarningEl.textContent = "";
        branchModeWarningEl.hidden = true;
      }
    }

    function populateBranchModeControls() {
      if (branchModeSelect) {
        branchModeSelect.value = adminBranchMode === "multi" ? "multi" : "single";
      }
      if (defaultBranchSelect) {
        defaultBranchSelect.textContent = "";
        const activeBranches = adminBranches.filter(function (b) {
          return b.is_active !== false;
        });
        if (activeBranches.length === 0) {
          const opt = document.createElement("option");
          opt.value = "";
          opt.textContent = "No active branches";
          defaultBranchSelect.appendChild(opt);
        } else {
          activeBranches.forEach(function (b) {
            const opt = document.createElement("option");
            opt.value = String(b.id);
            const name = String(b.name || "").trim();
            const city = String(b.city || "").trim();
            opt.textContent = city ? `${name} (${city})` : name;
            defaultBranchSelect.appendChild(opt);
          });
          if (
            adminDefaultBranchId != null &&
            activeBranches.some((b) => Number(b.id) === Number(adminDefaultBranchId))
          ) {
            defaultBranchSelect.value = String(adminDefaultBranchId);
          } else {
            defaultBranchSelect.value = String(activeBranches[0].id);
          }
        }
      }
      updateBranchModeWarning();
    }

    function buildBranchFormHTML(branch, secretChatId, isNew) {
      const b = branch || {};
      const val = (v, fallback) =>
        escapeHTML(v !== undefined && v !== null ? v : fallback !== undefined ? fallback : "");
      const openVal = escapeHTML(normalizeSettingTime(b.open_time) || "12:00");
      const closeVal = escapeHTML(normalizeSettingTime(b.close_time) || "00:00");
      const isAccepting = b.accepting_orders !== false;
      const freeDeliveryEnabled = b.free_delivery_enabled === true;
      const freeOverVal =
        b.free_delivery_over !== undefined && b.free_delivery_over !== null
          ? escapeHTML(b.free_delivery_over)
          : "";

      const modalIdToClose = isNew ? "add-branch-modal" : "edit-branch-modal";

      return `
        <div class="form-section">
          <div class="form-section-title">Location &amp; Identity</div>
          <div class="admin-form-grid">
            <div class="field">
              <label>Branch Name</label>
              <input type="text" data-b-field="name" value="${val(b.name)}" placeholder="e.g. DHA Phase 5" required />
            </div>
            <div class="field">
              <label>City</label>
              <input type="text" data-b-field="city" value="${val(b.city)}" placeholder="e.g. Lahore" required />
            </div>
            <div class="field">
              <label>Slug <span class="optional">(lowercase, hyphens)</span></label>
              <input type="text" data-b-field="slug" value="${val(b.slug)}" placeholder="lahore-dha-phase-5" required />
            </div>
            <div class="field">
              <label>Phone <span class="optional">(Pakistani mobile)</span></label>
              <input type="tel" data-b-field="phone" value="${val(b.phone)}" placeholder="03001234567" required />
            </div>
            <div class="field admin-form-span-2">
              <label>Address</label>
              <input type="text" data-b-field="address" value="${val(b.address)}" placeholder="Street, sector, city" />
            </div>
            <div class="field">
              <label>Latitude <span class="optional">(-90 to 90, optional)</span></label>
              <input type="number" step="any" data-b-field="lat" value="${val(b.lat)}" placeholder="31.4697" />
            </div>
            <div class="field">
              <label>Longitude <span class="optional">(-180 to 180, optional)</span></label>
              <input type="number" step="any" data-b-field="lng" value="${val(b.lng)}" placeholder="74.4071" />
            </div>
          </div>
        </div>

        <div class="form-section">
          <div class="form-section-title">Hours &amp; Status</div>
          <div class="admin-form-grid admin-form-grid--3">
            <div class="field">
              <label>Opening Time</label>
              <input type="time" data-b-field="open_time" value="${openVal}" />
            </div>
            <div class="field">
              <label>Closing Time</label>
              <input type="time" data-b-field="close_time" value="${closeVal}" />
            </div>
            <div class="field">
              <label>Sort Order</label>
              <input type="number" min="0" step="1" data-b-field="sort_order" value="${val(b.sort_order, 0)}" />
            </div>
            <div class="field">
              <label class="field-check">
                <input type="checkbox" data-b-field="accepting_orders" ${isAccepting ? "checked" : ""} />
                <span>Accepting orders</span>
              </label>
            </div>
          </div>
        </div>

        <div class="form-section">
          <div class="form-section-title">Delivery Rules &amp; Fees</div>
          <div class="admin-form-grid admin-form-grid--3">
            <div class="field">
              <label>Max Delivery km</label>
              <input type="number" min="0" step="any" data-b-field="max_delivery_km" value="${val(b.max_delivery_km, 10)}" />
            </div>
            <div class="field">
              <label>Base Delivery km</label>
              <input type="number" min="0" step="any" data-b-field="base_delivery_km" value="${val(b.base_delivery_km, 3)}" />
            </div>
            <div class="field">
              <label>Base Fee (${escapeHTML(CONFIG.currencySymbol)})</label>
              <input type="number" min="0" step="1" data-b-field="base_delivery_fee" value="${val(b.base_delivery_fee, 150)}" />
            </div>
            <div class="field">
              <label>Extra km Fee (${escapeHTML(CONFIG.currencySymbol)})</label>
              <input type="number" min="0" step="1" data-b-field="extra_km_fee" value="${val(b.extra_km_fee, 30)}" />
            </div>
            <div class="field">
              <label>Min Order (${escapeHTML(CONFIG.currencySymbol)})</label>
              <input type="number" min="0" step="1" data-b-field="min_delivery_order" value="${val(b.min_delivery_order, 0)}" />
            </div>
            <div class="field">
              <label class="field-check" style="margin-top:20px;">
                <input type="checkbox" data-b-field="free_delivery_enabled" ${freeDeliveryEnabled ? "checked" : ""} />
                <span>Offer free delivery</span>
              </label>
            </div>
            <div class="field admin-form-span-2" data-b-free-over-wrap ${freeDeliveryEnabled ? "" : "hidden"}>
              <label>Free delivery on orders of at least (${escapeHTML(CONFIG.currencySymbol)})</label>
              <input type="number" min="0" step="1" data-b-field="free_delivery_over" value="${freeOverVal}" placeholder="e.g. 1500" />
            </div>
          </div>
        </div>

        <div class="form-section">
          <div class="form-section-title">Notifications</div>
          <div class="field">
            <label>Telegram Chat ID <span class="optional">(stored securely in branch_secrets)</span></label>
            <input type="text" data-b-field="telegram_chat_id" value="${val(secretChatId)}" placeholder="e.g. -1001234567890" autocomplete="off" />
          </div>
        </div>

        <div class="form-error" data-b-error role="alert" hidden></div>
        <div class="admin-form-actions">
          <button type="button" class="btn btn-ghost" data-close-modal="${modalIdToClose}">Cancel</button>
          <button type="submit" class="btn btn-primary" data-b-submit>${
            isNew ? "Create Branch" : "Save Branch"
          }</button>
        </div>
      `;
    }

    function wireSlugAutoGen(container, isNew) {
      const nameIn = container.querySelector('[data-b-field="name"]');
      const cityIn = container.querySelector('[data-b-field="city"]');
      const slugIn = container.querySelector('[data-b-field="slug"]');
      if (!nameIn || !cityIn || !slugIn) return;

      let slugManuallyEdited = !isNew && Boolean(slugIn.value.trim());
      slugIn.addEventListener("input", function () {
        slugManuallyEdited = slugIn.value.trim() !== "";
      });

      const maybeUpdate = function () {
        if (slugManuallyEdited) return;
        slugIn.value = generateBranchSlug(cityIn.value, nameIn.value);
      };
      nameIn.addEventListener("input", maybeUpdate);
      cityIn.addEventListener("input", maybeUpdate);
    }

    function wireFreeDeliveryToggle(container) {
      const checkEl = container.querySelector('[data-b-field="free_delivery_enabled"]');
      const wrapEl = container.querySelector("[data-b-free-over-wrap]");
      if (!checkEl || !wrapEl) return;
      const sync = () => {
        wrapEl.hidden = !checkEl.checked;
      };
      sync();
      checkEl.addEventListener("change", sync);
    }

    function parseBranchFormValues(container, existingBranch) {
      const getVal = (field) => {
        const el = container.querySelector(`[data-b-field="${field}"]`);
        return el ? el.value.trim() : "";
      };
      const getChecked = (field) => {
        const el = container.querySelector(`[data-b-field="${field}"]`);
        return el ? Boolean(el.checked) : false;
      };

      const name = getVal("name");
      const city = getVal("city");
      let slug = getVal("slug");
      if (!slug && (city || name)) {
        slug = generateBranchSlug(city, name);
      }
      const phone = getVal("phone");
      const address = getVal("address");
      const latRaw = getVal("lat");
      const lngRaw = getVal("lng");
      const open_time = getVal("open_time");
      const close_time = getVal("close_time");
      const accepting_orders = getChecked("accepting_orders");
      const telegram_chat_id = getVal("telegram_chat_id");

      if (!name) return { error: "Branch name is required." };
      if (!city) return { error: "City is required." };
      if (!slug || !BRANCH_SLUG_REGEX.test(slug)) {
        return { error: "Slug must contain lowercase letters, numbers, and hyphens only." };
      }

      const duplicateSlug = adminBranches.some(function (b) {
        if (existingBranch && Number(b.id) === Number(existingBranch.id)) return false;
        return String(b.slug || "").toLowerCase() === slug;
      });
      if (duplicateSlug) {
        return { error: "Slug must be unique — another branch already uses this slug." };
      }

      const compactPhone = phone.replace(/\s+/g, "");
      if (!compactPhone || !BRANCH_PHONE_REGEX.test(compactPhone)) {
        return { error: "Phone must be a valid Pakistani mobile number (e.g. 03001234567 or +923001234567)." };
      }

      let lat = null;
      if (latRaw !== "") {
        lat = Number(latRaw);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
          return { error: "Latitude must be between -90 and 90, or left empty." };
        }
      }

      let lng = null;
      if (lngRaw !== "") {
        lng = Number(lngRaw);
        if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
          return { error: "Longitude must be between -180 and 180, or left empty." };
        }
      }

      const numericFields = [
        ["max_delivery_km", "Max delivery km"],
        ["base_delivery_km", "Base delivery km"],
        ["base_delivery_fee", "Base delivery fee"],
        ["extra_km_fee", "Extra km fee"],
        ["min_delivery_order", "Min delivery order"],
        ["sort_order", "Sort order"],
      ];
      const parsedNums = {};
      for (let i = 0; i < numericFields.length; i++) {
        const key = numericFields[i][0];
        const label = numericFields[i][1];
        const raw = getVal(key);
        if (raw === "") {
          parsedNums[key] = 0;
        } else {
          const num = Number(raw);
          if (!Number.isFinite(num) || num < 0) {
            return { error: `${label} must be 0 or greater.` };
          }
          parsedNums[key] = num;
        }
      }

      if (parsedNums.max_delivery_km <= 0) {
        return { error: "Max delivery km must be greater than 0." };
      }
      if (parsedNums.base_delivery_km > parsedNums.max_delivery_km) {
        return { error: "Base delivery km cannot exceed max delivery km." };
      }

      const free_delivery_enabled = getChecked("free_delivery_enabled");
      const freeOverRaw = getVal("free_delivery_over");
      let free_delivery_over = null;
      if (freeOverRaw !== "") {
        const parsedOver = Number(freeOverRaw);
        if (!Number.isInteger(parsedOver) || parsedOver < 0) {
          return {
            error: `Free delivery threshold must be a whole number of ${CONFIG.currencySymbol} 0 or more.`,
          };
        }
        free_delivery_over = parsedOver;
      }
      if (free_delivery_enabled && free_delivery_over === null) {
        return {
          error: `Please enter the minimum order amount (${CONFIG.currencySymbol}) for free delivery.`,
        };
      }

      const branchPayload = {
        name,
        slug,
        city,
        address: address || null,
        phone: compactPhone,
        lat,
        lng,
        open_time: open_time || null,
        close_time: close_time || null,
        accepting_orders,
        free_delivery_enabled,
        free_delivery_over,
        ...parsedNums,
      };
      if (!existingBranch) {
        branchPayload.is_active = true;
      }

      return {
        branchPayload,
        telegram_chat_id: telegram_chat_id || null,
      };
    }

    function openEditBranchModal(branch) {
      const modalBody = document.getElementById("edit-branch-modal-body");
      const modalSub = document.getElementById("edit-branch-modal-sub");
      if (!modalBody) return;

      const secretChatId = branchSecretsMap.get(String(branch.id)) || "";
      if (modalSub) {
        modalSub.textContent =
          "#" + branch.id + " · " + [branch.name, branch.city].filter(Boolean).join(", ");
      }

      modalBody.textContent = "";
      const formEl = document.createElement("form");
      formEl.noValidate = true;
      formEl.innerHTML = buildBranchFormHTML(branch, secretChatId, false);
      wireSlugAutoGen(formEl, false);
      wireFreeDeliveryToggle(formEl);

      formEl.querySelectorAll("[data-close-modal]").forEach(function (b) {
        b.addEventListener("click", function () {
          closeAdminModal(b.getAttribute("data-close-modal"));
        });
      });

      formEl.addEventListener("submit", async function (e) {
        e.preventDefault();
        const errEl = formEl.querySelector("[data-b-error]");
        const submitBtn = formEl.querySelector("[data-b-submit]");
        if (errEl) {
          errEl.textContent = "";
          errEl.hidden = true;
        }

        const parsed = parseBranchFormValues(formEl, branch);
        if (parsed.error) {
          if (errEl) {
            errEl.textContent = parsed.error;
            errEl.hidden = false;
          }
          return;
        }

        const db = getSupabaseClient();
        if (!db) return;

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Saving…";
        }

        try {
          const { error: branchErr } = await db
            .from("branches")
            .update(parsed.branchPayload)
            .eq("id", branch.id);
          if (branchErr) throw branchErr;

          const { error: secretErr } = await db
            .from("branch_secrets")
            .upsert(
              {
                branch_id: branch.id,
                telegram_chat_id: parsed.telegram_chat_id,
              },
              { onConflict: "branch_id" }
            );
          if (secretErr) throw secretErr;

          closeAdminModal("edit-branch-modal");
          showToast("Branch updated.", "success");
          await loadAdminBranches();
          await loadBranchesTab(true);
        } catch (err) {
          console.error("Failed to update branch:", err);
          if (errEl) {
            errEl.textContent = err.message || "Could not update branch.";
            errEl.hidden = false;
          }
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Save Branch";
          }
        }
      });

      modalBody.appendChild(formEl);
      openAdminModal("edit-branch-modal");
    }

    const KNOWN_BRANCH_ERROR_CODES = new Set([
      "BR001",
      "BR002",
      "BR003",
      "BR004",
      "BR005",
      "BR007",
      "BR008",
      "42501",
    ]);

    function getBranchErrorMessage(err, context) {
      const code = err && err.code ? String(err.code) : "";
      switch (code) {
        case "BR001":
          return context === "delete"
            ? "The default branch can't be deleted."
            : "The default branch can't be deactivated.";
        case "BR002":
          return context === "delete"
            ? "You can't delete the last remaining branch."
            : "The last active branch can't be deactivated.";
        case "BR003":
          return "This branch has orders, so it can't be deleted. Deactivate it instead.";
        case "BR004":
          return "Remove or move this branch's promo codes first.";
        case "BR005":
          return "Reassign the staff assigned to this branch first.";
        case "BR007":
          return "The default branch must be an active branch.";
        case "BR008":
          return "Branch not found.";
        case "42501":
          return "You don't have permission to perform this action.";
        default:
          return (err && err.message) || "Something went wrong. Please try again.";
      }
    }

    let pendingDeactivateBranch = null;
    let pendingDeleteBranch = null;

    const deactivateBranchMsgEl = document.getElementById("deactivate-branch-message");
    const confirmDeactivateBranchBtn = document.getElementById("confirm-deactivate-branch-btn");
    const deleteBranchMsgEl = document.getElementById("delete-branch-message");
    const deleteBranchExpectedNameEl = document.getElementById("delete-branch-expected-name");
    const deleteBranchConfirmInput = document.getElementById("delete-branch-confirm-input");
    const deleteBranchErrorEl = document.getElementById("delete-branch-error");
    const deleteBranchDeactivateBtn = document.getElementById("delete-branch-deactivate-btn");
    const confirmDeleteBranchBtn = document.getElementById("confirm-delete-branch-btn");

    async function handleDeactivateBranchClick(branch, triggerBtn) {
      if (currentUserRole !== "admin" || !branch) return;
      const db = getSupabaseClient();
      if (!db) return;

      if (triggerBtn) triggerBtn.disabled = true;
      try {
        const { count, error } = await db
          .from("orders")
          .select("id", { count: "exact", head: true })
          .eq("branch_id", branch.id)
          .not("status", "in", "(delivered,rejected)");
        if (error) throw error;

        const openCount = Number(count) || 0;
        pendingDeactivateBranch = branch;
        if (deactivateBranchMsgEl) {
          const branchLabel = branch.name || "this branch";
          const orderWord = openCount === 1 ? "order" : "orders";
          deactivateBranchMsgEl.textContent =
            "Deactivate " +
            branchLabel +
            "? It will disappear from the storefront and new orders will be refused. Existing orders and history are kept. This branch has " +
            openCount +
            " open " +
            orderWord +
            ".";
        }
        if (confirmDeactivateBranchBtn) {
          confirmDeactivateBranchBtn.disabled = false;
          confirmDeactivateBranchBtn.textContent = "Deactivate";
        }
        openAdminModal("deactivate-branch-modal");
      } catch (err) {
        console.error("Failed to count open orders:", err);
        showToast(getBranchErrorMessage(err, "deactivate"), "error");
      } finally {
        if (triggerBtn) {
          const isDefault =
            adminDefaultBranchId != null && Number(branch.id) === Number(adminDefaultBranchId);
          const activeCount = adminBranches.filter((b) => b.is_active !== false).length;
          triggerBtn.disabled = isDefault || activeCount <= 1;
        }
      }
    }

    if (confirmDeactivateBranchBtn) {
      confirmDeactivateBranchBtn.addEventListener("click", async function () {
        const branch = pendingDeactivateBranch;
        if (!branch || currentUserRole !== "admin") return;
        const db = getSupabaseClient();
        if (!db) return;

        confirmDeactivateBranchBtn.disabled = true;
        confirmDeactivateBranchBtn.textContent = "Deactivating…";

        try {
          const { error } = await db
            .from("branches")
            .update({ is_active: false })
            .eq("id", branch.id);
          if (error) throw error;

          branch.is_active = false;
          const idx = adminBranches.findIndex((b) => Number(b.id) === Number(branch.id));
          if (idx !== -1) {
            adminBranches[idx] = { ...adminBranches[idx], is_active: false };
            branchById.set(String(branch.id), adminBranches[idx]);
          }

          pendingDeactivateBranch = null;
          closeAdminModal("deactivate-branch-modal");
          updateBranchModeWarning();
          populateBranchModeControls();
          renderBranchesTab();
          showToast((branch.name || "Branch") + " deactivated.", "success");
        } catch (err) {
          console.error("Failed to deactivate branch:", err);
          showToast(getBranchErrorMessage(err, "deactivate"), "error");
        } finally {
          confirmDeactivateBranchBtn.disabled = false;
          confirmDeactivateBranchBtn.textContent = "Deactivate";
        }
      });
    }

    async function handleReactivateBranchClick(branch, triggerBtn) {
      if (currentUserRole !== "admin" || !branch) return;
      const db = getSupabaseClient();
      if (!db) return;

      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = "Reactivating…";
      }

      try {
        const { error } = await db
          .from("branches")
          .update({ is_active: true })
          .eq("id", branch.id);
        if (error) throw error;

        branch.is_active = true;
        const idx = adminBranches.findIndex((b) => Number(b.id) === Number(branch.id));
        if (idx !== -1) {
          adminBranches[idx] = { ...adminBranches[idx], is_active: true };
          branchById.set(String(branch.id), adminBranches[idx]);
        }

        updateBranchModeWarning();
        populateBranchModeControls();
        renderBranchesTab();
        showToast((branch.name || "Branch") + " reactivated.", "success");
      } catch (err) {
        console.error("Failed to reactivate branch:", err);
        showToast(getBranchErrorMessage(err, "reactivate"), "error");
      } finally {
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = "Reactivate";
        }
      }
    }

    function openDeleteBranchDialog(branch) {
      if (currentUserRole !== "admin" || !branch) return;
      pendingDeleteBranch = branch;

      if (deleteBranchMsgEl) {
        deleteBranchMsgEl.textContent =
          "Delete " +
          (branch.name || "this branch") +
          " permanently? This removes the branch, its menu price and availability overrides, and its Telegram setting. It does not delete orders or customer accounts.";
      }
      if (deleteBranchExpectedNameEl) {
        deleteBranchExpectedNameEl.textContent = branch.name || "";
      }
      if (deleteBranchConfirmInput) {
        deleteBranchConfirmInput.value = "";
      }
      if (deleteBranchErrorEl) {
        deleteBranchErrorEl.textContent = "";
        deleteBranchErrorEl.hidden = true;
      }
      if (deleteBranchDeactivateBtn) {
        deleteBranchDeactivateBtn.hidden = true;
      }
      if (confirmDeleteBranchBtn) {
        confirmDeleteBranchBtn.disabled = true;
        confirmDeleteBranchBtn.textContent = "Delete";
      }

      openAdminModal("delete-branch-modal");
    }

    if (deleteBranchConfirmInput) {
      deleteBranchConfirmInput.addEventListener("input", function () {
        if (!confirmDeleteBranchBtn || !pendingDeleteBranch) return;
        const expected = String(pendingDeleteBranch.name || "");
        confirmDeleteBranchBtn.disabled = deleteBranchConfirmInput.value !== expected;
      });
    }

    if (deleteBranchDeactivateBtn) {
      deleteBranchDeactivateBtn.addEventListener("click", function () {
        const branch = pendingDeleteBranch;
        closeAdminModal("delete-branch-modal");
        if (branch) {
          handleDeactivateBranchClick(branch, null);
        }
      });
    }

    if (confirmDeleteBranchBtn) {
      confirmDeleteBranchBtn.addEventListener("click", async function () {
        const branch = pendingDeleteBranch;
        if (!branch || currentUserRole !== "admin") return;
        if (deleteBranchConfirmInput && deleteBranchConfirmInput.value !== String(branch.name || "")) {
          return;
        }
        const db = getSupabaseClient();
        if (!db) return;

        confirmDeleteBranchBtn.disabled = true;
        confirmDeleteBranchBtn.textContent = "Deleting…";
        if (deleteBranchErrorEl) {
          deleteBranchErrorEl.textContent = "";
          deleteBranchErrorEl.hidden = true;
        }
        if (deleteBranchDeactivateBtn) {
          deleteBranchDeactivateBtn.hidden = true;
        }

        try {
          const { error } = await db.rpc("admin_delete_branch", { p_branch_id: branch.id });
          if (error) throw error;

          const deletedId = branch.id;
          pendingDeleteBranch = null;
          closeAdminModal("delete-branch-modal");

          adminBranches = adminBranches.filter((b) => Number(b.id) !== Number(deletedId));
          branchById.delete(String(deletedId));
          branchSecretsMap.delete(String(deletedId));

          renderBranchesTab();
          populateBranchModeControls();

          await loadAdminBranches();
          renderBranchesTab();

          isMenuManagerLoaded = false;
          if (menuManagerBranchId != null && Number(menuManagerBranchId) === Number(deletedId)) {
            menuManagerBranchId = null;
          }
          renderMenuManagerHeader();

          showToast("Branch deleted.", "success");
        } catch (err) {
          console.error("Failed to delete branch:", err);
          const msg = getBranchErrorMessage(err, "delete");
          const code = err && err.code ? String(err.code) : "";
          if (deleteBranchErrorEl) {
            deleteBranchErrorEl.textContent = msg;
            deleteBranchErrorEl.hidden = false;
          }
          if (code === "BR003" && deleteBranchDeactivateBtn) {
            deleteBranchDeactivateBtn.hidden = false;
          }
          if (!KNOWN_BRANCH_ERROR_CODES.has(code)) {
            showToast(msg, "error");
          }
          if (deleteBranchConfirmInput) {
            confirmDeleteBranchBtn.disabled =
              deleteBranchConfirmInput.value !== String(branch.name || "");
          } else {
            confirmDeleteBranchBtn.disabled = false;
          }
        } finally {
          confirmDeleteBranchBtn.textContent = "Delete";
        }
      });
    }

    function buildAdminBranchCard(branch) {
      const card = document.createElement("article");
      const isActive = branch.is_active !== false;
      const isDefault =
        adminDefaultBranchId != null && Number(branch.id) === Number(adminDefaultBranchId);
      const activeCount = adminBranches.filter(function (b) {
        return b.is_active !== false;
      }).length;

      card.className = "branch-summary-card" + (isActive ? "" : " branch-summary-card--inactive");
      card.setAttribute("data-branch-id", String(branch.id));

      const isAccepting = branch.accepting_orders !== false;
      const missingCoords = isActive && (branch.lat == null || branch.lng == null);
      const openTime = normalizeSettingTime(branch.open_time) || "12:00";
      const closeTime = normalizeSettingTime(branch.close_time) || "00:00";
      const maxKm = branch.max_delivery_km != null ? branch.max_delivery_km : 10;
      const baseFee = branch.base_delivery_fee != null ? branch.base_delivery_fee : 150;

      const disableDeactivate = isActive && (isDefault || activeCount <= 1);
      const deactivateTooltip = isDefault
        ? "The default branch can't be deactivated"
        : activeCount <= 1
        ? "The last active branch can't be deactivated"
        : "";

      card.innerHTML = `
        <div class="branch-summary-main">
          <div class="branch-summary-head">
            <span class="menu-item-id">#${escapeHTML(branch.id)}</span>
            <span class="menu-item-category">${escapeHTML(branch.city || "")}</span>
            <span class="branch-summary-name">${escapeHTML(branch.name || "")}</span>
            ${
              isDefault
                ? `<span class="status-pill branch-badge--default">Default</span>`
                : ""
            }
            <span class="status-pill ${isActive ? "status-pill--success" : "branch-badge--inactive"}">${
              isActive ? "Active" : "Inactive"
            }</span>
            <span class="status-pill ${isAccepting ? "status-pill--neutral" : "status-pill--warning"}">${
              isAccepting ? "Accepting Orders" : "Paused"
            }</span>
            ${
              missingCoords
                ? `<span class="status-pill status-pill--danger">No map coordinates</span>`
                : ""
            }
          </div>
          <div class="branch-summary-details">
            ${branch.phone ? `<span class="branch-summary-detail">📞 ${escapeHTML(branch.phone)}</span>` : ""}
            <span class="branch-summary-detail">🕒 ${escapeHTML(openTime)} – ${escapeHTML(closeTime)}</span>
            <span class="branch-summary-detail">🛵 Up to ${escapeHTML(maxKm)} km · Base ${escapeHTML(
              formatOrderMoney(baseFee)
            )}</span>
            ${branch.address ? `<span class="branch-summary-detail">📍 ${escapeHTML(branch.address)}</span>` : ""}
          </div>
        </div>
        <div class="branch-summary-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-edit-branch>Edit Branch</button>
          <button type="button" class="btn btn-ghost btn-sm" data-toggle-active-branch ${
            disableDeactivate ? "disabled" : ""
          } ${deactivateTooltip ? `title="${escapeHTML(deactivateTooltip)}"` : ""}>${
            isActive ? "Deactivate" : "Reactivate"
          }</button>
          ${
            isDefault
              ? `<span class="branch-delete-note">Set another branch as default to delete this one.</span>`
              : `<button type="button" class="btn btn-danger-outline btn-sm" data-delete-branch>Delete</button>`
          }
        </div>
      `;

      const editBtn = card.querySelector("[data-edit-branch]");
      if (editBtn) {
        editBtn.addEventListener("click", function () {
          openEditBranchModal(branch);
        });
      }

      const toggleActiveBtn = card.querySelector("[data-toggle-active-branch]");
      if (toggleActiveBtn) {
        toggleActiveBtn.addEventListener("click", function () {
          if (isActive) {
            handleDeactivateBranchClick(branch, toggleActiveBtn);
          } else {
            handleReactivateBranchClick(branch, toggleActiveBtn);
          }
        });
      }

      const deleteBtn = card.querySelector("[data-delete-branch]");
      if (deleteBtn) {
        deleteBtn.addEventListener("click", function () {
          openDeleteBranchDialog(branch);
        });
      }

      return card;
    }

    function buildManagerBranchCard(branch) {
      const card = document.createElement("article");
      card.className = "admin-card";
      card.style.marginBottom = "0";
      card.setAttribute("data-branch-id", String(branch.id));

      const header = document.createElement("div");
      header.className = "branch-summary-head";
      header.style.marginBottom = "12px";
      header.appendChild(makeElement("span", "menu-item-category", branch.city || ""));
      header.appendChild(makeElement("span", "branch-summary-name", branch.name || ""));
      if (branch.is_active !== false && (branch.lat == null || branch.lng == null)) {
        header.appendChild(
          makeElement("span", "status-pill status-pill--danger", "No map coordinates")
        );
      }

      const formEl = document.createElement("form");
      formEl.noValidate = true;

      const openVal = escapeHTML(normalizeSettingTime(branch.open_time) || "12:00");
      const closeVal = escapeHTML(normalizeSettingTime(branch.close_time) || "00:00");
      const isAccepting = branch.accepting_orders !== false;

      formEl.innerHTML = `
        <div class="admin-form-grid">
          <div class="field admin-form-span-2">
            <label class="field-check">
              <input type="checkbox" data-mgr-accepting ${isAccepting ? "checked" : ""} />
              <span><strong>Accepting orders</strong></span>
            </label>
          </div>
          <div class="field">
            <label>Opening Time</label>
            <input type="time" data-mgr-open value="${openVal}" />
          </div>
          <div class="field">
            <label>Closing Time</label>
            <input type="time" data-mgr-close value="${closeVal}" />
          </div>
        </div>
        <div class="form-error" data-mgr-error role="alert" hidden></div>
        <div class="admin-form-actions">
          <button type="submit" class="btn btn-primary btn-sm" data-mgr-save>Save Branch Hours &amp; Status</button>
        </div>
      `;

      formEl.addEventListener("submit", async function (e) {
        e.preventDefault();
        const errEl = formEl.querySelector("[data-mgr-error]");
        const saveBtn = formEl.querySelector("[data-mgr-save]");
        if (errEl) {
          errEl.textContent = "";
          errEl.hidden = true;
        }

        const accepting_orders = Boolean(formEl.querySelector("[data-mgr-accepting]")?.checked);
        const open_time = formEl.querySelector("[data-mgr-open]")?.value || null;
        const close_time = formEl.querySelector("[data-mgr-close]")?.value || null;

        const db = getSupabaseClient();
        if (!db) return;

        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = "Saving…";
        }

        try {
          const { data: updatedRows, error } = await db
            .from("branches")
            .update({ accepting_orders, open_time, close_time })
            .eq("id", branch.id)
            .select("id");

          if (error) throw error;
          if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
            throw new Error("Nothing was saved. You can only edit your own branch.");
          }

          showToast("Branch status & hours updated.", "success");
          await loadAdminBranches();
          await loadBranchesTab(true);
        } catch (err) {
          console.error("Manager branch update failed:", err);
          if (errEl) {
            errEl.textContent = err.message || "Could not update branch.";
            errEl.hidden = false;
          }
        } finally {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = "Save Branch Hours & Status";
          }
        }
      });

      card.append(header, formEl);
      return card;
    }

    function renderBranchesTab() {
      const isAdmin = currentUserRole === "admin";
      if (branchesModeCard) branchesModeCard.hidden = !isAdmin;
      if (addBranchCard) addBranchCard.hidden = !isAdmin;
      if (openAddBranchModalBtn) openAddBranchModalBtn.hidden = !isAdmin;

      if (branchesListTitle) {
        branchesListTitle.textContent = isAdmin ? "Branches" : "My Branch";
      }
      if (branchesListSubtitle) {
        branchesListSubtitle.textContent = isAdmin
          ? "Edit branch details, delivery rules, hours, and Telegram alerts."
          : "Toggle order acceptance and update opening hours for your branch.";
      }

      if (isAdmin) {
        populateBranchModeControls();
        if (addBranchForm) {
          addBranchForm.innerHTML = buildBranchFormHTML({}, "", true);
          wireSlugAutoGen(addBranchForm, true);
          wireFreeDeliveryToggle(addBranchForm);
        }
      }

      if (!branchesListEl) return;
      branchesListEl.textContent = "";

      const visibleBranches = isAdmin
        ? adminBranches
        : adminBranches.filter(function (b) {
            return Number(b.id) === Number(assignedBranchId);
          });

      if (visibleBranches.length === 0) {
        branchesListEl.appendChild(makeElement("p", "text-muted", "No branches found."));
        return;
      }

      const sortedBranches = visibleBranches.slice().sort(function (a, b) {
        const aIsDefault =
          adminDefaultBranchId != null && Number(a.id) === Number(adminDefaultBranchId);
        const bIsDefault =
          adminDefaultBranchId != null && Number(b.id) === Number(adminDefaultBranchId);
        if (aIsDefault !== bIsDefault) return aIsDefault ? -1 : 1;
        const sortDiff = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
        if (sortDiff !== 0) return sortDiff;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

      const fragment = document.createDocumentFragment();
      sortedBranches.forEach(function (branch) {
        if (isAdmin) {
          fragment.appendChild(buildAdminBranchCard(branch));
        } else {
          fragment.appendChild(buildManagerBranchCard(branch));
        }
      });
      branchesListEl.appendChild(fragment);
    }

    async function loadBranchesTab(force) {
      if (!branchesListEl) return;
      if (isBranchesTabLoading) return;
      if (isBranchesTabLoaded && !force) return;

      const db = getSupabaseClient();
      if (!db) return;

      isBranchesTabLoading = true;
      branchesListEl.setAttribute("aria-busy", "true");
      if (refreshBranchesBtn) {
        refreshBranchesBtn.disabled = true;
        refreshBranchesBtn.textContent = "Refreshing…";
      }

      try {
        let branchesQuery = db.from("branches").select("*");
        if (currentUserRole !== "admin") {
          // Managers only ever see their own branch
          branchesQuery = branchesQuery.eq("id", assignedBranchId);
        }
        const branchesPromise = branchesQuery
          .order("city", { ascending: true })
          .order("sort_order", { ascending: true });

        if (currentUserRole === "admin") {
          const [branchesRes, settingsRes, secretsRes] = await Promise.all([
            branchesPromise,
            db
              .from("settings")
              .select("key, value")
              .in("key", ["branch_mode", "default_branch_id"]),
            db.from("branch_secrets").select("branch_id, telegram_chat_id"),
          ]);

          if (branchesRes.error) throw branchesRes.error;
          adminBranches = Array.isArray(branchesRes.data) ? branchesRes.data : [];
          branchById = new Map(adminBranches.map((b) => [String(b.id), b]));

          if (!settingsRes.error && Array.isArray(settingsRes.data)) {
            settingsRes.data.forEach(function (row) {
              if (row.key === "branch_mode") {
                adminBranchMode = row.value === "multi" ? "multi" : "single";
              } else if (row.key === "default_branch_id") {
                adminDefaultBranchId = row.value ? Number(row.value) : null;
              }
            });
          }

          branchSecretsMap = new Map();
          if (!secretsRes.error && Array.isArray(secretsRes.data)) {
            secretsRes.data.forEach(function (row) {
              if (row && row.branch_id != null) {
                branchSecretsMap.set(String(row.branch_id), row.telegram_chat_id || "");
              }
            });
          }
        } else {
          const branchesRes = await branchesPromise;
          if (branchesRes.error) throw branchesRes.error;
          adminBranches = Array.isArray(branchesRes.data) ? branchesRes.data : [];
          branchById = new Map(adminBranches.map((b) => [String(b.id), b]));
        }

        isBranchesTabLoaded = true;
        renderBranchesTab();
      } catch (err) {
        console.error("Could not load Branches tab:", err);
        isBranchesTabLoaded = false;
        branchesListEl.textContent = "";
        branchesListEl.appendChild(
          makeElement("p", "text-muted", "Could not load branches. Use Refresh to try again.")
        );
        showToast(err.message || "Could not load branches.", "error");
      } finally {
        isBranchesTabLoading = false;
        branchesListEl.setAttribute("aria-busy", "false");
        if (refreshBranchesBtn) {
          refreshBranchesBtn.disabled = false;
          refreshBranchesBtn.textContent = "↻ Refresh";
        }
      }
    }

    if (branchModeSelect) {
      branchModeSelect.addEventListener("change", updateBranchModeWarning);
    }

    if (saveBranchModeBtn) {
      saveBranchModeBtn.addEventListener("click", async function () {
        if (currentUserRole !== "admin") return;
        const nextMode =
          branchModeSelect && branchModeSelect.value === "multi" ? "multi" : "single";
        const nextDefaultId = defaultBranchSelect ? defaultBranchSelect.value : "";

        saveBranchModeBtn.disabled = true;
        saveBranchModeBtn.textContent = "Saving…";

        try {
          const entries = [["branch_mode", nextMode]];
          if (nextDefaultId) {
            entries.push(["default_branch_id", nextDefaultId]);
          }
          await upsertStoreSettings(entries);

          adminBranchMode = nextMode;
          adminDefaultBranchId = nextDefaultId ? Number(nextDefaultId) : null;
          isMenuManagerLoaded = false;
          updateBranchModeWarning();
          renderBranchesTab();

          const activeCount = adminBranches.filter((b) => b.is_active !== false).length;
          if (nextMode === "multi" && activeCount < 2) {
            showToast("Mode saved, but fewer than 2 branches are active.", "error");
          } else {
            showToast("Branch mode settings saved.", "success");
          }
        } catch (err) {
          console.error("Could not save branch mode settings:", err);
          populateBranchModeControls();
          showToast(getBranchErrorMessage(err, "mode"), "error");
        } finally {
          saveBranchModeBtn.disabled = false;
          saveBranchModeBtn.textContent = "Save Mode Settings";
        }
      });
    }

    if (addBranchForm) {
      addBranchForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        if (currentUserRole !== "admin") return;

        const errEl = addBranchForm.querySelector("[data-b-error]");
        const submitBtn = addBranchForm.querySelector("[data-b-submit]");
        if (errEl) {
          errEl.textContent = "";
          errEl.hidden = true;
        }

        const parsed = parseBranchFormValues(addBranchForm, null);
        if (parsed.error) {
          if (errEl) {
            errEl.textContent = parsed.error;
            errEl.hidden = false;
          }
          return;
        }

        const db = getSupabaseClient();
        if (!db) return;

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Creating…";
        }

        try {
          const { data: inserted, error: insertErr } = await db
            .from("branches")
            .insert(parsed.branchPayload)
            .select("id")
            .single();
          if (insertErr) throw insertErr;

          if (inserted && inserted.id != null) {
            const { error: secretErr } = await db
              .from("branch_secrets")
              .upsert(
                {
                  branch_id: inserted.id,
                  telegram_chat_id: parsed.telegram_chat_id,
                },
                { onConflict: "branch_id" }
              );
            if (secretErr) throw secretErr;
          }

          closeAdminModal("add-branch-modal");
          showToast("Branch created.", "success");
          await loadAdminBranches();
          await loadBranchesTab(true);
        } catch (err) {
          console.error("Failed to create branch:", err);
          if (errEl) {
            errEl.textContent = err.message || "Could not create branch.";
            errEl.hidden = false;
          }
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Create Branch";
          }
        }
      });
    }

    if (refreshBranchesBtn) {
      refreshBranchesBtn.addEventListener("click", function () {
        loadBranchesTab(true);
      });
    }

    // ============================================================
    // Promo Codes Tab (Admin-only)
    // ============================================================
    const promoDisabledWarning = document.getElementById("promo-disabled-warning");
    const createPromoForm = document.getElementById("create-promo-form");
    const promoCodeInput = document.getElementById("promo-code-input");
    const promoTypeSelect = document.getElementById("promo-type-select");
    const promoValueInput = document.getElementById("promo-value-input");
    const promoMinOrderInput = document.getElementById("promo-min-order-input");
    const promoBranchSelect = document.getElementById("promo-branch-select");
    const promoExpiresInput = document.getElementById("promo-expires-input");
    const promoMaxUsesInput = document.getElementById("promo-max-uses-input");
    const createPromoError = document.getElementById("create-promo-error");
    const createPromoBtn = document.getElementById("create-promo-btn");
    const refreshPromosBtn = document.getElementById("refresh-promos-btn");
    const promosListContainer = document.getElementById("admin-promos-list");

    function populatePromoBranchSelect() {
      if (!promoBranchSelect) return;
      const prev = promoBranchSelect.value;
      promoBranchSelect.textContent = "";

      const allOpt = document.createElement("option");
      allOpt.value = "";
      allOpt.textContent = "All branches";
      promoBranchSelect.appendChild(allOpt);

      adminBranches.forEach(function (b) {
        const opt = document.createElement("option");
        opt.value = String(b.id);
        const name = String(b.name || "").trim();
        const city = String(b.city || "").trim();
        opt.textContent = city ? `${name} (${city})` : name;
        promoBranchSelect.appendChild(opt);
      });

      if (prev && branchById.has(prev)) {
        promoBranchSelect.value = prev;
      } else {
        promoBranchSelect.value = "";
      }
    }

    function setCreatePromoError(message) {
      if (!createPromoError) return;
      if (message) {
        createPromoError.textContent = message;
        createPromoError.hidden = false;
      } else {
        createPromoError.textContent = "";
        createPromoError.hidden = true;
      }
    }

    async function loadPromosTab(force) {
      if (currentUserRole !== "admin") return;
      if (!promosListContainer) return;

      populatePromoBranchSelect();

      if (!isStoreSettingsLoaded) {
        await loadStoreSettings();
      } else {
        updatePromoEnabledUI(String(storeSettings.promo_enabled || "").trim() === "true");
      }

      if (isPromosTabLoaded && !force) return;

      const db = getSupabaseClient();
      if (!db) return;

      promosListContainer.setAttribute("aria-busy", "true");
      if (!isPromosTabLoaded) {
        promosListContainer.textContent = "";
        promosListContainer.appendChild(makeElement("p", "text-muted", "Loading promo codes…"));
      }

      try {
        const { data, error } = await db
          .from("promo_codes")
          .select("*")
          .order("created_at", { ascending: false });

        if (error) throw error;

        isPromosTabLoaded = true;
        renderPromosList(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error("Could not load promo codes:", err);
        isPromosTabLoaded = false;
        promosListContainer.textContent = "";
        promosListContainer.appendChild(
          makeElement("p", "text-muted", err.message || "Could not load promo codes.")
        );
      } finally {
        promosListContainer.setAttribute("aria-busy", "false");
      }
    }

    function renderPromosList(promos) {
      if (!promosListContainer) return;
      promosListContainer.textContent = "";

      if (promos.length === 0) {
        promosListContainer.appendChild(
          makeElement("p", "text-muted", "No promo codes created yet.")
        );
        return;
      }

      const wrap = makeElement("div", "admin-table-wrap");
      const table = makeElement("table", "admin-table");

      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");
      ["Code", "Discount", "Min Order", "Branch", "Expiry", "Uses", "Active"].forEach(function (
        label
      ) {
        headRow.appendChild(makeElement("th", "", label));
      });
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");

      promos.forEach(function (promo) {
        const tr = document.createElement("tr");

        const codeTd = document.createElement("td");
        codeTd.appendChild(makeElement("span", "promo-code-chip", String(promo.code || "")));
        tr.appendChild(codeTd);

        const discountText =
          promo.type === "percent"
            ? `${Number(promo.value) || 0}%`
            : formatOrderMoney(promo.value || 0);
        tr.appendChild(makeElement("td", "", discountText));

        const minOrderNum = Number(promo.min_order) || 0;
        tr.appendChild(
          makeElement("td", "", minOrderNum > 0 ? formatOrderMoney(minOrderNum) : "None")
        );

        let branchText = "All branches";
        if (promo.branch_id != null) {
          const b = branchById.get(String(promo.branch_id));
          branchText = b ? String(b.name || "").trim() : `Branch #${promo.branch_id}`;
        }
        tr.appendChild(makeElement("td", "", branchText));

        let expiryText = "Never";
        if (promo.expires_at) {
          const d = new Date(promo.expires_at);
          expiryText = Number.isNaN(d.getTime())
            ? String(promo.expires_at)
            : d.toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" });
        }
        tr.appendChild(makeElement("td", "", expiryText));

        const usedCount = Number(promo.used_count) || 0;
        const maxUsesText = promo.max_uses != null ? String(promo.max_uses) : "unlimited";
        tr.appendChild(makeElement("td", "", `${usedCount} / ${maxUsesText}`));

        const activeTd = document.createElement("td");
        const switchLabel = document.createElement("label");
        switchLabel.className = "switch";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.setAttribute("role", "switch");
        checkbox.setAttribute("aria-label", `Active status for ${String(promo.code || "promo")}`);
        checkbox.checked = promo.is_active !== false;

        checkbox.addEventListener("change", async function () {
          const nextActive = checkbox.checked;
          const db = getSupabaseClient();
          if (!db) {
            checkbox.checked = !nextActive;
            return;
          }
          checkbox.disabled = true;
          try {
            const { error } = await db
              .from("promo_codes")
              .update({ is_active: nextActive })
              .eq("id", promo.id);
            if (error) throw error;
            promo.is_active = nextActive;
            showToast(
              `${String(promo.code || "Promo")} ${nextActive ? "activated" : "deactivated"}.`,
              "success"
            );
          } catch (err) {
            console.error("Could not update promo status:", err);
            checkbox.checked = !nextActive;
            showToast(err.message || "Could not update promo code.", "error");
          } finally {
            checkbox.disabled = false;
          }
        });

        const track = makeElement("span", "switch-track");
        track.appendChild(makeElement("span", "switch-thumb"));
        switchLabel.appendChild(checkbox);
        switchLabel.appendChild(track);
        activeTd.appendChild(switchLabel);
        tr.appendChild(activeTd);

        tbody.appendChild(tr);
      });

      table.appendChild(tbody);
      wrap.appendChild(table);
      promosListContainer.appendChild(wrap);
    }

    if (promoCodeInput) {
      promoCodeInput.addEventListener("input", function () {
        const pos = promoCodeInput.selectionStart;
        promoCodeInput.value = promoCodeInput.value.toUpperCase();
        if (pos !== null) {
          try {
            promoCodeInput.setSelectionRange(pos, pos);
          } catch (_) {
            /* ignore */
          }
        }
      });
    }

    if (createPromoForm) {
      createPromoForm.addEventListener("submit", async function (event) {
        event.preventDefault();
        if (currentUserRole !== "admin") return;
        setCreatePromoError("");

        const code = promoCodeInput ? promoCodeInput.value.trim().toUpperCase() : "";
        if (!/^[A-Z0-9_-]{3,30}$/.test(code)) {
          setCreatePromoError(
            "Code must be 3 to 30 characters using letters, numbers, _ or - only."
          );
          return;
        }

        const type = promoTypeSelect ? promoTypeSelect.value : "percent";
        if (type !== "percent" && type !== "fixed") {
          setCreatePromoError("Please select a valid discount type.");
          return;
        }

        const rawValue = promoValueInput ? promoValueInput.value.trim() : "";
        const valueNum = Number(rawValue);
        if (!rawValue || !Number.isInteger(valueNum) || valueNum < 1) {
          setCreatePromoError("Value must be a whole number of at least 1.");
          return;
        }
        if (type === "percent" && valueNum > 100) {
          setCreatePromoError("Percent discount must be between 1 and 100.");
          return;
        }

        const rawMinOrder = promoMinOrderInput ? promoMinOrderInput.value.trim() : "0";
        const minOrderNum = rawMinOrder === "" ? 0 : Number(rawMinOrder);
        if (!Number.isInteger(minOrderNum) || minOrderNum < 0) {
          setCreatePromoError("Minimum order must be 0 or greater.");
          return;
        }

        const rawBranch = promoBranchSelect ? promoBranchSelect.value.trim() : "";
        const branchIdVal = rawBranch ? Number(rawBranch) : null;
        if (rawBranch && (!Number.isInteger(branchIdVal) || branchIdVal <= 0)) {
          setCreatePromoError("Please select a valid branch.");
          return;
        }

        const rawExpires = promoExpiresInput ? promoExpiresInput.value.trim() : "";
        let expiresAtVal = null;
        if (rawExpires) {
          const parsedDate = new Date(rawExpires);
          if (Number.isNaN(parsedDate.getTime())) {
            setCreatePromoError("Please enter a valid expiry date and time.");
            return;
          }
          expiresAtVal = parsedDate.toISOString();
        }

        const rawMaxUses = promoMaxUsesInput ? promoMaxUsesInput.value.trim() : "";
        let maxUsesVal = null;
        if (rawMaxUses !== "") {
          const parsedMax = Number(rawMaxUses);
          if (!Number.isInteger(parsedMax) || parsedMax < 1) {
            setCreatePromoError("Max uses must be at least 1.");
            return;
          }
          maxUsesVal = parsedMax;
        }

        const db = getSupabaseClient();
        if (!db) {
          setCreatePromoError("Database client is not available.");
          return;
        }

        if (createPromoBtn) {
          createPromoBtn.disabled = true;
          createPromoBtn.textContent = "Creating…";
        }

        try {
          const { error } = await db.from("promo_codes").insert({
            code,
            type,
            value: valueNum,
            min_order: minOrderNum,
            branch_id: branchIdVal,
            expires_at: expiresAtVal,
            max_uses: maxUsesVal,
            is_active: true,
          });

          if (error) {
            if (error.code === "23505") {
              setCreatePromoError("That code already exists.");
              return;
            }
            throw error;
          }

          createPromoForm.reset();
          if (promoMinOrderInput) promoMinOrderInput.value = "0";
          closeAdminModal("create-promo-modal");
          showToast("Promo code created.", "success");
          await loadPromosTab(true);
        } catch (err) {
          console.error("Could not create promo code:", err);
          setCreatePromoError(err.message || "Could not create promo code.");
        } finally {
          if (createPromoBtn) {
            createPromoBtn.disabled = false;
            createPromoBtn.textContent = "Create Promo Code";
          }
        }
      });
    }

    if (refreshPromosBtn) {
      refreshPromosBtn.addEventListener("click", function () {
        loadPromosTab(true);
      });
    }
  }
})();
