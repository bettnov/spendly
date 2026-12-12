import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { openDb } from './db/connection.js';
import { initSchema } from './db/schema.js';
import { hasEntries, seedDefaults, seedDemoData } from './db/seed.js';
import { NotFound, errorHandler } from './lib/errors.js';
import { createAuth } from './middleware/auth.js';
import { createRoutes } from './routes.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Builds the app. server.js only reads the environment; tests pass ':memory:' as dbPath.
export function createApp({ dbPath = ':memory:', password, secure = false, seedDemo = false, now = Date.now } = {}) {
  const db = openDb(dbPath);
  initSchema(db);
  const firstStart = seedDefaults(db);
  if (seedDemo && firstStart && !hasEntries(db)) seedDemoData(db);

  const app = express();
  app.disable('x-powered-by');
  if (secure) app.set('trust proxy', 1);
  app.locals.db = db;
  app.locals.password = password;
  app.locals.secure = secure;
  app.locals.seedDemo = seedDemo;

  app.use(express.json({ limit: '20mb' }));

  const auth = createAuth({ db, password, secure, now });
  app.use('/api', createRoutes(auth, db, now));

  app.use('/api', (req, res, next) => next(new NotFound()));
  app.use(express.static(PUBLIC_DIR));
  app.use(errorHandler);
  return app;
}
