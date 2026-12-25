# Backend + navegador remoto (Playwright/Chromium) — para VM/container.
# Hospedagem serverless gratuita (Vercel/Cloudflare) NÃO roda navegador persistente;
# use este Dockerfile em um serviço de container/VM com plano gratuito ou barato.
FROM mcr.microsoft.com/playwright:v1.49.0-jammy
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev || true
COPY . .
ENV NODE_ENV=production PORT=3000 RAEL_DATA_DIR=/app/data
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["node", "src/server.mjs"]
