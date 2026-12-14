/* ============================================================
   Dera Karahi — menu page logic (index.html)
   ============================================================ */

document.addEventListener("DOMContentLoaded", init);

let menu = { categories: [], menu_items: [] };
let activeCategoryId = null;
let storeIsClosed = false;

const grid = document.getElementById("menuGrid");
const categoryTabs = document.getElementById("categories");

async function init() {
  document.getElementById("year").textContent = new Date().getFullYear();
  updateCartBadge();
  bindDrawerEvents();
  bindMenuEvents();

  try {
    await initBranchContext();
    applyStoreStatus();

    BranchStore.onBranchChange(async (branch) => {
      applyStoreStatus();
      try {
        menu = await getEffectiveMenu(branch ? branch.id : null);
        renderMenu();
        renderCartDrawer();
        updateAnnounceBar();
      } catch (err) {
        console.error("Failed to refresh menu for branch:", err);
      }
    });

    const activeBranch = BranchStore.getActiveBranch();
    menu = await getEffectiveMenu(activeBranch ? activeBranch.id : null);
    renderCategories();
    renderMenu();
    renderCartDrawer();
    updateAnnounceBar();
  } catch (err) {
    console.error("Failed to load menu from Supabase:", err);
    const detail = err?.message || (typeof err === "string" ? err : "");
    grid.innerHTML = `
      <div class="load-error">
        <p><strong>Could not load the menu from Supabase.</strong></p>
        ${detail ? `<p style="margin-top:8px;font-size:0.88em;">Details: <code>${escapeHTML(detail)}</code></p>` : ""}
        <p style="margin-top:8px;font-size:0.82em;">If this is a permission error, run the RLS / SELECT grant query in your Supabase SQL Editor.</p>
      </div>`;
  }

  // Branch status is evaluated inside applyStoreStatus() after initBranchContext()
}

