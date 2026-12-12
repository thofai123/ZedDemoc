FROM node:24-bookworm-slim AS build
WORKDIR /app
# Prisma needs OpenSSL to pick the right query engine.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

# Used only for Prisma client generation during the image build.
ENV DATABASE_URL=postgresql://zedclass:local-only@localhost:5432/zeddemoc?schema=public

COPY backend/ ./backend/
RUN npm --prefix backend ci --include=dev

COPY frontend/ ./frontend/
RUN npm --prefix frontend ci

ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}
RUN npm --prefix frontend run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
# Prisma needs OpenSSL to pick the right query engine.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PORT=5000

COPY --from=build /app/backend ./backend
COPY --from=build /app/frontend/dist ./frontend/dist

EXPOSE 5000
CMD ["sh", "-c", "cd backend && npx prisma migrate deploy && npm start"]
