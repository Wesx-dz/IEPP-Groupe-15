FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY index.html ./
COPY css ./css
COPY js ./js
RUN mkdir -p /app/data && chown -R node:node /app
USER node
ENV PORT=3000 HOST=0.0.0.0 DB_PATH=/app/data/gestion-personnel-iepp-groupe-15.sqlite
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "server/server.js"]
