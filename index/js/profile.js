/* ============================================================
   Dera Karahi — My Profile (profile.html)
   ============================================================ */

(async function () {
  "use strict";

  if (!window.DeraAuth || typeof window.DeraAuth.getSignedInProfile !== "function") return;

  const ctx = await window.DeraAuth.getSignedInProfile();
  if (!ctx) return;

  const nameEl = document.getElementById("profileName");
  const emailEl = document.getElementById("profileEmail");
  const phoneEl = document.getElementById("profilePhone");

  if (nameEl) nameEl.textContent = ctx.profile?.full_name || "Not set";
  if (emailEl) emailEl.textContent = ctx.user?.email || "Not set";
  if (phoneEl) phoneEl.textContent = ctx.profile?.phone || "Not set";
})();
