<p align="left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/logo-light.svg">
    <img src="./docs/assets/logo-light.svg" alt="Buzz Vizz" width="44" height="44">
  </picture>
</p>

# Buzz Vizz

A [Buzz](https://github.com/block/buzz-app) plugin for read-only live and historical relay visualizations.

Buzz Vizz runs inside the Buzz app rather than as a standalone web app. Visualizations live in a single gallery registry (`src/gallery/registry.tsx`) backed by a shared demand-driven relay observer — see [docs/ADDING_A_VIZ.md](./docs/ADDING_A_VIZ.md) to add a new view.

## Install in Buzz

**One-click install:** Open this link in Buzz:

```
buzz://plugin-install/?repository=https%3A%2F%2Fgithub.com%2Fblock%2Fbuzz-vizz&ref=main
```

**From Git:** Open **Settings → Plugins → Manage plugins → Add → Git repository**, enter `https://github.com/block/buzz-vizz` (branch `main`), and enable **Buzz Vizz**.

**From a local checkout:**

```sh
pnpm install
pnpm build
```

Then open **Settings → Plugins → Manage plugins → Add → Browse** and select the repo root.

## Privacy & security

Buzz Vizz is strictly read-only — it never publishes messages or modifies channel state, and sends no data to third-party hosts.

- **Standby by default:** Nothing runs in the background until you start observing or open a view, and observation stops 60 seconds after you leave.
- **Optional direct stream:** Works out of the box through Buzz's built-in `ctx.relay` reader. Optionally, **Connect direct stream** runs a zero-dependency local worker (`src/firehose-worker.cjs`, SHA-256 pinned in `manifest.json`, requires Node 22+ on `PATH` for global `WebSocket` and `fetch`) to stream all entitled relay events directly. Pairing stores local credentials in `~/.buzz-vizz/pairing.json` (mode `0600`) and channel metadata cache in `~/.buzz-vizz/channels-cache.json`.
- **Bounded memory & no decryption:** Buzz Vizz never decrypts events; the worker trims payloads over 2 KiB before IPC while preserving original byte lengths.
- **Local cleanup:** Disconnect the direct stream anytime from the **Observing** menu or Gallery home (removing `~/.buzz-vizz/pairing.json`), or wipe all local caches with **Clear cache**.

## Development

Requires Node 24+ and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm check    # typecheck, test, and build plugin.js
```

`plugin.js` is committed next to `manifest.json` so Buzz can install directly from Git.

## License

[Apache-2.0](./LICENSE) · [Governance](./GOVERNANCE.md) · [Code owners](./CODEOWNERS)
