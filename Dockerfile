FROM node:20-alpine
WORKDIR /app
COPY . .
EXPOSE 7860
CMD ["node", "dashboard/server.js"]