/* ---------- Store open/closed status ---------- */
function updateAnnounceBar() {
  const bar = document.querySelector("[data-announce]");
  if (!bar) return;

  const b =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;

  if (b && b.free_delivery_enabled === true && Number.isFinite(Number(b.free_delivery_over))) {
    bar.textContent = "🔥 Free delivery on orders over " + formatPrice(b.free_delivery_over);
    bar.hidden = false;
    document.documentElement.style.setProperty("--announce-h", "36px");
  } else {
    bar.hidden = true;
    bar.textContent = "";
    document.documentElement.style.setProperty("--announce-h", "0px");
  }
}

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

  storeIsClosed =
    !globalAccepting ||
    (activeBranch !== null && activeBranch.accepting_orders === false) ||
    closedByHours;

  const banner = document.getElementById("storeClosedBanner");
  if (banner) {
    banner.hidden = !storeIsClosed;
    const titleEl = banner.querySelector("strong");
    const descEl = banner.querySelector("p");
    if (titleEl && descEl) {
      if (closedByHours) {
        const bName = activeBranch.name || "This branch";
        titleEl.textContent = `${bName} is currently closed`;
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

  const checkoutBtn = document.getElementById("checkoutBtn");
  if (!checkoutBtn) return;

  if (storeIsClosed) {
    checkoutBtn.removeAttribute("href");
    checkoutBtn.setAttribute("aria-disabled", "true");
    checkoutBtn.setAttribute("tabindex", "-1");
    checkoutBtn.classList.add("is-disabled");
    checkoutBtn.textContent = "Ordering Closed";
  } else {
    checkoutBtn.setAttribute("href", "checkout.html");
    checkoutBtn.removeAttribute("aria-disabled");
    checkoutBtn.removeAttribute("tabindex");
    checkoutBtn.classList.remove("is-disabled");
    checkoutBtn.textContent = "Checkout →";
  }
}

/* ---------- Categories ---------- */
function renderCategories() {
  const categories = [
    { id: null, name: "All" },
    ...[...menu.categories].sort((a, b) => a.sort_order - b.sort_order),
  ];

  categoryTabs.innerHTML = categories
    .map((cat) => {
      const isActive = cat.id === activeCategoryId;
      return `<button class="cat-tab${isActive ? " active" : ""}" data-category-id="${cat.id == null ? "" : Number(cat.id)}" role="tab" aria-selected="${isActive}">${escapeHTML(cat.name)}</button>`;
    })
    .join("");
}

/* ---------- Menu rendering ---------- */
function renderMenu() {
  const items =
    activeCategoryId === null
      ? menu.menu_items
      : menu.menu_items.filter((i) => i.category_id === activeCategoryId);

  if (items.length === 0) {
    grid.innerHTML =
      '<div class="load-error">No items available in this category yet.</div>';
    return;
  }

  grid.innerHTML = items.map(cardHTML).join("");
}

function cardHTML(item) {
  const qty = getCartQuantity(item.id);
  const available = item.effectiveAvailable !== false;
  const price = item.effectivePrice != null ? item.effectivePrice : item.price;
  const category = getCategoryById(menu, item.category_id);
  const actions = !available
    ? '<button class="btn-add" disabled>Sold Out</button>'
    : qty > 0
    ? stepperHTML(item.id, qty)
    : `<button class="btn-add" data-add="${Number(item.id)}">Add +</button>`;

  return `
    <article class="card${available ? "" : " card--soldout"}" data-id="${Number(item.id)}">
      <div class="card-media">
        <img src="${escapeHTML(safeUrl(imgUrl(item.image_url)))}" alt="${escapeHTML(item.name)}" loading="lazy"
             onerror="this.closest('.card-media').classList.add('no-img'); this.remove();" />
        <span class="card-badge">${category ? escapeHTML(category.name) : ""}</span>
      </div>
      <div class="card-body">
        <h3 class="card-title">${escapeHTML(item.name)}</h3>
        <p class="card-desc">${escapeHTML(item.description || "")}</p>
        <div class="card-foot">
          <span class="card-price">${formatPrice(price)}</span>
          <div class="card-actions" data-card-actions="${Number(item.id)}">${actions}</div>
        </div>
      </div>
    </article>`;
}

function stepperHTML(id, qty) {
  const safeId = Number(id);
  return `
    <div class="qty-stepper">
      <button class="qty-btn" data-dec="${safeId}" aria-label="Decrease quantity">−</button>
      <span class="qty-value">${Number(qty)}</span>
      <button class="qty-btn" data-inc="${safeId}" aria-label="Increase quantity">+</button>
    </div>`;
}

function refreshCardActions(id) {
  const container = document.querySelector(`[data-card-actions="${id}"]`);
  const item = getItemById(menu, id);
  if (!container || !item) return;
  if (item.effectiveAvailable === false) {
    container.innerHTML = '<button class="btn-add" disabled>Sold Out</button>';
    return;
  }
  const qty = getCartQuantity(id);
  container.innerHTML =
    qty > 0
      ? stepperHTML(id, qty)
      : `<button class="btn-add" data-add="${Number(id)}">Add +</button>`;
}

/* ---------- Menu events ---------- */
function bindMenuEvents() {
  categoryTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-tab");
    if (!btn) return;
    const categoryId = btn.dataset.categoryId;
    activeCategoryId = categoryId === "" ? null : Number(categoryId);
    categoryTabs
      .querySelectorAll(".cat-tab")
      .forEach((b) => b.classList.toggle("active", b === btn));
    renderMenu();
  });

  grid.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    const inc = e.target.closest("[data-inc]");
    const dec = e.target.closest("[data-dec]");

    if (add) {
      addToCart(add.dataset.add, 1);
      refreshCardActions(add.dataset.add);
    } else if (inc) {
      const id = inc.dataset.inc;
      setCartQuantity(id, getCartQuantity(id) + 1);
      refreshCardActions(id);
    } else if (dec) {
      const id = dec.dataset.dec;
      setCartQuantity(id, getCartQuantity(id) - 1);
      refreshCardActions(id);
    } else {
      return;
    }
    renderCartDrawer();
  });
}

/* ---------- Cart drawer ---------- */
function bindDrawerEvents() {
  const drawer = document.getElementById("cartDrawer");
  const overlay = document.getElementById("drawerOverlay");

  document.getElementById("cartOpen").addEventListener("click", () => {
    renderCartDrawer();
    openDrawer();
  });
  document.getElementById("drawerClose").addEventListener("click", closeDrawer);
  overlay.addEventListener("click", closeDrawer);

  document.getElementById("emptyBrowseBtn").addEventListener("click", () => {
    closeDrawer();
  });

  document.getElementById("clearCartBtn").addEventListener("click", () => {
    clearCart();
    renderCartDrawer();
    // reset all visible cards back to "Add" buttons
    document.querySelectorAll("[data-card-actions]").forEach((el) => {
      const id = el.getAttribute("data-card-actions");
      el.innerHTML = `<button class="btn-add" data-add="${Number(id)}">Add +</button>`;
    });
  });

  document.getElementById("cartList").addEventListener("click", (e) => {
    const inc = e.target.closest("[data-inc]");
    const dec = e.target.closest("[data-dec]");
    const rem = e.target.closest("[data-remove]");
    if (inc) {
      const id = inc.dataset.inc;
      setCartQuantity(id, getCartQuantity(id) + 1);
      refreshCardActions(id);
    } else if (dec) {
      const id = dec.dataset.dec;
      setCartQuantity(id, getCartQuantity(id) - 1);
      refreshCardActions(id);
    } else if (rem) {
      const id = rem.dataset.remove;
      setCartQuantity(id, 0);
      refreshCardActions(id);
    } else {
      return;
    }
    renderCartDrawer();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
  });

  function openDrawer() {
    drawer.classList.add("open");
    overlay.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
  }
  function closeDrawer() {
    drawer.classList.remove("open");
    overlay.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    document.body.classList.remove("no-scroll");
  }
}

