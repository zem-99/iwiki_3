# 国内服务器构建用 Dockerfile
# 基础镜像、apt、npm 均走国内源，避免 docker.io / debian.org 超时

ARG NODE_IMAGE=docker.m.daocloud.io/library/node:20-bookworm-slim
FROM ${NODE_IMAGE}

WORKDIR /app

# Debian apt → 阿里云
RUN sed -i 's|deb.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources 2>/dev/null; \
    sed -i 's|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources 2>/dev/null; \
    sed -i 's|deb.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list 2>/dev/null; \
    sed -i 's|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list 2>/dev/null; \
    apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# npm → 淘宝镜像
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry ${NPM_REGISTRY}

COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY dist ./dist
COPY scripts ./scripts
COPY seed ./seed
COPY research-data ./research-data

ENV NODE_ENV=production
ENV PORT=3001
ENV IWIKI_DATA_DIR=/app/data
ENV IWIKI_UPLOAD_DIR=/app/upload
ENV RESEARCH_DATA_DIR=/app/research-data

EXPOSE 3001

CMD ["node", "dist/index.js"]
