/* ============================================================
   Dera Karahi — checkout page logic (checkout.html)
   ============================================================ */

document.addEventListener("DOMContentLoaded", init);

let menu = { categories: [], menu_items: [] };
let orderType = "delivery";
let lines = [];
let subtotal = 0;
let deliveryFee = 0;
let deliveryQuote = null;
let total = 0;
let isSubmitting = false;
let isStoreClosed = false;
let storeClosedReason = "We are currently closed for orders.";
let hasUnavailableItems = false;
let pricedCartMap = new Map(); // line_ref (key) -> rpc line
let priceNotices = []; // array of plain strings
let pricingWarning = "";
let serverInvalidLines = null; // map of line_ref -> issues from 409 cart_invalid
let savedAddresses = [];
let isSignedInCustomer = false;
let deliveryPin = null; // { lat, lng } or null
let deliveryMap = null;
let customerMarker = null;
let branchMarker = null;
let zoneCircle = null;
let mapInitialized = false;
let mapResizeBound = false;
let appliedPromo = null; // { code, discount }
let promoCheckSeq = 0;
let promoRevalidateTimer = null;
let turnstileWidgetId = null;

function renderTurnstileWidget() {
  if (turnstileWidgetId !== null) return;
  const container = document.querySelector(".cf-turnstile");
  const sitekey = CONFIG.turnstileSiteKey;
  if (
    !container ||
    !sitekey ||
    !window.turnstile ||
    typeof window.turnstile.render !== "function"
  ) {
    return;
  }
  turnstileWidgetId = window.turnstile.render(container, {
    sitekey,
    theme: "auto",
  });
}

window.onTurnstileLoad = renderTurnstileWidget;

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
      updateZoneCircle(branch);
      if (deliveryMap && !deliveryPin) {
        if (zoneCircle) {
          deliveryMap.fitBounds(zoneCircle.getBounds());
        } else {
          const coords = getBranchCoords(branch);
          if (coords) {
            deliveryMap.setView(coords, 15);
          } else {
            deliveryMap.setView(CONFIG.mapDefaultCenter, CONFIG.mapDefaultZoom);
          }
        }
      }
      if (savedAddresses.length > 0) renderSavedAddressOptions();
      if (getCartCount() === 0) return;
      try {
        menu = await getEffectiveMenu(branch ? branch.id : null);
        serverInvalidLines = null;
        await refreshCartPricing(branch ? branch.id : null);
        computeTotals();
        renderSummary();
        schedulePromoRevalidation();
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
    await refreshCartPricing(activeBranch ? activeBranch.id : null);
    computeTotals();
    renderBranchInfo();
    renderSummary();
    initPromoUI();
    bindOrderType();
    bindSummaryEvents();
    bindForm();
    initDeliveryMap();
    renderTurnstileWidget();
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
      <p>${escapeHTML(CONFIG.emptyCartMessage || "Add some delicious items before checking out.")}</p>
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

  const hoursStatus =
    activeBranch && typeof window.getBranchOpenStatus === "function"
      ? window.getBranchOpenStatus(activeBranch)
      : { isOpen: true, hoursText: "", nextOpenText: "" };

  const closedByHours =
    globalAccepting &&
    activeBranch !== null &&
    activeBranch.accepting_orders !== false &&
    !hoursStatus.isOpen;

  isStoreClosed =
    !globalAccepting ||
    (activeBranch !== null && activeBranch.accepting_orders === false) ||
    closedByHours;

  if (closedByHours) {
    const bName = activeBranch.name || "This branch";
    const parts = [`${bName} is currently closed.`];
    if (hoursStatus.hoursText) parts.push(`Opening hours: ${hoursStatus.hoursText}.`);
    if (hoursStatus.nextOpenText) parts.push(`${hoursStatus.nextOpenText}.`);
    storeClosedReason = parts.join(" ");
  } else if (activeBranch !== null && activeBranch.accepting_orders === false) {
    storeClosedReason = `${activeBranch.name || "This branch"} is not accepting orders right now.`;
  } else {
    storeClosedReason = "We are currently closed for orders.";
  }

  const banner = document.getElementById("storeClosedBanner");
  if (banner) {
    banner.hidden = !isStoreClosed;
    const titleEl = banner.querySelector("strong");
    const descEl = banner.querySelector("p");
    if (titleEl && descEl) {
      if (closedByHours) {
        titleEl.textContent = `${activeBranch.name || "This branch"} is currently closed`;
        const parts = [];
        if (hoursStatus.hoursText) parts.push(`Opening hours: ${hoursStatus.hoursText}.`);
        if (hoursStatus.nextOpenText) parts.push(`${hoursStatus.nextOpenText}.`);
        if (parts.length === 0) {
          parts.push("This branch is outside its opening hours right now.");
        }
        descEl.textContent = parts.join(" ");
      } else {
        titleEl.textContent = "We are currently closed for orders";
        descEl.textContent =
          "Our kitchen is not accepting new orders right now. Please check back during opening hours.";
      }
    }
  }

  updatePlaceOrderButton();
}

