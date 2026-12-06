FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
RUN npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
USER root
RUN apk add --no-cache openssl ca-certificates
USER 101
COPY --chmod=644 nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 healthcheck-https.sh /usr/local/bin/healthcheck-https
COPY --from=build /app/dist /usr/share/nginx/html
