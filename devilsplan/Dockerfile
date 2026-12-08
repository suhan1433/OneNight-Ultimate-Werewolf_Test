FROM node:22-alpine
WORKDIR /app
COPY devilsplan/package*.json ./
RUN npm ci --include=dev
COPY devilsplan .
ENV NEXT_PUBLIC_CHAMBER_BASE_PATH=/devilsplan
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3012
CMD ["npm", "start"]