function updatePlaceOrderButton() {
  const btn = document.getElementById("placeOrder");
  const hint = document.getElementById("placeOrderHint");
  if (!btn || isSubmitting) return;

  let blockReason = "";
  if (isStoreClosed) {
    blockReason = storeClosedReason;
  } else if (hasUnavailableItems) {
    blockReason = "Remove unavailable items from your cart before ordering.";
  } else if (orderType === "delivery" && !deliveryPin) {
    blockReason = "Please set your delivery location pin on the map.";
  } else if (orderType === "delivery" && deliveryQuote && !deliveryQuote.ok) {
    blockReason = deliveryQuote.message || "Delivery is not available for this location.";
  }

  const disabled = Boolean(blockReason);
  btn.disabled = disabled;
  if (disabled) {
    btn.setAttribute("aria-disabled", "true");
    btn.title = blockReason;
    if (hint) {
      hint.textContent = blockReason;
      hint.hidden = false;
    }
  } else {
    btn.removeAttribute("aria-disabled");
    btn.removeAttribute("title");
    if (hint) {
      hint.textContent = "";
      hint.hidden = true;
    }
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

/* ---------- Totals (authoritative pricing via price_cart_lines) ---------- */
function formatPriceNoticeText(itemName, optionNames, oldPrice, newPrice) {
  const optLabel =
    Array.isArray(optionNames) && optionNames.length > 0
      ? ` (${optionNames.join(", ")})`
      : "";
  return `${itemName}${optLabel}: ${formatPrice(oldPrice)} is now ${formatPrice(newPrice)}`;
}

function getOptionDisplayName(issue, entry) {
  if (issue && typeof issue.option_name === "string" && issue.option_name.trim()) {
    return issue.option_name.trim();
  }
  if (issue && issue.option_id != null && entry && Array.isArray(entry.optionIds)) {
    const idx = entry.optionIds.indexOf(Number(issue.option_id));
    if (idx !== -1 && Array.isArray(entry.optionNames) && entry.optionNames[idx]) {
      return entry.optionNames[idx];
    }
  }
  return "This option";
}

function formatCheckoutIssueMessage(issue, entry, branchName) {
  const code = typeof issue === "string" ? issue : issue?.code;
  const optName = getOptionDisplayName(issue, entry);
  switch (code) {
    case "option_removed":
      return `${optName} is no longer offered`;
    case "option_inactive":
    case "option_unavailable_branch":
      return `${optName} is not available at this branch right now`;
    case "option_no_price":
    case "option_invalid_price":
      return `${optName} cannot be ordered right now`;
    case "group_rules_changed":
      return "Please choose your options again";
    case "duplicate_option":
      return `${optName} was selected more than once`;
    case "item_missing":
      return "This item is no longer on the menu";
    case "item_unavailable":
      return "Sorry, this item is currently sold out";
    case "item_unavailable_branch":
      return `Not available at ${branchName}`;
    default:
      return "Please review this item";
  }
}

function isOptionIssueCode(code) {
  return (
    code === "option_removed" ||
    code === "option_inactive" ||
    code === "option_unavailable_branch" ||
    code === "option_no_price" ||
    code === "option_invalid_price" ||
    code === "group_rules_changed" ||
    code === "duplicate_option"
  );
}

async function refreshCartPricing(branchId) {
  const cart = getCart();
  pricedCartMap = new Map();
  priceNotices = [];
  pricingWarning = "";

  if (!branchId || cart.length === 0 || typeof priceCartLines !== "function") {
    return;
  }

  const rpcInput = cart.map((entry) => ({
    line_ref: entry.key,
    item_id: Number(entry.id),
    quantity: Number(entry.quantity),
    option_ids: Array.isArray(entry.optionIds) ? entry.optionIds : [],
    expected_unit_price:
      entry.displayUnitPrice !== null && entry.displayUnitPrice !== undefined
        ? entry.displayUnitPrice
        : null,
  }));

  const res = await priceCartLines(branchId, rpcInput);
  if (!res || res.error || !Array.isArray(res.lines)) {
    pricingWarning =
      "Could not verify the latest prices right now. Final prices will be confirmed when you place your order.";
    return;
  }

  const cartByKey = new Map(cart.map((e) => [e.key, e]));
  for (const rpcLine of res.lines) {
    if (!rpcLine || rpcLine.line_ref == null) continue;
    const key = String(rpcLine.line_ref);
    pricedCartMap.set(key, rpcLine);

    const entry = cartByKey.get(key);
    if (!entry) continue;

    if (typeof rpcLine.unit_price === "number" && Number.isFinite(rpcLine.unit_price)) {
      const oldPrice = entry.displayUnitPrice;
      const newPrice = rpcLine.unit_price;
      if (oldPrice === null || oldPrice === undefined) {
        updateCartLinePrice(key, newPrice);
      } else if (oldPrice !== newPrice) {
        const menuItem = getItemById(menu, entry.id);
        const itemName = rpcLine.item_name || (menuItem ? menuItem.name : "Item");
        priceNotices.push(
          formatPriceNoticeText(itemName, entry.optionNames, oldPrice, newPrice)
        );
        updateCartLinePrice(key, newPrice);
      }
    }
  }
}

function computeTotals() {
  lines = getCart()
    .map((entry) => {
      const item = getItemById(menu, entry.id);
      const rpcLine = pricedCartMap.get(entry.key) || null;
      if (!item && !rpcLine) return null;

      const qty = Number(entry.quantity) || 0;
      const rpcIssues = rpcLine && Array.isArray(rpcLine.issues) ? rpcLine.issues : [];
      const overrideIssues =
        serverInvalidLines && serverInvalidLines.has(entry.key)
          ? serverInvalidLines.get(entry.key)
          : [];
      const rawIssues = overrideIssues.length > 0 ? overrideIssues : rpcIssues;
      const blockingIssues = rawIssues.filter((i) => {
        const code = typeof i === "string" ? i : i?.code;
        return code !== "price_changed";
      });

      const hasRpcPrice =
        rpcLine && typeof rpcLine.unit_price === "number" && Number.isFinite(rpcLine.unit_price);
      const fallbackPrice = item
        ? item.effectivePrice != null
          ? item.effectivePrice
          : item.price
        : entry.displayUnitPrice || 0;
      const unitPrice = hasRpcPrice ? rpcLine.unit_price : fallbackPrice;
      const lineTotal =
        hasRpcPrice &&
        typeof rpcLine.line_total === "number" &&
        Number.isFinite(rpcLine.line_total)
          ? rpcLine.line_total
          : unitPrice * qty;

      const itemAvailable = item ? item.effectiveAvailable !== false : true;
      const hasBlockingIssue = blockingIssues.length > 0 || !itemAvailable;

      return {
        key: entry.key,
        id: item ? item.id : entry.id,
        name: (rpcLine && rpcLine.item_name) || (item ? item.name : "Item"),
        optionIds: Array.isArray(entry.optionIds) ? entry.optionIds : [],
        optionNames: Array.isArray(entry.optionNames) ? entry.optionNames : [],
        note: typeof entry.note === "string" ? entry.note : "",
        displayUnitPrice: entry.displayUnitPrice,
        price: unitPrice,
        available: !hasBlockingIssue,
        blockingIssues,
        quantity: qty,
        lineTotal,
      };
    })
    .filter(Boolean);

  hasUnavailableItems = lines.some((l) => !l.available);
  subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);

  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;

  if (orderType === "delivery") {
    if (deliveryPin) {
      deliveryQuote = computeDeliveryQuote(
        activeBranch,
        deliveryPin.lat,
        deliveryPin.lng,
        subtotal
      );
      deliveryFee = deliveryQuote.ok ? deliveryQuote.fee : 0;
    } else {
      deliveryQuote = null;
      deliveryFee = 0;
    }
  } else {
    deliveryQuote = null;
    deliveryFee = 0;
  }

  const discount = isPromoEnabled() && appliedPromo ? Number(appliedPromo.discount) || 0 : 0;
  total = Math.max(0, subtotal - discount) + deliveryFee;
}

/* ---------- Render ---------- */
function ensureSummaryAlertPanel() {
  const summaryEl = document.getElementById("summary");
  if (!summaryEl) return null;
  let panel = document.getElementById("summaryAlerts");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "summaryAlerts";
    panel.className = "summary-alerts";
    const listEl = document.getElementById("summaryList");
    if (listEl && listEl.parentNode === summaryEl) {
      summaryEl.insertBefore(panel, listEl);
    } else {
      summaryEl.appendChild(panel);
    }
  }
  return panel;
}

