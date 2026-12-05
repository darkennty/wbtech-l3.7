FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN go build -o /out/wms_app ./cmd/app && go build -o /out/seed-demo ./cmd/seed-demo

FROM alpine:3.23
WORKDIR /app
COPY --from=build /out/ /usr/local/bin/
COPY web ./web
EXPOSE 80
CMD ["wms_app"]
