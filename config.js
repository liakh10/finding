// Site config, read by every page (window.FINDING) and by site/build.mjs and api/*.js (regex over this file).
// CA stays "SOON" until the token exists; then the owner pastes the mint here and pushes (the site shows a copy button).
const CA = "SOON";
// The site's domain once the owner buys one (SPEC §14.1): canonical links, link previews, the host printed on cards.
// Empty = the host the site is served from (absolute preview links fall back to VERCEL_PROJECT_PRODUCTION_URL at build time).
const DOMAIN = "";
// Public API origin for /v1/* ("" = same origin as the site).
const API_BASE = "";
// X profile URL. Stays empty until the owner creates the account; empty hides the button everywhere.
const X = "";
// The finding program id once deployed (CONTRACT §1). Empty = the developer snippets show a placeholder.
const PROGRAM = "";
// Apostille's site origin, for receipt links (/r/:id). Empty = receipt ids are shown without a link.
const APOSTILLE_SITE = "";

window.FINDING = { CA, DOMAIN, API_BASE, X, PROGRAM, APOSTILLE_SITE };
