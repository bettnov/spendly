import { NotFound } from '../lib/errors.js';
import { IncomeModel } from '../models/Income.js';

function idParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new NotFound();
  return id;
}

export function incomesController(db) {
  const incomes = new IncomeModel(db);
  return {
    list: (req, res) => res.json(incomes.list(typeof req.query.month === 'string' ? req.query.month : undefined)),
    create: (req, res) => res.status(201).json(incomes.create(req.body ?? {})),
    update: (req, res) => {
      incomes.update(idParam(req), req.body ?? {});
      res.json({ ok: true });
    },
    remove: (req, res) => {
      incomes.remove(idParam(req));
      res.status(204).end();
    },
  };
}
