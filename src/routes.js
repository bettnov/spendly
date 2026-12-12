import express from 'express';
import { authController } from './controllers/authController.js';

// URL -> controller. Public login routes first, then requireAuth, then protected routes (7.3).
export function createRoutes(auth) {
  const router = express.Router();
  const authCtl = authController(auth);

  router.post('/login', authCtl.login);
  router.post('/logout', authCtl.logout);
  router.get('/me', authCtl.me);

  router.use(auth.requireAuth);
  // Protected routes (steps 3 onwards) are added below.

  return router;
}
