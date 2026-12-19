# milimili desktop

See the [macOS and Windows build guide](../docs/client-build.md) for prerequisites, protocol selection and first login. The Vite page is a development tool. Native signing, credential storage and file access require Tauri.

| Path | Purpose |
| --- | --- |
| [src/app](src/app/) | Desktop navigation and account state |
| [src/features](src/features/) | Login, messaging, media and settings |
| [src/lib](src/lib/) | [Authentication](../docs/client-auth.md), [message envelopes](../docs/message-protocol.md), Dexie persistence, transfer scheduling and [A2UI](../docs/component-catalog.md) |
| [src-tauri/src](src-tauri/src/) | System credentials, Ed25519 proofs, Socket.IO and the [file engine](../docs/resource-protocol.md) |
| [tests](tests/) | Isolated browser fixtures. Simulated IPC does not verify native signing or OS dialogs. |

Run `pnpm install --frozen-lockfile` in this directory. Use `pnpm exec eslint src`, `pnpm build` and `cargo check --locked --manifest-path src-tauri/Cargo.toml` for local checks. Set the protocol flag before building.