function renderSummaryAlerts(branchName) {
  const panel = ensureSummaryAlertPanel();
  if (!panel) return;
  panel.textContent = "";

  if (pricingWarning) {
    const warn = document.createElement("div");
    warn.className = "checkout-notice";
    warn.setAttribute("role", "status");
    warn.style.marginBottom = "10px";
    warn.style.fontSize = "0.86rem";
    warn.textContent = pricingWarning;
    panel.appendChild(warn);
  }

  if (priceNotices.length > 0) {
    const box = document.createElement("div");
    box.className = "checkout-notice";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    box.style.marginBottom = "10px";
    box.style.fontSize = "0.88rem";

    const heading = document.createElement("strong");
    heading.textContent = "Prices updated:";
    box.appendChild(heading);

    const ul = document.createElement("ul");
    ul.style.margin = "6px 0 0";
    ul.style.paddingLeft = "18px";
    priceNotices.forEach((msg) => {
      const li = document.createElement("li");
      li.textContent = msg;
      ul.appendChild(li);
    });
    box.appendChild(ul);
    panel.appendChild(box);
  }

  const issueLines = lines.filter((l) => l.blockingIssues && l.blockingIssues.length > 0);
  if (issueLines.length > 0) {
    const box = document.createElement("div");
    box.className = "form-error";
    box.setAttribute("role", "alert");
    box.style.marginBottom = "12px";

    const heading = document.createElement("strong");
    heading.textContent = "Please update these items before ordering:";
    box.appendChild(heading);

    issueLines.forEach((line) => {
      const row = document.createElement("div");
      row.style.marginTop = "8px";
      row.style.paddingTop = "8px";
      row.style.borderTop = "1px solid rgba(0,0,0,0.08)";

      const title = document.createElement("div");
      title.style.fontWeight = "600";
      title.textContent = line.name;
      row.appendChild(title);

      const ul = document.createElement("ul");
      ul.style.margin = "4px 0 6px";
      ul.style.paddingLeft = "18px";
      let hasOptionProblem = false;
      line.blockingIssues.forEach((issue) => {
        const code = typeof issue === "string" ? issue : issue?.code;
        if (isOptionIssueCode(code)) hasOptionProblem = true;
        const li = document.createElement("li");
        li.textContent = formatCheckoutIssueMessage(issue, line, branchName);
        ul.appendChild(li);
      });
      row.appendChild(ul);

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "8px";
      actions.style.flexWrap = "wrap";

      if (hasOptionProblem) {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "btn btn-ghost";
        editBtn.style.padding = "4px 10px";
        editBtn.style.fontSize = "0.84rem";
        editBtn.dataset.editOptionsKey = line.key;
        editBtn.textContent = "Choose options";
        actions.appendChild(editBtn);
      }

      const remBtn = document.createElement("button");
      remBtn.type = "button";
      remBtn.className = "summary-remove-btn";
      remBtn.dataset.removeKey = line.key;
      remBtn.textContent = "Remove";
      actions.appendChild(remBtn);

      row.appendChild(actions);
      box.appendChild(row);
    });

    panel.appendChild(box);
  }
}

