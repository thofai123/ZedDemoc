const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const cors = require('cors');
const cron = require('node-cron');
require('dotenv').config({ quiet: true });

const { checkEnvironment, corsOptions, errorHandler, isAllowedOrigin, securityHeaders } = require('./middleware/security');

checkEnvironment();

const prisma = require('./config/db');
const { archiveSessionToZip, getZambianCalendarYear } = require('./utils/helpers');
const { finalizeSessionRecords } = require('./utils/finalize');
const { sessionMinutes, REQUIRED_RANDOM_CHECKS } = require('./utils/attendanceRule');
const { emailProviderName } = require('./utils/otpEmail');
const { verifyLecturerToken } = require('./middleware/auth');
const { rateLimit } = require('./middleware/rateLimit');
const { setLiveEventServer, announceCheckOut } = require('./utils/liveEvents');

const authRoutes = require('./routes/auth');
const classRoutes = require('./routes/classes');
const sessionRoutes = require('./routes/sessions');
const studentRoutes = require('./routes/students');
const aiRoutes = require('./routes/ai');
const notificationRoutes = require('./routes/notifications');
const settingsRoutes = require('./routes/settings');

const app = express();
// Railway forwards through two hops (edge + internal proxy); trusting 2 makes req.ip the real client address.
app.set('trust proxy', 2);
app.disable('x-powered-by');
app.use(securityHeaders());
app.use('/api', cors(corsOptions()));
// Generous per-IP ceiling for the whole API: a full lecture hall behind one campus Wi-Fi address stays well under it.
app.use('/api', rateLimit({ windowMs: 60_000, max: 1500, message: 'Too many requests from this network. Please wait a minute.' }));
app.use(express.json({ limit: '200kb' }));

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: (origin, callback) => callback(null, isAllowedOrigin(origin)), methods: ['GET', 'POST'] },
  maxHttpBufferSize: 64 * 1024,
});

io.use(async (socket, next) => {
  try {
    const lecturer = await verifyLecturerToken(socket.handshake.auth?.token);
    if (!lecturer) return next(new Error('Unauthorized'));

    socket.data.lecturerId = lecturer.id;
    next();
  } catch {
    next(new Error('Unauthorized'));
  }
});

io.on('connection', (socket) => {
  socket.join('lecturer:' + socket.data.lecturerId);
});
app.set('io', io);
setLiveEventServer(io);

app.get('/api/health', (req, res) => {
  // Public: says which email service is in use, never any key or setting value.
  res.json({
    app: 'ZEDCLASS',
    status: 'online',
    calendarYear: getZambianCalendarYear(),
    emailProvider: emailProviderName(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/classes', classRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Background Cron Job: Runs every minute
cron.schedule('* * * * *', async () => {
  try {
    const now = new Date();

    // 1. Auto-close expired sessions (lecturer-set 60/120/180-min limit), finalize student records, and archive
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
    // 2. Enforce out-of-range absence, and complete students who have been in range for the whole class
    const activeRecords = await prisma.attendanceRecord.findMany({
      where: { status: 'ATTENDING', session: { isActive: true } },
      include: { session: { select: { startedAt: true, expiresAt: true } } },
    });

    for (const rec of activeRecords) {
      if (rec.minutesOutOfRange > 15) {
        await prisma.attendanceRecord.update({
          where: { id: rec.id },
          data: { status: 'ABSENT' },
        });
      } else if (rec.totalMinutesInRange >= sessionMinutes(rec.session) && rec.randomChecksPassed >= REQUIRED_RANDOM_CHECKS) {
        await prisma.attendanceRecord.update({
          where: { id: rec.id },
          data: { status: 'ATTENDED', checkOutTime: now },
        });
        announceCheckOut(rec.id, 'completed');
      }
    }
  } catch (err) {
    console.error('Cron background enforcement error:', err.message);
  }
});

const distPath = path.join(__dirname, '../../frontend/dist');
app.use('/assets', express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
app.use(express.static(distPath, { dotfiles: 'deny', setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
app.get(/^(?!\/api).*/, (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(distPath, 'index.html'));
});

app.use(errorHandler);

const PORT = process.env.PORT || 5000;
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log('ZEDCLASS server listening on port ' + PORT);
});
