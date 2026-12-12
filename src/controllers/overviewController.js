import { calculate } from '../services/overview.js';

export function overviewController(db) {
  return {
    get: (req, res) => res.json(calculate(db)),
  };
}
