# API contracts

Each API defines a compatibility boundary between a producer and its consumers. Its directory contains an `api.yaml` index that follows the [contract index schema](https://github.com/why-first/why/blob/main/spec/contract-index.schema.json) of the Why specification. The index has a permanent `API-NNNN` ID, a name, a nonnegative integer compatibility version and at least one contract. All contracts in that index share its version.

Each contract has a permanent `CON-NNNN` ID, a name, a Markdown document, an optional structural JSON schema and the local requirements it specifies. IDs are unique across all API indices. Document and schema paths are relative to the index and must stay inside its directory. Use regular paths without symbolic links.

The structural schema defines fields, types and constraints it can express. The Markdown document defines meaning, sequencing, errors and any conditions that require further validation. Resolve contradictions between contracts and requirements with the owner.

## Settings

[`settings.json`](settings.json) lists every environment variable of the cockpit for the operation guide of the platform repository ([REQ-0092](../requirements/REQ-0092.yaml)). It belongs to no API. `format` is the version of its structure. Each setting has a `name`, `required`, `default` (null without one, and the value of the image where it sets one) and `secret`, which marks a value that belongs in a secret store. A setting that is needed only together with another one is not `required`. The meanings are in the [README](../../README.md#run-locally).