function renderCartDrawer() {
  const cart = getCart();
  const listEl = document.getElementById("cartList");
  const emptyEl = document.getElementById("cartEmpty");
  const footer = document.getElementById("cartFooter");
  const fdEl = document.getElementById("freeDelivery");
  const countEl = document.getElementById("drawerCount");

  const activeBranch =
    window.BranchStore && typeof BranchStore.getActiveBranch === "function"
      ? BranchStore.getActiveBranch()
      : null;
  const branchName = activeBranch ? String(activeBranch.name || "").trim() : "this branch";

  const lines = cart
    .map((entry) => {
      const item = getItemById(menu, entry.id);
      if (!item) return null;
      const price = item.effectivePrice != null ? item.effectivePrice : item.price;
      const qty = Number(entry.quantity) || 0;
      const available = item.effectiveAvailable !== false;
      return {
        ...item,
        price,
        available,
        quantity: qty,
        lineTotal: price * qty,
      };
    })
    .filter(Boolean);

  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);

  updateCartBadge();
  countEl.textContent = count ? `(${count})` : "";

  if (lines.length === 0) {
    emptyEl.style.display = "";
    listEl.innerHTML = "";
    footer.hidden = true;
    fdEl.hidden = true;
    return;
  }

  emptyEl.style.display = "none";
  footer.hidden = false;

  listEl.innerHTML = lines
    .map(
      (l) => `
      <li class="cart-item${l.available ? "" : " cart-item--unavailable"}" data-id="${Number(l.id)}">
        <img src="${escapeHTML(safeUrl(imgUrl(l.image_url, 120)))}" alt="${escapeHTML(l.name)}" onerror="this.remove();" />
        <div class="cart-item-info">
          <h4>${escapeHTML(l.name)}</h4>
          <span class="cart-item-price">${formatPrice(l.price)} each</span>
          ${
            l.available
              ? ""
              : `<span class="cart-item-unavailable">Not available at ${escapeHTML(branchName)}</span>`
          }
        </div>
        <div class="cart-item-actions">
          ${
            l.available
              ? `<div class="qty-stepper qty-stepper--sm">
                  <button class="qty-btn" data-dec="${Number(l.id)}" aria-label="Decrease quantity">−</button>
                  <span class="qty-value">${Number(l.quantity)}</span>
                  <button class="qty-btn" data-inc="${Number(l.id)}" aria-label="Increase quantity">+</button>
                </div>`
              : `<button class="summary-remove-btn" type="button" data-remove="${Number(l.id)}">Remove</button>`
          }
          <span class="cart-line-total">${formatPrice(l.lineTotal)}</span>
        </div>
      </li>`
    )
    .join("");

  document.getElementById("cartSubtotal").textContent = formatPrice(subtotal);

  const freeOver =
    activeBranch &&
    activeBranch.free_delivery_over !== null &&
    activeBranch.free_delivery_over !== undefined &&
    activeBranch.free_delivery_over !== ""
      ? Number(activeBranch.free_delivery_over)
      : NaN;
  const showFreeBar =
    Boolean(activeBranch) &&
    activeBranch.free_delivery_enabled === true &&
    Number.isFinite(freeOver);

  if (!showFreeBar) {
    fdEl.hidden = true;
    fdEl.textContent = "";
  } else {
    const remaining = freeOver - subtotal;
    if (remaining > 0) {
      fdEl.hidden = false;
      const pct = Math.min(100, Math.round((subtotal / freeOver) * 100));
      fdEl.innerHTML = `
        <div class="fd-text">Add <strong>${formatPrice(remaining)}</strong> more for FREE delivery</div>
        <div class="fd-bar"><div class="fd-fill" style="width:${pct}%"></div></div>`;
    } else {
      fdEl.hidden = false;
      fdEl.innerHTML =
        '<div class="fd-text fd-done">🎉 You\'ve unlocked FREE delivery!</div>';
    }
  }
}
