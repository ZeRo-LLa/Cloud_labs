# Емулятор IoT-датчиків. Залежностей немає (використовується вбудований fetch), тому окремого шару npm ci не потрібно.
FROM node:20.18-alpine3.20

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY config.json ./

ENV NODE_ENV=production

# Не root
USER node

CMD ["node", "src/index.js"]