function renderSummary() {
  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;
  const branchName = activeBranch ? String(activeBranch.name || "").trim() : "this branch";

  renderSummaryAlerts(branchName);

  document.getElementById("summaryList").innerHTML = lines
    .map(
      (l) => `
      <li class="summary-item${l.available ? "" : " summary-item--unavailable"}" data-line-key="${escapeHTML(l.key)}">
        <div class="summary-item-main">
          <span class="name">${escapeHTML(l.name)} <span class="qty">× ${Number(l.quantity)}</span></span>
          ${
            l.optionNames.length > 0
              ? `<span class="cart-item-options">${escapeHTML(l.optionNames.join(", "))}</span>`
              : ""
          }
          ${
            l.note
              ? `<span class="cart-item-note">Note: ${escapeHTML(l.note)}</span>`
              : ""
          }
          ${
            l.available
              ? ""
              : `<div class="summary-item-unavailable">${
                  l.blockingIssues.length > 0
                    ? escapeHTML(formatCheckoutIssueMessage(l.blockingIssues[0], l, branchName))
                    : `Not available at ${escapeHTML(branchName)}`
                } <button type="button" class="summary-remove-btn" data-remove-key="${escapeHTML(l.key)}">Remove</button></div>`
          }
        </div>
        <span class="total">${formatPrice(l.lineTotal)}</span>
      </li>`
    )
    .join("");

  let feeText = "FREE";
  if (orderType === "pickup") {
    feeText = "FREE";
  } else if (!deliveryPin) {
    feeText = "Set your pin";
  } else if (deliveryQuote && deliveryQuote.ok) {
    feeText = deliveryQuote.fee === 0 ? "FREE" : formatPrice(deliveryQuote.fee);
  } else {
    feeText = "Not available";
  }

  document.getElementById("summarySubtotal").textContent = formatPrice(subtotal);
  document.getElementById("summaryFee").textContent = feeText;

  const discount = isPromoEnabled() && appliedPromo ? Number(appliedPromo.discount) || 0 : 0;
  const discountRow = document.getElementById("summaryDiscountRow");
  const discountLabel = document.getElementById("summaryDiscountLabel");
  const discountEl = document.getElementById("summaryDiscount");
  if (discountRow && discountLabel && discountEl) {
    if (discount > 0 && appliedPromo) {
      discountLabel.textContent = `Discount (${appliedPromo.code})`;
      discountEl.textContent = `-${formatPrice(discount)}`;
      discountRow.hidden = false;
    } else {
      discountRow.hidden = true;
    }
  }

  document.getElementById("summaryTotal").textContent = formatPrice(total);
  const placeOrderTotalEl = document.getElementById("placeOrderTotal");
  if (placeOrderTotalEl) placeOrderTotalEl.textContent = formatPrice(total);
  renderZoneStatus(activeBranch);
  renderBranchSuggestion(activeBranch);
  updatePlaceOrderButton();
}

