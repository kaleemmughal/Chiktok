

# Security Testing Notes

| Attack | Test | Defense | Result |
|---|---|---|---|
| Bot flood | Direct curl POST with no Turnstile token | Server-side Cloudflare Turnstile verification | PASS: HTTP 400 `captcha_failed` |
| Prank spam | Four orders with the same phone number | 3 per 10 minutes per phone, 10 per 10 minutes per IP hash | PASS: 4th order returns 429 |
| Promo code guessing | 12 rapid calls to /api/check-promo | `rate_limit_hit()` in Supabase, 10 per minute per IP, one generic error message | PASS: 429 after 10 |
| Leaked keys | `git grep` and `git log -S` on files and history | Secret keys only in Cloudflare variables | PASS: none found |
| Database leaks | Security Advisor, RLS query, branch manager isolation query | RLS on all 13 public tables | PASS: 0 gaps, 0 rows |
| XSS | Malicious HTML/JS in name and notes, checked admin, track, my-orders | `textContent` / `escapeHTML` / `safeUrl` | PASS: shown as plain text |

TURNSTILE_SECRET_KEY and IP_HASH_SALT are set in Cloudflare and the site was redeployed.

## Known Advisor warnings (intentional)
- `is_admin()` and `can_manage_branch()` must stay executable by anon. RLS policies call them.
- `admin_delete_branch()` is callable by signed-in users and checks for admin inside.
- `api_hits` has RLS enabled with no policy on purpose. Only the server key uses it.