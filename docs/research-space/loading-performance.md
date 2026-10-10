# Research loading performance (2026-10-10)

The deployed test release was `20261010-164902-3f8945b`. The research portal loads its official profile data as a classic deferred script, preserving the sandbox/Safari loading order. `official.js` is 2,373,298 bytes and the test Nginx served it uncompressed with `no-store`. Browser measurements recorded 1,915 ms for this resource and a separate navigation took 8.52 seconds to DOMContentLoaded. Script work was 41 ms; a direction navigation added 23 ms of script work. This evidence identifies resource transfer as the observed entry bottleneck, without proving every browser/network scenario has the same cause.

## Test deployment configuration

Insert `deploy/split/web/nginx-test-knowledge-gzip.conf.snippet` only in the existing HTTPS server for `test.iwiki.ssemarket.cn`, before the fallback location. Keep the existing document cache headers. This targets public static `/knowledge/` resources and does not change production, API, WebSocket, permissions, or release selection.

Back up the existing server configuration, run `nginx -t -c /etc/nginx/custom.conf`, then reload only after validation. On SSE_Market the active configuration is `/root/SSE_Market/nginx_proxy/nginx.conf`; the test-only block was applied and checked on 2026-10-10 at 17:09 CST. Normal app release deployment does not rewrite this block. Keep the snippet when replacing the server configuration.

## Verification

Request `/knowledge/research/official.js` with `Accept-Encoding: identity` and `gzip`. The gzip response must have `Content-Encoding: gzip` and `Vary: Accept-Encoding`; decompress both and compare SHA-256, and retain `Cache-Control: no-cache, no-store, must-revalidate`.

Measured decoded SHA-256: `5b307d36d948daed100dc5311670bdd051487ea84ea70d102271353759950018`.

The gzip payload was 320,651 bytes (86.5% less), with identical decoded content. Same-machine HTTP requests measured 1.204 seconds uncompressed and 0.275 seconds compressed. Browser network measurements changed from 1,915 ms / 2,373,608 bytes including headers to 726 ms / 321,092 bytes. Browser DOMContentLoaded after compression was 1.263 seconds in the recorded run. These are observations, not latency guarantees.

The real authenticated portal still displayed 34 directions and 40 faculty profiles, with no captured console errors. For rollback, restore the saved Nginx file, validate, and reload; no database rollback is required.
