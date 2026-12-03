# ZEDCLASS — Attendance and lecturer workspace

ZEDCLASS is a lecturer-focused attendance app with a React web interface, an Express API, and PostgreSQL storage through Prisma. The root Dockerfile builds the frontend and backend into one service; the same origin serves the UI and `/api` endpoints.

## Railway deployment

The repository is ready to deploy as a single Dockerfile service with a separate managed PostgreSQL service.

1. In Railway, create or open a project and add a PostgreSQL service. If this project already has production data in another database, migrate that data before switching its `DATABASE_URL`.
2. Add a service from the GitHub repository `thofai123/ZedDemoc`, branch `main`, with the repository root as its root directory. Railway detects the root `Dockerfile` automatically.
3. In the app service Variables, set:
   - `DATABASE_URL` to the Railway reference `${{Postgres.DATABASE_URL}}` (replace `Postgres` with the database service's actual name).
   - `JWT_SECRET` to a newly generated, private random secret.
   - `SMTP_HOST` to `smtp.gmail.com` for Gmail SMTP.
   - `SMTP_PORT` to `465`.
   - `SMTP_SECURE` to `true`.
   - `SMTP_USER` to the Gmail sender address.
   - `SMTP_PASS` to that account's Google App Password.
   - `SMTP_FROM` to `ZEDCLASS <sender@gmail.com>` using the same sender address.
   - `ACADEMIC_CALENDAR_COUNTRY` to `Zambia`.
4. Set the app service health check path to `/api/health`. Railway injects `PORT`; the server listens on it.
5. Add a persistent volume to the app service mounted at `/app/backend/archives` so generated session ZIPs remain available after deployments.
6. Generate a public domain for the app service. Visit `/api/health` on that domain and then open the domain root.
7. In service settings, confirm GitHub auto-deploy is enabled for `main`. If Railway requires deployment approval, approve the commit in Railway.

The container runs `prisma migrate deploy` before starting the server. Railway's `DATABASE_URL` must be available when it starts. The frontend uses relative `/api` requests, so it works behind the same Railway domain without a separate frontend service or API URL variable.

Keep `JWT_SECRET` and `SMTP_PASS` in Railway Variables. Do not put production credentials in GitHub or `.env.example`.

## Local development

Docker Compose starts PostgreSQL and the app at `http://localhost:5000`. For email verification locally, copy `.env.example` to `.env` in the repository root and add a Gmail sender address and Google App Password, then run `docker compose up -d --build`. Never commit `.env`.

Email verification codes expire after 15 minutes, are single use, are stored as hashes, and have limited send and verification attempts.