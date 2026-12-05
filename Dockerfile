FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit
COPY frontend/ ./
RUN npm run build

FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS ledger-schemas
WORKDIR /src
COPY mise.toml ./
COPY tools/ledger-schemas/fetch.mjs ./tools/ledger-schemas/fetch.mjs
RUN node tools/ledger-schemas/fetch.mjs

FROM rust:1.100.1-slim-trixie@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578 AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock build.rs ./
COPY --from=frontend /src/frontend/dist/assets ./frontend/dist/assets
COPY --from=frontend /src/frontend/dist/index.html ./frontend/dist/index.html
COPY --from=frontend /src/frontend/dist/sign-in.html ./frontend/dist/sign-in.html
COPY --from=ledger-schemas /src/vendor/ledger-schemas ./vendor/ledger-schemas
COPY src ./src
RUN cargo build --release --locked

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:46bae1955087b0be4992274c775bbc94896c664fad4a45c0ab0cbbb6d4cf47ea
COPY --from=build /src/target/release/cockpit /usr/local/bin/cockpit
USER nonroot
ENTRYPOINT ["/usr/local/bin/cockpit"]
