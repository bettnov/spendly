import { ValidationError } from '../lib/errors.js';
import { SettingModel } from '../models/Setting.js';

// N1. Only owner_name is ever returned; the secret never leaves the database.
export function settingsController(db) {
  const settings = new SettingModel(db);
  return {
    get: (req, res) => res.json({ owner_name: settings.get('owner_name') }),
    put: (req, res) => {
      const raw = req.body?.owner_name;
      if (typeof raw !== 'string') throw new ValidationError('BAD_REQUEST', 'Invalid request.');
      const name = raw.trim();
      if ([...name].length > 100) {
        throw new ValidationError('BAD_REQUEST', 'Name is too long (max 100 characters).');
      }
      settings.set('owner_name', name);
      res.json({ owner_name: name });
    },
  };
}
