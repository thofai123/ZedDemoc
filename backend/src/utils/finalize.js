const prisma = require('../config/db');
const { requiredMinutes, REQUIRED_RANDOM_CHECKS } = require('./attendanceRule');

async function finalizeSessionRecords(sessionId, endTime = new Date()) {
  const session = await prisma.attendanceSession.findUnique({ where: { id: sessionId }, select: { startedAt: true, expiresAt: true } });
  const needed = requiredMinutes(session);
  const records = await prisma.attendanceRecord.findMany({ where: { sessionId } });
  for (const rec of records) {
    if (rec.status === 'ATTENDING') {
      const lastPingMs = rec.lastPingTime ? new Date(rec.lastPingTime).getTime() : new Date(rec.checkInTime).getTime();
      const tailMins = Math.max(0, Math.floor((endTime.getTime() - lastPingMs) / 60000));
      // Only credit up to 5 minutes of tail time since last verified in-range ping
      const creditedTail = tailMins <= 5 ? tailMins : 0;
      const finalMins = Math.max(0, (rec.totalMinutesInRange || 0) + creditedTail);

      await prisma.attendanceRecord.update({
        where: { id: rec.id },
        data: {
          totalMinutesInRange: finalMins,
          status: finalMins >= needed && rec.randomChecksPassed >= REQUIRED_RANDOM_CHECKS ? 'ATTENDED' : 'ABSENT',
          checkOutTime: rec.checkOutTime || endTime,
        },
      });
    }
  }
}

module.exports = { finalizeSessionRecords };
