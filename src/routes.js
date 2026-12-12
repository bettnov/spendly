import express from 'express';
import { authController } from './controllers/authController.js';
import { backupController } from './controllers/backupController.js';
import { categoriesController } from './controllers/categoriesController.js';
import { incomesController } from './controllers/incomesController.js';
import { overviewController } from './controllers/overviewController.js';
import { paymentsController } from './controllers/paymentsController.js';
import { rulesController } from './controllers/rulesController.js';
import { settingsController } from './controllers/settingsController.js';
import { statementController } from './controllers/statementController.js';

// URL -> controller. Public login routes first, then requireAuth, then protected routes (7.3).
export function createRoutes(auth, db, now = Date.now) {
  const router = express.Router();
  const authCtl = authController(auth);
  const categories = categoriesController(db);
  const rules = rulesController(db);
  const settings = settingsController(db);
  const payments = paymentsController(db);
  const incomes = incomesController(db);
  const overview = overviewController(db);
  const statement = statementController(db);
  const backup = backupController(db, now);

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

  router.get('/payments', payments.list);
  router.post('/payments', payments.create);
  router.put('/payments/:id', payments.update);
  router.delete('/payments/:id', payments.remove);
  router.get('/incomes', incomes.list);
  router.post('/incomes', incomes.create);
  router.put('/incomes/:id', incomes.update);
  router.delete('/incomes/:id', incomes.remove);
  router.get('/merchants', payments.merchants);
  router.get('/overview', overview.get);
  router.post('/statement/upload', express.raw({ type: () => true, limit: '20mb' }), statement.upload);
  router.post('/statement/confirm', statement.confirm);
  router.get('/backup', backup.download);
  router.post('/restore', backup.restore);
  // Protected routes of later steps are added below.

  return router;
}
