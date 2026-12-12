import { NotFound } from '../lib/errors.js';
import { RuleModel } from '../models/Rule.js';

export function rulesController(db) {
  const rules = new RuleModel(db);
  return {
    list: (req, res) => res.json(rules.all()),
    create: (req, res) => {
      rules.save(req.body?.pattern, req.body?.category_id);
      res.json({ ok: true });
    },
    remove: (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) throw new NotFound();
      rules.remove(id);
      res.status(204).end();
    },
    suggest: (req, res) => {
      const merchant = typeof req.query.merchant === 'string' ? req.query.merchant : '';
      res.json({ category_id: rules.suggest(merchant) });
    },
  };
}
