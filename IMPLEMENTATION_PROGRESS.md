# Implementation progress

## Architecture

- MERN application: Express API and MongoDB/Mongoose backend, React/Vite frontend, and Tailwind CSS.
- Express serves the built Vite app in production; Vite proxies `/api` to Express during development.
- MongoDB stores admins, events, messages, and sessions. Guest photos use Cloudinary server-side when configured.
- Admin authentication uses bcrypt password hashes, Mongo-backed server sessions, HTTP-only SameSite cookies, CSRF tokens, and rate limits.
- Each event receives a random URL slug. QR PNG/SVG files are generated from `APP_URL` plus that slug.

## Phases

- [x] Phase 0 — inspected the empty workspace; no existing app, package manager, or Git repository to preserve. Followed the direct user requirement for MERN/Vite where the attached guide suggested Next.js.
- [x] Phase 1 — scaffolded Express, React/Vite, Tailwind CSS, app routes, shared styles, and setup documentation.
- [x] Phase 2 — Mongo connection reuse, Admin/Event/Message models and indexes, Zod validation, and safe first-admin seed command.
- [x] Phase 3 — login/logout, bcrypt password verification, Mongo sessions, CSRF protection, protected admin APIs, login rate limiting.
- [x] Phase 4 — event create/list/edit/status/delete, unique random slugs, canonical URL handling, QR preview/download as PNG and SVG.
- [x] Phase 5 — dynamic responsive guestbook, validation, closed/missing states, retry-preserving input, and success confirmation.
- [x] Phase 6 — 5 MB image validation, content-signature detection, Cloudinary upload and deletion interface, upload cleanup. Live Cloudinary calls remain unverified until credentials are configured.
- [x] Phase 7 — idempotent guest submissions and Mongo persistence with an event reference.
- [x] Phase 8 — dashboard summary and paginated event list with message counts and event actions.
- [x] Phase 9 — event-scoped message list, text search, relationship filter, pagination, photo preview, deletion, and CSV export.
- [x] Phase 10 — event editing, activation/deactivation, and hard-delete cascade for messages with best-effort photo cleanup.
- [x] Phase 11 — ESLint, integration/unit tests, dependency audit, and production frontend build.
- [x] Phase 12 — local setup/deployment configuration and credential instructions documented. Production deployment and real-device QR validation require the user's deployment account/domain and production credentials.

## Verification log

- Workspace: empty directory, no Git metadata or lockfile. Node 22.17.0, npm 10.9.2 available; local MongoDB service running.
- Design: the downloads folder did not contain the guestbook design screenshot. The attached guide's cream background, white rounded card, brown accents, heart, spacing, field order, and footer were used as the visual brief.
- `npm install` — dependencies installed; `npm audit` reports 0 vulnerabilities.
- `npm run lint` — passed.
- `npm test` — 3 tests passed, 0 failed. End-to-end flow used the isolated `wedding_guestbook_test` database (cleared before and after): unauthenticated rejection, valid/invalid login, logout and re-login, event creation, decoded QR URL matching, public submission/idempotency, event scoping, filtering, pagination, CSV export, unsupported/oversized photo rejection, missing Cloudinary configuration, closed-event rejection, and deletion.
- `npm run seed:admin` — smoke-tested on a separate temporary test database; created the expected account. The temporary test database was dropped after verification.
- `npm run build` — passed; Vite production bundle generated successfully.
- `npm run dev` — frontend ready at `http://localhost:5173`, API ready at `http://localhost:4000`; `/api/health` reports MongoDB connected and the Vite proxy responds.
- Production server smoke check — `PORT=4001 NODE_ENV=production npm start` with an HTTPS `APP_URL` and trusted proxy; static app and health endpoint returned 200, unauthenticated admin API returned 401, production cookies were Secure/HttpOnly/SameSite Strict, and CSP allows Cloudinary image previews.

## User setup still required

- For the first admin, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 12 characters) in `.env`, then run `npm run seed:admin`.
- For guest photo storage, set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the server environment. Submissions without photos work without them.
- For deployment, set the production `MONGODB_URI`, `APP_URL`, and a unique `SESSION_SECRET` (at least 32 characters), plus Cloudinary values if photos are required. Local development uses the running local MongoDB service and a generated, ignored `.env` session secret.