function renderZoneStatus(activeBranch) {
  const el = document.getElementById("zoneStatus");
  if (!el) return;

  if (orderType !== "delivery" || !deliveryPin || !deliveryQuote) {
    el.textContent = "";
    el.classList.remove("is-error");
    el.hidden = true;
    return;
  }

  const branchName = activeBranch ? String(activeBranch.name || "").trim() : "this branch";
  el.hidden = false;

  if (deliveryQuote.ok) {
    el.classList.remove("is-error");
    const feePart =
      deliveryQuote.fee === 0
        ? "Free delivery"
        : `Delivery fee: ${formatPrice(deliveryQuote.fee)}`;
    el.textContent = `Distance from ${branchName}: ${deliveryQuote.distanceKm.toFixed(1)} km (straight line). ${feePart}`;
  } else {
    el.classList.add("is-error");
    el.textContent = deliveryQuote.message;
  }
}

function renderBranchSuggestion(activeBranch) {
  const el = document.getElementById("branchSuggestion");
  if (!el) return;

  el.textContent = "";
  el.hidden = true;

  const isMulti =
    window.BranchStore &&
    typeof BranchStore.isMultiMode === "function" &&
    BranchStore.isMultiMode();

  if (
    !isMulti ||
    orderType !== "delivery" ||
    !deliveryPin ||
    !deliveryQuote ||
    deliveryQuote.ok ||
    deliveryQuote.code !== "out_of_zone" ||
    typeof BranchStore.getAllBranches !== "function"
  ) {
    return;
  }

  const all = BranchStore.getAllBranches();
  const activeId = activeBranch ? Number(activeBranch.id) : null;
  let nearest = null;

  for (let i = 0; i < all.length; i++) {
    const b = all[i];
    if (!b || (activeId !== null && Number(b.id) === activeId)) continue;
    if (b.accepting_orders === false) continue;
    if (typeof window.getBranchOpenStatus === "function" && !window.getBranchOpenStatus(b).isOpen) {
      continue;
    }

    const bLat = toFiniteCoord(b.lat);
    const bLng = toFiniteCoord(b.lng);
    const maxKm = Number(b.max_delivery_km);
    if (bLat === null || bLng === null || !Number.isFinite(maxKm) || maxKm <= 0) continue;

    const distKm =
      Math.round(haversineKm(bLat, bLng, deliveryPin.lat, deliveryPin.lng) * 100) / 100;
    if (distKm <= maxKm) {
      if (!nearest || distKm < nearest.distKm) {
        nearest = { branch: b, distKm };
      }
    }
  }

  if (!nearest) return;

  const currentName = activeBranch ? String(activeBranch.name || "").trim() : "this branch";
  const closerName = String(nearest.branch.name || "").trim();

  const text = document.createElement("span");
  text.className = "branch-suggestion-text";
  text.textContent = `You are outside ${currentName} zone, but inside ${closerName} (${nearest.distKm.toFixed(1)} km).`;

  const switchBtn = document.createElement("button");
  switchBtn.type = "button";
  switchBtn.className = "btn btn-sm btn-primary branch-suggestion-btn";
  switchBtn.textContent = `Switch to ${closerName}`;
  switchBtn.addEventListener("click", () => {
    if (window.BranchStore && typeof BranchStore.selectBranchById === "function") {
      BranchStore.selectBranchById(nearest.branch.id);
    }
  });

  el.appendChild(text);
  el.appendChild(switchBtn);
  el.hidden = false;
}

