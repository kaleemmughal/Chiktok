/* ============================================================
   Dera Karahi — optional customer authentication
   ------------------------------------------------------------
   Uses the shared client created in js/common.js
   (window.supabaseClient). Load this file AFTER common.js.

   Used by:
   - login.html    → sign in / create account card
   - index.html    → shared header widget ([data-auth-nav])
   - checkout.html → shared header widget + profile prefill

   Authentication is always optional. Guest checkout is unaffected.
   ============================================================ */

(function () {
  "use strict";

  const DEFAULT_REDIRECT = "index.html";
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const profileCache = new Map();
  let authPageReset = null;

  function getClient() {
    return window.supabaseClient || null;
  }

  function escapeValue(value) {
    if (typeof window.escapeHTML === "function") return window.escapeHTML(value);
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  /* ---------- Redirects (same-site HTML pages only) ---------- */
  function safeRedirect(raw) {
    if (!raw) return DEFAULT_REDIRECT;

    try {
      const url = new URL(raw, window.location.href);
      if (url.origin !== window.location.origin) return DEFAULT_REDIRECT;
      if (!/\.html?$/i.test(url.pathname)) return DEFAULT_REDIRECT;
      // Never bounce back to login or reset-password pages.
      if (/\/(login|reset-password)\.html$/i.test(url.pathname)) return DEFAULT_REDIRECT;
      return url.pathname + url.search + url.hash;
    } catch (err) {
      return DEFAULT_REDIRECT;
    }
  }

  function getRedirectTarget() {
    const params = new URLSearchParams(window.location.search);
    return safeRedirect(params.get("redirect"));
  }

  /* ---------- Phone helpers ---------- */
  function normalizePhone(value) {
    const raw = String(value || "").trim();
    const digits = raw.replace(/\D/g, "");

    if (digits.length === 12 && digits.indexOf("92") === 0) return "0" + digits.slice(2);
    if (digits.length === 11 && digits.charAt(0) === "0") return digits;
    if (digits.length === 10 && digits.charAt(0) === "3") return "0" + digits;
    return raw;
  }

  function isValidPakistaniPhone(value) {
    const digits = String(value || "").replace(/\D/g, "");
    return /^(0?3\d{9}|92\d{10})$/.test(digits);
  }

  /* ---------- Profile helpers ---------- */
  function firstName(profile, user) {
    const fullName =
      (profile && profile.full_name) ||
      (user && user.user_metadata && user.user_metadata.full_name) ||
      "";
    const first = String(fullName).trim().split(/\s+/)[0];
    if (first) return first;

    const email = (user && user.email) || "";
    return email ? email.split("@")[0] : "there";
  }

  async function loadProfile(supabase, user) {
    if (!supabase || !user || !user.id) return null;
    if (profileCache.has(user.id)) return profileCache.get(user.id);

    const promise = (async function () {
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("full_name, phone")
          .eq("id", user.id)
          .maybeSingle();

        if (error) throw error;
        return data || null;
      } catch (err) {
        console.warn("Could not load customer profile:", err);
        profileCache.delete(user.id);
        return null;
      }
    })();

    profileCache.set(user.id, promise);
    return promise;
  }

  async function getSignedInProfile() {
    const supabase = getClient();
    if (!supabase) return null;

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;

      const session = data && data.session;
      if (!session || !session.user) return null;

      const profile = await loadProfile(supabase, session.user);
      return { session: session, user: session.user, profile: profile };
    } catch (err) {
      console.warn("Could not read the current session:", err);
      return null;
    }
  }

  /* ---------- Shared header widget ---------- */
  function loginHref() {
    const path = window.location.pathname || "/index.html";
    if (/\/(login|reset-password)\.html?$/i.test(path)) return "login.html";

    const here = path + window.location.search + window.location.hash;
    return "login.html?redirect=" + encodeURIComponent(here);
  }

  function signupHref() {
    const path = window.location.pathname || "/index.html";
    if (/\/(login|reset-password)\.html?$/i.test(path)) return "login.html?mode=signup";

    const here = path + window.location.search + window.location.hash;
    return "login.html?mode=signup&redirect=" + encodeURIComponent(here);
  }

  function accountMenuMarkup(label, ariaLabel, items) {
    return (
      '<div class="account-menu" data-account-menu>' +
        '<button type="button" class="account-trigger" id="accountTrigger" aria-haspopup="menu" aria-expanded="false" aria-controls="accountDropdown" aria-label="' + escapeValue(ariaLabel) + '">' +
          '<svg class="account-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>' +
            '<circle cx="12" cy="7" r="4"></circle>' +
          "</svg>" +
          '<span class="account-label">' + escapeValue(label) + "</span>" +
          '<svg class="account-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<polyline points="6 9 12 15 18 9"></polyline>' +
          "</svg>" +
        "</button>" +
        '<div class="account-dropdown" id="accountDropdown" role="menu" aria-labelledby="accountTrigger" hidden>' +
          items +
        "</div>" +
      "</div>"
    );
  }

  function lastOrderTrackHref() {
    try {
      const key = typeof ORDER_KEY === "string" ? ORDER_KEY : "dera-karahi-order";
      const raw = localStorage.getItem(key);
      if (!raw) return "";
      const parsed = JSON.parse(raw);
      const token =
        parsed && typeof parsed.tracking_token === "string"
          ? parsed.tracking_token.trim()
          : "";
      if (!/^[0-9a-f-]{36}$/i.test(token)) return "";
      return "track.html?token=" + encodeURIComponent(token);
    } catch (e) {
      return "";
    }
  }

  function loggedOutMarkup() {
    const trackHref = lastOrderTrackHref();
    const items =
      '<a role="menuitem" class="account-item" href="' + escapeValue(loginHref()) + '">Sign in</a>' +
      '<a role="menuitem" class="account-item" href="' + escapeValue(signupHref()) + '">Sign up</a>' +
      (trackHref
        ? '<a role="menuitem" class="account-item" href="' + escapeValue(trackHref) + '">Track my last order</a>'
        : "");
    return accountMenuMarkup("My Account", "My Account", items);
  }

  function loggedInMarkup(name) {
    const label = name && name !== "there" ? name : "My Account";
    const items =
      '<a role="menuitem" class="account-item" href="profile.html">My Profile</a>' +
      '<button type="button" role="menuitem" class="account-item account-item--logout" data-auth-logout>Log out</button>';
    return accountMenuMarkup(label, "Account menu", items);
  }

  async function renderAuthNav(session) {
    const nav = document.querySelector("[data-auth-nav]");
    if (!nav) return;

    const user = session && session.user;
    if (!user) {
      nav.dataset.authUserId = "";
      nav.innerHTML = loggedOutMarkup();
      return;
    }

    nav.dataset.authUserId = user.id;
    // Show the greeting immediately from auth metadata, then refine with the profile row.
    nav.innerHTML = loggedInMarkup(firstName(null, user));

    const profile = await loadProfile(getClient(), user);
    if (nav.dataset.authUserId !== user.id) return;
    nav.innerHTML = loggedInMarkup(firstName(profile, user));
  }

  async function initAuthHeader() {
    const nav = document.querySelector("[data-auth-nav]");
    if (!nav) return;

    const supabase = getClient();
    if (!supabase) {
      nav.innerHTML = loggedOutMarkup();
      return;
    }

    let session = null;
    try {
      const { data } = await supabase.auth.getSession();
      session = (data && data.session) || null;
    } catch (err) {
      console.warn("Could not read the current session:", err);
    }

    await renderAuthNav(session);

    supabase.auth.onAuthStateChange(function (event, nextSession) {
      if (event === "SIGNED_OUT") {
        profileCache.clear();
        if (document.body && document.body.hasAttribute("data-requires-auth")) {
          window.location.replace("index.html");
          return;
        }
      }
      // Never await Supabase calls directly inside this callback (deadlock risk).
      window.setTimeout(function () {
        renderAuthNav(nextSession);
      }, 0);
    });
  }

  /* ---------- Login / sign-up page ---------- */
  function initAuthPage() {
    const page = document.querySelector("[data-auth-page]");
    if (!page) return;

    const supabase = getClient();
    const redirectTo = getRedirectTarget();
    const errorEl = document.getElementById("authError");
    const noticeEl = document.getElementById("authNotice");
    const signInForm = document.getElementById("signInForm");
    const signUpForm = document.getElementById("signUpForm");
    const signedInEl = document.getElementById("authSignedIn");
    const signedInAs = document.getElementById("authSignedInAs");
    const continueLink = document.getElementById("authContinue");
    const forgotLink = document.getElementById("forgotPasswordLink");
    const titleEl = document.getElementById("authTitle");
    const subtitleEl = document.getElementById("authSubtitle");
    const toggleEl = page.querySelector(".auth-toggle");
    const tabs = Array.prototype.slice.call(page.querySelectorAll("[data-auth-tab]"));
    const panels = Array.prototype.slice.call(page.querySelectorAll("[data-auth-panel]"));

    if (continueLink) continueLink.href = redirectTo;
    if (forgotLink) {
      const rawRedirect = new URLSearchParams(window.location.search).get("redirect");
      if (rawRedirect) {
        forgotLink.href = "reset-password.html?redirect=" + encodeURIComponent(rawRedirect);
      }
    }

    function hideMessages() {
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
      if (noticeEl) {
        noticeEl.textContent = "";
        noticeEl.hidden = true;
      }
    }

    function showError(message) {
      hideMessages();
      if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
      }
    }

    function showNotice(message) {
      hideMessages();
      if (noticeEl) {
        noticeEl.textContent = message;
        noticeEl.hidden = false;
      }
    }

    function clearFieldErrors() {
      Array.prototype.forEach.call(page.querySelectorAll(".field.has-error"), function (field) {
        field.classList.remove("has-error");
      });
    }

    function setMode(nextMode, options) {
      const isSignup = nextMode === "signup";
      const mode = isSignup ? "signup" : "signin";

      tabs.forEach(function (tab) {
        const active = tab.dataset.authTab === mode;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      });

      panels.forEach(function (panel) {
        panel.hidden = panel.dataset.authPanel !== mode;
      });

      if (titleEl) titleEl.textContent = isSignup ? "Create your account" : "Welcome back";
      if (subtitleEl) {
        subtitleEl.textContent = isSignup
          ? "Save your details for faster checkout."
          : "Sign in to reorder faster and view your orders.";
      }

      if (!options || !options.keepMessages) hideMessages();
      clearFieldErrors();

      if (options && options.focus) {
        const activePanel = page.querySelector('[data-auth-panel="' + mode + '"]');
        const firstInput = activePanel && activePanel.querySelector("input");
        if (firstInput) firstInput.focus();
      }
    }

    function setBusy(form, busy, busyLabel) {
      if (!form) return;
      const btn = form.querySelector('button[type="submit"]');
      if (!btn) return;

      if (!btn.dataset.label) btn.dataset.label = btn.textContent;
      btn.disabled = busy;
      btn.setAttribute("aria-busy", busy ? "true" : "false");
      btn.textContent = busy ? busyLabel : btn.dataset.label;
    }

    function markInvalid(input, message) {
      if (input) {
        const field = input.closest(".field");
        if (field) field.classList.add("has-error");
        input.focus();
      }
      showError(message);
      return false;
    }

    function friendlyError(err) {
      const message = String((err && err.message) || err || "").trim();
      const lower = message.toLowerCase();

      if (lower.indexOf("invalid login credentials") !== -1) {
        return "Incorrect email or password. Please try again.";
      }
      if (lower.indexOf("email not confirmed") !== -1) {
        return "Please confirm your email address before signing in.";
      }
      if (lower.indexOf("already registered") !== -1) {
        return "An account with this email already exists. Try signing in instead.";
      }
      if (lower.indexOf("password should be at least") !== -1) {
        return "Password must be at least 6 characters.";
      }
      if (lower.indexOf("rate limit") !== -1 || lower.indexOf("too many") !== -1) {
        return "Too many attempts. Please wait a moment and try again.";
      }
      if (lower.indexOf("failed to fetch") !== -1 || lower.indexOf("network") !== -1) {
        return "Could not reach the server. Please check your connection and try again.";
      }
      return message || "Something went wrong. Please try again.";
    }

    function showSignedIn(ctx) {
      if (!signedInEl) return;

      const name = firstName(ctx.profile, ctx.user);
      if (signedInAs) {
        signedInAs.textContent =
          "Hi, " + name + (ctx.user.email ? " · " + ctx.user.email : "");
      }

      signedInEl.hidden = false;
      if (toggleEl) toggleEl.hidden = true;
      panels.forEach(function (panel) {
        panel.hidden = true;
      });
      if (titleEl) titleEl.textContent = "Your account";
      if (subtitleEl) subtitleEl.textContent = "You're signed in.";
      hideMessages();
    }

    function showAuthForms() {
      if (signedInEl) signedInEl.hidden = true;
      if (toggleEl) toggleEl.hidden = false;
      setMode("signin");
    }

    authPageReset = showAuthForms;

    async function onSignIn(event) {
      event.preventDefault();
      hideMessages();

      const emailInput = document.getElementById("signinEmail");
      const passwordInput = document.getElementById("signinPassword");
      const email = emailInput.value.trim();
      const password = passwordInput.value;

      if (!email) return markInvalid(emailInput, "Please enter your email address.");
      if (!EMAIL_RE.test(email)) return markInvalid(emailInput, "Please enter a valid email address.");
      if (!password) return markInvalid(passwordInput, "Please enter your password.");

      setBusy(signInForm, true, "Signing in…");

      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email,
          password: password,
        });

        if (error) throw error;
        if (!data || !data.session) {
          throw new Error("Could not start a session. Please try again.");
        }

        window.location.replace(redirectTo);
      } catch (err) {
        showError(friendlyError(err));
        setBusy(signInForm, false);
      }
    }

    async function onSignUp(event) {
      event.preventDefault();
      hideMessages();

      const nameInput = document.getElementById("signupName");
      const phoneInput = document.getElementById("signupPhone");
      const emailInput = document.getElementById("signupEmail");
      const passwordInput = document.getElementById("signupPassword");

      const fullName = nameInput.value.trim().replace(/\s+/g, " ");
      const phoneRaw = phoneInput.value.trim();
      const email = emailInput.value.trim();
      const password = passwordInput.value;

      if (fullName.length < 2) {
        return markInvalid(nameInput, "Please enter your full name.");
      }
      if (fullName.length > 100) {
        return markInvalid(nameInput, "Name must be 100 characters or fewer.");
      }
      if (!isValidPakistaniPhone(phoneRaw)) {
        return markInvalid(
          phoneInput,
          "Enter a valid Pakistani mobile number (e.g. 03XX-XXXXXXX)."
        );
      }
      if (!EMAIL_RE.test(email)) {
        return markInvalid(emailInput, "Please enter a valid email address.");
      }
      if (password.length < 6) {
        return markInvalid(passwordInput, "Password must be at least 6 characters.");
      }

      const phone = normalizePhone(phoneRaw);
      setBusy(signUpForm, true, "Creating account…");

      try {
        const { data, error } = await supabase.auth.signUp({
          email: email,
          password: password,
          options: {
            data: {
              full_name: fullName,
              phone: phone,
            },
          },
        });

        if (error) throw error;

        // Email confirmation disabled — a session is available immediately.
        if (data && data.session) {
          window.location.replace(redirectTo);
          return;
        }

        // Supabase may return an obfuscated user (no identities) for an existing email.
        if (
          data &&
          data.user &&
          Array.isArray(data.user.identities) &&
          data.user.identities.length === 0
        ) {
          showError("An account with this email already exists. Please sign in instead.");
          setBusy(signUpForm, false);
          return;
        }

        // Email confirmation enabled — no session yet.
        const signInEmail = document.getElementById("signinEmail");
        if (signInEmail) signInEmail.value = email;
        setMode("signin", { keepMessages: true });
        showNotice(
          "Account created! Check your email to confirm your address, then sign in."
        );
        setBusy(signUpForm, false);
      } catch (err) {
        showError(friendlyError(err));
        setBusy(signUpForm, false);
      }
    }

    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        setMode(tab.dataset.authTab, { focus: true });
      });
    });

    if (toggleEl) {
      toggleEl.addEventListener("keydown", function (event) {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const next = event.key === "ArrowRight" ? "signup" : "signin";
        setMode(next, { focus: true });
        const nextTab = page.querySelector('[data-auth-tab="' + next + '"]');
        if (nextTab) nextTab.focus();
      });
    }

    if (signInForm) signInForm.addEventListener("submit", onSignIn);
    if (signUpForm) signUpForm.addEventListener("submit", onSignUp);

    page.addEventListener("input", function (event) {
      const field = event.target.closest(".field");
      if (field) field.classList.remove("has-error");
      hideMessages();
    });

    if (!supabase) {
      showError(
        "Authentication is unavailable right now. Please refresh the page and try again."
      );
      [signInForm, signUpForm].forEach(function (form) {
        if (!form) return;
        const btn = form.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
      });
      return;
    }

    const initialMode = new URLSearchParams(window.location.search).get("mode");
    setMode(initialMode === "signup" || window.location.hash === "#signup" ? "signup" : "signin");

    getSignedInProfile().then(function (ctx) {
      if (ctx) showSignedIn(ctx);
    });
  }

  /* ---------- Logout (works in the header and on login.html) ---------- */
  document.addEventListener("click", async function (event) {
    const button = event.target.closest("[data-auth-logout]");
    if (!button) return;

    event.preventDefault();

    const supabase = getClient();
    if (!supabase) return;

    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = "Signing out…";

    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;

      profileCache.clear();

      if (document.body && document.body.hasAttribute("data-requires-auth")) {
        window.location.replace("index.html");
        return;
      }

      const nav = document.querySelector("[data-auth-nav]");
      if (nav) {
        nav.dataset.authUserId = "";
        nav.innerHTML = loggedOutMarkup();
      }

      if (typeof authPageReset === "function") authPageReset();
    } catch (err) {
      console.warn("Sign out failed:", err);
      button.disabled = false;
      button.textContent = originalLabel;
      showError("Could not sign out. Please try again.");
    }

    function showError(message) {
      const errorEl = document.getElementById("authError");
      if (!errorEl) return;
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
  });

  /* ---------- Account dropdown (delegated so innerHTML re-renders stay wired) ---------- */
  function closeAccountMenus(returnFocus) {
    document.querySelectorAll("[data-account-menu]").forEach(function (menu) {
      const trigger = menu.querySelector(".account-trigger");
      const dropdown = menu.querySelector(".account-dropdown");
      if (dropdown && !dropdown.hidden) {
        dropdown.hidden = true;
      }
      if (trigger) {
        const wasOpen = trigger.getAttribute("aria-expanded") === "true";
        trigger.setAttribute("aria-expanded", "false");
        if (returnFocus && wasOpen) trigger.focus();
      }
    });
  }

  document.addEventListener("click", function (event) {
    const trigger = event.target.closest(".account-trigger");
    if (trigger) {
      const menu = trigger.closest("[data-account-menu]");
      const dropdown = menu && menu.querySelector(".account-dropdown");
      if (!dropdown) return;
      const isOpen = trigger.getAttribute("aria-expanded") === "true";
      closeAccountMenus(false);
      if (!isOpen) {
        trigger.setAttribute("aria-expanded", "true");
        dropdown.hidden = false;
      }
      return;
    }

    if (event.target.closest(".account-dropdown .account-item")) {
      closeAccountMenus(false);
      return;
    }

    if (!event.target.closest("[data-account-menu]")) {
      closeAccountMenus(false);
    }
  });

  document.addEventListener("keydown", function (event) {
    const trigger = event.target.closest(".account-trigger");
    if (trigger && event.key === "ArrowDown") {
      const menu = trigger.closest("[data-account-menu]");
      const dropdown = menu && menu.querySelector(".account-dropdown");
      if (!dropdown) return;
      event.preventDefault();
      closeAccountMenus(false);
      trigger.setAttribute("aria-expanded", "true");
      dropdown.hidden = false;
      const firstItem = dropdown.querySelector(".account-item");
      if (firstItem) firstItem.focus();
      return;
    }

    const openDropdown = document.querySelector(".account-dropdown:not([hidden])");
    if (!openDropdown) return;

    if (event.key === "Escape") {
      event.preventDefault();
      closeAccountMenus(true);
      return;
    }

    if (event.key === "Tab") {
      closeAccountMenus(false);
      return;
    }

    if (event.target.closest(".account-dropdown") && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      const items = Array.from(openDropdown.querySelectorAll(".account-item"));
      if (!items.length) return;
      event.preventDefault();
      const idx = items.indexOf(document.activeElement);
      const nextIdx =
        event.key === "ArrowDown"
          ? (idx + 1) % items.length
          : (idx - 1 + items.length) % items.length;
      items[nextIdx].focus();
    }
  });

  /* ---------- Password recovery page (reset-password.html) ---------- */
  function initResetPasswordPage() {
    const page = document.querySelector("[data-reset-page]");
    if (!page) return;

    const supabase = getClient();
    const titleEl = document.getElementById("resetTitle");
    const subtitleEl = document.getElementById("resetSubtitle");
    const errorEl = document.getElementById("resetError");
    const noticeEl = document.getElementById("resetNotice");
    const verifyingEl = document.getElementById("resetVerifying");
    const requestPanel = document.getElementById("resetRequestPanel");
    const invalidPanel = document.getElementById("resetInvalidPanel");
    const updatePanel = document.getElementById("resetUpdatePanel");
    const successPanel = document.getElementById("resetSuccessPanel");
    const requestForm = document.getElementById("resetRequestForm");
    const updateForm = document.getElementById("resetUpdateForm");
    const requestNewBtn = document.getElementById("requestNewResetBtn");
    const backToLoginLink = document.getElementById("resetBackToLogin");
    const returnToLoginLink = document.getElementById("resetReturnToLogin");

    const rawRedirect = new URLSearchParams(window.location.search).get("redirect");
    const loginUrl = rawRedirect
      ? "login.html?redirect=" + encodeURIComponent(rawRedirect)
      : "login.html";
    if (backToLoginLink) backToLoginLink.href = loginUrl;
    if (returnToLoginLink) returnToLoginLink.href = loginUrl;

    function hideMessages() {
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
      if (noticeEl) {
        noticeEl.textContent = "";
        noticeEl.hidden = true;
      }
    }

    function showError(message) {
      hideMessages();
      if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
      }
    }

    function showNotice(message) {
      hideMessages();
      if (noticeEl) {
        noticeEl.textContent = message;
        noticeEl.hidden = false;
      }
    }

    function clearFieldErrors() {
      Array.prototype.forEach.call(page.querySelectorAll(".field.has-error"), function (field) {
        field.classList.remove("has-error");
      });
    }

    function setBusy(form, busy, busyLabel) {
      if (!form) return;
      const btn = form.querySelector('button[type="submit"]');
      if (!btn) return;
      if (!btn.dataset.label) btn.dataset.label = btn.textContent;
      btn.disabled = busy;
      btn.setAttribute("aria-busy", busy ? "true" : "false");
      btn.textContent = busy ? busyLabel : btn.dataset.label;
    }

    function markInvalid(input, message) {
      if (input) {
        const field = input.closest(".field");
        if (field) field.classList.add("has-error");
        input.focus();
      }
      showError(message);
      return false;
    }

    function showPanel(panelName) {
      if (verifyingEl) verifyingEl.hidden = panelName !== "verifying";
      if (requestPanel) requestPanel.hidden = panelName !== "request";
      if (invalidPanel) invalidPanel.hidden = panelName !== "invalid";
      if (updatePanel) updatePanel.hidden = panelName !== "update";
      if (successPanel) successPanel.hidden = panelName !== "success";
      clearFieldErrors();

      if (panelName === "request") {
        if (titleEl) titleEl.textContent = "Forgot your password?";
        if (subtitleEl) {
          subtitleEl.textContent =
            "Enter your email address and we'll send you a link to reset your password.";
        }
      } else if (panelName === "verifying") {
        if (titleEl) titleEl.textContent = "Checking reset link";
        if (subtitleEl) subtitleEl.textContent = "Please wait a moment…";
      } else if (panelName === "invalid") {
        if (titleEl) titleEl.textContent = "Reset link unavailable";
        if (subtitleEl) subtitleEl.textContent = "This link cannot be used to reset your password.";
      } else if (panelName === "update") {
        if (titleEl) titleEl.textContent = "Set a new password";
        if (subtitleEl) subtitleEl.textContent = "Choose a strong password for your account.";
      } else if (panelName === "success") {
        if (titleEl) titleEl.textContent = "All set!";
        if (subtitleEl) subtitleEl.textContent = "Your password has been updated.";
      }
    }

    function cleanUrl() {
      try {
        window.history.replaceState(null, "", "reset-password.html");
      } catch (e) {
        /* ignore history errors */
      }
    }

    function parseAuthParams() {
      const searchParams = new URLSearchParams(window.location.search);
      const hashRaw = window.location.hash ? window.location.hash.replace(/^#/, "") : "";
      const hashParams = new URLSearchParams(hashRaw);
      return {
        error: searchParams.get("error") || hashParams.get("error") || "",
        errorCode: searchParams.get("error_code") || hashParams.get("error_code") || "",
        errorDescription:
          searchParams.get("error_description") || hashParams.get("error_description") || "",
        type: searchParams.get("type") || hashParams.get("type") || "",
        hasAccessToken: Boolean(hashParams.get("access_token")),
        hasCode: Boolean(searchParams.get("code")),
      };
    }

    page.addEventListener("input", function (event) {
      const field = event.target.closest(".field");
      if (field) field.classList.remove("has-error");
      hideMessages();
    });

    if (requestNewBtn) {
      requestNewBtn.addEventListener("click", function () {
        hideMessages();
        cleanUrl();
        showPanel("request");
        const emailInput = document.getElementById("resetEmail");
        if (emailInput) emailInput.focus();
      });
    }

    if (!supabase) {
      showPanel("request");
      showError(
        "Password recovery is unavailable right now. Please refresh the page and try again."
      );
      if (requestForm) {
        const btn = requestForm.querySelector('button[type="submit"]');
        if (btn) btn.disabled = true;
      }
      return;
    }

    if (requestForm) {
      requestForm.addEventListener("submit", async function (event) {
        event.preventDefault();
        hideMessages();

        const emailInput = document.getElementById("resetEmail");
        const email = emailInput ? emailInput.value.trim() : "";

        if (!email) return markInvalid(emailInput, "Please enter your email address.");
        if (!EMAIL_RE.test(email)) {
          return markInvalid(emailInput, "Please enter a valid email address.");
        }

        setBusy(requestForm, true, "Sending link…");

        try {
          const redirectTo = new URL("reset-password.html", window.location.href).href;
          const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: redirectTo,
          });

          if (error) {
            const msg = String(error.message || "").toLowerCase();
            if (msg.indexOf("rate limit") !== -1 || msg.indexOf("too many") !== -1) {
              throw new Error("Too many attempts. Please wait a moment and try again.");
            }
            if (msg.indexOf("failed to fetch") !== -1 || msg.indexOf("network") !== -1) {
              throw new Error("Could not reach the server. Please check your connection and try again.");
            }
          }

          // Neutral confirmation message: never reveal whether the email is registered.
          showNotice(
            "If an account exists for that email address, we've sent a password reset link. Please check your inbox and spam folder."
          );
          requestForm.reset();
        } catch (err) {
          showError(err.message || "Could not send reset link. Please try again.");
        } finally {
          setBusy(requestForm, false);
        }
      });
    }

    if (updateForm) {
      updateForm.addEventListener("submit", async function (event) {
        event.preventDefault();
        hideMessages();

        const newPasswordInput = document.getElementById("newPassword");
        const confirmInput = document.getElementById("confirmPassword");
        const newPassword = newPasswordInput ? newPasswordInput.value : "";
        const confirmPassword = confirmInput ? confirmInput.value : "";

        if (newPassword.length < 6) {
          return markInvalid(newPasswordInput, "Password must be at least 6 characters.");
        }
        if (newPassword !== confirmPassword) {
          return markInvalid(confirmInput, "Passwords do not match. Please re-enter them.");
        }

        setBusy(updateForm, true, "Updating password…");

        try {
          const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
          if (sessionErr || !sessionData || !sessionData.session) {
            throw new Error(
              "Your password reset session has expired. Please request a new reset link."
            );
          }

          const { error } = await supabase.auth.updateUser({
            password: newPassword,
          });
          if (error) throw error;

          window.__passwordRecoveryActive = false;
          updateForm.reset();
          cleanUrl();

          try {
            await supabase.auth.signOut();
          } catch (e) {
            /* ignore signOut errors */
          }

          hideMessages();
          showPanel("success");
        } catch (err) {
          const msg = String((err && err.message) || err || "");
          const lower = msg.toLowerCase();
          if (lower.indexOf("different from the old password") !== -1) {
            showError("Your new password must be different from your current password.");
          } else if (lower.indexOf("at least 6") !== -1) {
            showError("Password must be at least 6 characters.");
          } else if (lower.indexOf("expired") !== -1 || lower.indexOf("session") !== -1) {
            showPanel("invalid");
            showError("Your password reset link has expired. Please request a new one.");
          } else {
            showError(msg || "Could not update your password. Please try again.");
          }
          setBusy(updateForm, false);
        }
      });
    }

    // Determine initial state (never trust URL alone — require a verified PASSWORD_RECOVERY session).
    const urlInfo = parseAuthParams();
    if (urlInfo.error || urlInfo.errorCode) {
      cleanUrl();
      showPanel("invalid");
      showError(
        "This password reset link is invalid, expired, or has already been used. Please request a new one."
      );
      return;
    }

    const hasRecoveryHint =
      Boolean(window.__passwordRecoveryActive) ||
      urlInfo.type === "recovery" ||
      urlInfo.hasAccessToken ||
      urlInfo.hasCode;

    if (!hasRecoveryHint) {
      showPanel("request");
      return;
    }

    let resolved = false;
    let timeoutId = null;

    function enterRecoveryForm() {
      if (resolved) return;
      resolved = true;
      if (timeoutId) window.clearTimeout(timeoutId);
      cleanUrl();
      hideMessages();
      showPanel("update");
      const pwdInput = document.getElementById("newPassword");
      if (pwdInput) pwdInput.focus();
    }

    function enterInvalidState() {
      if (resolved) return;
      resolved = true;
      if (timeoutId) window.clearTimeout(timeoutId);
      cleanUrl();
      showPanel("invalid");
      showError(
        "This password reset link is invalid, expired, or has already been used. Please request a new one."
      );
    }

    showPanel("verifying");

    supabase.auth.onAuthStateChange(function (event, session) {
      if (event === "PASSWORD_RECOVERY" && session && session.user) {
        window.__passwordRecoveryActive = true;
        window.setTimeout(enterRecoveryForm, 0);
      }
    });

    supabase.auth
      .getSession()
      .then(function (res) {
        const session = res && res.data && res.data.session;
        if (window.__passwordRecoveryActive && session && session.user) {
          enterRecoveryForm();
        }
      })
      .catch(function () {
        /* fallback timeout will handle invalid state */
      });

    timeoutId = window.setTimeout(function () {
      if (!resolved) enterInvalidState();
    }, 4000);
  }

  /* ---------- Init ---------- */
  function init() {
    const yearEl = document.getElementById("year");
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    initAuthHeader();
    initAuthPage();
    initResetPasswordPage();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  /* Public helpers used by checkout.js and other page scripts. */
  window.DeraAuth = {
    getRedirectTarget: getRedirectTarget,
    getSignedInProfile: getSignedInProfile,
    normalizePhone: normalizePhone,
    refreshHeader: function () {
      return getSignedInProfile().then(function (ctx) {
        return renderAuthNav(ctx ? ctx.session : null);
      });
    },
  };
})();
