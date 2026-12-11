const express = require('express');
const prisma = require('../config/db');
const { authenticateLecturer } = require('../middleware/auth');
const { computeMetrics, pickTopic, buildInsights } = require('../utils/insights');
const { sessionMinutes } = require('../utils/attendanceRule');

const router = express.Router();
const requestWindows = new Map();
const MAX_AI_REQUESTS_PER_HOUR = 20;

function allowAiRequest(lecturerId) {
  const now = Date.now();
  const active = (requestWindows.get(lecturerId) || []).filter((timestamp) => now - timestamp < 60 * 60 * 1000);
  if (active.length >= MAX_AI_REQUESTS_PER_HOUR) return false;
  active.push(now);
  requestWindows.set(lecturerId, active);
  return true;
}

// POST /api/ai/query. The model receives aggregate metrics only, never student identifiers or GPS data.
router.post('/query', authenticateLecturer, async (req, res) => {
  try {
    const prompt = typeof req.body.prompt === 'string' ? req.body.prompt.trim() : '';
    const classId = typeof req.body.classId === 'string' ? req.body.classId.trim() : '';
    if (!prompt || prompt.length > 1000) {
      return res.status(400).json({ error: 'Enter a question of 1–1000 characters.' });
    }
    if (process.env.OPENAI_API_KEY && !allowAiRequest(req.lecturer.id)) {
      return res.status(429).json({ error: 'You have reached the AI question limit. Please try again later.' });
    }

    let scopeLabel = 'all courses';
    if (classId) {
      const ownedClass = await prisma.class.findFirst({
        where: { id: classId, lecturerId: req.lecturer.id },
        select: { id: true, courseName: true },
      });
      if (!ownedClass) return res.status(404).json({ error: 'Course not found in your account.' });
      scopeLabel = ownedClass.courseName;
    }

    const scope = {
      session: {
        class: {
          lecturerId: req.lecturer.id,
          ...(classId ? { id: classId } : {}),
        },
      },
    };

    const [records, sessions] = await Promise.all([
      prisma.attendanceRecord.findMany({
        where: scope,
        select: {
          status: true,
          totalMinutesInRange: true,
          minutesOutOfRange: true,
          session: { select: { startedAt: true, expiresAt: true } },
        },
      }),
      prisma.attendanceSession.findMany({
        where: {
          class: {
            lecturerId: req.lecturer.id,
            ...(classId ? { id: classId } : {}),
          },
        },
        select: { isActive: true },
      }),
    ]);

    const metrics = computeMetrics(
      records.map(({ session, ...record }) => ({ ...record, sessionMinutes: sessionMinutes(session) })),
      sessions
    );
    const { topic, matched } = pickTopic(prompt, req.body.topic);
    const insights = buildInsights(metrics, topic, scopeLabel);

    let answer = insights.points.join('\n');
    let aiAvailable = false;
    if (process.env.OPENAI_API_KEY) {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-6-luna',
          store: false,
          max_output_tokens: 400,
          input: [
            {
              role: 'system',
              content: [{
                type: 'input_text',
                text: 'You are ZEDCLASS, a careful attendance insights assistant for a lecturer in Zambia. Answer only from the supplied aggregate attendance metrics. Never guess missing values, identify students, or claim GPS precision. If the metrics cannot answer the question, say so and offer a related aggregate statistic.',
              }],
            },
            {
              role: 'user',
              content: [{
                type: 'input_text',
                text: 'Question: ' + prompt + '\n\nAggregate attendance metrics (JSON): ' + JSON.stringify(metrics),
              }],
            },
          ],
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        console.error('OpenAI attendance query failed with HTTP', response.status);
        return res.status(503).json({ error: 'The AI service is unavailable right now. Your attendance totals are still available below.', metrics });
      }
      const outputText = body.output_text || (body.output || [])
        .flatMap((item) => item.content || [])
        .filter((item) => item.type === 'output_text')
        .map((item) => item.text)
        .join('\n');
      if (outputText) {
        answer = outputText;
        aiAvailable = true;
      }
    }

    return res.json({
      prompt,
      topic,
      title: aiAvailable ? 'Attendance insights' : insights.title,
      points: aiAvailable ? null : insights.points,
      answer,
      metrics,
      aiAvailable,
      notice: aiAvailable || matched ? null : "I couldn't match that question, so here is the summary. Try asking about absences, early exits, or time in class.",
    });
  } catch (error) {
    console.error('ZEDCLASS AI query failed:', error.message);
    return res.status(500).json({ error: 'Unable to calculate attendance insights right now.' });
  }
});

module.exports = router;