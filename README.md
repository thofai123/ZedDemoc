# ZEDCLASS — Attendance and lecturer workspace

ZEDCLASS is a lecturer-focused attendance app with a React web interface, an Express API, and PostgreSQL storage through Prisma. The root Dockerfile builds the frontend and backend into one service; the same origin serves the UI and /api endpoints.

## Railway and Supabase production setup

The production application runs as a Railway service. Its PostgreSQL database is hosted by Supabase; the Railway DATABASE_URL currently points to the Supabase connection pooler. Do not replace it with a new database URL without first migrating the existing records.

1. Keep the Railway app service connected to the GitHub repository thofai123/ZedDemoc, branch main, with the repository root as its build context.
2. Keep DATABASE_URL pointed at the current Supabase PostgreSQL pooler and keep JWT_SECRET set to a private random value.
3. For email codes, set RESEND_API_KEY and RESEND_FROM to a sender address whose domain is verified with Resend. This HTTPS API is recommended for Railway.
4. Gmail SMTP is an alternative using SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, and SMTP_FROM. Railway restricts outbound SMTP on Free, Trial, and Hobby plans, so use the HTTPS provider unless the service plan permits SMTP.
5. Keep the app service health check path at /api/health. Railway injects PORT; the server listens on it.
6. The Railway volume mounted at /app/backend/archives stores generated session ZIPs.
7. Keep GitHub auto-deploy enabled for main, or deploy from WSL with the Railway CLI.

The container runs prisma migrate deploy before starting the server. The frontend uses relative /api requests, so it works behind the same Railway domain without a separate frontend service.

Keep JWT_SECRET, RESEND_API_KEY, and any SMTP password in Railway Variables. Never commit production credentials or a local .env file.

## Local development

Docker Compose starts PostgreSQL and the app at http://localhost:5000. For email verification locally, copy .env.example to .env in the repository root and configure either Resend (RESEND_API_KEY plus a verified RESEND_FROM) or Gmail SMTP (SMTP_* variables), then run docker compose up -d --build. Never commit .env.

Email verification codes expire after 15 minutes, are single use, are stored as hashes, and have limited send and verification attempts.

## Optional delivery integrations

- **Email codes:** Resend HTTPS delivery is preferred on Railway; set RESEND_API_KEY and a verified RESEND_FROM address. Gmail SMTP is a fallback using SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, and optional SMTP_FROM; Railway plan restrictions can prevent SMTP connections. Both transports deliver lecturer verification/password reset codes and student registration/PIN recovery codes.
- **Student PIN recovery:** Students identify themselves using their Student ID or registered recovery email. A 6-digit code is sent to the verified email. Existing students without a recovery email must sign in with their current PIN once to add and verify one.
- **Conversational attendance AI:** Set OPENAI_API_KEY and optionally OPENAI_MODEL. The server sends aggregate attendance metrics only.
- **Lecturer push alerts:** Configure FIREBASE_SERVICE_ACCOUNT_JSON in Railway. Web push also needs the FIREBASE_WEB_* settings and VAPID key. Android builds need a Firebase Android app's google-services.json at frontend/android/app/google-services.json; that file is ignored by Git.
- /api/health reports only whether each optional integration is configured. It never returns credential values.