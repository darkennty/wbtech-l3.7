FROM golang:1.25-alpine

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .

RUN go build -o /warehouse-app ./cmd/app/main.go

EXPOSE 80

CMD ["/warehouse-app"]