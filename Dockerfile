FROM node:20-alpine AS app

RUN corepack enable
WORKDIR /app

COPY package.json ./
RUN pnpm install --no-frozen-lockfile

COPY tsconfig.json eslint.config.js ./
COPY src ./src
COPY scripts ./scripts

RUN pnpm build

EXPOSE 3000
CMD ["pnpm", "start"]
