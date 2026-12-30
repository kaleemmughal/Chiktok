/* ============================================================
   Dera Karahi — My Orders & Saved Addresses (my-orders.html)
   ============================================================ */

(function () {
  "use strict";

  const PAGE_SIZE = 20;

  const STATUS_META = {
    received: { label: "Received", modifier: "received" },
    accepted: { label: "Accepted", modifier: "accepted" },
    preparing: { label: "Preparing", modifier: "preparing" },
    out_for_delivery: { label: "Out for Delivery", modifier: "out-for-delivery" },
    delivered: { label: "Delivered", modifier: "delivered" },
    rejected: { label: "Rejected", modifier: "rejected" },
  };

  let currentUser = null;
  let branchMode = "single";
  let ordersOffset = 0;
  let isLoadingOrders = false;

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    const yearEl = document.getElementById("year");
    if (yearEl) yearEl.textContent = new Date().getFullYear();
    updateCartBadge();

    if (!window.DeraAuth || typeof DeraAuth.getSignedInProfile !== "function") {
      showGlobalError("Authentication is unavailable right now. Please refresh and try again.");
      return;
    }

    const ctx = await DeraAuth.getSignedInProfile();
    if (!ctx) {
      window.location.replace("login.html?redirect=profile.html");
      return;
    }
    currentUser = ctx.user;

    bindLoadMore();
    bindAddressForm();

    await Promise.all([loadBranchMode(), loadOrders(true), loadAddresses()]);
  }

  /* ---------- Banners ---------- */
  function showGlobalNotice(message) {
    const el = document.getElementById("myoNotice");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function showGlobalError(message) {
    const el = document.getElementById("myoError");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function clearGlobalMessages() {
    const notice = document.getElementById("myoNotice");
    const error = document.getElementById("myoError");
    if (notice) {
      notice.textContent = "";
      notice.hidden = true;
    }
    if (error) {
      error.textContent = "";
      error.hidden = true;
    }
  }

  /* ---------- Settings ---------- */
  async function loadBranchMode() {
    if (!window.supabaseClient) return;
    try {
      const { data, error } = await supabaseClient
        .from("settings")
        .select("value")
        .eq("key", "branch_mode")
        .maybeSingle();

      if (!error && data && data.value === "multi") {
        branchMode = "multi";
      } else {
        branchMode = "single";
      }
    } catch (err) {
      console.warn("Could not load branch_mode setting:", err);
      branchMode = "single";
    }
  }

  /* ---------- Orders ---------- */
  function bindLoadMore() {
    const btn = document.getElementById("myoLoadMoreBtn");
    if (!btn) return;
    btn.addEventListener("click", () => {
      if (!isLoadingOrders) loadOrders(false);
    });
  }

  async function loadOrders(reset) {
    const listEl = document.getElementById("myoOrdersList");
    const wrapEl = document.getElementById("myoLoadMoreWrap");
    const loadMoreBtn = document.getElementById("myoLoadMoreBtn");
    if (!listEl || !window.supabaseClient || !currentUser) return;

    if (reset) {
      ordersOffset = 0;
      listEl.textContent = "";
      const loadingP = document.createElement("p");
      loadingP.className = "myo-loading";
      loadingP.textContent = "Loading your orders…";
      listEl.appendChild(loadingP);
      if (wrapEl) wrapEl.hidden = true;
    }

    isLoadingOrders = true;
    if (loadMoreBtn) {
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = "Loading…";
    }

    try {
      const from = ordersOffset;
      const to = ordersOffset + PAGE_SIZE - 1;

      const { data, error } = await supabaseClient
        .from("orders")
        .select(
          "id, order_number, tracking_token, status, order_type, subtotal, delivery_fee, discount, total, created_at, branch_id, branches(id, name, city), order_items(menu_item_id, name, quantity, unit_price, options, note)"
        )
        .eq("user_id", currentUser.id)
        .order("created_at", { ascending: false })
        .range(from, to);

      if (error) throw error;

      const rows = Array.isArray(data) ? data : [];

      if (reset) {
        listEl.textContent = "";
        if (rows.length === 0) {
          renderEmptyOrders(listEl);
          if (wrapEl) wrapEl.hidden = true;
          return;
        }
      }

      const availability = await loadItemAvailability(rows);

      rows.forEach((order) => {
        listEl.appendChild(buildOrderCard(order, availability));
      });

      ordersOffset += rows.length;
      if (wrapEl) {
        wrapEl.hidden = rows.length < PAGE_SIZE;
      }
    } catch (err) {
      console.error("Failed to load orders:", err);
      if (reset) {
        listEl.textContent = "";
      }
      showGlobalError("Could not load your orders right now. Please refresh and try again.");
    } finally {
      isLoadingOrders = false;
      if (loadMoreBtn) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = "Load more";
      }
    }
  }

  function renderEmptyOrders(container) {
    const empty = document.createElement("div");
    empty.className = "empty-state myo-empty";

    const emoji = document.createElement("span");
    emoji.className = "emoji";
    emoji.setAttribute("aria-hidden", "true");
    emoji.textContent = "🍲";

    const heading = document.createElement("h3");
    heading.textContent = "No orders yet";

    const desc = document.createElement("p");
    desc.textContent = "Once you place an order while signed in, it will appear here.";

    const link = document.createElement("a");
    link.href = "index.html";
    link.className = "btn btn-primary";
    link.textContent = "Browse Menu";

    empty.append(emoji, heading, desc, link);
    container.appendChild(empty);
  }

  function formatKarachiDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("en-PK", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }

  async function loadItemAvailability(orders) {
    const ids = new Set();
    orders.forEach((order) => {
      const items = Array.isArray(order.order_items) ? order.order_items : [];
      items.forEach((item) => {
        if (item && item.menu_item_id != null) {
          ids.add(item.menu_item_id);
        }
      });
    });

    if (ids.size === 0 || !window.supabaseClient) return new Map();

    try {
      const { data, error } = await supabaseClient
        .from("menu_items")
        .select("id, is_available")
        .in("id", Array.from(ids));

      if (error) throw error;

      const map = new Map();
      (data || []).forEach((row) => {
        map.set(String(row.id), row.is_available !== false);
      });
      return map;
    } catch (err) {
      console.warn("Could not load menu item availability:", err);
      return new Map();
    }
  }

  function buildOrderCard(order, availability) {
    const card = document.createElement("article");
    card.className = "myo-card";

    // Top row: order number, date, status badge
    const head = document.createElement("div");
    head.className = "myo-card-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "myo-card-title-wrap";

    const orderNum = document.createElement("h3");
    orderNum.className = "myo-order-number";
    orderNum.textContent = "#" + String(order.order_number || "");

    const dateEl = document.createElement("time");
    dateEl.className = "myo-order-date";
    if (order.created_at) dateEl.dateTime = order.created_at;
    dateEl.textContent = formatKarachiDate(order.created_at);

    titleWrap.append(orderNum, dateEl);

    const statusInfo = STATUS_META[order.status] || {
      label: String(order.status || "Received"),
      modifier: "received",
    };
    const statusBadge = document.createElement("span");
    statusBadge.className = "myo-status myo-status--" + statusInfo.modifier;
    statusBadge.textContent = statusInfo.label;

    head.append(titleWrap, statusBadge);
    card.appendChild(head);

    // Meta row: order type + branch badge
    const meta = document.createElement("div");
    meta.className = "myo-card-meta";

    const typeBadge = document.createElement("span");
    typeBadge.className = "myo-meta-pill";
    typeBadge.textContent =
      order.order_type === "pickup" ? "Pickup" : "Delivery";
    meta.appendChild(typeBadge);

    if (order.branches === null) {
      const inactiveBadge = document.createElement("span");
      inactiveBadge.className = "myo-branch-badge myo-branch-badge--unavailable";
      inactiveBadge.textContent = "Branch no longer available";
      meta.appendChild(inactiveBadge);
    } else if (branchMode === "multi" && order.branches) {
      const bName = String(order.branches.name || "").trim();
      const bCity = String(order.branches.city || "").trim();
      const label = bCity ? `${bName}, ${bCity}` : bName;
      if (label) {
        const branchBadge = document.createElement("span");
        branchBadge.className = "myo-branch-badge";
        branchBadge.textContent = label;
        meta.appendChild(branchBadge);
      }
    }

    card.appendChild(meta);

    // Items list
    const itemsList = document.createElement("ul");
    itemsList.className = "myo-items-list";
    const items = Array.isArray(order.order_items) ? order.order_items : [];
    items.forEach((item) => {
      const li = document.createElement("li");
      li.className = "myo-item-row";
      li.textContent = `${Number(item.quantity) || 1} × ${String(item.name || "")}`;

      const available = availability
        ? availability.get(String(item.menu_item_id))
        : undefined;
      if (available === false) {
        li.classList.add("myo-item-row--unavailable");
        const note = document.createElement("span");
        note.className = "myo-item-unavailable-note";
        note.textContent = " (unavailable)";
        li.appendChild(note);
      }

      const optionLines =
        typeof formatOrderItemOptions === "function"
          ? formatOrderItemOptions(item.options)
          : [];
      const itemNote = typeof item.note === "string" ? item.note.trim() : "";

      optionLines.forEach((lineText) => {
        const optEl = document.createElement("div");
        optEl.className = "myo-item-option";
        optEl.style.fontSize = "0.9rem";
        optEl.style.lineHeight = "1.35";
        optEl.style.marginTop = "2px";
        optEl.textContent = lineText;
        li.appendChild(optEl);
      });

      if (itemNote) {
        const noteEl = document.createElement("div");
        noteEl.className = "myo-item-note";
        noteEl.style.fontSize = "0.9rem";
        noteEl.style.lineHeight = "1.35";
        noteEl.style.fontStyle = "italic";
        noteEl.style.marginTop = "2px";
        noteEl.textContent = "Note: " + itemNote;
        li.appendChild(noteEl);
      }

      itemsList.appendChild(li);
    });
    card.appendChild(itemsList);

    // Footer: total, Track link, Reorder button + note
    const foot = document.createElement("div");
    foot.className = "myo-card-foot";

    const totalWrap = document.createElement("div");
    totalWrap.className = "myo-total-wrap";

    const orderDiscount = Number(order.discount) || 0;
    if (orderDiscount > 0) {
      const discountLine = document.createElement("span");
      discountLine.className = "myo-discount-line";
      discountLine.textContent = "Discount: -" + formatPrice(orderDiscount);
      totalWrap.appendChild(discountLine);
    }

    const totalLabel = document.createElement("span");
    totalLabel.className = "myo-total-label";
    totalLabel.textContent = "Total";

    const totalValue = document.createElement("strong");
    totalValue.className = "myo-total-value";
    totalValue.textContent = formatPrice(order.total || 0);

    totalWrap.append(totalLabel, totalValue);

    const actions = document.createElement("div");
    actions.className = "myo-actions";

    if (order.tracking_token) {
      const trackLink = document.createElement("a");
      trackLink.className = "btn btn-ghost myo-btn-sm";
      trackLink.href = "track.html?token=" + encodeURIComponent(order.tracking_token);
      trackLink.textContent = "Track";
      actions.appendChild(trackLink);
    }

    const reorderWrap = document.createElement("div");
    reorderWrap.className = "myo-reorder-wrap";

    const reorderBtn = document.createElement("button");
    reorderBtn.type = "button";
    reorderBtn.className = "btn btn-primary myo-btn-sm";
    reorderBtn.textContent = "Reorder";
    reorderBtn.addEventListener("click", () => handleReorder(order, reorderBtn));

    const priceNote = document.createElement("span");
    priceNote.className = "myo-price-note";
    priceNote.textContent = "Current menu prices apply.";

    reorderWrap.append(reorderBtn, priceNote);
    actions.appendChild(reorderWrap);

    foot.append(totalWrap, actions);
    card.appendChild(foot);

    return card;
  }

  /* ---------- Reorder ---------- */
  async function handleReorder(order, btn) {
    clearGlobalMessages();

    const rawItems = Array.isArray(order.order_items) ? order.order_items : [];
    const validItems = rawItems.filter(
      (i) => i && i.menu_item_id != null && Number(i.quantity) > 0
    );

    if (validItems.length === 0) {
      showGlobalError("This order has no items that can be reordered.");
      return;
    }

    const originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Checking menu…";

    try {
      const uniqueIds = Array.from(
        new Set(validItems.map((i) => i.menu_item_id))
      );

      const { data, error } = await supabaseClient
        .from("menu_items")
        .select("id")
        .eq("is_available", true)
        .in("id", uniqueIds);

      if (error) throw error;

      const availableIds = new Set((data || []).map((row) => String(row.id)));
      const keptItems = validItems.filter((i) =>
        availableIds.has(String(i.menu_item_id))
      );
      const missingCount = validItems.length - keptItems.length;

      if (keptItems.length === 0) {
        showGlobalError("None of the items from this order are on the menu anymore.");
        return;
      }

      const skippedMessage =
        missingCount > 0
          ? `Some items in your previous order are currently unavailable and were not added to your cart. ` +
            `(${missingCount} ${missingCount === 1 ? "item" : "items"} skipped)`
          : "";

      if (getCart().length > 0) {
        const ok = window.confirm("Replace the items currently in your cart?");
        if (!ok) return;
      }

      if (skippedMessage) {
        showGlobalNotice(skippedMessage);
        setFlashMessage(skippedMessage);
      }

      saveCart([]);
      keptItems.forEach((i) => {
        const snapshot =
          i.options && typeof i.options === "object" && !Array.isArray(i.options)
            ? i.options
            : null;
        const groups = snapshot && Array.isArray(snapshot.groups) ? snapshot.groups : [];
        const optionIds = [];
        const optionNames = [];

        groups.forEach((group) => {
          if (!group || typeof group !== "object") return;
          const selections = Array.isArray(group.selections) ? group.selections : [];
          selections.forEach((sel) => {
            if (!sel || typeof sel !== "object") return;
            if (sel.option_id != null) {
              optionIds.push(sel.option_id);
            }
            const name = typeof sel.name === "string" ? sel.name.trim() : "";
            if (name) {
              optionNames.push(name);
            }
          });
        });

        const note = typeof i.note === "string" ? i.note : "";

        addCartLine(i.menu_item_id, Number(i.quantity), {
          optionIds,
          optionNames,
          note,
          displayUnitPrice: null,
        });
      });
      updateCartBadge();

      try {
        if (order.branches !== null && order.branch_id != null) {
          localStorage.setItem(BRANCH_KEY, String(order.branch_id));
        } else {
          localStorage.removeItem(BRANCH_KEY);
        }
      } catch (e) {
        /* storage unavailable — ignore */
      }

      window.location.href = "checkout.html";
    } catch (err) {
      console.error("Reorder failed:", err);
      showGlobalError("Could not check menu availability right now. Please try again.");
    } finally {
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }

  /* ---------- Saved Addresses ---------- */
  async function loadAddresses() {
    const listEl = document.getElementById("myoAddressesList");
    if (!listEl || !window.supabaseClient) return;

    try {
      const { data, error } = await supabaseClient
        .from("addresses")
        .select("id, label, city, address, lat, lng")
        .order("created_at", { ascending: false });

      if (error) throw error;

      const rows = Array.isArray(data) ? data : [];
      listEl.textContent = "";

      if (rows.length === 0) {
        const empty = document.createElement("p");
        empty.className = "myo-address-empty";
        empty.textContent = "No saved addresses yet.";
        listEl.appendChild(empty);
        return;
      }

      rows.forEach((addr) => {
        listEl.appendChild(buildAddressRow(addr));
      });
    } catch (err) {
      console.error("Failed to load addresses:", err);
      listEl.textContent = "";
      const errP = document.createElement("p");
      errP.className = "myo-address-empty";
      errP.textContent = "Could not load saved addresses.";
      listEl.appendChild(errP);
    }
  }

  function buildAddressRow(addr) {
    const row = document.createElement("div");
    row.className = "myo-address-row";

    const info = document.createElement("div");
    info.className = "myo-address-info";

    const top = document.createElement("div");
    top.className = "myo-address-top";

    const labelEl = document.createElement("strong");
    labelEl.className = "myo-address-label";
    labelEl.textContent = String(addr.label || "Home");
    top.appendChild(labelEl);

    if (addr.city) {
      const cityEl = document.createElement("span");
      cityEl.className = "myo-address-city";
      cityEl.textContent = String(addr.city);
      top.appendChild(cityEl);
    }

    const hasPin =
      addr.lat !== null &&
      addr.lat !== undefined &&
      addr.lat !== "" &&
      addr.lng !== null &&
      addr.lng !== undefined &&
      addr.lng !== "" &&
      Number.isFinite(Number(addr.lat)) &&
      Number.isFinite(Number(addr.lng));
    if (hasPin) {
      const pinEl = document.createElement("span");
      pinEl.className = "myo-address-pin";
      pinEl.textContent = "📍";
      pinEl.title = "Map pin saved";
      pinEl.setAttribute("aria-label", "Map pin saved");
      top.appendChild(pinEl);
    }

    const textEl = document.createElement("p");
    textEl.className = "myo-address-text";
    textEl.textContent = String(addr.address || "");

    info.append(top, textEl);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "myo-address-delete";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => handleDeleteAddress(addr, delBtn));

    row.append(info, delBtn);
    return row;
  }

  async function handleDeleteAddress(addr, btn) {
    const label = addr.label ? `"${addr.label}"` : "this saved address";
    if (!window.confirm(`Delete ${label}?`)) return;

    clearAddrFormError();
    btn.disabled = true;
    btn.textContent = "Deleting…";

    try {
      const { error } = await supabaseClient
        .from("addresses")
        .delete()
        .eq("id", addr.id);

      if (error) throw error;
      await loadAddresses();
    } catch (err) {
      console.error("Failed to delete address:", err);
      showAddrFormError("Could not delete that address. Please try again.");
      btn.disabled = false;
      btn.textContent = "Delete";
    }
  }

  function bindAddressForm() {
    const form = document.getElementById("myoAddressForm");
    if (!form) return;

    form.addEventListener("input", () => {
      clearAddrFormError();
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearAddrFormError();

      const labelInput = document.getElementById("addrLabel");
      const cityInput = document.getElementById("addrCity");
      const textInput = document.getElementById("addrText");
      const saveBtn = document.getElementById("myoSaveAddrBtn");

      const label = labelInput.value.trim() || "Home";
      const city = cityInput.value.trim();
      const address = textInput.value.trim();

      let valid = true;

      if (label.length > 30) {
        setAddrFieldError("addrLabel", "Label must be 30 characters or fewer.");
        valid = false;
      } else {
        clearAddrFieldError("addrLabel");
      }

      if (city.length > 60) {
        setAddrFieldError("addrCity", "City must be 60 characters or fewer.");
        valid = false;
      } else {
        clearAddrFieldError("addrCity");
      }

      if (address.length < 5) {
        setAddrFieldError("addrText", "Please enter at least 5 characters.");
        valid = false;
      } else if (address.length > 300) {
        setAddrFieldError("addrText", "Address must be 300 characters or fewer.");
        valid = false;
      } else {
        clearAddrFieldError("addrText");
      }

      if (!valid) return;

      const originalText = saveBtn.textContent;
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";

      try {
        const { error } = await supabaseClient.from("addresses").insert({
          label,
          city: city || null,
          address,
        });

        if (error) throw error;

        labelInput.value = "Home";
        cityInput.value = "";
        textInput.value = "";
        await loadAddresses();
      } catch (err) {
        console.error("Failed to save address:", err);
        const msg = String(err?.message || "");
        if (msg.includes("You can save up to 10 addresses.")) {
          showAddrFormError("You can save up to 10 addresses.");
        } else {
          showAddrFormError("Could not save your address. Please try again.");
        }
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = originalText;
      }
    });
  }

  function setAddrFieldError(name, message) {
    const field = document.querySelector(`[data-field="${name}"]`);
    const err = document.querySelector(`[data-error="${name}"]`);
    if (field) field.classList.add("has-error");
    if (err) err.textContent = message;
  }

  function clearAddrFieldError(name) {
    const field = document.querySelector(`[data-field="${name}"]`);
    const err = document.querySelector(`[data-error="${name}"]`);
    if (field) field.classList.remove("has-error");
    if (err) err.textContent = "";
  }

  function showAddrFormError(message) {
    const el = document.getElementById("myoAddrError");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function clearAddrFormError() {
    const el = document.getElementById("myoAddrError");
    if (!el) return;
    el.textContent = "";
    el.hidden = true;
  }
})();
