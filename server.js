import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './src/app.js';

if (fs.existsSync('.env')) process.loadEnvFile('.env');

const production = process.env.NODE_ENV === 'production';
let password = process.env.APP_PASSWORD;
if (!password) {
  if (production) {
    console.error('APP_PASSWORD is required in production.');
    process.exit(1);
  }
  password = 'demo';
  console.warn('Warning: APP_PASSWORD is not set, using the default password "demo".');
}

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const dataDir = process.env.DATA_DIR || './data';
fs.mkdirSync(dataDir, { recursive: true });

// The --demo argument is ignored in production.
const seedDemo = !production && (process.env.SEED_DEMO === '1' || process.argv.includes('--demo'));

const app = createApp({
  dbPath: path.join(dataDir, 'spendly.db'),
  password,
  secure: production,
  seedDemo,
});

// Express 5 passes a startup error (port in use, bad host) to this callback.
app.listen(port, host, (err) => {
  if (err) {
    console.error(`Spendly could not start on ${host}:${port}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Spendly listening on http://${host}:${port}`);
});
