import { tx } from '../db/connection.js';
import { NotFound } from '../lib/errors.js';
import { PaymentModel } from '../models/Payment.js';

function idParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new NotFound();
  return id;
}

const str = (v) => (typeof v === 'string' ? v : undefined);

export function paymentsController(db) {
  const payments = new PaymentModel(db);
  return {
    list: (req, res) => res.json(payments.list(str(req.query.month), req.query.category)),
    create: (req, res) => {
      const out = tx(db, () => payments.create(req.body ?? {}));
      res.status(201).json(out);
    },
    update: (req, res) => {
      const id = idParam(req);
      tx(db, () => payments.update(id, req.body ?? {}));
      res.json({ ok: true });
    },
    remove: (req, res) => {
      payments.remove(idParam(req));
      res.status(204).end();
    },
    merchants: (req, res) => res.json(payments.merchants()),
  };
}
