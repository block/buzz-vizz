# Buzz Vizz

Read-only live and historical relay visualizations for [Buzz](https://github.com/block/buzz-app).

Visualizations live in a single gallery registry (`src/gallery/registry.tsx`) backed by a shared demand-driven relay observer. To add a new view, see [docs/ADDING_A_VIZ.md](./docs/ADDING_A_VIZ.md).

## Install in Buzz

**From Git:** Open **Settings → Plugins → Manage plugins → Add → Git repository**, enter this repo's HTTPS URL (`main`), and enable **Buzz Vizz**.

**From a local checkout:**

```sh
pnpm install
pnpm build
```

Then open **Settings → Plugins → Manage plugins → Add → Browse** and select the repo root.

## Privacy & security

Buzz Vizz is strictly read-only — it never publishes messages or modifies channel state, and sends no data to third-party hosts.

- **Standby by default:** Nothing runs in the background until you start observing or open a view, and observation stops 60 seconds after you leave.
- **Optional direct stream:** Works out of the box through Buzz's built-in `ctx.relay` reader. Optionally, **Connect direct stream** runs a zero-dependency local worker (`src/firehose-worker.cjs`, SHA-256 pinned in `manifest.json`) to stream all entitled relay events directly.
- **Private payloads stay redacted:** Encrypted and private-scoped event contents are stripped in the worker before reaching the UI.
- **Local cleanup:** Disconnect the direct stream anytime from the **Observing** menu, or wipe all local caches with **Clear cache**.

## Development

Requires Node 24+ and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm check    # typecheck, test, and build plugin.js
```

`plugin.js` is committed next to `manifest.json` so Buzz can install directly from Git.

## License

[Apache-2.0](./LICENSE) · [Governance](./GOVERNANCE.md) · [Code owners](./CODEOWNERS)
