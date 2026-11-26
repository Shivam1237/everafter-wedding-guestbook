# EverAfter — QR Wedding Guestbook

A multi-event wedding guestbook built with MongoDB, Express, React, Vite, Node.js, and Tailwind CSS. Admins create event pages and QR codes; guests scan a code and leave wishes. Messages remain scoped to their event.

## Requirements

- Node.js 20 or newer
- MongoDB 6 or newer (local MongoDB or MongoDB Atlas)
- Cloudinary credentials for guest photo uploads

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env` and set `MONGODB_URI`, a unique `SESSION_SECRET` (at least 32 characters), and `APP_URL=http://localhost:5173`.
3. Start MongoDB, then start both app processes with `npm run dev`.
4. In `.env`, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12 or more characters), then create the initial admin with `npm run seed:admin`.
5. Open `http://localhost:5173/admin/login`.

For guest photo uploads, also set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`. Guestbook submissions without a photo work without Cloudinary. Uploads are validated on the server and are never written to the application filesystem.

## Useful commands

- `npm run dev` — starts Express on port 4000 and Vite on port 5173.
- `npm run lint` — checks frontend and backend JavaScript.
- `npm run test` — runs the Node test suite.
- `npm run verify:cloudinary` — performs a temporary real Cloudinary image upload and no-photo message check, then removes its test records and image.
- `npm run build` — creates the production frontend in `client/dist`.
- `npm start` — serves the API and production frontend from Express.
- `npm run seed:admin` — creates the first administrator; it refuses to overwrite an existing account.

The integration test uses and clears only the dedicated `wedding_guestbook_test` MongoDB database. Do not point `TEST_MONGODB_URI` at production or at a database containing user data.

In production set `NODE_ENV=production`, `PORT`, `APP_URL` to the HTTPS site origin, `MONGODB_URI`, a strong `SESSION_SECRET`, and the Cloudinary credentials. If hosted behind a trusted HTTPS proxy, set `TRUST_PROXY=true`. Do not commit `.env` or expose server secrets to the browser.

## Data and deletion policy

Events have unique random slugs. Deleting an event permanently deletes its messages; the server also requests deletion of each associated Cloudinary image. If Cloudinary is temporarily unavailable, MongoDB data is still removed and storage cleanup errors are logged without credentials. Inactive events remain viewable as closed guestbooks and reject submissions server-side.

## Security notes

Admin passwords are bcrypt hashed. Admin API routes require a valid Mongo-backed session and CSRF token; the session cookie is HTTP-only, SameSite Strict, and Secure in production. Login and guest submission endpoints are rate limited. Public upload size is limited to 5 MB, and the server checks image file signatures before upload.
