FROM node:20-slim

# python za scraper, ki ga backend zazene vsakih 10 minut
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-requests \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend

# odvisnosti najprej (boljsi cache)
COPY backend/package*.json ./
RUN npm ci --omit=dev

# koda backenda + frontend (backend ga streze staticno) + scraper
COPY backend/ ./
COPY frontend/ ../frontend/
COPY scraper/ ../scraper/

ENV PORT=3000
# casi treningov so v bazi shranjeni po lokalnem casu
ENV TZ=Europe/Ljubljana
EXPOSE 3000
CMD ["node", "index.js"]
