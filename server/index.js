import dotenv from 'dotenv';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { connectDatabase } from './lib/database.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const port = Number.parseInt(process.env.PORT || '4000', 10);

try {
  const appUrl = new URL(process.env.APP_URL || 'http://localhost:5173');
  if (!['http:', 'https:'].includes(appUrl.protocol) || appUrl.username || appUrl.password || appUrl.pathname !== '/' || appUrl.search || appUrl.hash) {
    throw new Error('APP_URL must be an HTTP or HTTPS origin without credentials, paths, or query parameters.');
  }
  if (process.env.NODE_ENV === 'production' && appUrl.protocol !== 'https:') {
    throw new Error('APP_URL must use HTTPS in production.');
  }
  await connectDatabase();
  const app = createApp();
  const server = createServer(app);
  server.listen(port, () => console.log(`EverAfter API listening on http://localhost:${port}`));

  const shutdown = async () => {
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
