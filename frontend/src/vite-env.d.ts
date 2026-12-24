/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The release version, without a leading v; empty or absent in a build that is no release. */
  readonly VITE_COCKPIT_VERSION?: string
}
