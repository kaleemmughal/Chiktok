

# Security Testing Notes



| Attack | Test | Defense | Result |

| ------ | ---- | ------- | ------ |

| Bot flood / CAPTCHA bypass | Sent a direct curl POST request without a Turnstile token. | Server-side Cloudflare Turnstile verification. | PASS: HTTP 400 `captcha\_failed` |

| Prank spam / Order abuse | Submitted four orders using the same phone number. | 3 orders per 10 minutes per phone number; 10 per 10 minutes per IP hash. | PASS: 4th order returns HTTP 429 |

| Leaked keys | Used `git grep` and `git log -S` to search the codebase and Git history. | Secret keys stored only in Cloudflare environment variables. | PASS: None found |

| Database leaks | Checked Supabase Security Advisor, Query A and Query C. | RLS enabled on 12 tables; branch manager isolation. | PASS: 0 gaps, 0 rows |

| Cross-Site Scripting (XSS) | Submitted malicious HTML/JavaScript in customer name and order notes. Checked admin.html, track.html and my-orders.html. | `textContent` / `escapeHTML` prevent injected HTML and JavaScript execution. | PASS: Displayed as plain text |

TURNSTILE_SECRET_KEY and IP_HASH_SALT are set in Cloudflare and the site was redeployed.

Replace the "Cloudflare WAF rule" line with: "/api/check-promo is limited to 10 requests per minute per IP using rate_limit_hit() in Supabase, and promo errors use one generic message." Promo guessing through checkout is already limited by Turnstile plus the phone and IP limits.



