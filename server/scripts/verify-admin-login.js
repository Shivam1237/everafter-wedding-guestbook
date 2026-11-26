import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDatabase } from '../lib/database.js';
import Admin from '../models/Admin.js';

const inheritedEmail = process.env.ADMIN_EMAIL;
const inheritedPassword = process.env.ADMIN_PASSWORD;
const envResult = dotenv.config();
const fileEnv = envResult.parsed || {};
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
const envMatchesFile = email === fileEnv.ADMIN_EMAIL?.trim().toLowerCase()
  && password === fileEnv.ADMIN_PASSWORD;
const inheritedOverridesFile = (inheritedEmail && inheritedEmail !== fileEnv.ADMIN_EMAIL)
  || (inheritedPassword && inheritedPassword !== fileEnv.ADMIN_PASSWORD);

let exitCode = 0;

function cookieHeader(response) {
  return (response.headers.getSetCookie?.() || [])
    .map((cookie) => cookie.split(';', 1)[0])
    .join('; ');
}

try {
  if (!email || !password) throw new Error('Admin login settings are missing from the runtime environment.');
  console.log(`dotenv_loaded=${Boolean(envResult.parsed)}`);
  console.log(`admin_password_contains_special_characters=${/[^A-Za-z0-9]/.test(fileEnv.ADMIN_PASSWORD || '')}`);
  console.log(`runtime_credentials_match_dotenv=${envMatchesFile}`);
  console.log(`inherited_environment_overrides_dotenv=${Boolean(inheritedOverridesFile)}`);

  await connectDatabase();
  const admin = await Admin.findOne({ email }).select('+passwordHash');
  console.log(`admin_record=${admin ? 'present' : 'missing'}`);
  const passwordMatches = admin ? await bcrypt.compare(password, admin.passwordHash) : false;
  console.log(`stored_password_matches_runtime_value=${passwordMatches}`);

  const port = Number.parseInt(process.env.PORT || '4000', 10);
  const apiUrl = `http://127.0.0.1:${port}`;
  const sessionResponse = await fetch(`${apiUrl}/api/auth/session`);
  const sessionBody = await sessionResponse.json();
  const initialCookie = cookieHeader(sessionResponse);
  const loginResponse = sessionResponse.ok && sessionBody.csrfToken
    ? await fetch(`${apiUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': sessionBody.csrfToken,
        Cookie: initialCookie,
      },
      body: JSON.stringify({ email, password }),
    })
    : null;
  const loginBody = loginResponse ? await loginResponse.json() : {};
  console.log(`login_http_status=${loginResponse?.status ?? sessionResponse.status}`);
  const loginCookie = loginResponse ? cookieHeader(loginResponse) || initialCookie : '';
  const dashboard = loginResponse?.ok
    ? await fetch(`${apiUrl}/api/admin/dashboard`, { headers: { Cookie: loginCookie } })
    : null;
  console.log(`admin_dashboard_http_status=${dashboard?.status ?? 'not-reached'}`);
  if (loginResponse?.ok && loginCookie && loginBody.csrfToken) {
    const logout = await fetch(`${apiUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'X-CSRF-Token': loginBody.csrfToken, Cookie: loginCookie },
    });
    console.log(`login_session_cleanup_http_status=${logout.status}`);
  }
  if (!admin || !passwordMatches || loginResponse?.status !== 200 || dashboard?.status !== 200) exitCode = 1;
} catch (error) {
  console.error(`verification_failed=${error.name || 'Error'}${error.code ? `; code=${error.code}` : ''}`);
  exitCode = 1;
} finally {
  await mongoose.disconnect();
}

process.exitCode = exitCode;
