const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const prisma = require('../config/db');

const JWT_ALGORITHM = 'HS256';
const TOKEN_LIFETIME = '7d';

// A short fingerprint of the stored password hash. Changing the password changes it,
// which signs out every device that still holds an old token.
function passwordVersion(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash)).digest('base64url').slice(0, 16);
}

function signLecturerToken(lecturer) {
  return jwt.sign(
    { id: lecturer.id, email: lecturer.email, fullName: lecturer.fullName, pv: passwordVersion(lecturer.passwordHash) },
    process.env.JWT_SECRET,
    { algorithm: JWT_ALGORITHM, expiresIn: TOKEN_LIFETIME }
  );
}

/** Returns { id, email, fullName } for a valid token whose account still exists, otherwise null. */
async function verifyLecturerToken(token) {
  if (typeof token !== 'string' || !token || token.length > 2048) return null;
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: [JWT_ALGORITHM] });
  } catch {
    return null;
  }
  if (typeof decoded?.id !== 'string' || typeof decoded.pv !== 'string') return null;

  const lecturer = await prisma.lecturer.findUnique({
    where: { id: decoded.id },
    select: { id: true, email: true, fullName: true, passwordHash: true },
  });
  if (!lecturer || passwordVersion(lecturer.passwordHash) !== decoded.pv) return null;
  return { id: lecturer.id, email: lecturer.email, fullName: lecturer.fullName };
}

async function authenticateLecturer(req, res, next) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing lecturer token.' });
  }
  try {
    const lecturer = await verifyLecturerToken(authHeader.slice(7).trim());
    if (!lecturer) return res.status(401).json({ error: 'Invalid or expired lecturer token.' });
    req.lecturer = lecturer;
    return next();
  } catch (err) {
    console.error('Lecturer authentication failed:', err.message);
    return res.status(503).json({ error: 'Unable to verify your sign-in right now. Please try again.' });
  }
}

module.exports = { authenticateLecturer, verifyLecturerToken, signLecturerToken, passwordVersion };