function bindSummaryEvents() {
  const summaryEl = document.getElementById("summary");
  if (!summaryEl) return;
  summaryEl.addEventListener("click", async (e) => {
    const editBtn = e.target.closest("[data-edit-options-key]");
    if (editBtn) {
      const key = editBtn.dataset.editOptionsKey;
      const entry = getCart().find((c) => c.key === key);
      const item = entry ? getItemById(menu, entry.id) : null;
      const activeBranch =
        window.BranchStore && typeof BranchStore.getActiveBranch === "function"
          ? BranchStore.getActiveBranch()
          : null;
      if (entry && item && activeBranch && typeof window.openOptionsPicker === "function") {
        window.openOptionsPicker(item, activeBranch.id, {
          initial: {
            optionIds: entry.optionIds,
            note: entry.note,
            submitLabel: "Update options",
            deferSave: true,
          },
          onSave: async (saved) => {
            const prevQty = entry.quantity;
            removeCartLine(entry.key);
            addCartLine(entry.id, prevQty, {
              optionIds: saved.optionIds,
              optionNames: saved.optionNames,
              note: saved.note,
              displayUnitPrice: saved.displayUnitPrice,
            });
            serverInvalidLines = null;
            await refreshCartPricing(activeBranch.id);
            computeTotals();
            renderSummary();
            schedulePromoRevalidation();
          },
        });
      }
      return;
    }

    const remBtn = e.target.closest("[data-remove-key], [data-remove-item]");
    if (!remBtn) return;
    if (remBtn.dataset.removeKey) {
      removeCartLine(remBtn.dataset.removeKey);
    } else {
      setCartQuantity(remBtn.dataset.removeItem, 0);
    }
    if (getCartCount() === 0) {
      renderEmptyCheckout();
      return;
    }
    const activeBranch =
      window.BranchStore && typeof BranchStore.getActiveBranch === "function"
        ? BranchStore.getActiveBranch()
        : null;
    serverInvalidLines = null;
    await refreshCartPricing(activeBranch ? activeBranch.id : null);
    computeTotals();
    renderSummary();
    schedulePromoRevalidation();
  });
}

/* ---------- Promo code UI ---------- */
function isPromoEnabled() {
  return Boolean(
    window.BranchStore &&
      typeof BranchStore.isPromoEnabled === "function" &&
      BranchStore.isPromoEnabled()
  );
}

function setPromoMessage(text, variant) {
  const msgEl = document.getElementById("promoMessage");
  if (!msgEl) return;
  msgEl.textContent = text || "";
  msgEl.classList.remove("is-success", "is-error");
  if (variant === "success") msgEl.classList.add("is-success");
  if (variant === "error") msgEl.classList.add("is-error");
}

function clearAppliedPromoState(clearInput) {
  appliedPromo = null;
  if (promoRevalidateTimer) {
    clearTimeout(promoRevalidateTimer);
    promoRevalidateTimer = null;
  }
  promoCheckSeq += 1;

  const inputEl = document.getElementById("promoInput");
  const removeBtn = document.getElementById("promoRemoveBtn");
  if (inputEl) {
    inputEl.readOnly = false;
    if (clearInput) inputEl.value = "";
  }
  if (removeBtn) removeBtn.hidden = true;
}

