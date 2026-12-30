/* ============================================================
   Chiktok — Accessible Item Options Picker (js/options-picker.js)
   Exposes window.openOptionsPicker(item, branchId, { initial, onSave }).
   Builds DOM via createElement + textContent only (no innerHTML).
   ============================================================ */

(function () {
  "use strict";

  const NOTE_MAX_LEN = 140;

  let activeBackdrop = null;
  let previouslyFocused = null;
  let keydownHandler = null;

  function normalizeNote(raw) {
    if (typeof raw !== "string") return "";
    return raw
      .replace(/\s+/g, " ")
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .trim()
      .slice(0, NOTE_MAX_LEN);
  }

  function formatGroupHint(group) {
    const min = Math.max(0, Number(group.minSelect) || 0);
    const max = Math.max(min, Number(group.maxSelect) || 1);
    if (min >= 1 && max === 1) return "Required, choose 1";
    if (min >= 1 && min === max) return `Required, choose ${min}`;
    if (min >= 1) return `Required, choose ${min}–${max}`;
    if (max === 1) return "Optional, choose 1";
    return `Optional, choose up to ${max}`;
  }

  function formatUnavailableReason(reason) {
    switch (reason) {
      case "inactive":
        return "Unavailable";
      case "branch_unavailable":
        return "Sold out";
      case "no_price":
      case "invalid_price":
        return "Unavailable";
      case "linked_item_unavailable":
        return "Sold out";
      default:
        return "Sold out";
    }
  }

  function formatIssueMessage(issue) {
    const code = issue && typeof issue === "object" ? issue.code : String(issue || "");
    const name = issue && issue.option_name ? ` (${issue.option_name})` : "";
    switch (code) {
      case "item_missing":
        return "This item is no longer on the menu.";
      case "item_unavailable":
        return "Sorry, this item is currently sold out.";
      case "item_unavailable_branch":
        return "Sorry, this item is not available at this branch.";
      case "option_removed":
        return `An option you picked is no longer available${name}.`;
      case "option_inactive":
        return `An option you picked is currently unavailable${name}.`;
      case "option_unavailable_branch":
        return `An option you picked is sold out at this branch${name}.`;
      case "option_no_price":
      case "option_invalid_price":
        return `An option you picked has no valid price${name}.`;
      case "group_rules_changed":
        return "Please review your selections — required options changed.";
      case "duplicate_option":
        return "Duplicate option selected. Please review your choices.";
      case "price_changed":
        return "Price has changed. Please review the updated total.";
      default:
        return "Please review your selections and try again.";
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function getFocusableElements(container) {
    return Array.prototype.slice
      .call(
        container.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      )
      .filter((node) => node.offsetParent !== null);
  }

  function closeOptionsPicker() {
    if (keydownHandler) {
      document.removeEventListener("keydown", keydownHandler, true);
      keydownHandler = null;
    }
    if (activeBackdrop && activeBackdrop.parentNode) {
      activeBackdrop.parentNode.removeChild(activeBackdrop);
    }
    activeBackdrop = null;

    const drawer = document.getElementById("cartDrawer");
    if (!drawer || !drawer.classList.contains("open")) {
      document.body.classList.remove("no-scroll");
    }

    if (previouslyFocused && typeof previouslyFocused.focus === "function") {
      try {
        previouslyFocused.focus();
      } catch (e) {
        /* ignore */
      }
    }
    previouslyFocused = null;
  }

  async function openOptionsPicker(item, branchId, options = {}) {
    if (!item || item.id == null) return;
    closeOptionsPicker();

    previouslyFocused = document.activeElement;
    const opts = options && typeof options === "object" ? options : {};
    const initial = opts.initial && typeof opts.initial === "object" ? opts.initial : null;
    const onSave = typeof opts.onSave === "function" ? opts.onSave : null;
    const itemId = Number(item.id);
    const baseItemPrice =
      item.effectivePrice != null ? Number(item.effectivePrice) : Number(item.price) || 0;

    // Build dialog shell immediately
    const backdrop = el("div", "opt-picker-backdrop");
    backdrop.setAttribute("role", "presentation");

    const dialog = el("div", "opt-picker-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "optPickerTitle");

    // Header
    const header = el("div", "opt-picker-header");
    const headInfo = el("div", "opt-picker-head-info");

    const safeImage =
      typeof safeUrl === "function" && typeof imgUrl === "function" && item.image_url
        ? safeUrl(imgUrl(item.image_url, 240))
        : "";
    if (safeImage) {
      const thumb = el("img", "opt-picker-thumb");
      thumb.src = safeImage;
      thumb.alt = String(item.name || "");
      thumb.addEventListener("error", function () {
        this.remove();
      });
      headInfo.appendChild(thumb);
    }

    const titleWrap = el("div", "opt-picker-title-wrap");
    const titleEl = el("h2", "opt-picker-title", item.name || "Item");
    titleEl.id = "optPickerTitle";
    titleWrap.appendChild(titleEl);
    if (item.description) {
      titleWrap.appendChild(el("p", "opt-picker-desc", item.description));
    }
    headInfo.appendChild(titleWrap);

    const closeBtn = el("button", "opt-picker-close", "✕");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close options");
    closeBtn.addEventListener("click", closeOptionsPicker);

    header.append(headInfo, closeBtn);

    // Body (scrollable)
    const body = el("div", "opt-picker-body");
    const issueBanner = el("div", "opt-picker-issues");
    issueBanner.setAttribute("role", "alert");
    issueBanner.hidden = true;
    body.appendChild(issueBanner);

    const groupsContainer = el("div", "opt-picker-groups");
    groupsContainer.appendChild(el("p", "opt-picker-loading", "Loading options…"));
    body.appendChild(groupsContainer);

    // Note section
    const noteWrap = el("div", "opt-picker-note-wrap");
    const noteHead = el("div", "opt-picker-note-head");
    const noteLabel = el("label", "opt-picker-note-label", "Special instructions (optional)");
    noteLabel.setAttribute("for", "optPickerNote");
    const noteCounter = el("span", "opt-picker-note-counter", `0/${NOTE_MAX_LEN}`);
    noteHead.append(noteLabel, noteCounter);

    const noteInput = el("textarea", "opt-picker-note-input");
    noteInput.id = "optPickerNote";
    noteInput.maxLength = NOTE_MAX_LEN;
    noteInput.rows = 2;
    noteInput.placeholder = "e.g. No onions, extra napkins…";
    if (initial && typeof initial.note === "string") {
      noteInput.value = initial.note.slice(0, NOTE_MAX_LEN);
      noteCounter.textContent = `${noteInput.value.length}/${NOTE_MAX_LEN}`;
    }
    noteInput.addEventListener("input", () => {
      noteCounter.textContent = `${noteInput.value.length}/${NOTE_MAX_LEN}`;
    });
    noteWrap.append(noteHead, noteInput);
    body.appendChild(noteWrap);

    // Footer
    const footer = el("div", "opt-picker-footer");
    const totalWrap = el("div", "opt-picker-total-wrap");
    totalWrap.appendChild(el("span", "opt-picker-total-label", "Estimated total"));
    const totalValue = el(
      "strong",
      "opt-picker-total-value",
      typeof formatPrice === "function" ? formatPrice(baseItemPrice) : String(baseItemPrice)
    );
    totalWrap.appendChild(totalValue);

    const addBtn = el(
      "button",
      "btn btn-primary opt-picker-add-btn",
      initial && initial.submitLabel ? initial.submitLabel : initial ? "Save changes" : "Add to cart"
    );
    addBtn.type = "button";
    addBtn.disabled = true;

    footer.append(totalWrap, addBtn);

    dialog.append(header, body, footer);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    document.body.classList.add("no-scroll");
    activeBackdrop = backdrop;

    // Backdrop close
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeOptionsPicker();
    });

    // Keyboard: Escape + focus trap
    keydownHandler = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeOptionsPicker();
        return;
      }
      if (e.key === "Tab") {
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !dialog.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !dialog.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    document.addEventListener("keydown", keydownHandler, true);

    closeBtn.focus();

    // State
    let currentGroups = [];
    let isSubmitting = false;
    const selectedByGroup = new Map(); // groupId -> Set(optionId)
    const initialIds = new Set(
      initial && Array.isArray(initial.optionIds)
        ? initial.optionIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : []
    );

    function showIssues(messages) {
      issueBanner.textContent = "";
      if (!messages || messages.length === 0) {
        issueBanner.hidden = true;
        return;
      }
      const list = el("ul", "opt-picker-issues-list");
      messages.forEach((msg) => {
        list.appendChild(el("li", "", msg));
      });
      issueBanner.appendChild(list);
      issueBanner.hidden = false;
      body.scrollTop = 0;
    }

    function computeEstimate() {
      let base = baseItemPrice;
      let hasReplaceSelected = false;
      let addTotal = 0;

      for (const group of currentGroups) {
        const selSet = selectedByGroup.get(group.groupId);
        if (!selSet || selSet.size === 0) continue;
        for (const opt of group.options) {
          if (!selSet.has(opt.id)) continue;
          const p = Number(opt.price);
          if (!Number.isFinite(p)) continue;
          if (group.priceMode === "replace" && !hasReplaceSelected) {
            base = p;
            hasReplaceSelected = true;
          } else if (group.priceMode === "add") {
            addTotal += p;
          }
        }
      }
      return base + addTotal;
    }

    function allRequiredMet() {
      for (const group of currentGroups) {
        const min = Math.max(0, Number(group.minSelect) || 0);
        const selCount = (selectedByGroup.get(group.groupId) || new Set()).size;
        if (selCount < min) return false;
      }
      return true;
    }

    function updateFooterState() {
      const est = computeEstimate();
      totalValue.textContent =
        typeof formatPrice === "function" ? formatPrice(est) : String(est);
      addBtn.disabled = isSubmitting || currentGroups.length === 0 || !allRequiredMet();
    }

    function updateCheckboxLimits(group, groupEl) {
      const max = Math.max(1, Number(group.maxSelect) || 1);
      if (max === 1) return;
      const selSet = selectedByGroup.get(group.groupId) || new Set();
      const atMax = selSet.size >= max;
      const inputs = groupEl.querySelectorAll('input[type="checkbox"]');
      inputs.forEach((input) => {
        const optDisabled = input.dataset.selectable !== "true";
        if (optDisabled) {
          input.disabled = true;
        } else {
          input.disabled = atMax && !input.checked;
        }
      });
    }

    function renderGroups(optInfo, preserveExistingSelection) {
      groupsContainer.textContent = "";
      if (!optInfo || !Array.isArray(optInfo.groups) || optInfo.groups.length === 0) {
        currentGroups = [];
        groupsContainer.appendChild(
          el("p", "opt-picker-error", "Could not load options for this item. Please try again.")
        );
        updateFooterState();
        return;
      }

      const prevSelectedIds = new Set();
      if (preserveExistingSelection) {
        for (const s of selectedByGroup.values()) {
          for (const id of s) prevSelectedIds.add(id);
        }
      } else {
        for (const id of initialIds) prevSelectedIds.add(id);
      }

      currentGroups = optInfo.groups;
      selectedByGroup.clear();

      for (const group of currentGroups) {
        const selSet = new Set();
        selectedByGroup.set(group.groupId, selSet);

        const isSingle = Number(group.maxSelect) === 1;
        const min = Math.max(0, Number(group.minSelect) || 0);
        const max = Math.max(min, Number(group.maxSelect) || 1);

        const section = el("fieldset", "opt-picker-group");
        const legend = el("legend", "opt-picker-group-head");
        legend.appendChild(el("span", "opt-picker-group-label", group.label || "Options"));
        legend.appendChild(
          el(
            "span",
            "opt-picker-group-hint" + (min >= 1 ? " is-required" : ""),
            formatGroupHint(group)
          )
        );
        section.appendChild(legend);

        const list = el("div", "opt-picker-options");
        for (const opt of group.options) {
          const isSelectable = opt.selectable === true;
          const row = el(
            "label",
            "opt-picker-option" + (isSelectable ? "" : " is-disabled")
          );

          const input = document.createElement("input");
          input.type = isSingle ? "radio" : "checkbox";
          input.name = `opt-group-${group.groupId}`;
          input.value = String(opt.id);
          input.dataset.selectable = isSelectable ? "true" : "false";
          input.className = "opt-picker-input";

          if (!isSelectable) {
            input.disabled = true;
          } else if (prevSelectedIds.has(opt.id)) {
            if (isSingle && selSet.size === 0) {
              input.checked = true;
              selSet.add(opt.id);
            } else if (!isSingle && selSet.size < max) {
              input.checked = true;
              selSet.add(opt.id);
            }
          }

          if (isSingle) {
            // Allow deselecting an optional single-select radio
            input.addEventListener("click", () => {
              if (!isSelectable) return;
              if (min === 0 && selSet.has(opt.id)) {
                input.checked = false;
                selSet.delete(opt.id);
                updateFooterState();
                return;
              }
              selSet.clear();
              selSet.add(opt.id);
              showIssues([]);
              updateFooterState();
            });
          } else {
            input.addEventListener("change", () => {
              if (!isSelectable) return;
              if (input.checked) {
                if (selSet.size >= max) {
                  input.checked = false;
                  return;
                }
                selSet.add(opt.id);
              } else {
                selSet.delete(opt.id);
              }
              updateCheckboxLimits(group, section);
              showIssues([]);
              updateFooterState();
            });
          }

          const meta = el("span", "opt-picker-opt-meta");
          meta.appendChild(el("span", "opt-picker-opt-name", opt.name || ""));
          if (!isSelectable) {
            meta.appendChild(
              el("span", "opt-picker-opt-reason", formatUnavailableReason(opt.reason))
            );
          }

          let priceText = "";
          if (opt.price !== null && opt.price !== undefined && Number.isFinite(Number(opt.price))) {
            const formatted =
              typeof formatPrice === "function" ? formatPrice(opt.price) : String(opt.price);
            priceText = group.priceMode === "add" ? `+${formatted}` : formatted;
          }
          const priceEl = el("span", "opt-picker-opt-price", priceText);

          row.append(input, meta, priceEl);
          list.appendChild(row);
        }

        section.appendChild(list);
        updateCheckboxLimits(group, section);
        groupsContainer.appendChild(section);
      }

      updateFooterState();
    }

    async function loadOptions(preserveSelection) {
      if (typeof fetchItemOptions !== "function") {
        renderGroups(null, false);
        return;
      }
      const map = await fetchItemOptions(branchId, [itemId]);
      if (!activeBackdrop || activeBackdrop !== backdrop) return;
      const optInfo = map instanceof Map ? map.get(itemId) : null;
      renderGroups(optInfo, preserveSelection);
    }

    addBtn.addEventListener("click", async () => {
      if (isSubmitting || !allRequiredMet()) return;

      const optionIds = [];
      const optionNames = [];
      for (const group of currentGroups) {
        const selSet = selectedByGroup.get(group.groupId);
        if (!selSet) continue;
        for (const opt of group.options) {
          if (selSet.has(opt.id)) {
            optionIds.push(Number(opt.id));
            if (opt.name) optionNames.push(String(opt.name));
          }
        }
      }
      optionIds.sort((a, b) => a - b);
      const note = normalizeNote(noteInput.value);

      isSubmitting = true;
      const originalLabel = addBtn.textContent;
      addBtn.disabled = true;
      addBtn.textContent = "Checking…";
      addBtn.classList.add("is-loading");
      showIssues([]);

      try {
        if (typeof priceCartLines !== "function") {
          showIssues(["Unable to verify price right now. Please try again."]);
          return;
        }
        const priceResult = await priceCartLines(branchId, [
          {
            line_ref: "0",
            item_id: itemId,
            quantity: 1,
            option_ids: optionIds,
          },
        ]);

        if (!priceResult || priceResult.error) {
          showIssues(["Could not verify options right now. Please try again."]);
          await loadOptions(true);
          return;
        }

        const line =
          Array.isArray(priceResult.lines) && priceResult.lines.length > 0
            ? priceResult.lines[0]
            : null;
        if (!line) {
          showIssues(["Could not verify options right now. Please try again."]);
          await loadOptions(true);
          return;
        }

        const issues = Array.isArray(line.issues) ? line.issues : [];
        if (issues.length > 0) {
          showIssues(issues.map(formatIssueMessage));
          await loadOptions(true);
          return;
        }

        // Always use the server-returned unit_price, never the local estimate
        const verifiedUnitPrice = line.unit_price;
        const savedPayload = {
          itemId,
          optionIds,
          optionNames,
          note,
          displayUnitPrice: verifiedUnitPrice,
          snapshot: line.snapshot || {},
        };

        if (!initial || !initial.deferSave) {
          if (typeof addCartLine === "function") {
            const saveRes = addCartLine(itemId, 1, {
              optionIds,
              optionNames,
              note,
              displayUnitPrice: verifiedUnitPrice,
            });
            if (!saveRes || !saveRes.ok) {
              const msg =
                saveRes && saveRes.reason === "max_quantity_per_item"
                  ? "Total quantity for this item cannot exceed 20."
                  : saveRes && saveRes.reason === "max_lines"
                  ? "Cart cannot contain more than 30 items."
                  : "Could not add this item to your cart.";
              showIssues([msg]);
              return;
            }
          }
        }

        if (onSave) {
          onSave(savedPayload);
        }
        closeOptionsPicker();
      } catch (err) {
        console.error("Options picker submit failed:", err);
        showIssues(["Something went wrong. Please try again."]);
      } finally {
        isSubmitting = false;
        addBtn.classList.remove("is-loading");
        addBtn.textContent = originalLabel;
        updateFooterState();
      }
    });

    await loadOptions(false);
  }

  window.openOptionsPicker = openOptionsPicker;
  window.closeOptionsPicker = closeOptionsPicker;
})();
