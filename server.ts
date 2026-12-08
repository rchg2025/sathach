import expressApp from 'express';
import cors from 'cors';
import path from 'path';
import apiApp from './api/index';
import axios from 'axios';
import prisma from './api/_prisma';

const port = process.env.PORT || 4000;
const distPath = path.join(__dirname, 'dist');
const mainApp = expressApp();

mainApp.use(cors());

// 1. Static assets from dist folder
// For hashed assets in /assets, allow long cache. For index.html, never cache!
mainApp.use('/assets', expressApp.static(path.join(distPath, 'assets'), {
  maxAge: '1y',
  immutable: true
}));

mainApp.use(expressApp.static(distPath, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

// 2. API Routes
mainApp.use(apiApp);

// 3. Fallback for all other routes to React SPA (index.html) with NO-CACHE headers
mainApp.use((req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(distPath, 'index.html'));
});

let isAutoBackupRunning = false;

const server = mainApp.listen(port, () => {
  console.log(`Sathach server is listening on port ${port}`);

  // Internal Cron Runner: check backup schedule every 60 seconds using lightweight direct DB read
  const cronInterval = setInterval(async () => {
    if (isAutoBackupRunning) return;

    try {
      const backupSettings = await prisma.setting.findMany({
        where: {
          key: {
            in: [
              'backup_schedule_enabled',
              'backup_schedule_time',
              'backup_schedule_cycle',
              'backup_last_run',
              'backup_schedule_day_of_week',
              'backup_schedule_day_of_month'
            ]
          }
        }
      });

      const settings = backupSettings.reduce((acc: Record<string, string>, s) => {
        acc[s.key] = s.value;
        return acc;
      }, {});

      if (settings.backup_schedule_enabled !== 'true') return;

      const now = new Date();
      const vnTimeString = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
      const vnDateString = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }); // YYYY-MM-DD

      const scheduledTime = settings.backup_schedule_time || '02:00';
      const cycle = settings.backup_schedule_cycle || 'daily';
      const lastRun = settings.backup_last_run ? new Date(settings.backup_last_run) : null;
      let lastRunDate = '';
      if (lastRun && !isNaN(lastRun.getTime())) {
        lastRunDate = lastRun.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
      }

      if (vnTimeString === scheduledTime && lastRunDate !== vnDateString) {
        let shouldRun = false;
        const vnDateObj = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
        const currentDayOfWeek = String(vnDateObj.getDay());
        const currentDayOfMonth = String(vnDateObj.getDate());
        const currentMonth = vnDateObj.getMonth() + 1;

        if (cycle === 'daily') {
          shouldRun = true;
        } else if (cycle === 'weekly') {
          const targetDay = settings.backup_schedule_day_of_week || '1';
          if (currentDayOfWeek === targetDay) shouldRun = true;
        } else if (cycle === 'monthly') {
          const targetDay = settings.backup_schedule_day_of_month || '1';
          if (currentDayOfMonth === targetDay) shouldRun = true;
        } else if (cycle === 'quarterly') {
          const targetDay = settings.backup_schedule_day_of_month || '1';
          const isQuarterStartMonth = [1, 4, 7, 10].includes(currentMonth);
          if (isQuarterStartMonth && currentDayOfMonth === targetDay) shouldRun = true;
        }

        if (shouldRun) {
          isAutoBackupRunning = true;
          try {
            console.log(`[Auto-Backup] Triggering ${cycle} backup at ${vnTimeString} (${vnDateString})...`);
            await axios.get(`http://127.0.0.1:${port}/api/manager/cron/backup`, { timeout: 300000 });
          } finally {
            isAutoBackupRunning = false;
          }
        }
      }
    } catch {
      isAutoBackupRunning = false;
    }
  }, 60000);

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    clearInterval(cronInterval);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
    setTimeout(async () => {
      await prisma.$disconnect();
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
});
