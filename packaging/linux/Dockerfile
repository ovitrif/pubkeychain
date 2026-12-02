# Builds the desktop app's .deb and AppImage:
#   docker build -f packaging/linux/Dockerfile -o target/linux .
FROM rust:1-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
      libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev \
      libxdo-dev build-essential file patchelf xdg-utils curl ca-certificates \
    && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y nodejs && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@12
ENV APPIMAGE_EXTRACT_AND_RUN=1 CI=true
WORKDIR /src
COPY ui/package.json ui/pnpm-lock.yaml ui/
RUN pnpm -C ui install --frozen-lockfile
COPY . .
RUN cargo build --release --bin pkc && pnpm -C ui exec tauri build --bundles deb,appimage

FROM scratch
COPY --from=build /src/target/release/bundle/deb/*.deb /src/target/release/bundle/appimage/*.AppImage /src/target/release/pkc /
