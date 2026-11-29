# Builds one small image with the Go server and the studio.

FROM node:20-slim AS web
WORKDIR /app
RUN corepack enable pnpm
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm build:compiler \
  && pnpm --filter @theatre/studio build

FROM golang:1.27 AS api
WORKDIR /src
COPY apps/api/go.mod apps/api/go.sum ./
RUN go mod download
COPY apps/api .
COPY --from=web /app/apps/api/internal/compiler/compiler.js internal/compiler/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /theatre .

# Has the certificates needed to reach Gemini, but no shell. Doesn't run as root.
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=api /theatre /theatre
COPY --from=web /app/apps/studio/dist /studio
ENV STUDIO_DIR=/studio PORT=8787
EXPOSE 8787
ENTRYPOINT ["/theatre"]
