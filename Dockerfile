FROM eclipse-temurin:25-jdk

# Install Node.js 22 LTS on the same OS/glibc as OpenJDK 25
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json server.mjs ./
COPY engine/ ./engine/
COPY server/ ./server/
COPY public/ ./public/

# Pre-compile the JDI trace engine and verify both Node and JDK JDI work together
RUN mkdir -p /app/engine/build \
    && javac -d /app/engine/build /app/engine/JdiTracer.java \
    && node -v \
    && javac -version

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3456

EXPOSE 3456

CMD ["node", "server.mjs"]
