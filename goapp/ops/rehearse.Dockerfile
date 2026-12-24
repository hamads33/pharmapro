FROM postgres:16-alpine
RUN apk add --no-cache age rclone nginx openssl curl bash util-linux