function initPromoUI() {
  if (!isPromoEnabled()) return;

  const box = document.getElementById("promoBox");
  const inputEl = document.getElementById("promoInput");
  const applyBtn = document.getElementById("promoApplyBtn");
  const removeBtn = document.getElementById("promoRemoveBtn");
  if (!box || !inputEl || !applyBtn || !removeBtn) return;

  box.hidden = false;

  applyBtn.addEventListener("click", async () => {
    const code = inputEl.value.trim().toUpperCase();
    inputEl.value = code;

    if (!code) {
      appliedPromo = null;
      setPromoMessage("Please enter a promo code.", "error");
      computeTotals();
      renderSummary();
      return;
    }

    const activeBranch =
      window.BranchStore && typeof BranchStore.getActiveBranch === "function"
        ? BranchStore.getActiveBranch()
        : null;
    if (!activeBranch || !activeBranch.id) {
      appliedPromo = null;
      setPromoMessage("Please select a branch first.", "error");
      computeTotals();
      renderSummary();
      return;
    }

    if (promoRevalidateTimer) {
      clearTimeout(promoRevalidateTimer);
      promoRevalidateTimer = null;
    }
    const reqSeq = ++promoCheckSeq;
    applyBtn.disabled = true;

    try {
      const res = await fetch("/api/check-promo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          code,
          subtotal,
          branch_id: activeBranch.id,
        }),
      });
      const data = await readJson(res);
      if (reqSeq !== promoCheckSeq) return;

      if (res.ok && data && data.valid) {
        appliedPromo = { code: data.code, discount: data.discount };
        setPromoMessage(
          `Code ${data.code} applied. You save ${formatPrice(data.discount)}.`,
          "success"
        );
        inputEl.readOnly = true;
        removeBtn.hidden = false;
      } else {
        appliedPromo = null;
        setPromoMessage(data?.error || "Could not apply promo code.", "error");
      }
      computeTotals();
      renderSummary();
    } catch (err) {
      if (reqSeq !== promoCheckSeq) return;
      console.error("Promo check failed:", err);
      appliedPromo = null;
      setPromoMessage(
        "Could not check the promo code right now. Please try again.",
        "error"
      );
      computeTotals();
      renderSummary();
    } finally {
      applyBtn.disabled = false;
    }
  });

  removeBtn.addEventListener("click", () => {
    clearAppliedPromoState(true);
    setPromoMessage("", "");
    computeTotals();
    renderSummary();
  });
}

function schedulePromoRevalidation() {
  if (!isPromoEnabled() || !appliedPromo) return;
  if (promoRevalidateTimer) clearTimeout(promoRevalidateTimer);
  const codeToCheck = appliedPromo.code;
  promoRevalidateTimer = setTimeout(() => {
    revalidateAppliedPromo(codeToCheck);
  }, 300);
}

async function revalidateAppliedPromo(codeToCheck) {
  if (!isPromoEnabled() || !appliedPromo || appliedPromo.code !== codeToCheck) return;

  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;
  if (!activeBranch || !activeBranch.id) {
    clearAppliedPromoState(false);
    setPromoMessage("Please select a branch first.", "error");
    computeTotals();
    renderSummary();
    return;
  }

  const reqSeq = ++promoCheckSeq;
  try {
    const res = await fetch("/api/check-promo", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        code: codeToCheck,
        subtotal,
        branch_id: activeBranch.id,
      }),
    });
    const data = await readJson(res);
    if (reqSeq !== promoCheckSeq || !appliedPromo) return;

    if (res.ok && data && data.valid) {
      appliedPromo = { code: data.code, discount: data.discount };
      setPromoMessage(
        `Code ${data.code} applied. You save ${formatPrice(data.discount)}.`,
        "success"
      );
    } else {
      clearAppliedPromoState(false);
      setPromoMessage(data?.error || "Promo code is no longer valid.", "error");
    }
    computeTotals();
    renderSummary();
  } catch (err) {
    if (reqSeq !== promoCheckSeq) return;
    console.error("Promo revalidation failed:", err);
  }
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

