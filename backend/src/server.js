const path = require('path');
const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
require('dotenv').config();

const prisma = require('./config/db');
const { archiveSessionToZip, getZambianCalendarYear } = require('./utils/helpers');
const { finalizeSessionRecords } = require('./utils/finalize');

const authRoutes = require('./routes/auth');
const classRoutes = require('./routes/classes');
const sessionRoutes = require('./routes/sessions');
const studentRoutes = require('./routes/students');
const aiRoutes = require('./routes/ai');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({
    app: 'ZEDCLASS',
    status: 'online',
    calendarYear: getZambianCalendarYear(),
    country: 'Zambia',
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/classes', classRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/ai', aiRoutes);

// Background Cron Job: Runs every minute
cron.schedule('* * * * *', async () => {
  try {
    const now = new Date();

    // 1. Auto-close expired sessions (120-min limit), finalize student records, and archive
    const expiredSessions = await prisma.attendanceSession.findMany({
      where: { isActive: true, expiresAt: { lte: now } },
    });

    for (const session of expiredSessions) {
      await finalizeSessionRecords(session.id, now);
      await prisma.attendanceSession.update({
        where: { id: session.id },
        data: { isActive: false },
      });
      await archiveSessionToZip(session.id);
    }

    // Recover completed sessions whose archive step failed during an earlier run.
    const unarchivedSessions = await prisma.attendanceSession.findMany({
      where: { isActive: false, archive: { is: null } },
      select: { id: true },
    });
    for (const session of unarchivedSessions) {
      try {
        await archiveSessionToZip(session.id);
      } catch (err) {
        console.error(`Archive retry failed for session ${session.id}:`, err.message);
      }
    }
    // 2. Enforce out-of-range absence and 60-minute completion after two successful random checks
    const activeRecords = await prisma.attendanceRecord.findMany({
      where: { status: 'ATTENDING', session: { isActive: true } },
    });

    for (const rec of activeRecords) {
      if (rec.minutesOutOfRange > 15) {
        await prisma.attendanceRecord.update({
          where: { id: rec.id },
          data: { status: 'ABSENT' },
        });
      } else if (rec.totalMinutesInRange >= 60 && rec.randomChecksPassed >= 2) {
        await prisma.attendanceRecord.update({
          where: { id: rec.id },
          data: { status: 'ATTENDED', checkOutTime: now },
        });
      }
    }
  } catch (err) {
    console.error('Cron background enforcement error:', err.message);
  }
});

const distPath = path.join(__dirname, '../../frontend/dist');
app.use(express.static(distPath));
app.get(/^(?!\/api).*/, (req, res) => {
  res.sendFile(path.join(distPath, 'index.html'));
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`ZEDCLASS server listening on port ${PORT}`);
});
