# 国内服务器构建用 Dockerfile
# 基础镜像、apt、npm 均走国内源，避免 docker.io / debian.org 超时

ARG NODE_IMAGE=docker.m.daocloud.io/library/node:20-bookworm-slim
FROM ${NODE_IMAGE}

WORKDIR /app

ARG DEBIAN_MIRROR=mirrors.aliyun.com
ARG PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/
RUN sed -i "s|http://deb.debian.org|https://${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources \
    && node -e 'console.log(require("node:tls").rootCertificates.join("\n"))' > /tmp/iwiki-apt-ca.pem \
    && apt-get -o Acquire::https::CaInfo=/tmp/iwiki-apt-ca.pem update \
    && apt-get -o Acquire::https::CaInfo=/tmp/iwiki-apt-ca.pem install -y --no-install-recommends ca-certificates python3 python3-venv make g++ tini \
        libreoffice-writer libheif1 poppler-utils fonts-noto-cjk fonts-arphic-uming fonts-liberation2 \
    && python3 -m venv /opt/iwiki-python \
    && /opt/iwiki-python/bin/pip install --no-cache-dir --only-binary=:all: Pillow==11.3.0 numpy==2.2.6 pypdf==6.10.2 \
    && rm -rf /var/lib/apt/lists/* /tmp/iwiki-apt-ca.pem

# npm → 淘宝镜像
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry ${NPM_REGISTRY}

COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY dist ./dist
COPY meeting-photo-worker ./meeting-photo-worker

ENV NODE_ENV=production
ENV PORT=3001
ENV IWIKI_DATA_DIR=/app/data
ENV IWIKI_UPLOAD_DIR=/app/upload
ENV IWIKI_MEETING_WORKER_SCRIPT=/app/meeting-photo-worker/server.py
ENV IWIKI_MEETING_WORKER_PYTHON=/opt/iwiki-python/bin/python
ENV PYTHONUTF8=1
ENV PYTHONDONTWRITEBYTECODE=1

EXPOSE 3001

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/index.js"]