function updateZoneCircle(branch) {
  if (!deliveryMap || typeof window.L === "undefined") return null;
  if (zoneCircle) {
    zoneCircle.remove();
    zoneCircle = null;
  }
  const coords = getBranchCoords(branch);
  const maxKm = branch ? Number(branch.max_delivery_km) : NaN;
  if (!coords || !Number.isFinite(maxKm) || maxKm <= 0) return null;

  zoneCircle = L.circle(coords, {
    radius: maxKm * 1000,
    interactive: false,
    weight: 2,
    fillOpacity: 0.06,
  }).addTo(deliveryMap);
  return zoneCircle;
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
  if (getCartCount() > 0) {
    computeTotals();
    renderSummary();
  }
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
  updateZoneCircle(activeBranch);
  if (!deliveryPin && zoneCircle) {
    deliveryMap.fitBounds(zoneCircle.getBounds());
  }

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

    if (orderType === "delivery" && deliveryPin && deliveryQuote && !deliveryQuote.ok) {
      showFormError(deliveryQuote.message || "Delivery is not available for this location.");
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
  if (
    isSubmitting ||
    isStoreClosed ||
    hasUnavailableItems ||
    (orderType === "delivery" && (!deliveryPin || (deliveryQuote && !deliveryQuote.ok)))
  ) {
    return;
  }
  const turnstileToken = window.turnstile?.getResponse();
  if (!turnstileToken) {
    showFormError("Please complete the security check and try again.");
    return;
  }
  isSubmitting = true;

  const btn = document.getElementById("placeOrder");
  const originalLabel = btn.innerHTML;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.textContent = "Checking availability…";

  try {
    if (window.BranchStore && typeof BranchStore.refreshActiveBranch === "function") {
      await BranchStore.refreshActiveBranch();
    }
  } catch (e) {
    /* ignore refresh error; server will enforce authoritatively */
  }
  applyStoreStatus();
  if (isStoreClosed) {
    isSubmitting = false;
    btn.removeAttribute("aria-busy");
    btn.innerHTML = originalLabel;
    updatePlaceOrderButton();
    showFormError(storeClosedReason);
    return;
  }

  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;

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
    turnstile_token: turnstileToken,
    items: lines.map((l) => ({
      id: Number(l.id),
      qty: Number(l.quantity),
      option_ids: Array.isArray(l.optionIds) ? l.optionIds : [],
      note: l.note || "",
      expected_unit_price:
        l.displayUnitPrice !== null && l.displayUnitPrice !== undefined
          ? l.displayUnitPrice
          : null,
    })),
    ...(orderType === "delivery" && deliveryPin
      ? { lat: deliveryPin.lat, lng: deliveryPin.lng }
      : {}),
    ...(isPromoEnabled() && appliedPromo ? { promo_code: appliedPromo.code } : {}),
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
      if (res.status === 409 && data?.code === "price_changed" && Array.isArray(data.lines)) {
        priceNotices = [];
        const cartNow = getCart();
        data.lines.forEach((changed) => {
          const entry =
            cartNow[Number(changed.line_ref)] ||
            cartNow.find((c) => Number(c.id) === Number(changed.item_id));
          const oldPrice = changed.expected_unit_price;
          const newPrice = changed.unit_price;
          const itemName =
            changed.item_name ||
            (entry ? getItemById(menu, entry.id)?.name : "") ||
            "Item";
          if (oldPrice !== null && oldPrice !== undefined && oldPrice !== newPrice) {
            priceNotices.push(
              formatPriceNoticeText(itemName, entry ? entry.optionNames : [], oldPrice, newPrice)
            );
          }
          if (entry && typeof newPrice === "number" && Number.isFinite(newPrice)) {
            updateCartLinePrice(entry.key, newPrice);
            const existingRpc = pricedCartMap.get(entry.key) || {};
            pricedCartMap.set(entry.key, {
              ...existingRpc,
              line_ref: entry.key,
              item_id: entry.id,
              item_name: itemName,
              unit_price: newPrice,
              line_total: newPrice * entry.quantity,
            });
          }
        });
        computeTotals();
        renderSummary();
        schedulePromoRevalidation();
        const alertsEl = document.getElementById("summaryAlerts");
        if (alertsEl) alertsEl.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      if (res.status === 409 && data?.code === "cart_invalid" && Array.isArray(data.lines)) {
        serverInvalidLines = new Map();
        const cartNow = getCart();
        data.lines.forEach((badLine) => {
          const entry =
            cartNow[Number(badLine.line_ref)] ||
            cartNow.find((c) => Number(c.id) === Number(badLine.item_id));
          if (entry) {
            serverInvalidLines.set(entry.key, Array.isArray(badLine.issues) ? badLine.issues : []);
          }
        });
        computeTotals();
        renderSummary();
        const alertsEl = document.getElementById("summaryAlerts");
        if (alertsEl) alertsEl.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      if (res.status === 400 && data?.code === "promo_invalid" && isPromoEnabled()) {
        clearAppliedPromoState(false);
        setPromoMessage(data.error || "Promo code is not valid.", "error");
        computeTotals();
        renderSummary();
        const promoBox = document.getElementById("promoBox");
        if (promoBox) promoBox.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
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
      window.turnstile?.reset();
      btn.removeAttribute("aria-busy");
      btn.innerHTML = originalLabel;
      const totalSpan = document.getElementById("placeOrderTotal");
      if (totalSpan) totalSpan.textContent = formatPrice(total);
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
