import { tx } from '../db/connection.js';
import { NotFound } from '../lib/errors.js';
import { CategoryModel } from '../models/Category.js';

function idParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new NotFound();
  return id;
}

export function categoriesController(db) {
  const categories = new CategoryModel(db);
  return {
    list: (req, res) => res.json(categories.all()),
    create: (req, res) => {
      const id = categories.create(req.body?.name);
      res.status(201).json({ id });
    },
    rename: (req, res) => {
      categories.rename(idParam(req), req.body?.name);
      res.json({ ok: true });
    },
    order: (req, res) => {
      tx(db, () => categories.setOrder(req.body?.ids));
      res.json({ ok: true });
    },
    remove: (req, res) => {
      categories.remove(idParam(req));
      res.status(204).end();
    },
  };
}
