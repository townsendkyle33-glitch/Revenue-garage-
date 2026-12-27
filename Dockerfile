FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
RUN mkdir /data && chown node /data
ENV HOST=0.0.0.0 PORT=8787 DATA_DIR=/data
VOLUME /data
USER node
EXPOSE 8787
CMD ["node", "server/index.js"]
