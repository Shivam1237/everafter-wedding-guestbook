import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { createApiRouter, createSessionMiddleware } from './routes/api.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'same-site' },
    contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com'] } },
  }));
  app.use(express.json({ limit: '32kb' }));
  const sessionMiddleware = createSessionMiddleware();
  app.locals.sessionStore = sessionMiddleware.store;
  app.use(sessionMiddleware);
  app.use('/api', createApiRouter());
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

  const clientBuild = path.resolve(currentDir, '../client/dist');
  app.use(express.static(clientBuild, { index: false, maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
  app.get('*', (_req, res, next) => {
    res.sendFile(path.join(clientBuild, 'index.html'), (error) => {
      if (error) next();
    });
  });

  app.use((error, _req, res, _next) => {
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: status === 413 ? 'Photo must be 5 MB or smaller.' : 'The submitted photo could not be processed.' });
    }
    if (error?.status && (error.status < 500 || error.status === 503)) return res.status(error.status).json({ error: error.message });
    if (error?.code === 11000) return res.status(409).json({ error: 'That item already exists. Please try again.' });
    console.error('Request failed:', error?.message || 'Unknown server error');
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}
