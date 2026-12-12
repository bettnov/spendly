import { backupFileName, createBackup, restoreBackup } from '../services/backup.js';

export function backupController(db, now = Date.now) {
  return {
    // GET /api/backup -> the file spendly-backup-YYYY-MM-DD.json (Z1)
    download: (req, res) => {
      const t = now();
      res.set('Content-Disposition', `attachment; filename="${backupFileName(t)}"`);
      res.type('application/json').send(JSON.stringify(createBackup(db, t), null, 2));
    },
    // POST /api/restore (Z2)
    restore: (req, res) => {
      restoreBackup(db, req.body);
      res.json({ ok: true });
    },
  };
}
