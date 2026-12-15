FROM eclipse-temurin:25-jdk AS jdk_base

FROM node:22-bookworm-slim

# Copy OpenJDK 25 (includes javac, java, and jdk.jdi)
COPY --from=jdk_base /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk
ENV PATH="${JAVA_HOME}/bin:${PATH}"

WORKDIR /app

COPY package.json server.mjs ./
COPY engine/ ./engine/
COPY server/ ./server/
COPY public/ ./public/

# Pre-compile the JDI trace engine so container startup is instant
RUN mkdir -p /app/engine/build && javac -d /app/engine/build /app/engine/JdiTracer.java

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3456

EXPOSE 3456

CMD ["node", "server.mjs"]
