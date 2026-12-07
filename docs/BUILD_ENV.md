# Build environment per target

The repo no longer tracks a `.env` file. Every build must get these public values
from the shell or CI. `npm run build` runs `scripts/check-build-env.mjs` first and
stops if any is missing or if an apex build carries the Hostinger key.

| Variable | Hostinger (app.ajyalalmaerifa.com) | Oracle (ajyalalmaerifa.com) |
| --- | --- | --- |
| VITE_SUPABASE_URL | https://app.ajyalalmaerifa.com | https://ajyalalmaerifa.com |
| VITE_SUPABASE_PUBLISHABLE_KEY | Hostinger anon key | Oracle anon key |
| VITE_TURNSTILE_SITE_KEY | same Cloudflare Turnstile site key (the domain must be in its hostname list) | same |
| VITE_GOOGLE_MAPS_API_KEY | browser-restricted Maps key | same |

The two stacks have separate databases and keys. Never build one target with the other's values.

Hostinger CI: the deploy workflow reads URL and anon key from the server's
`/root/taealam/.env` and injects the Turnstile and Maps keys explicitly. It does not use any file from git.

Manual build example (Oracle):
`VITE_SUPABASE_URL=https://ajyalalmaerifa.com VITE_SUPABASE_PUBLISHABLE_KEY=... VITE_TURNSTILE_SITE_KEY=... npm run build`
