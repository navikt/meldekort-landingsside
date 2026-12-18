# Build stage
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
RUN npm install -g corepack@latest --force && corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml* .npmrc ./

RUN corepack prepare pnpm --activate
RUN pnpm config set @navikt:registry=https://npm.pkg.github.com

# Install dependencies with GitHub Packages authentication
RUN --mount=type=secret,id=NODE_AUTH_TOKEN \
    pnpm config set //npm.pkg.github.com/:_authToken=$(cat /run/secrets/NODE_AUTH_TOKEN) && \
    pnpm install --ignore-scripts --frozen-lockfile && \
    pnpm config delete //npm.pkg.github.com/:_authToken

COPY . .

RUN pnpm run build

# Export build to filesystem (GitHub)
FROM scratch AS export
COPY --from=builder /app/dist ./dist

# Production dependencies stage
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS prod-deps
RUN npm install -g corepack@latest --force && corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml* .npmrc ./

RUN corepack prepare pnpm --activate
RUN pnpm config set @navikt:registry=https://npm.pkg.github.com

RUN --mount=type=secret,id=NODE_AUTH_TOKEN \
    pnpm config set //npm.pkg.github.com/:_authToken=$(cat /run/secrets/NODE_AUTH_TOKEN) && \
    pnpm install --ignore-scripts --frozen-lockfile --prod && \
    pnpm config delete //npm.pkg.github.com/:_authToken

# Runtime stage
FROM europe-north1-docker.pkg.dev/cgr-nav/pull-through/nav.no/node:26@sha256:a97646d785a93d03ef2ded89d7af99de4bbc5ad0352cfadfd59f6f538f0507a8 AS runtime

WORKDIR /app

ENV TZ="Europe/Oslo"
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

# Copy production dependencies and built application
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./package.json

EXPOSE 3000

CMD ["dist/server/entry.mjs"]
