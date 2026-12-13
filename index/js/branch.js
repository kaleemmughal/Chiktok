/* ============================================================
   Dera Karahi — branch context, picker modal & effective menu
   Loaded on index.html and checkout.html AFTER common.js
   and BEFORE menu.js / checkout.js.
   ============================================================ */

(function () {
  let initPromise = null;
  let activeBranch = null;
  let allBranches = [];
  let multiMode = false;
  let globalAccepting = true;
  let promoEnabled = false;
  const changeListeners = new Set();

  let modalEl = null;
  let selectedCity = "";

  /* ---------- Public: initBranchContext() ---------- */
  async function initBranchContext() {
    if (initPromise) return initPromise;

    initPromise = (async () => {
      const client = window.supabaseClient;
      if (!client) {
        return getStateSnapshot();
      }

      const [settingsRes, branchesRes] = await Promise.all([
        client
          .from("settings")
          .select("key, value")
          .in("key", ["branch_mode", "default_branch_id", "accepting_orders", "promo_enabled"]),
        client
          .from("branches")
          .select(
            "id, name, slug, city, address, phone, open_time, close_time, is_active, accepting_orders, sort_order, lat, lng, max_delivery_km, base_delivery_km, base_delivery_fee, extra_km_fee, min_delivery_order, free_delivery_enabled, free_delivery_over"
          )
          .eq("is_active", true)
          .order("city", { ascending: true })
          .order("sort_order", { ascending: true }),
      ]);

      const settingsMap = {};
      if (!settingsRes.error && Array.isArray(settingsRes.data)) {
        settingsRes.data.forEach((row) => {
          if (row && row.key != null) {
            settingsMap[row.key] =
              row.value !== undefined && row.value !== null ? String(row.value) : "";
          }
        });
      } else if (settingsRes.error) {
        console.warn("Could not read branch/store settings:", settingsRes.error);
      }

      // If settings lookup succeeded, require accepting_orders === "true".
      // If settings lookup failed, fail open (server still enforces it).
      if (!settingsRes.error) {
        globalAccepting = settingsMap.accepting_orders === "true";
        promoEnabled = settingsMap.promo_enabled === "true";
      }

      allBranches =
        !branchesRes.error && Array.isArray(branchesRes.data) ? branchesRes.data : [];
      if (branchesRes.error) {
        console.warn("Could not read branches:", branchesRes.error);
      }

      const rawMode = settingsMap.branch_mode;
      multiMode = rawMode === "multi" && allBranches.length >= 2;

      if (!multiMode) {
        const defaultId = Number(settingsMap.default_branch_id);
        activeBranch =
          allBranches.find((b) => Number(b.id) === defaultId) || allBranches[0] || null;
        renderBranchPill();
        syncBranchFooter();
        return getStateSnapshot();
      }

      // Multi-branch mode: check ?branch=<slug> URL param or localStorage[BRANCH_KEY]
      const params = new URLSearchParams(window.location.search);
      const slugParam = (params.get("branch") || "").trim();
      let matched = null;

      if (slugParam) {
        matched = allBranches.find((b) => b.slug === slugParam) || null;
      }

      if (!matched) {
        const savedId = readSavedBranchId();
        if (savedId) {
          matched = allBranches.find((b) => String(b.id) === String(savedId)) || null;
        }
      }

      if (matched) {
        activeBranch = matched;
        saveBranchId(matched.id);
        renderBranchPill();
        syncBranchFooter();
      } else {
        activeBranch = null;
        renderBranchPill();
        syncBranchFooter();
        openBranchPicker({ required: true });
      }

      return getStateSnapshot();
    })();

    return initPromise;
  }

  function getStateSnapshot() {
    return {
      activeBranch,
      allBranches: allBranches.slice(),
      isMultiMode: multiMode,
      globalAccepting,
    };
  }

  function readSavedBranchId() {
    try {
      return localStorage.getItem(BRANCH_KEY);
    } catch (e) {
      return null;
    }
  }

  function saveBranchId(id) {
    try {
      localStorage.setItem(BRANCH_KEY, String(id));
    } catch (e) {
      /* storage unavailable */
    }
  }

  function syncBranchFooter() {
    if (typeof window.saveCachedBranchInfo === "function") {
      window.saveCachedBranchInfo(activeBranch);
    }
    if (typeof window.applyBranchFooter === "function") {
      window.applyBranchFooter(activeBranch);
    }
  }

  /* ---------- Header Pill ---------- */
  function renderBranchPill() {
    const slots = document.querySelectorAll("[data-branch-pill]");
    slots.forEach((slot) => {
      slot.textContent = "";
      if (!multiMode) {
        slot.hidden = true;
        return;
      }

      slot.hidden = false;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "branch-pill";
      btn.setAttribute("aria-label", "Change restaurant branch");

      const pin = document.createElement("span");
      pin.className = "branch-pill-pin";
      pin.setAttribute("aria-hidden", "true");
      pin.textContent = "📍";
      btn.appendChild(pin);

      const label = document.createElement("span");
      label.className = "branch-pill-label";
      if (activeBranch) {
        const city = String(activeBranch.city || "").trim();
        const name = String(activeBranch.name || "").trim();
        label.textContent = city ? `${city}, ${name}` : name;
      } else {
        label.textContent = "Select branch";
      }
      btn.appendChild(label);

      const change = document.createElement("span");
      change.className = "branch-pill-change";
      change.textContent = "(Change)";
      btn.appendChild(change);

      btn.addEventListener("click", () => openBranchPicker({ required: false }));
      slot.appendChild(btn);
    });
  }

  /* ---------- Branch Picker Modal ---------- */
  function formatHours(openTime, closeTime) {
    const fmt = (t) => {
      const str = String(t || "").trim();
      const match = str.match(/^(\d{1,2}:\d{2})/);
      return match ? match[1].padStart(5, "0") : str;
    };
    const open = fmt(openTime);
    const close = fmt(closeTime);
    if (open && close) return `${open} – ${close}`;
    return open || close || "";
  }

  function getCities() {
    const seen = new Set();
    const cities = [];
    allBranches.forEach((b) => {
      const city = String(b.city || "").trim() || "Other";
      if (!seen.has(city)) {
        seen.add(city);
        cities.push(city);
      }
    });
    return cities;
  }

  function ensureModal() {
    if (modalEl) return modalEl;

    const overlay = document.createElement("div");
    overlay.className = "branch-modal-overlay";
    overlay.id = "branchModalOverlay";
    overlay.hidden = true;

    const dialog = document.createElement("div");
    dialog.className = "branch-modal";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "branchModalTitle");

    const head = document.createElement("div");
    head.className = "branch-modal-head";

    const titleWrap = document.createElement("div");
    const title = document.createElement("h2");
    title.id = "branchModalTitle";
    title.textContent = "Choose a Branch";
    const sub = document.createElement("p");
    sub.className = "branch-modal-sub";
    sub.textContent = "Select your city, then pick a restaurant branch.";
    titleWrap.appendChild(title);
    titleWrap.appendChild(sub);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-btn branch-modal-close";
    closeBtn.setAttribute("aria-label", "Close branch picker");
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => {
      if (activeBranch) closeBranchPicker();
    });

    head.appendChild(titleWrap);
    head.appendChild(closeBtn);

    const body = document.createElement("div");
    body.className = "branch-modal-body";
    body.id = "branchModalBody";

    dialog.appendChild(head);
    dialog.appendChild(body);
    overlay.appendChild(dialog);

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay && activeBranch) {
        closeBranchPicker();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modalEl && !modalEl.hidden && activeBranch) {
        closeBranchPicker();
      }
    });

    document.body.appendChild(overlay);
    modalEl = overlay;
    return modalEl;
  }

  function renderModalContent() {
    if (!modalEl) return;
    const body = modalEl.querySelector("#branchModalBody");
    const closeBtn = modalEl.querySelector(".branch-modal-close");
    if (closeBtn) closeBtn.hidden = !activeBranch;

    body.textContent = "";

    const cities = getCities();
    if (!selectedCity || cities.indexOf(selectedCity) === -1) {
      selectedCity =
        (activeBranch && String(activeBranch.city || "").trim()) || cities[0] || "";
    }

    // Step 1: City selector
    const cityLabel = document.createElement("div");
    cityLabel.className = "branch-step-label";
    cityLabel.textContent = "1. Select City";
    body.appendChild(cityLabel);

    const cityTabs = document.createElement("div");
    cityTabs.className = "branch-city-tabs";
    cities.forEach((city) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "branch-city-btn" + (city === selectedCity ? " active" : "");
      btn.textContent = city;
      btn.addEventListener("click", () => {
        selectedCity = city;
        renderModalContent();
      });
      cityTabs.appendChild(btn);
    });
    body.appendChild(cityTabs);

    // Step 2: Branch list for selected city
    const branchLabel = document.createElement("div");
    branchLabel.className = "branch-step-label";
    branchLabel.textContent = "2. Select Branch";
    body.appendChild(branchLabel);

    const list = document.createElement("div");
    list.className = "branch-list";

    const cityBranches = allBranches.filter(
      (b) => (String(b.city || "").trim() || "Other") === selectedCity
    );

    cityBranches.forEach((branch) => {
      const isSelected = activeBranch && Number(activeBranch.id) === Number(branch.id);
      const isAccepting = branch.accepting_orders !== false;
      const hoursStatus =
        typeof window.getBranchOpenStatus === "function"
          ? window.getBranchOpenStatus(branch)
          : { isOpen: true, nextOpenText: "" };
      const isOpenNow = isAccepting && hoursStatus.isOpen;

      const row = document.createElement("button");
      row.type = "button";
      row.className = "branch-row" + (isSelected ? " is-selected" : "");

      const top = document.createElement("div");
      top.className = "branch-row-top";

      const nameEl = document.createElement("span");
      nameEl.className = "branch-row-name";
      nameEl.textContent = branch.name || "";
      top.appendChild(nameEl);

      const badge = document.createElement("span");
      badge.className =
        "branch-badge " + (isOpenNow ? "branch-badge--open" : "branch-badge--closed");
      if (!isAccepting) {
        badge.textContent = "Not accepting orders";
      } else if (!hoursStatus.isOpen) {
        badge.textContent = hoursStatus.nextOpenText
          ? `Closed · ${hoursStatus.nextOpenText}`
          : "Closed";
      } else {
        badge.textContent = "Accepting orders";
      }
      top.appendChild(badge);

      row.appendChild(top);

      if (branch.address) {
        const addrEl = document.createElement("div");
        addrEl.className = "branch-row-address";
        addrEl.textContent = branch.address;
        row.appendChild(addrEl);
      }

      const hours = formatHours(branch.open_time, branch.close_time);
      if (hours) {
        const hoursEl = document.createElement("div");
        hoursEl.className = "branch-row-hours";
        hoursEl.textContent = "Hours: " + hours;
        row.appendChild(hoursEl);
      }

      row.addEventListener("click", () => selectBranch(branch));
      list.appendChild(row);
    });

    body.appendChild(list);
  }

  function selectBranch(branch) {
    const prevId = activeBranch ? activeBranch.id : null;
    activeBranch = branch;
    saveBranchId(branch.id);
    renderBranchPill();
    syncBranchFooter();
    closeBranchPicker();

    if (Number(prevId) !== Number(branch.id)) {
      changeListeners.forEach((cb) => {
        try {
          cb(activeBranch);
        } catch (err) {
          console.error("Branch change listener error:", err);
        }
      });
    }
  }

  function openBranchPicker() {
    if (!multiMode) return;
    const modal = ensureModal();
    if (activeBranch && activeBranch.city) {
      selectedCity = String(activeBranch.city).trim();
    }
    renderModalContent();
    modal.hidden = false;
    document.body.classList.add("no-scroll");
  }

  function closeBranchPicker() {
    if (!modalEl) return;
    modalEl.hidden = true;
    document.body.classList.remove("no-scroll");
  }

  /* ---------- Shared Effective Menu Loader ---------- */
  async function getEffectiveMenu(branchId) {
    const baseMenu = await loadMenu();
    const categories = baseMenu.categories || [];
    const baseItems = baseMenu.menu_items || [];

    const overrideMap = new Map();
    if (branchId && window.supabaseClient) {
      const { data, error } = await window.supabaseClient
        .from("branch_menu_items")
        .select("menu_item_id, is_available, price_override")
        .eq("branch_id", branchId);

      if (error) {
        console.error("Error fetching branch_menu_items:", error);
      } else if (Array.isArray(data)) {
        data.forEach((row) => overrideMap.set(String(row.menu_item_id), row));
      }
    }

    const menu_items = baseItems.map((item) => {
      const override = overrideMap.get(String(item.id));
      const effectiveAvailable =
        item.is_available !== false && (override ? override.is_available !== false : true);
      const effectivePrice =
        override && override.price_override != null ? override.price_override : item.price;

      return {
        ...item,
        effectiveAvailable,
        effectivePrice,
      };
    });

    return { categories, menu_items };
  }

  function selectBranchById(id) {
    const targetId = Number(id);
    if (!Number.isFinite(targetId)) return false;
    const branch = allBranches.find((b) => Number(b.id) === targetId);
    if (!branch) return false;
    selectBranch(branch);
    return true;
  }

  async function refreshActiveBranch() {
    const client = window.supabaseClient;
    if (!client) return activeBranch;

    const settingsRes = await client
      .from("settings")
      .select("key, value")
      .in("key", ["accepting_orders"]);

    if (!settingsRes.error && Array.isArray(settingsRes.data)) {
      const row = settingsRes.data.find((r) => r && r.key === "accepting_orders");
      if (row) {
        globalAccepting = String(row.value) === "true";
      }
    }

    if (!activeBranch || activeBranch.id == null) return activeBranch;

    const { data, error } = await client
      .from("branches")
      .select(
        "id, name, slug, city, address, phone, open_time, close_time, is_active, accepting_orders, sort_order, lat, lng, max_delivery_km, base_delivery_km, base_delivery_fee, extra_km_fee, min_delivery_order, free_delivery_enabled, free_delivery_over"
      )
      .eq("id", activeBranch.id)
      .maybeSingle();

    if (!error && data) {
      activeBranch = data;
      const idx = allBranches.findIndex((b) => Number(b.id) === Number(data.id));
      if (idx !== -1) allBranches[idx] = data;
      renderBranchPill();
      syncBranchFooter();
    }

    return activeBranch;
  }

  /* ---------- Exports ---------- */
  window.initBranchContext = initBranchContext;
  window.getEffectiveMenu = getEffectiveMenu;
  window.BranchStore = {
    getActiveBranch: () => activeBranch,
    getAllBranches: () => allBranches.slice(),
    isMultiMode: () => multiMode,
    openBranchPicker,
    selectBranchById,
    refreshActiveBranch,
    onBranchChange: (cb) => {
      if (typeof cb === "function") changeListeners.add(cb);
      return () => changeListeners.delete(cb);
    },
    getGlobalAccepting: () => globalAccepting,
    isPromoEnabled: () => promoEnabled,
    getEffectiveMenu,
  };
})();
