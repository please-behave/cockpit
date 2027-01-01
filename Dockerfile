FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit
COPY frontend/ ./
# The release version, which the release workflow passes; other builds have none.
ARG COCKPIT_VERSION
RUN VITE_COCKPIT_VERSION="$COCKPIT_VERSION" npm run build

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS ledger-schemas
WORKDIR /src
COPY mise.toml ./
COPY tools/ledger-schemas/fetch.mjs ./tools/ledger-schemas/fetch.mjs
RUN node tools/ledger-schemas/fetch.mjs

FROM rust:1.100.1-slim-trixie@sha256:ad7ede69a91f2774ba938f9beeb7971568f056854f269b7be7b27cfb4d72062e AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock build.rs ./
COPY --from=frontend /src/frontend/dist/assets ./frontend/dist/assets
COPY --from=frontend /src/frontend/dist/index.html ./frontend/dist/index.html
COPY --from=frontend /src/frontend/dist/sign-in.html ./frontend/dist/sign-in.html
COPY --from=frontend /src/frontend/dist/sign-in-unavailable.html ./frontend/dist/sign-in-unavailable.html
COPY --from=frontend /src/frontend/dist/consent.html ./frontend/dist/consent.html
COPY --from=ledger-schemas /src/vendor/ledger-schemas ./vendor/ledger-schemas
COPY src ./src
COPY why/contracts/mcp ./why/contracts/mcp
RUN cargo build --release --locked

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd
COPY --from=build /src/target/release/cockpit /usr/local/bin/cockpit
# Loopback, the default elsewhere, is unreachable from outside the container.
ENV COCKPIT_BIND_ADDR=0.0.0.0:8080
EXPOSE 8080
# The number of nonroot, which Kubernetes needs to check runAsNonRoot.
USER 65532
ENTRYPOINT ["/usr/local/bin/cockpit"]
