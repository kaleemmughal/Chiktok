/* ============================================================
   Central Restaurant Configuration
   ------------------------------------------------------------
   Edit this single file to rebrand the entire website for a
   different restaurant (name, logo, colours, contact details,
   currency, social links, and footer text).
   ============================================================ */

const RESTAURANT_CONFIG = {
  // Core Identity
  restaurantName: "The Spice Kitchen",
  websiteName: "The Spice Kitchen",
  tagline: "Freshly Prepared, Served Hot",
  shortTagline: "Authentic Cuisine & Grill",
  description:
    "Order freshly prepared dishes online from The Spice Kitchen. Delivery and pickup available.",
  logoUrl: "assets/logo.svg",

  // Brand Colours (applied to CSS custom properties on load)
  colors: {
    primary: "#d92525",
    primaryDark: "#a81414",
    primaryDeep: "#8f1018",
    primaryHover: "#b91c1c",
    accent: "#ffb400",
    accentSoft: "#fff3d6",
  },

  // Contact & Location
  phone: "+1 (555) 010-2030",
  email: "hello@example-restaurant.com",
  adminEmailPlaceholder: "admin@example-restaurant.com",
  address: "123 Main Street, Downtown",
  hours: "Mon–Sun · 12:00 PM – 12:00 AM",
  openingHours: [
    "Monday – Thursday · 12 PM – 12 AM",
    "Friday · 2 PM – 12 AM",
    "Saturday – Sunday · 12 PM – 1 AM",
  ],

  // Hero & Storefront Copy
  hero: {
    eyebrow: "Freshly Cooked to Order",
    headline: "Great Food, Delivered Hot",
    subtitle:
      "Signature dishes, grill favourites, and more — prepared fresh and delivered straight to your door.",
    imageUrl:
      "https://images.unsplash.com/photo-1563379091339-03246963d96c?auto=format&fit=crop&w=900&q=80",
    imageAlt: "Signature dish",
    rating: "4.8 ★",
  },
  prepTime: "25–35 min",
  deliveryTime: "40–50 min",
  emptyCartMessage: "Add some delicious items to get started!",

  // Social Media Links (leave empty string "" to hide a link)
  social: {
    instagram: "",
    facebook: "",
    whatsapp: "",
    tiktok: "",
  },

  // Footer
  footerDescription:
    "Freshly prepared food cooked with care. Order online for fast delivery or convenient pickup.",
  footerCopyrightSuffix: "All rights reserved.",

  // Currency & Formatting
  currencySymbol: "Rs",
  currencyLocale: "en-PK",

  // Ordering Rules (fallbacks when branch-level settings are not used)
  deliveryFee: 150,
  freeDeliveryThreshold: 1500,
  minOrder: 300,

  // Delivery Map Defaults
  mapDefaultCenter: [33.5651, 73.0169],
  mapDefaultZoom: 13,
  mapTileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  mapAttribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',

  // LocalStorage / SessionStorage key prefix
  storagePrefix: "restaurant-app",

  // Backend (Supabase)
  supabaseUrl: "https://gwvzjazdwrkuzuijjzrb.supabase.co",
  supabaseKey: "sb_publishable_2CggYIxbMk87FfYKc2Xt5A_RdNTGjjZ",
  turnstileSiteKey: "0x4AAAAAAGuwMT9-YNJ3txhG",
};

if (typeof window !== "undefined") {
  window.RESTAURANT_CONFIG = RESTAURANT_CONFIG;
}
