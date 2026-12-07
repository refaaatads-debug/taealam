#!/usr/bin/env node
// Prebuild guard: fail the build when required public frontend variables are
// missing or point at the wrong stack. Runs automatically before `npm run build`.
//
// Why: the frontend has no default for these values. A build made without them
// either ships a login page whose security check can never load (no Turnstile
// key) or an app that talks to one stack with the other stack's key.
//
// Per-target values (set them in the shell or CI, never commit them):
//   Hostinger  app.ajyalalmaerifa.com : VITE_SUPABASE_URL=https://app.ajyalalmaerifa.com
//                                       VITE_SUPABASE_PUBLISHABLE_KEY=<Hostinger anon key>
//   Oracle     ajyalalmaerifa.com     : VITE_SUPABASE_URL=https://ajyalalmaerifa.com
//                                       VITE_SUPABASE_PUBLISHABLE_KEY=<Oracle anon key>
//   Both                              : VITE_TURNSTILE_SITE_KEY=<Cloudflare Turnstile site key>
// See docs/BUILD_ENV.md.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

// Vite also reads .env files, so read the same files here (process env wins).
const fileEnv = {};
for (const f of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) fileEnv[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
const val = (n) => (process.env[n] ?? fileEnv[n] ?? "").trim();

const REQUIRED = ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_TURNSTILE_SITE_KEY"];
const errors = [];

for (const n of REQUIRED) if (!val(n)) errors.push(`${n} is missing or empty.`);

let host = "";
const url = val("VITE_SUPABASE_URL");
if (url) {
  try {
    const u = new URL(url);
    host = u.hostname;
    if (u.protocol !== "https:") errors.push("VITE_SUPABASE_URL must be an https URL.");
  } catch {
    errors.push("VITE_SUPABASE_URL is not a valid URL.");
  }
}

const key = val("VITE_SUPABASE_PUBLISHABLE_KEY");
if (key && /service_role|sb_secret_/i.test(key)) errors.push("A server-only key must not be used in the frontend.");

// The Hostinger (app.*) anon key must never be baked into an apex build.
// Only the SHA-256 of that public key is stored here.
const HOSTINGER_ANON_SHA256 = "88de74a88cc905a95ffaf745773ff0e7e65c75db030e58009cde720edc8356a6";
const keyHash = key ? createHash("sha256").update(key).digest("hex") : "";
if (host === "ajyalalmaerifa.com" && keyHash === HOSTINGER_ANON_SHA256) {
  errors.push("Apex build (ajyalalmaerifa.com) is using the Hostinger anon key. Use the Oracle anon key.");
}
if (host === "app.ajyalalmaerifa.com" && key && keyHash !== HOSTINGER_ANON_SHA256) {
  console.warn("check-build-env: warning: app.ajyalalmaerifa.com build uses a key that is not the known Hostinger anon key.");
}

if (errors.length) {
  console.error("\nBuild blocked by scripts/check-build-env.mjs:");
  for (const e of errors) console.error("  - " + e);
  console.error("Set the variables for the target you are building (see docs/BUILD_ENV.md) and retry.\n");
  process.exit(1);
}
console.log(`check-build-env: ok (target host ${host || "unknown"}, turnstile key set, supabase key set)`);
