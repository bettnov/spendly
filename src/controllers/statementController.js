import { SettingModel } from '../models/Setting.js';
import { compare } from '../services/matching.js';
import { readStatement } from '../services/statement.js';

export function statementController(db) {
  const settings = new SettingModel(db);
  return {
    // POST /api/statement/upload?name=<file>, raw bytes. Writes nothing.
    upload: (req, res) => {
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const name = typeof req.query.name === 'string' ? req.query.name : '';
      const statement = readStatement(buffer, name, settings.get('owner_name'));
      res.json(compare(db, statement));
    },
  };
}
