# syntax=docker/dockerfile:1.7

ARG GO_VERSION=1.26
ARG NODE_VERSION=24
ARG BINARY_STAGE=prebuilt

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS admin-frontend

WORKDIR /src/admin-frontend
COPY admin-frontend/package.json admin-frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY admin-frontend/ ./
RUN npm run build

# Use BINARY_STAGE=source for local source builds.
# The prebuilt default lets CI compile binaries natively on the runner and assemble multi-arch images fast.
FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-alpine AS source

ARG TARGETOS=linux
ARG TARGETARCH
ARG TARGETVARIANT
ARG VERSION=dev

RUN apk add --no-cache bash curl git unzip

WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY . .
RUN SKIP_FRONTEND_PATHS=admin-dist ./script/fetch-frontends.sh
COPY --from=admin-frontend /src/admin-frontend/dist ./cmd/dashboard/admin-dist
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go run github.com/swaggo/swag/cmd/swag@v1.16.6 init \
      --parseDependency \
      --dir cmd/dashboard \
      --generalInfo main.go \
      --output cmd/dashboard/docs
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    GOARM_VAL="${TARGETVARIANT#v}" && \
    CGO_ENABLED=0 GOOS="${TARGETOS}" GOARCH="${TARGETARCH}" GOARM="${GOARM_VAL}" \
    go build \
      -tags go_json \
      -trimpath \
      -buildvcs=false \
      -ldflags="-s -w -X github.com/nezhahq/nezha/service/singleton.Version=${VERSION}" \
      -o /out/app \
      ./cmd/dashboard

FROM scratch AS prebuilt

ARG TARGETOS=linux
ARG TARGETARCH
COPY dist/dashboard-${TARGETOS}-${TARGETARCH} /out/app

FROM ${BINARY_STAGE} AS binary

FROM alpine:3.21 AS runtime

ARG TZ=Asia/Shanghai
ENV TZ=${TZ}
ENV NZ_ENABLE_AI_OPS=true

RUN apk add --no-cache ca-certificates tzdata

COPY --chmod=755 script/entrypoint.sh /entrypoint.sh
COPY data/static /opt/nezha-static
COPY pkg/packetcapture/bins/*.gz /opt/nezha-static/tcpdump/

WORKDIR /dashboard
COPY --from=binary --chmod=755 /out/app ./app
RUN mkdir -p /dashboard/data/static && cp -a /opt/nezha-static/. /dashboard/data/static/

VOLUME ["/dashboard/data"]
EXPOSE 8008
STOPSIGNAL SIGTERM
ENTRYPOINT ["/entrypoint.sh"]
