import express from 'express';
import { authController } from './controllers/authController.js';
import { categoriesController } from './controllers/categoriesController.js';
import { rulesController } from './controllers/rulesController.js';
import { settingsController } from './controllers/settingsController.js';

// URL -> controller. Public login routes first, then requireAuth, then protected routes (7.3).
export function createRoutes(auth, db) {
  const router = express.Router();
  const authCtl = authController(auth);
  const categories = categoriesController(db);
  const rules = rulesController(db);
  const settings = settingsController(db);

  router.post('/login', authCtl.login);
  router.post('/logout', authCtl.logout);
  router.get('/me', authCtl.me);

  router.use(auth.requireAuth);

  router.get('/categories', categories.list);
  router.post('/categories', categories.create);
  router.post('/categories/order', categories.order);
  router.put('/categories/:id', categories.rename);
  router.delete('/categories/:id', categories.remove);

  router.get('/rules', rules.list);
  router.post('/rules', rules.create);
  router.delete('/rules/:id', rules.remove);
  router.get('/suggest', rules.suggest);

  router.get('/settings', settings.get);
  router.put('/settings', settings.put);
  // Protected routes of later steps are added below.

  return router;
}
