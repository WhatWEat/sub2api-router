FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY ledger.js server.js report.sql ./
COPY public/ ./public/
USER node
CMD ["node","server.js"]
