# Zeni encrypted relay

A Node 22+ HTTP mailbox service for the Zeni mobile wallet and browser SDK. It forwards encrypted packets; it does not sign transactions, handle wallet keys, pay gas, or index chain transactions.

Development from the repository root:

```sh
pnpm dev:relay
```

Production with Docker Compose and automatic Caddy HTTPS:

```sh
cd apps/relay
export RELAY_DOMAIN=relay.your-domain.com
export ALLOWED_ORIGINS=https://your-app.com,https://another-integrated-app.com
docker compose up --build -d
```

Point the domain's DNS A/AAAA records at the server and open inbound TCP 80/443. Port 8787 stays on the internal Docker network. Do not publish it separately. Set every SDK's `relayUrl` to the public HTTPS origin. Serve the demo/web app separately; the relay does not host it.

Production requires a nonempty `ALLOWED_ORIGINS`. Each entry is an exact origin, including port if nonstandard, with no trailing slash. Local development accepts HTTP localhost/127.0.0.1. Browser Origin is an admission/CORS control, not proof against a non-browser client spoofing a header.

V1 stores up to 1,000 sessions in memory. Pairing TTL is five minutes; session TTL is one hour. Each recipient queue has 32 slots; total unique frames per session are capped at 1,000. JSON requests are bounded to 32 KB. Authentication credentials are random 256-bit bearer tokens, stored as SHA-256 digests; wallet QR tokens rotate on approval. Tokens are not placed in relay URLs. `/healthz` is public and exposes no session statistics or data.

Run one instance. Restarting loses sessions and clients must reconnect. Do not put replicas behind a random load balancer without first implementing a shared transactional store. The included proxy does not enable access logging. Keep Authorization, pairing URIs, plaintext, and request bodies out of any observability tooling you add.

There is an aggregate 2,400-requests/minute and 10-pairings/minute limit per socket IP. Forwarded headers are deliberately not trusted. With the included reverse proxy these limits apply to the proxy address, so this deployment is intended for a small beta. Configure trustworthy per-client limits at your ingress and capacity-test before a broader rollout. The service also limits total in-memory sessions/queues. It is not a DDoS protection service.

API:

### Durable encrypted notes and Split receipts

1. In a dedicated Supabase project, apply [`notes.sql`](notes.sql) once. Leave RLS enabled and do not add public table policies.
2. On **the relay service only** (Render Environment or Compose), set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Use the project URL and server-side service-role credential, never a wallet secret. Do not put this credential in a `VITE_*` variable or a browser build.
3. In `ALLOWED_ORIGINS`, **keep existing mobile/web origins** and add the Split site and `chrome-extension://<installed-extension-id>` (from `chrome://extensions`). Add unpacked test IDs and loopback web origins explicitly for development.
4. Redeploy the Node relay, then distribute the rebuilt extension and web app. Clients use `https://zeni-wallet.onrender.com/v1/notes/`. `/healthz` only checks the pairing service; a GET to `/v1/notes/0x` followed by 64 zeroes should return `404` with `Note not found` for a configured empty store, not `503` or the old `Not found` route.

`POST /v1/notes/:digest` accepts `{packet}`; `GET` returns the same object. The digest is `0x` + lowercase SHA-256 of the exact packet UTF-8 bytes. Writes require a permitted browser Origin, an exact digest match, and a bounded versioned encrypted envelope. Inserts are idempotent. No list, replacement or delete endpoint is exposed. Route validation checks format, not sender authenticity: the recipient verifies the registered signer and decrypts locally. Mobile session storage remains unchanged; without database configuration only the new routes return 503.

Retention: packet rows persist across relay restarts, without automatic expiry. Anyone with the digest can retrieve the encrypted envelope, including its public sender, recipient, and payment context. Never log bodies, database credentials or private keys. Deleting a row or losing backups breaks future retrieval. Set database spending/storage alerts, backups, and trusted ingress rate limits before a public launch; browser origins alone do not authenticate uploads. A verified upload can remain even if the subsequent payment fails.

### Pairing API

Split history activation: apply `split-history.sql` after `notes.sql` in the relay's Supabase project. Deploy the updated relay with dependencies installed and allow the exact client origins, including `https://ios.zeni-wallet.app`. Check delivery between two test accounts before announcing hosted inbox availability. No prior links are automatically imported. The inbox lists the latest 50 sent/received requests (not proof of payment). The relay sees both addresses, timestamps and public settlement terms, not the receipt text. Reads and batch indexing require a single-use, account-bound typed signature. Recipients still verify the registered ML-DSA-87 signature and decrypt locally before payment. If indexing cannot be confirmed, clients retain matching self-contained links rather than issuing a second bill.

- `POST /v1/sessions` with browser Origin and `{name}`: returns session ID plus separate browser/wallet pairing credentials.
- `GET /v1/sessions/:id`: authenticated site metadata and expiry.
- `POST /v1/sessions/:id/activate`: wallet only, consumes the QR credential and returns the session wallet token.
- `POST /v1/sessions/:id/messages`: authenticated encrypted frame `{id,iv,ciphertext}`. Frames are delivered only to the opposite role; retries with the same frame ID are idempotent.
- `GET /v1/sessions/:id/messages?after=N`: returns ordered frames and acknowledges/prunes frames up to cursor N.
- `DELETE /v1/sessions/:id`: either endpoint revokes the session.

The protocol binds session and sender role inside AES-GCM AAD, and clients deduplicate decrypted request IDs. An opaque relay cannot verify the meaning of a wallet approval or protect users from a malicious connected dApp. Wallet-side validation and user review remain mandatory.
