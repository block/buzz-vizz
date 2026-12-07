// src/react.ts
var React;
function bindReact(react) {
	React = react;
}
// src/firehose-worker.cjs?raw
var firehose_worker_default = "// Bundled Node firehose worker for Buzz Vizz (zero external dependencies; uses Node's built-in WebSocket + fetch).\n// Executed by the SHA-256 verified stdin bootstrap; receives `onCommand(fn)` and `emit(obj)` from the bootstrap.\nconst fs = require(\"node:fs\");\nconst path = require(\"node:path\");\nconst os = require(\"node:os\");\n\nconst PROVIDERS_DIR = path.join(os.homedir(), \".buzz-foundation\", \"credential-providers\");\nconst STORE_DIR = path.join(os.homedir(), \".buzz-vizz\");\nconst STORE_PATH = path.join(STORE_DIR, \"pairing.json\");\nconst CHANNELS_CACHE_PATH = path.join(STORE_DIR, \"channels-cache.json\");\nconst CLIENT_NAME = \"Buzz Vizz\";\n\nconst LIVE_CHANNEL_KINDS = [\n  // Chat, threads, reactions, deletions, file metadata, reports\n  9, 7, 5, 1111, 1063, 1984,\n  // Ephemeral channel signals (typing, huddle reaction bursts)\n  20002, 24810,\n  // NIP-29 membership, moderation, solo roles & channel state\n  9000, 9001, 9002, 9005, 9007, 9008, 9009, 9021, 9022,\n  9040, 9041, 9042, 9043, 9044, 9050,\n  39003, 39005, 39008, 39009,\n  // Stream v2, edits, pins, bookmarks, scheduled, reminders, diffs, system, canvas, pin list\n  40002, 40003, 40004, 40005, 40006, 40007, 40008, 40010, 40011, 40099, 40100, 30623,\n  // DM lifecycle\n  41001, 41010, 41011, 41012,\n  // Agent jobs\n  43001, 43002, 43003, 43004, 43005, 43006,\n  // Forum & NIP-AR artifacts (+ removal)\n  45001, 45002, 45003, 45010, 45011,\n  // Workflows\n  30620, 46001, 46002, 46003, 46004, 46005, 46006, 46007,\n  46010, 46011, 46012, 46020, 46030, 46031,\n  // Audit & huddles\n  48001, 48100, 48101, 48102, 48103, 48104, 48106,\n  // NIP-34 Git & multi-repo projects\n  1617, 1618, 1619, 1621, 1630, 1631, 1632, 1633, 30617, 30618, 30621,\n];\n// Public & shared-gated global kinds (explicitly excludes P-gated, engram, and author-only kinds\n// which are subscribed via dedicated self-scoped subscriptions below).\nconst LIVE_GLOBAL_KINDS = [\n  // Profiles, notes, contacts, deletions, reactions, metadata, files, reports\n  0, 1, 3, 5, 7, 41, 1063, 1984,\n  // NIP-43 membership, identity archival & workspace admin\n  8000, 8001, 8002, 8003, 9030, 9031, 9032, 9033, 9035, 9036, 13534, 13535, 28936,\n  // Lists & agent profiles\n  10000, 10001, 10002, 10003, 10030, 10100,\n  // Ephemeral global (presence, agent presence, pairing, operator listener)\n  20001, 20003, 24134, 24245,\n  // Sets, long-form notes, read state, personas/teams/agents, emojis, status, verified profiles\n  30000, 30003, 30023, 30030, 30078,\n  30175, 30176, 30177, 30178, 30180,\n  30315, 30382,\n  // NIP-34 Git, workflows, projects\n  1617, 1618, 1619, 1621, 1630, 1631, 1632, 1633,\n  30617, 30618, 30620, 30621,\n  // NIP-29 channel directory & group state\n  39000, 39001, 39002, 39003, 39005, 39006, 39007, 39008, 39009,\n  // Relay sidecars, DM creation, feedback, jobs, workflows, audit, huddles\n  40901, 40902, 41001, 42000,\n  43001, 43002, 43003, 43004, 43005, 43006,\n  46001, 46002, 46003, 46004, 46005, 46006, 46007, 46010, 46011, 46012,\n  48001, 48100, 48101, 48102, 48103, 48104, 48106,\n];\n// Author-only & private self-authored kinds (subscribed with authors=[self]).\nconst LIVE_AUTHOR_ONLY_KINDS = [30174, 30179, 30300, 30350];\n// Uniform IPC memory bound: keep short events zero-copy and trim oversized payloads (>2 KiB)\n// while preserving exact original `contentLength` and any trailing `buzz://` links for Trace.\nconst MAX_IPC_CONTENT_CHARS = 2048;\nconst BUZZ_LINK_RE = /buzz:\\/\\/[^\\s<>)\"'`\\]]+/g;\nconst LOOPBACK_HOSTS = new Set([\"127.0.0.1\", \"localhost\", \"::1\", \"[::1]\"]);\nconst H_PER_SUB = 2048;\nconst PAGE = 1000;\n\nconst nowSec = () => Math.floor(Date.now() / 1000);\n\nfunction isLoopbackHost(hostname) {\n  return LOOPBACK_HOSTS.has(String(hostname || \"\").toLowerCase());\n}\n\nfunction isAllowedCredentialUrl(rawUrl) {\n  try {\n    const u = new URL(rawUrl);\n    return (u.protocol === \"http:\" || u.protocol === \"https:\") && isLoopbackHost(u.hostname);\n  } catch {\n    return false;\n  }\n}\n\nfunction isAllowedRelayUrl(rawUrl) {\n  try {\n    const u = new URL(rawUrl);\n    if (u.protocol === \"wss:\") return true;\n    return u.protocol === \"ws:\" && isLoopbackHost(u.hostname);\n  } catch {\n    return false;\n  }\n}\n\nfunction trimEventForIpc(e) {\n  if (!e || typeof e.content !== \"string\" || e.content.length <= MAX_IPC_CONTENT_CHARS) {\n    return e;\n  }\n  const origLen = e.content.length;\n  let content = e.content.slice(0, MAX_IPC_CONTENT_CHARS);\n  // Fast native substring check before regex so large ciphertext / canvas blobs never scan via regex.\n  if (e.content.indexOf(\"buzz://\", MAX_IPC_CONTENT_CHARS) !== -1) {\n    const tailLinks = e.content.slice(MAX_IPC_CONTENT_CHARS).match(BUZZ_LINK_RE);\n    if (tailLinks && tailLinks.length) {\n      content = `${content}\\n${tailLinks.join(\" \")}`;\n    }\n  }\n  return { ...e, content, contentLength: origLen };\n}\n\nfunction discoverInstances() {\n  if (!fs.existsSync(PROVIDERS_DIR)) return [];\n  return fs\n    .readdirSync(PROVIDERS_DIR)\n    .filter((f) => f.endsWith(\".json\"))\n    .map((f) => {\n      try {\n        return JSON.parse(fs.readFileSync(path.join(PROVIDERS_DIR, f), \"utf8\"));\n      } catch {\n        return null;\n      }\n    })\n    .filter((x) => x && x.url && x.instance)\n    .sort((a, b) => (a.instance.includes(\".dev\") ? 1 : 0) - (b.instance.includes(\".dev\") ? 1 : 0));\n}\n\nclass Credentials {\n  constructor() {\n    this.n = 0;\n    this.mode = null;\n    this.provider = null;\n    this.pubkey = null;\n    this.relay = null;\n    const env = process.env.BUZZ_CREDENTIAL_PROVIDER;\n    if (env) {\n      try {\n        const p = JSON.parse(env);\n        this.provider = { url: p.url, token: p.token, instance: \"agent-env\" };\n        this.mode = \"agent\";\n        return;\n      } catch {}\n    }\n    this.loadPairing();\n  }\n\n  loadPairing() {\n    if (!fs.existsSync(STORE_PATH)) return;\n    try {\n      const saved = JSON.parse(fs.readFileSync(STORE_PATH, \"utf8\"));\n      if (!saved?.token) return;\n      const live = discoverInstances().find((i) => i.instance === saved.instance);\n      this.provider = { url: live?.url ?? saved.url, token: saved.token, instance: saved.instance };\n      this.pubkey = saved.pubkey ?? null;\n      this.relay = saved.relay ?? null;\n      this.mode = \"paired\";\n    } catch {\n      this.provider = null;\n    }\n  }\n\n  savePairing(saved) {\n    fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });\n    fs.writeFileSync(STORE_PATH, JSON.stringify(saved), { mode: 0o600 });\n  }\n\n  forget() {\n    if (this.mode === \"paired\") {\n      try {\n        fs.rmSync(STORE_PATH, { force: true });\n      } catch {}\n    }\n    if (this.mode !== \"agent\") {\n      this.provider = null;\n      this.mode = null;\n      this.pubkey = null;\n    }\n  }\n\n  hasToken() {\n    return !!this.provider?.token;\n  }\n\n  async post(url, body, token, timeoutMs) {\n    if (!isAllowedCredentialUrl(url)) {\n      const err = new Error(`Refusing non-loopback credential service URL: ${url}`);\n      err.code = \"invalid_url\";\n      throw err;\n    }\n    const headers = { \"buzz-credential-provider\": \"1\", \"content-type\": \"application/json\" };\n    if (token) headers.authorization = `Bearer ${token}`;\n    let res;\n    try {\n      res = await fetch(url, {\n        method: \"POST\",\n        headers,\n        body: JSON.stringify(body),\n        signal: AbortSignal.timeout(timeoutMs),\n      });\n    } catch (e) {\n      const err = new Error(`Can't reach Buzz credential service at ${url} (${e.message})`);\n      err.code = \"unreachable\";\n      throw err;\n    }\n    let json;\n    try {\n      json = await res.json();\n    } catch {\n      const err = new Error(`Buzz credential service answered ${res.status} with no JSON`);\n      err.code = \"bad_response\";\n      throw err;\n    }\n    if (json.error) {\n      const err = new Error(json.message || json.error);\n      err.code = json.error;\n      throw err;\n    }\n    return json.result;\n  }\n\n  async pair(relayUrl) {\n    const instances = discoverInstances();\n    if (!instances.length) {\n      const err = new Error(\"No running Buzz credential service found.\");\n      err.code = \"unreachable\";\n      throw err;\n    }\n    let lastErr = null;\n    for (const inst of instances) {\n      try {\n        const result = await this.post(\n          inst.url,\n          { id: String(++this.n), method: \"pair\", params: [CLIENT_NAME, relayUrl] },\n          null,\n          150_000,\n        );\n        const r = JSON.parse(result);\n        this.provider = { url: inst.url, token: r.token, instance: r.instance ?? inst.instance };\n        this.pubkey = r.pubkey ?? null;\n        this.relay = relayUrl;\n        this.mode = \"paired\";\n        this.savePairing({ instance: this.provider.instance, url: inst.url, token: r.token, pubkey: this.pubkey, relay: relayUrl });\n        return r;\n      } catch (e) {\n        lastErr = e;\n        // Only fall through to another instance when the current one cannot be reached.\n        if (e?.code !== \"unreachable\" && e?.code !== \"invalid_url\") {\n          throw e;\n        }\n      }\n    }\n    throw lastErr || Object.assign(new Error(\"No reachable Buzz credential service found.\"), { code: \"unreachable\" });\n  }\n\n  async call(method, params = []) {\n    if (!this.provider?.token) {\n      const err = new Error(\"Not paired with Buzz yet\");\n      err.code = \"unpaired\";\n      throw err;\n    }\n    if (this.mode === \"paired\") {\n      const live = discoverInstances().find((i) => i.instance === this.provider.instance);\n      if (live) this.provider.url = live.url;\n    }\n    try {\n      return await this.post(this.provider.url, { id: String(++this.n), method, params }, this.provider.token, 30_000);\n    } catch (e) {\n      if (e.code === \"revoked\" && this.mode === \"paired\") this.forget();\n      throw e;\n    }\n  }\n}\n\nclass Firehose {\n  constructor() {\n    this.credentials = new Credentials();\n    this.url = this.credentials.relay || null;\n    this.ws = null;\n    this.status = \"idle\";\n    this.error = null;\n    this.pubkey = this.credentials.pubkey;\n    this.subs = new Map();\n    this.seq = 0;\n    this.channels = new Set();\n    this.channelsLastSync = 0;\n    this.seen = new Set();\n    this.liveQueue = [];\n    this.flushTimer = null;\n    this.backoff = 1000;\n    this.retryTimer = null;\n    this.stopped = false;\n    this.authId = null;\n    this.activeQueries = new Map();\n  }\n\n  directoryScopeKey() {\n    if (!this.url || !this.pubkey) return null;\n    return `${this.url}::${this.pubkey}`;\n  }\n\n  setStatus(status, error = null) {\n    this.status = status;\n    this.error = error;\n    emit({\n      type: \"status\",\n      status: this.status,\n      error: this.error,\n      relay: this.url,\n      pubkey: this.pubkey,\n      channels: this.channels.size,\n      paired: this.credentials.hasToken(),\n    });\n  }\n\n  async start(relayUrl, viewerPubkey) {\n    const nextUrl = relayUrl || this.url;\n    const relayChanged = Boolean(nextUrl && this.url && nextUrl !== this.url);\n    const viewerChanged = Boolean(viewerPubkey && this.pubkey && viewerPubkey !== this.pubkey);\n    const changed = relayChanged || viewerChanged;\n    if (nextUrl) this.url = nextUrl;\n    if (changed) {\n      this.stop();\n      this.channels.clear();\n      this.channelsLastSync = 0;\n      this.seen.clear();\n      if (viewerChanged) this.pubkey = viewerPubkey;\n    }\n    this.stopped = false;\n    this.backoff = 1000;\n    if (!this.url) {\n      this.setStatus(\"unpaired\");\n      return;\n    }\n    if (!this.credentials.hasToken()) {\n      this.setStatus(\"unpaired\");\n      return;\n    }\n    if (this.credentials.mode === \"paired\" && this.credentials.relay && this.credentials.relay !== this.url) {\n      this.setStatus(\"unpaired\");\n      return;\n    }\n    if (!changed && this.ws && (this.status === \"live\" || this.status === \"connecting\" || this.status === \"authenticating\")) {\n      return;\n    }\n    await this.connect();\n  }\n\n  async pair(relayUrl) {\n    if (relayUrl) this.url = relayUrl;\n    if (!this.url) {\n      this.setStatus(\"unpaired\", \"No active Buzz community relay URL.\");\n      return;\n    }\n    this.stopped = false;\n    this.backoff = 1000;\n    this.channels.clear();\n    this.channelsLastSync = 0;\n    this.seen.clear();\n    this.setStatus(\"pairing\");\n    try {\n      await this.credentials.pair(this.url);\n      if (this.stopped) return;\n      await this.connect();\n    } catch (e) {\n      if (this.stopped) return;\n      this.setStatus(\"unpaired\", `${e.code ?? \"error\"}: ${e.message}`);\n    }\n  }\n\n  unpair() {\n    this.stop();\n    this.credentials.forget();\n    this.channels.clear();\n    this.clearDirectoryCache();\n    this.setStatus(this.credentials.hasToken() ? \"offline\" : \"unpaired\");\n  }\n\n  stop() {\n    this.stopped = true;\n    clearTimeout(this.retryTimer);\n    clearTimeout(this.flushTimer);\n    this.flushTimer = null;\n    if (this.ws) {\n      const ws = this.ws;\n      this.ws = null;\n      try {\n        ws.close();\n      } catch {}\n    }\n    this.failPending(\"stopped\");\n  }\n\n  failPending(reason) {\n    for (const [, q] of this.activeQueries) q.cancel(reason);\n    this.activeQueries.clear();\n    for (const [, s] of this.subs) s.onClosed?.(reason);\n    this.subs.clear();\n  }\n\n  cancelQuery(queryId) {\n    const q = this.activeQueries.get(queryId);\n    if (!q) return;\n    this.activeQueries.delete(queryId);\n    q.cancel(\"Aborted\");\n  }\n\n  scheduleRetry(reason) {\n    if (this.stopped) return;\n    this.setStatus(\"offline\", reason);\n    const wait = this.backoff;\n    this.backoff = Math.min(this.backoff * 2, 30_000);\n    clearTimeout(this.retryTimer);\n    this.retryTimer = setTimeout(() => {\n      void this.connect();\n    }, wait);\n  }\n\n  async connect() {\n    if (this.stopped) return;\n    if (this.ws) {\n      const prev = this.ws;\n      this.ws = null;\n      try {\n        prev.close();\n      } catch {}\n    }\n    this.failPending(\"reconnecting\");\n    if (!isAllowedRelayUrl(this.url)) {\n      this.setStatus(\"error\", `Refusing non-TLS remote relay URL: ${this.url}`);\n      return;\n    }\n    this.setStatus(\"connecting\");\n    let assertion;\n    let authTag;\n    try {\n      this.pubkey = await this.credentials.call(\"get_public_key\");\n      assertion = await this.credentials.call(\"federated_identity\", [this.url]);\n      authTag = await this.credentials.call(\"auth_tag\");\n    } catch (e) {\n      if (this.stopped) return;\n      if (e.code === \"revoked\" || e.code === \"unpaired\") {\n        this.setStatus(\"unpaired\", e.message);\n        return;\n      }\n      this.scheduleRetry(`${e.code ?? \"error\"}: ${e.message}`);\n      return;\n    }\n    if (this.stopped) return;\n\n    const headers = assertion ? { \"Nostr-Federated-Identity\": `Bearer ${assertion}` } : {};\n    let ws;\n    try {\n      ws = new WebSocket(this.url, { headers });\n    } catch (e) {\n      this.scheduleRetry(`WebSocket init failed: ${e.message}`);\n      return;\n    }\n    this.ws = ws;\n    ws.addEventListener(\"open\", () => {\n      if (this.ws !== ws) return;\n      this.setStatus(\"authenticating\");\n    });\n    ws.addEventListener(\"error\", () => {\n      // Close handler schedules retry.\n    });\n    ws.addEventListener(\"close\", (ev) => {\n      if (this.ws !== ws) return;\n      this.ws = null;\n      this.failPending(\"closed\");\n      this.scheduleRetry(`Socket closed ${ev.code ?? \"\"} ${ev.reason ?? \"\"}`.trim());\n    });\n    ws.addEventListener(\"message\", (ev) => {\n      if (this.ws !== ws) return;\n      let msg;\n      try {\n        msg = JSON.parse(typeof ev.data === \"string\" ? ev.data : Buffer.from(ev.data).toString(\"utf8\"));\n      } catch {\n        return;\n      }\n      void this.onMessage(msg, authTag).catch((e) => {\n        this.setStatus(\"error\", e.message);\n      });\n    });\n  }\n\n  send(msg) {\n    if (this.ws && this.ws.readyState === WebSocket.OPEN) {\n      this.ws.send(JSON.stringify(msg));\n    }\n  }\n\n  async onMessage(msg, authTag) {\n    const [type] = msg;\n    if (type === \"AUTH\") {\n      const tags = [\n        [\"relay\", this.url],\n        [\"challenge\", msg[1]],\n      ];\n      if (authTag) tags.push(JSON.parse(authTag));\n      const signed = JSON.parse(\n        await this.credentials.call(\"sign_event\", [\n          JSON.stringify({ kind: 22242, tags, content: \"\", created_at: nowSec() }),\n        ]),\n      );\n      this.authId = signed.id;\n      this.send([\"AUTH\", signed]);\n    } else if (type === \"OK\") {\n      if (msg[1] !== this.authId) return;\n      if (!msg[2]) {\n        this.setStatus(\"error\", `Relay refused sign-in: ${msg[3] ?? \"\"}`);\n        return;\n      }\n      this.backoff = 1000;\n      this.setStatus(\"live\");\n      void this.afterAuth();\n    } else if (type === \"EVENT\") {\n      this.subs.get(msg[1])?.onEvent?.(msg[2]);\n    } else if (type === \"EOSE\") {\n      this.subs.get(msg[1])?.onEose?.();\n    } else if (type === \"CLOSED\") {\n      const s = this.subs.get(msg[1]);\n      this.subs.delete(msg[1]);\n      s?.onClosed?.(msg[2] ?? \"\");\n    }\n  }\n\n  subscribe(prefix, filters, handlers) {\n    const id = `${prefix}-${++this.seq}`;\n    this.subs.set(id, handlers);\n    this.send([\"REQ\", id, ...filters]);\n    return id;\n  }\n\n  unsubscribe(id) {\n    if (this.subs.delete(id)) this.send([\"CLOSE\", id]);\n  }\n\n  async query(filter, { max = PAGE, timeoutMs = 25_000, queryId = null } = {}) {\n    if (this.status !== \"live\") throw new Error(`Firehose not live (${this.status})`);\n    const out = new Map();\n    let until = filter.until;\n    const reqLimit = filter.limit ?? PAGE;\n    const pageSize = Math.min(PAGE, Math.max(1, reqLimit));\n    const hardMax = Math.max(1, max);\n    let cancelledReason = null;\n    let cancelCurrentPage = null;\n\n    if (queryId) {\n      this.activeQueries.set(queryId, {\n        cancel: (reason = \"Aborted\") => {\n          cancelledReason = reason;\n          if (cancelCurrentPage) cancelCurrentPage(reason);\n        },\n      });\n    }\n\n    try {\n      while (out.size < hardMax) {\n        if (cancelledReason) throw new Error(cancelledReason);\n        const remaining = hardMax - out.size;\n        const pageFilter = { ...filter, limit: Math.min(pageSize, remaining) };\n        if (until !== undefined) pageFilter.until = until;\n        const got = await new Promise((resolve, reject) => {\n          const events = [];\n          let settled = false;\n          const finish = (fn, val) => {\n            if (settled) return;\n            settled = true;\n            clearTimeout(timer);\n            cancelCurrentPage = null;\n            fn(val);\n          };\n          const timer = setTimeout(() => {\n            this.unsubscribe(id);\n            finish(reject, new Error(\"Firehose query timed out\"));\n          }, timeoutMs);\n          const id = this.subscribe(\"q\", [pageFilter], {\n            onEvent: (e) => events.push(trimEventForIpc(e)),\n            onEose: () => {\n              this.unsubscribe(id);\n              finish(resolve, events);\n            },\n            onClosed: (reason) => {\n              finish(reason ? reject : resolve, reason ? new Error(reason) : events);\n            },\n          });\n          cancelCurrentPage = (reason) => {\n            this.unsubscribe(id);\n            finish(reject, new Error(reason));\n          };\n        });\n\n        let oldest = Infinity;\n        let fresh = 0;\n        for (const e of got) {\n          if (e.created_at < oldest) oldest = e.created_at;\n          if (!out.has(e.id)) {\n            out.set(e.id, e);\n            fresh++;\n          }\n        }\n        if (got.length < pageFilter.limit || fresh === 0 || !Number.isFinite(oldest) || out.size >= hardMax) break;\n        until = oldest === until ? oldest - 1 : oldest;\n        if (filter.since !== undefined && until < filter.since) break;\n      }\n      return [...out.values()].sort((a, b) => b.created_at - a.created_at);\n    } finally {\n      cancelCurrentPage = null;\n      if (queryId) this.activeQueries.delete(queryId);\n    }\n  }\n\n  async afterAuth() {\n    const seeded = this.loadCachedDirectory();\n    if (seeded && this.channels.size > 0) {\n      // Subscribe immediately from local channel cache (<100ms), then refresh incrementally.\n      this.goLive();\n      this.setStatus(\"live\");\n      try {\n        await this.loadDirectory(Math.max(0, this.channelsLastSync - 60));\n      } catch {}\n      if (this.status === \"live\") this.setStatus(\"live\");\n      return;\n    }\n    try {\n      await this.loadDirectory(0);\n    } catch {}\n    if (this.status !== \"live\") return;\n    this.goLive();\n    this.setStatus(\"live\");\n  }\n\n  loadCachedDirectory() {\n    const scopeKey = this.directoryScopeKey();\n    if (!scopeKey || !fs.existsSync(CHANNELS_CACHE_PATH)) return false;\n    try {\n      const raw = JSON.parse(fs.readFileSync(CHANNELS_CACHE_PATH, \"utf8\"));\n      const entry = raw?.byScope?.[scopeKey];\n      if (!entry || !Array.isArray(entry.channels) || !entry.channels.length) return false;\n      for (const id of entry.channels) {\n        if (typeof id === \"string\" && id) this.channels.add(id);\n      }\n      this.channelsLastSync = typeof entry.syncedAt === \"number\" ? entry.syncedAt : 0;\n      return true;\n    } catch {\n      return false;\n    }\n  }\n\n  saveCachedDirectory() {\n    const scopeKey = this.directoryScopeKey();\n    if (!scopeKey || !this.channels.size) return;\n    try {\n      let existing = { byScope: {} };\n      if (fs.existsSync(CHANNELS_CACHE_PATH)) {\n        try {\n          const parsed = JSON.parse(fs.readFileSync(CHANNELS_CACHE_PATH, \"utf8\"));\n          if (parsed && typeof parsed === \"object\" && parsed.byScope && typeof parsed.byScope === \"object\") {\n            existing = { byScope: parsed.byScope };\n          }\n        } catch {}\n      }\n      existing.byScope[scopeKey] = {\n        syncedAt: this.channelsLastSync || nowSec(),\n        channels: [...this.channels],\n      };\n      fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });\n      fs.writeFileSync(CHANNELS_CACHE_PATH, JSON.stringify(existing), { mode: 0o600 });\n    } catch {}\n  }\n\n  clearDirectoryCache() {\n    this.channelsLastSync = 0;\n    try {\n      fs.rmSync(CHANNELS_CACHE_PATH, { force: true });\n    } catch {}\n  }\n\n  ingestChannel(ev) {\n    const d = ev.tags.find((t) => t[0] === \"d\")?.[1];\n    if (!d || this.channels.has(d)) return false;\n    this.channels.add(d);\n    return true;\n  }\n\n  async loadDirectory(sinceSec = 0) {\n    let until;\n    let maxCreated = this.channelsLastSync;\n    const newlyAdded = [];\n    for (let page = 0; page < 50; page++) {\n      if (this.status !== \"live\") return;\n      const filter = { kinds: [39000], limit: PAGE };\n      if (sinceSec > 0) filter.since = sinceSec;\n      if (until !== undefined) filter.until = until;\n      let evs = await this.query(filter, { max: PAGE, timeoutMs: 20_000 });\n      for (let retry = 0; page === 0 && sinceSec === 0 && evs.length === 0 && retry < 2; retry++) {\n        evs = await this.query({ kinds: [39000], limit: PAGE }, { max: PAGE, timeoutMs: 12_000 });\n      }\n      for (const e of evs) {\n        if (e.created_at > maxCreated) maxCreated = e.created_at;\n        if (this.ingestChannel(e)) {\n          const d = e.tags.find((t) => t[0] === \"d\")?.[1];\n          if (d) newlyAdded.push(d);\n        }\n      }\n      if (evs.length < PAGE) break;\n      const oldest = Math.min(...evs.map((e) => e.created_at));\n      until = oldest === until ? oldest - 1 : oldest;\n    }\n    this.channelsLastSync = Math.max(maxCreated, nowSec());\n    this.saveCachedDirectory();\n    if (sinceSec > 0 && newlyAdded.length > 0 && this.status === \"live\") {\n      const onEvent = (e) => this.onLive(e);\n      const since = nowSec();\n      for (let i = 0; i < newlyAdded.length; i += H_PER_SUB) {\n        this.subscribe(\"live-ch\", [{ kinds: LIVE_CHANNEL_KINDS, \"#h\": newlyAdded.slice(i, i + H_PER_SUB), since }], { onEvent });\n      }\n    }\n  }\n\n  goLive() {\n    const since = nowSec();\n    const ids = [...this.channels];\n    const onEvent = (e) => this.onLive(e);\n    for (let i = 0; i < ids.length; i += H_PER_SUB) {\n      this.subscribe(\"live-ch\", [{ kinds: LIVE_CHANNEL_KINDS, \"#h\": ids.slice(i, i + H_PER_SUB), since }], { onEvent });\n    }\n    this.subscribe(\"live-global\", [{ kinds: LIVE_GLOBAL_KINDS, since }], { onEvent });\n    if (this.pubkey) {\n      // Kindless #p=[self] subscription with limit: 0 (no historical pull, no `since` cutoff)\n      // catches every live P-gated event addressed to you — including NIP-59 kind:1059 gift wraps\n      // whose created_at timestamps are intentionally fuzzed in the past, plus observer frames\n      // (24200), turn metrics (44200), membership notices (44100/44101), DM visibility (30622),\n      // agent engrams (30174), and any future #p-addressed kind.\n      this.subscribe(\"live-me-p\", [{ \"#p\": [this.pubkey], limit: 0 }], { onEvent });\n      // Author-only & private self-authored kinds (reminders, push leases, private agents, engrams).\n      this.subscribe(\"live-me-author\", [{ kinds: LIVE_AUTHOR_ONLY_KINDS, authors: [this.pubkey], limit: 0 }], { onEvent });\n    }\n  }\n\n  onLive(e) {\n    if (this.seen.has(e.id)) return;\n    this.seen.add(e.id);\n    if (this.seen.size > 50_000) {\n      const oldest = this.seen.values().next().value;\n      if (oldest !== undefined) this.seen.delete(oldest);\n    }\n    if (e.kind === 39000 && this.ingestChannel(e)) {\n      const d = e.tags.find((t) => t[0] === \"d\")?.[1];\n      if (d) {\n        this.subscribe(\"live-ch\", [{ kinds: LIVE_CHANNEL_KINDS, \"#h\": [d], since: nowSec() }], {\n          onEvent: (ev) => this.onLive(ev),\n        });\n      }\n    }\n    this.liveQueue.push(trimEventForIpc(e));\n    if (this.liveQueue.length >= 200) {\n      this.flushLive();\n    } else if (!this.flushTimer) {\n      this.flushTimer = setTimeout(() => this.flushLive(), 60);\n    }\n  }\n\n  flushLive() {\n    if (this.flushTimer) {\n      clearTimeout(this.flushTimer);\n      this.flushTimer = null;\n    }\n    if (!this.liveQueue.length) return;\n    const batch = this.liveQueue.splice(0, this.liveQueue.length);\n    emit({ type: \"events\", events: batch });\n  }\n}\n\nconst firehose = new Firehose();\n\nonCommand(async (msg) => {\n  if (!msg || typeof msg !== \"object\") return;\n  if (msg.cmd === \"start\") {\n    await firehose.start(msg.relay, msg.viewer);\n  } else if (msg.cmd === \"pair\") {\n    await firehose.pair(msg.relay);\n  } else if (msg.cmd === \"unpair\") {\n    firehose.unpair();\n  } else if (msg.cmd === \"clearCache\") {\n    firehose.clearDirectoryCache();\n    emit({ type: \"cacheCleared\" });\n  } else if (msg.cmd === \"cancelQuery\" && typeof msg.id === \"string\") {\n    firehose.cancelQuery(msg.id);\n  } else if (msg.cmd === \"query\") {\n    const id = msg.id;\n    try {\n      const events = await firehose.query(msg.filter || {}, {\n        max: msg.max,\n        timeoutMs: msg.timeoutMs,\n        queryId: id,\n      });\n      emit({ type: \"queryResult\", id, events });\n    } catch (e) {\n      emit({ type: \"queryError\", id, error: e instanceof Error ? e.message : String(e) });\n    }\n  }\n});\n\n// Wait for the host to send `{ cmd: \"start\", relay }` with the active community's relay URL.\n";
// src/firehose-client.ts
var FIREHOSE_READY_MIN_EVENTS = 25;
var INITIAL_STATE = {
	available: false,
	status: "unavailable",
	channels: 0,
	pubkey: null,
	error: null,
	paired: false,
	firstEventAt: null,
	readyAt: null
};
var state = INITIAL_STATE;
var firehoseLiveEvents = 0;
var firehosePresenceSeen = false;
var stateListeners$1 = /* @__PURE__ */ new Set();
var proc = null;
var activeHost = void 0;
var activeOnEvents = null;
var relayUrlGetter = null;
var viewerGetter = null;
var lastSentScope = null;
var activeRunId = 0;
var spawnPromise = null;
var querySeq = 0;
var cacheClearedWaiters = /* @__PURE__ */ new Set();
var pendingQueries = /* @__PURE__ */ new Map();
function setState(patch) {
	const next = {
		...state,
		...patch
	};
	if (next.available === state.available && next.status === state.status && next.channels === state.channels && next.pubkey === state.pubkey && next.error === state.error && next.paired === state.paired && next.firstEventAt === state.firstEventAt && next.readyAt === state.readyAt) return;
	state = next;
	stateListeners$1.forEach((cb) => {
		try {
			cb();
		} catch {}
	});
}
function getFirehoseState() {
	return state;
}
function isFirehoseLive() {
	return state.status === "live" && proc !== null;
}
function subscribeFirehoseState(cb) {
	stateListeners$1.add(cb);
	return () => {
		stateListeners$1.delete(cb);
	};
}
function useFirehoseState() {
	const [s, setS] = React.useState(() => getFirehoseState());
	React.useEffect(() => {
		setS(getFirehoseState());
		return subscribeFirehoseState(() => setS(getFirehoseState()));
	}, []);
	return s;
}
function toBase64Utf8(str) {
	const bytes = new TextEncoder().encode(str);
	let binary = "";
	const chunk = 32768;
	for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
	return btoa(binary);
}
function rejectAllPending(reason) {
	for (const [, p] of pendingQueries) {
		clearTimeout(p.timer);
		p.reject(new Error(reason));
	}
	pendingQueries.clear();
}
function sendCmd(obj) {
	if (!proc) return Promise.reject(/* @__PURE__ */ new Error("Firehose process is not running"));
	return proc.write(`${JSON.stringify(obj)}\n`);
}
function setFirehoseRelay(relayUrl, viewerPubkey) {
	if (!proc || !relayUrl) return;
	const viewer = viewerPubkey ?? viewerGetter?.() ?? null;
	const scopeKey = `${relayUrl}::${viewer ?? ""}`;
	if (scopeKey === lastSentScope) return;
	lastSentScope = scopeKey;
	sendCmd(viewer ? {
		cmd: "start",
		relay: relayUrl,
		viewer
	} : {
		cmd: "start",
		relay: relayUrl
	}).catch(() => {});
}
async function pairFirehose(relayUrl) {
	if (!proc) {
		if (!activeHost?.spawn || !activeOnEvents) return;
		if (!await spawnFirehoseProcess(activeRunId, { sendInitialStart: false })) return;
	}
	const target = relayUrl ?? relayUrlGetter?.() ?? void 0;
	setState({
		status: "pairing",
		error: null
	});
	await sendCmd(target ? {
		cmd: "pair",
		relay: target
	} : { cmd: "pair" });
}
async function unpairFirehose() {
	if (!proc) return;
	await sendCmd({ cmd: "unpair" });
}
async function clearFirehoseCache$1(hostOverride) {
	if (proc) {
		await new Promise((resolve) => {
			let done = false;
			const finish = () => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				cacheClearedWaiters.delete(finish);
				resolve();
			};
			const timer = setTimeout(finish, 3e3);
			cacheClearedWaiters.add(finish);
			sendCmd({ cmd: "clearCache" }).catch(finish);
		});
		return;
	}
	const host = hostOverride ?? activeHost;
	if (!host?.spawn) return;
	const b64 = toBase64Utf8(firehose_worker_default);
	let handle = null;
	try {
		await new Promise((resolve) => {
			let finished = false;
			let buf = "";
			const finish = () => {
				if (finished) return;
				finished = true;
				clearTimeout(timer);
				resolve();
			};
			const timer = setTimeout(finish, 3e3);
			host.spawn("firehose", { onStdout(chunk) {
				if (finished || !chunk) return;
				buf += chunk;
				const nl = buf.lastIndexOf("\n");
				if (nl === -1) return;
				const lines = buf.slice(0, nl).split("\n");
				buf = buf.slice(nl + 1);
				for (const line of lines) {
					if (!line.trim()) continue;
					try {
						if (JSON.parse(line).type === "cacheCleared") {
							finish();
							return;
						}
					} catch {}
				}
			} }).then(async (h) => {
				handle = h;
				if (finished) {
					await h.kill().catch(() => {});
					return;
				}
				await h.write(`${b64}\n`);
				await h.write(`${JSON.stringify({ cmd: "clearCache" })}\n`);
			}).catch(finish);
		});
	} finally {
		if (handle) await handle.kill().catch(() => {});
	}
}
function firehoseQuery(filter, opts) {
	if (!isFirehoseLive() || !proc) return Promise.reject(/* @__PURE__ */ new Error("Firehose is not live"));
	const id = `fh-${++querySeq}`;
	const timeoutMs = opts?.timeoutMs ?? 25e3;
	const effectiveMax = opts?.max ?? filter.limit ?? 1e3;
	const pageSize = Math.max(1, Math.min(1e3, filter.limit ?? 1e3));
	const estPages = Math.max(1, Math.ceil(effectiveMax / pageSize));
	const ipcTimeoutMs = Math.min(12e4, timeoutMs * Math.min(4, estPages) + 4e3);
	return new Promise((resolve, reject) => {
		const onAbort = () => {
			const entry = pendingQueries.get(id);
			if (!entry) return;
			clearTimeout(entry.timer);
			pendingQueries.delete(id);
			sendCmd({
				cmd: "cancelQuery",
				id
			}).catch(() => {});
			reject(/* @__PURE__ */ new Error("Aborted"));
		};
		if (opts?.signal?.aborted) {
			reject(/* @__PURE__ */ new Error("Aborted"));
			return;
		}
		opts?.signal?.addEventListener("abort", onAbort, { once: true });
		const timer = setTimeout(() => {
			opts?.signal?.removeEventListener("abort", onAbort);
			pendingQueries.delete(id);
			sendCmd({
				cmd: "cancelQuery",
				id
			}).catch(() => {});
			reject(/* @__PURE__ */ new Error("Firehose query timed out"));
		}, ipcTimeoutMs);
		pendingQueries.set(id, {
			resolve: (events) => {
				opts?.signal?.removeEventListener("abort", onAbort);
				resolve(events);
			},
			reject: (err) => {
				opts?.signal?.removeEventListener("abort", onAbort);
				reject(err);
			},
			timer
		});
		sendCmd({
			cmd: "query",
			id,
			filter,
			max: effectiveMax,
			timeoutMs
		}).catch((err) => {
			const entry = pendingQueries.get(id);
			if (!entry) return;
			clearTimeout(entry.timer);
			pendingQueries.delete(id);
			opts?.signal?.removeEventListener("abort", onAbort);
			reject(err instanceof Error ? err : new Error(String(err)));
		});
	});
}
function spawnFirehoseProcess(runId, opts) {
	if (proc) return Promise.resolve(proc);
	if (spawnPromise) return spawnPromise;
	const host = activeHost;
	const onEvents = activeOnEvents;
	if (!host?.spawn || !onEvents) return Promise.resolve(null);
	const bufChunks = [];
	let stderrTail = "";
	const handleLine = (line) => {
		if (runId !== activeRunId || !line.trim()) return;
		let msg;
		try {
			msg = JSON.parse(line);
		} catch {
			return;
		}
		if (msg.type === "status") {
			const nextStatus = msg.status ?? "offline";
			if (nextStatus !== "live") {
				firehoseLiveEvents = 0;
				firehosePresenceSeen = false;
			}
			setState({
				available: true,
				status: nextStatus,
				channels: typeof msg.channels === "number" ? msg.channels : state.channels,
				pubkey: typeof msg.pubkey === "string" ? msg.pubkey : state.pubkey,
				error: typeof msg.error === "string" ? msg.error : null,
				paired: Boolean(msg.paired),
				firstEventAt: nextStatus === "live" ? state.firstEventAt : null,
				readyAt: nextStatus === "live" ? state.readyAt : null
			});
		} else if (msg.type === "events" && Array.isArray(msg.events)) {
			const evs = msg.events;
			if (evs.length > 0 && state.status === "live") {
				const now = Date.now();
				firehoseLiveEvents += evs.length;
				if (!firehosePresenceSeen && evs.some((e) => e.kind === 20001)) firehosePresenceSeen = true;
				const patch = {};
				if (state.firstEventAt === null) patch.firstEventAt = now;
				if (state.readyAt === null && firehosePresenceSeen && firehoseLiveEvents >= FIREHOSE_READY_MIN_EVENTS) patch.readyAt = now;
				if (patch.firstEventAt !== void 0 || patch.readyAt !== void 0) setState(patch);
			}
			onEvents(evs);
		} else if (msg.type === "cacheCleared") for (const cb of [...cacheClearedWaiters]) cb();
		else if (msg.type === "queryResult" && typeof msg.id === "string") {
			const p = pendingQueries.get(msg.id);
			if (p) {
				clearTimeout(p.timer);
				pendingQueries.delete(msg.id);
				p.resolve(Array.isArray(msg.events) ? msg.events : []);
			}
		} else if (msg.type === "queryError" && typeof msg.id === "string") {
			const p = pendingQueries.get(msg.id);
			if (p) {
				clearTimeout(p.timer);
				pendingQueries.delete(msg.id);
				p.reject(new Error(typeof msg.error === "string" ? msg.error : "Firehose query failed"));
			}
		}
	};
	firehoseLiveEvents = 0;
	firehosePresenceSeen = false;
	setState({
		available: true,
		status: "starting",
		error: null,
		firstEventAt: null,
		readyAt: null
	});
	const b64 = toBase64Utf8(firehose_worker_default);
	const promise = host.spawn("firehose", {
		onStdout(chunk) {
			if (runId !== activeRunId || !chunk) return;
			const nl = chunk.lastIndexOf("\n");
			if (nl === -1) {
				bufChunks.push(chunk);
				return;
			}
			const head = bufChunks.length > 0 ? bufChunks.join("") + chunk.slice(0, nl) : chunk.slice(0, nl);
			bufChunks.length = 0;
			const tail = chunk.slice(nl + 1);
			if (tail) bufChunks.push(tail);
			for (const line of head.split("\n")) if (line) handleLine(line);
		},
		onStderr(chunk) {
			if (runId !== activeRunId) return;
			stderrTail = (stderrTail + chunk).slice(-1024);
		}
	}).then(async (handle) => {
		if (runId !== activeRunId) {
			await handle.kill().catch(() => {});
			return null;
		}
		proc = handle;
		await handle.write(`${b64}\n`);
		if (runId !== activeRunId) {
			if (proc === handle) proc = null;
			await handle.kill().catch(() => {});
			return null;
		}
		if (opts.sendInitialStart) {
			const initialRelay = relayUrlGetter?.() ?? null;
			const initialViewer = viewerGetter?.() ?? null;
			lastSentScope = initialRelay ? `${initialRelay}::${initialViewer ?? ""}` : null;
			const cmd = { cmd: "start" };
			if (initialRelay) cmd.relay = initialRelay;
			if (initialViewer) cmd.viewer = initialViewer;
			await sendCmd(cmd);
		}
		handle.exited.then((code) => {
			if (proc === handle) proc = null;
			rejectAllPending("Relay observer exited");
			for (const cb of [...cacheClearedWaiters]) cb();
			if (runId === activeRunId) {
				firehoseLiveEvents = 0;
				firehosePresenceSeen = false;
				setState({
					available: true,
					status: "error",
					error: stderrTail.trim() || `Relay observer exited (${code ?? "signal"}).`,
					firstEventAt: null,
					readyAt: null
				});
			}
		});
		return handle;
	}).catch((err) => {
		if (runId !== activeRunId) return null;
		const msg = err instanceof Error ? err.message : String(err);
		firehoseLiveEvents = 0;
		firehosePresenceSeen = false;
		setState({
			available: false,
			status: "unavailable",
			error: msg,
			firstEventAt: null,
			readyAt: null
		});
		return null;
	}).finally(() => {
		if (spawnPromise === promise) spawnPromise = null;
	});
	spawnPromise = promise;
	return promise;
}
function startFirehose(host, onEvents, getRelayUrl, getViewerPubkey) {
	const runId = ++activeRunId;
	activeHost = host;
	activeOnEvents = onEvents;
	relayUrlGetter = getRelayUrl ?? null;
	viewerGetter = getViewerPubkey ?? null;
	lastSentScope = null;
	if (!host?.spawn) {
		firehoseLiveEvents = 0;
		firehosePresenceSeen = false;
		setState({
			available: false,
			status: "unavailable",
			channels: 0,
			pubkey: null,
			error: null,
			paired: false,
			firstEventAt: null,
			readyAt: null
		});
		return () => {
			if (activeRunId === runId) {
				activeRunId++;
				activeHost = void 0;
				activeOnEvents = null;
				relayUrlGetter = null;
				viewerGetter = null;
				lastSentScope = null;
			}
		};
	}
	spawnFirehoseProcess(runId, { sendInitialStart: true });
	return () => {
		if (activeRunId === runId) activeRunId++;
		activeHost = void 0;
		activeOnEvents = null;
		relayUrlGetter = null;
		viewerGetter = null;
		lastSentScope = null;
		firehoseLiveEvents = 0;
		firehosePresenceSeen = false;
		rejectAllPending("Firehose stopped");
		for (const cb of [...cacheClearedWaiters]) cb();
		const active = proc;
		proc = null;
		if (active) active.kill().catch(() => {});
		setState(INITIAL_STATE);
	};
}
// src/relay-bridge.ts
function clearFirehoseCache() {
	return clearFirehoseCache$1(hostRef);
}
var tag$1 = (e, name) => e.tags.find((t) => t[0] === name)?.[1];
var channelOf = (e) => tag$1(e, "h");
var isAgentEvent = (e) => e.tags.some((t) => t[0] === "auth");
var ownerOf = (e) => tag$1(e, "auth") || null;
var liveListeners = /* @__PURE__ */ new Set();
var stateListeners = /* @__PURE__ */ new Set();
var scopeChangeListeners = /* @__PURE__ */ new Set();
function subscribeScopeChange(cb) {
	scopeChangeListeners.add(cb);
	return () => {
		scopeChangeListeners.delete(cb);
	};
}
function notifyScopeChange() {
	resetLiveDedup();
	scopeChangeListeners.forEach((cb) => {
		try {
			cb();
		} catch {}
	});
}
var relayRef = null;
var hostRef = void 0;
var navRef = null;
var currentState = {
	status: "offline",
	pubkey: null
};
var bridgeController = null;
var activeBridgeStop = null;
var DEDUP_CAP = 16384;
var seenEventIds = /* @__PURE__ */ new Set();
var seenEventOrder = [];
function resetLiveDedup() {
	seenEventIds.clear();
	seenEventOrder.length = 0;
}
function mapStatus(snap) {
	if (snap.status === "ready") return "live";
	if (snap.status === "connecting") return "connecting";
	if (snap.status === "error") return "error";
	return "offline";
}
function updateState(snap) {
	const next = snap ? {
		status: mapStatus(snap),
		pubkey: snap.viewer ?? snap.session.viewer ?? null
	} : {
		status: "offline",
		pubkey: null
	};
	if (next.status === currentState.status && next.pubkey === currentState.pubkey) return;
	currentState = next;
	stateListeners.forEach((cb) => cb());
}
function emitLiveEvents(events) {
	if (!events.length) return;
	const fresh = [];
	for (const e of events) {
		if (e.kind !== 20001 && e.id) {
			if (seenEventIds.has(e.id)) continue;
			seenEventIds.add(e.id);
			seenEventOrder.push(e.id);
			if (seenEventOrder.length > DEDUP_CAP) {
				const oldest = seenEventOrder.shift();
				if (oldest) seenEventIds.delete(oldest);
			}
		}
		fresh.push(e);
	}
	if (!fresh.length) return;
	liveListeners.forEach((cb) => {
		try {
			cb(fresh);
		} catch {}
	});
}
/**
* Bind Buzz host services without starting any background streams or processes.
* Observation starts only when activateRelayBridge() is called (e.g. user clicks
* "Start observing" or opens a visualization).
*/
function configureRelayBridge(relay, host, navigation) {
	deactivateRelayBridge();
	relayRef = relay;
	hostRef = host;
	navRef = navigation ?? null;
	let lastScopeKey = extractCommunityScopeKey(relay.snapshot());
	let lastSession = relay.snapshot()?.session ?? null;
	updateState(relay.snapshot());
	const stopRelayStateOnly = relay.subscribe(() => {
		const snap = relay.snapshot();
		updateState(snap);
		const nextScopeKey = extractCommunityScopeKey(snap);
		const nextSession = snap?.session ?? null;
		const scopeChanged = Boolean(lastScopeKey && nextScopeKey && nextScopeKey !== lastScopeKey);
		const sessionChanged = Boolean(lastSession && nextSession && nextSession !== lastSession);
		if (nextScopeKey) lastScopeKey = nextScopeKey;
		if (nextSession) lastSession = nextSession;
		if (scopeChanged || sessionChanged) notifyScopeChange();
	});
	return () => {
		deactivateRelayBridge();
		stopRelayStateOnly();
		if (relayRef === relay) {
			relayRef = null;
			hostRef = void 0;
			navRef = null;
		}
		resetLiveDedup();
		updateState(null);
	};
}
function isRelayBridgeActive() {
	return activeBridgeStop !== null;
}
function activateRelayBridge() {
	if (activeBridgeStop) return true;
	if (!relayRef) return false;
	activeBridgeStop = startActiveBridge(relayRef, hostRef);
	return true;
}
function deactivateRelayBridge() {
	const stop = activeBridgeStop;
	activeBridgeStop = null;
	stop?.();
}
function startActiveBridge(relay, host) {
	const controller = new AbortController();
	bridgeController = controller;
	let boundSession = null;
	let stopLive = null;
	const sync = () => {
		const snap = relay.snapshot();
		updateState(snap);
		setFirehoseRelay(extractRelayUrl(snap), extractViewerPubkey(snap));
		if (snap.session !== boundSession) {
			stopLive?.();
			stopLive = null;
			boundSession = snap.session;
			if (boundSession?.subscribeLive) stopLive = boundSession.subscribeLive((batch) => {
				if (batch.events.length) emitLiveEvents(batch.events);
			});
		}
	};
	sync();
	const stopRelay = relay.subscribe(sync);
	const stopFirehose = startFirehose(host, emitLiveEvents, getCurrentRelayUrl, getCurrentViewerPubkey);
	return () => {
		controller.abort();
		if (bridgeController === controller) bridgeController = null;
		stopFirehose();
		stopLive?.();
		stopLive = null;
		stopRelay();
	};
}
var SCOPE_WITH_VIEWER_RE = /^(.+):([0-9a-f]{64})$/i;
function parseCommunityScope(scope) {
	if (!scope) return null;
	const trimmed = scope.trim();
	const match = SCOPE_WITH_VIEWER_RE.exec(trimmed);
	if (!match) return null;
	const communityOrigin = match[1].trim();
	const viewer = match[2].toLowerCase();
	if (!/^https?:\/\/\S+$/i.test(communityOrigin) && !/^wss?:\/\/\S+$/i.test(communityOrigin)) return null;
	return {
		communityOrigin,
		viewer
	};
}
function normalizeRelayUrl(origin) {
	const trimmed = origin?.trim();
	if (!trimmed) return null;
	const ws = trimmed.replace(/^http(s?):\/\//i, "ws$1://").replace(/\/+$/, "");
	return /^wss?:\/\/[^/\s]+/i.test(ws) ? ws : null;
}
function extractRelayUrl(snap) {
	if (!snap) return null;
	return normalizeRelayUrl(snap.origin ?? parseCommunityScope(snap.scope)?.communityOrigin ?? snap.scope);
}
function extractViewerPubkey(snap) {
	if (!snap) return null;
	const raw = snap.viewer ?? snap.session?.viewer ?? parseCommunityScope(snap.scope)?.viewer ?? null;
	return raw && HEX64$4.test(raw.toLowerCase()) ? raw.toLowerCase() : null;
}
function extractCommunityScopeKey(snap) {
	const relayUrl = extractRelayUrl(snap);
	if (!relayUrl) return null;
	const viewer = extractViewerPubkey(snap);
	return viewer ? `${relayUrl}::${viewer}` : `${relayUrl}::anon`;
}
function getCurrentRelayUrl() {
	return relayRef ? extractRelayUrl(relayRef.snapshot()) : null;
}
function getCurrentViewerPubkey() {
	return relayRef ? extractViewerPubkey(relayRef.snapshot()) : null;
}
function getCurrentCommunityScopeKey() {
	return relayRef ? extractCommunityScopeKey(relayRef.snapshot()) : null;
}
function canNavigate() {
	if (!navRef || !relayRef) return false;
	const snap = relayRef.snapshot();
	return Boolean(parseCommunityScope(snap.scope));
}
async function navigateToConversation(channelId, opts) {
	if (!navRef || !relayRef || !channelId) return false;
	const scope = parseCommunityScope(relayRef.snapshot().scope);
	if (!scope) return false;
	try {
		return (await navRef.open({
			version: 1,
			kind: "conversation",
			scope,
			channelId,
			...opts?.messageId ? { messageId: opts.messageId } : {},
			...opts?.messageId && opts?.threadRootId && opts.threadRootId !== opts.messageId ? { threadRootId: opts.threadRootId } : {}
		}))?.status === "opened";
	} catch {
		return false;
	}
}
function subscribeLive(cb) {
	liveListeners.add(cb);
	return () => {
		liveListeners.delete(cb);
	};
}
function subscribeRelayState(cb) {
	stateListeners.add(cb);
	return () => {
		stateListeners.delete(cb);
	};
}
function getRelayState() {
	return currentState;
}
function useRelayState() {
	const [state, setState] = React.useState(() => getRelayState());
	React.useEffect(() => {
		setState(getRelayState());
		return subscribeRelayState(() => setState(getRelayState()));
	}, []);
	return state;
}
var HEX64$4 = /^[0-9a-f]{64}$/;
var lastQueryError = null;
function getLastQueryError() {
	return lastQueryError;
}
function knownProfileKeys() {
	const map = relayRef?.snapshot().session.profiles.snapshot();
	if (!map) return [];
	const out = [];
	for (const k of map.keys()) if (HEX64$4.test(k)) out.push(k);
	return out;
}
function peekProfile(pubkey) {
	const session = relayRef?.snapshot().session;
	if (!session) return void 0;
	const owner = session.profiles.owner?.(pubkey);
	const profile = session.profiles.snapshot().get(pubkey);
	if (owner) return {
		bot: true,
		owner
	};
	if (profile) {
		const inferredOwner = profile.ownerPubkey;
		const bot = Boolean(profile.bot || profile.isAgent || inferredOwner);
		return inferredOwner ? {
			bot,
			owner: inferredOwner
		} : { bot };
	}
}
function getProfileSummary(pubkey) {
	const session = relayRef?.snapshot().session;
	const short = pubkey.slice(0, 8);
	if (!session) return {
		pubkey,
		name: short,
		isAgent: false
	};
	const owner = session.profiles.owner?.(pubkey);
	const profile = session.profiles.snapshot().get(pubkey);
	const resolvedOwner = owner || profile?.ownerPubkey;
	const isAgent = Boolean(resolvedOwner || profile?.isAgent || profile?.bot);
	const rawName = profile?.name?.trim() || profile?.username?.trim();
	const name = rawName && (!profile?.nameIsFallback || rawName.length <= 16) ? rawName : short;
	const rawPic = profile?.picture?.trim();
	const picture = rawPic && /^https?:\/\//i.test(rawPic) ? rawPic : void 0;
	return {
		pubkey,
		name,
		username: profile?.username,
		picture,
		isAgent,
		owner: resolvedOwner
	};
}
function ensureProfiles(pubkeys) {
	const session = relayRef?.snapshot().session;
	if (!session?.profiles?.ensure) return;
	const map = session.profiles.snapshot();
	const missing = [...new Set(pubkeys)].filter((k) => HEX64$4.test(k) && !map.has(k));
	if (!missing.length) return;
	session.profiles.ensure(missing).catch(() => {});
}
function subscribeProfiles(cb) {
	const session = relayRef?.snapshot().session;
	if (!session?.profiles?.subscribe) return () => {};
	return session.profiles.subscribe(cb);
}
function listChannels() {
	const channelsApi = (relayRef?.snapshot().session)?.channels;
	if (!channelsApi?.list) return [];
	const list = channelsApi.list();
	if (list.status === "idle") try {
		channelsApi.ensureList?.();
	} catch {}
	return [...list.channels].filter((c) => !c.archived && !c.hidden).sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)).map((c) => ({
		id: c.id,
		name: c.name || c.id.slice(0, 8),
		channelType: c.channelType,
		lastActivityAt: c.lastActivityAt
	}));
}
function getChannelName(channelId) {
	const channelsApi = (relayRef?.snapshot().session)?.channels;
	if (!channelsApi) return void 0;
	const direct = channelsApi.get?.(channelId);
	if (direct?.name) return direct.name;
	return (channelsApi.list?.().channels.find((c) => c.id === channelId))?.name;
}
function getChannelMeta(channelId) {
	const channelsApi = (relayRef?.snapshot().session)?.channels;
	if (!channelsApi) return void 0;
	const raw = channelsApi.get?.(channelId) ?? channelsApi.list?.().channels.find((c) => c.id === channelId);
	if (!raw) return void 0;
	const memberCount = raw.members?.length ?? raw.participants?.length;
	const visibility = raw.visibility ?? (raw.private ? "private" : void 0);
	return {
		id: raw.id,
		name: raw.name || raw.id.slice(0, 8),
		channelType: raw.channelType,
		visibility,
		description: raw.description,
		memberCount,
		archived: raw.archived,
		huddle: raw.huddle,
		ttlSeconds: raw.ttlSeconds,
		labels: raw.labels
	};
}
function subscribeChannels(cb) {
	const session = relayRef?.snapshot().session;
	if (!session?.channels?.subscribeList) return () => {};
	return session.channels.subscribeList(cb);
}
function getTypingSnapshot() {
	const session = relayRef?.snapshot().session;
	if (!session?.typing?.snapshot) return [];
	return session.typing.snapshot();
}
function subscribeTyping(cb) {
	const session = relayRef?.snapshot().session;
	if (!session?.typing?.subscribe) return () => {};
	return session.typing.subscribe(cb);
}
var FIREHOSE_READ_LIMIT = 1e3;
async function queryEvents(filter, opts) {
	const signals = [];
	if (bridgeController) signals.push(bridgeController.signal);
	if (opts?.signal) signals.push(opts.signal);
	if (opts?.timeoutMs) signals.push(AbortSignal.timeout(opts.timeoutMs));
	const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
	if (isFirehoseLive() && !filter.kinds?.includes(20001)) try {
		const fhLimit = Math.min(FIREHOSE_READ_LIMIT, Math.max(1, filter.limit ?? 1e3));
		const fhMax = opts?.max !== void 0 ? Math.max(fhLimit, opts.max) : fhLimit;
		const events = await firehoseQuery({
			...filter,
			limit: fhLimit
		}, {
			max: fhMax,
			timeoutMs: opts?.timeoutMs ?? 25e3,
			signal
		});
		lastQueryError = null;
		return events;
	} catch (err) {
		if (signal?.aborted) throw err;
	}
	const snap = relayRef?.snapshot();
	if (!snap || snap.status !== "ready") throw new Error("Relay is not ready");
	const normalized = {
		...filter,
		limit: Math.min(500, Math.max(1, filter.limit ?? 500))
	};
	const readOpts = signal ? { signal } : {};
	if (snap.session.snapshotRead) try {
		const events = await snap.session.snapshotRead([normalized], readOpts);
		lastQueryError = null;
		return events;
	} catch (err) {
		if (signal?.aborted) throw err;
		const msg = err instanceof Error ? err.message : String(err);
		lastQueryError = msg;
		console.warn("[buzz-vizz] snapshotRead failed:", msg, normalized);
		if (!snap.session.readRemote) throw err;
		try {
			const events = await snap.session.readRemote([normalized], readOpts);
			lastQueryError = null;
			return events;
		} catch (err2) {
			lastQueryError = err2 instanceof Error ? err2.message : String(err2);
			throw err2;
		}
	}
	if (!snap.session.readRemote) throw new Error("Relay reader is not available");
	try {
		const events = await snap.session.readRemote([normalized], readOpts);
		lastQueryError = null;
		return events;
	} catch (err) {
		lastQueryError = err instanceof Error ? err.message : String(err);
		throw err;
	}
}
/**
* Page a finite query backwards with `until`. Uses the Firehose WebSocket directly when live
* (1,000 events/page in a single worker round-trip), otherwise pages ctx.relay at 500/page.
*/
async function queryEventsPaged(filter, opts) {
	const maxEvents = opts?.maxEvents ?? 2e4;
	if (isFirehoseLive()) try {
		return [...await firehoseQuery({
			...filter,
			limit: Math.min(FIREHOSE_READ_LIMIT, maxEvents)
		}, {
			max: maxEvents,
			timeoutMs: opts?.timeoutMs ?? 6e4,
			signal: opts?.signal
		})];
	} catch (err) {
		if (opts?.signal?.aborted || bridgeController?.signal.aborted) throw err;
	}
	const pageSize = Math.min(500, Math.max(1, filter.limit ?? 500));
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	let until = filter.until;
	while (out.length < maxEvents) {
		const req = {
			...filter,
			limit: Math.min(pageSize, maxEvents - out.length)
		};
		if (until !== void 0) req.until = until;
		const got = await queryEvents(req, opts);
		if (!got.length) break;
		let oldest = 1e400;
		let fresh = 0;
		for (const e of got) {
			if (e.created_at < oldest) oldest = e.created_at;
			if (seen.has(e.id)) continue;
			seen.add(e.id);
			out.push(e);
			fresh++;
		}
		if (got.length < (req.limit ?? pageSize) || fresh === 0 || !Number.isFinite(oldest)) break;
		until = oldest === until ? oldest - 1 : oldest;
		if (filter.since !== void 0 && until < filter.since) break;
	}
	return out;
}
/**
* Fetch presence heartbeats (kind 20001) in batches of 256 authors (Buzz's HTTP presence
* admission cap) and feed them into the live event stream so Presence shows who is online/away.
*
* Buzz's HTTP bridge synthesizes kind 20001 events signed by the relay keypair with the
* subject's pubkey in the `["p", pubkey]` tag; unwrap that tag so each person maps to
* their own dot instead of collapsing onto the relay's pubkey.
*/
var PRESENCE_BATCH = 256;
var PRESENCE_CONCURRENCY = 4;
async function pollPresenceForAuthors(authors, signal) {
	const unique = [...new Set(authors)].filter((k) => HEX64$4.test(k));
	if (!unique.length) return 0;
	const batches = [];
	for (let i = 0; i < unique.length; i += PRESENCE_BATCH) batches.push(unique.slice(i, i + PRESENCE_BATCH));
	let cursor = 0;
	let total = 0;
	const worker = async () => {
		while (cursor < batches.length) {
			if (signal?.aborted || bridgeController?.signal.aborted) break;
			const batch = batches[cursor++];
			try {
				const got = await queryEvents({
					kinds: [20001],
					authors: batch,
					limit: batch.length
				}, {
					timeoutMs: 15e3,
					signal
				});
				if (got.length) {
					const unwrapped = got.map((e) => {
						const subject = tag$1(e, "p");
						return subject && HEX64$4.test(subject) ? {
							...e,
							pubkey: subject
						} : e;
					});
					total += unwrapped.length;
					emitLiveEvents(unwrapped);
				}
			} catch {}
		}
	};
	await Promise.all(Array.from({ length: Math.min(PRESENCE_CONCURRENCY, batches.length) }, () => worker()));
	return total;
}
var presence = {
	total: 0,
	byKey: /* @__PURE__ */ new Map()
};
/** An agent counts as here this long after its last event. */
var AGENT_WINDOW_MS = 6e5;
var agents = /* @__PURE__ */ new Map();
var agentListeners = /* @__PURE__ */ new Set();
var subscribeAgents = (cb) => (agentListeners.add(cb), () => void agentListeners.delete(cb));
var ACTIVE_KINDS = /* @__PURE__ */ new Set([
	9,
	7,
	1111,
	20002
]);
var humansActive = /* @__PURE__ */ new Map();
var humanListeners = /* @__PURE__ */ new Set();
var subscribeHumanActivity = (cb) => (humanListeners.add(cb), () => void humanListeners.delete(cb));
var HEX64$3 = /^[0-9a-f]{64}$/;
function noteAgent(e, at, live) {
	if (!isAgentEvent(e)) {
		if (!ACTIVE_KINDS.has(e.kind) || (humansActive.get(e.pubkey) ?? 0) >= at) return;
		if (agents.has(e.pubkey) || peekProfile(e.pubkey)?.bot) return;
		humansActive.set(e.pubkey, at);
		if (live) humanListeners.forEach((l) => l(e.pubkey));
		return;
	}
	const owner = ownerOf(e);
	if (!owner || !HEX64$3.test(owner) || owner === e.pubkey) return;
	const cur = agents.get(e.pubkey);
	if (cur && cur.at >= at) return;
	agents.set(e.pubkey, {
		at,
		owner
	});
	if (live) agentListeners.forEach((l) => l({
		pubkey: e.pubkey,
		owner
	}));
}
var ACTIVITY_POLL_MS = 3e4;
async function backfillAgents(signal, windowMs = AGENT_WINDOW_MS, maxEvents = 5e3) {
	try {
		const got = await queryEventsPaged({
			kinds: [
				9,
				7,
				1111,
				40002
			],
			since: Math.floor((Date.now() - windowMs) / 1e3),
			limit: 500
		}, {
			maxEvents,
			timeoutMs: 3e4,
			signal
		});
		for (const e of got) noteAgent(e, e.created_at * 1e3, true);
	} catch {}
}
function statusOf(content) {
	let raw = content;
	if (raw.startsWith("{")) try {
		const parsed = JSON.parse(raw);
		if (typeof parsed.status === "string") raw = parsed.status;
	} catch {}
	const s = raw.trim().toLowerCase();
	if (s === "offline") return "offline";
	return s === "away" ? "away" : "online";
}
var presenceListeners = /* @__PURE__ */ new Set();
var subscribePresence = (cb) => (presenceListeners.add(cb), () => void presenceListeners.delete(cb));
var TAP_KINDS = /* @__PURE__ */ new Set([
	20001,
	20002,
	9,
	1111,
	7
]);
var tapListeners = /* @__PURE__ */ new Set();
var subscribePresenceTap = (cb) => (tapListeners.add(cb), () => void tapListeners.delete(cb));
var lastPurge = 0;
function startArtCounters() {
	const controller = new AbortController();
	const stopLive = subscribeLive((batch) => {
		const now = Date.now();
		for (const e of batch) {
			noteAgent(e, now, true);
			if (tapListeners.size && TAP_KINDS.has(e.kind)) {
				const t = {
					kind: e.kind,
					pubkey: e.pubkey,
					agent: isAgentEvent(e) || agents.has(e.pubkey),
					status: e.kind === 20001 ? statusOf(e.content) : void 0
				};
				tapListeners.forEach((l) => l(t));
			}
			if (e.kind === 20001) {
				const subject = tag$1(e, "p");
				const pk = subject && HEX64$3.test(subject) ? subject : e.pubkey;
				presence.total++;
				const status = statusOf(e.content);
				const agent = isAgentEvent(e) || !!peekProfile(pk)?.bot || !!presence.byKey.get(pk)?.agent;
				if (status === "offline") presence.byKey.delete(pk);
				else presence.byKey.set(pk, {
					at: now,
					status,
					agent
				});
				presenceListeners.forEach((l) => l({
					pubkey: pk,
					status,
					agent
				}));
			}
		}
		if (now - lastPurge > 3e4) {
			lastPurge = now;
			for (const [k, v] of presence.byKey) if (now - v.at > 3e5) presence.byKey.delete(k);
			for (const [k, v] of agents) if (now - v.at > 6e5) agents.delete(k);
			for (const [k, at] of humansActive) if (now - at > 3e5) humansActive.delete(k);
		}
	});
	let wasLive = false;
	const onState = () => {
		const live = getRelayState().status === "live" || isFirehoseLive();
		if (live && !wasLive) backfillAgents(controller.signal);
		wasLive = live;
	};
	const stopState = subscribeRelayState(onState);
	let wasFirehose = isFirehoseLive();
	const stopFirehoseState = subscribeFirehoseState(() => {
		const fh = isFirehoseLive();
		if (fh && !wasFirehose) backfillAgents(controller.signal);
		wasFirehose = fh;
	});
	onState();
	const activityTimer = setInterval(() => {
		if (!isFirehoseLive() && getRelayState().status === "live" && (typeof document === "undefined" || !document.hidden)) backfillAgents(controller.signal, 12e4, 1500);
	}, ACTIVITY_POLL_MS);
	return () => {
		controller.abort();
		clearInterval(activityTimer);
		stopFirehoseState();
		stopLive();
		stopState();
	};
}
function presenceRoster(now = Date.now()) {
	const out = [];
	for (const [pubkey, v] of presence.byKey) {
		const ageMs = now - v.at;
		if (ageMs <= 3e5) out.push({
			pubkey,
			ageMs,
			status: v.status,
			agent: v.agent || !!peekProfile(pubkey)?.bot
		});
	}
	return out.sort((a, b) => a.ageMs - b.ageMs);
}
function agentRoster(now = Date.now()) {
	const out = [];
	for (const [pubkey, v] of agents) if (now - v.at <= 6e5) out.push({
		pubkey,
		owner: v.owner,
		ageMs: Math.max(0, now - v.at)
	});
	return out.sort((a, b) => a.ageMs - b.ageMs);
}
function humanActiveRoster(now = Date.now()) {
	const out = [];
	for (const [pubkey, at] of humansActive) if (now - at <= 3e5) out.push({
		pubkey,
		ageMs: Math.max(0, now - at)
	});
	return out;
}
function resetArtCounters() {
	presence.total = 0;
	presence.byKey.clear();
	agents.clear();
	humansActive.clear();
}
// src/art-drafting-lib.ts
/** Local midnight of the day containing `sec`, `daysBack` days earlier. */
function midnight(sec, daysBack = 0) {
	const d = /* @__PURE__ */ new Date(sec * 1e3);
	d.setHours(0, 0, 0, 0);
	d.setDate(d.getDate() - daysBack);
	return Math.floor(d.getTime() / 1e3);
}
var sum = (a) => {
	let s = 0;
	for (let i = 0; i < a.length; i++) s += a[i];
	return s;
};
// src/trace-day-cache.ts
var DB_NAME = "buzz-vizz-trace-days-v3";
var LEGACY_DB_NAME = "buzz-vizz-trace-days-v2";
var STORE_NAME = "days";
var MAX_PERSISTED_DAYS_PER_SCOPE = 30;
var MAX_PERSISTED_DAYS_TOTAL = 90;
var MAX_CONTENT_CHARS = 4e3;
var KEEP_TAGS = /* @__PURE__ */ new Set([
	"h",
	"e",
	"q",
	"p",
	"auth",
	"audience",
	"buzz:request",
	"ms",
	"d",
	"name",
	"imeta",
	"about",
	"t"
]);
var BUZZ_LINK_RE = /buzz:\/\/[^\s<>)"'`]+/gi;
var cacheClearedListeners = /* @__PURE__ */ new Set();
function subscribeCacheCleared(cb) {
	cacheClearedListeners.add(cb);
	return () => {
		cacheClearedListeners.delete(cb);
	};
}
function notifyTraceCacheInvalidated() {
	for (const cb of cacheClearedListeners) try {
		cb();
	} catch {}
}
async function clearCachedDays() {
	const db = await openDb();
	if (db) await new Promise((resolve) => {
		try {
			const tx = db.transaction(STORE_NAME, "readwrite");
			tx.objectStore(STORE_NAME).clear();
			tx.oncomplete = () => resolve();
			tx.onerror = () => resolve();
			tx.onabort = () => resolve();
		} catch {
			resolve();
		}
	});
	if (typeof indexedDB !== "undefined") try {
		indexedDB.deleteDatabase(LEGACY_DB_NAME);
	} catch {}
	notifyTraceCacheInvalidated();
}
var dbPromise = null;
function openDb() {
	if (typeof indexedDB === "undefined") return Promise.resolve(null);
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((resolve) => {
		try {
			const req = indexedDB.open(DB_NAME, 1);
			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "cacheKey" });
			};
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
	return dbPromise;
}
function buildCacheKey(scopeKey, dayKey) {
	return `${scopeKey}::${dayKey}`;
}
/** Strip unused Nostr tags & cap mega-blobs while preserving all buzz:// citation links. */
function compactTraceEvent(ev) {
	const tags = [];
	for (const t of ev.tags) if (t.length >= 2 && KEEP_TAGS.has(t[0])) tags.push([...t]);
	let content = ev.content;
	if (content.length > MAX_CONTENT_CHARS) {
		const head = content.slice(0, MAX_CONTENT_CHARS);
		const tailLinks = content.slice(MAX_CONTENT_CHARS).match(BUZZ_LINK_RE);
		content = tailLinks?.length ? `${head}\n${tailLinks.join(" ")}` : head;
	}
	return {
		id: ev.id,
		pubkey: ev.pubkey,
		created_at: ev.created_at,
		kind: ev.kind,
		tags,
		content
	};
}
async function readCachedDay(dayKey, scopeKey) {
	const resolvedScope = scopeKey ?? getCurrentCommunityScopeKey();
	if (!resolvedScope) return null;
	const db = await openDb();
	if (!db) return null;
	const cacheKey = buildCacheKey(resolvedScope, dayKey);
	return new Promise((resolve) => {
		try {
			const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(cacheKey);
			req.onsuccess = () => {
				const val = req.result;
				if (!val || !Array.isArray(val.events) || val.scopeKey !== resolvedScope) {
					resolve(null);
					return;
				}
				resolve(val);
			};
			req.onerror = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
}
async function writeCachedDay(record, scopeKey) {
	const resolvedScope = scopeKey ?? record.scopeKey ?? getCurrentCommunityScopeKey();
	if (!resolvedScope) return;
	const db = await openDb();
	if (!db) return;
	const compact = {
		...record,
		scopeKey: resolvedScope,
		cacheKey: buildCacheKey(resolvedScope, record.dayKey),
		events: record.events.map(compactTraceEvent)
	};
	await new Promise((resolve) => {
		try {
			const tx = db.transaction(STORE_NAME, "readwrite");
			tx.objectStore(STORE_NAME).put(compact);
			tx.oncomplete = () => resolve();
			tx.onerror = () => resolve();
			tx.onabort = () => resolve();
		} catch {
			resolve();
		}
	});
	pruneOldDays(db);
}
async function pruneOldDays(db) {
	try {
		const entries = await new Promise((resolve) => {
			const out = [];
			const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).openCursor();
			req.onsuccess = () => {
				const cursor = req.result;
				if (!cursor) {
					resolve(out);
					return;
				}
				const v = cursor.value;
				if (v.cacheKey) out.push({
					cacheKey: v.cacheKey,
					scopeKey: v.scopeKey ?? "",
					savedAtMs: v.savedAtMs ?? 0
				});
				cursor.continue();
			};
			req.onerror = () => resolve(out);
		});
		const toDelete = /* @__PURE__ */ new Set();
		const byScope = /* @__PURE__ */ new Map();
		for (const item of entries) {
			let arr = byScope.get(item.scopeKey);
			if (!arr) {
				arr = [];
				byScope.set(item.scopeKey, arr);
			}
			arr.push(item);
		}
		for (const list of byScope.values()) {
			if (list.length <= MAX_PERSISTED_DAYS_PER_SCOPE) continue;
			list.sort((a, b) => a.savedAtMs - b.savedAtMs);
			for (const item of list.slice(0, list.length - MAX_PERSISTED_DAYS_PER_SCOPE)) toDelete.add(item.cacheKey);
		}
		const remaining = entries.filter((e) => !toDelete.has(e.cacheKey));
		if (remaining.length > MAX_PERSISTED_DAYS_TOTAL) {
			remaining.sort((a, b) => a.savedAtMs - b.savedAtMs);
			for (const item of remaining.slice(0, remaining.length - MAX_PERSISTED_DAYS_TOTAL)) toDelete.add(item.cacheKey);
		}
		if (!toDelete.size) return;
		const store = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
		for (const key of toDelete) store.delete(key);
	} catch {}
}
// src/art-drafting-history.ts
function localDayKeyFromSec(startSec) {
	const d = /* @__PURE__ */ new Date(startSec * 1e3);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
var LEGACY_CACHE = "buzz-vizz:drafting-days:v5";
var PREV_CACHE_PREFIX = "buzz-vizz:drafting-days:v6:";
var CACHE_PREFIX = "buzz-vizz:drafting-days:v7:";
function downsample5mTo15m(arr5m) {
	const out = /* @__PURE__ */ new Uint16Array(96);
	for (let i = 0; i < 96; i++) {
		const base = i * 3;
		out[i] = Math.min(65535, (arr5m[base] ?? 0) + (arr5m[base + 1] ?? 0) + (arr5m[base + 2] ?? 0));
	}
	return out;
}
function cacheKeyForScope(scopeKey, prefix = CACHE_PREFIX) {
	return scopeKey ? `${prefix}${scopeKey}` : null;
}
/** This Mac's salt for author tags, made once. */
function salt() {
	const k = "buzz-vizz:drafting-salt";
	let v = localStorage.getItem(k);
	if (!v) {
		v = Array.from(crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
		localStorage.setItem(k, v);
	}
	return v;
}
/** A pubkey as an anonymous 32-bit tag (FNV-1a over salt + pubkey). */
function tag(pubkey, s) {
	let h = 0x811c9dc5;
	const str = s + pubkey;
	for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
	return h >>> 0;
}
var MAX_DAYS = 180;
var EMPTY_STOP = 7;
var SETTLE = 600;
var PAGE_TIMEOUT_MS = 12e3;
var EMIT_COALESCE_MS = 65;
var SAVE_INTERVAL_MS = 4e3;
var sleep = (ms, signal) => new Promise((resolve) => {
	if (signal?.aborted) {
		resolve();
		return;
	}
	const onAbort = () => {
		clearTimeout(t);
		resolve();
	};
	const t = setTimeout(() => {
		signal?.removeEventListener("abort", onAbort);
		resolve();
	}, ms);
	signal?.addEventListener("abort", onAbort, { once: true });
});
function snapshotDayAcc(d) {
	const human5m = new Uint16Array(d.human5m);
	const agent5m = new Uint16Array(d.agent5m);
	return {
		start: d.start,
		human: downsample5mTo15m(human5m),
		agent: downsample5mTo15m(agent5m),
		human5m,
		agent5m,
		total: d.total,
		humans: [...d.humans],
		agents: [...d.agents]
	};
}
var History = class {
	days = /* @__PURE__ */ new Map();
	cached = /* @__PURE__ */ new Map();
	first = null;
	listeners = /* @__PURE__ */ new Set();
	running = null;
	runController = null;
	runEpoch = 0;
	loaded = false;
	loadedScopeKey = null;
	emitTimer = null;
	lastEmitMs = 0;
	progress = {
		phase: "idle",
		daysDone: 0,
		daysWanted: 0,
		eventsFetched: 0,
		first: null,
		frontierSec: null
	};
	ensureCache() {
		const scopeKey = getCurrentCommunityScopeKey();
		if (this.loaded && this.loadedScopeKey === scopeKey) return;
		if (this.loadedScopeKey !== scopeKey) {
			this.days.clear();
			this.cached.clear();
			this.first = null;
			this.progress = {
				phase: "idle",
				daysDone: 0,
				daysWanted: 0,
				eventsFetched: 0,
				first: null,
				frontierSec: null
			};
		}
		this.loaded = true;
		this.loadedScopeKey = scopeKey;
		const storageKey = cacheKeyForScope(scopeKey, CACHE_PREFIX);
		if (!storageKey) return;
		const prevKey = cacheKeyForScope(scopeKey, PREV_CACHE_PREFIX);
		if (prevKey) try {
			const rawPrev = localStorage.getItem(prevKey);
			if (rawPrev) {
				const parsedPrev = JSON.parse(rawPrev);
				if (typeof parsedPrev.first === "number") this.first = parsedPrev.first;
				for (const [k, v] of Object.entries(parsedPrev.days ?? {})) {
					const start = Number(k);
					if (!Number.isFinite(start) || !Array.isArray(v.h) || !Array.isArray(v.a)) continue;
					const human = new Uint16Array(v.h);
					const agent = new Uint16Array(v.a);
					let total = 0;
					for (let i = 0; i < human.length; i++) total += human[i] + agent[i];
					this.days.set(start, {
						start,
						human,
						agent,
						total,
						humans: Array.isArray(v.hp) ? v.hp : [],
						agents: Array.isArray(v.ap) ? v.ap : []
					});
				}
			}
		} catch {}
		try {
			const raw = localStorage.getItem(storageKey);
			if (raw) {
				const parsed = JSON.parse(raw);
				if (typeof parsed.first === "number") this.first = parsed.first;
				for (const [k, v] of Object.entries(parsed.days ?? {})) {
					const start = Number(k);
					if (!Number.isFinite(start) || !Array.isArray(v.h5) || !Array.isArray(v.a5)) continue;
					const human5m = new Uint16Array(v.h5);
					const agent5m = new Uint16Array(v.a5);
					const human = downsample5mTo15m(human5m);
					const agent = downsample5mTo15m(agent5m);
					let total = 0;
					for (let i = 0; i < human5m.length; i++) total += human5m[i] + agent5m[i];
					const row = {
						start,
						human,
						agent,
						human5m,
						agent5m,
						total,
						humans: Array.isArray(v.hp) ? v.hp : [],
						agents: Array.isArray(v.ap) ? v.ap : []
					};
					this.cached.set(start, row);
					this.days.set(start, row);
				}
			}
			this.progress.first = this.first;
		} catch {}
	}
	save(scopeKey) {
		const storageKey = cacheKeyForScope(scopeKey, CACHE_PREFIX);
		if (!storageKey) return;
		try {
			const days = {};
			for (const [k, v] of this.cached) {
				if (!v.human5m || !v.agent5m) continue;
				days[String(k)] = {
					h5: Array.from(v.human5m),
					a5: Array.from(v.agent5m),
					hp: v.humans,
					ap: v.agents
				};
			}
			localStorage.setItem(storageKey, JSON.stringify({
				first: this.first,
				days
			}));
		} catch {}
	}
	emit() {
		if (this.emitTimer !== null) {
			clearTimeout(this.emitTimer);
			this.emitTimer = null;
		}
		this.lastEmitMs = Date.now();
		this.listeners.forEach((l) => l());
	}
	scheduleEmit() {
		const elapsed = Date.now() - this.lastEmitMs;
		if (elapsed >= EMIT_COALESCE_MS) {
			this.emit();
			return;
		}
		if (this.emitTimer !== null) return;
		this.emitTimer = setTimeout(() => {
			this.emitTimer = null;
			this.lastEmitMs = Date.now();
			this.listeners.forEach((l) => l());
		}, EMIT_COALESCE_MS - elapsed);
	}
	onChange(cb) {
		this.ensureCache();
		this.listeners.add(cb);
		return () => {
			this.listeners.delete(cb);
		};
	}
	firehoseSubBound = false;
	abort() {
		this.runEpoch++;
		if (this.emitTimer !== null) {
			clearTimeout(this.emitTimer);
			this.emitTimer = null;
		}
		if (this.runController) {
			const ctrl = this.runController;
			this.runController = null;
			ctrl.abort();
		}
		this.running = null;
		if (this.progress.phase === "loading") {
			this.progress = {
				...this.progress,
				phase: "idle"
			};
			this.emit();
		}
	}
	resetForScopeChange() {
		this.abort();
		this.days.clear();
		this.cached.clear();
		this.first = null;
		this.loaded = false;
		this.loadedScopeKey = null;
		this.progress = {
			phase: "idle",
			daysDone: 0,
			daysWanted: 0,
			eventsFetched: 0,
			first: null,
			frontierSec: null
		};
		this.ensureCache();
		this.emit();
		if (this.listeners.size > 0 && this.progress.phase !== "done") this.ensure();
	}
	ensure() {
		this.ensureCache();
		if (!this.firehoseSubBound) {
			this.firehoseSubBound = true;
			subscribeFirehoseState(() => {
				if (this.listeners.size > 0 && isFirehoseLive() && !this.running && this.progress.phase !== "done") this.ensure();
			});
		}
		if (this.running) return this.running;
		const epoch = ++this.runEpoch;
		const controller = new AbortController();
		this.runController = controller;
		const scopeKey = getCurrentCommunityScopeKey();
		const runPromise = this.run(epoch, controller.signal, scopeKey).finally(() => {
			if (this.running === runPromise) this.running = null;
			if (this.runController === controller) this.runController = null;
		});
		this.running = runPromise;
		return runPromise;
	}
	subscribe(cb) {
		const off = this.onChange(cb);
		if (this.progress.phase !== "done") this.ensure();
		return off;
	}
	list() {
		this.ensureCache();
		return [...this.days.values()].sort((a, b) => a.start - b.start);
	}
	/**
	* Fast resilient bracket probe for the earliest day with kind 9 history (within MAX_DAYS).
	* Uses 2–3 parallel `limit: 1` queries per round with `Promise.allSettled` so one transient
	* timeout never aborts discovery; typically completes in 1–3 round-trips (~200–400ms).
	*/
	async probeEarliestDay(now, signal) {
		const today = midnight(now);
		const oldestIdx = 179;
		const oldestStart = midnight(now, oldestIdx);
		const hasEventAtOrBefore = async (untilSec) => {
			const got = await queryEvents({
				kinds: [9],
				until: untilSec,
				limit: 1
			}, {
				timeoutMs: 1e4,
				signal
			});
			let earliest = 1e400;
			for (const e of got) if (e.kind === 9 && e.created_at <= untilSec && e.created_at < earliest) earliest = e.created_at;
			return Number.isFinite(earliest) ? earliest : null;
		};
		const runProbes = async (indices) => {
			const settled = await Promise.allSettled(indices.map(async (idx) => {
				const dayEnd = midnight(now, idx - 1) - 1;
				return {
					idx,
					foundTs: await hasEventAtOrBefore(dayEnd)
				};
			}));
			const ok = [];
			for (const s of settled) if (s.status === "fulfilled") ok.push(s.value);
			return ok;
		};
		try {
			const r1 = await runProbes([
				oldestIdx,
				90,
				30
			].filter((idx) => idx > 0 && idx <= oldestIdx));
			if (signal.aborted || r1.length === 0) return null;
			const oldestHit = r1.find((r) => r.idx === oldestIdx);
			if (oldestHit && oldestHit.foundTs !== null) return oldestStart;
			let lo = 0;
			let hi = oldestIdx;
			let bestStart = null;
			for (const r of r1) if (r.foundTs !== null) {
				const foundStart = Math.max(oldestStart, midnight(r.foundTs));
				bestStart = bestStart === null ? foundStart : Math.min(bestStart, foundStart);
				const foundDaysAgo = Math.min(oldestIdx, Math.max(r.idx, Math.round((today - foundStart) / 86400)));
				if (foundDaysAgo > lo) lo = foundDaysAgo;
			} else if (r.idx < hi) hi = r.idx;
			if (lo >= hi) lo = Math.max(0, hi - 1);
			for (let round = 0; round < 5 && hi - lo > 1; round++) {
				if (signal.aborted) return null;
				const span = hi - lo;
				const probes = [];
				if (span <= 3) for (let d = lo + 1; d < hi; d++) probes.push(d);
				else {
					const t1 = lo + Math.floor(span / 3);
					const t2 = lo + Math.floor(2 * span / 3);
					if (t1 > lo && t1 < hi) probes.push(t1);
					if (t2 > lo && t2 < hi && t2 !== t1) probes.push(t2);
				}
				if (probes.length === 0) break;
				const results = await runProbes(probes);
				if (signal.aborted || results.length === 0) break;
				let nextLo = lo;
				let nextHi = hi;
				for (const r of results) if (r.foundTs !== null) {
					const foundStart = Math.max(oldestStart, midnight(r.foundTs));
					bestStart = bestStart === null ? foundStart : Math.min(bestStart, foundStart);
					const foundDaysAgo = Math.min(nextHi - 1, Math.max(r.idx, Math.round((today - foundStart) / 86400)));
					if (foundDaysAgo > nextLo) nextLo = foundDaysAgo;
				} else if (r.idx < nextHi) nextHi = r.idx;
				if (nextLo >= nextHi) nextLo = Math.max(0, nextHi - 1);
				if (nextLo === lo && nextHi === hi) break;
				lo = nextLo;
				hi = nextHi;
			}
			return bestStart ?? today;
		} catch {
			if (signal.aborted) return null;
			return null;
		}
	}
	async run(epoch, signal, scopeKey) {
		const isStale = () => epoch !== this.runEpoch || signal.aborted;
		const p = this.progress;
		const now = Math.floor(Date.now() / 1e3);
		const today = midnight(now);
		p.phase = "loading";
		p.probing = false;
		p.error = null;
		p.daysDone = 0;
		p.eventsFetched = 0;
		const buildWantList = () => {
			const list = [];
			for (let i = 1; i < MAX_DAYS; i++) {
				const start = midnight(now, i);
				if (this.first != null && start < this.first) break;
				const end = midnight(start + 86400 + 7200);
				const settled = end + SETTLE < now;
				if (!settled || !this.cached.has(start)) list.push({
					start,
					end,
					settled
				});
			}
			return list;
		};
		let want = buildWantList();
		p.daysWanted = want.length;
		p.first = this.first;
		p.frontierSec = want.length > 0 ? want[0].end : this.first ?? today;
		this.emit();
		if (this.first != null && want.length === 0) {
			p.frontierSec = this.first;
			p.phase = "done";
			this.emit();
			return;
		}
		let probeErr = null;
		for (let i = 0;; i++) {
			if (isStale()) return;
			if (isFirehoseLive() || getRelayState().status === "live") try {
				await queryEvents({
					kinds: [9],
					since: today,
					limit: 1
				}, {
					timeoutMs: 12e3,
					signal
				});
				if (isStale()) return;
				probeErr = null;
				break;
			} catch (err) {
				if (isStale()) return;
				probeErr = err instanceof Error ? err.message : String(err);
				if (i >= 3) {
					p.phase = "failed";
					p.error = probeErr;
					this.emit();
					return;
				}
			}
			if (i > 20) {
				if (isStale()) return;
				p.phase = "failed";
				p.error = probeErr ?? "Relay is not ready";
				this.emit();
				return;
			}
			await sleep(1200, signal);
		}
		if (this.first == null) {
			p.probing = true;
			this.emit();
			const discovered = await this.probeEarliestDay(now, signal);
			if (isStale()) return;
			p.probing = false;
			if (discovered != null) {
				this.first = discovered;
				p.first = discovered;
				want = buildWantList();
				p.daysWanted = want.length;
			}
			p.frontierSec = want.length > 0 ? want[0].end : this.first ?? today;
			this.emit();
		}
		if (want.length === 0) {
			this.save(scopeKey ?? getCurrentCommunityScopeKey());
			p.frontierSec = this.first ?? today;
			p.phase = "done";
			this.emit();
			return;
		}
		const chunkStates = [];
		{
			let i = 0;
			while (i < want.length) {
				const maxSize = chunkStates.length < 4 ? 1 : i < 30 ? 2 : 3;
				const days = [want[i]];
				i++;
				while (days.length < maxSize && i < want.length) {
					const prev = days[days.length - 1];
					const next = want[i];
					if (next.end !== prev.start) break;
					days.push(next);
					i++;
				}
				const chunkStart = days[days.length - 1].start;
				const chunkEnd = days[0].end;
				chunkStates.push({
					days,
					chunkStart,
					chunkEnd,
					cursorSec: chunkEnd,
					done: false
				});
			}
		}
		const computeFrontierSec = () => {
			let frontier = today;
			for (const ch of chunkStates) if (ch.done) frontier = Math.min(frontier, ch.chunkStart);
			else {
				frontier = Math.min(frontier, ch.cursorSec);
				break;
			}
			return frontier;
		};
		p.frontierSec = computeFrontierSec();
		this.emit();
		const s = salt();
		const activeScope = scopeKey ?? getCurrentCommunityScopeKey();
		let nextChunkIdx = 0;
		let consecutiveFailed = 0;
		let abortedTooManyFailures = false;
		let dirtySinceSave = 0;
		let lastSaveMs = Date.now();
		let consecutiveEmpties = 0;
		const maybeSave = (force = false) => {
			const nowMs = Date.now();
			if (force || dirtySinceSave >= 12 || nowMs - lastSaveMs >= SAVE_INTERVAL_MS) {
				dirtySinceSave = 0;
				lastSaveMs = nowMs;
				this.save(activeScope);
			}
		};
		const recordCompletedDay = (day, row, cacheable = true) => {
			this.days.set(day.start, row);
			if (cacheable && day.settled) this.cached.set(day.start, row);
			p.daysDone++;
			dirtySinceSave++;
			if (this.first == null && row.total === 0 && day.start < today - 86400) {
				if (++consecutiveEmpties >= EMPTY_STOP) {
					const nonEmpty = [...this.days.values()].filter((d) => d.total > 0).map((d) => d.start);
					this.first = nonEmpty.length ? Math.min(...nonEmpty) : today;
					nextChunkIdx = chunkStates.length;
				}
			} else if (row.total > 0) consecutiveEmpties = 0;
		};
		const processChunk = async (chunk) => {
			try {
				const uncachedDays = [];
				const traceHits = await Promise.all(chunk.days.map(async (day) => {
					try {
						return {
							day,
							cached: await readCachedDay(localDayKeyFromSec(day.start), activeScope)
						};
					} catch {
						return {
							day,
							cached: null
						};
					}
				}));
				if (isStale()) return;
				let hadTraceHit = false;
				for (const { day, cached } of traceHits) if (cached && cached.events.length > 0) {
					const human5m = /* @__PURE__ */ new Uint16Array(288);
					const agent5m = /* @__PURE__ */ new Uint16Array(288);
					const humans = /* @__PURE__ */ new Set();
					const agents = /* @__PURE__ */ new Set();
					const seen = /* @__PURE__ */ new Set();
					const span5m = Math.max(1, (day.end - day.start) / 288);
					let total = 0;
					for (const e of cached.events) {
						if (e.kind !== 9 || seen.has(e.id)) continue;
						if (e.created_at < day.start || e.created_at >= day.end) continue;
						seen.add(e.id);
						const slot5m = Math.min(287, Math.max(0, Math.floor((e.created_at - day.start) / span5m)));
						const a = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
						(a ? agent5m : human5m)[slot5m] = Math.min(65535, (a ? agent5m : human5m)[slot5m] + 1);
						(a ? agents : humans).add(tag(e.pubkey, s));
						total++;
					}
					p.eventsFetched = (p.eventsFetched ?? 0) + total;
					recordCompletedDay(day, {
						start: day.start,
						human: downsample5mTo15m(human5m),
						agent: downsample5mTo15m(agent5m),
						human5m,
						agent5m,
						total,
						humans: [...humans],
						agents: [...agents]
					});
					hadTraceHit = true;
				} else uncachedDays.push(day);
				if (uncachedDays.length === 0) return;
				if (hadTraceHit) {
					chunk.cursorSec = Math.min(chunk.cursorSec, uncachedDays[0].end);
					p.frontierSec = computeFrontierSec();
					maybeSave();
					this.scheduleEmit();
				}
				const subRanges = [];
				for (const day of uncachedDays) {
					const lastGroup = subRanges[subRanges.length - 1];
					if (lastGroup && day.end === lastGroup[lastGroup.length - 1].start) lastGroup.push(day);
					else subRanges.push([day]);
				}
				for (const rangeDays of subRanges) {
					if (isStale() || abortedTooManyFailures) return;
					const subStart = rangeDays[rangeDays.length - 1].start;
					const subEnd = rangeDays[0].end;
					const accs = rangeDays.map((day) => ({
						start: day.start,
						end: day.end,
						settled: day.settled,
						span5m: Math.max(1, (day.end - day.start) / 288),
						human5m: /* @__PURE__ */ new Uint16Array(288),
						agent5m: /* @__PURE__ */ new Uint16Array(288),
						humans: /* @__PURE__ */ new Set(),
						agents: /* @__PURE__ */ new Set(),
						total: 0,
						touched: false,
						finalized: false
					}));
					let until = subEnd - 1;
					const seen = /* @__PURE__ */ new Set();
					for (;;) {
						if (isStale() || abortedTooManyFailures) return;
						const requestedLimit = isFirehoseLive() ? FIREHOSE_READ_LIMIT : 500;
						let got = null;
						let lastErr = null;
						for (let attempt = 0; attempt < 3 && !got; attempt++) {
							if (isStale()) return;
							if (attempt) await sleep(600 * attempt, signal);
							if (isStale()) return;
							try {
								got = await queryEvents({
									kinds: [9],
									since: subStart,
									until,
									limit: requestedLimit
								}, {
									timeoutMs: PAGE_TIMEOUT_MS,
									signal
								});
							} catch (err) {
								if (isStale()) return;
								lastErr = err instanceof Error ? err.message : String(err);
							}
						}
						if (isStale()) return;
						if (!got) {
							p.error = lastErr;
							consecutiveFailed++;
							if (consecutiveFailed >= 8) abortedTooManyFailures = true;
							for (let k = 0; k < accs.length; k++) {
								const d = accs[k];
								if (!d.finalized && d.touched) {
									this.days.set(d.start, snapshotDayAcc(d));
									d.touched = false;
								}
							}
							return;
						}
						consecutiveFailed = 0;
						p.error = null;
						let oldest = 1e400;
						let fresh = 0;
						const pageIds = /* @__PURE__ */ new Set();
						for (const e of got) {
							if (e.kind !== 9) continue;
							pageIds.add(e.id);
							if (e.created_at < oldest) oldest = e.created_at;
							if (seen.has(e.id)) continue;
							fresh++;
							if (e.created_at < subStart || e.created_at >= subEnd) continue;
							for (let k = 0; k < accs.length; k++) {
								const d = accs[k];
								if (e.created_at >= d.start && e.created_at < d.end) {
									const slot5m = Math.min(287, Math.max(0, Math.floor((e.created_at - d.start) / d.span5m)));
									const a = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
									const arr = a ? d.agent5m : d.human5m;
									arr[slot5m] = Math.min(65535, arr[slot5m] + 1);
									(a ? d.agents : d.humans).add(tag(e.pubkey, s));
									d.total++;
									d.touched = true;
									break;
								}
							}
						}
						p.eventsFetched = (p.eventsFetched ?? 0) + fresh;
						const isLastPage = !(got.length >= requestedLimit || requestedLimit > 500 && got.length === 500) || fresh === 0 || !Number.isFinite(oldest);
						const nextUntil = isLastPage ? subStart - 1 : oldest === until ? oldest - 1 : oldest;
						for (let k = 0; k < accs.length; k++) {
							const d = accs[k];
							const completedNow = !d.finalized && (isLastPage || nextUntil < d.start);
							if (d.touched || completedNow) {
								const row = snapshotDayAcc(d);
								d.touched = false;
								if (completedNow) {
									d.finalized = true;
									recordCompletedDay({
										start: d.start,
										end: d.end,
										settled: d.settled
									}, row);
								} else this.days.set(d.start, row);
							}
						}
						chunk.cursorSec = isLastPage ? subStart : Math.max(subStart, Math.min(chunk.cursorSec, nextUntil));
						p.frontierSec = computeFrontierSec();
						maybeSave();
						this.scheduleEmit();
						if (isLastPage || nextUntil < subStart) break;
						seen.clear();
						pageIds.forEach((id) => seen.add(id));
						until = nextUntil;
					}
				}
			} finally {
				if (!isStale()) {
					chunk.cursorSec = chunk.chunkStart;
					chunk.done = true;
					p.frontierSec = computeFrontierSec();
					maybeSave();
					this.scheduleEmit();
				}
			}
		};
		const maxWorkers = Math.min(3, chunkStates.length);
		const worker = async (workerId) => {
			while (!isStale() && !abortedTooManyFailures) {
				if (nextChunkIdx >= chunkStates.length) break;
				if (workerId >= 2 && !isFirehoseLive()) {
					await sleep(250, signal);
					continue;
				}
				const idx = nextChunkIdx++;
				if (idx >= chunkStates.length) break;
				await processChunk(chunkStates[idx]);
			}
		};
		await Promise.all(Array.from({ length: maxWorkers }, (_, idx) => worker(idx)));
		if (isStale()) return;
		maybeSave(true);
		p.first = this.first;
		p.probing = false;
		p.frontierSec = abortedTooManyFailures ? computeFrontierSec() : this.first ?? chunkStates[chunkStates.length - 1].chunkStart;
		p.phase = abortedTooManyFailures ? "failed" : "done";
		this.emit();
	}
	clearCache() {
		this.abort();
		try {
			localStorage.removeItem(LEGACY_CACHE);
			const keysToRemove = [];
			for (let i = 0; i < localStorage.length; i++) {
				const k = localStorage.key(i);
				if (k && (k.startsWith(CACHE_PREFIX) || k.startsWith(PREV_CACHE_PREFIX))) keysToRemove.push(k);
			}
			for (const k of keysToRemove) localStorage.removeItem(k);
		} catch {}
		this.days.clear();
		this.cached.clear();
		this.first = null;
		this.loaded = false;
		this.loadedScopeKey = null;
		this.progress = {
			phase: "idle",
			daysDone: 0,
			daysWanted: 0,
			eventsFetched: 0,
			first: null,
			frontierSec: null
		};
		this.emit();
		if (this.listeners.size > 0) this.ensure();
	}
};
var dayHistory = new History();
// src/art-neighborhoods.ts
/** Channels bigger than this are company-wide; they say nothing about who works with whom. */
var MAX_CHANNEL = 400;
/** How many groups. On the live lists (about 2,900 people here) 16 gives blobs of ~100-300 people. */
var NEIGHBORHOODS = 16;
/** Share of the disc the blobs cover; the rest is the soft gaps between them. */
var COVER = .62;
/** How far someone leans toward their second group, at most (of the way between the two centers). */
var LEAN = .35;
/** Each person's channels (as indices into the lists we read, never ids), weighted and unit length. */
var rows = /* @__PURE__ */ new Map();
var channels = 0;
var layout = null;
var spots = /* @__PURE__ */ new Map();
var groupOf = /* @__PURE__ */ new Map();
var loading = null;
var loadController = null;
var retryTimer = null;
var loadEpoch = 0;
var loadedAt = 0;
var listeners$1 = /* @__PURE__ */ new Set();
var whoIsHere = () => [];
/** A person's spot in the unit disc, or undefined until the lists are in. */
function neighborhoodOf(pk) {
	if (!layout) return void 0;
	let s = spots.get(pk);
	if (!s) {
		const [x, y, k] = place(layout, pk, rows.get(pk));
		s = [x, y];
		spots.set(pk, s);
		groupOf.set(pk, k);
	}
	return s;
}
/** Which group a person was placed in (-1 before the lists are in). */
function neighborhoodGroup(pk) {
	if (!layout) return -1;
	if (!groupOf.has(pk)) neighborhoodOf(pk);
	return groupOf.get(pk) ?? -1;
}
function groupInfo(k) {
	if (!layout || k < 0 || k >= layout.label.length) return null;
	return {
		group: k,
		label: layout.label[k],
		loose: k === layout.loose,
		related: layout.related[k],
		channels: layout.channels[k]
	};
}
var neighborhoodsReady = () => !!layout;
/** Load the neighborhoods once per session; `here` names the people to group; `cb` runs when ready. */
function followNeighborhoods(here, cb) {
	whoIsHere = here;
	listeners$1.add(cb);
	if (!loading && !loadedAt) loading = load().finally(() => loading = null);
	return () => void listeners$1.delete(cb);
}
var hex$1 = (pk, at) => parseInt(pk.slice(at, at + 8), 16) / 0xffffffff;
/** All distinct pubkeys seen across channel member lists (for batched presence polling). */
function knownNeighborhoodPeople() {
	return rows ? [...rows.keys()] : [];
}
/**
* Recompute the group layout once the initial presence poll has populated the crowd,
* so the `loose` blob is sized to its real head count instead of cramming latecomers into a tiny circle.
*/
function regroupNeighborhoods(here) {
	if (!loadedAt || !channels) return false;
	layout = group(here);
	spots.clear();
	groupOf.clear();
	return true;
}
function cancelNeighborhoodsLoad() {
	loadEpoch++;
	if (retryTimer !== null) {
		clearTimeout(retryTimer);
		retryTimer = null;
	}
	if (loadController) {
		const ctrl = loadController;
		loadController = null;
		ctrl.abort();
	}
	loading = null;
}
function clearNeighborhoodsCache() {
	cancelNeighborhoodsLoad();
	rows = /* @__PURE__ */ new Map();
	channels = 0;
	layout = null;
	spots.clear();
	groupOf.clear();
	loadedAt = 0;
	listeners$1.forEach((l) => l());
}
async function load() {
	const epoch = ++loadEpoch;
	const ctrl = new AbortController();
	loadController = ctrl;
	try {
		const got = await queryEventsPaged({
			kinds: [39002],
			limit: 500
		}, {
			maxEvents: 2e4,
			timeoutMs: 12e4,
			signal: ctrl.signal
		});
		if (epoch !== loadEpoch || ctrl.signal.aborted) return;
		const lists = [];
		for (const e of got) {
			const m = /* @__PURE__ */ new Set();
			for (const t of e.tags) if (t[0] === "p" && t[1]) m.add(t[1]);
			if (m.size >= 2 && m.size <= MAX_CHANNEL) lists.push([...m]);
		}
		rows = index(lists);
		channels = lists.length;
		layout = group(whoIsHere());
		spots.clear();
		groupOf.clear();
		loadedAt = Date.now();
		listeners$1.forEach((l) => l());
	} catch {
		if (epoch !== loadEpoch || ctrl.signal.aborted) return;
		if (retryTimer !== null) clearTimeout(retryTimer);
		retryTimer = setTimeout(() => {
			retryTimer = null;
			if (epoch === loadEpoch && listeners$1.size && !loading && !loadedAt) loading = load().finally(() => {
				if (epoch === loadEpoch) loading = null;
			});
		}, 15e3);
	} finally {
		if (loadController === ctrl) loadController = null;
	}
}
function index(lists) {
	const all = /* @__PURE__ */ new Set();
	for (const m of lists) for (const p of m) all.add(p);
	const acc = /* @__PURE__ */ new Map();
	lists.forEach((m, ci) => {
		const idf = Math.log(all.size / m.length);
		for (const p of m) {
			let r = acc.get(p);
			if (!r) acc.set(p, r = {
				c: [],
				v: []
			});
			r.c.push(ci);
			r.v.push(idf);
		}
	});
	const out = /* @__PURE__ */ new Map();
	for (const [p, r] of acc) {
		const v = Float64Array.from(r.v);
		const len = Math.hypot(...v) || 1;
		for (let j = 0; j < v.length; j++) v[j] /= len;
		out.set(p, {
			c: Int32Array.from(r.c),
			v
		});
	}
	return out;
}
/** Score a person against each group center: best and second-best group, with their scores. */
function nearest(cen, row) {
	let b = -1;
	let bs = -1;
	let b2 = -1;
	let s2 = -1;
	for (let k = 0; k < cen.length; k++) {
		let sc = 0;
		const ck = cen[k];
		for (let j = 0; j < row.c.length; j++) sc += row.v[j] * ck[row.c[j]];
		if (sc > bs) {
			s2 = bs;
			b2 = b;
			bs = sc;
			b = k;
		} else if (sc > s2) {
			s2 = sc;
			b2 = k;
		}
	}
	return {
		b,
		bs,
		b2,
		s2
	};
}
function group(here) {
	const people = [...new Set(here)].filter((p) => rows.has(p));
	const loose = new Set(here).size - people.length;
	const n = people.length;
	const K = Math.max(1, Math.min(NEIGHBORHOODS, Math.floor(n / 20)));
	const m = channels;
	const cen = Array.from({ length: K }, () => new Float64Array(m));
	const byKey = Array.from({ length: n }, (_, i) => i).sort((a, b) => hex$1(people[a], 16) - hex$1(people[b], 16));
	if (n) for (let k = 0; k < K; k++) {
		const r = rows.get(people[byKey[Math.floor((k + .5) / K * n)]]);
		r.c.forEach((c, j) => cen[k][c] = r.v[j]);
	}
	const lab = new Int32Array(n);
	for (let it = 0; it < 30 && n; it++) {
		let moved = 0;
		for (let i = 0; i < n; i++) {
			const { b } = nearest(cen, rows.get(people[i]));
			if (lab[i] !== b || !it) moved++;
			lab[i] = b;
		}
		for (const c of cen) c.fill(0);
		for (let i = 0; i < n; i++) {
			const r = rows.get(people[i]);
			r.c.forEach((c, j) => cen[lab[i]][c] += r.v[j]);
		}
		for (const c of cen) {
			let len = 0;
			for (const v of c) len += v * v;
			len = Math.sqrt(len) || 1;
			for (let j = 0; j < m; j++) c[j] /= len;
		}
		if (!moved) break;
	}
	const G = K + 1;
	const size = new Float64Array(G);
	for (const l of lab) size[l]++;
	size[K] = Math.max(loose, 1);
	const total = size.reduce((a, b) => a + b, 0);
	const aff = Array.from({ length: G }, () => new Float64Array(G));
	for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) {
		let sc = 0;
		for (let j = 0; j < m; j++) sc += cen[a][j] * cen[b][j];
		aff[a][b] = aff[b][a] = sc;
	}
	const R = Float64Array.from(size, (s) => Math.sqrt(COVER * s / total));
	const px = new Float64Array(G);
	const py = new Float64Array(G);
	for (let k = 0; k < G; k++) {
		const a = k * 2.39996;
		const r = .6 * Math.sqrt((k + .5) / G);
		px[k] = Math.cos(a) * r;
		py[k] = Math.sin(a) * r;
	}
	const fx = new Float64Array(G);
	const fy = new Float64Array(G);
	for (let step = 0; step < 600; step++) {
		fx.fill(0);
		fy.fill(0);
		for (let a = 0; a < G; a++) for (let b = a + 1; b < G; b++) {
			const dx = px[b] - px[a];
			const dy = py[b] - py[a];
			const d = Math.hypot(dx, dy) || 1e-6;
			const gap = R[a] + R[b] + .05;
			let f = aff[a][b] * .05 * (d - gap);
			if (d < gap) f += (d - gap) * .25;
			fx[a] += f * dx / d;
			fy[a] += f * dy / d;
			fx[b] -= f * dx / d;
			fy[b] -= f * dy / d;
		}
		for (let k = 0; k < G; k++) {
			px[k] += fx[k] - px[k] * .004;
			py[k] += fy[k] - py[k] * .004;
			const d = Math.hypot(px[k], py[k]);
			const lim = Math.max(0, 1 - R[k]);
			if (d > lim) {
				px[k] *= lim / d;
				py[k] *= lim / d;
			}
		}
	}
	let cx = 0;
	let cy = 0;
	for (let k = 0; k < G; k++) {
		cx += px[k] * size[k];
		cy += py[k] * size[k];
	}
	for (let k = 0; k < G; k++) {
		px[k] -= cx / total;
		py[k] -= cy / total;
	}
	let reach = 0;
	for (let k = 0; k < G; k++) reach = Math.max(reach, Math.hypot(px[k], py[k]) + R[k]);
	const fit = reach > 0 ? .97 / reach : 1;
	for (let k = 0; k < G; k++) {
		px[k] *= fit;
		py[k] *= fit;
		R[k] *= fit;
	}
	const bySize = Array.from({ length: K }, (_, k) => k).sort((a, b) => size[b] - size[a]);
	const label = new Array(G).fill(0);
	bySize.forEach((k, i) => label[k] = i + 1);
	label[K] = 0;
	return {
		cen,
		x: px,
		y: py,
		r: R,
		loose: K,
		label,
		related: Array.from({ length: G }, (_, a) => a === K ? [] : Array.from({ length: K }, (_, b) => b).filter((b) => b !== a && aff[a][b] > .02).sort((x, y) => aff[a][y] - aff[a][x]).slice(0, 2)),
		channels: Array.from({ length: G }, (_, k) => {
			if (k === K) return 0;
			let n = 0;
			for (const v of cen[k]) if (v > .02) n++;
			return n;
		})
	};
}
/**
* A soft spot in the person's blob (denser toward the middle, a little past the edge), leaning
* toward their second group by how strongly they belong to it.
*/
function place(l, pk, row) {
	const near = row ? nearest(l.cen, row) : null;
	const k = near && near.bs > 0 ? near.b : l.loose;
	const a = hex$1(pk, 0) * Math.PI * 2;
	const r = l.r[k] * Math.pow(hex$1(pk, 8), .6);
	let x = l.x[k] + Math.cos(a) * r;
	let y = l.y[k] + Math.sin(a) * r;
	if (near && k !== l.loose && near.b2 >= 0 && near.s2 > 0) {
		const t = LEAN * Math.min(1, near.s2 / near.bs) ** 2;
		x += (l.x[near.b2] - l.x[k]) * t;
		y += (l.y[near.b2] - l.y[k]) * t;
	}
	const d = Math.hypot(x, y);
	if (d > .99) {
		x *= .99 / d;
		y *= .99 / d;
	}
	return [
		x,
		y,
		k
	];
}
/** Group keys in label order (1 = the biggest), without the loose group. */
function groupOrder() {
	const l = layout;
	if (!l) return [];
	return l.label.map((lab, k) => [lab, k]).filter(([, k]) => k !== l.loose).sort((a, b) => a[0] - b[0]).map(([, k]) => k);
}
// src/observer/cache.ts
/**
* Wipe every local Buzz Vizz cache in one action:
* - Trace IndexedDB day store
* - Coronagraph localStorage + in-memory day history
* - Channel membership neighborhoods graph
* - Live presence/agent/human rolling rosters & event dedup ring
* - Firehose worker's persisted channel directory cache
*/
async function clearAllCaches() {
	dayHistory.clearCache();
	clearNeighborhoodsCache();
	resetLiveDedup();
	resetArtCounters();
	await Promise.all([clearCachedDays().catch(() => {}), clearFirehoseCache().catch(() => {})]);
}
// src/observer/index.ts
var IDLE_SUSPEND_MS = 6e4;
var countersStop = null;
var mountedSurfaces = 0;
var idleTimer = null;
var observerListeners = /* @__PURE__ */ new Set();
function notifyObserverListeners() {
	observerListeners.forEach((cb) => {
		try {
			cb();
		} catch {}
	});
}
function clearIdleTimer() {
	if (idleTimer !== null) {
		clearTimeout(idleTimer);
		idleTimer = null;
	}
}
/**
* Bind Buzz host services in apply(ctx) without starting any background streams,
* polling, or child processes. Observation activates only when requested.
*/
function configureObserver(relay, host, navigation) {
	const unbindBridge = configureRelayBridge(relay, host, navigation);
	const stopRelaySub = subscribeRelayState(notifyObserverListeners);
	const stopFirehoseSub = subscribeFirehoseState(notifyObserverListeners);
	const stopScopeSub = subscribeScopeChange(() => {
		resetArtCounters();
		clearNeighborhoodsCache();
		dayHistory.resetForScopeChange();
		notifyTraceCacheInvalidated();
		notifyObserverListeners();
	});
	notifyObserverListeners();
	return () => {
		clearIdleTimer();
		pauseObserving();
		stopScopeSub();
		stopFirehoseSub();
		stopRelaySub();
		unbindBridge();
		notifyObserverListeners();
	};
}
/** Start live observation (relay live stream, counters, and Firehose daemon if available). */
function startObserving() {
	clearIdleTimer();
	const wasActive = isRelayBridgeActive();
	if (!activateRelayBridge()) return;
	if (!countersStop) countersStop = startArtCounters();
	if (!wasActive) notifyObserverListeners();
}
/** Immediately suspend live observation, terminating the Firehose worker and stopping all timers. */
function pauseObserving() {
	clearIdleTimer();
	const wasActive = isRelayBridgeActive() || countersStop !== null;
	dayHistory.abort();
	cancelNeighborhoodsLoad();
	if (countersStop) {
		const stop = countersStop;
		countersStop = null;
		stop();
	}
	deactivateRelayBridge();
	if (wasActive) notifyObserverListeners();
}
/** Track mounted Buzz Vizz surfaces so closing the plugin auto-suspends after an idle grace window. */
function mountObserverSurface() {
	mountedSurfaces++;
	clearIdleTimer();
	return () => {
		mountedSurfaces = Math.max(0, mountedSurfaces - 1);
		if (mountedSurfaces === 0 && isRelayBridgeActive()) {
			clearIdleTimer();
			idleTimer = setTimeout(() => {
				idleTimer = null;
				if (mountedSurfaces === 0) pauseObserving();
			}, IDLE_SUSPEND_MS);
		}
	};
}
function getObserverState() {
	return {
		active: isRelayBridgeActive(),
		relay: getRelayState(),
		firehose: getFirehoseState(),
		relayUrl: getCurrentRelayUrl()
	};
}
function subscribeObserverState(cb) {
	observerListeners.add(cb);
	return () => {
		observerListeners.delete(cb);
	};
}
function useObserverState() {
	const [snap, setSnap] = React.useState(() => getObserverState());
	React.useEffect(() => {
		setSnap(getObserverState());
		return subscribeObserverState(() => setSnap(getObserverState()));
	}, []);
	return snap;
}
var relayObserver = {
	getState: getObserverState,
	subscribeState: subscribeObserverState,
	start: startObserving,
	pause: pauseObserving,
	pairDirectStream: async (relayUrl) => {
		startObserving();
		await pairFirehose(relayUrl);
	},
	unpairDirectStream: unpairFirehose,
	clearAllCaches,
	subscribeLive,
	queryEvents,
	queryEventsPaged,
	pollPresenceForAuthors,
	getProfileSummary,
	ensureProfiles,
	subscribeProfiles,
	listChannels,
	getChannelName,
	getChannelMeta,
	subscribeChannels,
	getTypingSnapshot,
	subscribeTyping,
	canNavigate,
	navigateToConversation
};
// src/styles.ts
var CSS = `
/* Scoped theme tokens and controls for Buzz Vizz (never modifies Buzz global styles). */
.buzz-vizz {
  --bg: #101012;
  --bg-raised: #18191b;
  --bg-hover: #222326;
  --bg-active: #2a2c30;
  --border: #2e3034;
  --text: #dcdde0;
  --muted: #85888f;
  --accent: #8299b0;
  --ok: #3fb950;
  --warn: #d29922;
  --bad: #f85149;
  --agent: #bc8cff;
  --human: #9aaab8;
  --mono: ui-monospace, "SF Mono", Menlo, monospace;
  --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  height: 100%;
  width: 100%;
  min-height: 0;
  background: var(--bg);
  color: var(--text);
  font: 13px/1.4 var(--sans);
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
  outline: none;
  container-type: inline-size;
  container-name: bv-shell;
}
.buzz-vizz *, .buzz-vizz *::before, .buzz-vizz *::after { box-sizing: border-box; }
.buzz-vizz[data-bv-theme="light"] {
  --bg: #ffffff;
  --bg-raised: #f6f8fa;
  --bg-hover: #eef1f4;
  --bg-active: #dde6f0;
  --border: #d8dee4;
  --text: #1f2328;
  --muted: #656d76;
  --accent: #0969da;
  --ok: #1a7f37;
  --warn: #9a6700;
  --bad: #cf222e;
  --agent: #8250df;
  --human: #0550ae;
}
.buzz-vizz button {
  font: inherit;
  color: inherit;
  background: var(--bg-raised);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 3px 10px;
  cursor: pointer;
}
.buzz-vizz button:hover { background: var(--bg-hover); }
.buzz-vizz button:disabled { opacity: 0.5; cursor: default; }
.buzz-vizz .muted { color: var(--muted); }
.buzz-vizz .small { font-size: 11px; }
.buzz-vizz code, .buzz-vizz pre, .buzz-vizz .mono { font-family: var(--mono); font-size: 12px; }

/* Art view. Only theme variables from styles.css. */
.art { height: 100%; display: flex; flex-direction: row; min-height: 0; }
.art-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; background: var(--bg); }
.art-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.art-readout { position: absolute; left: 16px; top: 12px; display: flex; gap: 14px; align-items: baseline; font-family: var(--mono); font-size: 14.3px; color: var(--muted); pointer-events: none; padding: 4px 10px; border-radius: 12px; background: var(--bg); }
.art-readout strong { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
.art-dot::before { content: ""; display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; background: currentColor; vertical-align: 0; }
.art-dot-human::before { background: var(--human); }
.art-dot-agent::before { background: var(--agent); }

/* Present: the vignette alone, full screen. Hints hide until the pointer moves; legends and readouts stay. */
.art-present { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; position: relative; }
.art-present > * { flex: 1 1 auto; min-height: 0; }
.art-present.on { background: var(--bg); cursor: none; }

/* Nostr card: what this vignette listens to. Kept visible in Present. */
.art-nostr { position: absolute; left: 16px; bottom: 14px; max-width: min(360px, calc(100% - 32px)); font-size: 11px; color: var(--muted); padding: 6px 10px; border-radius: 10px; background: color-mix(in srgb, var(--bg) 78%, transparent); z-index: 2; }
.art-nostr summary { cursor: pointer; font-family: var(--mono); color: var(--text); list-style: none; }
.art-nostr summary::-webkit-details-marker { display: none; }
.art-nostr-n { color: var(--agent-text, var(--agent)); font-weight: 600; }
.art-nostr ul { margin: 4px 0 0; padding: 0; list-style: none; display: grid; gap: 1px; }
.art-nostr code { font-family: var(--mono); color: var(--text); }
.art-nostr-body { margin-top: 4px; line-height: 1.4; }

/* The Buzz logo, white, bottom-left in every vignette and in Present; the Nostr card sits above it. */
.art-present > .art-logo { position: absolute; right: 16px; bottom: 14px; flex: none; z-index: 3; pointer-events: none; }
/* The minimal one-line tag everywhere (the owner's call); the full card is kept in the markup but hidden. */
.art-nostr { display: none; }
.art-nostr-tag { display: block; position: absolute; left: 16px; bottom: 14px; padding: 4px 10px; border-radius: 12px; background: var(--bg); z-index: 2; font-family: var(--mono); font-size: 14.3px; color: var(--human); pointer-events: none; white-space: nowrap; }

/* Typing's own palette. Dark: Buzz (black, white people, bee-yellow agents). Light: pure white ground, crisp ink, high-contrast golden amber for dots (3.26:1) and deep gold for text (5.44:1). */
.art-typing { --bg: #000000; --human: #f2f2f2; --agent: #ffd400; --agent-text: #ffd400; --muted: #6e6e6e; background: var(--bg); }
.buzz-vizz[data-bv-theme="light"] .art-typing { --bg: #ffffff; --human: #141414; --agent: #c48000; --agent-text: #965d00; --muted: #666666; --text: #141414; }

/* The bee: white on dark, ink on light. */
.art-logo-fill { fill: #ffffff; }
.buzz-vizz[data-bv-theme="light"] .art-logo-fill { fill: #1c1c1c; }

/* Light/dark cross-dissolve: canvases ease their own palettes; the DOM eases here (Art.tsx toggles the class). */
.art.theme-fading, .art.theme-fading * { transition: background-color 1.2s ease-in-out, color 1.2s ease-in-out, fill 1.2s ease-in-out, border-color 1.2s ease-in-out; }

/* Presence telemetry, bottom left: a pip per kind fires as one arrives, its rate on the right, the latest events above. */
.art-pt > div { display: flex; align-items: baseline; gap: 0; }
.art-pt-pip { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 8px; background: var(--agent); opacity: 0.12; align-self: center; }
.art-pt-pip.on { animation: art-pt-fire 600ms ease-out; }
@keyframes art-pt-fire { from { opacity: 1; transform: scale(1.35); } to { opacity: 0.12; transform: scale(1); } }
.art-pt-rate { margin-left: auto; padding-left: 18px; color: var(--muted); font-variant-numeric: tabular-nums; }
/* The stream runs up to the top of the stage, its oldest lines fading out up there. */
.art-nostr-tag.art-pt { top: 64px; display: flex; flex-direction: column; justify-content: flex-end; }
.art-pt-stream { display: flex !important; flex-direction: column; justify-content: flex-end; flex: 1; min-height: 0; overflow: hidden; margin-bottom: 6px; font-size: 11.5px; color: var(--muted); line-height: 1.45; -webkit-mask-image: linear-gradient(to bottom, transparent, rgba(0,0,0,0.25) 35%, #000 85%); mask-image: linear-gradient(to bottom, transparent, rgba(0,0,0,0.25) 35%, #000 85%); }
.art-pt-stream > div { flex: none; }
.art-pt-stream > div { white-space: nowrap; }
.art-pt-k { color: var(--text); display: inline-block; min-width: 5ch; }
.art-pt-agent { color: var(--agent-text, var(--agent)); }
.art-pt-what { color: var(--human); }
.art-readout-gap { margin-left: 10px; }
@media (prefers-reduced-motion: reduce) { .art-pt-pip.on { animation-duration: 1ms; } }

/* Presence hover: a neighborhood's counts beside the pointer. */
.art-hood { position: absolute; z-index: 4; pointer-events: none; font-family: var(--mono); font-size: 11.5px; line-height: 1.5; color: var(--muted); background: var(--bg); border: 1px solid color-mix(in srgb, var(--human) 22%, var(--bg)); border-radius: 8px; padding: 6px 10px; white-space: nowrap; animation: art-hood-in 180ms ease-out; }
@keyframes art-hood-in { from { opacity: 0; } }
.art-hood strong { color: var(--text); font-weight: 600; }
.art-hood-t { color: var(--human); margin-bottom: 2px; }
.art-hood strong.art-hood-agent { color: var(--agent-text, var(--agent)); }
.art-nostr-tag.art-pt { background: transparent; }
/* Presence sequence titles: one card at a time, quiet type, staggered lines that drift up into place.
   The opening card runs 5 s; a cluster's card mounts as it lights and its label lands on the snap. */
/* A light serif (New York on macOS), set apart from the app's UI type, like a film's titles. */
.art-title { position: absolute; left: 0; top: 0; width: max-content; white-space: nowrap; z-index: 3; pointer-events: none; text-align: center; font-family: var(--mono); color: var(--text); will-change: transform; }
.art-title > div { opacity: 0; animation-fill-mode: both; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
.art-title-open > div { font-size: 20px; font-weight: 400; line-height: 1.2; letter-spacing: -0.01em; animation-name: art-title-card; animation-duration: var(--dur, 5s); }
.art-title-open .art-title-l2 { animation-delay: 0.45s; animation-duration: calc(var(--dur, 5s) - 0.45s); font-size: 32px; font-style: italic; color: var(--muted); line-height: 1.3; margin-top: 8px; }
.art-title-open .art-title-l3 { animation-delay: 0.7s; animation-duration: 4.3s; color: var(--muted); font-size: 26px; line-height: 1.3; margin-top: 6px; }
.art-title-hood > div { animation-name: art-title-hood; }
.art-title-hood .art-title-k { font-size: 26px; font-weight: 500; letter-spacing: 0.32em; text-transform: uppercase; color: var(--human); margin-bottom: 14px; animation-name: art-title-track; animation-delay: 0.5s; animation-duration: 2.4s; }
.art-title-hood .art-title-n { font-size: 80px; font-weight: 200; line-height: 1.1; color: var(--muted); animation-delay: 0.6s; animation-duration: 2.3s; }
.art-title-n strong { font-weight: 400; color: var(--text); font-variant-numeric: tabular-nums; }
.art-title-hood .art-title-a { animation-delay: 0.7s; animation-duration: 2.2s; }
.art-title-a strong { color: var(--agent-text, var(--agent)); }
.art-title-hood .art-title-c { font-size: 26px; font-weight: 300; color: var(--muted); margin-top: 10px; animation-delay: 0.8s; animation-duration: 2.1s; }
@keyframes art-title-card {
  0% { opacity: 0; transform: translateY(10px); }
  14% { opacity: 1; transform: none; }
  84% { opacity: 1; transform: none; }
  96%, 100% { opacity: 0; transform: translateY(-4px); }
}
@keyframes art-title-hood {
  0% { opacity: 0; transform: translateY(12px); }
  7% { opacity: 1; transform: none; }
  88% { opacity: 1; transform: none; }
  97%, 100% { opacity: 0; transform: translateY(-4px); }
}
/* The label snaps in on the cluster's pull: quick in, its tracking closing up as the dots do. */
@keyframes art-title-track {
  0% { opacity: 0; letter-spacing: 0.7em; }
  6% { opacity: 1; letter-spacing: 0.32em; }
  88% { opacity: 1; letter-spacing: 0.3em; }
  97%, 100% { opacity: 0; letter-spacing: 0.3em; }
}
@media (prefers-reduced-motion: reduce) { .art-title > div { animation: none !important; opacity: 1; } }

/* Presence and live stages on the Typing palette (.art-typing sets --bg, --human, --agent, --muted). */
.art-live { display: flex; flex-direction: column; --text: var(--human); --border: color-mix(in srgb, var(--bg) 82%, var(--human)); --flap-a: color-mix(in srgb, var(--bg) 91%, var(--human)); --flap-b: color-mix(in srgb, var(--bg) 94%, var(--human)); }
.buzz-vizz[data-bv-theme="light"] .art-live { --border: color-mix(in srgb, var(--bg) 84%, var(--human)); --flap-a: color-mix(in srgb, var(--bg) 40%, #fff); --flap-b: color-mix(in srgb, var(--bg) 62%, #fff); }
.art-live-body { position: relative; flex: 1; min-height: 0; }
.art-live-await { position: absolute; left: 50%; top: 42%; transform: translate(-50%, -50%); display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 8px 18px; border-radius: 12px; background: var(--bg); font-family: var(--mono); font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); white-space: nowrap; pointer-events: none; animation: art-live-breathe 3.2s ease-in-out infinite; }
.art-live-await small { font-size: 11px; letter-spacing: 0.04em; text-transform: none; opacity: 0.8; }
@keyframes art-live-breathe { 50% { opacity: 0.7; } }
@media (prefers-reduced-motion: reduce) { .art-live-await { animation: none; } }

/* Drafting: fine-line plates on paper. Light is ink on cream; dark is black and white (agents in gray), red only for now and the peak. */
.drafting {
  --bg: #000; --text: #f2f2f2; --muted: #8a8a8a;
  --paper: #0a0a0a; --ink: #f2f2f2; --soft: rgba(242, 242, 242, 0.55); --faint: rgba(242, 242, 242, 0.22);
  --d-agent: #9a9a9a; --d-red: #ff5a3c;
  position: relative; flex: 1; min-height: 0; overflow: auto; background: var(--bg); color: var(--ink);
  padding: 24px 24px 40px;
  font-family: "Cal Sans", "Inter", var(--sans);
}
.buzz-vizz[data-bv-theme="light"] .drafting {
  --bg: #f1eee6; --text: #1d1d1b; --muted: #6f6b62;
  --paper: #fbfaf6; --ink: #1d1d1b; --soft: rgba(29, 29, 27, 0.55); --faint: rgba(29, 29, 27, 0.25);
  --d-agent: #2f5bd3; --d-red: #d2462f;
}
.drafting-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(440px, 1fr)); gap: 24px; max-width: 1400px; margin: 0 auto; }
.drafting-plate { margin: 0; }
.drafting-plate svg { display: block; width: 100%; height: auto; background: var(--paper); border: 1px solid var(--faint); }
.drafting-plate text { fill: var(--ink); font-family: inherit; }
.drafting-plate .d-mono { font-family: var(--mono); }
.drafting-plate .d-soft { fill: var(--soft); }
.drafting-plate .d-title { font-size: 12px; font-weight: 600; }
.drafting-plate .d-frame { fill: none; stroke: var(--soft); stroke-width: 0.5; }
.drafting-plate .d-ink { stroke: var(--ink); }
.drafting-plate .d-ring { fill: none; stroke: var(--ink); stroke-width: 1; }
.drafting-plate .d-guide { fill: none; stroke: var(--faint); stroke-width: 0.5; stroke-dasharray: 2 3; }
.drafting-plate .d-human { fill: none; stroke: var(--ink); stroke-width: 0.9; stroke-opacity: 0.6; stroke-linecap: round; }
.drafting-plate .d-agent { fill: none; stroke: var(--d-agent); stroke-width: 0.4; stroke-opacity: 0.55; stroke-linecap: round; }
.drafting-plate .d-past { stroke-opacity: 0.16; }
.drafting-plate .d-hand { stroke: var(--d-red); stroke-width: 1; }
.drafting-plate .d-hand-dot { fill: var(--d-red); }
.drafting-plate .d-paper { fill: var(--paper); }
.drafting-plate .d-ridge { fill: none; stroke: var(--ink); stroke-width: 0.8; stroke-linejoin: round; }
.drafting-plate .d-peak { fill: none; stroke: var(--d-red); stroke-width: 0.9; }
.drafting-plate .d-leader { stroke: var(--d-red); stroke-width: 0.5; stroke-dasharray: 2 2; }
.drafting-plate .d-peak-day { fill: var(--d-red); }
.drafting-status { max-width: 1400px; margin: 16px auto 0; font-family: var(--mono); font-size: 11px; color: var(--soft); }
.drafting-plate .d-bar-h { fill: none; stroke: var(--ink); stroke-opacity: 0.7; }
.drafting-plate .d-bar-a { fill: none; stroke: var(--d-agent); stroke-opacity: 0.8; }
.drafting-plate .d-past-g { opacity: 0.2; }
.drafting-wide { grid-column: 1 / -1; }
.drafting-plate .d-cell-h { fill: var(--ink); }
.drafting-plate .d-cell-a { fill: var(--d-agent); }
.drafting-plate .d-volume { fill: var(--ink); opacity: 0.12; }
/* Long section (Plotter's stroke palette: one ink, 1-unit strokes, opacity for hierarchy, dashes for meaning). */
.s-plate .s-1 { fill: none; stroke: var(--ink); stroke-width: 1; stroke-linejoin: round; }
.s-plate .s-2 { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.32; stroke-linejoin: round; }
.s-plate .s-hidden { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.32; stroke-dasharray: 3 5; }
.s-plate .s-dash { stroke-dasharray: 4 6; }
.s-plate .s-hatch { stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.18; }
.s-plate .s-center { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.14; stroke-dasharray: 8 3 1 3; }
.s-plate .s-guide { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.14; }
.s-plate .s-grid { stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.06; }
.s-plate .s-mark { fill: var(--ink); fill-opacity: 0.055; stroke: none; }
.s-plate text.s-name { font-size: 11px; font-weight: 400; fill: var(--ink); fill-opacity: 0.72; stroke: none; }
.s-plate text.s-value { font-size: 10px; font-weight: 400; fill: var(--ink); fill-opacity: 0.5; stroke: none; }
.s-plate text.s-head { font-size: 15px; font-weight: 400; fill: var(--ink); stroke: none; }
.s-plate .s-edge { stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.32; }
.s-plate .s-hatch-strong { stroke-opacity: 0.45; }
.s-plate text.s-num { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; fill: var(--ink); fill-opacity: 0.85; stroke: none; }
.s-plate text.s-dim { fill-opacity: 0.5; }
.s-plate text.s-mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.s-plate .s-pick { cursor: crosshair; }
.s-plate .corona-orbit { cursor: grab; }
.s-plate .corona-scrub { cursor: grab; }
.corona-key { display: flex; justify-content: flex-end; align-items: center; gap: 18px; height: 100%; font-size: 11px; line-height: 1; color: var(--ink); white-space: nowrap; }
.corona-key-lead { font-size: 10px; opacity: 0.5; }
.corona-key-item { display: inline-flex; align-items: center; gap: 6px; opacity: 0.72; }
.corona-key-bar { display: inline-block; width: 1px; height: 11px; background: var(--ink); }
.corona-key-bar.humans { opacity: 0.32; }
.corona-key svg path { fill: none; stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-scrub.dragging { cursor: grabbing; }
.s-plate .corona-pop { stroke: none; opacity: 0.55; }
.s-plate .corona-pop.humans { fill: var(--ink); opacity: 0.12; }
.s-plate .corona-pop-track { fill: none; }
.s-plate .corona-pop-bar { stroke: var(--ink); stroke-width: 0.6; }
.s-plate .corona-pop-bar.humans { fill: var(--ink); fill-opacity: 0.12; }
.s-plate .corona-pop-was { stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-pop-end { font-size: 10px; }
.s-plate .corona-pop-end.humans { opacity: 0.6; }
.corona-key-pop { display: inline-block; width: 10px; height: 9px; margin-right: -3px; }
.corona-key-pop.agents { background: repeating-linear-gradient(135deg, var(--ink) 0 1px, transparent 1px 3px); opacity: 0.55; }
.corona-key-pop.humans { background: var(--ink); opacity: 0.12; }
.s-plate .corona-fin { stroke: var(--ink); stroke-width: 0.6; stroke-opacity: 0.6; }
.s-plate .corona-fin.humans { fill: var(--ink); fill-opacity: 0.1; }
.s-plate .corona-pop-n { font-size: 11px; }
.s-plate .corona-disc-cap { font-family: var(--mono); font-size: 8.5px; letter-spacing: 0.24em; text-transform: uppercase; fill: var(--ink); opacity: 0.6; }
.s-plate .corona-disc-day { font-family: var(--mono); font-size: 17px; fill: var(--ink); }
.s-plate .corona-track { stroke: var(--ink); stroke-opacity: 0.3; stroke-width: 0.8; }
.s-plate .corona-now { stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-handle { fill: var(--paper); stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-grip { fill: none; stroke: var(--ink); stroke-width: 0.8; stroke-opacity: 0.6; }
.s-plate .corona-orbit:active { cursor: grabbing; }
.s-plate .corona-ring { fill: var(--paper); fill-opacity: 0.08; stroke: var(--ink); stroke-width: 1; stroke-linejoin: round; }
.s-plate .corona-slice { fill: var(--paper); fill-opacity: 0.75; stroke: none; }
/* Text over leader lines: a paper-colored outline under the glyphs clears the lines behind. */
.s-plate tspan.s-name { font-size: 11px; fill-opacity: 0.72; }
.s-plate tspan.s-value { font-size: 10px; fill-opacity: 0.5; }
.s-plate tspan.s-mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.s-plate text.s-halo { stroke: var(--paper); stroke-width: 4; stroke-linejoin: round; paint-order: stroke; }
.s-step { display: flex; justify-content: center; }
/* Coronagraph, standalone: fully desaturated, pure black (dark) or pure white (light). */
.corona-stage {
  --ink: #fff; --paper: #000; --soft: rgba(255, 255, 255, 0.55); --faint: rgba(255, 255, 255, 0.22);
  flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center;
  background: var(--paper); color: var(--ink); padding: 8px 24px 72px; font-family: "Cal Sans", "Inter", var(--sans);
}
.buzz-vizz[data-bv-theme="light"] .corona-stage { --ink: #000; --paper: #fff; --soft: rgba(0, 0, 0, 0.55); --faint: rgba(0, 0, 0, 0.22); }
/* Coronagraph: no text selection (it is dragged and clicked, not read like a page), and in dark
   mode a brighter people fill and agents hatch: on black the light defaults all but vanish. */
.corona-plate, .corona-stage { -webkit-user-select: none; user-select: none; }
.buzz-vizz[data-bv-theme="dark"] .corona-plate .s-mark { fill-opacity: 0.2; }
.buzz-vizz[data-bv-theme="dark"] .corona-plate .s-hatch-strong { stroke-opacity: 0.85; }
.corona-stage .corona { margin: 0; width: 100%; height: 100%; display: flex; }
.corona-stage .corona > svg { flex: 1; width: 100%; height: 100%; border: none; background: var(--paper); outline: none; }
.s-plate { position: relative; }
.corona-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; color: var(--ink); }
.corona-title { display: flex; flex-direction: column; gap: 6px; }
.corona-title-name { font-size: 22px; line-height: 1.1; letter-spacing: -0.01em; }
.corona-title-sub { font-size: 11px; opacity: 0.55; }
.corona-toggle .corona-dates { align-items: flex-end; text-align: right; }
.corona-grid-head { padding: 28px 20px 0; }
/* On the Drafting plate the disk sits high, so the dates go top right, over the reading. */
.corona-dates { all: unset; cursor: pointer; display: inline-flex; flex-direction: column; align-items: flex-start; gap: 4px; color: var(--ink); background: transparent; }
.corona-dates-v { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 20px; letter-spacing: -0.01em; line-height: 1.1; }
.corona-dates-sub { display: inline-flex; align-items: baseline; gap: 10px; font-size: 11px; }
.corona-dates-n { opacity: 0.5; }
.corona-dates-c { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--faint); opacity: 0.72; }
.corona-dates:hover .corona-dates-c, .corona-dates:focus-visible .corona-dates-c { opacity: 1; text-decoration-color: currentColor; }
.s-plate .corona-shape { cursor: pointer; outline: none; }
.s-plate .corona-plane { fill: var(--ink); fill-opacity: 0.012; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 0.6; }
.s-plate .corona-plane:not(.near) + text { opacity: 0.55; }
.s-plate .corona-dateline { fill: none; stroke: var(--ink); stroke-width: 0.8; stroke-opacity: 0.3; }
.s-plate .corona-spike { fill: none; stroke: var(--ink); stroke-opacity: 0.5; stroke-width: 0.6; }
.s-plate .corona-spike.past { stroke-opacity: var(--spike-past, 0.08); }
.s-plate .corona-ctl { cursor: pointer; outline: none; }
.s-plate .corona-ctl path { fill: none; stroke: var(--ink); stroke-width: 1.1; stroke-linejoin: round; stroke-linecap: round; stroke-opacity: 0.35; transition: stroke-opacity 0.15s; }
.s-plate .corona-ctl:hover path, .s-plate .corona-ctl:focus-visible path, .s-plate .corona-ctl.on path { stroke-opacity: 1; }
.s-plate .corona-shape :is(circle, ellipse, path) { fill: none; stroke: var(--ink); stroke-width: 0.9; stroke-linejoin: round; stroke-opacity: 0.22; transition: stroke-opacity 0.15s; }
.s-plate .corona-shape:hover :is(circle, ellipse, path), .s-plate .corona-shape:focus-visible :is(circle, ellipse, path) { stroke-opacity: 0.5; }
.s-plate .corona-shape.on :is(circle, ellipse, path) { stroke-opacity: 1; }
.corona-has-grid { overflow: auto; }
.corona-stage .corona.corona-has-grid { display: block; }
.corona-grid { width: 100%; margin: 0 auto; padding: 28px 20px 28px; color: var(--ink); }
/* Months on the left, three across (two, then one, as the window narrows); notable days in a rail. */
.corona-body { display: flex; align-items: flex-start; gap: 36px; }
.corona-months { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 48px 44px; }
@media (max-width: 1000px) { .corona-months { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) { .corona-body { flex-direction: column; } .corona-months { grid-template-columns: minmax(0, 1fr); } .corona-notes { width: 100%; position: static; } }
.corona-month header { display: flex; flex-direction: column; gap: 3px; padding: 0 2px 8px; border-bottom: 0.5px solid var(--faint); margin-bottom: 6px; }
.corona-month-name { font-size: 18px; }
.corona-month-sum { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 10px; opacity: 0.5; white-space: nowrap; }
.corona-month-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.corona-month-dow { font-size: 10px; opacity: 0.4; text-align: center; padding-bottom: 2px; }
.corona-cell { all: unset; cursor: pointer; position: relative; display: block; aspect-ratio: 1; transition: opacity 0.15s; }
.corona-cell svg { position: absolute; z-index: 1; inset: 4%; width: 92%; height: 92%; overflow: visible; border: none !important; background: none !important; }
.corona-cell > span { position: absolute; z-index: 2; top: 3px; left: 4px; font-family: var(--mono); font-size: 9px; opacity: 0.45; line-height: 1; }
.corona-cell.none > span { opacity: 0.2; }
/* Selection is a quiet band of tone across the chosen days, a shade deeper at its two ends;
   days outside it only step back a little, so the calendar stays whole. */
/* Nothing behind any day: the drawings carry the selection. In range, full ink; outside it, a soft gray line. */
.corona-cell svg { transition: opacity 0.15s; }
.corona-months.ranged .corona-cell.out svg { opacity: 0.38; }
.corona-months.ranged .corona-cell.out > span { opacity: 0.35; }
.corona-months .corona-cell:not(.none):hover svg { opacity: 1; }
.corona-months .corona-cell:not(.none):hover > span { opacity: 1; }
.corona-cell.in > span { opacity: 0.7; }
.corona-cell.on > span { opacity: 1; font-weight: 600; }
.corona-cell::before { content: ""; position: absolute; inset: 0; pointer-events: none; border: 0 solid var(--faint); }
.corona-cell.e-t::before { border-top-width: 1px; }
.corona-cell.e-r::before { border-right-width: 1px; }
.corona-cell.e-b::before { border-bottom-width: 1px; }
.corona-cell.e-l::before { border-left-width: 1px; }
.corona-cell.noted > span::after { content: " ◆"; }
.corona-range { display: flex; align-items: baseline; gap: 16px; padding: 0 2px 22px; font-size: 11px; }
.corona-range-dates { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; opacity: 1; }
.corona-range-n { font-size: 10px; opacity: 0.5; margin-left: 10px; }
.corona-range-hint { flex: 1; color: var(--soft); font-size: 10px; }
.corona-range-hint .corona-range-dates { color: var(--ink); }
.corona-notes { width: 230px; flex: none; position: sticky; top: 12px; font-size: 11.5px; }
.corona-notes header { display: flex; flex-direction: column; gap: 3px; padding: 0 2px 8px; border-bottom: 0.5px solid var(--faint); margin-bottom: 8px; }
.corona-notes-list { display: flex; flex-direction: column; gap: 2px; }
.corona-notes button { all: unset; cursor: pointer; display: flex; gap: 12px; padding: 5px 4px; opacity: 0.9; min-width: 0; line-height: 1.35; }
.corona-notes button.out { opacity: 0.5; }
.corona-notes button:hover { background: color-mix(in srgb, var(--ink) 6%, transparent); opacity: 1; }
.corona-notes-day { font-family: var(--mono); font-variant-numeric: tabular-nums; width: 54px; flex: none; opacity: 0.6; }
.corona-notes-t { display: flex; flex-direction: column; min-width: 0; }
.corona-ns { vector-effect: non-scaling-stroke; }
.drafting-plate:not(.corona) .corona-grid { padding-top: 28px; background: var(--paper); border: 1px solid var(--faint); max-width: none; }
.drafting-plate svg.corona-defs { position: absolute; width: 0; height: 0; border: none; }
/* The Nostr tag in the Coronagraph's own ink, like the rest of the drawing. */
.corona-stage .art-nostr-tag, .corona-stage .art-nostr-tag .art-nostr-n { color: var(--ink); background: transparent; }
.corona-dates.corona-dates-line { flex-direction: row; align-items: center; gap: 12px; height: 100%; font-size: 11px; line-height: 1; white-space: nowrap; }
.corona-dates-line .corona-dates-v { font-size: 12px; }
.corona-range-line-wrap { display: inline-flex; align-items: center; gap: 14px; height: 100%; }
.s-plate .corona-title-svg { font-size: 22px; font-weight: 400; letter-spacing: -0.01em; fill: var(--ink); stroke: none; }
.s-plate .corona-dates-svg { cursor: pointer; outline: none; }
.s-plate .corona-dates-svg-text { font-size: 11px; fill: var(--ink); stroke: none; }
.s-plate .corona-dates-svg-v { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; letter-spacing: -0.01em; fill: var(--ink); }
.s-plate .corona-dates-svg-n { font-size: 11px; fill: var(--ink); fill-opacity: 0.5; }
.s-plate .corona-dates-svg-c { font-size: 11px; fill: var(--ink); fill-opacity: 0.72; text-decoration: underline; text-underline-offset: 3px; transition: fill-opacity 0.15s; }
.s-plate .corona-dates-svg:hover .corona-dates-svg-c, .s-plate .corona-dates-svg:focus-visible .corona-dates-svg-c { fill-opacity: 1; }
.s-plate .corona-key-svg-mark { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.72; }
.s-plate .corona-key-svg-text { font-size: 11px; fill: var(--ink); fill-opacity: 0.72; stroke: none; }
.s-plate .corona-loading-svg { font-family: var(--mono); font-size: 10.5px; fill: var(--ink); fill-opacity: 0.55; stroke: none; }
.corona-toggle { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.corona-loading { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 10.5px; color: var(--soft); white-space: nowrap; }
.corona-loading-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ink); opacity: 0.65; animation: corona-pulse 1.4s ease-in-out infinite; }
@keyframes corona-pulse { 50% { opacity: 0.18; } }
@media (prefers-reduced-motion: reduce) { .corona-loading-dot { animation: none; } }
/* A notable day's label that was waiting for room fades in as the playhead or the pointer reaches it. */
.s-plate .corona-callout { animation: corona-in 0.25s ease-out; }
@keyframes corona-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .s-plate .corona-callout { animation: none; } }
`;
var SHELL_CSS = `
/* Buzz Vizz native top navigation and side-panel layout (inherits Buzz design tokens) */
.buzz-vizz.bv-shell {
  --bv-font-display: "Avenir Next", "Futura", "Century Gothic", "Helvetica Neue", var(--font-sans, var(--sans));
  --bv-font-tech: "IBM Plex Mono", "SF Mono", var(--font-mono, ui-monospace, Menlo, monospace);
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-height: 100%;
  width: 100%;
  min-width: 0;
  background: var(--surface-panel, var(--bg));
  color: var(--text-standard, var(--text));
  font-family: var(--bv-font-display);
}
.buzz-vizz .bv-chrome {
  flex: none;
  display: flex;
  flex-direction: column;
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 46px;
  padding: 0 18px;
  border-bottom: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-bar-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex: none;
}
.buzz-vizz .bv-bar-sep {
  width: 1px;
  height: 16px;
  background: var(--border-standard, var(--border));
  flex: none;
  opacity: 0.75;
  margin: 0 2px;
}
.buzz-vizz .bv-nav {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  flex: 0 1 auto;
}
.buzz-vizz .bv-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 46px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-subtle, var(--muted));
  padding: 0 11px;
  font-family: var(--bv-font-display);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.12s ease;
}
.buzz-vizz .bv-tab:hover {
  background: transparent;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-tab.on {
  background: transparent;
  color: var(--text-standard, var(--text));
  font-weight: 600;
}
.buzz-vizz .bv-tab.on::after {
  content: "";
  position: absolute;
  left: 11px;
  right: 11px;
  bottom: -1px;
  height: 1.5px;
  background: var(--text-standard, var(--text));
}
.buzz-vizz .bv-subbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-height: 38px;
  padding: 5px 18px;
  border-bottom: 1px solid var(--border-standard, var(--border));
  background: color-mix(in srgb, var(--surface-inset, var(--bg)) 48%, var(--surface-panel, var(--bg)));
}
.buzz-vizz .bv-subbar .bv-sub-sep,
.buzz-vizz .bv-subbar .bv-bar-sep {
  width: 1px;
  height: 14px;
  background: var(--border-standard, var(--border));
  opacity: 0.7;
  flex: none;
  margin: 0 2px;
}
.buzz-vizz .bv-subbar .bv-btn {
  height: 26px;
  padding: 0 10px;
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.06em;
  border-radius: 5px;
}
.buzz-vizz .bv-subbar .bv-trace-seg,
.buzz-vizz .bv-subbar .bv-str-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  height: 28px;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-subbar .bv-trace-seg-btn,
.buzz-vizz .bv-subbar .bv-str-seg .bv-btn {
  height: 22px;
  padding: 0 9px;
  border-radius: 4px;
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.05em;
}
.buzz-vizz .bv-subbar .bv-str-seg .bv-btn.on {
  background: var(--surface-elevated, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.buzz-vizz .bv-subbar .bv-date-trigger {
  height: 26px;
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.04em;
  border-radius: 5px;
}
.buzz-vizz .bv-subbar .bv-sound-btn {
  width: auto;
  height: 26px;
  padding: 0 10px;
  gap: 6px;
  border-radius: 5px;
  border: 0;
  font-family: var(--bv-font-tech);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.04em;
}
.buzz-vizz .bv-subbar .bv-sound-vol {
  height: 26px;
  border-radius: 6px;
}
.buzz-vizz .bv-tab:focus-visible,
.buzz-vizz .bv-btn:focus-visible,
.buzz-vizz .bv-trace-seg-btn:focus-visible,
.buzz-vizz .bv-date-trigger:focus-visible,
.buzz-vizz .bv-cal-nav:focus-visible,
.buzz-vizz .bv-cal-day:focus-visible,
.buzz-vizz .bv-cal-quick:focus-visible,
.buzz-vizz .bv-fh-pill:focus-visible {
  outline: 2px solid var(--border-focus, var(--accent));
  outline-offset: 2px;
}
.buzz-vizz .bv-actions {
  flex: 1 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  padding: 0 13px;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  border: 0;
  color: var(--text-subtle, var(--muted));
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-btn:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-btn.on {
  background: var(--affordance-selected, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
}
.buzz-vizz .bv-btn:disabled {
  color: var(--text-unavailable, var(--muted));
  opacity: 0.42;
  cursor: default;
}
.buzz-vizz .bv-stage {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}
.buzz-vizz.bv-compact {
  flex: 1 1 auto;
  height: 100%;
  min-height: 100%;
}
.buzz-vizz.bv-compact .bv-bar {
  min-height: 40px;
  padding: 4px 10px;
  gap: 6px 8px;
}
.buzz-vizz.bv-compact .bv-nav-group {
  flex: 1 1 auto;
  max-width: 100%;
  gap: 4px;
}
.buzz-vizz.bv-compact .bv-nav {
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: 0 2px;
}
.buzz-vizz.bv-compact .bv-tab {
  height: 32px;
  padding: 0 7px;
  font-size: 10px;
  letter-spacing: 0.08em;
}
.buzz-vizz.bv-compact .bv-tab.on::after {
  left: 7px;
  right: 7px;
}
.buzz-vizz.bv-compact .bv-subbar {
  padding: 5px 10px;
  gap: 6px;
}
.buzz-vizz.bv-compact .bv-type-bar {
  height: auto;
  min-height: 36px;
  padding: 6px 10px;
  gap: 6px 8px;
  flex-wrap: wrap;
  overflow-x: visible;
}
.buzz-vizz.bv-compact .bv-type-bar-items {
  flex-wrap: wrap;
  gap: 4px;
}
.buzz-vizz.bv-compact .bv-plate-colophon {
  padding: 6px 10px 8px;
  gap: 4px 10px;
  font-size: 10px;
}
.buzz-vizz.bv-compact .bv-plate-col-hint {
  display: none;
}
@container bv-shell (max-width: 560px) {
  .buzz-vizz .bv-bar {
    min-height: 40px;
    padding: 4px 10px;
    gap: 6px 8px;
  }
  .buzz-vizz .bv-nav-group {
    flex: 1 1 auto;
    max-width: 100%;
    gap: 4px;
  }
  .buzz-vizz .bv-nav {
    flex: 1 1 auto;
    flex-wrap: wrap;
    gap: 0 2px;
  }
  .buzz-vizz .bv-tab {
    height: 32px;
    padding: 0 7px;
    font-size: 10px;
    letter-spacing: 0.08em;
  }
  .buzz-vizz .bv-tab.on::after {
    left: 7px;
    right: 7px;
  }
  .buzz-vizz .bv-subbar {
    padding: 5px 10px;
    gap: 6px;
  }
  .buzz-vizz .bv-type-bar {
    height: auto;
    min-height: 36px;
    padding: 6px 10px;
    gap: 6px 8px;
    flex-wrap: wrap;
    overflow-x: visible;
  }
  .buzz-vizz .bv-type-bar-items {
    flex-wrap: wrap;
    gap: 4px;
  }
  .buzz-vizz .bv-plate-colophon {
    padding: 6px 10px 8px;
    gap: 4px 10px;
    font-size: 10px;
  }
  .buzz-vizz .bv-plate-col-hint {
    display: none;
  }
}
.buzz-vizz.bv-compact .bv-subbar {
  padding: 5px 14px;
}
.buzz-vizz.bv-compact .bv-stage {
  min-height: 420px;
}
.buzz-vizz.bv-compact .art-readout {
  left: 10px;
  top: 8px;
  font-size: 12px;
  gap: 10px;
}
.buzz-vizz.bv-compact .corona-stage {
  padding: 6px 10px 36px;
}
.buzz-vizz.bv-compact .art-present > .art-logo {
  right: 10px;
  bottom: 10px;
}
.buzz-vizz.bv-compact .art-nostr-tag {
  left: 10px;
  bottom: 10px;
  font-size: 12px;
}
.buzz-vizz .bv-obs-wrap {
  margin-left: auto;
  position: relative;
  display: inline-flex;
  align-items: center;
}
.buzz-vizz .bv-fh-pill {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 28px;
  font-family: var(--font-sans, var(--sans));
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  padding: 0 11px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-subtle, var(--muted));
  white-space: nowrap;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-obs-wrap .bv-fh-pill {
  margin-left: 0;
}
.buzz-vizz .bv-fh-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.65;
  margin-left: 1px;
  transition: transform 0.14s ease;
}
.buzz-vizz .bv-fh-pill[aria-expanded="true"] .bv-fh-caret {
  transform: rotate(180deg);
}
.buzz-vizz .bv-obs-menu {
  --bv-pop-radius: var(--radius-row, 1rem);
  --bv-pop-inset: 6px;
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  min-width: 216px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--bv-pop-inset);
  background: var(--surface-popover, var(--surface-elevated, var(--bg-raised)));
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--bv-pop-radius);
  z-index: 30;
  font-family: var(--font-sans, var(--sans));
  font-size: var(--text-body-sm, 12.5px);
  box-shadow: var(--shadow-panel, var(--elevation-popover, 0 12px 32px rgba(0, 0, 0, 0.28)));
}
.buzz-vizz .bv-obs-meta {
  padding: 6px 10px 8px;
  margin-bottom: 3px;
  color: var(--text-metadata, var(--muted));
  font-size: var(--text-caption, 11px);
  border-bottom: 1px solid var(--border-standard, var(--border));
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-obs-item {
  appearance: none;
  background: transparent;
  border: 0;
  border-radius: max(0px, calc(var(--bv-pop-radius) - var(--bv-pop-inset) - 1px));
  min-height: 32px;
  padding: 6px 10px;
  text-align: left;
  font-family: var(--font-sans, var(--sans));
  font-size: var(--text-body-sm, 12.5px);
  color: var(--text-standard, var(--text));
  cursor: pointer;
}
.buzz-vizz .bv-obs-item:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
}
.buzz-vizz .bv-obs-item.danger {
  color: var(--text-danger, var(--bad));
}
.buzz-vizz .bv-fh-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-metadata, var(--muted));
  flex: none;
}
.buzz-vizz .bv-fh-pill.live {
  color: var(--text-standard, var(--text));
  border-color: var(--border-standard, var(--border));
  background: transparent;
}
.buzz-vizz .bv-fh-pill.live:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-fh-pill.live .bv-fh-dot {
  background: var(--icon-success, var(--ok));
}
.buzz-vizz .bv-fh-pill.busy .bv-fh-dot {
  background: var(--warn);
  animation: corona-pulse 1.2s ease-in-out infinite;
}
.buzz-vizz .bv-fh-pill.cta {
  color: var(--text-on-prominent, #ffffff);
  border-color: transparent;
  background: var(--affordance-prominent, var(--accent));
  font-weight: 600;
}
.buzz-vizz .bv-fh-pill.cta:hover {
  background: var(--affordance-prominent-hover, color-mix(in srgb, var(--accent) 88%, #000));
}
.buzz-vizz .bv-fh-pill.cta .bv-fh-dot {
  background: currentColor;
  opacity: 0.85;
}
.buzz-vizz .bv-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border-standard, var(--border));
  background: var(--surface-elevated, var(--bg-raised));
  color: var(--text-standard, var(--text));
  font-size: var(--text-body-sm, 12px);
  line-height: 1.4;
}
.buzz-vizz .bv-banner.error {
  background: color-mix(in srgb, var(--warn) 10%, var(--surface-elevated, var(--bg-raised)));
}
.buzz-vizz .bv-banner-copy {
  min-width: 0;
}
.buzz-vizz .bv-banner-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.buzz-vizz .bv-banner-btn {
  height: 26px;
  background: var(--affordance-prominent, var(--accent));
  color: var(--text-on-prominent, #ffffff);
  border-color: transparent;
  border-radius: var(--radius-capsule, 999px);
  font-weight: 600;
  padding: 0 12px;
  font-size: 12px;
}
.buzz-vizz .bv-banner-btn:hover {
  background: var(--affordance-prominent-hover, color-mix(in srgb, var(--accent) 88%, #000));
}
.buzz-vizz .bv-banner-dismiss {
  border: none;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-size: 15px;
  line-height: 1;
  padding: 2px 7px;
}
.buzz-vizz .bv-banner-dismiss:hover {
  color: var(--text-standard, var(--text));
  background: var(--affordance-row-hover, var(--bg-hover));
}

/* ─── Buzz Vizz Trace (Whole-Relay Neural Connectome) ─── */
.buzz-vizz .bv-trace-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 3px;
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--radius-capsule, 999px);
  background: var(--surface-inset, var(--bg-raised));
}
.buzz-vizz .bv-trace-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-subtle, var(--muted));
  padding: 0 12px;
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-trace-seg-btn:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-trace-seg-btn:disabled {
  opacity: 0.3;
  cursor: default;
}
.buzz-vizz .bv-trace-seg-btn.on {
  background: var(--surface-elevated, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.buzz-vizz .bv-day-group {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.buzz-vizz .bv-day-today-btn {
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-inset, var(--bg-raised));
  color: var(--text-standard, var(--text));
  padding: 0 13px;
}
.buzz-vizz .bv-day-today-btn:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-day-today-btn:disabled {
  background: transparent;
  border-color: var(--border-standard, var(--border));
  color: var(--text-metadata, var(--muted));
  opacity: 0.55;
}
.buzz-vizz .bv-day-step {
  width: 26px;
  padding: 0;
  font-size: 14px;
  line-height: 1;
}
.buzz-vizz .bv-date-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 24px;
  width: 118px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.buzz-vizz .bv-date-trigger:hover,
.buzz-vizz .bv-date-trigger.on {
  background: var(--affordance-row-hover, var(--bg-hover));
}
.buzz-vizz .bv-date-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-date-caret {
  font-size: 9px;
  color: var(--text-subtle, var(--muted));
  flex: none;
}
.buzz-vizz .bv-cal-pop {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: 268px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--surface-popover, var(--surface-elevated, var(--bg-raised)));
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--radius-row, 1rem);
  box-shadow: var(--shadow-panel, var(--elevation-popover, 0 12px 32px rgba(0, 0, 0, 0.3)));
  z-index: 40;
  font-family: var(--font-sans, var(--sans));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.buzz-vizz .bv-cal-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cal-nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-size: 15px;
  line-height: 1;
}
.buzz-vizz .bv-cal-nav:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cal-nav:disabled {
  opacity: 0.28;
  cursor: default;
}
.buzz-vizz .bv-cal-dow {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}
.buzz-vizz .bv-cal-day {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  transition: background-color 0.1s ease, color 0.1s ease;
}
.buzz-vizz .bv-cal-day.out {
  color: var(--text-metadata, var(--muted));
  opacity: 0.6;
}
.buzz-vizz .bv-cal-day.today:not(.on) {
  border-color: var(--border-prominent, var(--border));
  font-weight: 600;
}
.buzz-vizz .bv-cal-day:hover:not(:disabled):not(.on) {
  background: var(--affordance-row-hover, var(--bg-hover));
}
.buzz-vizz .bv-cal-day.on {
  background: var(--surface-inverse, var(--text));
  color: var(--text-inverse, var(--bg));
  font-weight: 600;
  opacity: 1;
}
.buzz-vizz .bv-cal-day:disabled {
  opacity: 0.24;
  cursor: default;
}
.buzz-vizz .bv-cal-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border-standard, var(--border));
}
.buzz-vizz .bv-cal-quick {
  flex: 1;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: var(--affordance-subtle, var(--bg-hover));
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}
.buzz-vizz .bv-cal-quick:hover:not(:disabled) {
  background: var(--affordance-subtle-hover, var(--bg-active));
}
.buzz-vizz .bv-cal-quick:disabled {
  opacity: 0.38;
  cursor: default;
}

/* ─── Buzz Vizz Trace (24-Hour Bare Gestural Plates: Score · Dial · Cascade) ─── */
.buzz-vizz .bv-plate-root {
  --pl-paper: #000000;
  --pl-ink: #f2f2f2;
  --pl-soft: rgba(242, 242, 242, 0.56);
  --pl-faint: rgba(242, 242, 242, 0.22);
  --pl-rule: rgba(242, 242, 242, 0.14);
  --pl-agent: #ffd400;
  --pl-cite: #8299b0;
  --pl-now: #ff5a3c;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  height: 100%;
  width: 100%;
  display: flex;
  background: var(--pl-paper);
  color: var(--pl-ink);
  user-select: none;
  -webkit-user-select: none;
}
.buzz-vizz[data-bv-theme="light"] .bv-plate-root {
  --pl-paper: #ffffff;
  --pl-ink: #141414;
  --pl-soft: rgba(20, 20, 20, 0.58);
  --pl-faint: rgba(20, 20, 20, 0.22);
  --pl-rule: rgba(20, 20, 20, 0.14);
  --pl-agent: #b57400;
  --pl-cite: #0969da;
  --pl-now: #d2462f;
}

.buzz-vizz .bv-plate-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--pl-paper);
}

.buzz-vizz .bv-type-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 18px;
  height: 42px;
  border-bottom: 1px solid var(--pl-rule);
  background: var(--pl-paper);
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  overflow-x: auto;
  scrollbar-width: none;
}
.buzz-vizz .bv-type-bar::-webkit-scrollbar {
  display: none;
}
.buzz-vizz .bv-type-bar-label {
  flex: none;
  font-family: var(--mono);
  font-size: 10.5px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--pl-soft);
}
.buzz-vizz .bv-type-bar-items {
  display: flex;
  align-items: center;
  gap: 6px;
}
.buzz-vizz .bv-type-btn {
  appearance: none;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--pl-soft);
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  height: 28px;
  padding: 0 11px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}
.buzz-vizz .bv-type-btn:hover {
  background: var(--affordance-subtle-hover, color-mix(in srgb, var(--pl-ink) 8%, transparent));
  color: var(--pl-ink);
}
.buzz-vizz .bv-type-btn.on {
  background: var(--affordance-selected, color-mix(in srgb, var(--pl-ink) 14%, transparent));
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-type-btn.empty {
  opacity: 0.42;
}
.buzz-vizz .bv-type-btn-count {
  font-family: var(--mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.68;
}
.buzz-vizz .bv-type-bar-redact {
  margin-left: auto;
  flex: none;
  font-family: var(--mono);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--pl-now);
  white-space: nowrap;
}

.buzz-vizz .bv-plate-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  width: 100%;
  overflow: hidden;
  background: var(--pl-paper);
}

.buzz-vizz .bv-plate-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  cursor: crosshair;
  touch-action: none;
}
.buzz-vizz .bv-plate-canvas.has-hit {
  cursor: pointer;
}
.buzz-vizz .bv-plate-canvas.is-loading {
  opacity: 0;
  pointer-events: none;
}

.buzz-vizz .bv-plate-note-tr {
  position: absolute;
  top: 10px;
  right: 16px;
  z-index: 4;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-loading {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-plate-find {
  position: absolute;
  top: 10px;
  right: 16px;
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 5px 8px;
  background: var(--pl-paper);
  border: 1px solid var(--pl-faint);
}
.buzz-vizz .bv-plate-find-input {
  width: 240px;
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--pl-faint);
  color: var(--pl-ink);
  font-family: var(--mono);
  font-size: 11px;
  padding: 2px 4px;
  outline: none;
}
.buzz-vizz .bv-plate-find-input:focus {
  border-bottom-color: var(--pl-ink);
}
.buzz-vizz .bv-plate-find-err {
  flex-basis: 100%;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--pl-now);
}

.buzz-vizz .bv-plate-empty {
  position: absolute;
  left: 50%;
  top: 46%;
  transform: translate(-50%, -50%);
  pointer-events: none;
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--pl-soft);
  text-align: center;
}

/* Pure loading step: crisp 24-hour slice progress bar */
.buzz-vizz .bv-plate-loader {
  position: absolute;
  left: 50%;
  top: 47%;
  transform: translate(-50%, -50%);
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: min(440px, calc(100% - 48px));
  pointer-events: none;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-plate-loader-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--pl-ink);
}
.buzz-vizz .bv-plate-loader-slices {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
  width: 100%;
}
.buzz-vizz .bv-plate-slice {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.buzz-vizz .bv-plate-slice-bar {
  display: block;
  width: 100%;
  height: 3px;
  background: var(--pl-rule);
  transition: background-color 140ms ease, opacity 140ms ease;
}
.buzz-vizz .bv-plate-slice.is-loading .bv-plate-slice-bar {
  background: var(--pl-agent);
  opacity: 0.72;
}
.buzz-vizz .bv-plate-slice.is-done .bv-plate-slice-bar {
  background: var(--pl-ink);
}
.buzz-vizz .bv-plate-slice.is-error .bv-plate-slice-bar {
  background: var(--pl-now);
}
.buzz-vizz .bv-plate-slice-lbl {
  font-size: 9px;
  color: var(--pl-soft);
  opacity: 0.72;
}
.buzz-vizz .bv-plate-slice.is-done .bv-plate-slice-lbl {
  color: var(--pl-ink);
  opacity: 0.84;
}
.buzz-vizz .bv-plate-loader-meta {
  font-size: 10.5px;
  color: var(--pl-soft);
}

/* Bare on-sheet bottom colophon (in flex flow below the canvas so it never overlaps Dial or Cascade) */
.buzz-vizz .bv-plate-colophon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px 14px;
  flex-wrap: wrap;
  padding: 7px 18px 9px;
  border-top: 1px solid color-mix(in srgb, var(--pl-rule) 75%, transparent);
  background: var(--pl-paper);
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-plate-col-stat strong {
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-plate-col-key {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}
.buzz-vizz .bv-plate-key-h {
  color: var(--pl-ink);
  opacity: 0.78;
}
.buzz-vizz .bv-plate-key-a {
  color: var(--pl-agent);
}
.buzz-vizz .bv-plate-key-c {
  color: var(--pl-cite);
}
.buzz-vizz .bv-plate-key-rings {
  border-left: 1px solid var(--pl-rule);
  padding-left: 10px;
  color: var(--pl-soft);
}

/* Coronagraph calendar header, bare date range picker (no boxy button fill), classic ← Back, and high-contrast Every day button */
.buzz-vizz .corona-dates,
.buzz-vizz .corona-dates:hover {
  background: transparent;
  border: 0;
  border-radius: 0;
  padding: 0;
  color: var(--ink);
}
.buzz-vizz .corona-heading-grid {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}
.buzz-vizz .corona-grid-left {
  display: inline-flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.buzz-vizz .corona-back-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px 0 10px;
  border: 1px solid var(--faint);
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font-family: var(--font-sans, var(--sans));
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
.buzz-vizz .corona-back-btn:hover {
  background: color-mix(in srgb, var(--ink) 10%, transparent);
  border-color: var(--soft);
}
.buzz-vizz .corona-back-arrow {
  font-size: 15px;
  line-height: 1;
}
.buzz-vizz .corona-dates-readout {
  display: inline-flex;
  align-items: baseline;
  gap: 10px;
  background: transparent;
  color: var(--ink);
}
.buzz-vizz .corona-dates-readout .corona-dates-v {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 15px;
  font-weight: 500;
  color: var(--ink);
}
.buzz-vizz .corona-dates-readout .corona-dates-n {
  font-size: 12px;
  color: var(--soft);
  opacity: 1;
}
.buzz-vizz .corona-everyday-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--soft);
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
.buzz-vizz .corona-everyday-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ink) 12%, transparent);
  border-color: var(--ink);
}
.buzz-vizz .corona-everyday-btn:disabled {
  color: var(--soft);
  border-color: var(--faint);
  opacity: 0.72;
  cursor: default;
}
.buzz-vizz .corona-cell,
.buzz-vizz .corona-cell:hover,
.buzz-vizz .corona-notes button {
  background: transparent;
  border: 0;
  border-radius: 0;
}
.buzz-vizz .corona-cell,
.buzz-vizz .corona-cell:hover {
  padding: 0;
}
.buzz-vizz .corona-notes button:hover {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}
.buzz-vizz .bv-plate-key-b {
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-col-hint {
  opacity: 0.65;
}

/* Bare on-sheet pinned trace caption (museum-plate hairline footer, zero card box) */
.buzz-vizz .bv-plate-caption {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 18px 11px;
  background: color-mix(in srgb, var(--pl-paper) 94%, transparent);
  border-top: 1px solid var(--pl-rule);
  user-select: text;
  -webkit-user-select: text;
}
.buzz-vizz .bv-plate-caption.hover-preview {
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}
.buzz-vizz .bv-plate-cap-role {
  font-weight: 400;
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-cap-facts {
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-plate-cap-hint {
  margin-left: auto;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--pl-soft);
  opacity: 0.7;
}
.buzz-vizz .bv-plate-cap-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  font-family: var(--mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-plate-cap-step {
  color: var(--pl-now);
  font-weight: 600;
}
.buzz-vizz .bv-plate-cap-clock {
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-cap-ch {
  color: var(--pl-cite);
  font-weight: 500;
}
.buzz-vizz .bv-plate-cap-who {
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-plate-cap-who.agent {
  color: var(--pl-agent);
}
.buzz-vizz .bv-plate-cap-rel {
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-cap-rel.cite {
  color: var(--pl-cite);
}
.buzz-vizz .bv-plate-cap-meta {
  color: var(--pl-soft);
  opacity: 0.78;
}
.buzz-vizz .bv-plate-cap-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-plate-inline-btn {
  appearance: none;
  border: none;
  border-radius: 0;
  background: transparent;
  padding: 1px 2px;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-color: var(--pl-faint);
  cursor: pointer;
}
.buzz-vizz .bv-plate-inline-btn:hover:not(:disabled) {
  background: transparent;
  color: var(--pl-ink);
  text-decoration-color: currentColor;
}
.buzz-vizz .bv-plate-inline-btn.primary {
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-plate-inline-btn:disabled {
  opacity: 0.3;
  text-decoration: none;
  cursor: default;
}

.buzz-vizz .bv-plate-cap-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
}
.buzz-vizz .bv-plate-cap-text {
  appearance: none;
  border: none;
  border-radius: 0;
  background: transparent;
  padding: 0;
  text-align: left;
  color: var(--pl-ink);
  font-family: var(--sans);
  font-size: 12.5px;
  line-height: 1.42;
  min-width: 0;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.buzz-vizz .bv-plate-cap-text:hover {
  background: transparent;
}
.buzz-vizz .bv-plate-cap-text.expanded {
  white-space: pre-wrap;
  overflow: visible;
  max-height: 140px;
  overflow-y: auto;
}
.buzz-vizz .bv-plate-cap-text.preview-only {
  cursor: default;
}

.buzz-vizz .bv-plate-cap-dots {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
}
.buzz-vizz .bv-plate-dot {
  appearance: none;
  width: 7px;
  height: 7px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--pl-faint);
  background: transparent;
  cursor: pointer;
}
.buzz-vizz .bv-plate-dot:hover {
  background: var(--pl-faint);
}
.buzz-vizz .bv-plate-dot.agent {
  border-color: color-mix(in srgb, var(--pl-agent) 65%, transparent);
}
.buzz-vizz .bv-plate-dot.cross {
  border-color: var(--pl-cite);
}
.buzz-vizz .bv-plate-dot.on {
  background: var(--pl-ink);
  border-color: var(--pl-ink);
}
.buzz-vizz .bv-plate-dot.agent.on {
  background: var(--pl-agent);
  border-color: var(--pl-agent);
}

/* ─── Sparse Nostr Linkage Sheet (bare Coronagraph drafting-plate side panel) ─── */
.buzz-vizz .bv-ls {
  flex: 0 0 clamp(360px, 33vw, 460px);
  width: clamp(360px, 33vw, 460px);
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--pl-paper);
  color: var(--pl-ink);
  border-left: 1px solid var(--pl-rule);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.45;
  user-select: text;
  -webkit-user-select: text;
  overflow: hidden;
  z-index: 6;
}

.buzz-vizz .bv-ls-head {
  flex: none;
  padding: 12px 16px 12px;
  border-bottom: 1px solid var(--pl-rule);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.buzz-vizz .bv-ls-head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.buzz-vizz .bv-ls-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
}

.buzz-vizz .bv-ls-arch {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--pl-ink);
  white-space: nowrap;
}
.buzz-vizz .bv-ls-arch.type-cross {
  color: var(--pl-cite);
}
.buzz-vizz .bv-ls-arch.type-swarm,
.buzz-vizz .bv-ls-arch.type-agent {
  color: var(--pl-agent);
}
.buzz-vizz .bv-ls-arch-sub {
  font-size: 10.5px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--pl-soft);
  white-space: nowrap;
}
.buzz-vizz .bv-ls-redact-mark {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--pl-now);
  border: 1px solid color-mix(in srgb, var(--pl-now) 55%, transparent);
  border-radius: 4px;
  padding: 1px 6px;
  line-height: 1.35;
  flex: none;
}

.buzz-vizz .bv-ls-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
}

.buzz-vizz .bv-ls-step-pos {
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
  padding: 0 3px;
}

.buzz-vizz .bv-ls-btn {
  appearance: none;
  background: transparent;
  border: 1px solid var(--pl-rule);
  border-radius: 6px;
  color: var(--pl-soft);
  font-family: var(--mono);
  font-size: 11.5px;
  padding: 3px 8px;
  line-height: 1.3;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.buzz-vizz .bv-ls-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--pl-ink) 7%, transparent);
  color: var(--pl-ink);
  border-color: var(--pl-soft);
}
.buzz-vizz .bv-ls-btn.on {
  background: color-mix(in srgb, var(--pl-ink) 13%, transparent);
  color: var(--pl-ink);
  border-color: var(--pl-soft);
  font-weight: 600;
}
.buzz-vizz .bv-ls-btn.close {
  border-color: transparent;
  font-size: 16px;
  padding: 1px 6px;
  line-height: 1;
}
.buzz-vizz .bv-ls-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

.buzz-vizz .bv-ls-summary {
  margin: 2px 0 2px;
  font-family: var(--font-sans, var(--sans));
  font-size: 14px;
  line-height: 1.55;
  color: var(--pl-soft);
}
.buzz-vizz .bv-ls-slot {
  color: var(--pl-ink);
  font-weight: 600;
  border-bottom: 1px dotted color-mix(in srgb, var(--pl-soft) 55%, transparent);
  padding-bottom: 1px;
}
.buzz-vizz .bv-ls-slot.is-agent {
  color: var(--pl-agent);
  border-bottom-color: color-mix(in srgb, var(--pl-agent) 55%, transparent);
}
.buzz-vizz .bv-ls-slot.is-cross {
  color: var(--pl-cite);
  border-bottom-color: color-mix(in srgb, var(--pl-cite) 55%, transparent);
}

.buzz-vizz .bv-ls-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 12px;
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-ls-guide {
  padding: 12px 16px;
  border-bottom: 1px solid var(--pl-rule);
  background: color-mix(in srgb, var(--pl-ink) 4%, transparent);
  font-family: var(--font-sans, var(--sans));
}
.buzz-vizz .bv-ls-guide-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pl-ink);
  margin-bottom: 8px;
}
.buzz-vizz .bv-ls-guide-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.buzz-vizz .bv-ls-guide-list dt {
  margin: 0 0 2px;
}
.buzz-vizz .bv-ls-guide-list dd {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--pl-soft);
}
.buzz-vizz .bv-ls-guide-code {
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pl-ink);
}
.buzz-vizz .bv-ls-guide-code.agent {
  color: var(--pl-agent);
}
.buzz-vizz .bv-ls-guide-code.cite {
  color: var(--pl-cite);
}

.buzz-vizz .bv-ls-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 0 16px;
}

.buzz-vizz .bv-ls-missing {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px dashed var(--pl-rule);
  font-size: 11.5px;
  color: var(--pl-soft);
}

.buzz-vizz .bv-ls-ladder-wrap {
  position: relative;
}

.buzz-vizz .bv-ls-rail {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  overflow: visible;
  z-index: 2;
}

.buzz-vizz .bv-ls-rail-edge {
  fill: none;
  stroke: var(--pl-ink);
  stroke-width: 1;
  opacity: 0.36;
  transition: opacity 100ms ease, stroke-width 100ms ease;
}
.buzz-vizz .bv-ls-rail-edge.kind-agent {
  stroke: var(--pl-agent);
  opacity: 0.48;
}
.buzz-vizz .bv-ls-rail-edge.kind-cite {
  stroke: var(--pl-cite);
  opacity: 0.72;
}
.buzz-vizz .bv-ls-rail-edge.missing {
  stroke: var(--pl-soft);
  stroke-dasharray: 2 3;
  opacity: 0.5;
}
.buzz-vizz .bv-ls-rail-edge.lit {
  stroke-width: 1.55;
  opacity: 1;
}

.buzz-vizz .bv-ls-rail-node {
  fill: var(--pl-ink);
  stroke: var(--pl-paper);
  stroke-width: 1.25;
}
.buzz-vizz .bv-ls-rail-node.agent {
  fill: var(--pl-agent);
}
.buzz-vizz .bv-ls-rail-ring {
  fill: none;
  stroke: var(--pl-ink);
  stroke-width: 1;
  opacity: 0.45;
}
.buzz-vizz .bv-ls-rail-ring.focus {
  stroke: var(--pl-now);
  stroke-width: 1.25;
  opacity: 0.95;
}

.buzz-vizz .bv-ls-ladder {
  list-style: none;
  margin: 0;
  padding: 0;
}

.buzz-vizz .bv-ls-item {
  border-bottom: 1px solid color-mix(in srgb, var(--pl-rule) 65%, transparent);
}
.buzz-vizz .bv-ls-item:last-child {
  border-bottom: 0;
}

.buzz-vizz .bv-ls-edge {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  padding: 7px 16px 3px 34px;
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-ls-edge.cross {
  color: var(--pl-cite);
}
.buzz-vizz .bv-ls-edge-glyph {
  opacity: 0.8;
}
.buzz-vizz .bv-ls-edge-meaning {
  font-family: var(--font-sans, var(--sans));
  font-size: 11.5px;
  opacity: 0.72;
}
.buzz-vizz .bv-ls-edge-hop {
  font-weight: 600;
}
.buzz-vizz .bv-ls-edge-dt {
  margin-left: auto;
  opacity: 0.82;
}

.buzz-vizz .bv-ls-row {
  position: relative;
  padding: 7px 16px 10px 16px;
  cursor: pointer;
  border-left: 2px solid transparent;
  transition: background-color 100ms ease, border-color 100ms ease;
}
.buzz-vizz .bv-ls-item.hover .bv-ls-row,
.buzz-vizz .bv-ls-row:hover {
  background: color-mix(in srgb, var(--pl-ink) 4%, transparent);
}
.buzz-vizz .bv-ls-item.focus .bv-ls-row {
  border-left-color: var(--pl-now);
  background: color-mix(in srgb, var(--pl-now) 7%, transparent);
}

.buzz-vizz .bv-ls-row-top {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}

.buzz-vizz .bv-ls-idx {
  flex: none;
  width: 22px;
  font-size: 12px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-ls-item.focus .bv-ls-idx {
  color: var(--pl-now);
  font-weight: 700;
}

.buzz-vizz .bv-ls-role-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pl-ink);
}
.buzz-vizz .bv-ls-role-dot.agent {
  background: var(--pl-agent);
}

.buzz-vizz .bv-ls-actor {
  font-family: var(--font-sans, var(--sans));
  font-size: 14px;
  font-weight: 600;
  color: var(--pl-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-ls-item.agent .bv-ls-actor {
  color: var(--pl-agent);
}

.buzz-vizz .bv-ls-ch {
  font-size: 12px;
  color: var(--pl-soft);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.buzz-vizz .bv-ls-time {
  margin-left: auto;
  flex: none;
  font-size: 12px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-ls-row-proto {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  padding-left: 29px;
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-ls-kind {
  color: var(--pl-ink);
  opacity: 0.82;
}
.buzz-vizz .bv-ls-id {
  opacity: 0.76;
}
.buzz-vizz .bv-ls-sep {
  opacity: 0.42;
}
.buzz-vizz .bv-ls-shape {
  color: var(--pl-ink);
  opacity: 0.9;
}

.buzz-vizz .bv-ls-row-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 9px;
  padding-left: 29px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--pl-soft);
  opacity: 0.82;
}
.buzz-vizz .bv-ls-tag.accent {
  color: var(--pl-agent);
  opacity: 1;
}

.buzz-vizz .bv-ls-peek {
  margin: 7px 0 2px 29px;
  padding: 6px 10px;
  border-left: 2px solid var(--pl-rule);
  font-family: var(--font-sans, var(--sans));
  font-size: 13px;
  line-height: 1.5;
  color: var(--pl-ink);
  opacity: 0.92;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 116px;
  overflow-y: auto;
}

.buzz-vizz .bv-ls-foot {
  flex: none;
  border-top: 1px solid var(--pl-rule);
  padding: 11px 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  background: var(--pl-paper);
}

.buzz-vizz .bv-ls-specimens {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.buzz-vizz .bv-ls-specimen {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
}
.buzz-vizz .bv-ls-specimen-ch {
  color: var(--pl-ink);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-ls-specimen-meta {
  color: var(--pl-soft);
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-ls-foot-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--pl-rule) 65%, transparent);
}

@media (max-width: 900px) {
  .buzz-vizz .bv-plate-root.has-reader {
    flex-direction: column;
  }
  .buzz-vizz .bv-ls {
    flex: 0 0 46%;
    width: 100%;
    height: 46%;
    border-left: none;
    border-top: 1px solid var(--pl-rule);
  }
}

.buzz-vizz .bv-typing-ctls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.buzz-vizz .bv-sound-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-subtle, var(--muted));
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-sound-btn:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-sound-btn.on {
  background: var(--affordance-subtle, var(--bg-active));
  border-color: var(--border-prominent, var(--border));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-sound-vol {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--radius-capsule, 999px);
  background: var(--surface-inset, var(--bg));
  border: 1px solid var(--border-standard, var(--border));
}
.buzz-vizz .bv-sound-vol input {
  width: 78px;
  margin: 0;
  padding: 0;
  accent-color: var(--text-standard, var(--text));
  cursor: pointer;
}
.buzz-vizz .bv-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 720px) {
  .buzz-vizz .bv-plate-col-hint {
    display: none;
  }
}
`;
var GALLERY_CSS = `
/* Observation Platform & Watch-Sized Tufte Small Multiples Gallery */
.buzz-vizz .bv-nav-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}
.buzz-vizz .bv-home-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px 0 4px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-family: var(--bv-font-display);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-home-btn:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-home-btn:focus-visible,
.buzz-vizz .bv-view-btn:focus-visible,
.buzz-vizz .bv-cta-primary:focus-visible,
.buzz-vizz .bv-cta-secondary:focus-visible,
.buzz-vizz .bv-cta-ghost:focus-visible,
.buzz-vizz .bv-gal-tile:focus-visible {
  outline: 2px solid var(--border-focus, var(--accent));
  outline-offset: 2px;
}
.buzz-vizz .bv-view-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 11px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  flex: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-view-btn:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-bar .bv-view-btn {
  height: 26px;
  padding: 0 9px;
  gap: 5px;
  font-size: 11px;
}
.buzz-vizz .bv-close-btn {
  color: var(--text-subtle, var(--muted));
}
.buzz-vizz .bv-close-btn:hover {
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cache-toast {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-inset, var(--bg));
  color: var(--text-subtle, var(--muted));
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  white-space: nowrap;
}
.buzz-vizz .bv-fh-pill.fallback {
  color: var(--text-standard, var(--text));
  border-color: var(--border-standard, var(--border));
  background: transparent;
}
.buzz-vizz .bv-fh-pill.fallback:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-fh-pill.fallback .bv-fh-dot {
  background: var(--affordance-prominent, var(--accent));
}

/* MoMA Museum Gallery & Watch-Sized Small Multiples */
.buzz-vizz .bv-gal {
  --gal-ink: var(--text-standard, #f2f2f2);
  --gal-agent: #ffd400;
  --gal-cite: #8299b0;
  --gal-face: var(--surface-inset, var(--bg));
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  container-type: inline-size;
  container-name: bv-gallery;
  background: var(--surface-panel, var(--bg));
  color: var(--text-standard, var(--text));
}
.buzz-vizz[data-bv-theme="light"] .bv-gal {
  --gal-ink: var(--text-standard, #141414);
  --gal-agent: #b57400;
  --gal-cite: #0969da;
}
.buzz-vizz .bv-gal-inner {
  width: 100%;
  max-width: 980px;
  flex: 1 0 auto;
  margin: 0 auto;
  padding: 40px 44px 32px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
}

/* Architectural Masthead + Refined Inline Observation Bar */
.buzz-vizz .bv-gal-masthead {
  flex: none;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px 20px;
  flex-wrap: wrap;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--border-standard, var(--border));
}
.buzz-vizz .bv-gal-brand {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-right: auto;
}
.buzz-vizz .bv-gal-title {
  margin: 0;
  font-family: var(--bv-font-display);
  font-size: 22px;
  font-weight: 500;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  line-height: 1.15;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-gal-lede {
  margin: 0;
  font-family: var(--bv-font-display);
  font-size: 12px;
  letter-spacing: 0.03em;
  line-height: 1.45;
  color: var(--text-subtle, var(--muted));
}

.buzz-vizz .bv-gal-bar {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 0;
  border: 0;
  background: transparent;
}
.buzz-vizz .bv-gal-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  letter-spacing: 0.01em;
  color: var(--text-subtle, var(--muted));
}
.buzz-vizz .bv-gal-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  background: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-gal-bar.tone-live .bv-gal-dot {
  background: var(--icon-success, var(--ok));
}
.buzz-vizz .bv-gal-bar.tone-live .bv-gal-status-label {
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-gal-bar.tone-busy .bv-gal-dot {
  background: var(--warn);
  animation: corona-pulse 1.2s ease-in-out infinite;
}
.buzz-vizz .bv-gal-bar.tone-fallback .bv-gal-dot {
  background: var(--affordance-prominent, var(--accent));
}
.buzz-vizz .bv-gal-bar-sep {
  width: 1px;
  height: 14px;
  background: var(--border-standard, var(--border));
  opacity: 0.8;
  flex: none;
}
.buzz-vizz .bv-gal-bar-actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-cta-primary,
.buzz-vizz .bv-cta-secondary,
.buzz-vizz .bv-cta-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}
.buzz-vizz .bv-cta-primary {
  padding: 0 13px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid transparent;
  background: var(--surface-inverse, var(--text));
  color: var(--text-inverse, var(--bg));
  font-weight: 600;
}
.buzz-vizz .bv-cta-primary:hover {
  opacity: 0.86;
}
.buzz-vizz .bv-cta-secondary {
  padding: 0 12px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cta-secondary:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-cta-link {
  padding: 0 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-cta-link:hover:not(:disabled) {
  background: transparent;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cta-link:focus-visible {
  outline: 2px solid var(--border-focus, var(--accent));
  outline-offset: 2px;
}
.buzz-vizz .bv-cta-link:disabled {
  opacity: 0.45;
  cursor: default;
}

/* Eye-Level Gallery Wall — Activated Negative Space */
.buzz-vizz .bv-gal-wall {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 0 68px;
}

/* Watch-Sized Small Multiples Hung with Museum Breathing Room */
.buzz-vizz .bv-gal-grid {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: flex-start;
  gap: 40px 30px;
}
.buzz-vizz .bv-gal-tile {
  width: 152px;
  flex: 0 0 152px;
  display: flex;
  flex-direction: column;
  gap: 13px;
  text-align: left;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-standard, var(--text));
  cursor: pointer;
}
.buzz-vizz .bv-gal-tile:hover,
.buzz-vizz .bv-gal-tile:active {
  background: transparent;
}
.buzz-vizz .bv-gal-dial {
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 10px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--gal-face);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: border-color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease;
}
.buzz-vizz .bv-gal-tile:hover .bv-gal-dial {
  border-color: var(--border-prominent, var(--text));
  transform: translateY(-2px);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.07);
}
.buzz-vizz .bv-gal-svg {
  width: 100%;
  height: 100%;
  display: block;
}
.buzz-vizz .bv-gal-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 0 2px;
}
.buzz-vizz .bv-gal-tile-title {
  font-family: var(--bv-font-display);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-gal-tile-sub {
  font-family: var(--bv-font-display);
  font-size: 11.5px;
  letter-spacing: 0.015em;
  line-height: 1.42;
  color: var(--text-subtle, var(--muted));
}

/* Quiet Exhibition Colophon Anchoring the Bottom Edge */
.buzz-vizz .bv-gal-colophon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  flex-wrap: wrap;
  padding-top: 16px;
  border-top: 1px solid var(--border-standard, var(--border));
  font-family: var(--bv-font-tech);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-gal-colophon-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.buzz-vizz .bv-gal-colophon-tag {
  text-transform: uppercase;
  letter-spacing: 0.12em;
}
.buzz-vizz .bv-gal-colophon-sep {
  opacity: 0.45;
}
.buzz-vizz .bv-gal-colophon-host {
  font-family: var(--bv-font-tech);
  letter-spacing: 0.03em;
  opacity: 0.85;
}
.buzz-vizz .bv-gal-colophon-detail {
  font-family: var(--bv-font-display);
  font-size: 11px;
  letter-spacing: 0.025em;
  color: var(--text-metadata, var(--muted));
}
@container bv-gallery (max-width: 600px) {
  .buzz-vizz .bv-gal-inner {
    padding: 22px 18px 24px;
  }
  .buzz-vizz .bv-gal-masthead {
    align-items: flex-start;
    padding-bottom: 14px;
    gap: 12px;
  }
  .buzz-vizz .bv-gal-brand {
    order: 1;
    flex: 1 1 auto;
    margin-right: 0;
  }
  .buzz-vizz .bv-gal-masthead > .bv-view-btn {
    order: 2;
    align-self: flex-start;
  }
  .buzz-vizz .bv-gal-bar {
    order: 3;
    flex: 1 0 100%;
  }
  .buzz-vizz .bv-gal-title {
    font-size: 20px;
  }
  .buzz-vizz .bv-gal-wall {
    padding: 28px 0 40px;
  }
  .buzz-vizz .bv-gal-grid {
    gap: 24px 18px;
  }
  .buzz-vizz .bv-gal-tile {
    width: 132px;
    flex: 0 0 132px;
  }
}

/* Subtle CSS-only small-multiple watch-face motion for all home thumbnails */
@keyframes bv-gal-pulse-kf {
  0%, 100% { opacity: 0.68; }
  50% { opacity: 1; }
}
@keyframes bv-gal-rain-kf {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(2.4px); }
}
@keyframes bv-gal-pin-kf {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}
@keyframes bv-gal-type-kf {
  0%, 100% { transform: scale(0.91); opacity: 0.72; }
  50% { transform: scale(1.09); opacity: 1; }
}
@keyframes bv-gal-corona-sweep-kf {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes bv-gal-corona-inner-kf {
  0%, 100% { transform: scale(0.96); opacity: 0.78; }
  50% { transform: scale(1.045); opacity: 1; }
}
@keyframes bv-gal-corona-outer-kf {
  0%, 100% { transform: scale(0.985); }
  50% { transform: scale(1.028); }
}
@keyframes bv-gal-bob-kf {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-2.8px); }
}
@keyframes bv-gal-tether-kf {
  0%, 100% { transform: scaleY(1); opacity: 0.38; }
  50% { transform: scaleY(1.095); opacity: 0.62; }
}
@keyframes bv-gal-ripple-kf {
  0% { transform: scale(0.58); opacity: 0; }
  18% { opacity: 0.56; }
  100% { transform: scale(1.62); opacity: 0; }
}
@keyframes bv-gal-trace-flow-kf {
  0% { stroke-dashoffset: 26; }
  100% { stroke-dashoffset: -100; }
}
@keyframes bv-gal-handoff-flow-kf {
  0% { stroke-dashoffset: 32; }
  100% { stroke-dashoffset: -100; }
}
@keyframes bv-gal-node-kf {
  0%, 40%, 100% { transform: scale(0.94); opacity: 0.78; }
  15% { transform: scale(1.26); opacity: 1; }
}
@keyframes bv-gal-now-scan-kf {
  0%, 100% { transform: translateX(0); opacity: 0.42; }
  50% { transform: translateX(1.6px); opacity: 0.84; }
}

.buzz-vizz .bv-gal-pulse {
  animation: bv-gal-pulse-kf 3.4s ease-in-out infinite;
}
.buzz-vizz .bv-gal-rain {
  animation: bv-gal-rain-kf 3.6s ease-in-out infinite;
}
.buzz-vizz .bv-gal-rain-slow {
  animation: bv-gal-rain-kf 4.8s ease-in-out infinite;
}
.buzz-vizz .bv-gal-pin-a {
  animation: bv-gal-pin-kf 3.2s ease-in-out infinite;
}
.buzz-vizz .bv-gal-pin-b {
  animation: bv-gal-pin-kf 4.1s ease-in-out -1.5s infinite;
}

.buzz-vizz .bv-gal-type-a,
.buzz-vizz .bv-gal-type-b,
.buzz-vizz .bv-gal-type-c,
.buzz-vizz .bv-gal-type-d {
  transform-box: fill-box;
  transform-origin: center;
}
.buzz-vizz .bv-gal-type-a {
  animation: bv-gal-type-kf 3.8s ease-in-out infinite;
}
.buzz-vizz .bv-gal-type-b {
  animation: bv-gal-type-kf 4.3s ease-in-out -1.8s infinite;
}
.buzz-vizz .bv-gal-type-c {
  animation: bv-gal-type-kf 3.3s ease-in-out -0.9s infinite;
}
.buzz-vizz .bv-gal-type-d {
  animation: bv-gal-type-kf 4.7s ease-in-out -2.6s infinite;
}

.buzz-vizz .bv-gal-corona-sweep,
.buzz-vizz .bv-gal-corona-inner,
.buzz-vizz .bv-gal-corona-outer {
  transform-box: view-box;
  transform-origin: 60px 60px;
}
.buzz-vizz .bv-gal-corona-sweep {
  animation: bv-gal-corona-sweep-kf 18s linear infinite;
}
.buzz-vizz .bv-gal-corona-inner {
  animation: bv-gal-corona-inner-kf 5s ease-in-out infinite;
}
.buzz-vizz .bv-gal-corona-outer {
  animation: bv-gal-corona-outer-kf 6.6s ease-in-out -2.2s infinite;
}

.buzz-vizz .bv-gal-bob-a {
  animation: bv-gal-bob-kf 3.6s ease-in-out infinite;
}
.buzz-vizz .bv-gal-bob-b {
  animation: bv-gal-bob-kf 4.2s ease-in-out -1.3s infinite;
}
.buzz-vizz .bv-gal-bob-c {
  animation: bv-gal-bob-kf 4.8s ease-in-out -2.5s infinite;
}
.buzz-vizz .bv-gal-tether-a,
.buzz-vizz .bv-gal-tether-b,
.buzz-vizz .bv-gal-tether-c {
  transform-box: fill-box;
  transform-origin: 50% 100%;
}
.buzz-vizz .bv-gal-tether-a {
  animation: bv-gal-tether-kf 3.6s ease-in-out infinite;
}
.buzz-vizz .bv-gal-tether-b {
  animation: bv-gal-tether-kf 4.2s ease-in-out -1.3s infinite;
}
.buzz-vizz .bv-gal-tether-c {
  animation: bv-gal-tether-kf 4.8s ease-in-out -2.5s infinite;
}
.buzz-vizz .bv-gal-ripple-a,
.buzz-vizz .bv-gal-ripple-b {
  transform-box: fill-box;
  transform-origin: center;
}
.buzz-vizz .bv-gal-ripple-a {
  animation: bv-gal-ripple-kf 3.8s ease-out infinite;
}
.buzz-vizz .bv-gal-ripple-b {
  animation: bv-gal-ripple-kf 3.8s ease-out -1.9s infinite;
}

.buzz-vizz .bv-gal-trace-flow {
  stroke-dasharray: 26 100;
  animation: bv-gal-trace-flow-kf 3.8s ease-in-out infinite;
}
.buzz-vizz .bv-gal-handoff-a {
  stroke-dasharray: 32 100;
  animation: bv-gal-handoff-flow-kf 4.4s ease-in-out -1.1s infinite;
}
.buzz-vizz .bv-gal-handoff-b {
  stroke-dasharray: 32 100;
  animation: bv-gal-handoff-flow-kf 5s ease-in-out -2.8s infinite;
}
.buzz-vizz .bv-gal-node-a,
.buzz-vizz .bv-gal-node-b,
.buzz-vizz .bv-gal-node-c {
  transform-box: fill-box;
  transform-origin: center;
}
.buzz-vizz .bv-gal-node-a {
  animation: bv-gal-node-kf 3.8s ease-in-out infinite;
}
.buzz-vizz .bv-gal-node-b {
  animation: bv-gal-node-kf 3.8s ease-in-out -2.4s infinite;
}
.buzz-vizz .bv-gal-node-c {
  animation: bv-gal-node-kf 3.8s ease-in-out -1.1s infinite;
}
@keyframes bv-gal-spin-kf {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.buzz-vizz .bv-gal-spin-slow {
  animation: bv-gal-spin-kf 36s linear infinite;
}
.buzz-vizz .bv-gal-now-scan {
  animation: bv-gal-now-scan-kf 3.6s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .buzz-vizz .bv-gal-spin-slow,
  .buzz-vizz .bv-gal-pulse,
  .buzz-vizz .bv-gal-rain,
  .buzz-vizz .bv-gal-rain-slow,
  .buzz-vizz .bv-gal-pin-a,
  .buzz-vizz .bv-gal-pin-b,
  .buzz-vizz .bv-gal-type-a,
  .buzz-vizz .bv-gal-type-b,
  .buzz-vizz .bv-gal-type-c,
  .buzz-vizz .bv-gal-type-d,
  .buzz-vizz .bv-gal-corona-sweep,
  .buzz-vizz .bv-gal-corona-inner,
  .buzz-vizz .bv-gal-corona-outer,
  .buzz-vizz .bv-gal-bob-a,
  .buzz-vizz .bv-gal-bob-b,
  .buzz-vizz .bv-gal-bob-c,
  .buzz-vizz .bv-gal-tether-a,
  .buzz-vizz .bv-gal-tether-b,
  .buzz-vizz .bv-gal-tether-c,
  .buzz-vizz .bv-gal-ripple-a,
  .buzz-vizz .bv-gal-ripple-b,
  .buzz-vizz .bv-gal-trace-flow,
  .buzz-vizz .bv-gal-handoff-a,
  .buzz-vizz .bv-gal-handoff-b,
  .buzz-vizz .bv-gal-node-a,
  .buzz-vizz .bv-gal-node-b,
  .buzz-vizz .bv-gal-node-c,
  .buzz-vizz .bv-gal-now-scan {
    animation: none;
  }
  .buzz-vizz .bv-gal-trace-flow,
  .buzz-vizz .bv-gal-handoff-a,
  .buzz-vizz .bv-gal-handoff-b {
    stroke-dasharray: none;
    stroke-dashoffset: 0;
  }
}

/* Stream — continuous fanfold stream printout */
.buzz-vizz .bv-str-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-str-stage {
  --str-bed: #0d0d0e;
  --str-card: #1f2021;
  --str-ink: #e8e6dd;
  --str-btn-ink: #121213;
  --str-muted: rgba(216, 213, 204, 0.64);
  --str-surface: rgba(25, 25, 27, 0.94);
  --str-hairline: rgba(216, 213, 204, 0.22);
  --str-hole: #dddad0;
  --str-hole-ring: rgba(216, 213, 204, 0.32);
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--str-bed);
  color: var(--str-ink);
}
.buzz-vizz[data-bv-theme="light"] .bv-str-stage {
  --str-bed: #ffffff;
  --str-card: #e8e6dd;
  --str-ink: #3f423d;
  --str-btn-ink: #e8e6dd;
  --str-muted: rgba(63, 66, 61, 0.64);
  --str-surface: rgba(232, 230, 221, 0.96);
  --str-hairline: rgba(63, 66, 61, 0.28);
  --str-hole: #262729;
  --str-hole-ring: rgba(63, 66, 61, 0.18);
  background: var(--str-bed);
}
.buzz-vizz .bv-str-canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.buzz-vizz .bv-str-col-tip {
  position: absolute;
  top: 60px;
  transform: translateX(-50%);
  width: 312px;
  max-width: calc(100% - 24px);
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 13px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  backdrop-filter: blur(10px);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.34);
  color: var(--str-ink);
  pointer-events: none;
  z-index: 4;
}
.buzz-vizz .bv-str-col-tip-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-family: var(--bv-font-tech);
}
.buzz-vizz .bv-str-col-tip-kind {
  padding: 1px 6px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  color: var(--str-ink);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  white-space: nowrap;
}
.buzz-vizz .bv-str-col-tip-name {
  font-family: var(--bv-font-display);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  line-height: 1.3;
  text-transform: uppercase;
  color: var(--str-ink);
  white-space: normal;
  word-break: break-word;
}
.buzz-vizz .bv-str-col-tip-group {
  margin-left: auto;
  font-family: var(--bv-font-display);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: var(--str-muted);
  white-space: nowrap;
}
.buzz-vizz .bv-str-col-tip-desc {
  font-family: var(--bv-font-display);
  font-size: 11.5px;
  letter-spacing: 0.015em;
  line-height: 1.42;
  color: var(--str-ink);
  opacity: 0.88;
}
.buzz-vizz .bv-str-col-tip-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 5px;
  border-top: 1px solid var(--str-hairline);
  font-family: var(--bv-font-tech);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  color: var(--str-muted);
}
.buzz-vizz .bv-str-col-tip-stats strong {
  color: var(--str-ink);
  font-weight: 600;
}
.buzz-vizz .bv-str-quiet {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  max-width: calc(100% - 32px);
  padding: 10px 18px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  backdrop-filter: blur(8px);
  text-align: center;
  pointer-events: none;
  user-select: none;
}
.buzz-vizz .bv-str-quiet-title {
  font-family: var(--bv-font-display);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-quiet-roll {
  position: relative;
  overflow: hidden;
  min-height: 15px;
}
.buzz-vizz .bv-str-quiet-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--bv-font-tech);
  font-size: 10.5px;
  letter-spacing: 0.03em;
  color: var(--str-muted);
  animation: bv-str-roll-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-str-quiet-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--str-muted);
  flex: none;
  opacity: 0.7;
  animation: bv-str-quiet-pulse 1.8s ease-in-out infinite;
}
@keyframes bv-str-roll-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes bv-str-quiet-pulse {
  0%, 100% {
    opacity: 0.32;
  }
  50% {
    opacity: 0.85;
  }
}
@media (prefers-reduced-motion: reduce) {
  .buzz-vizz .bv-str-quiet-line,
  .buzz-vizz .bv-str-quiet-dot {
    animation: none;
  }
}
.buzz-vizz .bv-str-key {
  position: absolute;
  left: 16px;
  bottom: 14px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 11px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  backdrop-filter: blur(8px);
  font-family: var(--bv-font-tech);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.05em;
  color: var(--str-muted);
  pointer-events: auto;
  user-select: none;
  z-index: 4;
}
.buzz-vizz .bv-str-pause {
  all: unset;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  font-family: var(--bv-font-tech);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--str-ink);
  background: transparent;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.buzz-vizz .bv-str-pause:hover,
.buzz-vizz .bv-str-pause:focus-visible {
  border-color: var(--str-ink);
}
.buzz-vizz .bv-str-pause.on {
  background: var(--str-ink);
  border-color: var(--str-ink);
  color: var(--str-btn-ink);
}
.buzz-vizz .bv-str-jump {
  all: unset;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 2px;
  border: 1px solid var(--str-ink);
  font-family: var(--bv-font-tech);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--str-btn-ink);
  background: var(--str-ink);
  transition: opacity 120ms ease;
}
.buzz-vizz .bv-str-jump:hover,
.buzz-vizz .bv-str-jump:focus-visible {
  opacity: 0.86;
}
.buzz-vizz .bv-str-jump-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}
.buzz-vizz .bv-str-jump-lag {
  opacity: 0.72;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-str-stat {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.buzz-vizz .bv-str-stat strong {
  font-weight: 600;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-sep {
  opacity: 0.4;
}
.buzz-vizz .bv-str-swatch {
  display: inline-block;
  flex: none;
  background: var(--str-hole);
  box-shadow: inset 0 0 0 0.75px var(--str-hole-ring);
}
.buzz-vizz .bv-str-swatch.human {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.buzz-vizz .bv-str-swatch.agent {
  width: 5px;
  height: 8px;
  border-radius: 0;
}
.buzz-vizz .bv-str-card {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  max-width: min(560px, calc(100% - 36px));
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 14px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  backdrop-filter: blur(10px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.34);
  font-family: var(--bv-font-tech);
  font-size: 11px;
  color: var(--str-ink);
  pointer-events: none;
  z-index: 5;
}
.buzz-vizz .bv-str-card.pinned {
  min-width: min(360px, calc(100% - 36px));
  gap: 7px;
  padding: 11px 15px;
  border-color: var(--str-ink);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.44);
  pointer-events: auto;
  user-select: text;
}
.buzz-vizz .bv-str-card-top {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-str-card-close {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--str-hairline);
  border-radius: 2px;
  background: transparent;
  color: var(--str-ink);
  font-family: var(--bv-font-tech);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.buzz-vizz .bv-str-card-close:hover {
  background: rgba(128, 128, 128, 0.14);
}
.buzz-vizz .bv-str-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 6px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  font-family: var(--bv-font-display);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-author {
  font-family: var(--bv-font-display);
  font-weight: 600;
  letter-spacing: 0.03em;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-owner {
  color: var(--str-muted);
  font-size: 10.5px;
}
.buzz-vizz .bv-str-meta {
  color: var(--str-muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}
.buzz-vizz .bv-str-body {
  font-family: var(--bv-font-display);
  font-size: 12px;
  letter-spacing: 0.01em;
  line-height: 1.42;
  color: var(--str-ink);
  opacity: 0.92;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 120px;
  overflow-y: auto;
}
.buzz-vizz .bv-str-body.full {
  max-height: 220px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
  padding: 6px 0 2px;
  border-top: 1px solid var(--str-hairline);
}
.buzz-vizz .bv-str-card-meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding-top: 5px;
  border-top: 1px solid var(--str-hairline);
  font-family: var(--bv-font-tech);
  font-size: 9.5px;
  letter-spacing: 0.03em;
  color: var(--str-muted);
}
.buzz-vizz .bv-str-card-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 4px;
}
.buzz-vizz .bv-str-card-btn {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  background: transparent;
  color: var(--str-ink);
  font-family: var(--bv-font-display);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  cursor: pointer;
}
.buzz-vizz .bv-str-card-btn:hover {
  border-color: var(--str-ink);
  background: rgba(128, 128, 128, 0.12);
}
.buzz-vizz .bv-str-card-btn.primary {
  background: var(--str-ink);
  border-color: var(--str-ink);
  color: var(--str-btn-ink);
}
.buzz-vizz .bv-str-card-btn.primary:hover {
  opacity: 0.88;
}
.buzz-vizz .bv-str-hint {
  font-family: var(--bv-font-display);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--str-muted);
}

/* ---- Rain & Metal WebGPU live-stream visualizations ---- */
.buzz-vizz .bv-rain,
.buzz-vizz .bv-rain-stage {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 360px;
  overflow: hidden;
  background: #04060c;
  color: #e6eefc;
  user-select: none;
  -webkit-user-select: none;
  outline: none;
}
.buzz-vizz .bv-rain.light {
  background: #dce2e6;
  color: #1c2732;
}
.buzz-vizz .bv-rain-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
  touch-action: none;
}
.buzz-vizz .bv-metal-stage .bv-rain-canvas {
  cursor: default;
}
.buzz-vizz .bv-rain-controls {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.buzz-vizz .bv-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  height: 28px;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 9px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.04em;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-seg-btn:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-seg-btn.is-active {
  background: var(--surface-elevated, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.buzz-vizz .bv-btn.is-active {
  background: var(--affordance-selected, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
}
.buzz-vizz .bv-rain-error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: rgba(6, 10, 18, 0.88);
  color: #e6eefc;
  font-size: 13px;
  padding: 24px;
  text-align: center;
}
.buzz-vizz .bv-rain-hud {
  position: absolute;
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  pointer-events: none;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 11px;
  color: rgba(230, 238, 252, 0.88);
}
.buzz-vizz .bv-rain-hud-tl {
  top: 14px;
  left: 16px;
  right: 16px;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
.buzz-vizz .bv-rain-hud-br {
  right: 16px;
  bottom: 14px;
  padding: 6px 11px;
  border-radius: 10px;
  background: rgba(7, 11, 20, 0.62);
  border: 1px solid rgba(180, 210, 255, 0.14);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.buzz-vizz .bv-rain-whisper,
.buzz-vizz .bv-rain-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 6px 11px;
  border-radius: 10px;
  background: rgba(7, 11, 20, 0.62);
  border: 1px solid rgba(180, 210, 255, 0.14);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: rgba(230, 238, 252, 0.88);
  max-width: min(640px, 100%);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-rain-legend {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 5px 10px;
  border-radius: 9px;
  background: rgba(7, 11, 20, 0.54);
  border: 1px solid rgba(180, 210, 255, 0.11);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  color: rgba(215, 226, 245, 0.80);
  font-size: 10px;
}
.buzz-vizz .bv-rain-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.buzz-vizz .bv-rain-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
  flex: none;
}
.buzz-vizz .bv-rain-dot.is-typing { background: #38e8ff; }
.buzz-vizz .bv-rain-dot.is-agent { background: #f5b942; }
.buzz-vizz .bv-rain-dot.is-presence { background: #6aa0ff; }
.buzz-vizz .bv-rain-dot.is-huddle { background: #ff5488; }
.buzz-vizz .bv-rain-dot.is-private { background: #a86bff; }
.buzz-vizz .bv-rain-dot.is-message { background: #edf2ff; }
.buzz-vizz .bv-rain-dot.is-artifact { background: #38a8ff; }
.buzz-vizz .bv-rain-dot.is-reaction { background: #ff8b2b; }
.buzz-vizz .bv-rain-dot.is-status { background: #ffd266; }
.buzz-vizz .bv-mix-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: rgba(215, 226, 245, 0.72);
  transition: color 0.35s ease, text-shadow 0.35s ease;
}
.buzz-vizz .bv-mix-chip b {
  font-weight: 600;
  color: rgba(235, 243, 255, 0.92);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-mix-chip.is-lit {
  color: #ffffff;
  text-shadow: 0 0 10px rgba(180, 220, 255, 0.75);
}
.buzz-vizz .bv-rain-sep {
  opacity: 0.35;
}
.buzz-vizz .bv-rain-hw {
  opacity: 0.65;
}

/* ==========================================================================
   Resonator — Whisper Abstract-Art HUD, Soft Hover Tooltip & About Overlay
   (Zero backdrop-filter on live layers to keep Retina WKWebView at 60 FPS)
   ========================================================================== */
@keyframes bvResPulse {
  0%, 100% { opacity: 0.95; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.8); }
}
@keyframes bvAboutIn {
  from { opacity: 0; transform: translateY(8px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

/* Top-Left: Buzz Mark + Quiet Title + Micro Pulse Wave + Single Redacted Line */
.buzz-vizz .bv-res-tl {
  position: absolute;
  top: 22px;
  left: 24px;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 13px;
  max-width: min(410px, calc(100% - 140px));
  pointer-events: none;
  z-index: 4;
}
.buzz-vizz .bv-res-brand {
  flex: none;
  display: block;
  opacity: 0.92;
  filter: drop-shadow(0 0 8px rgba(210, 232, 255, 0.16));
}
.buzz-vizz .bv-metal-stage .bv-res-brand .art-logo-fill {
  fill: #eef4ff;
}
.buzz-vizz .bv-res-brand-rule {
  width: 1px;
  height: 32px;
  flex: none;
  background: linear-gradient(
    180deg,
    rgba(215, 232, 255, 0.05) 0%,
    rgba(215, 232, 255, 0.3) 50%,
    rgba(215, 232, 255, 0.05) 100%
  );
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-brand-rule {
  height: 15px;
}
.buzz-vizz .bv-res-tl-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.buzz-vizz .bv-res-idbar {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  letter-spacing: 0.2em;
  color: rgba(236, 244, 255, 0.86);
}
.buzz-vizz .bv-res-beacon {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #f4f8ff;
  box-shadow: 0 0 9px rgba(210, 232, 255, 0.9);
  animation: bvResPulse 2.4s ease-in-out infinite;
}
.buzz-vizz .bv-res-idbar strong {
  font-weight: 500;
  color: rgba(244, 248, 255, 0.92);
}
.buzz-vizz .bv-res-wave {
  width: 112px;
  height: 22px;
  overflow: visible;
  opacity: 0.85;
}
.buzz-vizz .bv-res-wave-base {
  stroke: rgba(210, 228, 255, 0.12);
  stroke-width: 1;
}
.buzz-vizz .bv-res-wave-line {
  fill: none;
  stroke: rgba(236, 244, 255, 0.88);
  stroke-width: 1.25;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.buzz-vizz .bv-res-latest {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 11.5px;
  color: rgba(226, 236, 252, 0.72);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.95);
}
.buzz-vizz .bv-res-latest-pip {
  width: 2px;
  height: 11px;
  border-radius: 1px;
  flex: none;
  background: var(--lane-col, #f0f4ff);
  box-shadow: 0 0 8px var(--lane-col, #f0f4ff);
}
.buzz-vizz .bv-res-latest-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Top-Right: Minimal About Trigger (bare architectural text matching top-left HUD) */
.buzz-vizz .bv-res-tr {
  position: absolute;
  top: 24px;
  right: 24px;
  display: flex;
  align-items: center;
  z-index: 5;
}
.buzz-vizz .bv-res-about-btn {
  pointer-events: auto;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 5px 2px;
  margin: -5px -2px;
  position: relative;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: rgba(220, 234, 255, 0.58);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9);
  cursor: pointer;
  transition: color 180ms ease;
}
.buzz-vizz .bv-res-about-btn::after {
  content: "";
  position: absolute;
  left: 2px;
  right: 4px;
  bottom: 1px;
  height: 1px;
  background: rgba(232, 244, 255, 0.45);
  opacity: 0;
  transform: scaleX(0.6);
  transform-origin: center;
  transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.buzz-vizz .bv-res-about-btn:hover,
.buzz-vizz .bv-res-about-btn:focus-visible,
.buzz-vizz .bv-res-about-btn.is-active {
  color: rgba(246, 250, 255, 0.96);
  outline: none;
}
.buzz-vizz .bv-res-about-btn:hover::after,
.buzz-vizz .bv-res-about-btn:focus-visible::after,
.buzz-vizz .bv-res-about-btn.is-active::after {
  opacity: 1;
  transform: scaleX(1);
}

/* Bottom-Left: Live Event Telemetry (6-Band Equalizer + Events/sec Counter) */
.buzz-vizz .bv-res-bl {
  position: absolute;
  left: 24px;
  bottom: 20px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  gap: 14px;
  pointer-events: none;
}
.buzz-vizz .bv-res-bl-rule {
  width: 1px;
  height: 26px;
  flex: none;
  background: linear-gradient(
    180deg,
    rgba(215, 232, 255, 0.05) 0%,
    rgba(215, 232, 255, 0.28) 50%,
    rgba(215, 232, 255, 0.05) 100%
  );
}
.buzz-vizz .bv-res-eq {
  pointer-events: auto;
  display: inline-flex;
  align-items: flex-end;
  gap: 8px;
  padding: 7px 11px 6px;
  border-radius: 6px;
  border: 1px solid rgba(215, 232, 255, 0.12);
  background: rgba(6, 9, 16, 0.72);
}
.buzz-vizz .bv-res-eq-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  width: 30px;
  cursor: pointer;
  opacity: 0.78;
  transition: opacity 180ms ease;
}
.buzz-vizz .bv-res-eq-col:hover,
.buzz-vizz .bv-res-eq-col.is-lit {
  opacity: 1;
}
.buzz-vizz .bv-res-eq-track {
  position: relative;
  width: 4px;
  height: 26px;
  border-radius: 2px;
  background: rgba(215, 232, 255, 0.1);
  overflow: hidden;
}
.buzz-vizz .bv-res-eq-fill {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 8%;
  border-radius: 2px;
  background: var(--lane-col, #f0f4ff);
  transition: height 130ms ease-out;
}
.buzz-vizz .bv-res-eq-col.is-lit .bv-res-eq-fill {
  box-shadow: 0 0 10px var(--lane-col, #f0f4ff);
}
.buzz-vizz .bv-res-eq-label {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 9.5px;
  color: rgba(206, 222, 246, 0.66);
  letter-spacing: 0.01em;
  transition: color 180ms ease;
}
.buzz-vizz .bv-res-eq-col.is-lit .bv-res-eq-label,
.buzz-vizz .bv-res-eq-col:hover .bv-res-eq-label {
  color: #f4f8ff;
}

/* Bottom-Right: Solo Mute / Unmute Control */
.buzz-vizz .bv-res-br {
  position: absolute;
  right: 24px;
  bottom: 22px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  pointer-events: none;
}
.buzz-vizz .bv-res-mute-btn {
  pointer-events: auto;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 7px;
  margin: -7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgba(204, 220, 246, 0.44);
  cursor: pointer;
  transition: color 180ms ease, filter 180ms ease;
}
.buzz-vizz .bv-res-mute-btn.is-on {
  color: rgba(232, 242, 255, 0.78);
  filter: drop-shadow(0 0 8px rgba(200, 224, 255, 0.2));
}
.buzz-vizz .bv-res-mute-btn:hover,
.buzz-vizz .bv-res-mute-btn:focus-visible {
  color: rgba(248, 251, 255, 0.98);
  outline: none;
}
.buzz-vizz .bv-res-tempo {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  pointer-events: none;
  white-space: nowrap;
}
.buzz-vizz .bv-res-rate-num {
  font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  font-size: 28px;
  font-weight: 200;
  letter-spacing: -0.03em;
  color: rgba(242, 247, 255, 0.88);
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 14px rgba(0, 0, 0, 0.9);
}
.buzz-vizz .bv-res-rate-unit {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: rgba(196, 214, 242, 0.56);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9);
}

/* Editorial Plain-English About Overlay (zero boxed callouts) */
.buzz-vizz .bv-about-backdrop {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(3, 5, 10, 0.82);
}
.buzz-vizz .bv-about-sheet {
  width: min(680px, 100%);
  max-height: 100%;
  overflow-y: auto;
  padding: 24px 28px 20px;
  border-radius: 4px;
  border: 1px solid rgba(215, 232, 255, 0.14);
  background: rgba(8, 11, 18, 0.96);
  box-shadow: 0 28px 72px rgba(0, 0, 0, 0.78);
  color: #e8f0fc;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  animation: bvAboutIn 190ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-about-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 15px;
  border-bottom: 1px solid rgba(215, 232, 255, 0.10);
}
.buzz-vizz .bv-about-kicker {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  letter-spacing: 0.2em;
  color: rgba(185, 212, 248, 0.62);
  margin-bottom: 5px;
}
.buzz-vizz .bv-about-title {
  margin: 0;
  font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  font-size: 20px;
  font-weight: 300;
  letter-spacing: -0.02em;
  color: #f6faff;
}
.buzz-vizz .bv-about-close {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 5px 2px;
  margin: -5px -2px;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: rgba(210, 226, 250, 0.64);
  cursor: pointer;
  transition: color 180ms ease;
}
.buzz-vizz .bv-about-close:hover,
.buzz-vizz .bv-about-close:focus-visible {
  color: #ffffff;
  outline: none;
}

.buzz-vizz .bv-about-body {
  display: grid;
  grid-template-columns: 1.12fr 1fr;
  gap: 28px;
  margin-top: 18px;
}
@media (max-width: 680px) {
  .buzz-vizz .bv-about-body {
    grid-template-columns: 1fr;
    gap: 20px;
  }
}
.buzz-vizz .bv-about-story > p {
  margin: 0;
  font-size: 13px;
  line-height: 1.58;
  color: rgba(224, 234, 248, 0.86);
}
.buzz-vizz .bv-about-rule {
  height: 1px;
  margin: 16px 0 14px;
  background: rgba(215, 232, 255, 0.09);
}
.buzz-vizz .bv-about-notes {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.buzz-vizz .bv-about-note {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-about-note-label {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: rgba(185, 210, 245, 0.56);
}
.buzz-vizz .bv-about-note p {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: rgba(214, 226, 244, 0.78);
}
.buzz-vizz .bv-about-note strong {
  color: #f0f6ff;
  font-weight: 500;
}

.buzz-vizz .bv-about-legend {
  display: flex;
  flex-direction: column;
  padding-left: 24px;
  border-left: 1px solid rgba(215, 232, 255, 0.09);
}
@media (max-width: 680px) {
  .buzz-vizz .bv-about-legend {
    padding-left: 0;
    border-left: 0;
    padding-top: 16px;
    border-top: 1px solid rgba(215, 232, 255, 0.09);
  }
}
.buzz-vizz .bv-about-sec {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: rgba(185, 210, 245, 0.56);
  margin-bottom: 10px;
}
.buzz-vizz .bv-about-row {
  display: grid;
  grid-template-columns: 10px 96px 1fr;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px solid rgba(215, 232, 255, 0.06);
}
.buzz-vizz .bv-about-row:last-child {
  border-bottom: 0;
}
.buzz-vizz .bv-about-swatch {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--lane-col, #f0f4ff);
  box-shadow: 0 0 8px var(--lane-col, #f0f4ff);
}
.buzz-vizz .bv-about-lane-name {
  font-size: 12px;
  font-weight: 500;
  color: #f2f7ff;
}
.buzz-vizz .bv-about-lane-desc {
  font-size: 11.5px;
  color: rgba(196, 214, 240, 0.68);
  text-align: right;
}

/* Compact panel adaptation */
.buzz-vizz .bv-metal-stage.is-compact .bv-res-tl {
  top: 12px;
  left: 12px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-tr {
  top: 12px;
  right: 12px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-bl {
  left: 12px;
  bottom: 12px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-br {
  right: 12px;
  bottom: 12px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-wave {
  width: 72px;
  height: 18px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-rate-num {
  font-size: 20px;
}

/* Resonator Light Mode — Archival Sumi-Ink on Gallery Alabaster */
.buzz-vizz .bv-metal-stage.is-light {
  background: #f6f5f2;
  color: #161d29;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-brand {
  opacity: 0.9;
  filter: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-brand .art-logo-fill {
  fill: #18202c;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-brand-rule,
.buzz-vizz .bv-metal-stage.is-light .bv-res-bl-rule {
  background: linear-gradient(
    180deg,
    rgba(22, 30, 44, 0.04) 0%,
    rgba(22, 30, 44, 0.24) 50%,
    rgba(22, 30, 44, 0.04) 100%
  );
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-idbar {
  color: rgba(20, 28, 42, 0.84);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-beacon {
  background: #1b2638;
  box-shadow: 0 0 7px rgba(24, 38, 64, 0.35);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-idbar strong {
  color: rgba(16, 22, 34, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-wave-base {
  stroke: rgba(22, 32, 48, 0.14);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-wave-line {
  stroke: rgba(20, 28, 44, 0.84);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-latest {
  color: rgba(24, 34, 50, 0.72);
  text-shadow: 0 1px 8px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-latest-pip {
  box-shadow: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn {
  color: rgba(24, 34, 50, 0.58);
  text-shadow: 0 1px 8px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn::after {
  background: rgba(20, 30, 46, 0.45);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn:hover,
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn:focus-visible,
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn.is-active {
  color: rgba(12, 18, 28, 0.96);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq {
  border-color: rgba(22, 32, 48, 0.12);
  background: rgba(250, 249, 246, 0.82);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-track {
  background: rgba(22, 32, 48, 0.10);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-col.is-lit .bv-res-eq-fill {
  box-shadow: 0 0 6px color-mix(in srgb, var(--lane-col, #1b3358) 45%, transparent);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-label {
  color: rgba(28, 38, 54, 0.66);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-col.is-lit .bv-res-eq-label,
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-col:hover .bv-res-eq-label {
  color: #101826;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-rate-num {
  color: rgba(18, 26, 40, 0.88);
  text-shadow: 0 1px 10px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-rate-unit {
  color: rgba(34, 46, 66, 0.56);
  text-shadow: 0 1px 8px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-mute-btn {
  color: rgba(26, 36, 52, 0.44);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-mute-btn.is-on {
  color: rgba(18, 28, 44, 0.82);
  filter: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-mute-btn:hover,
.buzz-vizz .bv-metal-stage.is-light .bv-res-mute-btn:focus-visible {
  color: #0c121d;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-backdrop {
  background: rgba(236, 234, 228, 0.76);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-sheet {
  border-color: rgba(22, 32, 48, 0.14);
  background: rgba(251, 250, 247, 0.97);
  box-shadow: 0 24px 64px rgba(18, 26, 40, 0.16);
  color: #1a2230;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-head {
  border-bottom-color: rgba(22, 32, 48, 0.10);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-kicker {
  color: rgba(38, 52, 74, 0.62);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-title {
  color: #101826;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-close {
  color: rgba(28, 40, 58, 0.64);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-close:hover,
.buzz-vizz .bv-metal-stage.is-light .bv-about-close:focus-visible {
  color: #0b111c;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-story > p {
  color: rgba(24, 34, 50, 0.86);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-rule {
  background: rgba(22, 32, 48, 0.09);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-note-label,
.buzz-vizz .bv-metal-stage.is-light .bv-about-sec {
  color: rgba(38, 52, 74, 0.60);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-note p {
  color: rgba(28, 40, 58, 0.78);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-legend {
  border-left-color: rgba(22, 32, 48, 0.09);
}
@media (max-width: 680px) {
  .buzz-vizz .bv-metal-stage.is-light .bv-about-legend {
    border-top-color: rgba(22, 32, 48, 0.09);
  }
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-row {
  border-bottom-color: rgba(22, 32, 48, 0.07);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-swatch {
  box-shadow: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-lane-name {
  color: #121a28;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-lane-desc {
  color: rgba(38, 52, 74, 0.68);
}
.buzz-vizz .bv-metal-stage.is-light .bv-rain-error {
  color: #1c2638;
}
`;
var PULSAR_CSS = `
/* Pulsar: Unknown Pleasures (CP 1919) stacked daily ridgeline visualization */
.buzz-vizz .bv-pul-stage {
  --pul-bg: #050506;
  --pul-rail-bg: #08080b;
  --pul-ink: #f2f2f5;
  --pul-muted: rgba(182, 184, 192, 0.72);
  --pul-border: rgba(242, 242, 245, 0.13);
  --pul-surface: rgba(11, 11, 14, 0.92);
  --pul-surface-2: rgba(242, 242, 245, 0.055);
  --pul-accent: #ffd400;
  --pul-accent-soft: rgba(255, 212, 0, 0.15);
  --pul-accent-line: rgba(255, 212, 0, 0.42);
  --bg: #050506;
  --human: #f2f2f5;
  --agent: #ffd400;
  background: var(--pul-bg);
  color: var(--pul-ink);
  display: flex;
  flex-direction: row;
}
.buzz-vizz[data-bv-theme="light"] .bv-pul-stage {
  --pul-bg: #f8f7f3;
  --pul-rail-bg: #f2f0ea;
  --pul-ink: #141416;
  --pul-muted: rgba(68, 70, 76, 0.78);
  --pul-border: rgba(20, 20, 22, 0.13);
  --pul-surface: rgba(248, 247, 243, 0.95);
  --pul-surface-2: rgba(20, 20, 22, 0.055);
  --pul-accent: #b57400;
  --pul-accent-soft: rgba(181, 116, 0, 0.12);
  --pul-accent-line: rgba(181, 116, 0, 0.4);
  --bg: #f8f7f3;
  --human: #141416;
  --agent: #b57400;
}
.buzz-vizz .bv-pul-main {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  overflow: hidden;
}
.buzz-vizz .bv-pul-rail {
  flex: 0 0 0px;
  width: 0;
  height: 100%;
  border-left: 1px solid transparent;
  background: var(--pul-rail-bg);
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
  box-sizing: border-box;
  z-index: 2;
  transition:
    flex-basis 280ms cubic-bezier(0.22, 1, 0.36, 1),
    width 280ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 220ms ease,
    border-color 220ms ease;
}
.buzz-vizz .bv-pul-rail.open {
  flex: 0 0 var(--pul-rail-w, 336px);
  width: var(--pul-rail-w, 336px);
  border-left-color: var(--pul-border);
  overflow-y: auto;
  overflow-x: hidden;
  opacity: 1;
  pointer-events: auto;
}
.buzz-vizz .bv-pul-rail-inner {
  width: var(--pul-rail-w, 336px);
  padding: 14px 15px 56px;
  box-sizing: border-box;
  animation: bv-pul-rail-in 280ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-pul-stage.rail-mid .bv-pul-rail-inner {
  padding: 12px 12px 56px;
}
@keyframes bv-pul-rail-in {
  from { opacity: 0; transform: translateX(18px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes bv-pul-card-in {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}
.buzz-vizz .bv-pul-canvas {
  cursor: crosshair;
}

/* Subbar controls */
.buzz-vizz .bv-pul-ctls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.buzz-vizz .bv-pul-slider-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-inset, var(--bg-raised));
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--muted);
}
.buzz-vizz .bv-pul-slider-lbl {
  text-transform: uppercase;
  letter-spacing: 0.08em;
  font-size: 9.5px;
}
.buzz-vizz .bv-pul-slider {
  width: 68px;
  accent-color: var(--text);
  cursor: pointer;
}
.buzz-vizz .bv-pul-slider-val {
  min-width: 28px;
  text-align: right;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

/* Editorial plate header */
.buzz-vizz .bv-pul-header {
  position: absolute;
  left: 16px;
  top: 12px;
  right: 16px;
  pointer-events: none;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.buzz-vizz .bv-pul-rail-toggle {
  pointer-events: auto;
  flex-shrink: 0;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-muted);
  font-family: var(--mono);
  font-size: 10px;
  line-height: 1;
  padding: 5px 8px;
  border-radius: 5px;
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}
.buzz-vizz .bv-pul-rail-toggle:hover {
  color: var(--pul-ink);
  border-color: var(--pul-ink);
}
.buzz-vizz .bv-pul-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px 14px;
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--pul-muted);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-pul-kicker {
  color: var(--pul-ink);
  font-weight: 600;
  letter-spacing: 0.22em;
  font-size: 11px;
}
.buzz-vizz .bv-pul-meta strong {
  color: var(--pul-ink);
  font-weight: 600;
}
.buzz-vizz .bv-pul-status {
  color: var(--pul-accent);
  font-size: 11px;
}
.buzz-vizz .bv-pul-redact-badge {
  font-size: 10px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--pul-accent);
  white-space: nowrap;
}
.buzz-vizz .bv-pul-status.err {
  color: var(--bad);
}
.buzz-vizz .bv-pul-status.err button {
  pointer-events: auto;
}

/* Row inspector: floating overlay on compact viewports, flat editorial panel when docked in right rail */
.buzz-vizz .bv-pul-inspector {
  position: absolute;
  right: 16px;
  top: 44px;
  z-index: 4;
  pointer-events: none;
  width: min(326px, calc(100% - 32px));
  max-height: calc(100% - 92px);
  overflow-y: auto;
  background: var(--pul-surface);
  border: 1px solid var(--pul-border);
  border-radius: 10px;
  padding: 10px 12px;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.45;
  color: var(--pul-muted);
  font-variant-numeric: tabular-nums;
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.buzz-vizz .bv-pul-inspector.pinned {
  pointer-events: auto;
  border-color: var(--pul-accent-line);
}
.buzz-vizz .bv-pul-inspector:not(.docked) {
  animation: bv-pul-card-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-pul-inspector.docked {
  position: static;
  width: 100%;
  max-height: none;
  overflow: visible;
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 0;
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  pointer-events: auto;
  gap: 11px;
}
.buzz-vizz .bv-pul-insp-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.buzz-vizz .bv-pul-insp-title-group {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.buzz-vizz .bv-pul-insp-date {
  color: var(--pul-ink);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.buzz-vizz .bv-pul-insp-rank {
  font-size: 10px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-insp-delta.up {
  color: var(--pul-accent);
  font-weight: 600;
}
.buzz-vizz .bv-pul-insp-delta.dn {
  opacity: 0.78;
}
.buzz-vizz .bv-pul-insp-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-insp-pin {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--pul-accent);
  background: var(--pul-accent-soft);
  padding: 2px 6px;
  border-radius: 4px;
}
.buzz-vizz .bv-pul-insp-public {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--pul-accent);
  border: 1px solid var(--pul-accent-line);
  padding: 1px 5px;
  border-radius: 4px;
}
.buzz-vizz .bv-pul-insp-close {
  border: 1px solid var(--pul-border);
  background: transparent;
  color: var(--pul-muted);
  width: 20px;
  height: 20px;
  border-radius: 5px;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.buzz-vizz .bv-pul-insp-close:hover {
  color: var(--pul-ink);
  border-color: var(--pul-ink);
}

/* 5-minute spike hero readout */
.buzz-vizz .bv-pul-insp-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
  border-radius: 7px;
  padding: 7px 9px;
}
.buzz-vizz .bv-pul-insp-hero-left {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.buzz-vizz .bv-pul-insp-time-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-pul-insp-time {
  color: var(--pul-accent);
  font-size: 11px;
  font-weight: 600;
}
.buzz-vizz .bv-pul-insp-peak-badge {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--pul-bg);
  background: var(--pul-accent);
  padding: 1px 5px;
  border-radius: 3px;
}
.buzz-vizz .bv-pul-insp-sub {
  font-size: 10px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-insp-big {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  line-height: 1.05;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-insp-big strong {
  color: var(--pul-ink);
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.02em;
}
.buzz-vizz .bv-pul-insp-big span {
  font-size: 9.5px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--pul-muted);
}

/* Mini oscilloscope waveform */
.buzz-vizz .bv-pul-insp-osc-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-insp-osc {
  width: 100%;
  height: 48px;
  display: block;
  border-radius: 5px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
  touch-action: none;
}
.buzz-vizz .bv-pul-insp-osc.interactive {
  cursor: ew-resize;
}
.buzz-vizz .bv-pul-osc-base {
  stroke: var(--pul-border);
  stroke-width: 1;
}
.buzz-vizz .bv-pul-osc-area {
  fill: var(--pul-ink);
  fill-opacity: 0.09;
}
.buzz-vizz .bv-pul-osc-line {
  fill: none;
  stroke: var(--pul-ink);
  stroke-width: 1.15;
  stroke-linejoin: miter;
}
.buzz-vizz .bv-pul-osc-human {
  fill: none;
  stroke: var(--pul-ink);
  stroke-width: 1.1;
  stroke-linejoin: miter;
  opacity: 0.9;
}
.buzz-vizz .bv-pul-osc-agent {
  fill: none;
  stroke: var(--pul-accent);
  stroke-width: 1.15;
  stroke-linejoin: miter;
  opacity: 0.92;
}
.buzz-vizz .bv-pul-pos-spark {
  margin-top: -3px;
}
.buzz-vizz .bv-pul-pos-svg {
  width: 100%;
  height: 22px;
  display: block;
}
.buzz-vizz .bv-pul-spark-avg {
  stroke: var(--pul-border);
  stroke-width: 0.9;
  stroke-dasharray: 2 3;
}
.buzz-vizz .bv-pul-spark-line {
  fill: none;
  stroke: var(--pul-muted);
  stroke-width: 1.1;
  stroke-linejoin: miter;
}
.buzz-vizz .bv-pul-osc-peak {
  fill: var(--pul-ink);
  opacity: 0.72;
}
.buzz-vizz .bv-pul-osc-cursor {
  stroke: var(--pul-accent);
  stroke-width: 1;
  stroke-dasharray: 2 2;
  opacity: 0.8;
}
.buzz-vizz .bv-pul-osc-dot {
  fill: var(--pul-accent);
  stroke: var(--pul-bg);
  stroke-width: 1.2;
}
.buzz-vizz .bv-pul-insp-osc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 9.5px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-insp-jump {
  border: 1px solid var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-accent);
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
  cursor: pointer;
}
.buzz-vizz .bv-pul-insp-jump:hover {
  background: var(--pul-accent);
  color: var(--pul-bg);
}
.buzz-vizz .bv-pul-insp-osc-btns {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-insp-step {
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-ink);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1;
  width: 19px;
  height: 18px;
  border-radius: 4px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.buzz-vizz .bv-pul-insp-step:hover:not(:disabled) {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-accent);
}
.buzz-vizz .bv-pul-insp-step:disabled {
  opacity: 0.32;
  cursor: default;
}

/* Weekday / period mini-bars */
.buzz-vizz .bv-pul-insp-bars {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 4px;
}
.buzz-vizz .bv-pul-insp-bars.periods {
  grid-template-columns: repeat(4, 1fr);
}
.buzz-vizz .bv-pul-bar-col {
  border: 1px solid transparent;
  background: var(--pul-surface-2);
  border-radius: 5px;
  padding: 4px 2px 3px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  color: var(--pul-muted);
  font-family: var(--mono);
  cursor: default;
}
.buzz-vizz .bv-pul-bar-col.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-bar-col.clickable:hover {
  border-color: var(--pul-border);
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-bar-col.on {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-accent);
}
.buzz-vizz .bv-pul-bar-val {
  font-size: 8.5px;
  line-height: 1;
}
.buzz-vizz .bv-pul-bar-track {
  width: 100%;
  max-width: 18px;
  height: 22px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.buzz-vizz .bv-pul-bar-fill {
  width: 70%;
  border-radius: 2px 2px 0 0;
  background: var(--pul-ink);
  opacity: 0.45;
  transition: height 160ms ease;
}
.buzz-vizz .bv-pul-bar-col.on .bv-pul-bar-fill {
  background: var(--pul-accent);
  opacity: 0.95;
}
.buzz-vizz .bv-pul-bar-lbl {
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
}

/* Row stats & People/Agents hairline ratio */
.buzz-vizz .bv-pul-insp-stats {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: 1px solid var(--pul-border);
  padding-top: 7px;
}
.buzz-vizz .bv-pul-stat-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.buzz-vizz .bv-pul-stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.buzz-vizz .bv-pul-stat-k {
  font-size: 9px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-stat-v {
  font-size: 11px;
  font-weight: 600;
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-stat-v small {
  font-size: 9.5px;
  font-weight: 400;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-ratio {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-ratio-bar {
  height: 4px;
  border-radius: 99px;
  overflow: hidden;
  display: flex;
  background: var(--pul-surface-2);
}
.buzz-vizz .bv-pul-ratio-h {
  background: var(--pul-ink);
  opacity: 0.85;
}
.buzz-vizz .bv-pul-ratio-a {
  background: var(--pul-accent);
  opacity: 0.88;
}
.buzz-vizz .bv-pul-ratio-lbls {
  display: flex;
  justify-content: space-between;
  font-size: 9.5px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-ratio-lbls strong {
  color: var(--pul-ink);
  font-weight: 600;
}

/* On-demand 5-minute spike drill-down (pinned) */
.buzz-vizz .bv-pul-insp-drill {
  border-top: 1px solid var(--pul-border);
  padding-top: 7px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.buzz-vizz .bv-pul-drill-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 9px;
  letter-spacing: 0.1em;
  font-weight: 600;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-drill-loading {
  color: var(--pul-accent);
  font-weight: 400;
  letter-spacing: 0.02em;
}
.buzz-vizz .bv-pul-drill-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-drill-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.buzz-vizz .bv-pul-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-ink);
  border-radius: 99px;
  padding: 2px 7px;
  font-family: var(--mono);
  font-size: 10px;
  max-width: 100%;
  cursor: default;
}
.buzz-vizz .bv-pul-pill.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-pill.clickable:hover {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-pill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 140px;
}
.buzz-vizz .bv-pul-pill-n {
  color: var(--pul-accent);
  font-weight: 600;
}
.buzz-vizz .bv-pul-drill-voices {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.buzz-vizz .bv-pul-voice {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 9.5px;
  color: var(--pul-muted);
  background: var(--pul-surface-2);
  border-radius: 4px;
  padding: 1px 5px;
}
.buzz-vizz .bv-pul-voice-name {
  color: var(--pul-ink);
  max-width: 92px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-voice-tag {
  font-size: 8px;
  font-weight: 600;
  color: var(--pul-accent);
  border: 1px solid var(--pul-accent-line);
  border-radius: 3px;
  padding: 0 3px;
  line-height: 1.3;
}
.buzz-vizz .bv-pul-voice-n {
  opacity: 0.78;
}
.buzz-vizz .bv-pul-drill-msgs {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.buzz-vizz .bv-pul-msg {
  text-align: left;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  border-radius: 6px;
  padding: 5px 7px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--mono);
  color: var(--pul-muted);
  cursor: default;
}
.buzz-vizz .bv-pul-msg.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-msg.clickable:hover {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-msg-meta {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-size: 9.5px;
}
.buzz-vizz .bv-pul-msg-meta strong {
  color: var(--pul-ink);
  font-weight: 600;
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-msg-ch {
  color: var(--pul-accent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 105px;
}
.buzz-vizz .bv-pul-msg-t {
  margin-left: auto;
  font-size: 9px;
  opacity: 0.72;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-msg-body {
  font-size: 10px;
  color: var(--pul-ink);
  opacity: 0.88;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-insp-osc-hint {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-pul-insp-link {
  border: none;
  background: transparent;
  padding: 0;
  font-family: var(--mono);
  font-size: inherit;
  color: var(--pul-accent);
  font-weight: 600;
  cursor: pointer;
}
.buzz-vizz .bv-pul-insp-link:hover {
  text-decoration: underline;
}

/* Overview state inside docked right rail */
.buzz-vizz .bv-pul-ov-badge {
  font-size: 9.5px;
  color: var(--pul-muted);
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
  border-radius: 4px;
  padding: 2px 6px;
  white-space: nowrap;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-ov-sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.buzz-vizz .bv-pul-ov-top {
  border-top: 1px solid var(--pul-border);
  padding-top: 9px;
}
.buzz-vizz .bv-pul-top-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.buzz-vizz .bv-pul-top-item {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-ink);
  font-family: var(--mono);
  font-size: 10.5px;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  transition: border-color 120ms ease;
}
.buzz-vizz .bv-pul-top-item:hover,
.buzz-vizz .bv-pul-top-item:focus-visible {
  border-color: var(--pul-accent-line);
}
.buzz-vizz .bv-pul-top-bar {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--pul-accent-soft);
  pointer-events: none;
  z-index: 0;
}
.buzz-vizz .bv-pul-top-rank {
  position: relative;
  z-index: 1;
  color: var(--pul-accent);
  font-weight: 600;
  font-size: 9.5px;
  min-width: 18px;
}
.buzz-vizz .bv-pul-top-lbl {
  position: relative;
  z-index: 1;
  color: var(--pul-ink);
  font-weight: 500;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-top-val {
  position: relative;
  z-index: 1;
  color: var(--pul-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  min-width: 34px;
  text-align: right;
}
.buzz-vizz .bv-pul-top-spark {
  position: relative;
  z-index: 1;
  width: 64px;
  height: 16px;
  flex-shrink: 0;
  display: block;
}

/* Zoomed ±1h local 5-minute burst micro-bars */
.buzz-vizz .bv-pul-local-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.buzz-vizz .bv-pul-local-bars {
  display: grid;
  grid-template-columns: repeat(25, minmax(0, 1fr));
  gap: 2px;
  height: 30px;
  align-items: end;
  padding: 3px 4px;
  border-radius: 5px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
}
.buzz-vizz .bv-pul-local-col {
  border: none;
  background: transparent;
  padding: 0;
  height: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  cursor: default;
  border-radius: 2px;
}
.buzz-vizz .bv-pul-local-col.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-local-col.clickable:hover {
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-local-col.on {
  background: var(--pul-accent-soft);
  box-shadow: inset 0 0 0 1px var(--pul-accent-line);
}
.buzz-vizz .bv-pul-local-stack {
  width: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  border-radius: 1px 1px 0 0;
  overflow: hidden;
}
.buzz-vizz .bv-pul-local-h {
  display: block;
  width: 100%;
  background: var(--pul-ink);
  opacity: 0.78;
}
.buzz-vizz .bv-pul-local-a {
  display: block;
  width: 100%;
  background: var(--pul-accent);
  opacity: 0.92;
}
.buzz-vizz .bv-pul-local-zero {
  display: block;
  width: 100%;
  height: 1px;
  background: var(--pul-border);
}

/* Tufte Small Multiples: 7-day or 4×6h aligned sparklines on a shared Y-scale */
.buzz-vizz .bv-pul-sm-sec {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.buzz-vizz .bv-pul-sm-grid {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-sm-row {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) 34px;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: 1px solid transparent;
  background: var(--pul-surface-2);
  border-radius: 5px;
  padding: 3px 6px;
  font-family: var(--mono);
  color: var(--pul-muted);
  text-align: left;
  cursor: default;
}
.buzz-vizz .bv-pul-sm-row.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-sm-row.clickable:hover {
  border-color: var(--pul-border);
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-sm-row.on {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-sm-lbl {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-sm-row.on .bv-pul-sm-lbl {
  color: var(--pul-accent);
}
.buzz-vizz .bv-pul-sm-svg {
  width: 100%;
  height: 18px;
  display: block;
}
.buzz-vizz .bv-pul-sm-guide {
  stroke: var(--pul-border);
  stroke-width: 0.7;
  stroke-dasharray: 1.5 2;
  opacity: 0.55;
}
.buzz-vizz .bv-pul-sm-val {
  font-size: 9.5px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--pul-muted);
}

/* 30 × 10-second burst cadence histogram (pinned 5-minute window) */
.buzz-vizz .bv-pul-cadence {
  display: grid;
  grid-template-columns: repeat(30, minmax(0, 1fr));
  gap: 1.5px;
  height: 28px;
  align-items: end;
  padding: 3px 4px;
  border-radius: 5px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
}
.buzz-vizz .bv-pul-cad-col {
  height: 100%;
  display: flex;
  align-items: flex-end;
}
.buzz-vizz .bv-pul-cad-stack {
  width: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  border-radius: 1px 1px 0 0;
  overflow: hidden;
}
.buzz-vizz .bv-pul-cad-axis {
  display: flex;
  justify-content: space-between;
  font-size: 9px;
  color: var(--pul-muted);
  opacity: 0.85;
}

/* Horizontal proportional share bars (Channels & Voices) */
.buzz-vizz .bv-pul-hbar-sec {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 3px;
}
.buzz-vizz .bv-pul-hbars {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-hbar-row {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  border-radius: 5px;
  padding: 4px 7px;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--pul-ink);
  text-align: left;
  cursor: default;
}
.buzz-vizz .bv-pul-hbar-row.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-hbar-row.clickable:hover {
  border-color: var(--pul-accent-line);
}
.buzz-vizz .bv-pul-hbar-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--pul-accent-soft);
  pointer-events: none;
  z-index: 0;
}
.buzz-vizz .bv-pul-hbar-fill.human {
  background: rgba(242, 242, 245, 0.12);
}
.buzz-vizz[data-bv-theme="light"] .bv-pul-hbar-fill.human {
  background: rgba(20, 20, 22, 0.1);
}
.buzz-vizz .bv-pul-hbar-fill.agent {
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-hbar-lbl {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-hbar-val {
  position: relative;
  z-index: 1;
  flex-shrink: 0;
  color: var(--pul-muted);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-pul-hbar-val small {
  font-size: 9px;
  opacity: 0.78;
}

/* 7×24 Circadian Heatmap Matrix (Overview) */
.buzz-vizz .bv-pul-heat-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 7px 5px;
  border-radius: 6px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
}
.buzz-vizz .bv-pul-heat-grid {
  display: flex;
  flex-direction: column;
  gap: 2.5px;
}
.buzz-vizz .bv-pul-heat-row {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: center;
  gap: 5px;
}
.buzz-vizz .bv-pul-heat-lbl {
  font-size: 8.5px;
  color: var(--pul-muted);
  text-transform: uppercase;
}
.buzz-vizz .bv-pul-heat-cells {
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 1.5px;
}
.buzz-vizz .bv-pul-heat-cell {
  display: block;
  height: 9px;
  border-radius: 1.5px;
  background: var(--pul-ink);
}
.buzz-vizz .bv-pul-heat-cell.hot {
  background: var(--pul-accent);
}
.buzz-vizz .bv-pul-heat-axis {
  display: flex;
  justify-content: space-between;
  padding-left: 23px;
  font-size: 8.5px;
  color: var(--pul-muted);
  opacity: 0.78;
}

.buzz-vizz .bv-pul-insp-foot {
  border-top: 1px solid var(--pul-border);
  padding-top: 6px;
  font-size: 9.5px;
  color: var(--pul-muted);
  opacity: 0.8;
}
.buzz-vizz .bv-pul-sep {
  margin: 0 4px;
  opacity: 0.5;
}

.buzz-vizz .bv-pul-hint {
  position: absolute;
  right: 16px;
  top: 13px;
  z-index: 2;
  pointer-events: none;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pul-muted);
  opacity: 0.72;
}

/* Empty / loading centered pulse */
.buzz-vizz .bv-pul-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  pointer-events: none;
  z-index: 2;
}
.buzz-vizz .bv-pul-empty-line {
  width: 140px;
  height: 1px;
  background: var(--pul-ink);
  opacity: 0.45;
  animation: bv-pul-scan 1.8s ease-in-out infinite;
}
.buzz-vizz .bv-pul-empty-copy {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--pul-muted);
}
@keyframes bv-pul-scan {
  0%, 100% { opacity: 0.25; transform: scaleX(0.86); }
  50% { opacity: 0.85; transform: scaleX(1.06); }
}

/* Subtle CSS-only thumbnail motion for PulsarThumbnail */
.buzz-vizz .bv-gal-pul-a {
  transform-origin: 60px 70px;
  animation: bv-gal-pul-wave 5.6s ease-in-out infinite;
}
.buzz-vizz .bv-gal-pul-b {
  transform-origin: 60px 98px;
  animation: bv-gal-pul-wave 4.2s ease-in-out infinite 0.9s;
}
.buzz-vizz .bv-gal-pul-beacon {
  transform-origin: center;
  animation: bv-gal-pul-pip 2.8s ease-in-out infinite;
}
@keyframes bv-gal-pul-wave {
  0%, 100% { transform: scaleY(1); }
  50% { transform: scaleY(1.06); }
}
@keyframes bv-gal-pul-pip {
  0%, 100% { opacity: 0.95; }
  50% { opacity: 0.35; }
}
@media (prefers-reduced-motion: reduce) {
  .buzz-vizz .bv-pul-empty-line,
  .buzz-vizz .bv-pul-rail-inner,
  .buzz-vizz .bv-pul-inspector:not(.docked),
  .buzz-vizz .bv-gal-pul-a,
  .buzz-vizz .bv-gal-pul-b,
  .buzz-vizz .bv-gal-pul-beacon {
    animation: none;
  }
  .buzz-vizz .bv-pul-rail {
    transition: none;
  }
}

/* Narrow / compact side-panel layout */
@container bv-shell (max-width: 640px) {
  .buzz-vizz .bv-pul-inspector {
    top: auto;
    bottom: 42px;
    left: 12px;
    right: 12px;
    max-width: none;
  }
  .buzz-vizz .bv-pul-hint {
    display: none;
  }
}
`;
function mountStyles() {
	if (typeof document === "undefined") return () => {};
	const style = document.createElement("style");
	style.setAttribute("data-buzz-vizz", "true");
	style.textContent = CSS + SHELL_CSS + GALLERY_CSS + PULSAR_CSS;
	document.head.appendChild(style);
	return () => {
		style.remove();
	};
}
// src/art-logo.tsx
var BLINK = {
	values: "27;2;27;2;27;27",
	keyTimes: "0;0.019;0.037;0.056;0.103;1",
	dur: "7s",
	begin: "2s",
	repeatCount: "indefinite"
};
function BuzzLogo({ className = "art-logo", width = 44, height = 29 } = {}) {
	const maskId = React.useId();
	return /* @__PURE__ */ React.createElement("svg", {
		className,
		viewBox: "0 0 466 309",
		width,
		height,
		"aria-label": "Buzz",
		role: "img",
		focusable: "false"
	}, /* @__PURE__ */ React.createElement("defs", null, /* @__PURE__ */ React.createElement("mask", { id: maskId }, /* @__PURE__ */ React.createElement("circle", {
		cx: "91.7",
		cy: "154.5",
		r: "91.7",
		fill: "white"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "374.3",
		cy: "154.5",
		r: "91.7",
		fill: "white"
	}), /* @__PURE__ */ React.createElement("rect", {
		x: "128",
		y: "0",
		width: "210",
		height: "309",
		rx: "34",
		fill: "white"
	}), /* @__PURE__ */ React.createElement("ellipse", {
		cx: "193.3",
		cy: "84.4",
		rx: "27",
		ry: "27",
		fill: "black"
	}, /* @__PURE__ */ React.createElement("animate", {
		attributeName: "ry",
		...BLINK
	})), /* @__PURE__ */ React.createElement("ellipse", {
		cx: "276",
		cy: "84.4",
		rx: "27",
		ry: "27",
		fill: "black"
	}, /* @__PURE__ */ React.createElement("animate", {
		attributeName: "ry",
		...BLINK
	})), /* @__PURE__ */ React.createElement("rect", {
		x: "166.3",
		y: "157.2",
		width: "136.9",
		height: "38.3",
		rx: "5",
		fill: "black"
	}), /* @__PURE__ */ React.createElement("rect", {
		x: "166.9",
		y: "235.1",
		width: "136.2",
		height: "37.6",
		rx: "5",
		fill: "black"
	}))), /* @__PURE__ */ React.createElement("rect", {
		className: "art-logo-fill",
		x: "0",
		y: "0",
		width: "466",
		height: "309",
		mask: `url(#${maskId})`
	}));
}
// src/keyboard-scope.ts
function isEditableTarget(target) {
	if (!(target instanceof HTMLElement)) return false;
	if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable) return true;
	if (typeof target.closest === "function") {
		if (target.closest("[contenteditable=\"\"], [contenteditable=\"true\"], [role=\"textbox\"]")) return true;
	}
	return false;
}
/**
* Returns true only when the keyboard event originated inside or while focus is within
* the given plugin container (or its enclosing `.buzz-vizz` shell).
*/
function isEventInPluginScope(e, container) {
	if (!container) return false;
	const scope = container.closest?.(".buzz-vizz") ?? container;
	const target = e.target;
	if (target instanceof Node && scope.contains(target)) return true;
	const active = typeof document !== "undefined" ? document.activeElement : null;
	if (active instanceof Node && scope.contains(active)) return true;
	return false;
}
// src/host-theme.ts
function parseExplicitTheme(el) {
	if (!el) return null;
	const attr = (el.getAttribute("data-theme") || el.getAttribute("data-color-scheme") || el.getAttribute("data-mode") || "").trim().toLowerCase();
	if (attr === "light") return true;
	if (attr === "dark") return false;
	const cls = el.classList;
	if (cls) {
		if (cls.contains("theme-light") || cls.contains("light-theme") || cls.contains("light")) return true;
		if (cls.contains("theme-dark") || cls.contains("dark-theme") || cls.contains("dark")) return false;
	}
	return null;
}
function parseColorLuminance(raw) {
	if (!raw) return null;
	const s = raw.trim().toLowerCase();
	if (!s || s === "transparent" || s === "none" || s === "inherit" || s === "initial") return null;
	const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
	if (rgb) {
		const r = Number(rgb[1]);
		const g = Number(rgb[2]);
		const b = Number(rgb[3]);
		const aRaw = rgb[4];
		const alpha = aRaw === void 0 ? 1 : aRaw.endsWith("%") ? Number(aRaw.slice(0, -1)) / 100 : Number(aRaw);
		if (!Number.isFinite(alpha) || alpha < .1) return null;
		if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
		return (.2126 * r + .7152 * g + .0722 * b) / 255;
	}
	const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
	if (hex) {
		const h = hex[1];
		let r = 0;
		let g = 0;
		let b = 0;
		let a = 1;
		if (h.length === 3) {
			r = parseInt(h[0] + h[0], 16);
			g = parseInt(h[1] + h[1], 16);
			b = parseInt(h[2] + h[2], 16);
		} else {
			r = parseInt(h.slice(0, 2), 16);
			g = parseInt(h.slice(2, 4), 16);
			b = parseInt(h.slice(4, 6), 16);
			if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
		}
		if (a < .1) return null;
		return (.2126 * r + .7152 * g + .0722 * b) / 255;
	}
	return null;
}
function readComputedHostTheme(el) {
	if (!el || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return null;
	try {
		const cs = window.getComputedStyle(el);
		const scheme = (cs.colorScheme || "").trim().toLowerCase();
		if (scheme === "light") return true;
		if (scheme === "dark") return false;
		for (const token of [
			"--surface-panel",
			"--surface-canvas",
			"--surface-base"
		]) {
			const lum = parseColorLuminance(cs.getPropertyValue(token));
			if (lum !== null) return lum > .5;
		}
		const bgLum = parseColorLuminance(cs.backgroundColor);
		if (bgLum !== null) return bgLum > .5;
	} catch {}
	return null;
}
/** Detect whether Buzz's host UI is currently rendered in light theme. */
function isHostLightTheme(el) {
	if (typeof document !== "undefined") {
		const candidates = [];
		if (el) {
			let cur = el.parentElement;
			for (let i = 0; i < 6 && cur; i++) {
				candidates.push(cur);
				cur = cur.parentElement;
			}
		}
		candidates.push(document.documentElement, document.body);
		for (const node of candidates) {
			const explicit = parseExplicitTheme(node);
			if (explicit !== null) return explicit;
		}
		for (const node of [
			el?.parentElement,
			document.documentElement,
			document.body
		]) {
			const computed = readComputedHostTheme(node);
			if (computed !== null) return computed;
		}
	}
	if (typeof window !== "undefined" && typeof window.matchMedia === "function") return Boolean(window.matchMedia("(prefers-color-scheme: light)")?.matches);
	return false;
}
/** Subscribe to both Buzz host theme mutations and OS prefers-color-scheme changes. */
function subscribeHostTheme(cb, el) {
	let last = isHostLightTheme(el);
	const check = () => {
		const next = isHostLightTheme(el);
		if (next !== last) {
			last = next;
			cb(next);
		}
	};
	const mq = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null;
	mq?.addEventListener?.("change", check);
	let mo = null;
	if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
		mo = new MutationObserver(check);
		const opts = {
			attributes: true,
			attributeFilter: [
				"data-theme",
				"data-color-scheme",
				"data-mode",
				"class",
				"style"
			]
		};
		if (document.documentElement) mo.observe(document.documentElement, opts);
		if (document.body) mo.observe(document.body, opts);
		if (el?.parentElement && el.parentElement !== document.body && el.parentElement !== document.documentElement) mo.observe(el.parentElement, opts);
	}
	return () => {
		mq?.removeEventListener?.("change", check);
		mo?.disconnect();
	};
}
// src/art-stream-types.ts
/**
* Seventeen honest Nostr event-kind columns across five platen areas matching the full Buzz
* relay subscription (including channel, global, gift-wrapped/encrypted, and self-scoped events).
* LIVE columns (especially 20001/20003 Presence & 20002 Typing) carry generous width so concurrent
* events on the same row are physically spaced without overlapping.
*/
var NOSTR_COLUMNS = [
	{
		id: "k9",
		group: "chat",
		groupLabel: "CHAT",
		code: "9",
		shortCode: "9",
		kindLabel: "kind 9",
		name: "Channel Message",
		description: "NIP-29 chat message posted in a channel or direct message.",
		weight: 1.05
	},
	{
		id: "k1111",
		group: "chat",
		groupLabel: "CHAT",
		code: "1111",
		shortCode: "1111",
		kindLabel: "kind 1111",
		name: "Thread Reply",
		description: "NIP-22 threaded comment or subthread reply.",
		weight: .85
	},
	{
		id: "k7",
		group: "chat",
		groupLabel: "CHAT",
		code: "7",
		shortCode: "7",
		kindLabel: "kind 7",
		name: "Reaction",
		description: "NIP-25 emoji reaction attached to a message.",
		weight: .8
	},
	{
		id: "k5",
		group: "chat",
		groupLabel: "CHAT",
		code: "5",
		shortCode: "5",
		kindLabel: "kind 5",
		name: "Deletion",
		description: "NIP-09 author request to delete an earlier event.",
		weight: .65
	},
	{
		id: "k1",
		group: "chat",
		groupLabel: "CHAT",
		code: "1",
		shortCode: "1",
		kindLabel: "kind 1",
		name: "Short Note",
		description: "NIP-01 short-form public text note.",
		weight: .65
	},
	{
		id: "k30023",
		group: "chat",
		groupLabel: "CHAT",
		code: "30023",
		shortCode: "30k",
		kindLabel: "kind 30023",
		name: "Shared Note",
		description: "NIP-23 long-form shared note or team runbook.",
		weight: .75
	},
	{
		id: "k20002",
		group: "live",
		groupLabel: "LIVE",
		code: "20002",
		shortCode: "20k2",
		kindLabel: "kind 20002 / 24810",
		name: "Typing & Bursts",
		description: "Ephemeral live typing pulses and huddle emoji reaction bursts.",
		weight: 2.15
	},
	{
		id: "k20001",
		group: "live",
		groupLabel: "LIVE",
		code: "20001",
		shortCode: "20k1",
		kindLabel: "kind 20001 / 20003",
		name: "Presence",
		description: "Ephemeral human and agent online presence heartbeats broadcast across the relay.",
		weight: 5.9
	},
	{
		id: "k30315",
		group: "live",
		groupLabel: "LIVE",
		code: "30315",
		shortCode: "30315",
		kindLabel: "kind 30315",
		name: "User Status",
		description: "NIP-38 custom user availability or status message.",
		weight: .85
	},
	{
		id: "k0",
		group: "channels",
		groupLabel: "CHANNELS",
		code: "0",
		shortCode: "0",
		kindLabel: "kind 0 / 3 / 100xx",
		name: "Profiles & Lists",
		description: "User and agent profiles, contacts, lists, custom emojis, and verified profiles.",
		weight: .8
	},
	{
		id: "k39000",
		group: "channels",
		groupLabel: "CHANNELS",
		code: "39000",
		shortCode: "39k",
		kindLabel: "kind 39000–39009",
		name: "Channel State",
		description: "NIP-29 channel metadata, admins, member rosters, roles, and relay summaries.",
		weight: .9
	},
	{
		id: "k9000",
		group: "channels",
		groupLabel: "CHANNELS",
		code: "9000",
		shortCode: "9k",
		kindLabel: "kind 8000–9050 / 1353x",
		name: "Membership & Mod",
		description: "NIP-29/43 joins, leaves, member changes, moderation, and identity archival.",
		weight: .85
	},
	{
		id: "k400xx",
		group: "app",
		groupLabel: "APP",
		code: "400xx",
		shortCode: "40k",
		kindLabel: "kind 40002–40100 / 30623 / 410xx",
		name: "Canvas, Pins & Files",
		description: "Channel canvas updates, pins, edits, diffs, files, system notices, and DM actions.",
		weight: .85
	},
	{
		id: "k450xx",
		group: "app",
		groupLabel: "APP",
		code: "450xx",
		shortCode: "45k",
		kindLabel: "kind 45001–45011 / 16xx / 3061x",
		name: "Forum, Artifacts & Git",
		description: "Forum posts, votes, comments, NIP-AR artifacts, and NIP-34 Git repos, PRs, and projects.",
		weight: .85
	},
	{
		id: "k48xxx",
		group: "app",
		groupLabel: "APP",
		code: "43–48k",
		shortCode: "48k",
		kindLabel: "kind 43k / 46k / 48k / 3017x",
		name: "Huddles, Jobs & Flows",
		description: "Huddles, agent jobs, workflows, agent/team definitions, feedback, and audit entries.",
		weight: .85
	},
	{
		id: "k1059",
		group: "private",
		groupLabel: "PRIVATE",
		code: "WRAP",
		shortCode: "1059",
		kindLabel: "kind 1059 / 24200 / 44200 / 30174",
		name: "Gift Wrap & Encrypted",
		description: "NIP-59 gift-wrapped envelopes, encrypted agent observer frames, turn metrics, engrams, and pairing (ciphertext redacted).",
		weight: .85
	},
	{
		id: "kpriv",
		group: "private",
		groupLabel: "PRIVATE",
		code: "PRIV",
		shortCode: "PRV",
		kindLabel: "kind 4410x / 30622 / 303xx / other",
		name: "Private & Other Relay",
		description: "Personal membership notices, DM visibility, reminders, push leases, read state, and unmapped custom kinds.",
		weight: .8
	}
];
var TOTAL_COLUMNS = NOSTR_COLUMNS.length;
function columnIndexForKind(kind) {
	if (kind === 9) return 0;
	if (kind === 1111) return 1;
	if (kind === 7) return 2;
	if (kind === 5) return 3;
	if (kind === 1) return 4;
	if (kind === 30023) return 5;
	if (kind === 20002 || kind === 24810) return 6;
	if (kind === 20001 || kind === 20003) return 7;
	if (kind === 30315) return 8;
	if (kind === 0 || kind === 3 || kind >= 1e4 && kind <= 10030 || kind === 3e4 || kind === 30003 || kind === 30030 || kind === 30180 || kind === 30382) return 9;
	if (kind >= 39e3 && kind <= 39009 || kind === 41 || kind === 40901 || kind === 40902) return 10;
	if (kind >= 8e3 && kind <= 8003 || kind >= 9e3 && kind <= 9050 || kind === 13534 || kind === 13535 || kind === 28936) return 11;
	if (kind >= 4e4 && kind <= 40199 || kind === 30623 || kind === 1063 || kind >= 41e3 && kind <= 41999) return 12;
	if (kind >= 45e3 && kind <= 45099 || kind >= 1617 && kind <= 1633 || kind === 30617 || kind === 30618 || kind === 30621) return 13;
	if (kind >= 43e3 && kind <= 43999 || kind >= 46e3 && kind <= 46999 || kind >= 48e3 && kind <= 48999 || kind === 30620 || kind >= 30175 && kind <= 30178 || kind === 10100 || kind === 42e3 || kind === 1984) return 14;
	if (kind === 1059 || kind === 24200 || kind === 44200 || kind === 30174 || kind === 24134 || kind === 24245) return 15;
	return 16;
}
/** True for gift-wrapped or NIP-44/NIP-59 encrypted envelope kinds rendered with a sealed outline. */
function isWrappedOrEncryptedKind(kind) {
	return kind === 1059 || kind === 24200 || kind === 44200 || kind === 30174 || kind === 24134;
}
/** Exact human-readable names for every registered Buzz & Nostr event kind. */
var BUZZ_KIND_NAMES = {
	0: "Profile",
	1: "Short Note",
	3: "Contact List",
	5: "Deletion",
	7: "Reaction",
	9: "Channel Message",
	41: "Channel Metadata",
	1059: "Gift Wrap",
	1063: "File Metadata",
	1111: "Thread Reply",
	1617: "Git Patch",
	1618: "Git Pull Request",
	1619: "Git PR Update",
	1621: "Git Issue",
	1630: "Git Status Open",
	1631: "Git Status Merged",
	1632: "Git Status Closed",
	1633: "Git Status Draft",
	1984: "Report",
	8e3: "Member Added",
	8001: "Member Removed",
	8002: "Identity Archived",
	8003: "Identity Unarchived",
	9e3: "Add Member",
	9001: "Remove Member",
	9002: "Edit Channel",
	9005: "Delete Event",
	9007: "Create Channel",
	9008: "Delete Channel",
	9009: "Create Invite",
	9021: "Join Request",
	9022: "Leave Request",
	9030: "Relay Add Member",
	9031: "Relay Remove Member",
	9032: "Relay Change Role",
	9033: "Workspace Profile",
	9035: "Archive Request",
	9036: "Unarchive Request",
	9040: "Moderation Ban",
	9041: "Moderation Unban",
	9042: "Moderation Timeout",
	9043: "Moderation Untimeout",
	9044: "Resolve Report",
	9050: "Solo Member Role",
	1e4: "Mute List",
	10001: "Pin List",
	10002: "Relay List",
	10003: "Bookmark List",
	10030: "Emoji List",
	10100: "Agent Profile",
	13534: "Membership Roster",
	13535: "Archived Identities",
	20001: "Presence",
	20002: "Typing Pulse",
	20003: "Agent Presence",
	24134: "Device Pairing",
	24200: "Agent Observer Frame",
	24245: "Operator Listener",
	24810: "Huddle Reaction",
	28936: "Relay Leave Request",
	3e4: "Follow Set",
	30003: "Bookmark Set",
	30023: "Shared Note",
	30030: "Emoji Set",
	30078: "Read State",
	30174: "Agent Engram",
	30175: "Agent Persona",
	30176: "Team",
	30177: "Managed Agent",
	30178: "Team Catalog",
	30179: "Private Managed Agent",
	30180: "Custom Emoji",
	30300: "Event Reminder",
	30315: "User Status",
	30350: "Push Lease",
	30382: "Verified Profile",
	30617: "Git Repository",
	30618: "Git Repo State",
	30620: "Workflow Definition",
	30621: "Multi-Repo Project",
	30622: "DM Visibility",
	30623: "Channel Pins",
	39e3: "Channel Metadata",
	39001: "Channel Admins",
	39002: "Channel Members",
	39003: "Channel Roles",
	39005: "Thread Summary",
	39006: "Window Bounds",
	39007: "Thread Bounds",
	39008: "Membership Snapshot",
	39009: "Public Membership",
	40002: "Stream Message v2",
	40003: "Message Edit",
	40004: "Pinned Message",
	40005: "Bookmarked Message",
	40006: "Scheduled Message",
	40007: "Message Reminder",
	40008: "Diff Message",
	40010: "Pin Message",
	40011: "Unpin Message",
	40099: "System Message",
	40100: "Channel Canvas",
	40901: "Channel Summary",
	40902: "Presence Snapshot",
	41001: "DM Created",
	41010: "Open DM",
	41011: "DM Add Member",
	41012: "Hide DM",
	42e3: "Product Feedback",
	43001: "Agent Job Request",
	43002: "Agent Job Accepted",
	43003: "Agent Job Progress",
	43004: "Agent Job Result",
	43005: "Agent Job Cancel",
	43006: "Agent Job Error",
	44100: "Member Added Notice",
	44101: "Member Removed Notice",
	44200: "Agent Turn Metric",
	45001: "Forum Post",
	45002: "Forum Vote",
	45003: "Forum Comment",
	45010: "Artifact",
	45011: "Artifact Removal",
	46001: "Workflow Triggered",
	46002: "Workflow Step Started",
	46003: "Workflow Step Completed",
	46004: "Workflow Step Failed",
	46005: "Workflow Completed",
	46006: "Workflow Failed",
	46007: "Workflow Cancelled",
	46010: "Workflow Approval Requested",
	46011: "Workflow Approval Granted",
	46012: "Workflow Approval Denied",
	46020: "Workflow Trigger",
	46030: "Approval Grant",
	46031: "Approval Deny",
	48001: "Audit Entry",
	48100: "Huddle Started",
	48101: "Huddle Joined",
	48102: "Huddle Left",
	48103: "Huddle Ended",
	48104: "Huddle Liveness",
	48106: "Huddle Guidelines"
};
function readStreamPalette(el) {
	if (isHostLightTheme(el)) return {
		light: true,
		bed: "#ffffff",
		card: "#e8e6dd",
		cardEdge: "#d2cfc3",
		headTop: "#e3e1d7",
		headBottom: "#e8e6dd",
		headBorder: "rgba(63, 66, 61, 0.42)",
		ink: "#3f423d",
		inkRgb: "63, 66, 61",
		muted: "rgba(63, 66, 61, 0.62)",
		hairline: "rgba(63, 66, 61, 0.14)",
		hairlineStrong: "rgba(63, 66, 61, 0.34)",
		foldDark: "rgba(42, 44, 40, 0.18)",
		foldLight: "rgba(255, 255, 255, 0.62)",
		bevelDark: "rgba(24, 24, 22, 0.22)",
		bevelLight: "rgba(255, 255, 255, 0.72)",
		hole: "#262729",
		sprocket: ""
	};
	return {
		light: false,
		bed: "#0d0d0e",
		card: "#1f2021",
		cardEdge: "#343537",
		headTop: "#191a1b",
		headBottom: "#1f2021",
		headBorder: "rgba(216, 213, 204, 0.36)",
		ink: "#d8d5cc",
		inkRgb: "216, 213, 204",
		muted: "rgba(216, 213, 204, 0.6)",
		hairline: "rgba(216, 213, 204, 0.13)",
		hairlineStrong: "rgba(216, 213, 204, 0.3)",
		foldDark: "rgba(216, 213, 204, 0.16)",
		foldLight: "rgba(0, 0, 0, 0.35)",
		bevelDark: "rgba(0, 0, 0, 0.55)",
		bevelLight: "rgba(216, 213, 204, 0.22)",
		hole: "#dddad0",
		sprocket: ""
	};
}
function hash01(str) {
	let h = 0x811c9dc5;
	for (let i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return (h >>> 0) / 0xffffffff;
}
function tagValue(event, key) {
	for (const t of event.tags ?? []) if (t[0] === key && t[1]) return t[1];
}
var HEX64_RE = /^[0-9a-f]{64}$/i;
function isEventIdRef(value) {
	if (!value) return false;
	return HEX64_RE.test(value) || value.length >= 4 && !/\s/.test(value);
}
/**
* Extract all distinct Nostr event IDs explicitly referenced by this event's protocol tags
* (`e` reply/root/target, `q` quote, `buzz:request` causal trigger), excluding self-references.
*/
function extractReferencedEventIds(event) {
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	for (const t of event.tags ?? []) {
		if (!t || t.length < 2) continue;
		const tag = t[0];
		if (tag !== "e" && tag !== "q" && tag !== "buzz:request") continue;
		const id = t[1];
		if (!isEventIdRef(id) || id === event.id || seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out;
}
/** Resolve the primary parent message ID for ambient reply arcs (request > reply > root > first e). */
function primaryReplyTargetId(event) {
	let requestId;
	let replyId;
	let rootId;
	let fallbackE;
	for (const t of event.tags ?? []) {
		if (!t || t.length < 2) continue;
		const id = t[1];
		if (!isEventIdRef(id) || id === event.id) continue;
		if (t[0] === "buzz:request" && !requestId) requestId = id;
		else if (t[0] === "e") {
			const marker = t[3];
			if (marker === "reply" && !replyId) replyId = id;
			else if (marker === "root" && !rootId) rootId = id;
			else if (!marker && !fallbackE) fallbackE = id;
		}
	}
	return requestId ?? replyId ?? rootId ?? fallbackE;
}
/**
* Resolve an event's honest millisecond timestamp for vertical placement on the telemetry strip:
* - Uses exact `created_at * 1000 + ms` when Buzz's `["ms", "<0..999>"]` tag is present.
* - For Nostr events carrying integer-second `created_at` only (e.g. kind 20001/20002),
*   places each event deterministically (`hash01(event.id)`) within its feasible emission window
*   inside `[created_at * 1000, min(created_at * 1000 + 999, receivedMs)]` so events stay strictly
*   inside their true `created_at` second without piling up on `.999` second boundaries or 60ms IPC batch rows.
* - Guards against severely misconfigured future sender clocks (> 2s ahead of local wall clock).
*/
function resolveStreamEventTimeMs(event, receivedMs, wallMs = receivedMs) {
	const MAX_FUTURE_SKEW_MS = 2e3;
	let tsMs;
	if (!(event.kind === 1059 && typeof event.created_at === "number" && Number.isFinite(event.created_at) && Math.abs(receivedMs - event.created_at * 1e3) > 6e4) && typeof event.created_at === "number" && Number.isFinite(event.created_at) && event.created_at > 0) {
		const secStart = event.created_at * 1e3;
		const secEnd = secStart + 999;
		const msTag = tagValue(event, "ms");
		const parsedMs = msTag !== void 0 ? Number.parseInt(msTag, 10) : NaN;
		if (Number.isFinite(parsedMs) && parsedMs >= 0 && parsedMs < 1e3) tsMs = secStart + parsedMs;
		else {
			const jitter = hash01(event.id || `${event.pubkey}:${event.created_at}`);
			if (receivedMs <= secStart) tsMs = secStart <= wallMs + MAX_FUTURE_SKEW_MS ? secStart + jitter * 120 : wallMs;
			else if (receivedMs <= secEnd) {
				const lo = Math.max(secStart, receivedMs - 260);
				tsMs = lo + jitter * (receivedMs - lo);
			} else {
				const lo = Math.max(secStart, Math.min(receivedMs - 340, secEnd - 180));
				tsMs = lo + jitter * (secEnd - lo);
			}
		}
	} else tsMs = receivedMs;
	if (tsMs > wallMs + MAX_FUTURE_SKEW_MS) tsMs = wallMs;
	return tsMs;
}
/**
* Compute an honest continuous horizontal position in `[0.08, 0.92]` inside a column.
* Avoids discrete grid quantization (so narrow/transient widths can never collapse tracks into
* evenly spaced vertical bars or a single center spine) while still nudging truly simultaneous
* events (`±260ms`) apart by `pitchPx` so marks stay legible without overlapping.
*/
function pickHonestColumnSpread(colIndex, colW, preferredHash, tsMs, punches) {
	const minSpread = .08;
	const maxSpread = .92;
	const usableSpan = .8400000000000001;
	const home = minSpread + (Number.isFinite(preferredHash) ? Math.max(0, Math.min(1, preferredHash)) : .5) * usableSpan;
	const minClearanceNorm = (colIndex === 7 ? 7 : colIndex === 6 ? 13 : 9) / Math.max(24, colW);
	if (minClearanceNorm >= usableSpan * .65) return home;
	const timeWindowMs = 260;
	const nearbySpreads = [];
	for (let i = punches.length - 1; i >= 0; i--) {
		const p = punches[i];
		if (p.colIndex !== colIndex) continue;
		if (Math.abs(p.tsMs - tsMs) <= timeWindowMs) nearbySpreads.push(p.spread);
	}
	if (nearbySpreads.length === 0) return home;
	const isClear = (candidate) => {
		for (let i = 0; i < nearbySpreads.length; i++) if (Math.abs(nearbySpreads[i] - candidate) < minClearanceNorm) return false;
		return true;
	};
	if (isClear(home)) return home;
	const maxSteps = Math.ceil(usableSpan / minClearanceNorm) + 1;
	for (let step = 1; step <= maxSteps; step++) {
		const offset = step * minClearanceNorm;
		const right = home + offset;
		if (right <= maxSpread && isClear(right)) return right;
		const left = home - offset;
		if (left >= minSpread && isClear(left)) return left;
	}
	return home;
}
function kindLabel(kind) {
	const exact = BUZZ_KIND_NAMES[kind];
	if (exact) return `${exact} (kind ${kind})`;
	const col = NOSTR_COLUMNS[columnIndexForKind(kind)];
	if (col && col.id !== "kpriv") return `${col.name} (kind ${kind})`;
	return `Kind ${kind}`;
}
function compactAuthorTag(name, pubkey) {
	const clean = name.trim().replace(/^@+/, "");
	if (clean) return clean.length > 14 ? `${clean.slice(0, 13)}…` : clean;
	return pubkey.slice(0, 6);
}
var WATERMARK_PITCH = 1100;
var WATERMARK_FIRST_OFFSET = 220;
var GEOMETRIC_FONT = "\"Avenir Next\", \"Futura\", \"Century Gothic\", \"Helvetica Neue\", sans-serif";
var KEYPUNCH_MONO = "\"IBM Plex Mono\", \"SF Mono\", ui-monospace, Menlo, monospace";
function computeCardLayout(w, h, compact) {
	const headH = 54;
	const sidePad = compact ? 10 : Math.max(14, Math.min(54, Math.round(w * .055)));
	const cardX = sidePad;
	const cardW = Math.max(232, w - sidePad * 2);
	const railW = compact ? 18 : 26;
	const leftMarginW = compact ? 48 : 54;
	const rightPad = compact ? 6 : 10;
	const matrixX = cardX + railW + leftMarginW;
	const matrixW = Math.max(130, cardW - railW * 2 - leftMarginW - rightPad);
	const totalWeight = NOSTR_COLUMNS.reduce((sum, c) => sum + c.weight, 0);
	const columns = [];
	let cursorX = matrixX;
	for (let i = 0; i < NOSTR_COLUMNS.length; i++) {
		const spec = NOSTR_COLUMNS[i];
		const cw = i === NOSTR_COLUMNS.length - 1 ? matrixX + matrixW - cursorX : matrixW * spec.weight / totalWeight;
		columns.push({
			...spec,
			colIndex: i,
			x: cursorX,
			w: cw
		});
		cursorX += cw;
	}
	const groups = [];
	for (let i = 0; i < columns.length; i++) {
		const c = columns[i];
		const last = groups[groups.length - 1];
		if (last && last.id === c.group) {
			last.w += c.w;
			last.endCol = i;
		} else groups.push({
			id: c.group,
			label: c.groupLabel,
			x: c.x,
			w: c.w,
			startCol: i,
			endCol: i
		});
	}
	return {
		w,
		h,
		compact,
		headH,
		cardX,
		cardW,
		railW,
		leftMarginW,
		matrixX,
		matrixW,
		columns,
		groups
	};
}
function roundedRectPath(ctx, x, y, w, h, r) {
	const rr = Math.min(r, w * .5, h * .5);
	ctx.beginPath();
	ctx.moveTo(x + rr, y);
	ctx.lineTo(x + w - rr, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
	ctx.lineTo(x + w, y + h - rr);
	ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
	ctx.lineTo(x + rr, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
	ctx.lineTo(x, y + rr);
	ctx.quadraticCurveTo(x, y, x + rr, y);
	ctx.closePath();
}
/** Draw wide-tracked uppercase geometric typography reliably across all canvas engines. */
function drawTrackedText$1(ctx, text, centerX, y, trackingPx, align = "center") {
	if (trackingPx <= 0 || text.length <= 1) {
		ctx.textAlign = align;
		ctx.fillText(text, centerX, y);
		return;
	}
	const chars = Array.from(text);
	let totalW = 0;
	const widths = new Array(chars.length);
	for (let i = 0; i < chars.length; i++) {
		const cw = ctx.measureText(chars[i]).width;
		widths[i] = cw;
		totalW += cw;
		if (i < chars.length - 1) totalW += trackingPx;
	}
	let x = align === "center" ? centerX - totalW * .5 : centerX;
	ctx.textAlign = "left";
	for (let i = 0; i < chars.length; i++) {
		ctx.fillText(chars[i], x, y);
		x += widths[i] + trackingPx;
	}
}
/**
* Physical continuous-feed fanfold paper silhouette:
* straight left/right tractor-feed edges and a crisp micro-serrated burst-perforation
* leading tear-off edge (exact same path used for cast shadow, paper fill, edge stroke, and clip).
*/
function cardSilhouettePath(ctx, cardX, cardW, topY, bottomY, hasLeadingEdge) {
	ctx.beginPath();
	ctx.moveTo(cardX, topY);
	ctx.lineTo(cardX + cardW, topY);
	if (hasLeadingEdge) {
		const toothPitch = 7;
		const baseY = bottomY - 1.8;
		ctx.lineTo(cardX + cardW, baseY);
		const count = Math.max(4, Math.floor(cardW / toothPitch));
		const step = cardW / count;
		for (let i = count; i > 0; i--) {
			const midX = cardX + i * step - step * .5;
			const leftX = cardX + (i - 1) * step;
			ctx.lineTo(midX, bottomY);
			ctx.lineTo(leftX, baseY);
		}
	} else {
		ctx.lineTo(cardX + cardW, bottomY);
		ctx.lineTo(cardX, bottomY);
	}
	ctx.closePath();
}
function formatClock$1(tsMs) {
	const d = new Date(tsMs);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}
/**
* Viewport-space backdrop fill behind the continuous fanfold paper strip.
*/
function createBedFill(ctx, h, pal) {
	if (pal.light) return pal.bed;
	const grad = ctx.createLinearGradient(0, 0, 0, Math.max(1, h));
	grad.addColorStop(0, "#111112");
	grad.addColorStop(.5, pal.bed);
	grad.addColorStop(1, "#09090a");
	return grad;
}
function drawOpticalBed(ctx, layout, bedFill) {
	ctx.fillStyle = bedFill;
	ctx.fillRect(0, 0, layout.w, layout.h);
}
function drawCardBodyAndShadows(ctx, layout, pal, cardBottomY, hasLeadingEdge) {
	const { w, h, headH, cardX, cardW } = layout;
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, headH, w, h - headH);
	ctx.clip();
	ctx.save();
	ctx.shadowColor = pal.light ? "rgba(24, 24, 22, 0.14)" : "rgba(0, 0, 0, 0.78)";
	ctx.shadowBlur = 18;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = pal.light ? 4 : 5;
	cardSilhouettePath(ctx, cardX, cardW, headH - 24, cardBottomY, hasLeadingEdge);
	ctx.fillStyle = pal.card;
	ctx.fill();
	ctx.restore();
	ctx.save();
	ctx.shadowColor = pal.light ? "rgba(24, 24, 22, 0.10)" : "rgba(0, 0, 0, 0.62)";
	ctx.shadowBlur = pal.light ? 3 : 4;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = pal.light ? 1 : 1.5;
	cardSilhouettePath(ctx, cardX, cardW, headH - 24, cardBottomY, hasLeadingEdge);
	ctx.fillStyle = pal.card;
	ctx.fill();
	ctx.restore();
	cardSilhouettePath(ctx, cardX, cardW, headH, cardBottomY, hasLeadingEdge);
	ctx.strokeStyle = pal.cardEdge;
	ctx.lineWidth = 1;
	ctx.stroke();
	ctx.restore();
}
function appendRoundedRectSubpath$1(ctx, x, y, w, h, r) {
	const rr = Math.min(r, w * .5, h * .5);
	ctx.moveTo(x + rr, y);
	ctx.lineTo(x + w - rr, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
	ctx.lineTo(x + w, y + h - rr);
	ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
	ctx.lineTo(x + rr, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
	ctx.lineTo(x, y + rr);
	ctx.quadraticCurveTo(x, y, x + rr, y);
	ctx.closePath();
}
function drawArcText(ctx, text, cx, cy, radius, centerAngle, stepRad, bottom) {
	const chars = Array.from(text);
	const span = stepRad * Math.max(0, chars.length - 1);
	for (let i = 0; i < chars.length; i++) {
		const ch = chars[i];
		if (ch === " ") continue;
		const angle = bottom ? centerAngle + span * .5 - i * stepRad : centerAngle - span * .5 + i * stepRad;
		ctx.save();
		ctx.translate(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
		ctx.rotate(bottom ? angle - Math.PI * .5 : angle + Math.PI * .5);
		ctx.fillText(ch, 0, 0);
		ctx.restore();
	}
}
/**
* Single-pass evenodd silhouette of the Buzz bee (matching BuzzLogo viewBox 466×309)
* so the watermark renders as a clean flat monochrome ink print with zero double-alpha seams.
*/
function drawBuzzBeeWatermark(ctx, cx, cy, widthPx, fill) {
	const scale = widthPx / 466;
	const wingJoinA = Math.acos(36.3 / 91.7);
	ctx.save();
	ctx.translate(cx, cy);
	ctx.scale(scale, scale);
	ctx.translate(-233, -154.5);
	ctx.fillStyle = fill;
	ctx.beginPath();
	ctx.moveTo(162, 0);
	ctx.lineTo(304, 0);
	ctx.quadraticCurveTo(338, 0, 338, 34);
	ctx.arc(374.3, 154.5, 91.7, Math.PI + wingJoinA, Math.PI - wingJoinA, false);
	ctx.lineTo(338, 275);
	ctx.quadraticCurveTo(338, 309, 304, 309);
	ctx.lineTo(162, 309);
	ctx.quadraticCurveTo(128, 309, 128, 275);
	ctx.arc(91.7, 154.5, 91.7, wingJoinA, Math.PI * 2 - wingJoinA, false);
	ctx.lineTo(128, 34);
	ctx.quadraticCurveTo(128, 0, 162, 0);
	ctx.closePath();
	ctx.moveTo(220.3, 84.4);
	ctx.arc(193.3, 84.4, 27, 0, Math.PI * 2);
	ctx.closePath();
	ctx.moveTo(303, 84.4);
	ctx.arc(276, 84.4, 27, 0, Math.PI * 2);
	ctx.closePath();
	appendRoundedRectSubpath$1(ctx, 166.3, 157.2, 136.9, 38.3, 5);
	appendRoundedRectSubpath$1(ctx, 166.9, 235.1, 136.2, 37.6, 5);
	ctx.fill("evenodd");
	ctx.restore();
}
/** Fast deterministic [0, 1] hash for per-stamp placement, tilt, and organic ink texture. */
function stampHash(idx, salt) {
	let h = Math.imul(idx + 1, 374761393) + Math.imul(salt + 1, 668265263) | 0;
	h = Math.imul(h ^ h >>> 13, 0x4bf19f61);
	h = h ^ h >>> 16;
	return (h >>> 0) / 0xffffffff;
}
/** Core concentric seal + curved IBM legend + Buzz bee geometry shared by bleed & core passes. */
function drawSealGeometry(ctx, cx, cy, r, primaryInk, secondaryInk, strokeScale = 1) {
	const sw = Math.max(.85, Math.pow(r / 155, .4)) * strokeScale;
	ctx.strokeStyle = primaryInk;
	ctx.lineWidth = .82 * sw;
	ctx.beginPath();
	ctx.arc(cx, cy, r, 0, Math.PI * 2);
	ctx.stroke();
	ctx.lineWidth = .48 * sw;
	ctx.beginPath();
	ctx.arc(cx, cy, r * .945, 0, Math.PI * 2);
	ctx.stroke();
	ctx.lineWidth = .68 * sw;
	ctx.beginPath();
	ctx.arc(cx, cy, r * .72, 0, Math.PI * 2);
	ctx.stroke();
	ctx.strokeStyle = secondaryInk;
	ctx.lineWidth = .42 * sw;
	ctx.beginPath();
	ctx.arc(cx, cy, r * .655, 0, Math.PI * 2);
	ctx.stroke();
	ctx.lineWidth = .34 * sw;
	ctx.beginPath();
	ctx.arc(cx, cy, r * .59, 0, Math.PI * 2);
	ctx.stroke();
	ctx.lineWidth = .5 * sw;
	ctx.beginPath();
	for (let i = 0; i < 4; i++) {
		const a = i * Math.PI * .5;
		ctx.moveTo(cx + Math.cos(a) * r * .655, cy + Math.sin(a) * r * .655);
		ctx.lineTo(cx + Math.cos(a) * r * .72, cy + Math.sin(a) * r * .72);
	}
	ctx.stroke();
	const bandR = r * .832;
	const pip = Math.max(2, r * .026);
	ctx.fillStyle = primaryInk;
	for (const side of [-1, 1]) {
		const px = cx + side * bandR;
		ctx.beginPath();
		ctx.moveTo(px, cy - pip);
		ctx.lineTo(px + pip, cy);
		ctx.lineTo(px, cy + pip);
		ctx.lineTo(px - pip, cy);
		ctx.closePath();
		ctx.fill();
	}
	ctx.font = `600 ${Math.max(6.8, r * .106).toFixed(1)}px ${GEOMETRIC_FONT}`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	drawArcText(ctx, "BUZZ  VIZZ", cx, cy, bandR, -Math.PI * .5, .165, false);
	drawArcText(ctx, "RELAY  STREAM", cx, cy, bandR, Math.PI * .5, .132, true);
	drawBuzzBeeWatermark(ctx, cx, cy, r * .84, primaryInk);
}
var stampSpriteCache = /* @__PURE__ */ new Map();
/**
* Pre-render a tactile vintage rubber-stamp impression with capillary ink bleed into
* horizontal paper fibers and subtle uneven hand-stamp pressure. Cached per quantized size,
* theme, and 4 organic impression variants so scrolling stays 60fps and flicker-free.
*/
function getWatermarkStampSprite(radius, light, variant) {
	if (typeof document === "undefined") return null;
	const qR = Math.max(48, Math.round(radius / 8) * 8);
	const key = `${light ? "L" : "D"}:${qR}:${variant}`;
	const cached = stampSpriteCache.get(key);
	if (cached) return cached;
	const pad = 16;
	const half = qR + pad;
	const oversample = 2;
	const canvas = document.createElement("canvas");
	canvas.width = Math.ceil(half * 2 * oversample);
	canvas.height = Math.ceil(half * 2 * oversample);
	const sctx = canvas.getContext("2d");
	if (!sctx) return null;
	const stampRgb = light ? "40, 48, 58" : "218, 215, 206";
	sctx.save();
	sctx.scale(oversample, oversample);
	sctx.save();
	sctx.shadowColor = `rgba(${stampRgb}, 0.34)`;
	sctx.shadowBlur = 2;
	drawSealGeometry(sctx, half, half, qR, `rgba(${stampRgb}, 0.22)`, `rgba(${stampRgb}, 0.13)`, 1.2);
	sctx.shadowBlur = 1;
	drawSealGeometry(sctx, half - .9, half - .15, qR, `rgba(${stampRgb}, 0.11)`, `rgba(${stampRgb}, 0.06)`, 1.05);
	drawSealGeometry(sctx, half + .9, half + .15, qR, `rgba(${stampRgb}, 0.11)`, `rgba(${stampRgb}, 0.06)`, 1.05);
	sctx.restore();
	sctx.save();
	sctx.shadowColor = `rgba(${stampRgb}, 0.36)`;
	sctx.shadowBlur = .55;
	drawSealGeometry(sctx, half, half, qR, `rgba(${stampRgb}, 0.9)`, `rgba(${stampRgb}, 0.56)`, 1);
	sctx.restore();
	const seedBase = variant * 1009 + qR * 17;
	const ringRadii = [
		qR,
		qR * .945,
		qR * .832,
		qR * .72,
		qR * .42
	];
	sctx.save();
	sctx.lineCap = "round";
	for (let i = 0; i < 72; i++) {
		const ringR = ringRadii[i % ringRadii.length];
		const ang = stampHash(seedBase + i, 11) * Math.PI * 2;
		const radJitter = (stampHash(seedBase + i, 12) - .5) * (ringR === qR * .42 ? qR * .24 : 3);
		const fx = half + Math.cos(ang) * (ringR + radJitter);
		const fy = half + Math.sin(ang) * (ringR + radJitter);
		const len = 1.2 + stampHash(seedBase + i, 13) * 2.6;
		const tilt = (stampHash(seedBase + i, 14) - .5) * .28;
		sctx.strokeStyle = `rgba(${stampRgb}, ${(.12 + stampHash(seedBase + i, 15) * .2).toFixed(3)})`;
		sctx.lineWidth = .45 + stampHash(seedBase + i, 16) * .35;
		sctx.beginPath();
		sctx.moveTo(fx - Math.cos(tilt) * len * .5, fy - Math.sin(tilt) * len * .5);
		sctx.lineTo(fx + Math.cos(tilt) * len * .5, fy + Math.sin(tilt) * len * .5);
		sctx.stroke();
	}
	sctx.restore();
	sctx.save();
	sctx.globalCompositeOperation = "destination-out";
	const tiltAngle = stampHash(variant, 21) * Math.PI * 2;
	const gdx = Math.cos(tiltAngle) * qR;
	const gdy = Math.sin(tiltAngle) * qR;
	const pressGrad = sctx.createLinearGradient(half - gdx, half - gdy, half + gdx, half + gdy);
	pressGrad.addColorStop(0, "rgba(0, 0, 0, 0)");
	pressGrad.addColorStop(.55, "rgba(0, 0, 0, 0.06)");
	pressGrad.addColorStop(1, "rgba(0, 0, 0, 0.28)");
	sctx.fillStyle = pressGrad;
	sctx.fillRect(0, 0, half * 2, half * 2);
	for (let i = 0; i < 360; i++) {
		const a = stampHash(seedBase + i, 31) * Math.PI * 2;
		const dist = Math.sqrt(stampHash(seedBase + i, 32)) * (qR + 4);
		const px = half + Math.cos(a) * dist;
		const py = half + Math.sin(a) * dist;
		const pw = .65 + stampHash(seedBase + i, 33) * 1.8;
		const ph = .55 + stampHash(seedBase + i, 34) * 1.05;
		sctx.fillStyle = `rgba(0, 0, 0, ${(.16 + stampHash(seedBase + i, 35) * .34).toFixed(3)})`;
		sctx.fillRect(px - pw * .5, py - ph * .5, pw, ph);
	}
	sctx.restore();
	sctx.restore();
	if (stampSpriteCache.size >= 16) stampSpriteCache.clear();
	const entry = {
		canvas,
		radius: qR,
		pad
	};
	stampSpriteCache.set(key, entry);
	return entry;
}
/**
* Vintage archival seal watermark printed onto the continuous fanfold paper stock,
* scrolling with the paper underneath live printed event marks.
*/
function drawArchivalSealWatermark(ctx, cx, cy, r, angle, pressure, variant, pal) {
	const baseAlpha = (pal.light ? .22 : .18) * pressure;
	const sprite = getWatermarkStampSprite(r, pal.light, variant);
	ctx.save();
	ctx.translate(cx, cy);
	ctx.rotate(angle);
	if (sprite) {
		const scaleRatio = r / sprite.radius;
		const drawHalf = (sprite.radius + sprite.pad) * scaleRatio;
		ctx.globalAlpha = baseAlpha;
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(sprite.canvas, -drawHalf, -drawHalf, drawHalf * 2, drawHalf * 2);
	} else {
		const stampRgb = pal.light ? "40, 48, 58" : "218, 215, 206";
		drawSealGeometry(ctx, 0, 0, r, `rgba(${stampRgb}, ${(baseAlpha * .9).toFixed(3)})`, `rgba(${stampRgb}, ${(baseAlpha * .58).toFixed(3)})`);
	}
	ctx.restore();
}
function drawCardArchitecture(ctx, layout, pal, bedFill, scrollPx, panY, cardBottomY, hasLeadingEdge, baseNowMs, speedPxPerSec, activeColIndex) {
	const { headH, cardX, cardW, railW, matrixX, matrixW, columns, groups, compact } = layout;
	const scrollPos = scrollPx + panY;
	const rightEdge = matrixX + matrixW;
	const appGroup = groups.find((g) => g.id === "app");
	const liveGroup = groups.find((g) => g.id === "live");
	const oneAppColW = appGroup ? appGroup.w / 3 : matrixW * .045;
	const calmZoneW = liveGroup ? rightEdge - liveGroup.x : matrixW * .72;
	const baseRightInset = oneAppColW * 1.05;
	const maxFitRadius = Math.max(48, (calmZoneW - baseRightInset) * .48);
	const anchorRadius = Math.min(Math.max(64, Math.min(215, matrixW * .168)), maxFitRadius);
	const wmRadius = anchorRadius * .9;
	const baseCenterX = rightEdge - baseRightInset - anchorRadius + anchorRadius * .05;
	const maxCenterX = rightEdge - oneAppColW * .42 - wmRadius;
	const minCenterX = (liveGroup ? liveGroup.x + liveGroup.w * .24 : matrixX + matrixW * .34) + wmRadius;
	const minPaperY = scrollPos - (cardBottomY - headH) - wmRadius - 36;
	const maxPaperY = scrollPos + wmRadius + 36;
	const firstStampIdx = Math.max(0, Math.floor((minPaperY - WATERMARK_FIRST_OFFSET) / WATERMARK_PITCH));
	const lastStampIdx = Math.ceil((maxPaperY - WATERMARK_FIRST_OFFSET) / WATERMARK_PITCH);
	for (let stampIdx = firstStampIdx; stampIdx <= lastStampIdx; stampIdx++) {
		const hx = stampHash(stampIdx, 1) * 2 - 1;
		const hy = stampHash(stampIdx, 2) * 2 - 1;
		const hr = stampHash(stampIdx, 3) * 2 - 1;
		const hp = stampHash(stampIdx, 4);
		const cy = headH + (scrollPos - (WATERMARK_FIRST_OFFSET + stampIdx * WATERMARK_PITCH)) + hy * 22;
		if (cy + wmRadius + 20 < headH || cy - wmRadius - 20 > cardBottomY) continue;
		let stampX = baseCenterX + hx * oneAppColW * .68;
		if (minCenterX < maxCenterX) stampX = Math.max(minCenterX, Math.min(maxCenterX, stampX));
		const stampAngle = hr * .115;
		const pressure = .88 + hp * .22;
		const variant = (stampIdx % 4 + 4) % 4;
		drawArchivalSealWatermark(ctx, stampX, cy, wmRadius, stampAngle, pressure, variant, pal);
	}
	for (let i = 0; i < columns.length; i++) {
		const col = columns[i];
		if (activeColIndex === i) {
			ctx.fillStyle = `rgba(${pal.inkRgb}, ${pal.light ? .055 : .065})`;
			ctx.fillRect(col.x, headH, col.w, cardBottomY - headH);
		}
		const isGroupBoundary = groups.some((g) => g.startCol === i);
		const cx = Math.round(col.x) + .5;
		ctx.strokeStyle = isGroupBoundary ? pal.hairlineStrong : pal.hairline;
		ctx.lineWidth = isGroupBoundary ? .95 : .65;
		ctx.beginPath();
		ctx.moveTo(cx, headH);
		ctx.lineTo(cx, cardBottomY);
		ctx.stroke();
	}
	const rightMatX = Math.round(matrixX + matrixW) + .5;
	ctx.strokeStyle = pal.hairlineStrong;
	ctx.lineWidth = .95;
	ctx.beginPath();
	ctx.moveTo(rightMatX, headH);
	ctx.lineTo(rightMatX, cardBottomY);
	ctx.stroke();
	const rowOffset = (scrollPos % 24 + 24) % 24;
	const foldOffset = (scrollPos % 220 + 220) % 220;
	ctx.save();
	ctx.font = compact ? `500 7.5px ${KEYPUNCH_MONO}` : `500 8px ${KEYPUNCH_MONO}`;
	ctx.textBaseline = "middle";
	for (let y = headH + foldOffset; y < cardBottomY - 6; y += 220) {
		const distFromHead = y - headH - panY;
		if (scrollPx < 24 && distFromHead < 24) continue;
		const foldNum = Math.max(1, Math.round((scrollPx - distFromHead) / 220) + 1);
		const stampMs = baseNowMs - Math.max(0, distFromHead / Math.max(1, speedPxPerSec)) * 1e3;
		ctx.save();
		ctx.setLineDash([5, 4]);
		ctx.strokeStyle = pal.foldDark;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(cardX + 4, y);
		ctx.lineTo(cardX + cardW - 4, y);
		ctx.stroke();
		ctx.restore();
		ctx.fillStyle = bedFill;
		ctx.beginPath();
		ctx.moveTo(cardX, y - 3.5);
		ctx.lineTo(cardX + 4.5, y);
		ctx.lineTo(cardX, y + 3.5);
		ctx.closePath();
		ctx.fill();
		ctx.beginPath();
		ctx.moveTo(cardX + cardW, y - 3.5);
		ctx.lineTo(cardX + cardW - 4.5, y);
		ctx.lineTo(cardX + cardW, y + 3.5);
		ctx.closePath();
		ctx.fill();
		const stampX = cardX + railW + 5;
		ctx.fillStyle = pal.muted;
		ctx.textAlign = "left";
		ctx.fillText(formatClock$1(stampMs), stampX, y - 7);
		if (!compact) {
			ctx.fillStyle = `rgba(${pal.inkRgb}, 0.32)`;
			ctx.fillText(`BV·${String(foldNum).padStart(4, "0")}`, stampX, y + 8);
		}
	}
	ctx.restore();
	const holeR = compact ? 3.1 : 3.9;
	const leftHoleX = Math.round(cardX + railW * .5);
	const rightHoleX = Math.round(cardX + cardW - railW * .5);
	const sprocketFill = pal.sprocket || bedFill;
	const sprocketRim = pal.light ? "rgba(63, 66, 61, 0.24)" : "rgba(216, 213, 204, 0.16)";
	const sprocketCutoffY = hasLeadingEdge ? cardBottomY - 8 : cardBottomY - 6;
	for (let y = headH + rowOffset; y < sprocketCutoffY; y += 24) {
		drawSprocketHole(ctx, leftHoleX, y, holeR, sprocketFill, sprocketRim);
		drawSprocketHole(ctx, rightHoleX, y, holeR, sprocketFill, sprocketRim);
	}
}
function drawSprocketHole(ctx, cx, cy, r, bedFill, rimStroke) {
	ctx.fillStyle = bedFill;
	ctx.beginPath();
	ctx.arc(cx, cy, r, 0, Math.PI * 2);
	ctx.fill();
	if (rimStroke) {
		ctx.strokeStyle = rimStroke;
		ctx.lineWidth = .75;
		ctx.stroke();
	}
}
function drawPunchHead(ctx, layout, pal, colPulses, activeColIndex, hoveredHeaderCol) {
	const { headH, cardX, cardW, railW, matrixX, matrixW, columns, groups, compact } = layout;
	const drop = ctx.createLinearGradient(0, headH, 0, headH + 14);
	drop.addColorStop(0, pal.light ? "rgba(18, 20, 22, 0.24)" : "rgba(0, 0, 0, 0.78)");
	drop.addColorStop(1, "rgba(0, 0, 0, 0)");
	ctx.fillStyle = drop;
	ctx.fillRect(cardX, headH, cardW, 14);
	const headGrad = ctx.createLinearGradient(0, 0, 0, headH);
	headGrad.addColorStop(0, pal.headTop);
	headGrad.addColorStop(1, pal.headBottom);
	ctx.fillStyle = headGrad;
	ctx.fillRect(cardX, 0, cardW, headH);
	ctx.strokeStyle = pal.cardEdge;
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(cardX + .5, 0);
	ctx.lineTo(cardX + .5, headH);
	ctx.moveTo(cardX + cardW - .5, 0);
	ctx.lineTo(cardX + cardW - .5, headH);
	ctx.stroke();
	const leftDriveX = Math.round(cardX + railW * .5);
	const rightDriveX = Math.round(cardX + cardW - railW * .5);
	ctx.strokeStyle = pal.hairlineStrong;
	ctx.lineWidth = .85;
	for (const dx of [leftDriveX, rightDriveX]) {
		ctx.beginPath();
		ctx.arc(dx, 27, compact ? 2.8 : 3.5, 0, Math.PI * 2);
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(dx, 14);
		ctx.lineTo(dx, 21);
		ctx.moveTo(dx, 33);
		ctx.lineTo(dx, headH - 4);
		ctx.stroke();
	}
	ctx.strokeStyle = pal.hairlineStrong;
	ctx.lineWidth = .8;
	ctx.beginPath();
	ctx.moveTo(matrixX, 20.5);
	ctx.lineTo(matrixX + matrixW, 20.5);
	ctx.stroke();
	ctx.strokeStyle = pal.hairline;
	ctx.lineWidth = .75;
	ctx.beginPath();
	ctx.moveTo(cardX, headH - 3.5);
	ctx.lineTo(cardX + cardW, headH - 3.5);
	ctx.stroke();
	ctx.strokeStyle = pal.headBorder;
	ctx.lineWidth = 1.25;
	ctx.beginPath();
	ctx.moveTo(cardX, headH - .5);
	ctx.lineTo(cardX + cardW, headH - .5);
	ctx.stroke();
	ctx.save();
	ctx.textBaseline = "middle";
	ctx.font = `500 7.5px ${GEOMETRIC_FONT}`;
	ctx.fillStyle = pal.muted;
	drawTrackedText$1(ctx, "TIME", cardX + railW + 5, 33, 1.4, "left");
	ctx.font = `600 8px ${GEOMETRIC_FONT}`;
	for (let g = 0; g < groups.length; g++) {
		const grp = groups[g];
		const gx = Math.round(grp.x) + .5;
		ctx.strokeStyle = pal.hairlineStrong;
		ctx.lineWidth = .95;
		ctx.beginPath();
		ctx.moveTo(gx, 4);
		ctx.lineTo(gx, headH - 1);
		ctx.stroke();
		ctx.fillStyle = pal.ink;
		const grpLabel = grp.w < 54 ? grp.id === "private" ? "PRIV" : grp.id === "channels" ? "CHAN" : grp.label : grp.label;
		const tracking = grp.w > 110 ? 3.2 : grp.w > 70 ? 2 : grp.w > 48 ? 1.1 : .4;
		drawTrackedText$1(ctx, grpLabel, grp.x + grp.w * .5, 11.5, tracking, "center");
	}
	for (let i = 0; i < columns.length; i++) {
		const col = columns[i];
		const isHovHeader = hoveredHeaderCol === i;
		const isActiveCol = activeColIndex === i;
		if (!groups.some((g) => g.startCol === i)) {
			const cx = Math.round(col.x) + .5;
			ctx.strokeStyle = pal.hairline;
			ctx.lineWidth = .65;
			ctx.beginPath();
			ctx.moveTo(cx, 21);
			ctx.lineTo(cx, headH - 1);
			ctx.stroke();
		}
		if (isHovHeader || isActiveCol) {
			ctx.fillStyle = `rgba(${pal.inkRgb}, ${isHovHeader ? .11 : .055})`;
			ctx.fillRect(col.x + 1, 21, Math.max(0, col.w - 1), headH - 22);
		}
		const centerX = col.x + col.w * .5;
		const labelText = col.w < 36 ? col.shortCode : col.code;
		ctx.font = isHovHeader ? `700 8.5px ${KEYPUNCH_MONO}` : `500 8px ${KEYPUNCH_MONO}`;
		ctx.textAlign = "center";
		ctx.fillStyle = isHovHeader || isActiveCol ? pal.ink : `rgba(${pal.inkRgb}, 0.8)`;
		ctx.fillText(labelText, centerX, 32);
		const nibW = Math.max(4, Math.min(col.w * .48, 14));
		const pulse = colPulses[i];
		const intensity = pulse ? pulse.intensity : 0;
		ctx.fillStyle = isHovHeader ? `rgba(${pal.inkRgb}, 0.85)` : isActiveCol ? `rgba(${pal.inkRgb}, 0.45)` : `rgba(${pal.inkRgb}, 0.16)`;
		ctx.fillRect(centerX - nibW * .5, headH - 8, nibW, 2);
		if (intensity > .03) {
			const strikeDrop = intensity * 2.4;
			ctx.fillStyle = pal.hole || `rgba(${pal.inkRgb}, ${Math.min(1, .45 + intensity * .55)})`;
			ctx.globalAlpha = Math.min(1, .35 + intensity * .65);
			ctx.fillRect(centerX - nibW * .5, headH - 7.5 + strikeDrop, nibW, 3.2);
			ctx.globalAlpha = 1;
		}
	}
	const rightMatX = Math.round(matrixX + matrixW) + .5;
	ctx.strokeStyle = pal.hairlineStrong;
	ctx.lineWidth = .95;
	ctx.beginPath();
	ctx.moveTo(rightMatX, 4);
	ctx.lineTo(rightMatX, headH - 1);
	ctx.stroke();
	ctx.restore();
}
/**
* Clean flat uniform printed ink marks on the continuous fanfold stream printout.
* Horizontal X/W stays snapped for razor-sharp stationary vertical edges, while vertical Y
* stays pure floating-point so vertical motion anti-aliases smoothly on 1x and 2x displays.
*   - Human : rounded capsule / circular mark
*   - Agent : sharp-cornered rectangular / square mark
*/
function drawMessageMark(ctx, x, y, w, h, isAgent, markFill) {
	const sx = Math.round(x);
	const sw = Math.max(4, Math.round(w));
	ctx.fillStyle = markFill;
	if (isAgent) ctx.fillRect(sx, y, sw, h);
	else {
		roundedRectPath(ctx, sx, y, sw, h, sw * .5);
		ctx.fill();
	}
}
function drawCircleMark(ctx, cx, cy, r, markFill) {
	ctx.fillStyle = markFill;
	ctx.beginPath();
	ctx.arc(Math.round(cx), cy, r, 0, Math.PI * 2);
	ctx.fill();
}
function drawRectMark(ctx, x, y, w, h, markFill) {
	ctx.fillStyle = markFill;
	ctx.fillRect(Math.round(x), y, Math.max(2, Math.round(w)), h);
}
/**
* Collect strictly traceable event-to-event edges reachable from `focal` via explicit Nostr
* protocol references (`e`, `q`, `buzz:request` tags):
*   1) Upstream ancestors: follow outgoing `refEventIds` from `focal` (parent / root / request).
*   2) Downstream descendants: follow incoming references pointing to `focal` (replies / reactions /
*      deletions / pins / thread-tagged events) without leaking sideways into unrelated siblings.
*/
function collectTraceableLinks(punches, focal) {
	const byId = /* @__PURE__ */ new Map();
	const incoming = /* @__PURE__ */ new Map();
	for (let i = 0; i < punches.length; i++) {
		const p = punches[i];
		if (p.event.id) byId.set(p.event.id, p);
		const refs = p.refEventIds;
		if (!refs || refs.length === 0) continue;
		for (let j = 0; j < refs.length; j++) {
			const targetId = refs[j];
			let list = incoming.get(targetId);
			if (!list) {
				list = [];
				incoming.set(targetId, list);
			}
			list.push(p);
		}
	}
	const edges = [];
	const tracedUids = /* @__PURE__ */ new Set();
	const edgeKeys = /* @__PURE__ */ new Set();
	const addEdge = (from, to) => {
		const key = `${from.uid}->${to.uid}`;
		if (edgeKeys.has(key)) return;
		edgeKeys.add(key);
		edges.push([from, to]);
	};
	const upVisited = /* @__PURE__ */ new Set([focal.uid]);
	const upQueue = [focal];
	while (upQueue.length > 0) {
		const cur = upQueue.shift();
		const refs = cur.refEventIds;
		if (!refs) continue;
		for (let j = 0; j < refs.length; j++) {
			const target = byId.get(refs[j]);
			if (!target || target.uid === cur.uid) continue;
			addEdge(cur, target);
			if (!upVisited.has(target.uid)) {
				upVisited.add(target.uid);
				tracedUids.add(target.uid);
				upQueue.push(target);
			}
		}
	}
	const downVisited = /* @__PURE__ */ new Set([focal.uid]);
	const downQueue = [focal];
	while (downQueue.length > 0) {
		const cur = downQueue.shift();
		const children = cur.event.id ? incoming.get(cur.event.id) : void 0;
		if (!children) continue;
		for (let j = 0; j < children.length; j++) {
			const child = children[j];
			if (child.uid === cur.uid) continue;
			addEdge(child, cur);
			if (!downVisited.has(child.uid)) {
				downVisited.add(child.uid);
				tracedUids.add(child.uid);
				downQueue.push(child);
			}
		}
	}
	return {
		edges,
		tracedUids,
		edgeKeys
	};
}
/** Main frame renderer for the Continuous 1-to-1 Nostr Event-Kind Stream Printout. */
function renderStreamPrintout({ ctx, layout, palette: pal, punches, scrollPx, tapeBottomY, panY = 0, baseNowMs, speedPxPerSec, colPulses, hoveredUid, selectedUid = null, hoveredHeaderCol }) {
	const { h, headH, cardX, cardW, columns } = layout;
	const effTapeBottomY = tapeBottomY + panY;
	const hasLeadingEdge = effTapeBottomY < h + 16;
	const cardBottomY = Math.min(h + 24, Math.max(headH + 18, effTapeBottomY));
	const bedFill = createBedFill(ctx, h, pal);
	let hovered = null;
	let selected = null;
	const byId = /* @__PURE__ */ new Map();
	for (let i = 0; i < punches.length; i++) {
		const p = punches[i];
		if (p.uid === hoveredUid) hovered = p;
		if (selectedUid != null && p.uid === selectedUid) selected = p;
		if (p.event.id) byId.set(p.event.id, p);
	}
	const focal = selected ?? hovered;
	const activeColIndex = hoveredHeaderCol ?? (focal ? focal.colIndex : null);
	const traced = focal ? collectTraceableLinks(punches, focal) : null;
	drawOpticalBed(ctx, layout, bedFill);
	drawCardBodyAndShadows(ctx, layout, pal, cardBottomY, hasLeadingEdge);
	ctx.save();
	cardSilhouettePath(ctx, cardX, cardW, headH, cardBottomY, hasLeadingEdge);
	ctx.clip();
	drawCardArchitecture(ctx, layout, pal, bedFill, scrollPx, panY, cardBottomY, hasLeadingEdge, baseNowMs, speedPxPerSec, activeColIndex);
	if (focal) {
		const fy = focal.y + panY;
		if (fy >= headH && fy <= cardBottomY) {
			ctx.save();
			ctx.strokeStyle = `rgba(${pal.inkRgb}, ${selected ? .45 : .34})`;
			ctx.lineWidth = selected ? .95 : .8;
			ctx.setLineDash([3, 3]);
			ctx.beginPath();
			ctx.moveTo(cardX + layout.railW, fy);
			ctx.lineTo(cardX + cardW - layout.railW, fy);
			ctx.stroke();
			ctx.restore();
		}
	}
	for (let i = 0; i < punches.length; i++) {
		const p = punches[i];
		if (p.event.kind !== 9 && p.event.kind !== 1111 || !p.replyToId) continue;
		const parent = byId.get(p.replyToId);
		if (!parent || parent === p) continue;
		if (traced && traced.edgeKeys.has(`${p.uid}->${parent.uid}`)) continue;
		const py = p.y + panY;
		const parentY = parent.y + panY;
		if (Math.max(py, parentY) < headH || Math.min(py, parentY) > cardBottomY) continue;
		ctx.save();
		ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.24)`;
		ctx.lineWidth = .8;
		ctx.setLineDash([2, 2.5]);
		ctx.beginPath();
		ctx.moveTo(p.x, py);
		const ctrlX = (p.x + parent.x) * .5 + (p.x < parent.x ? -10 : 10);
		const ctrlY = (py + parentY) * .5;
		ctx.quadraticCurveTo(ctrlX, ctrlY, parent.x, parentY);
		ctx.stroke();
		ctx.restore();
	}
	if (traced && traced.edges.length > 0) {
		ctx.save();
		ctx.strokeStyle = `rgba(${pal.inkRgb}, ${selected ? .58 : .46})`;
		ctx.lineWidth = selected ? 1.1 : .95;
		for (let i = 0; i < traced.edges.length; i++) {
			const [from, to] = traced.edges[i];
			const fy = from.y + panY;
			const ty = to.y + panY;
			if (Math.max(fy, ty) < headH || Math.min(fy, ty) > cardBottomY) continue;
			ctx.beginPath();
			ctx.moveTo(from.x, fy);
			const midY = (fy + ty) * .5;
			if (Math.abs(from.x - to.x) < 12) {
				const bow = from.x < to.x ? -12 : 12;
				ctx.quadraticCurveTo((from.x + to.x) * .5 + bow, midY, to.x, ty);
			} else ctx.bezierCurveTo(from.x, midY, to.x, midY, to.x, ty);
			ctx.stroke();
		}
		ctx.restore();
	}
	const markFill = pal.hole || pal.ink;
	for (let i = 0; i < punches.length; i++) {
		const p = punches[i];
		if (p.event.kind === 9 || p.event.kind === 1111 || p.event.kind === 7) continue;
		const py = p.y + panY;
		if (py < headH - 18 || py > cardBottomY + 12) continue;
		const isSel = selected && p.uid === selected.uid;
		const isHov = hovered && p.uid === hovered.uid || isSel;
		const isTraced = Boolean(traced && traced.tracedUids.has(p.uid));
		if (p.event.kind === 20001 || p.event.kind === 20003) {
			if (p.isAgent || p.event.kind === 20003) {
				const s = isHov ? 5 : 4;
				drawRectMark(ctx, p.x - s * .5, py - s * .5, s, s, markFill);
			} else {
				const r = isHov ? 2.8 : 2;
				drawCircleMark(ctx, p.x, py, r, markFill);
			}
		} else if (p.event.kind === 20002 || p.event.kind === 24810) {
			if (p.isAgent) {
				const slotW = isHov ? 3.4 : 3;
				const slotH = isHov ? 7.2 : 6.4;
				const gap = 2.6;
				drawRectMark(ctx, p.x - slotW - gap * .5, py - slotH * .5, slotW, slotH, markFill);
				drawRectMark(ctx, p.x + gap * .5, py - slotH * .5, slotW, slotH, markFill);
			} else {
				const r = isHov ? 2.5 : 2.2;
				ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.35)`;
				ctx.lineWidth = .75;
				ctx.beginPath();
				ctx.moveTo(Math.round(p.x - 3.4), py);
				ctx.lineTo(Math.round(p.x + 3.4), py);
				ctx.stroke();
				drawCircleMark(ctx, p.x - 3.4, py, r, markFill);
				drawCircleMark(ctx, p.x + 3.4, py, r, markFill);
			}
		} else if (isWrappedOrEncryptedKind(p.event.kind)) {
			if (p.isAgent) {
				const s = isHov ? 4.8 : 4;
				drawRectMark(ctx, p.x - s * .5, py - s * .5, s, s, markFill);
				const outer = s + 3.6;
				ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.52)`;
				ctx.lineWidth = .85;
				ctx.strokeRect(Math.round(p.x - outer * .5) + .5, Math.round(py - outer * .5) + .5, Math.round(outer), Math.round(outer));
			} else {
				const r = isHov ? 2.8 : 2.3;
				drawCircleMark(ctx, p.x, py, r, markFill);
				ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.52)`;
				ctx.lineWidth = .85;
				ctx.beginPath();
				ctx.arc(Math.round(p.x), py, r + 2.2, 0, Math.PI * 2);
				ctx.stroke();
			}
		} else if (p.isAgent) {
			const s = isHov ? 6.5 : 5.2;
			drawRectMark(ctx, p.x - s * .5, py - s * .5, s, s, markFill);
		} else {
			const r = isHov ? 3.6 : 2.9;
			drawCircleMark(ctx, p.x, py, r, markFill);
		}
		if (isHov || isTraced) {
			ctx.strokeStyle = `rgba(${pal.inkRgb}, ${isSel ? .96 : isHov ? .78 : .48})`;
			ctx.lineWidth = isSel ? 1.35 : isHov ? 1 : .85;
			if (p.isAgent) ctx.strokeRect(Math.round(p.x - 6), py - 6, 12, 12);
			else {
				ctx.beginPath();
				ctx.arc(Math.round(p.x), py, 6, 0, Math.PI * 2);
				ctx.stroke();
			}
		}
	}
	for (let i = punches.length - 1; i >= 0; i--) {
		const p = punches[i];
		if (p.event.kind !== 9 && p.event.kind !== 1111 && p.event.kind !== 7) continue;
		const py = p.y + panY;
		if (py < headH - 18 || py > cardBottomY + 16) continue;
		const isSel = selected && p.uid === selected.uid;
		const isHov = hovered && p.uid === hovered.uid || isSel;
		const isTraced = Boolean(traced && traced.tracedUids.has(p.uid));
		const col = columns[p.colIndex];
		if (p.event.kind === 7) {
			if (p.isAgent) {
				const r = isHov ? 4.8 : 3.8;
				ctx.save();
				ctx.translate(Math.round(p.x), py);
				ctx.rotate(Math.PI / 4);
				ctx.fillStyle = markFill;
				ctx.fillRect(-r * .72, -r * .72, r * 1.44, r * 1.44);
				ctx.restore();
			} else {
				const r = isHov ? 3.7 : 2.9;
				drawCircleMark(ctx, p.x, py, r, markFill);
				ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.44)`;
				ctx.lineWidth = .85;
				ctx.beginPath();
				ctx.arc(Math.round(p.x), py, r + 2.1, 0, Math.PI * 2);
				ctx.stroke();
			}
			if (isHov || isTraced) {
				ctx.strokeStyle = `rgba(${pal.inkRgb}, ${isSel ? .96 : isHov ? .78 : .48})`;
				ctx.lineWidth = isSel ? 1.35 : isHov ? 1 : .85;
				ctx.beginPath();
				ctx.arc(Math.round(p.x), py, 7, 0, Math.PI * 2);
				ctx.stroke();
			}
			continue;
		}
		const slotW = Math.max(5, Math.min(col.w * .17, 7.5));
		const sx = p.x - slotW * .5;
		const sy = py - p.slotH * .5;
		drawMessageMark(ctx, sx, sy, slotW, p.slotH, p.isAgent, markFill);
		if (p.isAgent && p.hasOwner) {
			const ox = p.x + slotW * .5 + 4.5;
			ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.45)`;
			ctx.lineWidth = .85;
			ctx.beginPath();
			ctx.moveTo(p.x + slotW * .5, py);
			ctx.lineTo(ox - 1.5, py);
			ctx.stroke();
			drawCircleMark(ctx, ox, py, 1.6, markFill);
		}
		if (isHov || isTraced) {
			ctx.strokeStyle = `rgba(${pal.inkRgb}, ${isSel ? .96 : isHov ? .82 : .48})`;
			ctx.lineWidth = isSel ? 1.4 : isHov ? 1.1 : .9;
			roundedRectPath(ctx, Math.round(sx) - 3.5, sy - 3.5, Math.round(slotW) + 7, p.slotH + 7, p.isAgent ? .5 : (Math.round(slotW) + 7) * .5);
			ctx.stroke();
		}
	}
	ctx.restore();
	drawPunchHead(ctx, layout, pal, colPulses, activeColIndex, hoveredHeaderCol);
}
// src/art-stream.tsx
/** High ceiling so minutes of live relay traffic stay buffered while paused or time-shifted. */
var MAX_PUNCHES = 15e3;
var CARD_SPEED_PX_PER_SEC = 46;
var POISED_TONGUE_PX = 22;
/** Print new events behind the top header bar so marks glide smoothly into view. */
var SPAWN_Y = 44;
/** Small jitter buffer behind wall clock so normal relay latency (~30-650ms) glides out from behind the platen without clamping or pop-in. */
var LIVE_LAG_MS = 500;
/** Ignore stale/replayed durable events older than this when arriving on the live subscription. */
var MAX_LIVE_STALE_MS = 2500;
/** Minimum ms ahead of the visible platen lip so marks always print behind the bar and glide out smoothly. */
var PRINT_HEAD_GUARD_MS = 65;
/** Show the "Jump to live" button once playback falls behind live by at least this many seconds. */
var JUMP_TO_LIVE_THRESHOLD_SEC = 4;
/** Time offset (ms) between SPAWN_Y and the visible bottom edge of CARD_HEAD_H so fold timestamps match marks exactly. */
var HEAD_EDGE_OFFSET_MS = (54 - SPAWN_Y) / CARD_SPEED_PX_PER_SEC * 1e3;
/** Keep offscreen history below the viewport so users can scroll down while paused. */
var BUFFER_BELOW_H = 2200;
var TAPE_CAP_BELOW_H = 2800;
/** Hold the paper poised while the direct firehose is starting up so we don't roll out a sparse ramp-up. */
var FIREHOSE_WARMING_STATUSES = /* @__PURE__ */ new Set([
	"starting",
	"connecting",
	"authenticating",
	"pairing"
]);
/** Settle window measured after the firehose reaches full-density flow (presence + >=25 live events) so initial EOSE floods drain completely before printing starts. */
var FIREHOSE_EOSE_SETTLE_MS = 1200;
/** If a quiet relay delivers events without reaching full presence density, release the hold after this grace period from firstEventAt. */
var FIREHOSE_READY_WAIT_MAX_MS = 4500;
/** Safety fallback so Stream never stays poised indefinitely if the relay is completely quiet or stalled. */
var FIREHOSE_HOLD_MAX_MS = 12e3;
function describeStreamWaitStatus(fh, nowMs) {
	if (fh.status === "pairing") return "Waiting on direct stream pairing…";
	if (fh.status === "authenticating") return "Waiting on relay authentication…";
	if (fh.status === "starting" || fh.status === "connecting") return "Waiting on relay connection…";
	if (fh.status === "live") {
		if (fh.readyAt === null) {
			if (fh.firstEventAt !== null) return "Waiting on live presence & typing flow…";
			if (fh.channels > 0) return `Waiting on ${fh.channels.toLocaleString()} channel subscriptions…`;
			return "Waiting on channel directory…";
		}
		if (fh.readyAt + FIREHOSE_EOSE_SETTLE_MS > nowMs) return "Settling live observations before feed…";
	}
	return "Waiting on live observations…";
}
function formatBehind(sec) {
	const s = Math.max(0, Math.floor(sec));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	const rem = s % 60;
	return `${m}m ${String(rem).padStart(2, "0")}s`;
}
function hitTestPunch(punches, x, y, panY, effTapeBottomY) {
	if (y <= 54 || y > effTapeBottomY) return null;
	let best = null;
	let bestDist = 22;
	for (let i = punches.length - 1; i >= 0; i--) {
		const p = punches[i];
		const py = p.y + panY;
		if (py < 48 || py > effTapeBottomY + 10) continue;
		const isMsg = p.event.kind === 9 || p.event.kind === 1111;
		const maxR = isMsg ? 22 : 14;
		const dist = Math.hypot(p.x - x, py - y);
		const weighted = isMsg ? dist * .72 : dist;
		if (dist < maxR && weighted < bestDist) {
			bestDist = weighted;
			best = p;
		}
	}
	return best;
}
function makeColPulses() {
	const arr = [];
	for (let i = 0; i < TOTAL_COLUMNS; i++) arr.push({
		intensity: 0,
		isAgent: false
	});
	return arr;
}
function makeColTallies() {
	const arr = [];
	for (let i = 0; i < TOTAL_COLUMNS; i++) arr.push({
		total: 0,
		humans: 0,
		agents: 0
	});
	return arr;
}
function StreamVignette({ observer, compact = false, onControls }) {
	const initFh = observer.getState().firehose;
	const initWaitingForFirehose = FIREHOSE_WARMING_STATUSES.has(initFh.status) || initFh.status === "live" && initFh.readyAt === null;
	const initSettleUntil = initFh.status === "live" && initFh.readyAt !== null ? initFh.readyAt + FIREHOSE_EOSE_SETTLE_MS : 0;
	const [paused, setPaused] = React.useState(false);
	const [feedStarted, setFeedStarted] = React.useState(false);
	const [waitStatus, setWaitStatus] = React.useState(() => describeStreamWaitStatus(initFh, Date.now()));
	const [behindSec, setBehindSec] = React.useState(0);
	const [stats, setStats] = React.useState({
		perSec: 0,
		active: 0,
		humans: 0,
		agents: 0
	});
	const [hovered, setHovered] = React.useState(null);
	const [selected, setSelected] = React.useState(null);
	const [hoveredHeader, setHoveredHeader] = React.useState(null);
	const canvasRef = React.useRef(null);
	const hostRef = React.useRef(null);
	const punchesRef = React.useRef([]);
	const colPulsesRef = React.useRef(makeColPulses());
	const colTalliesRef = React.useRef(makeColTallies());
	const feedStartedRef = React.useRef(false);
	const firehoseWarmingRef = React.useRef(initWaitingForFirehose);
	const holdStartedAtRef = React.useRef(initWaitingForFirehose || initSettleUntil > Date.now() ? Date.now() : null);
	const firehoseSettleUntilRef = React.useRef(initSettleUntil);
	const originClockMsRef = React.useRef(null);
	const paperClockMsRef = React.useRef(null);
	/** True once user pauses, so Resume continues at 1x through all events collected during the pause (DVR mode). */
	const delayedPlaybackRef = React.useRef(false);
	const behindSecRef = React.useRef(0);
	const scrollPxRef = React.useRef(0);
	const tapeBottomYRef = React.useRef(54 + POISED_TONGUE_PX);
	/** Manual vertical pan offset while paused (0 = live top, negative = scrolled down to inspect lower events). */
	const panYRef = React.useRef(0);
	const speedMultRef = React.useRef(1);
	const uidRef = React.useRef(0);
	const pausedRef = React.useRef(paused);
	pausedRef.current = paused;
	const compactRef = React.useRef(compact);
	compactRef.current = compact;
	const autoPausedBySelectRef = React.useRef(false);
	const pointerRef = React.useRef(null);
	const hoveredUidRef = React.useRef(null);
	const selectedUidRef = React.useRef(null);
	const hoveredHeaderColRef = React.useRef(null);
	const recentTimestampsRef = React.useRef([]);
	const sizeRef = React.useRef({
		w: 800,
		h: 640
	});
	const makePunch = React.useCallback((event, tsMs, paperClockMs) => {
		const prof = observer.getProfileSummary(event.pubkey);
		const authOwner = tagValue(event, "auth");
		const channelId = tagValue(event, "h");
		const replyToId = primaryReplyTargetId(event);
		const refEventIds = extractReferencedEventIds(event);
		const isAgent = Boolean(prof.isAgent || authOwner);
		const hasOwner = Boolean(prof.owner || authOwner);
		const colIndex = columnIndexForKind(event.kind);
		const laneKey = channelId || event.pubkey;
		const bytes = typeof event.contentLength === "number" ? event.contentLength : (event.content ?? "").length;
		const slotH = event.kind === 9 || event.kind === 1111 ? Math.max(10, Math.min(18, 10 + Math.sqrt(bytes) * .42)) : 6;
		const { w, h } = sizeRef.current;
		const col = computeCardLayout(w, h, compactRef.current).columns[colIndex];
		const spread = pickHonestColumnSpread(colIndex, col.w, hash01(laneKey), tsMs, punchesRef.current);
		const x = col.x + spread * col.w;
		const ageSec = (paperClockMs - tsMs) / 1e3;
		const y = SPAWN_Y + ageSec * CARD_SPEED_PX_PER_SEC;
		return {
			uid: ++uidRef.current,
			event,
			colIndex,
			channelId,
			replyToId,
			refEventIds,
			isAgent,
			hasOwner,
			authorLabel: compactAuthorTag(prof.name, event.pubkey),
			spread,
			y,
			x,
			slotH,
			tsMs,
			age: Math.max(0, ageSec),
			sig: event.id.slice(0, 6),
			bytes
		};
	}, [observer]);
	React.useEffect(() => {
		let settleTimer = null;
		const clearSettleTimer = () => {
			if (settleTimer !== null) {
				clearTimeout(settleTimer);
				settleTimer = null;
			}
		};
		const syncFirehoseGate = () => {
			clearSettleTimer();
			const fh = observer.getState().firehose;
			const now = Date.now();
			setWaitStatus(describeStreamWaitStatus(fh, now));
			if (FIREHOSE_WARMING_STATUSES.has(fh.status)) {
				firehoseWarmingRef.current = true;
				firehoseSettleUntilRef.current = 0;
				if (holdStartedAtRef.current === null) holdStartedAtRef.current = now;
				return;
			}
			if (fh.status === "live") {
				if (fh.readyAt === null) {
					firehoseWarmingRef.current = true;
					firehoseSettleUntilRef.current = 0;
					if (holdStartedAtRef.current === null) holdStartedAtRef.current = now;
					return;
				}
				firehoseWarmingRef.current = false;
				const settleUntil = fh.readyAt + FIREHOSE_EOSE_SETTLE_MS;
				firehoseSettleUntilRef.current = settleUntil;
				const remaining = settleUntil - now;
				if (remaining > 0) settleTimer = setTimeout(() => {
					settleTimer = null;
					setWaitStatus(describeStreamWaitStatus(observer.getState().firehose, Date.now()));
				}, remaining + 20);
				return;
			}
			firehoseWarmingRef.current = false;
			firehoseSettleUntilRef.current = 0;
			holdStartedAtRef.current = null;
		};
		syncFirehoseGate();
		const unsub = observer.subscribeState(syncFirehoseGate);
		return () => {
			clearSettleTimer();
			unsub();
		};
	}, [observer]);
	React.useEffect(() => {
		const seenIds = /* @__PURE__ */ new Set();
		return observer.subscribeLive((events) => {
			if (events.length === 0) return;
			const wallMs = Date.now();
			if (!feedStartedRef.current) {
				const fh = observer.getState().firehose;
				if (!(holdStartedAtRef.current !== null && wallMs - holdStartedAtRef.current >= FIREHOSE_HOLD_MAX_MS || fh.firstEventAt !== null && fh.readyAt === null && wallMs - fh.firstEventAt >= FIREHOSE_READY_WAIT_MAX_MS)) {
					if (firehoseWarmingRef.current) {
						for (let i = 0; i < events.length; i++) seenIds.add(events[i].id);
						return;
					}
					if (firehoseSettleUntilRef.current > wallMs) {
						for (let i = 0; i < events.length; i++) seenIds.add(events[i].id);
						return;
					}
				}
			}
			const liveTargetMs = wallMs - LIVE_LAG_MS;
			const liveHeadEdgeMs = liveTargetMs - HEAD_EDGE_OFFSET_MS;
			const pulses = colPulsesRef.current;
			const tallies = colTalliesRef.current;
			const newPubkeys = [];
			for (let i = 0; i < events.length; i++) {
				const ev = events[i];
				if (seenIds.has(ev.id)) continue;
				seenIds.add(ev.id);
				if (seenIds.size > 24e3) seenIds.clear();
				const rawTsMs = resolveStreamEventTimeMs(ev, wallMs, wallMs);
				const isEphemeral = ev.kind === 20001 || ev.kind === 20002 || ev.kind === 20003 || ev.kind === 30315;
				if (liveTargetMs - rawTsMs > MAX_LIVE_STALE_MS) continue;
				const printFloorMs = (feedStartedRef.current ? (paperClockMsRef.current ?? liveTargetMs) - HEAD_EDGE_OFFSET_MS : liveHeadEdgeMs) + PRINT_HEAD_GUARD_MS;
				if (isEphemeral && !pausedRef.current && !delayedPlaybackRef.current && rawTsMs < printFloorMs) continue;
				if (!feedStartedRef.current) {
					feedStartedRef.current = true;
					paperClockMsRef.current = liveTargetMs;
					originClockMsRef.current = liveTargetMs;
					setFeedStarted(true);
				}
				const clockMs = paperClockMsRef.current ?? liveTargetMs;
				const floorMs = clockMs - HEAD_EDGE_OFFSET_MS + PRINT_HEAD_GUARD_MS;
				const tsMs = rawTsMs >= floorMs ? rawTsMs : floorMs + hash01(ev.id) * 90;
				const punch = makePunch(ev, tsMs, clockMs);
				punchesRef.current.push(punch);
				recentTimestampsRef.current.push(wallMs);
				if (ev.kind === 9 || ev.kind === 1111 || ev.kind === 7 || ev.kind === 20002) newPubkeys.push(ev.pubkey);
				const tally = tallies[punch.colIndex];
				if (tally) {
					tally.total++;
					if (punch.isAgent) tally.agents++;
					else tally.humans++;
				}
				if (!pausedRef.current && tsMs <= clockMs && clockMs - tsMs < 1500) {
					const pin = pulses[punch.colIndex];
					if (pin) {
						pin.intensity = ev.kind === 9 || ev.kind === 1111 ? 1 : Math.max(pin.intensity, .62);
						pin.isAgent = punch.isAgent;
					}
				}
			}
			if (newPubkeys.length > 0) observer.ensureProfiles(newPubkeys);
			if (punchesRef.current.length > MAX_PUNCHES) {
				const selUid = selectedUidRef.current;
				let excess = punchesRef.current.length - MAX_PUNCHES;
				let writeIdx = 0;
				for (let i = 0; i < punchesRef.current.length; i++) {
					const p = punchesRef.current[i];
					if (excess > 0 && p.uid !== selUid) {
						excess--;
						continue;
					}
					punchesRef.current[writeIdx++] = p;
				}
				punchesRef.current.length = writeIdx;
			}
		});
	}, [observer, makePunch]);
	React.useEffect(() => {
		return observer.subscribeProfiles(() => {
			const punches = punchesRef.current;
			for (let i = 0; i < punches.length; i++) {
				const p = punches[i];
				const prof = observer.getProfileSummary(p.event.pubkey);
				if (prof.name) p.authorLabel = compactAuthorTag(prof.name, p.event.pubkey);
				if (prof.isAgent) p.isAgent = true;
				if (prof.owner) p.hasOwner = true;
			}
		});
	}, [observer]);
	React.useEffect(() => {
		const host = hostRef.current;
		const canvas = canvasRef.current;
		if (!host || !canvas) return;
		const resize = () => {
			const rect = host.getBoundingClientRect();
			if (rect.width >= 100 && rect.height >= 100) sizeRef.current = {
				w: Math.floor(rect.width),
				h: Math.floor(rect.height)
			};
			const { w, h } = sizeRef.current;
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			canvas.width = Math.floor(w * dpr);
			canvas.height = Math.floor(h * dpr);
			canvas.style.width = `${w}px`;
			canvas.style.height = `${h}px`;
			const ctx = canvas.getContext("2d");
			if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		};
		resize();
		const ro = new ResizeObserver(resize);
		ro.observe(host);
		return () => ro.disconnect();
	}, []);
	React.useEffect(() => {
		let raf = 0;
		let lastTs = performance.now();
		let lastStatsMs = 0;
		const frame = (now) => {
			raf = requestAnimationFrame(frame);
			const rawDt = Math.min(.1, Math.max(.001, (now - lastTs) / 1e3));
			lastTs = now;
			const canvas = canvasRef.current;
			const ctx = canvas?.getContext("2d");
			if (!canvas || !ctx) return;
			const { w, h } = sizeRef.current;
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const targetW = Math.floor(w * dpr);
			const targetH = Math.floor(h * dpr);
			if (canvas.width !== targetW || canvas.height !== targetH) {
				canvas.width = targetW;
				canvas.height = targetH;
				ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			}
			const wallMs = Date.now();
			const liveTargetMs = wallMs - LIVE_LAG_MS;
			const isPaused = pausedRef.current;
			const pal = readStreamPalette(hostRef.current);
			const layout = computeCardLayout(w, h, compactRef.current);
			const prevPaperClockMs = paperClockMsRef.current;
			if (feedStartedRef.current) {
				if (paperClockMsRef.current === null) paperClockMsRef.current = liveTargetMs;
				if (originClockMsRef.current === null) originClockMsRef.current = paperClockMsRef.current;
				if (!isPaused) {
					const isHoveringPunch = hoveredUidRef.current != null;
					speedMultRef.current += ((isHoveringPunch ? .18 : 1) - speedMultRef.current) * Math.min(1, rawDt * 12);
					if (isHoveringPunch) paperClockMsRef.current = Math.min(liveTargetMs, paperClockMsRef.current + rawDt * 1e3 * speedMultRef.current);
					else if (delayedPlaybackRef.current) {
						paperClockMsRef.current = Math.min(liveTargetMs, paperClockMsRef.current + rawDt * 1e3);
						if (liveTargetMs - paperClockMsRef.current <= 45) {
							paperClockMsRef.current = liveTargetMs;
							delayedPlaybackRef.current = false;
						}
					} else {
						const lagMs = liveTargetMs - paperClockMsRef.current;
						if (Math.abs(lagMs) <= 45) paperClockMsRef.current = liveTargetMs;
						else {
							const catchup = lagMs * Math.min(1, rawDt * 5.2);
							paperClockMsRef.current += Math.max(rawDt * 1e3, catchup);
							if (paperClockMsRef.current > liveTargetMs) paperClockMsRef.current = liveTargetMs;
						}
					}
				} else speedMultRef.current = 0;
				const clockMs = paperClockMsRef.current;
				const originMs = originClockMsRef.current;
				scrollPxRef.current = Math.max(0, (clockMs - originMs) / 1e3 * CARD_SPEED_PX_PER_SEC);
				tapeBottomYRef.current = Math.min(h + TAPE_CAP_BELOW_H, 54 + POISED_TONGUE_PX + scrollPxRef.current);
			}
			if (!isPaused && panYRef.current !== 0) {
				panYRef.current *= Math.max(0, 1 - rawDt * 14);
				if (Math.abs(panYRef.current) < .5) panYRef.current = 0;
			}
			const pulses = colPulsesRef.current;
			for (let i = 0; i < pulses.length; i++) if (pulses[i].intensity > .005) pulses[i].intensity = Math.max(0, pulses[i].intensity - rawDt * 3.8);
			const paperClockMs = paperClockMsRef.current ?? liveTargetMs;
			const headEdgeClockMs = paperClockMs - HEAD_EDGE_OFFSET_MS;
			const panY = panYRef.current;
			const effTapeBottomY = tapeBottomYRef.current + panY;
			const pulseWindowActive = !isPaused && prevPaperClockMs !== null && paperClockMs > prevPaperClockMs && paperClockMs - prevPaperClockMs <= 1e3;
			const punches = punchesRef.current;
			for (let i = punches.length - 1; i >= 0; i--) {
				const p = punches[i];
				const col = layout.columns[p.colIndex];
				p.x = col.x + p.spread * col.w;
				const ageSec = (paperClockMs - p.tsMs) / 1e3;
				p.age = Math.max(0, ageSec);
				p.y = SPAWN_Y + ageSec * CARD_SPEED_PX_PER_SEC;
				if (pulseWindowActive && p.tsMs > prevPaperClockMs && p.tsMs <= paperClockMs) {
					const pin = pulses[p.colIndex];
					if (pin) {
						pin.intensity = p.event.kind === 9 || p.event.kind === 1111 ? 1 : Math.max(pin.intensity, .62);
						pin.isAgent = p.isAgent;
					}
				}
				if (!isPaused && p.y > h + BUFFER_BELOW_H) punches.splice(i, 1);
			}
			const ptr = pointerRef.current;
			let nextHeaderCol = null;
			let headerAnchorX = 0;
			let hit = null;
			if (ptr && ptr.y >= 0 && ptr.y <= 54) for (let i = 0; i < layout.columns.length; i++) {
				const c = layout.columns[i];
				if (ptr.x >= c.x && ptr.x <= c.x + c.w) {
					nextHeaderCol = i;
					headerAnchorX = c.x + c.w * .5;
					break;
				}
			}
			else if (ptr) hit = hitTestPunch(punches, ptr.x, ptr.y, panY, effTapeBottomY);
			if (nextHeaderCol !== hoveredHeaderColRef.current) {
				hoveredHeaderColRef.current = nextHeaderCol;
				if (nextHeaderCol == null) setHoveredHeader(null);
				else {
					const t = colTalliesRef.current[nextHeaderCol];
					setHoveredHeader({
						colIndex: nextHeaderCol,
						anchorX: headerAnchorX,
						tally: {
							total: t.total,
							humans: t.humans,
							agents: t.agents
						}
					});
				}
			}
			const nextUid = hit ? hit.uid : null;
			if (nextUid !== hoveredUidRef.current) {
				hoveredUidRef.current = nextUid;
				setHovered(hit);
			}
			renderStreamPrintout({
				ctx,
				layout,
				palette: pal,
				punches,
				scrollPx: scrollPxRef.current,
				tapeBottomY: tapeBottomYRef.current,
				panY,
				baseNowMs: headEdgeClockMs,
				speedPxPerSec: CARD_SPEED_PX_PER_SEC,
				colPulses: pulses,
				hoveredUid: hoveredUidRef.current,
				selectedUid: selectedUidRef.current,
				hoveredHeaderCol: hoveredHeaderColRef.current
			});
			if (now - lastStatsMs > 250) {
				lastStatsMs = now;
				const cutoff = wallMs - 5e3;
				const ts = recentTimestampsRef.current;
				while (ts.length > 0 && ts[0] < cutoff) ts.shift();
				let humans = 0;
				let agents = 0;
				for (let i = 0; i < punches.length; i++) {
					const py = punches[i].y + panY;
					if (py < SPAWN_Y - 30 || py > h) continue;
					if (punches[i].isAgent) agents++;
					else humans++;
				}
				setStats({
					perSec: Math.round(ts.length / 5 * 10) / 10,
					active: humans + agents,
					humans,
					agents
				});
				const nextBehindSec = feedStartedRef.current ? Math.max(0, Math.floor((liveTargetMs - paperClockMs) / 1e3)) : 0;
				if (nextBehindSec !== behindSecRef.current) {
					behindSecRef.current = nextBehindSec;
					setBehindSec(nextBehindSec);
				}
				const hc = hoveredHeaderColRef.current;
				if (hc != null) {
					const t = colTalliesRef.current[hc];
					const col = layout.columns[hc];
					setHoveredHeader({
						colIndex: hc,
						anchorX: col.x + col.w * .5,
						tally: {
							total: t.total,
							humans: t.humans,
							agents: t.agents
						}
					});
				}
			}
		};
		raf = requestAnimationFrame(frame);
		return () => cancelAnimationFrame(raf);
	}, [observer]);
	const adjustPanY = React.useCallback((deltaY) => {
		const { h } = sizeRef.current;
		const punches = punchesRef.current;
		let deepestY = 54;
		for (let i = 0; i < punches.length; i++) if (punches[i].y > deepestY) deepestY = punches[i].y;
		const clearance = Math.min(320, Math.max(180, Math.round(h * .48)));
		const targetBottomY = Math.max(90, h - clearance);
		const minPanY = Math.min(0, targetBottomY - deepestY);
		panYRef.current = Math.max(minPanY, Math.min(0, panYRef.current - deltaY));
	}, []);
	React.useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const onWheel = (e) => {
			if (!pausedRef.current || e.ctrlKey) return;
			if (Math.abs(e.deltaY) < .01) return;
			e.preventDefault();
			let dy = e.deltaY;
			if (e.deltaMode === 1) dy *= 24;
			else if (e.deltaMode === 2) dy *= sizeRef.current.h * .85;
			adjustPanY(dy);
		};
		canvas.addEventListener("wheel", onWheel, { passive: false });
		return () => canvas.removeEventListener("wheel", onWheel);
	}, [adjustPanY]);
	const dismissSelection = React.useCallback((shouldResume) => {
		selectedUidRef.current = null;
		setSelected(null);
		if (shouldResume && autoPausedBySelectRef.current) {
			autoPausedBySelectRef.current = false;
			pausedRef.current = false;
			setPaused(false);
		} else if (!shouldResume) autoPausedBySelectRef.current = false;
	}, []);
	const togglePause = React.useCallback(() => {
		if (pausedRef.current) {
			autoPausedBySelectRef.current = false;
			selectedUidRef.current = null;
			setSelected(null);
			pausedRef.current = false;
			setPaused(false);
		} else {
			autoPausedBySelectRef.current = false;
			delayedPlaybackRef.current = true;
			pausedRef.current = true;
			setPaused(true);
		}
	}, []);
	const jumpToLive = React.useCallback(() => {
		const liveTargetMs = Date.now() - LIVE_LAG_MS;
		autoPausedBySelectRef.current = false;
		selectedUidRef.current = null;
		setSelected(null);
		delayedPlaybackRef.current = false;
		pausedRef.current = false;
		setPaused(false);
		panYRef.current = 0;
		paperClockMsRef.current = liveTargetMs;
		if (originClockMsRef.current === null) originClockMsRef.current = liveTargetMs;
		behindSecRef.current = 0;
		setBehindSec(0);
	}, []);
	React.useEffect(() => {
		const onKey = (e) => {
			if (!isEventInPluginScope(e, hostRef.current)) return;
			const target = e.target;
			const inEditable = isEditableTarget(target);
			if (e.key === "Escape" && selected) {
				dismissSelection(true);
				return;
			}
			if (e.code === "Space" && !inEditable && target?.tagName !== "BUTTON" && !e.metaKey && !e.ctrlKey && !e.altKey) {
				e.preventDefault();
				togglePause();
				return;
			}
			if (!pausedRef.current || inEditable) return;
			if (e.key === "ArrowDown") {
				e.preventDefault();
				adjustPanY(48);
			} else if (e.key === "ArrowUp") {
				e.preventDefault();
				adjustPanY(-48);
			} else if (e.key === "PageDown") {
				e.preventDefault();
				adjustPanY(sizeRef.current.h * .55);
			} else if (e.key === "PageUp") {
				e.preventDefault();
				adjustPanY(-sizeRef.current.h * .55);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [
		selected,
		dismissSelection,
		adjustPanY,
		togglePause
	]);
	React.useEffect(() => {
		onControls(null);
		return () => onControls(null);
	}, [onControls]);
	const onPointerMove = (e) => {
		const rect = e.currentTarget.getBoundingClientRect();
		pointerRef.current = {
			x: e.clientX - rect.left,
			y: e.clientY - rect.top
		};
	};
	const onPointerLeave = () => {
		pointerRef.current = null;
		if (hoveredUidRef.current !== null) {
			hoveredUidRef.current = null;
			setHovered(null);
		}
		if (hoveredHeaderColRef.current !== null) {
			hoveredHeaderColRef.current = null;
			setHoveredHeader(null);
		}
	};
	const onClick = (e) => {
		const rect = e.currentTarget.getBoundingClientRect();
		const cx = e.clientX - rect.left;
		const cy = e.clientY - rect.top;
		const panY = panYRef.current;
		const target = hitTestPunch(punchesRef.current, cx, cy, panY, tapeBottomYRef.current + panY);
		if (!target) {
			if (selectedUidRef.current !== null) dismissSelection(true);
			return;
		}
		if (selectedUidRef.current === target.uid) {
			dismissSelection(true);
			return;
		}
		if (!pausedRef.current) {
			autoPausedBySelectRef.current = true;
			delayedPlaybackRef.current = true;
			pausedRef.current = true;
			setPaused(true);
		}
		selectedUidRef.current = target.uid;
		setSelected(target);
		observer.ensureProfiles([target.event.pubkey]);
	};
	const inspected = selected ?? hovered;
	const isPinned = selected !== null;
	const inspectedProfile = inspected ? observer.getProfileSummary(inspected.event.pubkey) : null;
	const inspectedOwner = inspectedProfile?.owner ? observer.getProfileSummary(inspectedProfile.owner) : null;
	const inspectedChannel = inspected?.channelId ? observer.getChannelName(inspected.channelId) : void 0;
	const inspectedTimeMs = inspected ? inspected.event.kind === 1059 && inspected.event.created_at && Math.abs(inspected.event.created_at * 1e3 - inspected.tsMs) > 6e4 ? inspected.tsMs : inspected.event.created_at ? inspected.event.created_at * 1e3 : inspected.tsMs : 0;
	const inspectedTime = inspected ? new Date(inspectedTimeMs).toLocaleTimeString([], {
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hour12: false
	}) : "";
	const canOpenInBuzz = Boolean(inspected && (inspected.event.kind === 9 || inspected.event.kind === 1111) && inspected.channelId);
	const rawInspectedContent = inspected?.event.content?.trim() ?? "";
	const previewLimit = isPinned ? 600 : 240;
	const inspectedContent = rawInspectedContent.length > previewLimit ? `${rawInspectedContent.slice(0, previewLimit)}…` : rawInspectedContent;
	const inspectedTags = React.useMemo(() => {
		if (!inspected || !isPinned) return [];
		return (inspected.event.tags ?? []).filter((t) => t.length >= 2).slice(0, 6).map(([k, v]) => `${k}:${v.length > 18 ? `${v.slice(0, 16)}…` : v}`);
	}, [inspected, isPinned]);
	const headerSpec = hoveredHeader ? NOSTR_COLUMNS[hoveredHeader.colIndex] : null;
	const tipHalf = Math.min(168, sizeRef.current.w * .5);
	const headerTipLeft = hoveredHeader ? Math.max(tipHalf, Math.min(sizeRef.current.w - tipHalf, hoveredHeader.anchorX)) : 0;
	return /* @__PURE__ */ React.createElement("div", {
		className: `bv-str-stage${compact ? " compact" : ""}`,
		ref: hostRef
	}, /* @__PURE__ */ React.createElement("canvas", {
		ref: canvasRef,
		className: "bv-str-canvas",
		role: "img",
		"aria-label": "Continuous fanfold telemetry printer of live Nostr events across the relay",
		onPointerMove,
		onPointerLeave,
		onClick,
		style: { cursor: hovered ? "pointer" : hoveredHeader ? "help" : "default" }
	}), hoveredHeader && headerSpec && /* @__PURE__ */ React.createElement("div", {
		className: "bv-str-col-tip",
		role: "tooltip",
		style: { left: `${headerTipLeft}px` }
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-str-col-tip-top" }, /* @__PURE__ */ React.createElement("span", { className: "bv-str-col-tip-kind" }, headerSpec.kindLabel), /* @__PURE__ */ React.createElement("span", { className: "bv-str-col-tip-group" }, headerSpec.groupLabel)), /* @__PURE__ */ React.createElement("div", { className: "bv-str-col-tip-name" }, headerSpec.name), /* @__PURE__ */ React.createElement("div", { className: "bv-str-col-tip-desc" }, headerSpec.description), /* @__PURE__ */ React.createElement("div", { className: "bv-str-col-tip-stats" }, /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("strong", null, hoveredHeader.tally.total), " printed"), /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-sep",
		"aria-hidden": true
	}, "·"), /* @__PURE__ */ React.createElement("span", { className: "bv-str-stat" }, /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-swatch human",
		"aria-hidden": true
	}), hoveredHeader.tally.humans, " human"), /* @__PURE__ */ React.createElement("span", { className: "bv-str-stat" }, /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-swatch agent",
		"aria-hidden": true
	}), hoveredHeader.tally.agents, " agent"))), !feedStarted && /* @__PURE__ */ React.createElement("div", {
		className: "bv-str-quiet",
		"aria-live": "polite"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-str-quiet-title" }, "Paper ready to print"), /* @__PURE__ */ React.createElement("div", { className: "bv-str-quiet-roll" }, /* @__PURE__ */ React.createElement("span", {
		key: waitStatus,
		className: "bv-str-quiet-line"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-quiet-dot",
		"aria-hidden": true
	}), waitStatus))), /* @__PURE__ */ React.createElement("div", {
		className: "bv-str-key",
		"aria-live": "polite"
	}, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-str-pause${paused ? " on" : ""}`,
		"aria-pressed": paused,
		onClick: togglePause,
		title: paused ? "Resume stream (Space)" : "Pause stream (Space)"
	}, paused ? "Resume" : "Pause"), behindSec >= JUMP_TO_LIVE_THRESHOLD_SEC && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-sep",
		"aria-hidden": true
	}, "·"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-str-jump",
		onClick: jumpToLive,
		title: `Jump to live relay stream (${formatBehind(behindSec)} behind)`
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-jump-dot",
		"aria-hidden": true
	}), "Jump to live", /* @__PURE__ */ React.createElement("span", { className: "bv-str-jump-lag" }, "−", formatBehind(behindSec)))), /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-sep",
		"aria-hidden": true
	}, "·"), /* @__PURE__ */ React.createElement("span", { className: "bv-str-stat" }, /* @__PURE__ */ React.createElement("strong", null, stats.perSec.toFixed(1)), " ev/s"), /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-sep",
		"aria-hidden": true
	}, "·"), /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-stat",
		"aria-label": `${stats.humans} human events`,
		title: "Human events — round marks"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-swatch human",
		"aria-hidden": true
	}), stats.humans), /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-stat",
		"aria-label": `${stats.agents} agent events`,
		title: "Agent events — rectangular marks"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-str-swatch agent",
		"aria-hidden": true
	}), stats.agents)), inspected && /* @__PURE__ */ React.createElement("div", {
		className: `bv-str-card${isPinned ? " pinned" : ""}`,
		role: isPinned ? "region" : "status",
		"aria-label": isPinned ? "Pinned event details" : void 0
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-str-card-top" }, /* @__PURE__ */ React.createElement("span", { className: `bv-str-badge${inspected.isAgent ? " agent" : ""}` }, /* @__PURE__ */ React.createElement("span", {
		className: `bv-str-swatch ${inspected.isAgent ? "agent" : "human"}`,
		"aria-hidden": true
	}), inspected.isAgent ? "Agent" : "Human"), /* @__PURE__ */ React.createElement("span", { className: "bv-str-author" }, inspectedProfile?.name || inspected.event.pubkey.slice(0, 10)), inspectedOwner && /* @__PURE__ */ React.createElement("span", { className: "bv-str-owner" }, "by ", inspectedOwner.name), /* @__PURE__ */ React.createElement("span", { className: "bv-str-meta" }, kindLabel(inspected.event.kind), inspectedChannel ? ` · #${inspectedChannel}` : "", " · ", inspectedTime), isPinned && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-str-card-close",
		"aria-label": "Close event details and resume",
		onClick: () => dismissSelection(true)
	}, "×")), inspectedContent && /* @__PURE__ */ React.createElement("div", { className: `bv-str-body${isPinned ? " full" : ""}` }, inspectedContent), isPinned && /* @__PURE__ */ React.createElement("div", { className: "bv-str-card-meta-row" }, /* @__PURE__ */ React.createElement("span", null, "id ", inspected.event.id.slice(0, 12)), /* @__PURE__ */ React.createElement("span", null, "·"), /* @__PURE__ */ React.createElement("span", null, "pubkey ", inspected.event.pubkey.slice(0, 10)), inspected.bytes > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, "·"), /* @__PURE__ */ React.createElement("span", null, inspected.bytes, " B")), inspectedTags.length > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", null, "·"), /* @__PURE__ */ React.createElement("span", null, inspectedTags.join(" ")))), isPinned ? /* @__PURE__ */ React.createElement("div", { className: "bv-str-card-actions" }, canOpenInBuzz && inspected.channelId && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-str-card-btn primary",
		onClick: () => {
			observer.navigateToConversation(inspected.channelId, { messageId: inspected.event.id });
		}
	}, "Open in Buzz"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-str-card-btn",
		onClick: () => dismissSelection(true)
	}, autoPausedBySelectRef.current ? "Resume" : "Close"), /* @__PURE__ */ React.createElement("span", { className: "bv-str-hint" }, "Paused · scroll paper · click another mark or Esc")) : /* @__PURE__ */ React.createElement("div", { className: "bv-str-hint" }, "Click to pause & read details")));
}
// src/art-audio.ts
var PREF_PREFIX = "buzz-vizz:pref:";
var artPref = {
	get(key, fallback) {
		try {
			const v = window.localStorage?.getItem(PREF_PREFIX + key);
			return v === null || v === void 0 ? fallback : v;
		} catch {
			return fallback;
		}
	},
	set(key, value) {
		try {
			window.localStorage?.setItem(PREF_PREFIX + key, value);
		} catch {}
	}
};
/** Stable 32-bit FNV-1a hash, for pan, pitch, and deterministic jitter. */
function hashStr(s) {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}
/**
* Spread `n` events across one delivery window. Each event gets its own slice of
* the window and a random place inside it, so a batch reads as a run of
* keystrokes instead of one burst at the start. Returned ascending, in ms.
*/
function planOffsets(n, windowMs, rand = Math.random) {
	const out = [];
	const slice = windowMs / Math.max(1, n);
	for (let i = 0; i < n; i++) out.push(Math.min(windowMs - 1, (i + rand()) * slice));
	return out;
}
/**
* Caps sounds per second (token bucket) and polyphony (live voices). Low
* priority sounds (agent ticks) must leave `reserve` tokens for high priority
* ones (humans), so a flood of agent pulses can't mask someone typing.
* Times are in seconds and may be a little in the future.
*/
var RateGate = class {
	perSec;
	burst;
	reserve;
	maxVoices;
	tokens;
	last = 0;
	ends = [];
	recent = [];
	constructor(perSec = 26, burst = 8, reserve = 3, maxVoices = 16) {
		this.perSec = perSec;
		this.burst = burst;
		this.reserve = reserve;
		this.maxVoices = maxVoices;
		this.tokens = burst;
	}
	allow(t, priority, duration) {
		t = Math.max(t, this.last);
		this.tokens = Math.min(this.burst, this.tokens + (t - this.last) * this.perSec);
		this.last = t;
		this.ends = this.ends.filter((e) => e > t);
		const need = priority === "high" ? 1 : 1 + this.reserve;
		if (this.tokens < need) return false;
		if (this.ends.length >= (priority === "high" ? this.maxVoices + 4 : this.maxVoices)) return false;
		this.tokens -= 1;
		this.ends.push(t + duration);
		this.recent.push(t);
		return true;
	}
	/** Accepted sounds per second over the last second, for loudness scaling. */
	rate(t) {
		const from = t - 1;
		this.recent = this.recent.filter((r) => r > from);
		return this.recent.length;
	}
};
/**
* Shared AudioContext output for Buzz Vizz vignettes. Starts muted and only
* creates the AudioContext inside a user click (autoplay policy).
*/
var ArtAudio = class {
	muted = true;
	volume = ((v) => Number.isFinite(v) && v >= .05 ? Math.min(1, v) : .6)(Number(artPref.get("volume", "0.6")));
	played = 0;
	wantsSound = artPref.get("sound", "0") === "1";
	ctx = null;
	bus = null;
	noise = null;
	master = null;
	subs = /* @__PURE__ */ new Set();
	disposed = false;
	suspendTimer = null;
	constructor() {
		if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
	}
	subscribe(cb) {
		this.subs.add(cb);
		return () => {
			this.subs.delete(cb);
		};
	}
	emit() {
		this.subs.forEach((s) => s());
	}
	/** True when sounds can be scheduled right now. */
	get ready() {
		return !!this.ctx && !this.muted && this.ctx.state === "running" && !document.hidden && !this.disposed;
	}
	get supported() {
		return typeof window !== "undefined" && typeof window.AudioContext === "function";
	}
	build() {
		if (!this.supported) return;
		const ctx = new AudioContext({ latencyHint: "interactive" });
		this.ctx = ctx;
		ctx.onstatechange = () => this.emit();
		const bus = ctx.createGain();
		const comp = ctx.createDynamicsCompressor();
		comp.threshold.value = -16;
		comp.knee.value = 12;
		comp.ratio.value = 4;
		comp.attack.value = .003;
		comp.release.value = .15;
		const master = ctx.createGain();
		master.gain.value = 0;
		const verb = ctx.createConvolver();
		const len = Math.floor(ctx.sampleRate * 1.2);
		const ir = ctx.createBuffer(2, len, ctx.sampleRate);
		for (let c = 0; c < 2; c++) {
			const d = ir.getChannelData(c);
			for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
		}
		verb.buffer = ir;
		const wet = ctx.createGain();
		wet.gain.value = .16;
		bus.connect(comp);
		bus.connect(verb);
		verb.connect(wet);
		wet.connect(comp);
		comp.connect(master);
		master.connect(ctx.destination);
		this.bus = bus;
		this.master = master;
		const n = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
		const d = n.getChannelData(0);
		for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
		this.noise = n;
	}
	level() {
		return Math.min(1.4, this.volume * this.volume * 1.5);
	}
	get status() {
		if (this.muted || !this.ctx) return "off";
		return this.ctx.state;
	}
	enable() {
		if (this.disposed || !this.supported) return;
		if (!this.ctx || this.ctx.state === "closed") this.build();
		const ctx = this.ctx;
		if (!ctx || !this.master) return;
		if (this.suspendTimer) clearTimeout(this.suspendTimer);
		const resumed = ctx.resume();
		this.muted = false;
		this.wantsSound = true;
		artPref.set("sound", "1");
		this.master.gain.cancelScheduledValues(ctx.currentTime);
		this.master.gain.setValueAtTime(this.level(), ctx.currentTime);
		this.emit();
		resumed.then(() => this.emit());
	}
	disable() {
		this.muted = true;
		this.wantsSound = false;
		artPref.set("sound", "0");
		const ctx = this.ctx;
		if (ctx && this.master) {
			this.master.gain.setTargetAtTime(0, ctx.currentTime, .03);
			this.suspendTimer = setTimeout(() => {
				if (this.muted && ctx.state === "running") ctx.suspend();
			}, 250);
		}
		this.emit();
	}
	toggle() {
		if (this.muted) this.enable();
		else this.disable();
	}
	setVolume(v) {
		this.volume = Math.min(1, Math.max(0, v));
		artPref.set("volume", String(this.volume));
		if (this.ctx && this.master && !this.muted) this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime, .02);
		this.emit();
	}
	onVisibility = () => {
		const ctx = this.ctx;
		if (!ctx || this.disposed) return;
		if (document.hidden) ctx.suspend();
		else if (!this.muted) ctx.resume();
	};
	dispose() {
		this.disposed = true;
		if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
		if (this.suspendTimer) clearTimeout(this.suspendTimer);
		const ctx = this.ctx;
		this.ctx = this.bus = this.master = this.noise = null;
		if (ctx && ctx.state !== "closed") ctx.close();
		this.subs.clear();
	}
};
var SCALE = [
	146.83,
	174.61,
	196,
	220,
	261.63,
	293.66
];
var rnd = (a, b) => a + Math.random() * (b - a);
/**
* Humans: a crisp mechanical click (bright noise burst, a high transient) over a
* short triangle "thock". Agents: a soft felted tap with the note an octave up.
* A send, from either, is a heavy Enter key. Both pitch from the same scale, chosen by
* channel, and pan by channel, so each channel keeps its own voice and place.
*/
var TypingSynth = class {
	audio;
	gate = new RateGate();
	sendGate = new RateGate(2.5, 3, 0, 4);
	constructor(audio) {
		this.audio = audio;
	}
	strike(s, delayMs = 0) {
		const a = this.audio;
		if (!a.ready) return false;
		const at = a.ctx.currentTime + .015 + delayMs / 1e3;
		const h = hashStr(s.channel);
		const human = s.kind === "human";
		if (!this.gate.allow(at, human ? "high" : "low", .2)) return false;
		a.played++;
		const density = 1 / (1 + this.gate.rate(at) / 30);
		const vel = rnd(.7, 1) * density;
		const pan = (h >>> 5) % 1e3 / 999 * 1.6 - .8;
		const note = SCALE[(h >>> 11) % SCALE.length];
		const space = human && Math.random() < .08;
		if (human) this.click(at, pan, vel, note, space);
		else this.tick(at, pan, vel, note);
		return true;
	}
	send(s) {
		const a = this.audio;
		if (!a.ready) return false;
		const at = a.ctx.currentTime + .02;
		if (!this.sendGate.allow(at, "high", .6)) return false;
		a.played++;
		const h = hashStr(s.channel);
		const pan = (h >>> 5) % 1e3 / 999 * 1.6 - .8;
		const note = SCALE[(h >>> 11) % SCALE.length];
		this.enterKey(at, pan, note, s.kind === "human" ? 1 : .7);
		return true;
	}
	out(pan) {
		const p = this.audio.ctx.createStereoPanner();
		p.pan.value = pan;
		p.connect(this.audio.bus);
		return p;
	}
	burst(dest, at, type, freq, q, peak, attack, decay) {
		const ctx = this.audio.ctx;
		const src = ctx.createBufferSource();
		src.buffer = this.audio.noise;
		const f = ctx.createBiquadFilter();
		f.type = type;
		f.frequency.value = freq;
		f.Q.value = q;
		const g = ctx.createGain();
		g.gain.setValueAtTime(1e-4, at);
		g.gain.linearRampToValueAtTime(peak, at + attack);
		g.gain.exponentialRampToValueAtTime(1e-4, at + attack + decay);
		src.connect(f);
		f.connect(g);
		g.connect(dest);
		src.start(at, Math.random() * 1.8, attack + decay + .02);
	}
	tone(dest, at, type, f0, f1, peak, attack, decay, sweep = .02) {
		const ctx = this.audio.ctx;
		const o = ctx.createOscillator();
		o.type = type;
		o.frequency.setValueAtTime(f0, at);
		if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + sweep);
		const g = ctx.createGain();
		g.gain.setValueAtTime(1e-4, at);
		g.gain.linearRampToValueAtTime(peak, at + attack);
		g.gain.exponentialRampToValueAtTime(1e-4, at + attack + decay);
		o.connect(g);
		g.connect(dest);
		o.start(at);
		o.stop(at + attack + decay + .02);
	}
	click(at, pan, vel, note, space) {
		const d = this.out(pan);
		if (space) {
			this.burst(d, at, "bandpass", rnd(1100, 1600), .8, .45 * vel, .001, .05);
			this.tone(d, at, "triangle", note * .62 * 1.5, note * .62, .42 * vel, .002, .11, .03);
			return;
		}
		this.burst(d, at, "bandpass", rnd(2300, 4600), 1.3, .8 * vel, 7e-4, rnd(.014, .026));
		this.burst(d, at, "highpass", rnd(5200, 7200), .7, .2 * vel, 4e-4, .006);
		this.tone(d, at, "triangle", note * 1.5 * rnd(.99, 1.01), note, .5 * vel, .0015, rnd(.045, .075));
	}
	tick(at, pan, vel, note) {
		const d = this.out(pan);
		this.burst(d, at, "bandpass", rnd(1800, 2600), 1.6, .22 * vel, .0015, .018);
		this.tone(d, at, "sine", note * 2 * 1.04, note * 2, .22 * vel, .002, rnd(.06, .09), .015);
		this.tone(d, at, "sine", note * 3, note * 3, .05 * vel, .002, .04);
	}
	enterKey(at, pan, note, weight) {
		const d = this.out(pan);
		this.tone(d, at, "sine", 170, 62, .75 * weight, .002, .13, .06);
		this.burst(d, at, "bandpass", rnd(850, 1050), .8, .8 * weight, 8e-4, .06);
		this.burst(d, at, "highpass", 4800, .7, .18 * weight, 4e-4, .012);
		this.tone(d, at, "triangle", note * .5 * 1.3, note * .5, .28 * weight, .002, .14, .03);
		this.burst(d, at + .05, "bandpass", rnd(2200, 2800), 1.2, .25 * weight, 6e-4, .018);
	}
};
// src/art-nostr.tsx
function NostrCard({ title, kinds, tag, live, children }) {
	const lines = Array.isArray(tag) ? tag : [tag ?? title];
	return /* @__PURE__ */ React.createElement(React.Fragment, null, live ?? /* @__PURE__ */ React.createElement("div", {
		className: "art-nostr-tag",
		"aria-hidden": true
	}, lines.map((l) => /* @__PURE__ */ React.createElement("div", { key: l }, /* @__PURE__ */ React.createElement("span", { className: "art-nostr-n" }, "nostr"), " ", l))), /* @__PURE__ */ React.createElement("details", {
		className: "art-nostr",
		open: true
	}, /* @__PURE__ */ React.createElement("summary", null, /* @__PURE__ */ React.createElement("span", { className: "art-nostr-n" }, "Nostr"), " ", title), /* @__PURE__ */ React.createElement("ul", null, kinds.map((k) => /* @__PURE__ */ React.createElement("li", { key: String(k.kind) }, /* @__PURE__ */ React.createElement("code", null, k.kind), " ", k.name, k.note && /* @__PURE__ */ React.createElement("span", { className: "muted" }, " · ", k.note)))), children && /* @__PURE__ */ React.createElement("div", { className: "art-nostr-body" }, children)));
}
// src/art-typing-scene.ts
function parseColor$1(c, fallback) {
	c = c.trim();
	if (c[0] === "#") {
		const h = c.length === 4 ? c.slice(1).replace(/./g, "$&$&") : c.slice(1, 7);
		const n = parseInt(h, 16);
		if (!Number.isNaN(n)) return [
			n >> 16 & 255,
			n >> 8 & 255,
			n & 255
		];
	}
	const m = c.match(/[\d.]+/g);
	if (m && m.length >= 3) return [
		+m[0],
		+m[1],
		+m[2]
	];
	return fallback;
}
var mix$1 = (a, b, t) => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t
];
var smooth$3 = (a, b, x) => {
	const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
var clamp01$1 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
/** Opaque pixel, little-endian ABGR, for a Uint32Array view of ImageData. */
var px32 = (c) => (0xff000000 | Math.round(c[2]) << 16 | Math.round(c[1]) << 8 | Math.round(c[0])) >>> 0;
function readTheme$1(el = document.documentElement) {
	const s = getComputedStyle(el);
	const v = (n, f) => parseColor$1(s.getPropertyValue(n), f);
	const bg = v("--bg", [
		0,
		0,
		0
	]);
	return {
		bg,
		border: v("--border", [
			42,
			50,
			61
		]),
		muted: v("--muted", [
			110,
			110,
			110
		]),
		human: v("--human", [
			242,
			242,
			242
		]),
		agent: v("--agent", [
			255,
			212,
			0
		]),
		light: bg[0] * .3 + bg[1] * .59 + bg[2] * .11 > 140
	};
}
/** 8x8 Bayer thresholds in [0,1), row-major. */
var BAYER = (() => {
	const m = /* @__PURE__ */ new Float32Array(64);
	for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
		let v = 0;
		let a = x;
		let b = x ^ y;
		for (let i = 0; i < 3; i++) {
			v = v << 2 | (b & 1) << 1 | a & 1;
			a >>= 1;
			b >>= 1;
		}
		m[y * 8 + x] = (v + .5) / 64;
	}
	return m;
})();
/** Four steps per color (background, tint, the color, its bright), two for ink. */
function buildPalette(t) {
	const pole = t.light ? [
		0,
		0,
		0
	] : [
		255,
		255,
		255
	];
	const steps = (c) => [
		px32(t.bg),
		px32(mix$1(t.bg, c, .42)),
		px32(c),
		px32(mix$1(c, pole, t.light ? .38 : .22))
	];
	return {
		bg: px32(t.bg),
		h: steps(t.human),
		a: steps(t.agent),
		ink: [
			px32(t.bg),
			px32(mix$1(t.bg, t.muted, .5)),
			px32(mix$1(t.bg, t.muted, .85))
		]
	};
}
var CH_H = "255,0,0";
var CH_A = "0,255,0";
var CH_I = "0,0,255";
var ch = (c, a) => `rgba(${c},${clamp01$1(a)})`;
var KEY_R = .56;
var SEAM = 1.12 * 1.12 * .433;
var MAX_KEYS = 160;
var HOME = {
	h: {
		x: -.5431552000000001,
		y: 0
	},
	a: {
		x: SEAM,
		y: 0
	}
};
var homeOf = (agent) => agent ? HOME.a : HOME.h;
var ACTIVE_MS$1 = 2e4;
var IN_SPEED = 1.1;
var OUT_SPEED = .45;
var RETIRE_MS = 75e3;
var SEND_GAP_MS = 4500;
var SCORE_TAU = 15;
var HEAT_TAU = 2.4;
var PRESS_TAU = .12;
var WINDOW_MS = 1e4;
var MAX_SCALE = 84;
var TypingScene = class {
	canvas;
	onSend = null;
	/** Average milliseconds a frame takes to build and dither (for the perf readout). */
	frameMs = 0;
	g;
	buf;
	b;
	w = 0;
	h = 0;
	dpr = 1;
	px = 3;
	bw = 1;
	bh = 1;
	theme;
	themeTarget;
	pal;
	themeAt = 0;
	reduced = false;
	keys = /* @__PURE__ */ new Map();
	pending = [];
	ripples = [];
	recent = [];
	last = 0;
	nSmooth = 6;
	constructor(canvas) {
		this.canvas = canvas;
		this.g = canvas.getContext("2d");
		this.theme = readTheme$1(canvas);
		this.themeTarget = this.theme;
		this.pal = buildPalette(this.theme);
		this.buf = document.createElement("canvas");
		this.b = this.buf.getContext("2d", {
			willReadFrequently: true,
			alpha: false
		});
	}
	setReducedMotion(v) {
		this.reduced = v;
	}
	resize(w, h, dpr) {
		this.w = w;
		this.h = h;
		this.dpr = dpr;
		this.canvas.width = Math.max(1, Math.round(w * dpr));
		this.canvas.height = Math.max(1, Math.round(h * dpr));
		this.px = w * h > 17e5 ? 3 : 2.25;
		this.bw = Math.max(1, Math.ceil(w / this.px));
		this.bh = Math.max(1, Math.ceil(h / this.px));
		this.buf.width = this.bw;
		this.buf.height = this.bh;
	}
	/** Queue a keystroke to land `delayMs` from `now` (the batch's jitter). */
	schedule(s, now, delayMs) {
		this.pending.push({
			at: now + delayMs,
			s
		});
	}
	stats(now) {
		const from = now - WINDOW_MS;
		const near = now - 4e3;
		const humans = /* @__PURE__ */ new Set();
		const agents = /* @__PURE__ */ new Set();
		const chans = /* @__PURE__ */ new Set();
		let n = 0;
		for (const r of this.recent) {
			if (r.t < from) continue;
			n++;
			if (r.t >= now - 8e3) chans.add(r.channel);
			if (r.t >= near) (r.agent ? agents : humans).add(r.pubkey);
		}
		return {
			perSec: n / (WINDOW_MS / 1e3),
			channels: chans.size,
			humans: humans.size,
			agents: agents.size
		};
	}
	fire(s, now) {
		let k = this.keys.get(s.pubkey);
		if (!k) k = this.addKey(s, now);
		else if (k.agent !== s.agent) k.agent = s.agent;
		k.press = 1;
		k.heat = Math.min(1, k.heat + .7);
		k.lastAt = now;
		k.channel = s.channel;
		k.score += 1;
		k.vis = 1;
		k.run++;
		this.recent.push({
			t: now,
			pubkey: s.pubkey,
			agent: s.agent,
			channel: s.channel
		});
	}
	addKey(s, now) {
		if (this.keys.size >= MAX_KEYS) {
			let weakest = null;
			for (const k of this.keys.values()) if (!weakest || k.rankScore * k.vis < weakest.rankScore * weakest.vis) weakest = k;
			if (weakest) this.drop(weakest);
		}
		const h = hashStr(s.pubkey);
		const home = homeOf(s.agent);
		const k = {
			pubkey: s.pubkey,
			channel: s.channel,
			agent: s.agent,
			hash: h,
			score: 0,
			rankScore: 0,
			w: 0,
			vis: 1,
			x: home.x + ((h & 255) / 255 - .5) * .1,
			y: home.y + ((h >> 8 & 255) / 255 - .5) * .3,
			born: now,
			press: 0,
			heat: 0,
			lastAt: now,
			run: 0
		};
		this.keys.set(s.pubkey, k);
		return k;
	}
	drop(k) {
		this.keys.delete(k.pubkey);
	}
	frame(now) {
		const t0 = performance.now();
		const dt = this.last ? Math.min(.1, (now - this.last) / 1e3) : .016;
		this.last = now;
		if (now - this.themeAt > 150) {
			this.themeTarget = readTheme$1(this.canvas);
			this.themeAt = now;
		}
		if (this.theme !== this.themeTarget) {
			const k = 1 - Math.exp(-dt / .35);
			const a = this.theme;
			const b = this.themeTarget;
			const far = Math.max(...[
				"bg",
				"human",
				"agent",
				"muted",
				"border"
			].flatMap((n) => a[n].map((v, i) => Math.abs(b[n][i] - v))));
			this.theme = far < 1.5 ? b : {
				bg: mix$1(a.bg, b.bg, k),
				border: mix$1(a.border, b.border, k),
				muted: mix$1(a.muted, b.muted, k),
				human: mix$1(a.human, b.human, k),
				agent: mix$1(a.agent, b.agent, k),
				light: b.light
			};
			this.pal = buildPalette(this.theme);
		}
		if (this.pending.length) {
			const due = this.pending.filter((p) => p.at <= now);
			if (due.length) {
				this.pending = this.pending.filter((p) => p.at > now);
				for (const p of due) this.fire(p.s, now);
			}
		}
		const scoreDecay = Math.exp(-dt / SCORE_TAU);
		const heatDecay = Math.exp(-dt / HEAT_TAU);
		const pressDecay = Math.exp(-dt / (this.reduced ? PRESS_TAU * 2.2 : PRESS_TAU));
		for (const k of [...this.keys.values()]) {
			const quiet = now - k.lastAt;
			if (quiet > RETIRE_MS) {
				this.drop(k);
				continue;
			}
			if (k.run >= 2 && quiet > SEND_GAP_MS) {
				k.run = 0;
				k.heat = Math.min(1, k.heat + .5);
				if (!this.reduced) this.ripples.push({
					x: k.x,
					y: k.y,
					t: now,
					agent: k.agent
				});
				this.onSend?.(k.channel, k.agent);
			} else if (k.run > 0 && quiet > SEND_GAP_MS) k.run = 0;
			k.score *= scoreDecay;
			k.heat *= heatDecay;
			k.press *= pressDecay;
			k.vis = quiet < ACTIVE_MS$1 ? 1 : 1 - smooth$3(ACTIVE_MS$1, 7e4, quiet);
		}
		this.layout(dt, now);
		const from = now - WINDOW_MS - 1e3;
		while (this.recent.length && this.recent[0].t < from) this.recent.shift();
		this.ripples = this.ripples.filter((r) => now - r.t < 1400);
		if (this.g && this.b) {
			this.paint(now);
			this.dither();
			this.present();
		}
		this.frameMs += (performance.now() - t0 - this.frameMs) * .05;
	}
	layout(dt, now) {
		const keys = [...this.keys.values()];
		const rsAlpha = 1 - Math.exp(-dt / 4);
		const motion = this.reduced ? .5 : 1;
		for (const k of keys) {
			k.rankScore += (k.score - k.rankScore) * rsAlpha;
			const earned = .35 + .65 * smooth$3(0, 8e3, now - k.born);
			const hold = clamp01$1((k.vis - .8) / .2);
			k.w = hold * hold * (.3 + 1.2 * Math.min(1, Math.log1p(k.rankScore) / Math.log1p(120)) + .4 * k.heat) * earned;
			const home = homeOf(k.agent);
			const dx = home.x - k.x;
			const dy = home.y - k.y;
			const d = Math.hypot(dx, dy) || 1e-6;
			const v = (IN_SPEED * Math.min(1, k.w) * Math.min(1, d / 1.5) - (k.vis < 1 ? OUT_SPEED * (.5 + (1 - k.vis)) : 0)) * motion * dt;
			k.x += dx / d * v;
			k.y += dy / d * v;
		}
		const start = keys.map((k) => [k.x, k.y]);
		const minD = KEY_R * 2 * 1.12;
		for (let pass = 0; pass < 3; pass++) {
			for (let i = 0; i < keys.length; i++) {
				const a = keys[i];
				if (a.vis < .9) continue;
				for (let j = i + 1; j < keys.length; j++) {
					const b = keys[j];
					if (b.vis < .9) continue;
					let dx = b.x - a.x;
					let dy = b.y - a.y;
					if (dx > minD || dx < -1.2544000000000002 || dy > minD || dy < -1.2544000000000002) continue;
					let d = Math.hypot(dx, dy);
					if (d >= minD) continue;
					if (d < 1e-4) {
						const ang = (a.hash ^ b.hash) % 628 / 100;
						dx = Math.cos(ang);
						dy = Math.sin(ang);
						d = 1;
					}
					const overlap = (minD - Math.max(d, 1e-4)) * .5 * .4;
					const ma = .15 + a.w;
					const mb = .15 + b.w;
					const ux = dx / d;
					const uy = dy / d;
					const ta = mb / (ma + mb) * overlap * 2;
					const tb = ma / (ma + mb) * overlap * 2;
					a.x -= ux * ta;
					a.y -= uy * ta;
					b.x += ux * tb;
					b.y += uy * tb;
				}
			}
			for (const k of keys) {
				const edge = SEAM;
				if (k.agent ? k.x < edge : k.x > -.5431552000000001) k.x += ((k.agent ? edge : -.5431552000000001) - k.x) * .5;
			}
		}
		const maxStep = 2.4 * motion * dt;
		keys.forEach((k, i) => {
			const mx = k.x - start[i][0];
			const my = k.y - start[i][1];
			const m = Math.hypot(mx, my);
			if (m > maxStep) {
				k.x = start[i][0] + mx / m * maxStep;
				k.y = start[i][1] + my / m * maxStep;
			}
		});
		let ext = 2.2;
		for (const k of keys) if (k.vis > .6) ext = Math.max(ext, Math.hypot(k.x, k.y) + KEY_R);
		const target = Math.max(6, (ext * ext - 2) / 1.1);
		const camTau = this.reduced ? 6 : 3.2;
		this.nSmooth += (target - this.nSmooth) * (1 - Math.exp(-dt / camTau));
	}
	paint(now) {
		const b = this.b;
		const W = this.w;
		const H = this.h;
		b.setTransform(1, 0, 0, 1, 0, 0);
		b.globalCompositeOperation = "source-over";
		b.fillStyle = "#000";
		b.fillRect(0, 0, this.bw, this.bh);
		b.globalCompositeOperation = "lighter";
		b.setTransform(1 / this.px, 0, 0, 1 / this.px, 0, 0);
		const cx = W / 2;
		const cy = H / 2;
		const fieldU = Math.sqrt(this.nSmooth * 1.1 + 2) + KEY_R;
		const s = Math.min(MAX_SCALE, Math.min(W, H) / 2 * 1.08 / fieldU);
		const rim = s * fieldU;
		const vg = b.createRadialGradient(cx, cy, 0, cx, cy, rim * 1.5);
		vg.addColorStop(0, ch(CH_I, .11));
		vg.addColorStop(.6, ch(CH_I, .05));
		vg.addColorStop(1, ch(CH_I, 0));
		b.fillStyle = vg;
		b.fillRect(0, 0, W, H);
		const px = this.px;
		const all = [...this.keys.values()].sort((p, q) => p.w - q.w);
		for (const k of all) {
			const a = (1 - smooth$3(.8, 1.2, Math.hypot(k.x, k.y) * s / rim)) * (.18 + .82 * k.vis) * smooth$3(0, 700, now - k.born);
			if (a < .02) continue;
			const x = cx + k.x * s;
			const y = cy + k.y * s;
			const g = clamp01$1((now - k.born) / 650);
			const grow = this.reduced ? 1 : 1 + 2.2 * Math.pow(g - 1, 3) + 1.2 * Math.pow(g - 1, 2);
			const R = KEY_R * s * (.85 + .15 * k.vis) * grow;
			if (R < .5) continue;
			const c = k.agent ? CH_A : CH_H;
			const heat = k.heat;
			const lit = clamp01$1(heat * 1.15 + k.press * (this.reduced ? .2 : .45));
			if (heat > .03) {
				const rad = R * (1.5 + 1.1 * heat);
				const grd = b.createRadialGradient(x, y, R * .6, x, y, rad);
				grd.addColorStop(0, ch(c, .32 * heat * a));
				grd.addColorStop(1, ch(c, 0));
				b.fillStyle = grd;
				b.fillRect(x - rad, y - rad, rad * 2, rad * 2);
			}
			b.fillStyle = ch(c, (.3 + .62 * lit) * a);
			b.beginPath();
			b.arc(x, y, R, 0, Math.PI * 2);
			b.fill();
		}
		for (const r of this.ripples) {
			const q = (now - r.t) / 1400;
			b.strokeStyle = ch(r.agent ? CH_A : CH_H, .7 * (1 - q) * (1 - q));
			b.lineWidth = px;
			b.beginPath();
			b.arc(cx + r.x * s, cy + r.y * s, KEY_R * s * (1 + 2.4 * (1 - (1 - q) * (1 - q))), 0, Math.PI * 2);
			b.stroke();
		}
	}
	dither() {
		const b = this.b;
		if (typeof b.getImageData !== "function" || typeof b.putImageData !== "function") return;
		const { bw, bh } = this;
		const img = b.getImageData(0, 0, bw, bh);
		if (!img?.data?.buffer) return;
		const px = new Uint32Array(img.data.buffer);
		const { bg, h: ph, a: pa, ink: pi } = this.pal;
		const K3 = 3 / 255;
		const K2 = 2 / 255;
		let i = 0;
		for (let y = 0; y < bh; y++) {
			const row = (y & 7) << 3;
			for (let x = 0; x < bw; x++, i++) {
				const v = px[i];
				if ((v & 0xffffff) === 0) {
					px[i] = bg;
					continue;
				}
				const r = v & 255;
				const g = v >>> 8 & 255;
				const bl = v >>> 16 & 255;
				const m = r > g ? r : g;
				const th = BAYER[row | x & 7];
				if (m >= bl) {
					const lvl = Math.floor(m * K3 + th);
					px[i] = (r >= g ? ph : pa)[lvl > 3 ? 3 : lvl];
				} else {
					const lvl = Math.floor(bl * K2 + th);
					px[i] = pi[lvl > 2 ? 2 : lvl];
				}
			}
		}
		b.putImageData(img, 0, 0);
	}
	present() {
		const g = this.g;
		g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		g.imageSmoothingEnabled = false;
		g.drawImage(this.buf, 0, 0, this.bw, this.bh, 0, 0, this.bw * this.px, this.bh * this.px);
	}
};
// src/art-typing.tsx
var TYPING_KIND = 20002;
var BATCH_MS = 120;
var MAX_PER_BATCH = 80;
var EMPTY = {
	perSec: 0,
	channels: 0,
	humans: 0,
	agents: 0
};
function TypingVignette({ onControls }) {
	const wrap = React.useRef(null);
	const canvas = React.useRef(null);
	const audioRef = React.useRef(null);
	const [stats, setStats] = React.useState(EMPTY);
	const [ms, setMs] = React.useState(0);
	const [soundOn, setSoundOn] = React.useState(false);
	const [volume, setVolume] = React.useState(.6);
	React.useEffect(() => {
		const el = wrap.current;
		const cv = canvas.current;
		const audio = new ArtAudio();
		audioRef.current = audio;
		setSoundOn(!audio.muted);
		setVolume(audio.volume);
		const unsubAudio = audio.subscribe(() => {
			setSoundOn(!audio.muted);
			setVolume(audio.volume);
		});
		const scene = new TypingScene(cv);
		const synth = new TypingSynth(audio);
		scene.onSend = (channel, agent) => synth.send({
			channel,
			kind: agent ? "agent" : "human"
		});
		const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
		const onMotion = () => scene.setReducedMotion(Boolean(motion?.matches));
		onMotion();
		motion?.addEventListener?.("change", onMotion);
		const fit = () => {
			const r = el.getBoundingClientRect();
			scene.resize(Math.max(1, r.width), Math.max(1, r.height), window.devicePixelRatio || 1);
		};
		fit();
		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
		ro?.observe(el);
		const agents = /* @__PURE__ */ new Set();
		const isAgent = (e) => {
			if (agents.has(e.pubkey)) return true;
			const a = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
			if (a) agents.add(e.pubkey);
			return a;
		};
		const liveSeenAt = /* @__PURE__ */ new Map();
		const unsubLive = subscribeLive((batch) => {
			if (document.hidden) return;
			const typing = batch.filter((e) => e.kind === TYPING_KIND).slice(0, MAX_PER_BATCH);
			if (!typing.length) return;
			const cutoff = Date.now() / 1e3 - 4;
			const fresh = typing.filter((e) => e.created_at >= cutoff);
			if (!fresh.length) return;
			const now = performance.now();
			const offs = planOffsets(fresh.length, BATCH_MS);
			fresh.forEach((e, i) => {
				const channel = channelOf(e) ?? "?";
				const agent = isAgent(e);
				liveSeenAt.set(e.pubkey, now);
				scene.schedule({
					channel,
					pubkey: e.pubkey,
					agent
				}, now, offs[i]);
				synth.strike({
					channel,
					kind: agent ? "agent" : "human"
				}, offs[i]);
			});
		});
		const feedSnapshot = () => {
			if (document.hidden) return;
			const entries = getTypingSnapshot();
			if (!entries.length) return;
			const now = performance.now();
			const fresh = entries.filter((entry) => now - (liveSeenAt.get(entry.pubkey) ?? -1e400) > 2200);
			if (!fresh.length) return;
			const offs = planOffsets(fresh.length, BATCH_MS);
			fresh.forEach((entry, i) => {
				const agent = agents.has(entry.pubkey) || !!peekProfile(entry.pubkey)?.bot;
				if (agent) agents.add(entry.pubkey);
				scene.schedule({
					channel: entry.channelId || "?",
					pubkey: entry.pubkey,
					agent
				}, now, offs[i]);
				synth.strike({
					channel: entry.channelId || "?",
					kind: agent ? "agent" : "human"
				}, offs[i]);
			});
		};
		const unsubTyping = subscribeTyping(feedSnapshot);
		feedSnapshot();
		const typingPulse = window.setInterval(feedSnapshot, 2600);
		let raf = 0;
		const loop = (t) => {
			scene.frame(t);
			raf = requestAnimationFrame(loop);
		};
		const start = () => {
			if (!raf && !document.hidden) raf = requestAnimationFrame(loop);
		};
		const stop = () => {
			if (raf) cancelAnimationFrame(raf);
			raf = 0;
		};
		const onVis = () => document.hidden ? stop() : start();
		document.addEventListener("visibilitychange", onVis);
		start();
		const poll = window.setInterval(() => {
			if (!document.hidden) {
				setStats(scene.stats(performance.now()));
				setMs(scene.frameMs);
			}
		}, 500);
		return () => {
			stop();
			window.clearInterval(poll);
			window.clearInterval(typingPulse);
			unsubLive();
			unsubTyping();
			unsubAudio();
			ro?.disconnect();
			motion?.removeEventListener?.("change", onMotion);
			document.removeEventListener("visibilitychange", onVis);
			audio.dispose();
			if (audioRef.current === audio) audioRef.current = null;
		};
	}, []);
	React.useEffect(() => {
		if (!onControls) return;
		onControls(/* @__PURE__ */ React.createElement("div", { className: "bv-typing-ctls" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-sound-btn${soundOn ? " on" : ""}`,
			"aria-pressed": soundOn,
			"aria-label": soundOn ? "Mute typing sound" : "Unmute typing sound",
			onClick: () => audioRef.current?.toggle(),
			title: soundOn ? "Mute typing sound" : "Unmute typing sound"
		}, soundOn ? /* @__PURE__ */ React.createElement("svg", {
			width: "14",
			height: "14",
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			strokeWidth: "1.8",
			strokeLinecap: "round",
			strokeLinejoin: "round",
			"aria-hidden": true
		}, /* @__PURE__ */ React.createElement("polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" }), /* @__PURE__ */ React.createElement("path", { d: "M15.54 8.46a5 5 0 0 1 0 7.07" }), /* @__PURE__ */ React.createElement("path", { d: "M19.07 4.93a10 10 0 0 1 0 14.14" })) : /* @__PURE__ */ React.createElement("svg", {
			width: "14",
			height: "14",
			viewBox: "0 0 24 24",
			fill: "none",
			stroke: "currentColor",
			strokeWidth: "1.8",
			strokeLinecap: "round",
			strokeLinejoin: "round",
			"aria-hidden": true
		}, /* @__PURE__ */ React.createElement("path", { d: "M11 5 6 9H2v6h4l5 4V5Z" }), /* @__PURE__ */ React.createElement("line", {
			x1: "22",
			y1: "2",
			x2: "2",
			y2: "22"
		})), /* @__PURE__ */ React.createElement("span", { "aria-hidden": true }, soundOn ? "Sound on" : "Sound off")), soundOn && /* @__PURE__ */ React.createElement("label", {
			className: "bv-sound-vol",
			title: "Keyboard synth volume"
		}, /* @__PURE__ */ React.createElement("span", { className: "bv-sr-only" }, "Volume"), /* @__PURE__ */ React.createElement("input", {
			type: "range",
			min: .05,
			max: 1,
			step: .05,
			value: volume,
			"aria-label": "Sound volume",
			onChange: (e) => audioRef.current?.setVolume(Number(e.target.value))
		}))));
		return () => onControls(null);
	}, [
		onControls,
		soundOn,
		volume
	]);
	const total = stats.humans + stats.agents;
	return /* @__PURE__ */ React.createElement("div", {
		className: "art-stage art-typing",
		ref: wrap
	}, /* @__PURE__ */ React.createElement("canvas", {
		ref: canvas,
		className: "art-canvas",
		"aria-label": "Typing across the relay, as a field of keys",
		role: "img"
	}), /* @__PURE__ */ React.createElement("div", {
		className: "art-readout",
		"aria-live": "off"
	}, /* @__PURE__ */ React.createElement("span", { className: "art-rate" }, /* @__PURE__ */ React.createElement("strong", null, stats.perSec.toFixed(1)), " typing/s"), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("strong", null, stats.channels), " channels"), /* @__PURE__ */ React.createElement("span", {
		className: "art-dot art-dot-human",
		title: "People typing in the last few seconds"
	}, /* @__PURE__ */ React.createElement("strong", null, stats.humans), " human"), /* @__PURE__ */ React.createElement("span", {
		className: "art-dot art-dot-agent",
		title: "Agents typing in the last few seconds"
	}, /* @__PURE__ */ React.createElement("strong", null, stats.agents), " agent"), location.hash.includes("perf") && /* @__PURE__ */ React.createElement("span", { title: "Build, dither and draw, per frame" }, ms.toFixed(2), " ms/frame"), total === 0 && /* @__PURE__ */ React.createElement("span", { className: "muted" }, "listening…")), /* @__PURE__ */ React.createElement(NostrCard, {
		title: "kind 20002 · typing",
		tag: "kind 20002 · typing · ephemeral",
		kinds: [{
			kind: 20002,
			name: "Typing",
			note: "tags h (channel), e (thread)"
		}]
	}, "Ephemeral (20000–29999): the relay forwards it to whoever is subscribed right now and never stores it. Each is signed by the typer; Buzz sends one every ~3 s while someone types or an agent works."));
}
// src/art-coronagraph.tsx
var SW = 1140;
var BORE = 52;
var WALL = 150;
var BAR_X = 322;
var BAR_H = 130;
var BAR_W = 16;
var TOP = 80;
var WIDE = {
	narrow: false,
	w: SW,
	h: 900,
	cx: 300,
	cy: 332,
	ix: 720,
	iy: TOP,
	tx0: 60,
	tx1: 1080,
	ty: 675
};
var NARROW = {
	narrow: true,
	w: 640,
	h: 1300,
	cx: 320,
	cy: 342,
	ix: 40,
	iy: 550,
	tx0: 40,
	tx1: 600,
	ty: 1030
};
var COL = {
	count: 148,
	share: 186,
	mw: 244,
	people: 300,
	week: 360
};
/** Where the reading's explanation starts, under the two tables. */
var EXPLAIN_Y = 312;
var EXPLAIN_GAP = 22;
var TH = 30;
var WEEK = 7;
/** Play speed, and how fast a step or scrub eases into its day (per second). */
var PLAY_DAYS_PER_SEC = 1;
var EASE = 9;
/** Seconds the looping Coronagraph rests on the newest day before starting over. */
var LOOP_HOLD = 2.5;
var MORPH_MS = 900;
var WEEKDAY = [
	"Sun",
	"Mon",
	"Tue",
	"Wed",
	"Thu",
	"Fri",
	"Sat"
];
/** A day's quarter hours, lightly blurred around the clock (the ring wraps at midnight). */
function smooth$2(a) {
	const out = [];
	for (let q = 0; q < 96; q++) out.push((a[(q + 96 - 1) % 96] + 2 * a[q] + a[(q + 1) % 96]) / 4);
	return out;
}
/** How far out a count reaches, 0 to 1: the busiest quarter hour of all touches the rim, and the square root
*  keeps quiet days legible (a quarter of the peak still reaches halfway) without clipping the loudest ones. */
var reach = (c, top) => Math.sqrt(Math.max(0, Math.min(1, c / top)));
var peak = (vals) => Math.max(1, ...vals);
/** The shape at fractional day `p`: the two days either side, mixed by how far between them it is. */
function blend(days, p) {
	const i = Math.floor(p);
	const f = p - i;
	const a = days[i] ?? null;
	const b = days[Math.min(days.length - 1, i + 1)] ?? null;
	if (!a || !b || f === 0) return f < .5 ? a ?? b : b ?? a;
	return a.map((c, q) => c + (b[q] - c) * f);
}
var ang = (q) => q / 96 * Math.PI * 2 - Math.PI / 2;
/** A closed ring path through one radius per quarter hour. */
function ring(cx, cy, r) {
	let d = "";
	for (let q = 0; q < 96; q++) {
		const a = ang(q + .5);
		d += `${q ? "L" : "M"}${(cx + Math.cos(a) * r(q)).toFixed(1)},${(cy + Math.sin(a) * r(q)).toFixed(1)}`;
	}
	return d + "Z";
}
var circle = (cx, cy, r) => `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
/** A small corona for the view icons: a ring of radius ~10 with flares, squeezed sideways by
*  `sx` (to tilt it into depth), scaled by `k`, its flares turned by `turn`. */
var FLARE = [
	.1,
	0,
	.3,
	.05,
	1,
	.1,
	.2,
	0,
	.4,
	.15,
	0,
	.6,
	.05,
	.25,
	.1,
	0,
	.35,
	.1,
	.85,
	.05,
	.2,
	.1,
	0,
	.3,
	.05,
	.5,
	.15,
	0,
	.2,
	.1,
	.7,
	0,
	.25,
	.05,
	.15,
	0
];
function spiky(cx, cy, sx, k = 1, turn = 0) {
	let d = "";
	for (let j = 0; j < FLARE.length; j++) {
		const a = j / FLARE.length * Math.PI * 2 - Math.PI / 2;
		const r = (7 + FLARE[(j + turn) % FLARE.length] * 5) * k;
		d += `${j ? "L" : "M"}${(cx + Math.cos(a) * r * sx).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`;
	}
	return d + "Z";
}
var fmtRange = (a, b) => {
	const o = {
		month: "short",
		day: "numeric"
	};
	const da = (/* @__PURE__ */ new Date(a * 1e3)).toLocaleDateString([], o);
	return a === b ? da : `${da} – ${(/* @__PURE__ */ new Date(b * 1e3)).toLocaleDateString([], o)}`;
};
var fmtDay = (sec) => {
	const d = /* @__PURE__ */ new Date(sec * 1e3);
	return `${WEEKDAY[d.getDay()]} ${d.toLocaleDateString([], {
		month: "short",
		day: "numeric"
	})}`;
};
var median = (a) => {
	const s = [...a].sort((x, y) => x - y);
	return s.length ? s[Math.floor(s.length / 2)] : 0;
};
var isWeekday = (sec) => ((d) => d > 0 && d < 6)((/* @__PURE__ */ new Date(sec * 1e3)).getDay());
var fmtN = (x) => Math.round(x).toLocaleString();
function notables(rows, sums) {
	const out = /* @__PURE__ */ new Map();
	const add = (i, text, tag) => out.set(i, [...out.get(i) ?? [], {
		text,
		tag
	}]);
	let best = 0;
	let night = false;
	rows.forEach((d, i) => {
		const all = sums.all[i];
		if (i >= 14 && all > best * 1.2) add(i, `busiest day so far: ${fmtN(all)} messages`, "busiest so far");
		best = Math.max(best, all);
		if (i < 7) return;
		const near = (a, k) => a.slice(Math.max(0, i - k), i + k + 1).filter((_, j) => j !== Math.min(i, k));
		const h = median(near(sums.human, 7));
		const a = median(near(sums.agent, 7));
		if (h > 0 && sums.human[i] > h * 2.5 && sums.agent[i] < a * 1.3) add(i, `humans posted ${(sums.human[i] / h).toFixed(1)}× their usual; agents didn't`, "human spike");
		if (isWeekday(d.start)) {
			const wk = [];
			for (let j = Math.max(0, i - 14); j <= Math.min(rows.length - 1, i + 14); j++) if (j !== i && isWeekday(rows[j].start)) wk.push(sums.all[j]);
			const m = median(wk);
			if (m > 0 && all < m * .45) add(i, `quiet weekday: ${Math.round(all / m * 100)}% of a normal one`, "quiet");
		}
		if (!night) {
			let early = 0;
			for (let q = 0; q < 24; q++) early += d.agent[q];
			if (early > 1e3) {
				night = true;
				add(i, `first night agents sent 1,000 messages before 6 am`, "agents busy overnight");
			}
		}
	});
	const weeks = /* @__PURE__ */ new Map();
	rows.forEach((d, i) => {
		if (!isWeekday(d.start)) return;
		const dt = /* @__PURE__ */ new Date(d.start * 1e3);
		dt.setDate(dt.getDate() - (dt.getDay() + 6) % 7);
		const k = midnight(dt.getTime() / 1e3);
		weeks.set(k, [...weeks.get(k) ?? [], i]);
	});
	const full = [];
	for (const days of weeks.values()) {
		if (days.length < 5) continue;
		const mean = days.reduce((t, i) => t + sums.all[i], 0) / days.length;
		const was = full.length ? Math.max(...full.slice(-2)) : 0;
		if (was && mean >= was * 1.6) add(days[0], `weekday traffic jumped ${(mean / was).toFixed(1)}× over the two weeks before`, `busier week, ${(mean / was).toFixed(1)}×`);
		full.push(mean);
	}
	return out;
}
/** `stage`: the standalone Coronagraph (no frame or title block, loops on its own); otherwise Drafting's plate. */
function SectionPlate({ stage = false }) {
	const [rev, setRev] = React.useState(0);
	React.useEffect(() => {
		dayHistory.ensure();
		const off = dayHistory.onChange(() => setRev((n) => n + 1));
		return () => void off();
	}, []);
	const fig = React.useRef(null);
	React.useEffect(() => {
		if (/[#&]drafting=section/.test(location.hash)) fig.current?.scrollIntoView();
	}, [rev]);
	const ids = React.useId().replace(/:/g, "");
	const rows = React.useMemo(() => {
		const today = midnight(Date.now() / 1e3);
		const r = [...dayHistory.days.values()].filter((d) => d.start < today && (dayHistory.first == null || d.start >= dayHistory.first)).sort((a, b) => a.start - b.start);
		while (r.length && r[0].total === 0) r.shift();
		return r;
	}, [rev]);
	const n = rows.length;
	const [cut, setCut] = React.useState(null);
	const [shape, setShape] = React.useState(() => /[#&]corona=tube/.test(location.hash) ? "tube" : "day");
	const [grid, setGrid] = React.useState(() => /[#&]corona=grid/.test(location.hash));
	const tube = shape === "tube";
	const [mix, setMix] = React.useState(tube ? 1 : 0);
	const mixRef = React.useRef(mix);
	React.useEffect(() => {
		const to = tube ? 1 : 0;
		if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
			mixRef.current = to;
			setMix(to);
			return;
		}
		let raf = 0;
		let last = performance.now();
		const step = (now) => {
			const m = mixRef.current;
			const next = to > m ? Math.min(to, m + (now - last) / MORPH_MS) : Math.max(to, m - (now - last) / MORPH_MS);
			last = now;
			mixRef.current = next;
			setMix(next);
			if (next !== to) raf = requestAnimationFrame(step);
		};
		raf = requestAnimationFrame(step);
		return () => cancelAnimationFrame(raf);
	}, [tube]);
	const [range, setRangeState] = React.useState(() => {
		const h = /[#&]corona-range=(\d{4}-\d\d-\d\d)\.\.(\d{4}-\d\d-\d\d)/.exec(location.hash);
		const raw = h ? [h[1], h[2]].map((x) => (/* @__PURE__ */ new Date(`${x}T00:00`)).getTime() / 1e3) : artPref.get("coronagraph-range", "").split("..").map(Number);
		return raw.length === 2 && raw.every((x) => Number.isFinite(x) && x > 0) ? [raw[0], raw[1]] : null;
	});
	const setRange = (r) => {
		setRangeState(r);
		artPref.set("coronagraph-range", r ? r.join("..") : "");
	};
	const [narrow, setNarrow] = React.useState(false);
	React.useEffect(() => {
		const el = fig.current;
		if (!el) return;
		const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 820));
		ro.observe(el);
		return () => ro.disconnect();
	}, [grid, n > 0]);
	const L = narrow ? NARROW : WIDE;
	let lo = 0;
	let hi = n - 1;
	if (range && n) {
		const a = rows.findIndex((d) => d.start >= range[0]);
		const b = rows.findLastIndex((d) => d.start <= range[1]);
		if (a >= 0 && b >= a) [lo, hi] = [a, b];
	}
	const clampR = (i) => Math.max(lo, Math.min(hi, i));
	const target = clampR(cut ?? hi);
	const [playing, setPlaying] = React.useState(stage);
	const [playDir, setPlayDir] = React.useState(stage ? -1 : 1);
	const [pos, setPos] = React.useState(target);
	const posRef = React.useRef(pos);
	const prevFirstStartRef = React.useRef(rows[0]?.start ?? null);
	const initializedRef = React.useRef(n > 0);
	React.useEffect(() => {
		if (n <= 0) return;
		const firstStart = rows[0].start;
		if (!initializedRef.current) {
			initializedRef.current = true;
			prevFirstStartRef.current = firstStart;
			posRef.current = hi;
			setPos(hi);
			return;
		}
		const prevFirst = prevFirstStartRef.current;
		if (prevFirst != null && firstStart < prevFirst) {
			const shift = rows.findIndex((d) => d.start === prevFirst);
			if (shift > 0) {
				const nextPos = Math.max(lo, Math.min(hi, posRef.current + shift));
				posRef.current = nextPos;
				setPos(nextPos);
				setCut((c) => c == null ? null : Math.max(lo, Math.min(hi, c + shift)));
			}
		}
		prevFirstStartRef.current = firstStart;
	}, [
		rows,
		n,
		lo,
		hi
	]);
	const live = React.useRef({
		target,
		playing,
		playDir,
		lo,
		hi,
		hold: 0
	});
	live.current = {
		...live.current,
		target,
		playing,
		playDir,
		lo,
		hi
	};
	React.useEffect(() => {
		let raf = 0;
		let last = performance.now();
		const tick = (now) => {
			const dt = Math.min(.1, (now - last) / 1e3);
			last = now;
			const { target: t, playing: pl, playDir: dir, lo: a, hi: b } = live.current;
			let p = posRef.current;
			if (pl && b > a) {
				if (dir < 0) {
					p = Math.min(b, p - dt * PLAY_DAYS_PER_SEC);
					if (p <= a) {
						p = a;
						if (!stage) {
							setPlaying(false);
							setCut(a);
						} else if ((live.current.hold += dt) > LOOP_HOLD) {
							live.current.hold = 0;
							p = b;
						}
					}
				} else {
					p = Math.max(a, p + dt * PLAY_DAYS_PER_SEC);
					if (p >= b) {
						p = b;
						if (!stage) {
							setPlaying(false);
							setCut(null);
						} else if ((live.current.hold += dt) > LOOP_HOLD) {
							live.current.hold = 0;
							p = a;
						}
					}
				}
			} else {
				const gap = t - p;
				p = Math.abs(gap) < .002 ? t : p + gap * (1 - Math.exp(-dt * EASE));
			}
			if (p !== posRef.current) {
				posRef.current = p;
				setPos(p);
			}
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}, []);
	const at = Math.max(0, Math.min(n - 1, Math.round(pos)));
	const play = () => {
		if (playing) {
			setPlaying(false);
			const here = clampR(Math.round(posRef.current));
			setCut(here >= hi ? null : here);
			return;
		}
		if (posRef.current >= hi - .01 || posRef.current < lo) posRef.current = lo;
		live.current.hold = 0;
		setPlayDir(1);
		setPlaying(true);
	};
	const step = (k) => {
		setPlaying(false);
		const next = clampR(Math.round(posRef.current) + k);
		setCut(next >= hi ? null : next);
	};
	const v = React.useMemo(() => {
		const total = rows.map((d) => smooth$2(Array.from({ length: 96 }, (_, q) => d.human[q] + d.agent[q])));
		const agent = rows.map((d) => smooth$2(d.agent));
		const sums = {
			all: rows.map((d) => d.total),
			agent: rows.map((d) => sum(d.agent)),
			human: rows.map((d) => sum(d.human))
		};
		const notes = notables(rows, sums);
		const seenH = /* @__PURE__ */ new Set();
		const seenA = /* @__PURE__ */ new Set();
		const people = {
			humans: [],
			agents: [],
			humansEver: [],
			agentsEver: []
		};
		for (const d of rows) {
			d.humans.forEach((t) => seenH.add(t));
			d.agents.forEach((t) => seenA.add(t));
			people.humans.push(d.humans.length);
			people.agents.push(d.agents.length);
			people.humansEver.push(seenH.size);
			people.agentsEver.push(seenA.size);
		}
		const popTop = Math.max(1, people.agentsEver.at(-1) ?? 0, people.humansEver.at(-1) ?? 0);
		return {
			total,
			agent,
			sums,
			scale: peak(total.flat()),
			notes,
			people,
			popTop
		};
	}, [rows]);
	const [hover, setHover] = React.useState(null);
	const [dragging, setDragging] = React.useState(false);
	const SX0 = L.tx0 + 78;
	const dayAt = (svg, clientX) => {
		const box = svg.getBoundingClientRect();
		const x = (clientX - box.left) / box.width * L.w;
		return clampR(lo + Math.round((x - SX0) / (L.tx1 - SX0) * (hi - lo)));
	};
	const scrub = (e) => {
		const svg = e.currentTarget.ownerSVGElement;
		setPlaying(false);
		setDragging(true);
		const set = (clientX) => {
			const c = dayAt(svg, clientX);
			setCut(c >= hi ? null : c);
		};
		set(e.clientX);
		const move = (ev) => set(ev.clientX);
		const up = () => {
			setDragging(false);
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};
	const keys = (e) => {
		if (e.key === "ArrowLeft") step(e.shiftKey ? -7 : -1);
		else if (e.key === "ArrowRight") step(e.shiftKey ? WEEK : 1);
		else if (e.key === " ") play();
		else return;
		e.preventDefault();
	};
	if (!n) {
		const { phase, daysDone, daysWanted, error } = dayHistory.progress;
		const msg = phase === "loading" ? daysWanted ? `Loading days… (${daysDone}/${daysWanted})` : "Loading days…" : error ? `Could not load history: ${error}` : "no days yet";
		return /* @__PURE__ */ React.createElement("figure", {
			ref: fig,
			className: stage ? "corona drafting-plate s-plate" : "drafting-plate drafting-wide s-plate"
		}, /* @__PURE__ */ React.createElement("svg", {
			viewBox: `0 0 ${L.w} 120`,
			role: "img",
			"aria-label": "Section through the relay"
		}, /* @__PURE__ */ React.createElement("text", {
			className: "s-value",
			x: L.w / 2,
			y: 64,
			textAnchor: "middle"
		}, msg)));
	}
	const day = rows[at];
	const p = Math.max(0, Math.min(n - 1, pos));
	const tot = blend(v.total, p);
	const ag = blend(v.agent, p);
	const prev = p >= WEEK ? blend(v.total, p - WEEK) : null;
	const wall = (c) => BORE + reach(c, v.scale) * WALL;
	const outer = ring(L.cx, L.cy, (q) => wall(tot[q]));
	const inner = ring(L.cx, L.cy, (q) => wall(ag[q]));
	const bore = circle(L.cx, L.cy, BORE);
	const num = (a, at) => {
		if (at < 0) return null;
		const i = Math.floor(at);
		const f = at - i;
		return a[i] + ((a[Math.min(a.length - 1, i + 1)] ?? a[i]) - a[i]) * f;
	};
	const nums = {
		all: num(v.sums.all, p),
		agent: num(v.sums.agent, p),
		human: num(v.sums.human, p),
		allWas: num(v.sums.all, p - WEEK),
		agentWas: num(v.sums.agent, p - WEEK),
		humanWas: num(v.sums.human, p - WEEK)
	};
	const lift = tube ? 30 : 0;
	const lerp = (a, x) => {
		const i = Math.floor(x);
		const f = x - i;
		return Math.round((a[i] ?? 0) + ((a[Math.min(a.length - 1, i + 1)] ?? a[i] ?? 0) - (a[i] ?? 0)) * f);
	};
	const pop = (ever) => ({
		now: lerp(ever, p),
		was: p - WEEK >= 0 ? lerp(ever, p - WEEK) : null
	});
	const who = {
		agents: pop(v.people.agentsEver),
		humans: pop(v.people.humansEver)
	};
	const ratio = who.humans.now ? who.agents.now / who.humans.now : null;
	const ratioWas = who.humans.was && who.agents.was != null ? who.agents.was / who.humans.was : null;
	const tx = (i) => SX0 + (hi > lo ? (i - lo) / (hi - lo) * (L.tx1 - SX0) : (L.tx1 - SX0) / 2);
	const span = rows.slice(lo, hi + 1);
	const whole = lo === 0 && hi === n - 1;
	const months = [];
	span.forEach((d, k) => (/* @__PURE__ */ new Date(d.start * 1e3)).getDate() === 1 && months.push(lo + k));
	const ends = whole ? [] : hi > lo ? [lo, hi] : [lo];
	const ticks = [...months.filter((i) => ends.every((e) => Math.abs(tx(i) - tx(e)) > 56)), ...ends];
	const callouts = (() => {
		const COL = 11;
		const GAP = 10;
		const all = [...v.notes].filter(([i]) => i >= lo && i <= hi).map(([i, ns]) => {
			const date = (/* @__PURE__ */ new Date(rows[i].start * 1e3)).toLocaleDateString([], {
				month: "short",
				day: "numeric"
			});
			const lines = ns.map((nn) => nn.tag);
			return {
				i,
				x: tx(i),
				date,
				lines,
				w: COL * (lines.length - 1) + 10,
				cx: tx(i)
			};
		});
		const rank = (i) => i === at ? -2 : i === hover ? -1 : Math.abs(i - p);
		all.sort((a, b) => rank(a.i) - rank(b.i));
		const placed = [];
		const free = (x0, x1) => x0 >= L.tx0 - 2 && x1 <= L.tx1 + 6 && placed.every((q) => x1 + GAP <= q.cx - 5 || x0 >= q.cx - 5 + q.w + GAP);
		for (const b of all) for (const d of [
			0,
			4,
			-4,
			8,
			-8,
			12,
			-12
		]) {
			const cx = b.x + d;
			if (free(cx - 5, cx - 5 + b.w)) {
				placed.push({
					...b,
					cx
				});
				break;
			}
		}
		return placed.sort((a, b) => a.i - b.i);
	})();
	const noteAt = v.notes.get(at);
	const noteAlpha = noteAt ? Math.max(0, 1 - Math.abs(p - at) * 2) : 0;
	const zone = new Intl.DateTimeFormat([], { timeZoneName: "short" }).formatToParts(/* @__PURE__ */ new Date(day.start * 1e3)).find((x) => x.type === "timeZoneName")?.value ?? "";
	const R = 202;
	const cls = stage ? "corona corona-plate drafting-plate s-plate" : "corona-plate drafting-plate drafting-wide s-plate";
	const loadingMore = dayHistory.progress.phase === "loading";
	const loadingBadge = loadingMore ? /* @__PURE__ */ React.createElement("span", {
		className: "corona-loading",
		title: "Fetching older days backwards in time and caching them locally"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "corona-loading-dot",
		"aria-hidden": true
	}), "loading older days… (", rows.length, " loaded)") : null;
	const gridHeader = /* @__PURE__ */ React.createElement("div", { className: "corona-heading corona-heading-grid" }, /* @__PURE__ */ React.createElement("div", { className: "corona-grid-left" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "corona-back-btn",
		onClick: () => {
			setPlaying(false);
			setGrid(false);
		},
		title: "Back to the Coronagraph drawing"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "corona-back-arrow",
		"aria-hidden": true
	}, "←"), /* @__PURE__ */ React.createElement("span", null, "Back")), /* @__PURE__ */ React.createElement("div", { className: "corona-dates-readout" }, /* @__PURE__ */ React.createElement("span", { className: "corona-dates-v" }, fmtRange(rows[lo].start, rows[hi].start)), /* @__PURE__ */ React.createElement("span", { className: "corona-dates-n" }, whole ? "all " : "", hi - lo + 1, " ", hi === lo ? "day" : "days")), loadingBadge), stage && /* @__PURE__ */ React.createElement("div", { className: "corona-title" }, /* @__PURE__ */ React.createElement("span", { className: "corona-title-name" }, "Humans and Agents in Buzz")));
	const shapeIcon = (k, x, label, art) => /* @__PURE__ */ React.createElement("g", {
		className: `corona-shape${shape === k ? " on" : ""}`,
		transform: `translate(${x},${L.ty - TH - 49})`,
		role: "button",
		tabIndex: 0,
		"aria-pressed": shape === k,
		"aria-label": label,
		onClick: () => setShape(k),
		onKeyDown: (e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), setShape(k))
	}, /* @__PURE__ */ React.createElement("title", null, label), /* @__PURE__ */ React.createElement("rect", {
		x: -4,
		y: -14,
		width: 40,
		height: 28,
		fill: "transparent"
	}), art);
	const shapes = /* @__PURE__ */ React.createElement("g", null, shapeIcon("day", L.tx1 - 70, "One day", /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: spiky(16, 0, 1, .92) }), /* @__PURE__ */ React.createElement("circle", {
		cx: 16,
		cy: 0,
		r: 3
	}))), shapeIcon("tube", L.tx1 - 32, "All days, stacked in 3D", /* @__PURE__ */ React.createElement(React.Fragment, null, [
		0,
		1,
		2,
		3,
		4
	].map((j) => /* @__PURE__ */ React.createElement("path", {
		key: j,
		d: spiky(8 + j * 4, -2 + j, .5, .76 + j * .045, j * 11 % 36),
		opacity: [
			.22,
			.36,
			.52,
			.72,
			1
		][j]
	})))));
	if (grid) return /* @__PURE__ */ React.createElement("figure", {
		ref: fig,
		className: `${cls} corona-has-grid`
	}, /* @__PURE__ */ React.createElement("div", { className: "corona-grid-head" }, gridHeader), /* @__PURE__ */ React.createElement(CoronaGrid, {
		rows,
		total: v.total,
		agent: v.agent,
		scale: v.scale,
		at,
		lo,
		hi,
		whole,
		notes: v.notes,
		onRange: (a, b) => {
			setCut(null);
			setRange(a == null || b == null || a === 0 && b === n - 1 ? null : [rows[a].start, rows[b].start]);
		},
		onPick: (i) => {
			if (i < lo || i > hi) setRange(null);
			setCut(i);
			posRef.current = i;
			setPos(i);
			setGrid(false);
		}
	}));
	return /* @__PURE__ */ React.createElement("figure", {
		ref: fig,
		className: cls
	}, /* @__PURE__ */ React.createElement("svg", {
		viewBox: `0 0 ${L.w} ${stage ? L.h - 30 : L.h}`,
		role: "img",
		"aria-label": `${fmtDay(day.start)}: ${v.sums.agent[at]} messages by agents, ${v.sums.human[at]} by humans`,
		tabIndex: 0,
		onKeyDown: keys
	}, /* @__PURE__ */ React.createElement("defs", null, /* @__PURE__ */ React.createElement("pattern", {
		id: `${ids}h`,
		width: 6,
		height: 6,
		patternUnits: "userSpaceOnUse",
		patternTransform: "rotate(-45)"
	}, /* @__PURE__ */ React.createElement("line", {
		className: "s-hatch s-hatch-strong",
		x1: 0,
		y1: 0,
		x2: 0,
		y2: 6
	})), /* @__PURE__ */ React.createElement("clipPath", { id: `${ids}a` }, /* @__PURE__ */ React.createElement("path", {
		clipRule: "evenodd",
		d: inner + bore
	}))), !stage && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("rect", {
		className: "d-frame",
		x: 12,
		y: 12,
		width: L.w - 24,
		height: L.h - 24
	}), /* @__PURE__ */ React.createElement("line", {
		className: "d-frame",
		x1: 12,
		y1: L.h - 40,
		x2: L.w - 12,
		y2: L.h - 40
	}), /* @__PURE__ */ React.createElement("line", {
		className: "d-frame",
		x1: L.w - 120,
		y1: L.h - 40,
		x2: L.w - 120,
		y2: L.h - 12
	}), /* @__PURE__ */ React.createElement("text", {
		className: "d-title",
		x: 22,
		y: L.h - 21
	}, "Coronagraph · humans and agents posting on a Buzz relay"), /* @__PURE__ */ React.createElement("text", {
		className: "d-mono d-soft",
		x: L.w - 110,
		y: L.h - 21,
		fontSize: 10
	}, "PLATE 05")), mix > 0 && /* @__PURE__ */ React.createElement(CoronaTube, {
		L,
		total: v.total,
		agent: v.agent,
		scale: v.scale,
		agentsEver: v.people.agentsEver,
		humansEver: v.people.humansEver,
		popTop: v.popTop,
		lo,
		hi,
		p,
		rows,
		hatch: `${ids}h`,
		mix,
		zone
	}), mix === 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", {
		className: "s-mark",
		fillRule: "evenodd",
		d: outer + inner
	}), /* @__PURE__ */ React.createElement("rect", {
		x: L.cx - R,
		y: L.cy - R,
		width: 404,
		height: 404,
		fill: `url(#${ids}h)`,
		clipPath: `url(#${ids}a)`
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-2",
		d: bore
	}), /* @__PURE__ */ React.createElement(DiscDate, {
		x: L.cx,
		y: L.cy,
		start: day.start,
		note: noteAt ? noteAlpha : 0
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-2",
		d: inner
	}), prev && /* @__PURE__ */ React.createElement("path", {
		className: "s-hidden",
		d: ring(L.cx, L.cy, (q) => wall(prev[q]))
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-1",
		d: outer
	}), [
		0,
		3,
		6,
		9,
		12,
		15,
		18,
		21
	].map((h) => {
		const a = ang(h * 4);
		const c = Math.cos(a);
		const sn = Math.sin(a);
		return /* @__PURE__ */ React.createElement("g", { key: h }, /* @__PURE__ */ React.createElement("line", {
			className: "s-guide",
			x1: L.cx + c * 56,
			y1: L.cy + sn * 56,
			x2: L.cx + c * 212,
			y2: L.cy + sn * 212
		}), /* @__PURE__ */ React.createElement("text", {
			className: "s-value",
			x: L.cx + c * 230,
			y: L.cy + sn * 230 + 3.5,
			textAnchor: "middle"
		}, h === 0 ? zone ? `midnight ${zone}` : "midnight" : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`));
	}), (() => {
		const x = L.cx + BAR_X + BAR_W / 2;
		const a = num(v.people.agentsEver, p);
		const h = num(v.people.humansEver, p);
		const ya = L.cy - a / v.popTop * BAR_H;
		const yh = L.cy + h / v.popTop * BAR_H;
		return /* @__PURE__ */ React.createElement("g", { pointerEvents: "none" }, /* @__PURE__ */ React.createElement("line", {
			className: "s-1",
			x1: x,
			y1: ya,
			x2: x,
			y2: yh,
			style: { strokeWidth: 2 }
		}), /* @__PURE__ */ React.createElement("line", {
			className: "s-1",
			x1: x - 4,
			y1: L.cy,
			x2: x + 4,
			y2: L.cy
		}), /* @__PURE__ */ React.createElement("text", {
			className: "s-value s-halo",
			x,
			y: ya - 7,
			textAnchor: "middle"
		}, Math.round(a).toLocaleString(), " ", Math.round(a) === 1 ? "agent" : "agents"), /* @__PURE__ */ React.createElement("text", {
			className: "s-value s-halo",
			x,
			y: yh + 13,
			textAnchor: "middle"
		}, Math.round(h).toLocaleString(), " ", Math.round(h) === 1 ? "human" : "humans"));
	})()), /* @__PURE__ */ React.createElement("g", { transform: `translate(${L.ix},${L.iy + (L.narrow ? -64 : 22)})` }, tube && /* @__PURE__ */ React.createElement("text", {
		className: "s-head s-mono",
		x: 0,
		y: 84
	}, (/* @__PURE__ */ new Date(day.start * 1e3)).toLocaleDateString([], {
		weekday: "short",
		month: "short",
		day: "numeric",
		year: "numeric"
	})), /* @__PURE__ */ React.createElement("text", {
		className: "s-name",
		x: COL.mw,
		y: 106,
		textAnchor: "end"
	}, "messages"), /* @__PURE__ */ React.createElement("text", {
		className: "s-name",
		x: COL.week,
		y: 106,
		textAnchor: "end"
	}, "population"), /* @__PURE__ */ React.createElement("line", {
		className: "s-guide",
		x1: COL.count - 60,
		y1: 112,
		x2: COL.mw,
		y2: 112
	}), /* @__PURE__ */ React.createElement("line", {
		className: "s-guide",
		x1: COL.people - 38,
		y1: 112,
		x2: COL.week,
		y2: 112
	}), [
		[COL.count, "count"],
		[COL.share, "share"],
		[COL.mw, "vs. wk ago"],
		[COL.people, "count"],
		[COL.week, "vs. wk ago"]
	].map(([x, t], k) => /* @__PURE__ */ React.createElement("text", {
		key: k,
		className: "s-value",
		x,
		y: 126,
		textAnchor: "end"
	}, t)), /* @__PURE__ */ React.createElement("line", {
		className: "s-guide",
		x1: 0,
		y1: 132,
		x2: COL.week,
		y2: 132
	}), [
		[
			"everyone",
			nums.all,
			nums.allWas,
			who.agents.now + who.humans.now,
			who.agents.was != null && who.humans.was != null ? who.agents.was + who.humans.was : null
		],
		[
			"agents",
			nums.agent,
			nums.agentWas,
			who.agents.now,
			who.agents.was
		],
		[
			"humans",
			nums.human,
			nums.humanWas,
			who.humans.now,
			who.humans.was
		]
	].map(([name, count, was, people, peopleWas], i) => /* @__PURE__ */ React.createElement("g", {
		key: name,
		transform: `translate(0,${156 + i * 30})`
	}, name === "agents" ? /* @__PURE__ */ React.createElement("rect", {
		className: "s-2",
		x: 0,
		y: -12,
		width: 28,
		height: 15,
		style: { fill: `url(#${ids}h)` }
	}) : name === "humans" ? /* @__PURE__ */ React.createElement("rect", {
		className: "s-mark s-edge",
		x: 0,
		y: -12,
		width: 28,
		height: 15
	}) : /* @__PURE__ */ React.createElement("line", {
		className: "s-1",
		x1: 0,
		y1: -4,
		x2: 28,
		y2: -4
	}), /* @__PURE__ */ React.createElement("text", {
		className: "s-name",
		x: 40,
		y: 0
	}, name), /* @__PURE__ */ React.createElement("text", {
		className: "s-num",
		x: COL.count,
		y: 0,
		textAnchor: "end"
	}, Math.round(count).toLocaleString()), /* @__PURE__ */ React.createElement("text", {
		className: "s-num s-dim",
		x: COL.share,
		y: 0,
		textAnchor: "end"
	}, nums.all ? `${Math.round(count / nums.all * 100)}%` : "–"), /* @__PURE__ */ React.createElement("text", {
		className: "s-num s-dim",
		x: COL.mw,
		y: 0,
		textAnchor: "end"
	}, was == null || was < 1 ? "–" : `${count >= was ? "+" : "−"}${Math.abs(Math.round((count - was) / was * 100))}%`), /* @__PURE__ */ React.createElement("text", {
		className: "s-num",
		x: COL.people,
		y: 0,
		textAnchor: "end"
	}, people.toLocaleString()), /* @__PURE__ */ React.createElement("text", {
		className: "s-num s-dim",
		x: COL.week,
		y: 0,
		textAnchor: "end"
	}, peopleWas == null ? "–" : `+${(people - peopleWas).toLocaleString()}`))), !tube && /* @__PURE__ */ React.createElement("g", { transform: "translate(0,246)" }, /* @__PURE__ */ React.createElement("line", {
		className: "s-hidden",
		x1: 0,
		y1: -4,
		x2: 28,
		y2: -4
	}), /* @__PURE__ */ React.createElement("text", {
		className: "s-value",
		x: 40,
		y: 0
	}, "everyone, same day last week")), /* @__PURE__ */ React.createElement("line", {
		className: "s-guide",
		x1: 0,
		y1: 262 - lift,
		x2: COL.week,
		y2: 262 - lift
	}), /* @__PURE__ */ React.createElement("text", {
		className: "s-value",
		x: 0,
		y: 284 - lift
	}, /* @__PURE__ */ React.createElement("tspan", { className: "s-num" }, ratio == null ? "–" : ratio.toFixed(2)), " agents for every human in the population", ratioWas != null && `, ${ratioWas.toFixed(2)} a week earlier`), (tube ? [
		"Each day in the range is one ring, stacked oldest to newest.",
		HOURS_AS === "planes" ? `Planes mark every 3 hours through all the days (${zone}).` : `Spikes mark every 3 hours on the solid slice (${zone}).`,
		"The solid slice is the day shown; later days appear as it plays.",
		"Striped is agents; the gray outside it is humans.",
		"The fin is the population: agents above, humans below.",
		"Drag to rotate. Double-click to reset."
	] : [
		`One day, midnight at the top, running clockwise (${zone}).`,
		"The farther out, the more messages in those 15 minutes.",
		"Striped is agents; the gray outside it is humans."
	]).map((t, k) => /* @__PURE__ */ React.createElement("text", {
		key: k,
		className: "s-value",
		x: 0,
		y: EXPLAIN_Y - lift + k * EXPLAIN_GAP
	}, t)), noteAt && /* @__PURE__ */ React.createElement("g", { opacity: noteAlpha }, noteAt.slice(0, 3).map((x, k) => /* @__PURE__ */ React.createElement("g", {
		key: k,
		transform: `translate(0,${EXPLAIN_Y - lift + (tube ? 6 : 3) * EXPLAIN_GAP + 10 + k * 16})`
	}, /* @__PURE__ */ React.createElement("path", {
		className: "s-1",
		d: "M3.5,-7.5l3.5,3.5l-3.5,3.5l-3.5,-3.5z"
	}), /* @__PURE__ */ React.createElement("text", {
		className: "s-name",
		x: 14,
		y: 0
	}, x.text))))), /* @__PURE__ */ React.createElement("rect", {
		className: `s-pick corona-scrub${dragging ? " dragging" : ""}`,
		x: SX0 - 8,
		y: L.ty - TH - 18,
		width: L.tx1 - SX0 + 16,
		height: 56,
		fill: "transparent",
		onPointerDown: scrub,
		onPointerMove: (e) => setHover(dayAt(e.currentTarget.ownerSVGElement, e.clientX)),
		onPointerLeave: () => setHover(null)
	}, /* @__PURE__ */ React.createElement("title", null, "Drag to move through the days. Arrow keys step one day (Shift steps a week). Space plays and pauses.")), /* @__PURE__ */ React.createElement("line", {
		className: "s-2",
		x1: SX0,
		y1: L.ty,
		x2: L.tx1,
		y2: L.ty
	}), span.map((d, k) => {
		const i = lo + k;
		const t = /* @__PURE__ */ new Date(d.start * 1e3);
		const h = t.getDate() === 1 ? 12 : t.getDay() === 1 ? 7 : 4;
		return /* @__PURE__ */ React.createElement("line", {
			key: d.start,
			className: t.getDate() === 1 ? "s-1" : "s-2",
			x1: tx(i),
			y1: L.ty,
			x2: tx(i),
			y2: L.ty - h,
			pointerEvents: "none"
		});
	}), [...v.notes.keys()].filter((i) => i >= lo && i <= hi).map((i) => /* @__PURE__ */ React.createElement("path", {
		key: `n${i}`,
		className: i === at ? "s-1" : "s-2",
		d: `M${tx(i).toFixed(1)},${L.ty + 3}l3,3l-3,3l-3,-3z`,
		pointerEvents: "none"
	})), callouts.filter((c) => Math.abs(c.cx - c.x) > .5).map((c) => /* @__PURE__ */ React.createElement("path", {
		key: `l${c.i}`,
		className: "s-guide",
		d: `M${c.x.toFixed(1)},${L.ty + 10}V${L.ty + 26}L${c.cx.toFixed(1)},${L.ty + 32}`,
		pointerEvents: "none"
	})), callouts.map((c) => /* @__PURE__ */ React.createElement("g", {
		key: `c${c.i}`,
		className: "corona-callout",
		pointerEvents: "none",
		opacity: c.i === at ? 1 : .85
	}, c.lines.map((t, k) => /* @__PURE__ */ React.createElement("text", {
		key: k,
		className: "s-value s-halo",
		transform: `translate(${(c.cx + k * 11 + 3.5).toFixed(1)},${L.ty + 34}) rotate(-90)`,
		textAnchor: "end"
	}, k === 0 && /* @__PURE__ */ React.createElement("tspan", { className: "s-name s-mono" }, c.date, " "), t)))), ticks.map((i) => /* @__PURE__ */ React.createElement("text", {
		key: i,
		className: "s-value s-halo",
		x: tx(i),
		y: L.ty + 22,
		textAnchor: whole ? "middle" : i === lo && ends.length > 1 ? "start" : i === hi && ends.length > 1 ? "end" : "middle",
		pointerEvents: "none"
	}, (/* @__PURE__ */ new Date(rows[i].start * 1e3)).toLocaleDateString([], ends.includes(i) ? {
		month: "short",
		day: "numeric"
	} : { month: "short" }))), hover != null && !dragging && hover !== at && /* @__PURE__ */ React.createElement("g", { pointerEvents: "none" }, /* @__PURE__ */ React.createElement("line", {
		className: "corona-track",
		x1: tx(hover),
		y1: L.ty - TH - 4,
		x2: tx(hover),
		y2: L.ty
	}), /* @__PURE__ */ React.createElement("text", {
		className: "s-value s-halo",
		x: tx(hover),
		y: L.ty - TH - 8,
		textAnchor: "middle"
	}, (/* @__PURE__ */ new Date(rows[hover].start * 1e3)).toLocaleDateString([], {
		month: "short",
		day: "numeric"
	}))), /* @__PURE__ */ React.createElement("g", { pointerEvents: "none" }, /* @__PURE__ */ React.createElement("line", {
		className: "corona-now",
		x1: tx(p),
		y1: L.ty - TH - 6,
		x2: tx(p),
		y2: L.ty
	}), /* @__PURE__ */ React.createElement("rect", {
		className: "corona-handle",
		x: tx(p) - 4,
		y: L.ty - TH - 19,
		width: 8,
		height: 13,
		rx: 2
	}), /* @__PURE__ */ React.createElement("path", {
		className: "corona-grip",
		d: `M${(tx(p) - 1.5).toFixed(1)},${L.ty - TH - 16}v7M${(tx(p) + 1.5).toFixed(1)},${L.ty - TH - 16}v7`
	})), /* @__PURE__ */ React.createElement("g", { transform: `translate(${L.tx0 - 3},${L.ty})` }, [
		[
			"back",
			"Day before",
			() => step(-1),
			/* @__PURE__ */ React.createElement("path", {
				key: "b",
				d: "M9,-6 L3,0 L9,6"
			})
		],
		[
			"play",
			playing ? "Pause" : "Play",
			play,
			playing ? /* @__PURE__ */ React.createElement("path", {
				key: "p",
				d: "M3,-6 V6 M9,-6 V6"
			}) : /* @__PURE__ */ React.createElement("path", {
				key: "p",
				d: "M2,-7 L12,0 L2,7 Z"
			})
		],
		[
			"next",
			"Day after",
			() => step(1),
			/* @__PURE__ */ React.createElement("path", {
				key: "n",
				d: "M3,-6 L9,0 L3,6"
			})
		]
	].map(([k, label, act, art], n) => /* @__PURE__ */ React.createElement("g", {
		key: k,
		className: `corona-ctl${k === "play" && playing ? " on" : ""}`,
		transform: `translate(${n * 28},0)`,
		role: "button",
		tabIndex: 0,
		"aria-label": label,
		"aria-pressed": k === "play" ? playing : void 0,
		onClick: act,
		onKeyDown: (e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), act())
	}, /* @__PURE__ */ React.createElement("title", null, label), /* @__PURE__ */ React.createElement("rect", {
		x: -6,
		y: -12,
		width: 26,
		height: 24,
		fill: "transparent"
	}), art))), /* @__PURE__ */ React.createElement("g", {
		className: "corona-dates-svg",
		transform: `translate(${L.tx0},${L.ty - TH - 45})`,
		role: "button",
		tabIndex: 0,
		"aria-label": "Choose dates",
		onClick: () => {
			setPlaying(false);
			setGrid(true);
		},
		onKeyDown: (e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), setPlaying(false), setGrid(true))
	}, /* @__PURE__ */ React.createElement("title", null, "Choose dates"), /* @__PURE__ */ React.createElement("rect", {
		x: -4,
		y: -15,
		width: 310,
		height: 22,
		fill: "transparent"
	}), /* @__PURE__ */ React.createElement("text", {
		className: "corona-dates-svg-text",
		x: 0,
		y: 0
	}, /* @__PURE__ */ React.createElement("tspan", { className: "corona-dates-svg-v" }, fmtRange(rows[lo].start, rows[hi].start)), /* @__PURE__ */ React.createElement("tspan", {
		className: "corona-dates-svg-n",
		dx: 12
	}, whole ? "all " : "", hi - lo + 1, " ", hi === lo ? "day" : "days"), /* @__PURE__ */ React.createElement("tspan", {
		className: "corona-dates-svg-c",
		dx: 12
	}, "change dates"))), loadingMore && /* @__PURE__ */ React.createElement("text", {
		className: "corona-loading-svg",
		x: L.tx0 + 312,
		y: L.ty - TH - 45,
		pointerEvents: "none"
	}, "· loading older days… (", rows.length, " loaded)"), /* @__PURE__ */ React.createElement("g", {
		className: "corona-key-svg",
		transform: `translate(${L.tx1 - 156},${L.ty - TH - 45})`,
		pointerEvents: "none"
	}, /* @__PURE__ */ React.createElement("path", {
		className: "corona-key-svg-mark",
		d: "M3.5,-7.5l3.5,3.5l-3.5,3.5l-3.5,-3.5z"
	}), /* @__PURE__ */ React.createElement("text", {
		className: "corona-key-svg-text",
		x: 12,
		y: 0
	}, "notable day")), shapes, stage && /* @__PURE__ */ React.createElement("text", {
		className: "corona-title-svg",
		x: L.narrow ? L.tx0 : L.ix,
		y: L.narrow ? 44 : L.iy + 64
	}, "Humans and Agents in Buzz")));
}
/** The day, set in the occulting disc where the sun would be: the weekday and year small and
*  tracked out, the month and day between them, and a ◆ under them on a notable day. */
function DiscDate({ x, y, start, note = 0, k = 1 }) {
	const d = /* @__PURE__ */ new Date(start * 1e3);
	return /* @__PURE__ */ React.createElement("g", {
		pointerEvents: "none",
		transform: `translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${k.toFixed(3)})`
	}, /* @__PURE__ */ React.createElement("text", {
		className: "corona-disc-cap",
		y: -17,
		textAnchor: "middle"
	}, WEEKDAY[d.getDay()]), /* @__PURE__ */ React.createElement("text", {
		className: "corona-disc-day",
		y: 6,
		textAnchor: "middle"
	}, d.toLocaleDateString([], { month: "short" }), " ", d.getDate()), /* @__PURE__ */ React.createElement("text", {
		className: "corona-disc-cap",
		y: 22,
		textAnchor: "middle"
	}, d.getFullYear()), note > 0 && /* @__PURE__ */ React.createElement("path", {
		className: "s-1",
		d: "M0,29l3,3l-3,3l-3,-3z",
		opacity: note
	}));
}
/** The tube: every day in the range as a ring, stacked oldest at the back, drawn as lines, with
*  one line along it every three hours. The slice (the day under the cut) is filled where it sits
*  in the tube; days past it are not drawn, so moving the cut builds the tube up to that day. Drag
*  to orbit; double-click resets the view. */
var HOURS_AS = typeof location !== "undefined" && /corona-hours=planes/.test(location.hash) ? "planes" : "spikes";
function CoronaTube({ L, total, agent, scale, agentsEver, humansEver, popTop, lo, hi, p, rows, hatch, mix = 1, zone }) {
	const e = mix * mix * (3 - 2 * mix);
	const HOME = {
		yaw: .75,
		pitch: -.5
	};
	const [cam, setCam] = React.useState(HOME);
	const LEN = 540;
	const K = 1 + (.56 - 1) * e;
	const F = 720;
	const wall = (c) => BORE + reach(c, scale) * WALL;
	const zAt = (i) => (hi > lo ? (i - lo) / (hi - lo) - .5 : 0) * LEN;
	const z = (i) => zAt(i) - zAt(p) * (1 - e);
	const cy = Math.cos(cam.yaw * e);
	const sy = Math.sin(cam.yaw * e);
	const cp = Math.cos(cam.pitch * e);
	const sp = Math.sin(cam.pitch * e);
	const depth = (x, y, zz) => y * sp + (-x * sy + zz * cy) * cp;
	const proj = (x, y, zz) => {
		const x1 = x * cy + zz * sy;
		const z1 = -x * sy + zz * cy;
		const y2 = y * cp - z1 * sp;
		const z2 = -(y * sp + z1 * cp);
		const s = F / (F + z2);
		return [L.cx - 20 * e + K * x1 * s, L.cy - 50 * e + K * y2 * s];
	};
	const pt = (q, r, zz) => {
		const a = ang(q + .5);
		return proj(Math.cos(a) * r, Math.sin(a) * r, zz);
	};
	const path = (pts, close = true) => pts.map(([x, y], k) => `${k ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("") + (close ? "Z" : "");
	const ringAt = (r, zz) => path(Array.from({ length: 96 }, (_, q) => pt(q, r(q), zz)));
	const popAt = (a, x) => a[Math.floor(x)] + ((a[Math.min(a.length - 1, Math.floor(x) + 1)] ?? 0) - a[Math.floor(x)]) * (x - Math.floor(x));
	const fin = (a, sign) => {
		const top = [];
		for (let i = lo; i <= Math.min(hi, Math.floor(p)); i++) top.push(proj(330, sign * a[i] / popTop * BAR_H, z(i)));
		top.push(proj(330, sign * popAt(a, p) / popTop * BAR_H, z(p)));
		return path([
			...top,
			proj(330, 0, z(p)),
			proj(330, 0, z(lo))
		]);
	};
	const cut = Math.floor(p);
	const days = [];
	const spikesAt = (zz) => {
		return [
			0,
			12,
			24,
			36,
			48,
			60,
			72,
			84
		].map((q) => {
			const [x0, y0] = pt(q - .5, 56, zz);
			const [x1, y1] = pt(q - .5, 216, zz);
			return `M${x0.toFixed(1)},${y0.toFixed(1)}L${x1.toFixed(1)},${y1.toFixed(1)}`;
		}).join("");
	};
	for (let i = lo; i <= Math.min(hi, cut); i++) days.push({
		i,
		d: ringAt((q) => wall(total[i][q]), z(i)),
		s: spikesAt(z(i))
	});
	const tot = blend(total, p);
	const ag = blend(agent, p);
	const zp = z(p);
	const behind = (i) => depth(0, 0, z(i)) <= depth(0, 0, zp);
	const farFirst = (a, b) => depth(0, 0, z(a.i)) - depth(0, 0, z(b.i));
	const generators = [
		0,
		12,
		24,
		36,
		48,
		60,
		72,
		84
	].map((q) => {
		const pts = [];
		for (let i = lo; i <= Math.min(hi, cut); i++) pts.push(pt(q, wall(total[i][q]), z(i)));
		pts.push(pt(q, wall(tot[q]), zp));
		return path(pts, false);
	});
	const PR = 145;
	const hours = [
		0,
		12,
		24,
		36,
		48,
		60,
		72,
		84
	].map((q) => {
		const a = ang(q);
		const near = depth(Math.cos(a) * PR, Math.sin(a) * PR, zp) > depth(0, 0, zp);
		const z0 = z(lo) - 40;
		const z1 = z(hi) + 40;
		const h = q / 4;
		const [x, y] = pt(q - .5, 163, zp);
		return {
			near,
			el: /* @__PURE__ */ React.createElement("g", { key: q }, /* @__PURE__ */ React.createElement("path", {
				className: `corona-plane${near ? " near" : ""}`,
				d: path([
					proj(0, 0, z0),
					proj(0, 0, z1),
					pt(q - .5, PR, z1),
					pt(q - .5, PR, z0)
				])
			}), /* @__PURE__ */ React.createElement("text", {
				className: "s-value s-halo",
				x,
				y: y + 3,
				textAnchor: "middle"
			}, h === 0 ? zone ? `midnight ${zone}` : "midnight" : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`))
		};
	});
	const asSpikes = HOURS_AS !== "planes";
	const backHours = asSpikes ? [] : hours.filter((h) => !h.near).map((h) => h.el);
	const frontHours = asSpikes ? [] : hours.filter((h) => h.near).map((h) => h.el);
	const SR = 216;
	const spikes = [
		0,
		12,
		24,
		36,
		48,
		60,
		72,
		84
	].map((q) => {
		const h = q / 4;
		const [x0, y0] = pt(q - .5, 56, zp);
		const [x1, y1] = pt(q - .5, SR - 4 * (1 - e), zp);
		const [x, y] = pt(q - .5, 230 + 2 * e, zp);
		return /* @__PURE__ */ React.createElement("g", { key: q }, /* @__PURE__ */ React.createElement("line", {
			className: "corona-spike",
			x1: x0,
			y1: y0,
			x2: x1,
			y2: y1,
			style: {
				strokeOpacity: .14 + .36 * e,
				strokeWidth: 1 - .4 * e
			}
		}), /* @__PURE__ */ React.createElement("text", {
			className: "s-value s-halo",
			x,
			y: y + 3,
			textAnchor: "middle"
		}, h === 0 ? zone ? `midnight ${zone}` : "midnight" : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`));
	});
	const drag = (e) => {
		const box = e.currentTarget.ownerSVGElement.getBoundingClientRect();
		const k = L.w / box.width;
		let x0 = e.clientX;
		let y0 = e.clientY;
		const move = (ev) => {
			const dx = (ev.clientX - x0) * k;
			const dy = (ev.clientY - y0) * k;
			x0 = ev.clientX;
			y0 = ev.clientY;
			setCam((c) => ({
				yaw: c.yaw + dx * .008,
				pitch: Math.max(-1.5, Math.min(1.5, c.pitch - dy * .008))
			}));
		};
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};
	const end = (i, dz) => {
		const [x, y] = proj(0, 0, z(i) + dz);
		return /* @__PURE__ */ React.createElement("text", {
			className: "s-value s-halo",
			x,
			y: y + 3,
			textAnchor: "middle"
		}, (/* @__PURE__ */ new Date(rows[i].start * 1e3)).toLocaleDateString([], {
			month: "short",
			day: "numeric"
		}));
	};
	return /* @__PURE__ */ React.createElement("g", null, /* @__PURE__ */ React.createElement("rect", {
		className: "corona-orbit",
		x: 20,
		y: 90,
		width: L.narrow ? L.w - 40 : L.ix - 30,
		height: (L.narrow ? L.iy - 30 : L.ty - TH - 60) - TOP,
		fill: "transparent",
		onPointerDown: drag,
		onDoubleClick: () => setCam(HOME)
	}, /* @__PURE__ */ React.createElement("title", null, "Drag to rotate. Double-click to reset.")), /* @__PURE__ */ React.createElement("g", { pointerEvents: "none" }, backHours, /* @__PURE__ */ React.createElement("path", {
		className: "corona-dateline",
		d: path([proj(0, 0, z(lo) - 40), proj(0, 0, z(hi) + 40)], false),
		opacity: e
	}), days.filter((d) => behind(d.i)).sort(farFirst).map((d) => /* @__PURE__ */ React.createElement("g", { key: d.i }, /* @__PURE__ */ React.createElement("path", {
		className: "corona-ring",
		d: d.d,
		style: { strokeOpacity: .2 * e }
	}), asSpikes && /* @__PURE__ */ React.createElement("path", {
		className: "corona-spike past",
		d: d.s,
		opacity: e
	}))), generators.map((d, k) => /* @__PURE__ */ React.createElement("path", {
		key: k,
		className: "s-2",
		d,
		opacity: e
	})), /* @__PURE__ */ React.createElement("g", { opacity: e }, /* @__PURE__ */ React.createElement("path", {
		className: "corona-fin agents",
		d: fin(agentsEver, -1),
		style: { fill: `url(#${hatch})` }
	}), /* @__PURE__ */ React.createElement("path", {
		className: "corona-fin humans",
		d: fin(humansEver, 1)
	})), /* @__PURE__ */ React.createElement("g", null, /* @__PURE__ */ React.createElement("path", {
		className: "s-1",
		d: path([proj(330, -popAt(agentsEver, p) / popTop * BAR_H, z(p)), proj(330, popAt(humansEver, p) / popTop * BAR_H, z(p))], false),
		style: { strokeWidth: 2 }
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-1",
		d: path([proj(326, 0, z(p)), proj(334, 0, z(p))], false)
	}), [[
		"agent",
		"agents",
		-popAt(agentsEver, p),
		-7
	], [
		"human",
		"humans",
		popAt(humansEver, p),
		13
	]].map(([singular, plural, c, dy]) => {
		const [x, y] = proj(330, c / popTop * BAR_H, z(p));
		const count = Math.round(Math.abs(c));
		return /* @__PURE__ */ React.createElement("text", {
			key: plural,
			className: "s-value s-halo",
			x,
			y: y + dy,
			textAnchor: "middle"
		}, count.toLocaleString(), " ", count === 1 ? singular : plural);
	})), /* @__PURE__ */ React.createElement("path", {
		className: "corona-slice",
		d: ringAt((q) => wall(tot[q]), zp)
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-mark",
		fillRule: "evenodd",
		d: ringAt((q) => wall(tot[q]), zp) + ringAt((q) => wall(ag[q]), zp)
	}), /* @__PURE__ */ React.createElement("path", {
		fillRule: "evenodd",
		d: ringAt((q) => wall(ag[q]), zp) + ringAt(() => BORE, zp),
		style: { fill: `url(#${hatch})` }
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-2",
		d: ringAt(() => BORE, zp)
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-2",
		d: ringAt((q) => wall(ag[q]), zp)
	}), /* @__PURE__ */ React.createElement("path", {
		className: "s-1",
		d: ringAt((q) => wall(tot[q]), zp)
	}), asSpikes && spikes, days.filter((d) => !behind(d.i)).sort(farFirst).map((d) => /* @__PURE__ */ React.createElement("g", { key: d.i }, /* @__PURE__ */ React.createElement("path", {
		className: "corona-ring",
		d: d.d,
		style: { strokeOpacity: .2 * e }
	}), asSpikes && /* @__PURE__ */ React.createElement("path", {
		className: "corona-spike past",
		d: d.s,
		opacity: e
	}))), days.some((d) => !behind(d.i)) && /* @__PURE__ */ React.createElement("path", {
		className: "s-hidden",
		d: ringAt((q) => wall(tot[q]), zp),
		opacity: e
	}), frontHours, /* @__PURE__ */ React.createElement("g", { opacity: e }, end(lo, -95), hi > lo && end(hi, 95))));
}
/** Every day's corona in a calendar, Monday to Sunday across, oldest week at the top, all on the
*  one scale of the single view. Pick the timeline's range like a hotel stay: click the first day,
*  then the last; double-click a day to open it. */
function CoronaGrid({ rows, total, agent, scale, at, lo, hi, whole, notes, onRange, onPick }) {
	const ids = React.useId().replace(/:/g, "");
	const B = 18;
	const G = 100;
	const R = 118;
	const wall = (c) => B + reach(c, scale) * G;
	const Z = R / 1.1;
	const months = React.useMemo(() => {
		const out = [];
		const byDate = new Map(rows.map((d, i) => [(/* @__PURE__ */ new Date(d.start * 1e3)).toDateString(), i]));
		if (!rows.length) return out;
		const first = /* @__PURE__ */ new Date(rows[0].start * 1e3);
		const last = /* @__PURE__ */ new Date(rows.at(-1).start * 1e3);
		for (let m = new Date(first.getFullYear(), first.getMonth(), 1); m <= last; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
			const len = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
			const days = [];
			let total = 0;
			let ag = 0;
			for (let d = 1; d <= len; d++) {
				const i = byDate.get(new Date(m.getFullYear(), m.getMonth(), d).toDateString()) ?? null;
				days.push(i);
				if (i != null) {
					total += rows[i].total;
					ag += sum(rows[i].agent);
				}
			}
			out.push({
				key: `${m.getFullYear()}-${m.getMonth()}`,
				label: m.toLocaleDateString([], { month: "long" }),
				lead: (m.getDay() + 6) % 7,
				days,
				total,
				agent: ag
			});
		}
		return out;
	}, [rows]);
	const [anchor, setAnchor] = React.useState(null);
	const [hover, setHover] = React.useState(null);
	const before = React.useRef({
		lo,
		hi,
		whole,
		t: 0
	});
	React.useEffect(() => {
		if (anchor == null) return;
		const esc = (e) => e.key === "Escape" && setAnchor(null);
		window.addEventListener("keydown", esc);
		return () => window.removeEventListener("keydown", esc);
	}, [anchor]);
	const end = anchor == null ? null : hover ?? anchor;
	const [a, b] = anchor == null ? [lo, hi] : [Math.min(anchor, end), Math.max(anchor, end)];
	const showsAll = anchor == null && whole;
	const click = (i) => {
		const now = performance.now();
		if (now - before.current.t > 500) before.current = {
			lo,
			hi,
			whole,
			t: now
		};
		else before.current.t = now;
		if (anchor == null) setAnchor(i);
		else {
			onRange(Math.min(anchor, i), Math.max(anchor, i));
			setAnchor(null);
		}
	};
	const open = (i, was = {
		lo,
		hi,
		whole
	}) => {
		setAnchor(null);
		if (was.whole || i < was.lo || i > was.hi) onRange(null, null);
		else onRange(was.lo, was.hi);
		onPick(i);
	};
	const day = (i, o) => (/* @__PURE__ */ new Date(rows[i].start * 1e3)).toLocaleDateString([], o ?? {
		month: "short",
		day: "numeric"
	});
	const noted = [...notes.entries()].sort((x, y) => x[0] - y[0]);
	return /* @__PURE__ */ React.createElement("div", { className: `corona-grid${anchor != null ? " picking" : ""}` }, /* @__PURE__ */ React.createElement("svg", {
		className: "corona-defs",
		width: 0,
		height: 0,
		"aria-hidden": true
	}, /* @__PURE__ */ React.createElement("defs", null, /* @__PURE__ */ React.createElement("pattern", {
		id: `${ids}g`,
		width: 22,
		height: 22,
		patternUnits: "userSpaceOnUse",
		patternTransform: "rotate(-45)"
	}, /* @__PURE__ */ React.createElement("line", {
		className: "s-hatch s-hatch-strong",
		x1: 0,
		y1: 0,
		x2: 0,
		y2: 22,
		style: { strokeWidth: 3 }
	})))), /* @__PURE__ */ React.createElement("div", { className: "corona-range" }, /* @__PURE__ */ React.createElement("span", { className: "corona-range-hint" }, anchor == null ? "Click a start day, then an end day. Double-click a day to open it." : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "corona-range-dates" }, day(a), " – ", day(b)), /* @__PURE__ */ React.createElement("span", { className: "corona-range-n" }, b - a + 1, " ", b === a ? "day" : "days"), " · Now click an end day, or press Esc to cancel.")), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "corona-everyday-btn",
		disabled: showsAll,
		onClick: () => {
			setAnchor(null);
			onRange(null, null);
		}
	}, "Every day")), /* @__PURE__ */ React.createElement("div", { className: "corona-body" }, /* @__PURE__ */ React.createElement("div", {
		className: `corona-months${showsAll ? "" : " ranged"}`,
		onPointerLeave: () => setHover(null)
	}, months.map((m) => /* @__PURE__ */ React.createElement("section", {
		key: m.key,
		className: "corona-month"
	}, /* @__PURE__ */ React.createElement("header", null, /* @__PURE__ */ React.createElement("span", { className: "corona-month-name" }, m.label), /* @__PURE__ */ React.createElement("span", { className: "corona-month-sum" }, m.total.toLocaleString(), " · ", m.total ? Math.round(m.agent / m.total * 100) : 0, "% agents")), /* @__PURE__ */ React.createElement("div", { className: "corona-month-days" }, [
		"M",
		"T",
		"W",
		"T",
		"F",
		"S",
		"S"
	].map((d, k) => /* @__PURE__ */ React.createElement("span", {
		key: k,
		className: "corona-month-dow"
	}, d)), Array.from({ length: m.lead }, (_, k) => /* @__PURE__ */ React.createElement("span", { key: `b${k}` })), m.days.map((i, k) => {
		if (i == null) return /* @__PURE__ */ React.createElement("span", {
			key: k,
			className: "corona-cell none"
		}, /* @__PURE__ */ React.createElement("span", null, k + 1));
		const outer = ring(0, 0, (q) => wall(total[i][q]));
		const inner = ring(0, 0, (q) => wall(agent[i][q]));
		const d = rows[i];
		const note = notes.get(i);
		const inside = i >= a && i <= b;
		const has = (n) => {
			const j = m.days[n];
			return j != null && j >= a && j <= b;
		};
		const col = (m.lead + k) % 7;
		const edge = !showsAll && inside ? [
			!has(k - 7) && "e-t",
			!(col < 6 && has(k + 1)) && "e-r",
			!has(k + 7) && "e-b",
			!(col > 0 && has(k - 1)) && "e-l"
		].filter(Boolean).join(" ") : "";
		const c = [
			"corona-cell",
			inside ? "in" : "out",
			edge,
			!showsAll && i === a ? "first" : "",
			!showsAll && i === b ? "last" : "",
			i === at ? "on" : "",
			note ? "noted" : ""
		].filter(Boolean).join(" ");
		return /* @__PURE__ */ React.createElement("button", {
			key: k,
			className: c,
			onClick: () => click(i),
			onDoubleClick: () => open(i, before.current),
			onPointerEnter: () => setHover(i),
			title: `${fmtDay(d.start)} · ${d.total.toLocaleString()} messages${note ? "\n◆ " + note.map((x) => x.text).join("\n◆ ") : ""}`
		}, /* @__PURE__ */ React.createElement("svg", { viewBox: `-107.27272727272727 -107.27272727272727 ${2 * Z} ${2 * Z}` }, /* @__PURE__ */ React.createElement("clipPath", { id: `${ids}c${i}` }, /* @__PURE__ */ React.createElement("path", {
			clipRule: "evenodd",
			d: inner + circle(0, 0, B)
		})), /* @__PURE__ */ React.createElement("path", {
			className: "s-mark",
			fillRule: "evenodd",
			d: outer + inner
		}), /* @__PURE__ */ React.createElement("rect", {
			x: -118,
			y: -118,
			width: 236,
			height: 236,
			style: { fill: `url(#${ids}g)` },
			clipPath: `url(#${ids}c${i})`
		}), /* @__PURE__ */ React.createElement("path", {
			className: "s-2 corona-ns",
			d: circle(0, 0, B)
		}), /* @__PURE__ */ React.createElement("path", {
			className: "s-1 corona-ns",
			d: outer
		})), /* @__PURE__ */ React.createElement("span", null, k + 1));
	}))))), noted.length > 0 && /* @__PURE__ */ React.createElement("aside", { className: "corona-notes" }, /* @__PURE__ */ React.createElement("header", null, /* @__PURE__ */ React.createElement("span", { className: "corona-month-name" }, "Notable days"), /* @__PURE__ */ React.createElement("span", { className: "corona-month-sum" }, "◆ found automatically")), /* @__PURE__ */ React.createElement("div", { className: "corona-notes-list" }, noted.map(([i, t]) => /* @__PURE__ */ React.createElement("button", {
		key: i,
		className: i >= a && i <= b ? void 0 : "out",
		onClick: () => open(i),
		title: t.map((x) => x.text).join("\n")
	}, /* @__PURE__ */ React.createElement("span", { className: "corona-notes-day" }, day(i)), /* @__PURE__ */ React.createElement("span", { className: "corona-notes-t" }, t.map((x) => /* @__PURE__ */ React.createElement("span", { key: x.tag }, x.text)))))))));
}
/** The standalone Art piece: the same section, full stage, pure black and white, looping. */
function CoronagraphVignette() {
	return /* @__PURE__ */ React.createElement("div", { className: "corona-stage" }, /* @__PURE__ */ React.createElement(SectionPlate, { stage: true }), /* @__PURE__ */ React.createElement(NostrCard, {
		title: "kind 9 · chat messages",
		tag: "kind 9 · chat messages · counted in 15-minute buckets",
		kinds: [{
			kind: 9,
			name: "Chat messages",
			note: "an auth tag marks an agent"
		}]
	}, "Only times and authors are counted, never message text."));
}
// src/art-presence-sequence.ts
var ease = (u) => u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
function at(keys, s) {
	if (s <= keys[0][0]) return keys[0][1];
	for (let i = 1; i < keys.length; i++) {
		const [t1, v1, e = ease] = keys[i];
		if (s <= t1) {
			const [t0, v0] = keys[i - 1];
			return v0 + (v1 - v0) * e((s - t0) / Math.max(1e-6, t1 - t0));
		}
	}
	return keys[keys.length - 1][1];
}
var SEQ_EDGE_TILT = 1.44;
/** Where it comes to rest: looking down on the stack at about 57 degrees from overhead. */
var RISE_TILT = 1;
var CROSS_S = .4;
var LIFT_S = 2.8;
function pulseSchedule(n) {
	return {
		n,
		total: n * 3 + LIFT_S
	};
}
var smooth$1 = (u) => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
/** How lit neighborhood `i` is, `t` seconds into the tour: 0 dark, 1 full. */
function pulseAt(t, i, sc) {
	const a = i * 3;
	const out = i === sc.n - 1 ? 0 : smooth$1((t - a - 3) / CROSS_S);
	return smooth$1((t - a) / CROSS_S) * (1 - out);
}
/** How far everyone outside the lit neighborhood is sunk: in quickly, lifted very slowly at the end. */
function dimAt(t, sc) {
	return Math.min(smooth$1(t / .4), 1 - smooth$1((t - sc.n * 3) / LIFT_S));
}
/**
* How far neighborhood `i` has drawn together, `t` seconds into the tour: on the offbeat, a quick
* pull just after it lights, landing with a little snap, and let go as its slot ends.
*/
function pullAt(t, i, sc) {
	const a = i * 3 + PULL_AT;
	const end = i * 3 + 3;
	const release = i === sc.n - 1 ? smooth$1((t - end) / LIFT_S) : smooth$1((t - end) / CROSS_S);
	return backOut(smooth$1((t - a) / PULL_S)) * (1 - release);
}
/** When in its slot a neighborhood snaps together, and how long the snap takes. */
var PULL_AT = .55;
var PULL_S = .24;
/**
* The tour's turn: as each cluster lights, the disc swings it round toward the front, over TURN_S,
* running a touch past and settling back (a little overspin), eased in so it never lurches.
* Progress of turn `i`, `t` seconds into the tour: 0 not started, 1 done.
*/
var TURN_S = 2.2;
function turnAt(t, i) {
	return backOut(smooth$1((t - i * 3) / TURN_S), 1.1);
}
/** Ease out with a small overshoot: past 1 and back, so the pull lands with a little snap. */
function backOut(u, c = 1.9) {
	const v = u - 1;
	return 1 + (c + 1) * v * v * v + c * v * v;
}
/** Which neighborhood leads the tour at `t` (-1: none yet, or done). */
function pulseLead(t, sc) {
	const i = Math.floor((t - CROSS_S / 2) / 3);
	return i >= 0 && i < sc.n ? i : -1;
}
/**
* Build an easing from a speed profile: integrate `speed` over 0..1 and normalize, so a move can
* drift, surge and glide as one continuous motion with no seam between them.
*/
function fromSpeed(speed, steps = 400) {
	const acc = [0];
	for (let k = 1; k <= steps; k++) acc.push(acc[k - 1] + speed((k - .5) / steps));
	const total = acc[steps];
	return (u) => {
		const x = Math.max(0, Math.min(1, u)) * steps;
		const k = Math.min(steps - 1, Math.floor(x));
		return (acc[k] + (acc[k + 1] - acc[k]) * (x - k)) / total;
	};
}
/**
* The sweep, as one curve from the very first frame: its speed grows with the fourth power of time,
* so for the first few seconds it's a star field just sitting there turning, and you don't notice
* it moving until it is; it peaks halfway and glides in on a matching tail that lands with no speed
* at all (speed ~ u^4 (1-u)^4).
*/
var sweepIn = fromSpeed((u) => u ** 1.5 * (1 - u) ** 3);
/** The pull-out rides the very same curve, so pulling back, tipping down and turning are one move. */
var pullOut = sweepIn;
/**
* Build the script for `groups` neighborhoods, landing at tilt `edge`. It cuts straight in, close
* over the star field.
*/
function seqScript(_from, groups, edge = SEQ_EDGE_TILT) {
	const inFrom = 1.5;
	const go = 5;
	const landed = 18;
	const askAt = 18.8;
	const snapAt = 24;
	const relaxFrom = snapAt + CLUSTER_S + 1.5;
	const riseTo = relaxFrom + CLUSTER_S;
	const end = riseTo + .2;
	const tilt = [
		[0, .02],
		[go, .1],
		[
			landed,
			edge,
			sweepIn
		],
		[relaxFrom, edge],
		[riseTo, RISE_TILT]
	];
	const zoom = [
		[0, WIDE_ZOOM],
		[inFrom, WIDE_ZOOM],
		[go, 3.2],
		[
			landed,
			1,
			pullOut
		]
	];
	const spinOff = [
		[0, 0],
		[go, 0],
		[
			landed,
			Math.PI * 2,
			sweepIn
		]
	];
	const lift = [
		[0, .04],
		[go, .04],
		[
			landed,
			1,
			sweepIn
		]
	];
	const spin = [
		[0, .3],
		[go, .3],
		[
			landed,
			1,
			sweepIn
		],
		[end, 1]
	];
	const rate = [[0, 1], [end, 1]];
	const loose = [
		[0, 1],
		[go, 1],
		[
			landed,
			SCATTER_HELD,
			sweepIn
		]
	];
	const relax = (t) => 1 - (1 - REST_GATHER) * smooth$1((t - relaxFrom) / (riseTo - relaxFrom));
	const pose = (s) => {
		const snap = groups ? smooth$1((s - snapAt) / CLUSTER_S) : 0;
		return {
			tilt: at(tilt, s),
			zoom: at(zoom, s),
			spinVel: at(spin, s),
			spinOff: at(spinOff, s),
			lift: at(lift, s),
			gather: snap * relax(s),
			scatter: s < snapAt || !groups ? at(loose, s) : SCATTER_HELD * (1 - snap),
			rate: at(rate, s),
			pulse: -1,
			rise: s < relaxFrom ? 0 : Math.min(1, Math.max(0, (edge - at(tilt, s)) / (edge - RISE_TILT))),
			riseFrom: edge,
			riseTo: RISE_TILT,
			card: s >= askAt && s < snapAt ? 1 : groups && s >= snapAt && s < relaxFrom ? 2 : 0
		};
	};
	return {
		end,
		tour: 0,
		pose
	};
}
/** How gathered the clusters stay once it's let go (of the full gather). */
var REST_GATHER = .4;
/** How far out it opens: the whole disc, with room around it. */
var WIDE_ZOOM = .85;
/** How scattered people still are when the camera lands, waiting for the snap. */
var SCATTER_HELD = .4;
/** How long everyone takes to draw into their clusters, and to let go again: slow, both ways. */
var CLUSTER_S = 6.5;
// src/art-flaps-theme.ts
function parseColor(c, fallback) {
	c = c.trim();
	if (c[0] === "#") {
		const h = c.length === 4 ? c.slice(1).replace(/./g, "$&$&") : c.slice(1, 7);
		const n = parseInt(h, 16);
		if (!Number.isNaN(n)) return [
			n >> 16 & 255,
			n >> 8 & 255,
			n & 255
		];
	}
	const m = c.match(/[\d.]+/g);
	if (m && m.length >= 3) return [
		+m[0],
		+m[1],
		+m[2]
	];
	return fallback;
}
var mix = (a, b, t) => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t
];
var rgba = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
var clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
var smooth = (a, b, x) => {
	const t = clamp01((x - a) / (b - a));
	return t * t * (3 - 2 * t);
};
function readTheme(el) {
	const s = getComputedStyle(el);
	const v = (n, f) => parseColor(s.getPropertyValue(n), f);
	return {
		bg: v("--bg", [
			0,
			0,
			0
		]),
		muted: v("--muted", [
			110,
			110,
			110
		]),
		human: v("--human", [
			242,
			242,
			242
		]),
		agent: v("--agent", [
			255,
			212,
			0
		]),
		mono: s.getPropertyValue("--mono").trim() || "ui-monospace, Menlo, monospace"
	};
}
var KEYS = [
	"bg",
	"muted",
	"human",
	"agent"
];
var apart = (a, b) => Math.max(...KEYS.flatMap((n) => a[n].map((v, i) => Math.abs(b[n][i] - v))));
var ThemeEase = class {
	el;
	theme;
	target;
	at = 0;
	constructor(el) {
		this.el = el;
		this.theme = readTheme(el);
		this.target = this.theme;
	}
	/** Returns true while the palette is still moving (callers rebuild anything derived from it). */
	step(now, dt) {
		if (now - this.at > 150) {
			const t = readTheme(this.el);
			if (apart(this.theme, t) > .5 || apart(this.target, t) > .5) this.target = t;
			this.at = now;
		}
		if (this.theme === this.target) return false;
		const a = this.theme;
		const b = this.target;
		if (apart(a, b) < 1.5) {
			this.theme = b;
			return true;
		}
		const k = 1 - Math.exp(-dt / .35);
		this.theme = {
			bg: mix(a.bg, b.bg, k),
			muted: mix(a.muted, b.muted, k),
			human: mix(a.human, b.human, k),
			agent: mix(a.agent, b.agent, k),
			mono: b.mono
		};
		return true;
	}
};
// src/art-presence-scene.ts
var MAX_DOTS = 3e4;
var MAX_RINGS = 600;
var DIM_FROM_MS = 9e4;
var DIM_HALF_MS = 18e4;
var GONE_MS = 27e4;
var HERE_MS = 18e4;
var ACTIVE_MS = 3e5;
var AGENT_BUSY_MS = 12e4;
var AGENT_FADE_FROM_MS = 36e4;
var AGENT_GONE_MS = 6e5;
var LEAVE_MS = 3e3;
var APPEAR_MS = 900;
var TRAIL_MS = 1600;
var TRAIL_EVERY_MS = 40;
/** The altitude scale's rings sit just outside the disc; the fit measures them, not the disc. */
var RING_R = 1.08;
/** "Find me": a blue opposite the agents' yellow on the color wheel. */
var ME = [
	72,
	136,
	255
];
/** Depth of field: blur radius (px) per unit of log-scale away from the focal plane, and its cap. */
var BOKEH_PX = 10;
var BOKEH_MAX = 5;
var GATHER = .4;
var TIGHTEN_LIT = .5;
var FOCUS_EASE_S = .5;
/** Hover crossfade: time constant, and how many tint levels it steps through. */
var HOVER_FADE_MS = 90;
var HOVER_LEVELS = 64;
/**
* The blur steps a defocused dot snaps to (px). Each is its own offscreen layer laid on through a
* Gaussian blur, so the steps are fine enough to read as a smooth falloff from the focal plane.
*/
var BLUR_STEPS = [
	.6,
	1.1,
	1.7,
	2.5,
	3.4,
	4.6,
	6,
	7.6
];
/** Below this blur (px) a dot is in focus and drawn sharp on the stage itself. */
var BLUR_FROM = .4;
/** Past this tilt (radians) the view is "across the planes", and a saved zoom-in is let go. */
var EDGE_TILT = 1.3;
var Z_EASE_S = .9;
var Z_AWAY = -2;
var Z_ONLINE = -1;
var Z_ACTIVE = 0;
var Z_AGENT_IDLE = 1;
var Z_AGENT_BUSY = 2;
var CONTOURS = [
	{
		z: Z_AWAY,
		label: "humans · away",
		agent: false
	},
	{
		z: Z_ONLINE,
		label: "humans · online",
		agent: false
	},
	{
		z: Z_ACTIVE,
		label: "humans · active",
		agent: false
	},
	{
		z: Z_AGENT_IDLE,
		label: "agents · idle",
		agent: true
	},
	{
		z: Z_AGENT_BUSY,
		label: "agents · busy",
		agent: true
	}
];
var RING_MS = 1900;
var FLASH_MS = 420;
var MIN_RING_GAP_MS = 250;
var AGENT_RING_GAP_MS = 2500;
var SPRING = 1.1;
var REPEL = 3.2;
var DRIFT_PX = 60;
var ALPHA_STEPS = 12;
var LEVEL_ACTIVE = 1;
var LEVEL_ONLINE = 1;
var LEVEL_AWAY = LEVEL_ONLINE;
var MAX_TILT = 1.53;
var MIN_ZOOM = .5;
var MAX_ZOOM = 6;
var DEFAULT_TILT = 1.25;
var DRAG_RAD_PER_PX = .006;
var CAM_EASE_S = .12;
var LAZY_SUSAN = Math.PI * 2 / 240;
var hex = (pk, from) => {
	const n = parseInt(pk.slice(from, from + 8), 16);
	return Number.isNaN(n) ? .5 : n / 4294967296;
};
var num = (k, d) => {
	const v = Number(artPref.get(k, String(d)));
	return Number.isFinite(v) ? v : d;
};
var PresenceScene = class {
	canvas;
	frameMs = 0;
	g;
	te;
	W = 0;
	H = 0;
	dpr = 1;
	reduced = false;
	active = true;
	last = 0;
	dots = /* @__PURE__ */ new Map();
	rings = [];
	dirty = true;
	trailing = /* @__PURE__ */ new Set();
	arcOnly = location.hash.includes("parc");
	/** Depth of field: B toggles it; `#art&pdof=0` / `=1` forces it, for snapshots. */
	dof = /pdof=([01])/.exec(location.hash)?.[1] ? /pdof=1/.test(location.hash) : artPref.get("presence-dof", "1") === "1";
	toggleDof() {
		this.dof = !this.dof;
		artPref.set("presence-dof", this.dof ? "1" : "0");
		return this.dof;
	}
	/** Hover: the pointer (stage px), the person under it, and their neighborhood (-1: none). */
	pointer = ((m) => m ? {
		x: +m[1],
		y: +m[2]
	} : null)(/phover=(\d+),(\d+)/.exec(location.hash));
	hoverDot = null;
	hoverGroup = -1;
	hoverRelated = [];
	/** 0: in the hovered neighborhood, 2: everyone else. Agents go with their owner. */
	tierOf(d, hg) {
		return neighborhoodGroup(d.agent ? d.owner : d.pk) === hg ? 0 : 2;
	}
	/** The camera sequence (P): when it started (0: not running), and what it's driving. */
	seqAt = 0;
	seqFrom = 0;
	script = null;
	seqOff = 0;
	/** How far the sequence has let the stack drop toward the bottom of the stage (0..1, eased). */
	seqDrop = 0;
	seqRiseTilts = [0, 0];
	seqRise = 0;
	/** The sequence played out: keep its framing until the camera is next touched. */
	seqStay = false;
	/** How far apart the levels stand (1: their usual spacing); the sequence plays with it. */
	zs = 1;
	/** The tour's turns: each cluster's swing to the front (radians), worked out as its turn starts. */
	seqTurns = [];
	seqTurnOff = 0;
	seqGroups = [];
	seqPulse = -1;
	seqCard = 0;
	seqGather = 0;
	/** How scattered the people are, for the sequence's opening star field (0: their real places). */
	scatter = 0;
	/** Every cluster, for the gather before the tour (the tour itself visits only the biggest). */
	seqAll = [];
	/** Where the lens focuses: the scale of the lit cluster's middle (1: the disc's middle), eased. */
	focusPf = 1;
	focusSum = 0;
	focusN = 0;
	focusGroup = -1;
	/** The tour's pull: each lit neighborhood draws in toward its middle, eased with a little snap. */
	tighten = /* @__PURE__ */ new Map();
	seqIndex = /* @__PURE__ */ new Map();
	seqPulses = {
		n: 0,
		total: 0
	};
	clock = 0;
	seqGo = false;
	rate = 1;
	/** `#art&pseq=S` holds the sequence S seconds in once the neighborhoods load, for snapshots. */
	seqHold = ((m) => m ? +m[1] : null)(/pseq=([\d.]+)/.exec(location.hash));
	/** Start the sequence, or stop it if it's running. Returns whether it's running. */
	playSequence() {
		if (this.seqAt) {
			this.stopSequence();
			return false;
		}
		if (!this.grouped) {
			this.grouped = true;
			this.dirty = true;
		}
		this.seqAt = this.last || performance.now();
		for (const d of this.trailing) d.trail.length = 0;
		this.trailing.clear();
		this.seqFrom = this.tilt;
		this.seqOff = 0;
		this.seqTurns = [];
		this.seqTurnOff = 0;
		this.seqGroups = groupOrder();
		this.seqAll = this.seqGroups.slice();
		this.script = seqScript(this.seqFrom, this.seqGroups.length, this.lineTilt());
		this.seqGroups = this.seqGroups.slice(0, this.script.tour);
		this.seqPulses = pulseSchedule(this.seqGroups.length);
		this.seqIndex = new Map(this.seqGroups.map((k, i) => [k, i]));
		return true;
	}
	/**
	* Hand the camera back where the sequence left it. Played out to the end, the framing stays as it
	* was (no last move); the first drag, scroll or double-click lets it ease back.
	*/
	stopSequence(natural = false) {
		if (!natural) this.seqStay = false;
		if (!this.seqAt) return;
		this.seqStay = natural;
		this.seqAt = 0;
		this.seqPulse = -1;
		this.seqCard = 0;
		if (!natural) this.seqGather = 0;
		this.scatter = 0;
		this.focusGroup = -1;
		this.zs = 1;
		this.tighten.clear();
		this.rate = 1;
		this.tiltT = this.tilt;
		this.spinT = this.spin;
		this.userZoomT = this.userZoom;
		this.savePose();
	}
	get sequencing() {
		return this.seqAt > 0;
	}
	/** During the neighborhood pass, which one is lit ("Neighborhood 3"), for a caption. */
	/** While a card is up: which one, and how many clusters there are. */
	/** Where the top ring's far edge is on screen (CSS px), for the sequence's titles to sit on. */
	titleAt = null;
	seqCaption() {
		return this.seqAt && this.seqCard ? {
			card: this.seqCard,
			clusters: this.seqAll.length
		} : null;
	}
	/** During the tour, the stats of the neighborhood it's on, and its place in the tour. */
	seqStats(now) {
		if (!this.seqAt || this.seqPulse < 0) return null;
		const i = pulseLead(this.seqPulse, this.seqPulses);
		const k = i >= 0 ? this.seqGroups[i] : void 0;
		const h = k === void 0 ? null : this.groupStats(k, now, 0, 0);
		return h ? {
			...h,
			index: i + 1,
			of: this.seqGroups.length,
			clusters: this.seqAll.length
		} : null;
	}
	/**
	* The tilt at which the agents' busy ring is seen exactly edge-on, as a straight line. Measured,
	* not derived: trace the ring through the real projection (soft perspective limit and all) at
	* each candidate tilt and keep the one where its outline is thinnest, refined to a fine step.
	*/
	lineTilt() {
		const z = Z_AGENT_BUSY * this.step;
		const save = [
			this.ct,
			this.st,
			this.cs,
			this.ss,
			this.mid,
			this.fitting
		];
		this.cs = 1;
		this.ss = 0;
		this.mid = 0;
		this.fitting = true;
		const thickness = (t) => {
			this.ct = Math.cos(t);
			this.st = Math.sin(t);
			let lo = 1e400;
			let hi = -1e400;
			for (let i = 0; i < 96; i++) {
				const a = i / 96 * Math.PI * 2;
				this.proj(this.cx + Math.cos(a) * this.rx * RING_R, this.cy + Math.sin(a) * this.ry * RING_R, z);
				lo = Math.min(lo, this.py);
				hi = Math.max(hi, this.py);
			}
			return hi - lo;
		};
		let best = 1.2;
		let bestH = 1e400;
		for (let t = 1; t <= MAX_TILT; t += .005) {
			const h = thickness(t);
			if (h < bestH) [best, bestH] = [t, h];
		}
		for (let t = best - .005; t <= best + .005; t += 2e-4) {
			const h = thickness(t);
			if (h < bestH) [best, bestH] = [t, h];
		}
		[this.ct, this.st, this.cs, this.ss, this.mid, this.fitting] = save;
		return best;
	}
	stepSeq(dt) {
		const s = this.seqHold ?? Math.max(0, this.last - this.seqAt) / 1e3;
		if (!this.script || s >= this.script.end) return this.stopSequence(true);
		const p = this.script.pose(s);
		this.tilt = this.tiltT = p.tilt;
		this.userZoom = this.userZoomT = p.zoom;
		this.spin = this.spinT = this.spin + dt * LAZY_SUSAN * p.spinVel + (p.spinOff - this.seqOff);
		this.seqOff = p.spinOff;
		this.zs = p.lift;
		const turn = this.tourTurn(p.pulse, p.spinVel);
		this.spin = this.spinT = this.spin + (turn - this.seqTurnOff);
		this.seqTurnOff = turn;
		this.rate = p.rate;
		this.seqPulse = p.pulse;
		this.seqCard = p.card;
		this.seqRise = p.rise;
		this.seqRiseTilts = [p.riseFrom, p.riseTo];
		this.seqGather = p.gather;
		this.scatter = p.scatter;
	}
	/**
	* How far the tour has turned the disc, `t` seconds in: each cluster in turn swings toward the
	* front (the bottom of the screen, nearest the camera), the short way round, so the lit one sits
	* in front of the rest. Each swing is measured as it starts, from where the disc will be by then.
	*/
	tourTurn(t, spinVel) {
		if (t < 0) return this.seqTurnOff;
		const n = this.seqGroups.length;
		const i = Math.min(n - 1, Math.floor(t / 3));
		while (this.seqTurns.length <= i) {
			const k = this.seqTurns.length;
			const done = this.seqTurns.reduce((a, b) => a + b, 0);
			this.seqTurns.push(this.frontTurn(this.seqGroups[k], this.spin + (done - this.seqTurnOff) + TURN_S * LAZY_SUSAN * spinVel));
		}
		let off = 0;
		for (let k = 0; k < this.seqTurns.length; k++) off += this.seqTurns[k] * turnAt(Math.max(t, 0), k);
		return off;
	}
	/** The turn that brings `group`'s middle to the front, given the disc will be at `spin`. */
	frontTurn(group, spin) {
		if (group === void 0) return 0;
		let u = 0;
		let v = 0;
		for (const d of this.dots.values()) {
			if (d.agent || neighborhoodGroup(d.pk) !== group) continue;
			u += (d.x - this.cx) / this.rx;
			v += (d.y - this.cy) / this.ry;
		}
		if (!u && !v) return 0;
		const d = Math.PI / 2 - Math.atan2(v, u) - spin;
		return d - Math.PI * 2 * Math.round(d / (Math.PI * 2));
	}
	/**
	* The tour's pull: once a neighborhood is lit, its people draw in toward their middle by up to
	* TIGHTEN, on a curve that overshoots a touch and settles (snappy, but eased), and let go as it
	* fades.
	*/
	stepTighten(people, dt) {
		this.tighten.clear();
		if (!this.seqAt) {
			if (!this.seqStay) this.seqGather *= this.reduced ? 0 : Math.exp(-dt / 1.5);
			if (this.seqGather < .002) {
				this.seqGather = 0;
				return;
			}
		}
		const base = GATHER * this.seqGather;
		if (base > .001) for (const k of this.seqAll) this.tighten.set(k, {
			x: 0,
			y: 0,
			k: base,
			n: 0
		});
		if (this.seqPulse >= 0) for (const [k, i] of this.seqIndex) {
			const pull = pullAt(this.seqPulse, i, this.seqPulses);
			const kk = base + (TIGHTEN_LIT - base) * pull;
			if (Math.abs(kk) > .001) this.tighten.set(k, {
				x: 0,
				y: 0,
				k: kk,
				n: 0
			});
		}
		if (!this.tighten.size) return;
		for (const d of people) {
			const tg = this.tighten.get(neighborhoodGroup(d.pk));
			if (!tg) continue;
			tg.x += d.x;
			tg.y += d.y;
			tg.n++;
		}
		for (const [k, tg] of this.tighten) if (!tg.n) this.tighten.delete(k);
		else {
			tg.x /= tg.n;
			tg.y /= tg.n;
		}
	}
	/**
	* Pull focus: during the tour the lens racks onto the lit cluster (the mean scale of its people,
	* measured last frame), and back to the disc's middle otherwise.
	*/
	stepFocus(dt) {
		const target = this.focusN ? this.focusSum / this.focusN : 1;
		this.focusPf += (target - this.focusPf) * (this.reduced ? 1 : 1 - Math.exp(-dt / FOCUS_EASE_S));
		this.focusSum = 0;
		this.focusN = 0;
		const i = this.seqPulse >= 0 ? pulseLead(this.seqPulse, this.seqPulses) : -1;
		this.focusGroup = i >= 0 ? this.seqGroups[i] ?? -1 : -1;
	}
	/**
	* Where `d` sits in the opening star field, as an offset from where it really is (scx, scy): a
	* spot spread evenly over the disc, fixed per key so it doesn't jump between frames.
	*/
	scx = 0;
	scy = 0;
	scatterOf(d) {
		let h = 0x811c9dc5;
		for (let i = 0; i < d.pk.length; i++) h = Math.imul(h ^ d.pk.charCodeAt(i), 16777619);
		const a = (h >>> 0) / 4294967296 * Math.PI * 2;
		const r = Math.sqrt((Math.imul(h, 0x9e3779b1) >>> 0) / 4294967296) * RING_R * .92;
		this.scx = this.cx + Math.cos(a) * this.rx * r - d.x;
		this.scy = this.cy + Math.sin(a) * this.ry * r - d.y;
	}
	findHover(people) {
		const p = this.pointer;
		this.hoverDot = null;
		this.hoverGroup = -1;
		this.hoverRelated = [];
		if (!p || this.dragging()) return;
		let best = 196;
		for (const d of people) {
			if (d.a < .3) continue;
			const dx = d.dx - p.x;
			const dy = d.dy - p.y;
			const q = dx * dx + dy * dy;
			if (q < best) {
				best = q;
				this.hoverDot = d;
			}
		}
		if (!this.hoverDot || !this.grouped) return;
		const k = neighborhoodGroup(this.hoverDot.pk);
		const info = groupInfo(k);
		if (!info) return;
		this.hoverGroup = k;
		this.hoverRelated = info.related;
	}
	hoverInfo(now) {
		const d = this.hoverDot;
		return d ? this.groupStats(this.hoverGroup, now, d.dx, d.dy) : null;
	}
	groupStats(group, now, x, y) {
		const info = groupInfo(group);
		if (!info) return null;
		const h = {
			x,
			y,
			label: info.label,
			loose: info.loose,
			here: 0,
			active: 0,
			online: 0,
			away: 0,
			agents: 0,
			busy: 0,
			channels: info.channels,
			related: info.related.map((r) => groupInfo(r)?.label ?? 0).filter(Boolean)
		};
		for (const o of this.dots.values()) {
			if (o.leftAt) continue;
			if (o.agent) {
				if (now - o.lastAt > AGENT_GONE_MS || neighborhoodGroup(o.owner) !== group) continue;
				h.agents++;
				if (now - o.lastAt <= AGENT_BUSY_MS) h.busy++;
				continue;
			}
			if (now - o.lastAt > HERE_MS || neighborhoodGroup(o.pk) !== group) continue;
			h.here++;
			if (now - o.activeAt <= ACTIVE_MS) h.active++;
			else if (o.away) h.away++;
			else h.online++;
		}
		return h;
	}
	/** "Find me": these keys (and, for an agent, its owner) are drawn on top in the complement of yellow. */
	me = /* @__PURE__ */ new Set();
	setMe(keys) {
		this.me = new Set(keys);
	}
	drawMe(now) {
		const g = this.g;
		const mine = [];
		for (const pk of this.me) {
			const d = this.dots.get(pk);
			if (!d) continue;
			mine.push(d);
			const o = d.agent ? this.dots.get(d.owner) : void 0;
			if (o && !o.agent && !this.me.has(o.pk)) mine.push(o);
		}
		const pulse = this.reduced ? .5 : now % 1600 / 1600;
		for (const d of mine) {
			if (d.a < .02) continue;
			const rr = Math.max(3, d.r * d.ds * 1.25);
			g.fillStyle = rgba(ME, 1);
			g.beginPath();
			g.arc(d.dx, d.dy, rr, 0, Math.PI * 2);
			g.fill();
			g.strokeStyle = rgba(ME, .9 * (1 - pulse));
			g.lineWidth = 1.5;
			g.beginPath();
			g.arc(d.dx, d.dy, rr + 4 + 22 * pulse, 0, Math.PI * 2);
			g.stroke();
		}
	}
	pf = 1;
	/** Offscreen layers for out-of-focus dots: drawn sharp, then laid on the stage through a blur. */
	/** Offscreen layers for out-of-focus dots, half resolution (they're blurred anyway): far steps, then near. */
	blurLayers = [];
	layerUsed = [];
	layer(i) {
		let c = this.blurLayers[i];
		if (!c) {
			c = this.blurLayers[i] = document.createElement("canvas");
			c.width = Math.max(1, Math.round(this.W * this.dpr * .5));
			c.height = Math.max(1, Math.round(this.H * this.dpr * .5));
		}
		const g = c.getContext("2d");
		if (!this.layerUsed[i]) {
			this.layerUsed[i] = true;
			g.setTransform(1, 0, 0, 1, 0, 0);
			g.clearRect(0, 0, c.width, c.height);
			g.setTransform(this.dpr * .5, 0, 0, this.dpr * .5, 0, 0);
		}
		return g;
	}
	/**
	* A thin lens focused on the disc's middle: the blur circle grows with how far a point is from
	* the focal plane, (D - F) / D, which in this projection is 1 - scale. Signed: positive in front
	* of the focal plane, negative behind. Top-down every dot is at the same depth, so nothing blurs.
	*/
	bokeh() {
		if (!this.dof && !this.seqAt) return 0;
		const c = BOKEH_PX * (this.pf - this.focusPf) * this.zoom * Math.sqrt(this.userZoom);
		return Math.max(-5, Math.min(BOKEH_MAX, c));
	}
	/** Lay the blur layers on: behind-focus ones under everything (farthest lowest), in-front ones on top. */
	compositeBlur() {
		const g = this.g;
		const n = BLUR_STEPS.length;
		g.save();
		g.setTransform(1, 0, 0, 1, 0, 0);
		const lay = (i, op) => {
			if (!this.layerUsed[i]) return;
			g.globalCompositeOperation = op;
			g.filter = `blur(${(BLUR_STEPS[i % n] * this.dpr * .75).toFixed(2)}px)`;
			g.drawImage(this.blurLayers[i], 0, 0, this.canvas.width, this.canvas.height);
		};
		for (let i = 0; i < n; i++) lay(i, "destination-over");
		for (let i = 0; i < n; i++) lay(n + i, "source-over");
		g.restore();
		this.layerUsed.fill(false);
	}
	placed = false;
	cx = 0;
	cy = 0;
	rx = 0;
	ry = 0;
	d0 = 40;
	radius = 5;
	reach = 30;
	orbit = 20;
	step = 50;
	tiltT = clamp$1(Number(/ptilt=([\d.]+)/.exec(location.hash)?.[1] ?? num("presence-tilt2", DEFAULT_TILT)), 0, MAX_TILT);
	spinT = num("presence-spin", 0);
	tilt = this.tiltT;
	dragging = () => false;
	spin = this.spinT;
	ct = 1;
	st = 0;
	cs = 1;
	ss = 0;
	focal = 1e3;
	oy = 0;
	zoom = 1;
	fitting = false;
	userZoomT = clamp$1(Number(/pzoom=([\d.]+)/.exec(location.hash)?.[1] ?? num("presence-zoom", 1)), MIN_ZOOM, MAX_ZOOM);
	userZoom = (this.fitEdgeOn(), this.userZoomT);
	mid = 0;
	px = 0;
	py = 0;
	ps = 1;
	constructor(canvas) {
		this.canvas = canvas;
		this.g = canvas.getContext("2d");
		this.te = new ThemeEase(canvas);
		this.wireDrag();
	}
	setReducedMotion(v) {
		this.reduced = v;
	}
	/** While false (tab hidden) heartbeats still update dots but spawn no rings. */
	setActive(v) {
		this.active = v;
		if (!v) this.last = 0;
	}
	resize(w, h, dpr) {
		this.W = w;
		this.H = h;
		this.dpr = dpr;
		this.canvas.width = Math.max(1, Math.round(w * dpr));
		this.canvas.height = Math.max(1, Math.round(h * dpr));
		this.blurLayers = [];
		this.layerUsed = [];
		this.dirty = true;
	}
	wireDrag() {
		const cv = this.canvas;
		cv.style.cursor = "grab";
		cv.style.touchAction = "none";
		let drag = null;
		this.dragging = () => drag !== null;
		cv.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			this.stopSequence();
			drag = {
				id: e.pointerId,
				x: e.clientX,
				y: e.clientY
			};
			cv.setPointerCapture(e.pointerId);
			cv.style.cursor = "grabbing";
		});
		cv.addEventListener("pointermove", (e) => {
			const r = cv.getBoundingClientRect();
			this.pointer = {
				x: e.clientX - r.left,
				y: e.clientY - r.top
			};
			if (!drag || e.pointerId !== drag.id) return;
			this.tiltT = clamp$1(this.tiltT - (e.clientY - drag.y) * DRAG_RAD_PER_PX, 0, MAX_TILT);
			this.spinT -= (e.clientX - drag.x) * DRAG_RAD_PER_PX;
			this.fitEdgeOn();
			drag.x = e.clientX;
			drag.y = e.clientY;
		});
		const end = (e) => {
			if (!drag || e.pointerId !== drag.id) return;
			drag = null;
			cv.style.cursor = "grab";
			this.savePose();
		};
		cv.addEventListener("pointerup", end);
		cv.addEventListener("pointerleave", () => this.pointer = null);
		cv.addEventListener("pointercancel", end);
		cv.addEventListener("dblclick", () => {
			this.stopSequence();
			this.tiltT = 0;
			this.userZoomT = 1;
			this.savePose();
		});
		let saveAt = 0;
		cv.addEventListener("wheel", (e) => {
			e.preventDefault();
			this.stopSequence();
			const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
			this.userZoomT = clamp$1(this.userZoomT * Math.exp(-dy * (e.ctrlKey ? .01 : .0015)), MIN_ZOOM, MAX_ZOOM);
			clearTimeout(saveAt);
			saveAt = window.setTimeout(() => this.savePose(), 300);
		}, { passive: false });
	}
	/**
	* Orbiting down to look across the planes lets go of any zoom-in, so the whole stack (rings and
	* labels) comes into view; the fit only frames it at zoom 1. The wheel can still zoom in after.
	*/
	fitEdgeOn() {
		if (this.tiltT > EDGE_TILT && this.userZoomT > 1) this.userZoomT = 1;
	}
	savePose() {
		artPref.set("presence-tilt2", this.tiltT.toFixed(3));
		artPref.set("presence-spin", (this.spinT % (Math.PI * 2)).toFixed(3));
		artPref.set("presence-zoom", this.userZoomT.toFixed(3));
	}
	stepCamera(dt) {
		if (this.seqAt) this.stepSeq(dt);
		else if (!this.reduced && !this.dragging()) {
			this.spinT += dt * LAZY_SUSAN;
			this.spin += dt * LAZY_SUSAN;
		}
		const k = this.reduced ? 1 : 1 - Math.exp(-dt / CAM_EASE_S);
		this.tilt += (this.tiltT - this.tilt) * k;
		this.spin += (this.spinT - this.spin) * k;
		this.ct = Math.cos(this.tilt);
		this.st = Math.sin(this.tilt);
		this.focal = 2 * Math.max(this.rx, this.ry);
		this.cs = 1;
		this.ss = 0;
		this.zoom = 1;
		this.mid = 0;
		this.oy = 0;
		this.fitting = true;
		const measure = () => {
			let yBot = -1e400;
			let yTop = 1e400;
			let half = 0;
			for (const z of [Z_AWAY * this.step, Z_AGENT_BUSY * this.step]) for (let i = 0; i < 48; i++) {
				const a = i / 48 * Math.PI * 2;
				this.proj(this.cx + Math.cos(a) * this.rx * RING_R, this.cy + Math.sin(a) * this.ry * RING_R, z);
				yBot = Math.max(yBot, this.py);
				yTop = Math.min(yTop, this.py);
				half = Math.max(half, Math.abs(this.px - this.cx));
			}
			return {
				yBot,
				yTop,
				half
			};
		};
		const { yBot, yTop, half } = measure();
		const top = 72;
		this.seqDrop += ((this.seqAt || this.seqStay ? 1 : 0) - this.seqDrop) * (this.reduced ? 1 : 1 - Math.exp(-dt / 3.5));
		const bottom = 210 - 150 * this.seqDrop;
		const wAvail = this.W - 288;
		const hAvail = Math.max(40, this.H - top - bottom);
		const fit = (m) => Math.max(.2, Math.min(wAvail / Math.max(1, 2 * m.half), hAvail / Math.max(1, m.yBot - m.yTop)));
		this.zoom = fit({
			yBot,
			yTop,
			half
		});
		if (this.seqAt && this.seqRise > 0 && this.seqRise < 1) {
			const at = (t) => {
				this.zoom = 1;
				this.ct = Math.cos(t);
				this.st = Math.sin(t);
				return fit(measure());
			};
			const [a, b] = this.seqRiseTilts;
			const za = at(a);
			const zb = at(b);
			this.ct = Math.cos(this.tilt);
			this.st = Math.sin(this.tilt);
			this.zoom = za + (zb - za) * this.seqRise;
		}
		this.mid = (yTop + yBot) / 2;
		this.oy = top + hAvail / 2 + .1 * this.H * this.seqDrop * (1 - this.seqRise);
		this.fitting = false;
		this.userZoom += (this.userZoomT - this.userZoom) * k;
		this.cs = Math.cos(this.spin);
		this.ss = Math.sin(this.spin);
	}
	/**
	* Disc frame (top-down CSS px, height z above the disc) to the screen. The disc is spun in its
	* own unit circle so its elliptical footprint stays put, then tipped about the horizontal axis
	* and seen in gentle perspective. Results in px, py, ps.
	*/
	proj(x, y, z) {
		const u = (x - this.cx) / this.rx;
		const v = (y - this.cy) / this.ry;
		const X = (u * this.cs - v * this.ss) * this.rx;
		const Y = (u * this.ss + v * this.cs) * this.ry;
		z *= this.zs;
		const sy = Y * this.ct - z * this.st;
		const depth = (Y + z * this.ct) * this.st;
		const m = this.focal * .25;
		const w = this.focal * .07;
		const q = (this.focal - depth - m) / w;
		const s = this.focal / (m + w * (q > 20 ? q : Math.log1p(Math.exp(q))));
		const uz = this.fitting ? 1 : this.userZoom;
		const k = s * this.zoom * uz;
		this.px = this.cx + X * k;
		const raw = this.cy + sy * s;
		this.py = this.mid ? this.oy + (raw - this.mid) * this.zoom * uz : raw;
		this.ps = s * Math.sqrt(uz);
		this.pf = s;
	}
	layout() {
		this.dirty = false;
		const top = 72;
		const bottom = 80;
		this.cx = this.W / 2;
		this.cy = top + (this.H - top - bottom) / 2;
		this.rx = this.ry = Math.max(40, Math.min((this.W - 96) / 2, (this.H - top - bottom) / 2));
		let people = 0;
		for (const d of this.dots.values()) if (!d.agent) people++;
		const area = Math.PI * this.rx * this.ry;
		this.d0 = Math.max(5, Math.min(60, Math.sqrt(area / Math.max(1, people)) * .75));
		this.radius = Math.max(1.2, Math.min(5, this.d0 * .17));
		this.reach = Math.max(10, Math.min(30, this.d0 * 1.6));
		this.orbit = Math.max(10, Math.min(40, this.d0 * 1.6));
		this.step = this.ry * .15;
		for (const d of this.dots.values()) if (!d.agent) this.homeOf(d.pk, d);
		if (!this.placed && this.W > 1) {
			this.placed = true;
			for (const pass of [false, true]) for (const d of this.dots.values()) {
				if (d.agent !== pass) continue;
				if (d.agent) this.agentHome(d);
				d.x = d.hx;
				d.y = d.hy;
			}
		}
	}
	/**
	* A person's home in the disc: their neighborhood (near the people they share channels with) once
	* the member lists are in, else a spot from their key. `#art&pgroup=0` keeps the key spots.
	*/
	homeOf(pk, out) {
		const n = this.grouped ? neighborhoodOf(pk) : void 0;
		let u;
		let v;
		if (n) [u, v] = n;
		else {
			const a = hex(pk, 0) * Math.PI * 2;
			const rr = Math.sqrt(hex(pk, 8));
			u = Math.cos(a) * rr;
			v = Math.sin(a) * rr;
		}
		out.hx = this.cx + u * this.rx;
		out.hy = this.cy + v * this.ry;
		return out;
	}
	grouped = location.hash.includes("pgroup=1");
	get isGrouped() {
		return this.grouped;
	}
	/** Toggle channel-neighborhood grouping on or off without unnecessary initial-load shifts. */
	setGrouped(on) {
		if (this.grouped === on) return;
		if (!on && this.seqAt) this.stopSequence();
		this.grouped = on;
		this.dirty = true;
	}
	/** Everyone on the disc who isn't an agent, to group into neighborhoods. */
	humanKeys() {
		const out = [];
		for (const d of this.dots.values()) if (!d.agent) out.push(d.pk);
		return out;
	}
	/** The neighborhoods changed: walk everyone to their group only when grouping is active. */
	regroup() {
		if (this.grouped) this.dirty = true;
		if (this.seqHold !== null && !this.seqAt) this.playSequence();
	}
	make(pk, agent, owner, now, quiet) {
		if (this.dots.size >= MAX_DOTS) return void 0;
		const d = {
			pk,
			agent,
			owner,
			hx: 0,
			hy: 0,
			x: 0,
			y: 0,
			away: false,
			activeAt: -1e400,
			lastAt: now,
			leftAt: 0,
			born: quiet ? now - APPEAR_MS : now,
			z: 0,
			zt: 0,
			zq: quiet,
			trail: [],
			trailAt: 0,
			ringAt: 0,
			ang: hex(pk, 0) * Math.PI * 2,
			ph1: hex(pk, 16) * 6.28,
			ph2: hex(pk, 24) * 6.28,
			a: 0,
			vx: 0,
			vy: 0,
			r: 0,
			dx: 0,
			dy: 0,
			ds: 1,
			bk: 0
		};
		if (this.dirty) this.layout();
		if (agent) {
			this.agentHome(d);
			this.emerge(d, owner);
		} else {
			this.homeOf(pk, d);
			d.x = d.hx;
			d.y = d.hy;
		}
		this.dots.set(pk, d);
		this.dirty = true;
		return d;
	}
	/** A new agent emerges from its owner: it starts on top of them and rises to its layer. */
	emerge(d, owner) {
		d.owner = owner;
		const o = this.dots.get(owner);
		const at = o && !o.agent ? {
			hx: o.x,
			hy: o.y
		} : this.homeOf(owner, {
			hx: 0,
			hy: 0
		});
		d.x = at.hx;
		d.y = at.hy;
		d.z = o && !o.agent ? o.z : 0;
		d.zq = false;
		d.trail.length = 0;
		this.trailing.delete(d);
	}
	/** Where an agent wants to be (in the disc's frame): a short way off its owner, at its own bearing. */
	agentHome(d) {
		const o = this.dots.get(d.owner);
		const base = o && !o.agent ? {
			hx: o.x,
			hy: o.y
		} : this.homeOf(d.owner, {
			hx: 0,
			hy: 0
		});
		d.hx = base.hx + Math.cos(d.ang) * this.orbit;
		d.hy = base.hy + Math.sin(d.ang) * this.orbit;
	}
	ring(d, now, gap) {
		if (!this.active || now - d.ringAt <= gap) return;
		d.ringAt = now;
		if (this.rings.length >= MAX_RINGS) this.rings.shift();
		this.rings.push({
			d,
			t0: now
		});
	}
	/** Seed people from the counters' roster when the vignette mounts. */
	seed(list, now) {
		for (const p of list) this.ping(p.pubkey, p.status, now - p.ageMs, true);
	}
	/** Seed agents from the counters' roster when the vignette mounts. */
	seedAgents(list, now) {
		for (const a of list) this.agentSeen(a.pubkey, a.owner, now - a.ageMs, true);
	}
	/** Seed who has been active lately when the vignette mounts. */
	seedActive(list, now) {
		for (const p of list) this.humanActive(p.pubkey, now - p.ageMs, true);
	}
	/** One heartbeat from a person. `quiet` skips the ring and the grow-in (seeding). */
	ping(pk, status, now, quiet = false) {
		let d = this.dots.get(pk);
		if (status === "offline") {
			if (d && !d.agent && !d.leftAt) d.leftAt = now;
			return;
		}
		if (d?.agent) return;
		if (!d) d = this.make(pk, false, "", now, quiet);
		if (!d) return;
		d.away = status === "away";
		d.leftAt = 0;
		d.lastAt = Math.max(d.lastAt, now);
		if (!quiet) this.ring(d, now, MIN_RING_GAP_MS);
	}
	/** A person typed, posted or reacted. They are clearly here, whatever their last ping said. */
	humanActive(pk, now, quiet = false) {
		let d = this.dots.get(pk);
		if (d?.agent) return;
		if (!d) d = this.make(pk, false, "", now, quiet);
		if (!d) return;
		d.activeAt = Math.max(d.activeAt, now);
		d.leftAt = 0;
		d.lastAt = Math.max(d.lastAt, now);
	}
	/** An agent did something (any event with its owner's auth tag). */
	agentSeen(pk, owner, now, quiet = false) {
		let d = this.dots.get(pk);
		if (d && !d.agent) {
			d.agent = true;
			this.dirty = true;
			this.emerge(d, owner);
		} else if (d && d.owner !== owner) this.emerge(d, owner);
		if (!d) d = this.make(pk, true, owner, now, quiet);
		if (!d) return;
		d.owner = owner;
		d.leftAt = 0;
		d.away = false;
		d.lastAt = Math.max(d.lastAt, now);
		if (!quiet) this.ring(d, now, AGENT_RING_GAP_MS);
	}
	stats(now) {
		let online = 0;
		let away = 0;
		let active = 0;
		let agents = 0;
		let busy = 0;
		for (const d of this.dots.values()) {
			if (d.leftAt) continue;
			if (d.agent) {
				if (now - d.lastAt <= AGENT_GONE_MS) agents++;
				if (now - d.lastAt <= AGENT_BUSY_MS) busy++;
				continue;
			}
			if (now - d.lastAt > HERE_MS) continue;
			if (now - d.activeAt <= ACTIVE_MS) active++;
			else if (d.away) away++;
			else online++;
		}
		return {
			online,
			away,
			active,
			humans: active + online + away,
			agents,
			busy
		};
	}
	frame(now) {
		const t0 = performance.now();
		const dt = this.last ? Math.min(.05, (now - this.last) / 1e3) : .016;
		this.last = now;
		this.te.step(now, dt);
		const th = this.te.theme;
		const g = this.g;
		if (this.dirty) this.layout();
		if (!this.seqGo && now > 38e3 && /pseqgo/.test(location.hash)) {
			this.seqGo = true;
			this.playSequence();
		}
		this.stepCamera(dt);
		this.clock += dt * this.rate;
		g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		g.clearRect(0, 0, this.W, this.H);
		const calm = this.reduced;
		const people = [];
		const agents = [];
		for (const d of this.dots.values()) {
			const age = now - d.lastAt;
			const gone = d.leftAt ? now - d.leftAt : 0;
			const [from, half, end] = d.agent ? [
				0,
				0,
				AGENT_GONE_MS
			] : [
				DIM_FROM_MS,
				DIM_HALF_MS,
				GONE_MS
			];
			if (age > end || gone > LEAVE_MS) {
				this.dots.delete(d.pk);
				this.trailing.delete(d);
				this.dirty = true;
				continue;
			}
			let f = 1;
			if (d.agent) f = age > AGENT_FADE_FROM_MS ? 1 - (age - AGENT_FADE_FROM_MS) / 24e4 : 1;
			else if (age > from) f = age < half ? 1 - .7 * ((age - from) / (half - from)) : .3 * (1 - (age - half) / (end - half));
			if (d.leftAt) f = Math.min(f, 1 - gone / LEAVE_MS);
			const born = clamp01((now - d.born) / APPEAR_MS);
			d.a = f * smooth(0, 1, born);
			const grow = .35 + .65 * smooth(0, 1, born);
			const zk = d.zq || this.reduced ? 1 : 1 - Math.exp(-dt / Z_EASE_S);
			d.zq = false;
			if (d.agent) {
				d.r = this.radius * (age <= AGENT_BUSY_MS ? 2.1 : 1.1) * grow;
				const zt = (age <= AGENT_BUSY_MS ? Z_AGENT_BUSY : Z_AGENT_IDLE) * this.step;
				d.z += (zt - d.z) * zk;
				d.zt = zt;
				agents.push(d);
				continue;
			}
			const lit = now - d.activeAt <= ACTIVE_MS;
			const zt = (lit ? Z_ACTIVE : d.away ? Z_AWAY : Z_ONLINE) * this.step;
			d.z += (zt - d.z) * zk;
			d.zt = zt;
			const breath = lit && !calm ? 1 + .16 * Math.sin(this.clock * (.9 + .5 * Math.sin(d.ph2)) + d.ph1) + .06 * Math.sin(this.clock * 2.3 + d.ph2) : 1;
			d.r = this.radius * (lit ? 2.1 * breath : d.away ? .6 : 1) * grow;
			const out = calm ? 0 : Math.max(smooth(12e4, GONE_MS, age) * DRIFT_PX, d.leftAt ? smooth(0, LEAVE_MS, gone) * 30 : 0);
			const ox = d.hx - this.cx;
			const oy = d.hy - this.cy;
			const len = Math.hypot(ox, oy) || 1;
			d.vx = d.hx + ox / len * out;
			d.vy = d.hy + oy / len * out;
			people.push(d);
		}
		for (const d of agents) {
			this.agentHome(d);
			d.vx = d.hx;
			d.vy = d.hy;
		}
		const pdt = dt * Math.min(1, Math.abs(this.rate));
		this.physics(people, pdt);
		this.physics(agents, pdt);
		const t = this.clock;
		const wob = calm ? 0 : Math.min(2.4, this.d0 * .2);
		this.stepTighten(people, dt);
		this.stepFocus(dt);
		const fg = this.focusGroup;
		for (const d of people) {
			let wx = d.x + Math.sin(t * .31 + d.ph1) * wob;
			let wy = d.y + Math.cos(t * .23 + d.ph2) * wob;
			const tg = this.tighten.size ? this.tighten.get(neighborhoodGroup(d.pk)) : void 0;
			if (tg) {
				wx += (tg.x - wx) * tg.k;
				wy += (tg.y - wy) * tg.k;
			}
			if (this.scatter > 0) {
				this.scatterOf(d);
				wx += this.scx * this.scatter;
				wy += this.scy * this.scatter;
			}
			this.contrail(d, wx, wy, now);
			this.proj(wx, wy, d.z);
			d.dx = this.px;
			d.dy = this.py;
			d.ds = this.ps;
			d.bk = this.bokeh();
			if (fg >= 0 && neighborhoodGroup(d.pk) === fg) {
				this.focusSum += this.pf;
				this.focusN++;
			}
		}
		const buzz = calm ? 0 : Math.min(3, this.d0 * .22);
		const swell = calm ? 0 : this.step * .14;
		for (const d of agents) {
			let wx = d.x + Math.sin(t * .31 + d.ph1) * wob;
			let wy = d.y + Math.cos(t * .23 + d.ph2) * wob;
			let wz = d.z;
			const tg = this.tighten.size ? this.tighten.get(neighborhoodGroup(d.owner)) : void 0;
			if (tg) {
				wx += (tg.x - wx) * tg.k;
				wy += (tg.y - wy) * tg.k;
			}
			const own = this.scatter > 0 ? this.dots.get(d.owner) : void 0;
			if (own) {
				this.scatterOf(own);
				wx += this.scx * this.scatter;
				wy += this.scy * this.scatter;
			}
			if (now - d.lastAt <= AGENT_BUSY_MS) {
				const a = t * (9 + 3 * Math.sin(d.ph2)) + d.ph1 + Math.sin(t * 2.3 + d.ph2) * 1.5;
				const r = buzz * (.55 + .45 * Math.sin(t * 3.7 + d.ph1 * 2));
				wx += Math.cos(a) * r;
				wy += Math.sin(a) * r;
			} else wz += Math.sin(t * .9 + d.ph1) * swell + Math.sin(t * .37 + d.ph2) * swell * .5;
			this.contrail(d, wx, wy, now);
			this.proj(wx, wy, wz);
			d.dx = this.px;
			d.dy = this.py;
			d.ds = this.ps;
			d.bk = this.bokeh();
		}
		this.findHover(people);
		const tiltK = smooth(.05, .5, this.tilt);
		if (tiltK > .01) this.scale(th, tiltK);
		this.drawTrails(people, agents, th, now);
		const lit = (d) => now - d.activeAt <= ACTIVE_MS;
		const away = people.filter((d) => !lit(d) && d.away);
		const online = people.filter((d) => !lit(d) && !d.away);
		const active = people.filter(lit);
		this.drawDots(away, th, now, () => LEVEL_AWAY);
		this.drawDots(online, th, now, () => LEVEL_ONLINE);
		this.drawRings(now, th, false);
		this.drawDots(active, th, now, () => LEVEL_ACTIVE);
		const tether = mix(th.bg, th.agent, .6);
		const tetherA = this.seqAt ? Math.min(1, Math.max(0, (this.zs - .4) / .44)) ** 2 : 1;
		const ghost = mix(th.bg, th.human, .55);
		g.lineWidth = 1;
		for (const d of agents) {
			if (d.a < .02 || tetherA < .01) continue;
			const o = this.dots.get(d.owner);
			const here = !!o && !o.agent && o.a > .02;
			let ex;
			let ey;
			if (here) {
				ex = o.dx;
				ey = o.dy;
			} else {
				const h = this.homeOf(d.owner, {
					hx: 0,
					hy: 0
				});
				this.proj(h.hx, h.hy, Z_AWAY * this.step);
				ex = this.px;
				ey = this.py;
				g.strokeStyle = rgba(ghost, .55 * d.a * tetherA);
				g.beginPath();
				g.ellipse(ex, ey, this.radius * this.ps, this.radius * this.ps * (.35 + .65 * this.ct), 0, 0, Math.PI * 2);
				g.stroke();
			}
			g.strokeStyle = rgba(tether, .7 * d.a * tetherA * (here ? Math.max(.5, o.a) : .6));
			g.beginPath();
			g.moveTo(d.dx, d.dy);
			g.lineTo(ex, ey);
			g.stroke();
		}
		this.drawRings(now, th, true);
		this.drawDots(agents, th, now, () => 1);
		this.compositeBlur();
		if (this.me.size) this.drawMe(now);
		this.frameMs = this.frameMs * .9 + (performance.now() - t0) * .1;
	}
	/** Springs to home and soft repulsion between neighbors in one layer (grid-bucketed), overdamped. */
	physics(live, dt) {
		const n = live.length;
		if (!n) return;
		const ax = new Float32Array(n);
		const ay = new Float32Array(n);
		for (let i = 0; i < n; i++) {
			ax[i] = (live[i].vx - live[i].x) * SPRING;
			ay[i] = (live[i].vy - live[i].y) * SPRING;
		}
		const d0 = live[0].agent ? this.d0 * 1.8 : this.d0;
		const cell = d0;
		const cols = Math.max(1, Math.ceil(this.W / cell) + 4);
		const grid = /* @__PURE__ */ new Map();
		const keyOf = (x, y) => (Math.floor(y / cell) + 2) * cols + (Math.floor(x / cell) + 2);
		for (let i = 0; i < n; i++) {
			const k = keyOf(live[i].x, live[i].y);
			const b = grid.get(k);
			if (b) b.push(i);
			else grid.set(k, [i]);
		}
		for (let i = 0; i < n; i++) {
			const p = live[i];
			const k = keyOf(p.x, p.y);
			for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
				const b = grid.get(k + oy * cols + ox);
				if (!b) continue;
				for (const j of b) {
					if (j <= i) continue;
					const q = live[j];
					const dx = q.x - p.x;
					const dy = q.y - p.y;
					if (dx > d0 || dx < -d0 || dy > d0 || dy < -d0) continue;
					const dist = Math.hypot(dx, dy);
					if (dist >= d0) continue;
					const push = (d0 - dist) * REPEL / (dist || 1);
					const fx = dx === 0 && dy === 0 ? (i % 2 ? 1 : -1) * d0 * REPEL * .1 : dx * push;
					const fy = dx === 0 && dy === 0 ? 0 : dy * push;
					ax[i] -= fx;
					ay[i] -= fy;
					ax[j] += fx;
					ay[j] += fy;
				}
			}
		}
		for (let i = 0; i < n; i++) {
			live[i].x += ax[i] * dt;
			live[i].y += ay[i] * dt;
		}
	}
	/**
	* The altitude scale, built in the scene so it can't drift from the dots: a post standing at the
	* disc's right edge (which stays put as the disc turns) and, at each level, a short arc of that
	* level's own ring through the post, so you can see how the level bends with depth. The name sits
	* at the arc's outer end.
	*/
	scale(th, k) {
		const cs = this.cs;
		const ss = this.ss;
		this.cs = 1;
		this.ss = 0;
		const R = RING_R;
		const at = (a, z) => {
			this.proj(this.cx + Math.cos(a) * this.rx * R, this.cy + Math.sin(a) * this.ry * R, z);
			return [this.px, this.py];
		};
		const g = this.g;
		g.lineWidth = 1;
		g.font = `10.5px ${th.mono}`;
		g.textBaseline = "middle";
		g.textAlign = "left";
		for (const c of CONTOURS) {
			const z = c.z * this.step;
			const col = mix(th.bg, c.agent ? th.agent : th.human, c.z === Z_ACTIVE ? .95 : .65);
			g.strokeStyle = rgba(col, (this.arcOnly ? .7 : .38) * k);
			g.beginPath();
			const span = this.arcOnly ? .7 : Math.PI * 2;
			const n = this.arcOnly ? 16 : 96;
			let top = 1e400;
			let x0 = 1e400;
			let x1 = -1e400;
			for (let i = 0; i <= n; i++) {
				const [x, y] = at(-span / 2 + i / n * span, z);
				if (i) g.lineTo(x, y);
				else g.moveTo(x, y);
				top = Math.min(top, y);
				x0 = Math.min(x0, x);
				x1 = Math.max(x1, x);
			}
			if (c.z === Z_AGENT_BUSY) this.titleAt = {
				x: (x0 + x1) / 2,
				y: top
			};
			g.stroke();
			const [lx, ly] = this.rightmost(at, z);
			g.fillStyle = rgba(col, k);
			g.fillText(c.label, lx + 8, ly);
		}
		this.cs = cs;
		this.ss = ss;
	}
	rightmost(at, z) {
		const n = 72;
		const da = Math.PI * 2 / n;
		let bi = 0;
		let bx = -1e400;
		for (let i = 0; i < n; i++) {
			const x = at(i * da, z)[0];
			if (x > bx) {
				bx = x;
				bi = i;
			}
		}
		const x0 = at((bi - 1) * da, z)[0];
		const x2 = at((bi + 1) * da, z)[0];
		const den = x0 - 2 * bx + x2;
		const off = den < 0 ? Math.max(-1, Math.min(1, .5 * (x0 - x2) / den)) : 0;
		return at((bi + off) * da, z);
	}
	/** Contrails: while a dot changes level, keep a short trail of where it has been (in the disc's frame). */
	contrail(d, x, y, now) {
		const tr = d.trail;
		let cut = 0;
		while (cut < tr.length && now - tr[cut + 3] > TRAIL_MS) cut += 4;
		if (cut) tr.splice(0, cut);
		if (this.seqAt || this.reduced || Math.abs(d.zt - d.z) < .6 || now - d.trailAt < TRAIL_EVERY_MS) return;
		d.trailAt = now;
		tr.push(x, y, d.z, now);
		if (tr.length > 112) tr.splice(0, 4);
		if (tr.length === 4) this.trailing.add(d);
	}
	drawTrails(people, agents, th, now) {
		const g = this.g;
		g.lineCap = "round";
		for (const d of this.trailing) {
			const tr = d.trail;
			if (tr.length < 8 || !this.dots.has(d.pk)) {
				if (!tr.length || !this.dots.has(d.pk)) this.trailing.delete(d);
				continue;
			}
			const col = d.agent ? th.agent : th.human;
			let px = 0;
			let py = 0;
			for (let i = 0; i < tr.length; i += 4) {
				this.proj(tr[i], tr[i + 1], tr[i + 2]);
				if (i) {
					const life = 1 - (now - tr[i + 3]) / TRAIL_MS;
					const al = .35 * life * life * d.a;
					if (al > .01) {
						g.strokeStyle = rgba(col, al);
						g.lineWidth = Math.max(.6, d.r * d.ds * .9 * life);
						g.beginPath();
						g.moveTo(px, py);
						g.lineTo(this.px, this.py);
						g.stroke();
					}
				}
				px = this.px;
				py = this.py;
			}
			const life = 1 - (now - tr[tr.length - 1]) / TRAIL_MS;
			if (life > 0) {
				g.strokeStyle = rgba(col, .35 * life * life * d.a);
				g.beginPath();
				g.moveTo(px, py);
				g.lineTo(d.dx, d.dy);
				g.stroke();
			}
		}
		g.lineCap = "butt";
	}
	/** Rings lie flat in their layer, so they foreshorten as the disc tips. */
	drawRings(now, th, agents) {
		const g = this.g;
		const flat = .35 + .65 * this.ct;
		let w = 0;
		for (const r of this.rings) {
			const p = (now - r.t0) / RING_MS;
			if (p >= 1 || !this.dots.has(r.d.pk)) continue;
			this.rings[w++] = r;
			const d = r.d;
			if (this.reduced || d.agent !== agents) continue;
			const e = 1 - (1 - p) * (1 - p) * (1 - p);
			const al = .5 * (1 - p) * (1 - p) * d.a * (d.away ? .5 : 1);
			if (al < .01) continue;
			const rad = (d.r + 2 + this.reach * e) * d.ds;
			g.strokeStyle = rgba(d.agent ? th.agent : th.human, al);
			g.lineWidth = 1.4 * (1 - p) + .5;
			g.beginPath();
			g.ellipse(d.dx, d.dy, rad, rad * flat, 0, 0, Math.PI * 2);
			g.stroke();
		}
		this.rings.length = w;
	}
	/** Dots, batched: one path per (color, alpha bucket). Fresh heartbeats get a halo on top. */
	drawDots(list, th, now, level, hollow = false) {
		const main = this.g;
		const n = BLUR_STEPS.length;
		const buckets = /* @__PURE__ */ new Map();
		const flashing = [];
		const hg = this.hoverGroup;
		const dimIn = this.seqPulse < 0 ? 0 : dimAt(this.seqPulse, this.seqPulses);
		for (const d of list) {
			const al = Math.min(1, d.a * 4) * Math.min(1, level(d));
			if (al < .01) continue;
			const step = Math.max(1, Math.round(al * ALPHA_STEPS));
			const b = Math.abs(d.bk);
			let li = -1;
			if (b >= BLUR_FROM) {
				let s = 0;
				while (s < n - 1 && Math.abs(BLUR_STEPS[s + 1] - b) < Math.abs(BLUR_STEPS[s] - b)) s++;
				li = (d.bk > 0 ? n : 0) + s;
			}
			const pulsing = this.seqPulse >= 0;
			const pi = pulsing ? this.seqIndex.get(neighborhoodGroup(d.agent ? d.owner : d.pk)) : void 0;
			const target = pulsing ? dimIn * (1 - (pi === void 0 ? 0 : pulseAt(this.seqPulse, pi, this.seqPulses))) : hg >= 0 && this.tierOf(d, hg) ? 1 : 0;
			const dt = Math.min(200, now - (d.hvAt ?? now));
			d.hvAt = now;
			const hv = (d.hv ?? 0) + (target - (d.hv ?? 0)) * (1 - Math.exp(-dt / (pulsing ? 10 : HOVER_FADE_MS)));
			d.hv = Math.abs(hv - target) < .004 ? target : hv;
			const tier = Math.round(d.hv * 63);
			const key = ((li + 1) * HOVER_LEVELS + tier) * 64 + step;
			const bk = buckets.get(key);
			if (bk) bk.push(d);
			else buckets.set(key, [d]);
			if (now - d.lastAt < FLASH_MS * 4) flashing.push(d);
		}
		const base = list[0]?.agent ? th.agent : th.human;
		for (const key of [...buckets.keys()].sort((a, b) => a % 64 - b % 64 || a - b)) {
			const step = key % 64;
			const tier = Math.floor(key / 64) % HOVER_LEVELS;
			const li = Math.floor(key / 4096) - 1;
			const g = li < 0 ? main : this.layer(li);
			const focus = li < 0 ? 1 : 1 - .32 * (li % n + 1) / n;
			const col = mix(th.bg, base, focus * (1 - .78 * tier / 63));
			g.beginPath();
			for (const d of buckets.get(key)) {
				const rr = d.r * d.ds;
				if (li >= 0) {
					const big = rr + Math.abs(d.bk) * .35;
					const ox = d.dx - this.W / 2;
					const oy = d.dy - this.H / 2;
					const off = Math.min(1, Math.hypot(ox, oy) / (.5 * Math.hypot(this.W, this.H)));
					const squash = 1 - .25 * off * off;
					const rot = Math.atan2(oy, ox);
					g.moveTo(d.dx + Math.cos(rot) * big * squash, d.dy + Math.sin(rot) * big * squash);
					g.ellipse(d.dx, d.dy, big * squash, big, rot, 0, Math.PI * 2);
				} else {
					g.moveTo(d.dx + rr, d.dy);
					g.arc(d.dx, d.dy, rr, 0, Math.PI * 2);
				}
			}
			if (hollow) {
				g.strokeStyle = rgba(col, step / ALPHA_STEPS);
				g.lineWidth = .8;
				g.stroke();
			} else {
				g.fillStyle = rgba(col, step / ALPHA_STEPS);
				g.fill();
			}
		}
		const g = main;
		for (const d of flashing) {
			const k = Math.exp(-(now - d.lastAt) / FLASH_MS);
			if (k < .02) continue;
			if (Math.abs(d.bk) >= BLUR_FROM || d.a < .5 || (d.hv ?? 0) > .05) continue;
			const rr = d.r * d.ds;
			g.fillStyle = rgba(base, 1);
			g.beginPath();
			g.arc(d.dx, d.dy, rr * (1 + .3 * k), 0, Math.PI * 2);
			g.fill();
		}
	}
};
function clamp$1(x, lo, hi) {
	return x < lo ? lo : x > hi ? hi : x;
}
// src/art-presence-telemetry.tsx
var KINDS = [
	{
		kind: 20001,
		label: "presence",
		wire: "ephemeral"
	},
	{
		kind: 20002,
		label: "typing",
		wire: "ephemeral"
	},
	{
		kind: 9,
		label: "message",
		wire: "regular"
	},
	{
		kind: 1111,
		label: "reply",
		wire: "regular"
	},
	{
		kind: 7,
		label: "reaction",
		wire: "regular"
	}
];
var STREAM = 80;
var RATE_WINDOW_MS = 6e4;
var PIP_GAP_MS = 90;
var what = (t) => {
	if (t.kind === 20001) return t.status || "ping";
	return KINDS.find((x) => x.kind === t.kind)?.label ?? String(t.kind);
};
function PresenceTelemetry() {
	const pips = React.useRef(/* @__PURE__ */ new Map());
	const firedAt = React.useRef(/* @__PURE__ */ new Map());
	const times = React.useRef(/* @__PURE__ */ new Map());
	const pending = React.useRef([]);
	const seq = React.useRef(0);
	const [rates, setRates] = React.useState({});
	const [stream, setStream] = React.useState([]);
	React.useEffect(() => {
		const off = subscribePresenceTap((t) => {
			const now = performance.now();
			const arr = times.current.get(t.kind) ?? [];
			arr.push(now);
			times.current.set(t.kind, arr);
			if (now - (firedAt.current.get(t.kind) ?? 0) > PIP_GAP_MS) {
				firedAt.current.set(t.kind, now);
				const el = pips.current.get(t.kind);
				if (el) {
					const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
					if (typeof el.animate === "function") el.animate([{
						opacity: 1,
						transform: "scale(1.35)"
					}, {
						opacity: .12,
						transform: "scale(1)"
					}], {
						duration: reduced ? 1 : 600,
						easing: "ease-out"
					});
					else {
						el.classList.remove("on");
						requestAnimationFrame(() => el.classList.add("on"));
					}
				}
			}
			pending.current.push({
				id: seq.current++,
				kind: t.kind,
				who: t.pubkey.slice(0, 8),
				agent: t.agent,
				what: what(t)
			});
			if (pending.current.length > STREAM) pending.current.splice(0, pending.current.length - STREAM);
		});
		const tick = setInterval(() => {
			const now = performance.now();
			const next = {};
			for (const k of KINDS) {
				const arr = (times.current.get(k.kind) ?? []).filter((x) => now - x <= RATE_WINDOW_MS);
				times.current.set(k.kind, arr);
				next[k.kind] = arr.length;
			}
			setRates(next);
			if (pending.current.length) {
				const fresh = pending.current;
				pending.current = [];
				setStream((s) => [...s, ...fresh].slice(-80));
			}
		}, 250);
		return () => {
			off();
			clearInterval(tick);
		};
	}, []);
	return /* @__PURE__ */ React.createElement("div", {
		className: "art-nostr-tag art-pt",
		"aria-hidden": true
	}, /* @__PURE__ */ React.createElement("div", { className: "art-pt-stream" }, stream.map((l) => /* @__PURE__ */ React.createElement("div", { key: l.id }, /* @__PURE__ */ React.createElement("span", { className: "art-pt-k" }, l.kind), " ", /* @__PURE__ */ React.createElement("span", { className: l.agent ? "art-pt-agent" : void 0 }, l.agent ? "agent" : "human"), " ", /* @__PURE__ */ React.createElement("span", { className: "pii-id" }, l.who), " ", /* @__PURE__ */ React.createElement("span", { className: "art-pt-what" }, l.what)))), KINDS.map((k) => /* @__PURE__ */ React.createElement("div", { key: k.kind }, /* @__PURE__ */ React.createElement("span", {
		className: "art-pt-pip",
		ref: (el) => {
			if (el) pips.current.set(k.kind, el);
		}
	}), /* @__PURE__ */ React.createElement("span", { className: "art-nostr-n" }, "nostr"), "\xA0kind ", k.kind, " · ", k.label, " · ", k.wire, /* @__PURE__ */ React.createElement("span", { className: "art-pt-rate" }, rates[k.kind] ?? 0, "/min"))));
}
// src/art-presence.tsx
var PRESENCE_EMPTY = {
	online: 0,
	away: 0,
	active: 0,
	humans: 0,
	agents: 0,
	busy: 0
};
var PRESENCE_POLL_MS = 45e3;
var perf = () => location.hash.includes("perf");
function PresenceVignette({ onControls }) {
	const stage = React.useRef(null);
	const body = React.useRef(null);
	const canvas = React.useRef(null);
	const sceneRef = React.useRef(null);
	const [stats, setStats] = React.useState(PRESENCE_EMPTY);
	const [ms, setMs] = React.useState(0);
	const relayState = useRelayState();
	const myKey = /pme=([0-9a-f]{64})/.exec(location.hash)?.[1] ?? relayState.pubkey ?? null;
	const [findMe, setFindMe] = React.useState(() => artPref.get("presence-me", "0") === "1");
	React.useEffect(() => {
		sceneRef.current?.setMe(findMe && myKey ? [myKey] : []);
	}, [findMe, myKey]);
	const [hover, setHover] = React.useState(null);
	const [grouped, setGrouped] = React.useState(false);
	const [seq, setSeq] = React.useState(false);
	const [caption, setCaption] = React.useState(null);
	React.useEffect(() => {
		const t = setInterval(() => {
			const sc = sceneRef.current;
			const h = sc?.hoverInfo(performance.now()) ?? null;
			setHover((cur) => !h && !cur ? cur : h);
			setSeq(!!sc?.sequencing);
			if (sc) setGrouped(sc.isGrouped);
			const cap = sc?.seqCaption() ?? null;
			setCaption((cur) => cur?.card === cap?.card && cur?.clusters === cap?.clusters ? cur : cap);
		}, 50);
		return () => clearInterval(t);
	}, []);
	const title = React.useRef(null);
	React.useEffect(() => {
		if (!caption?.card) return;
		let raf = 0;
		const tick = () => {
			const at = sceneRef.current?.titleAt;
			const el = title.current;
			if (at && el) el.style.transform = `translate(${at.x.toFixed(1)}px, ${((72 + at.y) / 2).toFixed(1)}px) translate(-50%, -50%)`;
			raf = requestAnimationFrame(tick);
		};
		tick();
		return () => cancelAnimationFrame(raf);
	}, [caption?.card]);
	const applyGrouping = React.useCallback((next) => {
		const sc = sceneRef.current;
		if (sc) {
			if (next && neighborhoodsReady()) regroupNeighborhoods(sc.humanKeys());
			sc.setGrouped(next);
			setSeq(sc.sequencing);
		}
		setGrouped(next);
	}, []);
	const playSeq = React.useCallback(() => {
		const sc = sceneRef.current;
		if (!sc) return;
		if (!sc.sequencing && neighborhoodsReady()) regroupNeighborhoods(sc.humanKeys());
		const running = sc.playSequence();
		setSeq(running);
		setGrouped(sc.isGrouped);
	}, []);
	const flipMe = React.useCallback(() => {
		setFindMe((v) => {
			artPref.set("presence-me", v ? "0" : "1");
			return !v;
		});
	}, []);
	React.useEffect(() => {
		if (!onControls) return;
		onControls(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", {
			className: "bv-trace-seg",
			role: "group",
			"aria-label": "Presence grouping"
		}, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-trace-seg-btn${!grouped ? " on" : ""}`,
			"aria-pressed": !grouped,
			onClick: () => applyGrouping(false),
			title: "Natural ungrouped distribution across the disc (G)"
		}, "Ungrouped"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-trace-seg-btn${grouped ? " on" : ""}`,
			"aria-pressed": grouped,
			onClick: () => applyGrouping(true),
			title: "Animate people into channel neighborhoods (G)"
		}, "Group by channel")), /* @__PURE__ */ React.createElement("span", {
			className: "bv-bar-sep",
			"aria-hidden": true
		}), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-btn${findMe ? " on" : ""}`,
			"aria-pressed": findMe,
			disabled: !myKey,
			onClick: flipMe,
			title: "Mark your own dot in blue (M)"
		}, "Find me"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-btn${seq ? " on" : ""}`,
			"aria-pressed": seq,
			onClick: playSeq,
			title: "Zoom tour through channel groups (P). Drag, scroll or press P again to stop."
		}, seq ? "Stop" : "Play sequence")));
	}, [
		onControls,
		grouped,
		applyGrouping,
		findMe,
		myKey,
		seq,
		flipMe,
		playSeq
	]);
	React.useEffect(() => {
		return () => onControls?.(null);
	}, [onControls]);
	React.useEffect(() => {
		const onKey = (e) => {
			if (!isEventInPluginScope(e, stage.current)) return;
			const key = e.key.toLowerCase();
			if (key !== "b" && key !== "g" && key !== "m" && key !== "p" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
			if (isEditableTarget(e.target)) return;
			if (key === "b") sceneRef.current?.toggleDof();
			else if (key === "g") applyGrouping(!sceneRef.current?.isGrouped);
			else if (key === "p") playSeq();
			else flipMe();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [
		applyGrouping,
		playSeq,
		flipMe
	]);
	React.useEffect(() => {
		const el = body.current;
		const scene = new PresenceScene(canvas.current);
		sceneRef.current = scene;
		if (artPref.get("presence-me", "0") === "1" && myKey) scene.setMe([myKey]);
		const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
		const onMotion = () => scene.setReducedMotion(Boolean(motion?.matches));
		onMotion();
		motion?.addEventListener?.("change", onMotion);
		const fit = () => {
			const r = el.getBoundingClientRect();
			scene.resize(Math.max(1, r.width), Math.max(1, r.height), window.devicePixelRatio || 1);
		};
		fit();
		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
		ro?.observe(el);
		if (stage.current) ro?.observe(stage.current);
		const now = performance.now();
		scene.seed(presenceRoster(), now);
		scene.seedAgents(agentRoster(), now);
		scene.seedActive(humanActiveRoster(), now);
		const pollController = new AbortController();
		let regroupedAfterPoll = false;
		const runPresencePoll = () => {
			const authors = new Set(knownNeighborhoodPeople());
			for (const pk of knownProfileKeys()) authors.add(pk);
			if (myKey) authors.add(myKey);
			for (const h of humanActiveRoster()) authors.add(h.pubkey);
			for (const a of agentRoster()) authors.add(a.owner);
			if (!authors.size) return;
			pollPresenceForAuthors([...authors], pollController.signal).then((count) => {
				if (pollController.signal.aborted) return;
				if (!regroupedAfterPoll && count > 0 && neighborhoodsReady()) {
					regroupedAfterPoll = true;
					if (regroupNeighborhoods(scene.humanKeys())) scene.regroup();
				}
			});
		};
		const offP = subscribePresence((p) => scene.ping(p.pubkey, p.status, performance.now()));
		const offA = subscribeAgents((a) => scene.agentSeen(a.pubkey, a.owner, performance.now()));
		const offH = subscribeHumanActivity((pk) => scene.humanActive(pk, performance.now()));
		const offN = followNeighborhoods(() => scene.humanKeys(), () => {
			scene.regroup();
			runPresencePoll();
		});
		if (neighborhoodsReady()) {
			scene.regroup();
			runPresencePoll();
		} else runPresencePoll();
		const presenceTimer = setInterval(() => {
			if (!document.hidden) runPresencePoll();
		}, PRESENCE_POLL_MS);
		let raf = 0;
		const loop = (t) => {
			scene.frame(t);
			raf = requestAnimationFrame(loop);
		};
		const start = () => {
			scene.setActive(true);
			if (!raf && !document.hidden) raf = requestAnimationFrame(loop);
		};
		const stop = () => {
			scene.setActive(false);
			if (raf) cancelAnimationFrame(raf);
			raf = 0;
		};
		const onVis = () => document.hidden ? stop() : start();
		document.addEventListener("visibilitychange", onVis);
		start();
		const tick = () => {
			if (document.hidden) return;
			setStats(scene.stats(performance.now()));
			setMs(scene.frameMs);
		};
		tick();
		const poll = setInterval(tick, 500);
		return () => {
			pollController.abort();
			clearInterval(presenceTimer);
			stop();
			clearInterval(poll);
			offN();
			offP();
			offA();
			offH();
			ro?.disconnect();
			motion?.removeEventListener?.("change", onMotion);
			document.removeEventListener("visibilitychange", onVis);
			sceneRef.current = null;
		};
	}, []);
	const here = stats.online + stats.away;
	return /* @__PURE__ */ React.createElement("div", {
		className: "art-stage art-typing art-live",
		ref: stage
	}, /* @__PURE__ */ React.createElement("div", {
		className: "art-live-body",
		ref: body
	}, /* @__PURE__ */ React.createElement("canvas", {
		ref: canvas,
		className: "art-canvas",
		"aria-label": "Everyone who has pinged, as a disc of dots that pulse on each heartbeat, with active agents on a layer above, tethered to their owners. Drag to tilt.",
		role: "img"
	}), here === 0 && /* @__PURE__ */ React.createElement("div", { className: "art-live-await" }, /* @__PURE__ */ React.createElement("span", null, "listening for heartbeats"), getLastQueryError() && /* @__PURE__ */ React.createElement("small", null, getLastQueryError())), hover && (() => {
		const bw = body.current?.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 800);
		const bh = body.current?.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 600);
		const estW = 290;
		const estH = hover.loose ? 78 : 98;
		const pad = 12;
		const left = hover.x + 16 + estW > bw - pad ? Math.max(pad, hover.x - estW - 12) : Math.max(pad, hover.x + 16);
		const top = hover.y + 12 + estH > bh - pad ? Math.max(pad, hover.y - estH - 12) : Math.max(pad, hover.y + 12);
		return /* @__PURE__ */ React.createElement("div", {
			className: "art-hood",
			style: {
				left,
				top,
				maxWidth: `calc(100% - 24px)`
			},
			"aria-hidden": true
		}, /* @__PURE__ */ React.createElement("div", { className: "art-hood-t" }, hover.loose ? "No shared channels" : `Cluster ${hover.label}`), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("strong", null, hover.here), " here · ", /* @__PURE__ */ React.createElement("strong", null, hover.active), " active · ", /* @__PURE__ */ React.createElement("strong", null, hover.online), " online ·", " ", /* @__PURE__ */ React.createElement("strong", null, hover.away), " away"), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("strong", { className: "art-hood-agent" }, hover.agents), " ", hover.agents === 1 ? "agent" : "agents", " ·", " ", /* @__PURE__ */ React.createElement("strong", null, hover.busy), " busy"), !hover.loose && /* @__PURE__ */ React.createElement("div", { className: "muted" }, "shaped by ", hover.channels, " ", hover.channels === 1 ? "channel" : "channels", hover.related.length ? ` · closest to ${hover.related.map((r) => `#${r}`).join(", ")}` : ""));
	})(), caption?.card === 1 && /* @__PURE__ */ React.createElement("div", {
		className: "art-title art-title-open",
		key: "ask",
		ref: title,
		style: { "--dur": "5.2s" },
		"aria-hidden": true
	}, /* @__PURE__ */ React.createElement("div", { className: "art-title-l1" }, "humans and agents on the relay")), caption?.card === 2 && /* @__PURE__ */ React.createElement("div", {
		className: "art-title art-title-open",
		key: "reveal",
		ref: title,
		style: { "--dur": "8s" },
		"aria-hidden": true
	}, /* @__PURE__ */ React.createElement("div", { className: "art-title-l1" }, "grouped by the channels they share"))), /* @__PURE__ */ React.createElement("div", {
		className: "art-readout",
		"aria-live": "off"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "art-dot art-dot-human",
		title: "People here: pinged in the last three minutes, or active"
	}, /* @__PURE__ */ React.createElement("strong", null, stats.humans), " humans"), /* @__PURE__ */ React.createElement("span", { title: "Typed, posted or reacted in the last five minutes (the humans · active ring, bigger dots that breathe)" }, /* @__PURE__ */ React.createElement("strong", null, stats.active), " active"), /* @__PURE__ */ React.createElement("span", { title: "Said online, nothing else lately (the ring below)" }, /* @__PURE__ */ React.createElement("strong", null, stats.online), " online"), /* @__PURE__ */ React.createElement("span", { title: "Said away (the lowest ring, small dots)" }, /* @__PURE__ */ React.createElement("strong", null, stats.away), " away"), /* @__PURE__ */ React.createElement("span", {
		className: "art-dot art-dot-agent art-readout-gap",
		title: "Agents active in the last ten minutes (agents don't send presence; this counts their typing, messages and reactions), each tied to its owner"
	}, /* @__PURE__ */ React.createElement("strong", null, stats.agents), " agents"), /* @__PURE__ */ React.createElement("span", { title: "Acted in the last two minutes (the top ring, bigger dots that buzz)" }, /* @__PURE__ */ React.createElement("strong", null, stats.busy), " busy"), /* @__PURE__ */ React.createElement("span", { title: "Quiet for two to ten minutes (the ring below, smaller dots that bob)" }, /* @__PURE__ */ React.createElement("strong", null, stats.agents - stats.busy), " idle"), perf() && /* @__PURE__ */ React.createElement("span", { title: "Physics and draw, per frame" }, ms.toFixed(2), " ms/frame")), /* @__PURE__ */ React.createElement(NostrCard, {
		title: "kind 20001 · presence",
		live: /* @__PURE__ */ React.createElement(PresenceTelemetry, null),
		kinds: [
			{
				kind: 20001,
				name: "Presence",
				note: "content: online · away · offline"
			},
			{
				kind: 20002,
				name: "Typing",
				note: "lights people up; an agent's pulse keeps it here"
			},
			{
				kind: 9,
				name: "Message",
				note: "activity, read live and from the last 10 min"
			},
			{
				kind: 1111,
				name: "Reply",
				note: "activity"
			},
			{
				kind: 7,
				name: "Reaction",
				note: "activity"
			}
		]
	}, "Ephemeral (20000–29999): the relay forwards it to whoever is subscribed right now and never stores it. Drag to tip and spin the disc; double-click for top-down."));
}
// src/art-connectome-model.ts
var HEX64$2 = /^[0-9a-f]{64}$/;
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var BUZZ_MSG_RE$1 = /buzz:\/\/message\?([^\s<>)\]"']+)/gi;
var BUZZ_CHAN_RE$1 = /buzz:\/\/channel\/([0-9a-f-]{8,64})(?:\/([0-9a-f]{64}))?/gi;
var DAY_MS = 864e5;
var SPARK_WINDOW_MS = DAY_MS;
/** Parse a `buzz-vizz:trace:<id>?h=<ch>`, `buzz://` link, or bare 64-hex event ID. */
function parseTraceInput(raw) {
	const s = raw.trim();
	if (!s) return null;
	if (HEX64$2.test(s)) return { eventId: s };
	if (s.startsWith("buzz-vizz:trace:")) {
		const [idPart, queryPart] = s.slice(16).split("?");
		const params = queryPart ? new URLSearchParams(queryPart) : null;
		const ch = params?.get("h") ?? params?.get("channel") ?? void 0;
		return {
			eventId: idPart && HEX64$2.test(idPart) ? idPart : void 0,
			channelId: ch && (UUID_RE.test(ch) || ch.length >= 6) ? ch : void 0
		};
	}
	try {
		const url = new URL(s);
		if (url.protocol === "buzz:") {
			const ch = url.searchParams.get("channel") ?? url.searchParams.get("h") ?? void 0;
			const id = url.searchParams.get("id") ?? url.searchParams.get("thread") ?? void 0;
			if (url.hostname === "channel") {
				const parts = url.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
				return {
					channelId: parts[0] || ch,
					eventId: parts[1] && HEX64$2.test(parts[1]) ? parts[1] : id && HEX64$2.test(id) ? id : void 0
				};
			}
			if (id || ch) return {
				eventId: id && HEX64$2.test(id) ? id : void 0,
				channelId: ch || void 0
			};
		}
	} catch {}
	const hexMatch = s.match(/\b[0-9a-f]{64}\b/);
	const uuidMatch = s.match(UUID_RE);
	if (hexMatch || uuidMatch) return {
		eventId: hexMatch?.[0],
		channelId: uuidMatch?.[0]
	};
	return null;
}
function extractBuzzLinks(content) {
	if (!content || !content.includes("buzz://")) return [];
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	BUZZ_MSG_RE$1.lastIndex = 0;
	let m;
	while ((m = BUZZ_MSG_RE$1.exec(content)) !== null) {
		const params = new URLSearchParams(m[1]);
		const channelId = params.get("channel") ?? params.get("h") ?? void 0;
		const eventId = params.get("id") ?? void 0;
		const threadId = params.get("thread") ?? void 0;
		const cleanId = eventId && HEX64$2.test(eventId) ? eventId : void 0;
		const cleanThread = threadId && HEX64$2.test(threadId) ? threadId : void 0;
		if (!channelId && !cleanId) continue;
		const key = `${channelId ?? ""}|${cleanId ?? ""}|${cleanThread ?? ""}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			channelId,
			eventId: cleanId,
			threadId: cleanThread
		});
	}
	BUZZ_CHAN_RE$1.lastIndex = 0;
	while ((m = BUZZ_CHAN_RE$1.exec(content)) !== null) {
		const channelId = m[1];
		const eventId = m[2] && HEX64$2.test(m[2]) ? m[2] : void 0;
		const key = `${channelId}|${eventId ?? ""}|`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			channelId,
			eventId
		});
	}
	return out;
}
function eventTimestampMs(e) {
	const msTag = tag$1(e, "ms");
	const ms = msTag ? Number.parseInt(msTag, 10) : 0;
	return e.created_at * 1e3 + (Number.isFinite(ms) && ms >= 0 && ms < 1e3 ? ms : 0);
}
function cleanPreview(content, maxLen = 110) {
	const oneLine = content.replace(/```[\s\S]*?```/g, " [code] ").replace(/!\[[^\]]*\]\([^)]*\)/g, " [image] ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/buzz:\/\/\S+/g, " [link] ").replace(/[#*_`>~]+/g, "").replace(/\s+/g, " ").trim();
	if (!oneLine) return "(attachment)";
	return oneLine.length <= maxLen ? oneLine : `${oneLine.slice(0, maxLen - 1)}…`;
}
function parseCausalTags(e) {
	let requestId = null;
	let replyId = null;
	let rootId = null;
	let fallbackE = null;
	const mentions = [];
	const seenMention = /* @__PURE__ */ new Set();
	const extraETags = [];
	for (const t of e.tags) if (t[0] === "buzz:request" && t[1] && HEX64$2.test(t[1]) && !requestId) requestId = t[1];
	else if (t[0] === "e" && t[1] && HEX64$2.test(t[1])) {
		const marker = t[3];
		if (marker === "reply" && !replyId) replyId = t[1];
		else if (marker === "root" && !rootId) rootId = t[1];
		else if (marker === "mention") extraETags.push(t[1]);
		else if (!marker) fallbackE = t[1];
	} else if (t[0] === "p" && t[1] && HEX64$2.test(t[1]) && !seenMention.has(t[1])) {
		seenMention.add(t[1]);
		mentions.push(t[1]);
	}
	if (requestId) return {
		parentId: requestId,
		via: "request",
		rootId,
		mentions,
		extraETags
	};
	if (replyId) return {
		parentId: replyId,
		via: "reply",
		rootId,
		mentions,
		extraETags
	};
	if (rootId) return {
		parentId: rootId,
		via: "root",
		rootId,
		mentions,
		extraETags
	};
	if (fallbackE) return {
		parentId: fallbackE,
		via: "e",
		rootId: null,
		mentions,
		extraETags
	};
	return {
		parentId: null,
		via: null,
		rootId: null,
		mentions,
		extraETags
	};
}
function namePrefixScore(a, b) {
	const la = a.toLowerCase().split(/[-_\s]+/);
	const lb = b.toLowerCase().split(/[-_\s]+/);
	if (!la[0] || !lb[0]) return 0;
	let score = 0;
	if (la[0] === lb[0] && la[0].length >= 2) score += 1.4;
	if (la.length > 1 && lb.length > 1 && la[la.length - 1] === lb[lb.length - 1] && la[la.length - 1].length >= 3) score += .7;
	return score;
}
/**
* Compute a calm, cluster-preserving channel order that keeps related channels adjacent
* AND preserves previously assigned slots so staves and rings NEVER jump as live events stream in.
*/
function orderChannelsStationary(channels, bundles, prevOrder) {
	if (channels.length <= 1) return [...channels];
	const byId = new Map(channels.map((c) => [c.id, c]));
	const affinity = /* @__PURE__ */ new Map();
	const addAff = (a, b, w) => {
		if (a === b) return;
		const k = a < b ? `${a}|${b}` : `${b}|${a}`;
		affinity.set(k, (affinity.get(k) ?? 0) + w);
	};
	const getAff = (a, b) => affinity.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? 0;
	for (const b of bundles) addAff(b.fromChannelId, b.toChannelId, b.citationCount * 4 + b.bridgeCount * 2 + b.fleetCount * .8);
	for (let i = 0; i < channels.length; i++) for (let j = i + 1; j < channels.length; j++) {
		const a = channels[i];
		const b = channels[j];
		const pref = namePrefixScore(a.name, b.name);
		if (pref > 0) addAff(a.id, b.id, pref);
		let shared = 0;
		for (const pk of a.actors) if (b.actors.has(pk)) shared++;
		if (shared >= 2) addAff(a.id, b.id, Math.min(2.5, shared * .45));
	}
	const locked = [];
	const placed = /* @__PURE__ */ new Set();
	if (prevOrder && prevOrder.length > 0) for (const id of prevOrder) {
		const ch = byId.get(id);
		if (ch && !placed.has(id)) {
			locked.push(ch);
			placed.add(id);
		}
	}
	const remaining = channels.filter((c) => !placed.has(c.id));
	if (remaining.length === 0) return locked;
	remaining.sort((a, b) => {
		if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
		return b.eventCount - a.eventCount || b.crossLinkCount - a.crossLinkCount || a.name.localeCompare(b.name);
	});
	const walk = [];
	const pool = [...remaining];
	let cur = pool.shift();
	walk.push(cur);
	while (pool.length > 0) {
		let bestIdx = 0;
		let bestScore = -1;
		for (let i = 0; i < pool.length; i++) {
			const cand = pool[i];
			const score = getAff(cur.id, cand.id) * 10 + Math.log2(1 + cand.eventCount) * .35;
			if (score > bestScore) {
				bestScore = score;
				bestIdx = i;
			}
		}
		if (bestScore <= 1.2) {
			pool.sort((a, b) => b.eventCount - a.eventCount || b.crossLinkCount - a.crossLinkCount || a.name.localeCompare(b.name));
			bestIdx = 0;
		}
		cur = pool.splice(bestIdx, 1)[0];
		walk.push(cur);
	}
	return [...locked, ...walk];
}
var BRIDGE_CROSS_CHANNEL_MAX_MS = 12e5;
var BRIDGE_SAME_CHANNEL_MAX_MS = 24e4;
function buildConnectomeGraph(rawEvents, opts) {
	const { nowMs, currentChannelId, typingSignals, resolveChannelName, resolveProfile, cutoffMs, windowStartMs, prevChannelOrder, maxChannels = 64 } = opts;
	const effectiveNowMs = cutoffMs ?? nowMs;
	const msgById = /* @__PURE__ */ new Map();
	const reactionMap = /* @__PURE__ */ new Map();
	for (const e of rawEvents) {
		const ts = eventTimestampMs(e);
		if (cutoffMs !== void 0 && ts > cutoffMs) continue;
		if (windowStartMs !== void 0 && ts < windowStartMs) continue;
		if (e.kind === 9 || e.kind === 1111) {
			if (!channelOf(e)) continue;
			if (!msgById.has(e.id)) msgById.set(e.id, e);
		} else if (e.kind === 7) {
			let target = null;
			for (let i = e.tags.length - 1; i >= 0; i--) {
				const t = e.tags[i];
				if (t[0] === "e" && t[1] && HEX64$2.test(t[1])) {
					target = t[1];
					break;
				}
			}
			if (!target) continue;
			const emoji = (e.content || "+").trim() || "+";
			let byEmoji = reactionMap.get(target);
			if (!byEmoji) {
				byEmoji = /* @__PURE__ */ new Map();
				reactionMap.set(target, byEmoji);
			}
			let pks = byEmoji.get(emoji);
			if (!pks) {
				pks = /* @__PURE__ */ new Set();
				byEmoji.set(emoji, pks);
			}
			pks.add(e.pubkey);
		}
	}
	const rawSorted = [...msgById.values()].sort((a, b) => eventTimestampMs(a) - eventTimestampMs(b));
	const eventById = /* @__PURE__ */ new Map();
	const extraETagsByEvent = /* @__PURE__ */ new Map();
	for (const e of rawSorted) {
		const ch = channelOf(e);
		const prof = resolveProfile(e.pubkey);
		const ownerPubkey = ownerOf(e) || prof.owner || null;
		const isAgent = isAgentEvent(e) || prof.isAgent || Boolean(ownerPubkey);
		const audience = tag$1(e, "audience") === "agents" ? "agents" : "everyone";
		const { parentId, via, rootId, mentions, extraETags } = parseCausalTags(e);
		const citedLinks = extractBuzzLinks(e.content);
		const reactions = [];
		const rMap = reactionMap.get(e.id);
		if (rMap) {
			for (const [emoji, pks] of rMap) reactions.push({
				emoji,
				count: pks.size,
				pubkeys: [...pks]
			});
			reactions.sort((a, b) => b.count - a.count);
		}
		const node = {
			id: e.id,
			event: e,
			channelId: ch,
			threadId: rootId || e.id,
			pubkey: e.pubkey,
			isAgent,
			ownerPubkey,
			audience,
			tsMs: eventTimestampMs(e),
			createdAt: e.created_at,
			content: e.content,
			preview: cleanPreview(e.content),
			parentId,
			via,
			rootId,
			mentions,
			citedLinks,
			reactions,
			parentLoaded: false,
			causalParentId: null,
			depth: 0,
			cascadeRootId: e.id,
			descendantCount: 0,
			branchOffset: 0
		};
		eventById.set(node.id, node);
		if (extraETags.length) extraETagsByEvent.set(node.id, extraETags);
	}
	const events = [];
	for (const node of eventById.values()) {
		node.parentLoaded = Boolean(node.parentId && eventById.has(node.parentId));
		let root = node.rootId;
		if (!root) {
			let cur = node;
			const seen = /* @__PURE__ */ new Set([node.id]);
			while (cur?.parentId && !seen.has(cur.parentId)) {
				const parent = eventById.get(cur.parentId);
				if (!parent || parent.channelId !== node.channelId) break;
				seen.add(parent.id);
				if (parent.rootId) {
					root = parent.rootId;
					break;
				}
				cur = parent;
			}
			if (!root) {
				if (cur && cur.id !== node.id) root = cur.id;
				else if (node.parentId && !node.parentLoaded) root = node.parentId;
				else root = node.id;
			}
		}
		node.threadId = root;
		let cParent = null;
		if (node.parentId && node.parentId !== node.id) {
			const p = eventById.get(node.parentId);
			if (p && p.tsMs <= node.tsMs) cParent = p.id;
		}
		if (!cParent) {
			for (const link of node.citedLinks) if (link.eventId && link.eventId !== node.id) {
				const p = eventById.get(link.eventId);
				if (p && p.tsMs <= node.tsMs) {
					cParent = p.id;
					break;
				}
			}
		}
		if (!cParent) {
			const extras = extraETagsByEvent.get(node.id);
			if (extras) for (const refId of extras) {
				if (refId === node.id) continue;
				const p = eventById.get(refId);
				if (p && p.tsMs <= node.tsMs) {
					cParent = p.id;
					break;
				}
			}
		}
		node.causalParentId = cParent;
		events.push(node);
	}
	events.sort((a, b) => a.tsMs - b.tsMs);
	const childrenByParent = /* @__PURE__ */ new Map();
	for (const ev of events) if (ev.causalParentId) {
		let arr = childrenByParent.get(ev.causalParentId);
		if (!arr) {
			arr = [];
			childrenByParent.set(ev.causalParentId, arr);
		}
		arr.push(ev);
	}
	let maxDepth = 0;
	for (const ev of events) {
		if (!ev.causalParentId) {
			ev.depth = 0;
			ev.cascadeRootId = ev.id;
			continue;
		}
		let depth = 0;
		let cur = ev;
		const seen = /* @__PURE__ */ new Set([ev.id]);
		while (cur?.causalParentId && !seen.has(cur.causalParentId)) {
			const p = eventById.get(cur.causalParentId);
			if (!p) break;
			seen.add(p.id);
			depth++;
			cur = p;
			if (depth >= 48) break;
		}
		ev.depth = depth;
		ev.cascadeRootId = cur ? cur.id : ev.id;
		if (depth > maxDepth) maxDepth = depth;
	}
	for (const [, kids] of childrenByParent) {
		if (kids.length <= 1) continue;
		kids.sort((a, b) => a.tsMs - b.tsMs);
		for (let i = 0; i < kids.length; i++) kids[i].branchOffset = i / (kids.length - 1) - .5;
	}
	for (let i = events.length - 1; i >= 0; i--) {
		const ev = events[i];
		if (ev.causalParentId) {
			const p = eventById.get(ev.causalParentId);
			if (p) p.descendantCount += 1 + ev.descendantCount;
		}
	}
	let cascadeCount = 0;
	let tracedEventCount = 0;
	for (const ev of events) {
		if (ev.depth === 0 && ev.descendantCount > 0) cascadeCount++;
		if (ev.depth > 0 || ev.descendantCount > 0) tracedEventCount++;
	}
	const channelById = /* @__PURE__ */ new Map();
	const threadById = /* @__PURE__ */ new Map();
	const threadMapByChannel = /* @__PURE__ */ new Map();
	const actorByPubkey = /* @__PURE__ */ new Map();
	const ensureChannel = (chId) => {
		let reg = channelById.get(chId);
		if (!reg) {
			reg = {
				id: chId,
				name: resolveChannelName(chId),
				threads: [],
				eventCount: 0,
				humanCount: 0,
				agentCount: 0,
				actors: /* @__PURE__ */ new Set(),
				lastActivityMs: 0,
				typingActors: /* @__PURE__ */ new Set(),
				isCurrent: chId === currentChannelId,
				heat: 0,
				agentRatio: 0,
				sparkHuman: new Array(24).fill(0),
				sparkAgent: new Array(24).fill(0),
				sparkPeak: 0,
				crossLinkCount: 0
			};
			channelById.set(chId, reg);
			threadMapByChannel.set(chId, /* @__PURE__ */ new Map());
		}
		return reg;
	};
	const ensureActor = (pk, knownAgent, knownOwner) => {
		let a = actorByPubkey.get(pk);
		if (!a) {
			const prof = resolveProfile(pk);
			const owner = knownOwner ?? prof.owner ?? null;
			const isAgent = Boolean(knownAgent || prof.isAgent || owner);
			a = {
				pubkey: pk,
				name: prof.name,
				isAgent,
				ownerPubkey: owner,
				ownedAgents: [],
				channels: /* @__PURE__ */ new Set(),
				threads: /* @__PURE__ */ new Set(),
				eventCount: 0,
				lastActivityMs: 0,
				isTyping: false
			};
			actorByPubkey.set(pk, a);
		} else {
			if (knownAgent) a.isAgent = true;
			if (knownOwner && !a.ownerPubkey) a.ownerPubkey = knownOwner;
		}
		return a;
	};
	if (currentChannelId) ensureChannel(currentChannelId);
	let minTsMs = 1e400;
	let maxTsMs = 0;
	for (const ev of events) {
		if (ev.tsMs < minTsMs) minTsMs = ev.tsMs;
		if (ev.tsMs > maxTsMs) maxTsMs = ev.tsMs;
	}
	const sparkEndMs = Math.max(effectiveNowMs, maxTsMs);
	const sparkSpanMs = windowStartMs !== void 0 ? Math.max(36e5, sparkEndMs - windowStartMs) : SPARK_WINDOW_MS;
	const sparkStartMs = sparkEndMs - sparkSpanMs;
	for (const ev of events) {
		const reg = ensureChannel(ev.channelId);
		reg.eventCount++;
		reg.actors.add(ev.pubkey);
		if (ev.tsMs > reg.lastActivityMs) reg.lastActivityMs = ev.tsMs;
		if (ev.tsMs >= sparkStartMs && ev.tsMs <= sparkEndMs) {
			const frac = (ev.tsMs - sparkStartMs) / sparkSpanMs;
			const bin = Math.min(23, Math.max(0, Math.floor(frac * 24)));
			if (ev.isAgent) reg.sparkAgent[bin]++;
			else reg.sparkHuman[bin]++;
		}
		const chThreads = threadMapByChannel.get(ev.channelId);
		const threadKey = `${ev.channelId}:${ev.threadId}`;
		let th = chThreads.get(ev.threadId);
		if (!th) {
			th = {
				id: threadKey,
				channelId: ev.channelId,
				title: ev.preview,
				events: [],
				actors: /* @__PURE__ */ new Set(),
				humanCount: 0,
				agentCount: 0,
				firstActivityMs: ev.tsMs,
				lastActivityMs: ev.tsMs,
				typingPubkeys: /* @__PURE__ */ new Set(),
				energy: 0,
				agentsOnly: true
			};
			chThreads.set(ev.threadId, th);
			threadById.set(th.id, th);
		}
		if (ev.id === ev.threadId) th.title = ev.preview;
		th.events.push(ev);
		th.actors.add(ev.pubkey);
		if (ev.tsMs < th.firstActivityMs) th.firstActivityMs = ev.tsMs;
		if (ev.tsMs > th.lastActivityMs) th.lastActivityMs = ev.tsMs;
		if (ev.audience === "everyone") th.agentsOnly = false;
		const actor = ensureActor(ev.pubkey, ev.isAgent, ev.ownerPubkey);
		actor.channels.add(ev.channelId);
		actor.threads.add(th.id);
		actor.eventCount++;
		if (ev.tsMs > actor.lastActivityMs) actor.lastActivityMs = ev.tsMs;
		if (actor.ownerPubkey) {
			const owner = ensureActor(actor.ownerPubkey, false, null);
			if (!owner.ownedAgents.includes(actor.pubkey)) owner.ownedAgents.push(actor.pubkey);
		}
	}
	let typingCount = 0;
	if (cutoffMs === void 0) for (const sig of typingSignals) {
		if (!sig.channelId || !HEX64$2.test(sig.pubkey)) continue;
		if (effectiveNowMs - sig.atMs > 18e3) continue;
		const reg = ensureChannel(sig.channelId);
		reg.typingActors.add(sig.pubkey);
		if (sig.atMs > reg.lastActivityMs) reg.lastActivityMs = sig.atMs;
		const actor = ensureActor(sig.pubkey);
		actor.isTyping = true;
		actor.channels.add(sig.channelId);
		typingCount++;
		const chThreads = threadMapByChannel.get(sig.channelId);
		let targetThread = sig.threadRootId ? chThreads.get(sig.threadRootId) : void 0;
		if (!targetThread) {
			let latest;
			for (const t of chThreads.values()) if (!latest || t.lastActivityMs > latest.lastActivityMs) latest = t;
			targetThread = latest;
		}
		if (targetThread) {
			targetThread.typingPubkeys.add(sig.pubkey);
			actor.threads.add(targetThread.id);
		}
	}
	const candidateChannels = [];
	const peaks = [];
	for (const reg of channelById.values()) {
		const chThreads = [...threadMapByChannel.get(reg.id)?.values() ?? []].sort((a, b) => a.firstActivityMs - b.firstActivityMs || a.id.localeCompare(b.id));
		reg.threads = chThreads;
		let agentMsgs = 0;
		const chHumans = /* @__PURE__ */ new Set();
		const chAgents = /* @__PURE__ */ new Set();
		for (const th of chThreads) {
			let thHumans = 0;
			let thAgents = 0;
			for (const pk of th.actors) if (actorByPubkey.get(pk)?.isAgent ?? false) {
				thAgents++;
				chAgents.add(pk);
			} else {
				thHumans++;
				chHumans.add(pk);
			}
			for (const ev of th.events) if (ev.isAgent) agentMsgs++;
			th.humanCount = thHumans;
			th.agentCount = thAgents;
			const ageMs = Math.max(0, effectiveNowMs - th.lastActivityMs);
			const recency = Math.exp(-ageMs / 36e5);
			const typingBoost = th.typingPubkeys.size > 0 ? .35 : 0;
			th.energy = Math.min(1, recency * .78 + Math.min(.22, Math.log2(1 + th.events.length) * .06) + typingBoost);
		}
		let peak = 0;
		for (let i = 0; i < 24; i++) {
			if (reg.sparkHuman[i] > peak) peak = reg.sparkHuman[i];
			if (reg.sparkAgent[i] > peak) peak = reg.sparkAgent[i];
		}
		reg.sparkPeak = peak;
		if (peak > 0) peaks.push(peak);
		reg.humanCount = chHumans.size;
		reg.agentCount = chAgents.size;
		reg.agentRatio = reg.eventCount > 0 ? agentMsgs / reg.eventCount : 0;
		const chAgeMs = reg.lastActivityMs > 0 ? Math.max(0, effectiveNowMs - reg.lastActivityMs) : DAY_MS;
		const chRecency = Math.exp(-chAgeMs / 216e5);
		const chVol = Math.min(1, Math.log2(1 + reg.eventCount) / 8);
		reg.heat = Math.min(1, chRecency * .45 + chVol * .55 + (reg.typingActors.size > 0 ? .15 : 0));
		if (reg.eventCount > 0 || reg.typingActors.size > 0 || reg.isCurrent) candidateChannels.push(reg);
	}
	const synapses = [];
	const synapseById = /* @__PURE__ */ new Map();
	const outByEvent = /* @__PURE__ */ new Map();
	const inByEvent = /* @__PURE__ */ new Map();
	const pushSynapse = (s) => {
		if (synapseById.has(s.id)) return;
		synapseById.set(s.id, s);
		synapses.push(s);
		if (s.kind !== "fleet") {
			let o = outByEvent.get(s.fromEventId);
			if (!o) {
				o = [];
				outByEvent.set(s.fromEventId, o);
			}
			o.push(s);
			let i = inByEvent.get(s.toEventId);
			if (!i) {
				i = [];
				inByEvent.set(s.toEventId, i);
			}
			i.push(s);
		}
	};
	for (const ev of events) {
		const toThreadKey = `${ev.channelId}:${ev.threadId}`;
		if (ev.parentId && ev.parentLoaded) {
			const parent = eventById.get(ev.parentId);
			const fromThreadKey = `${parent.channelId}:${parent.threadId}`;
			const crossChannel = parent.channelId !== ev.channelId;
			pushSynapse({
				id: `causal:${parent.id}->${ev.id}`,
				kind: crossChannel ? "citation" : "causal",
				fromChannelId: parent.channelId,
				fromThreadId: fromThreadKey,
				fromEventId: parent.id,
				toChannelId: ev.channelId,
				toThreadId: toThreadKey,
				toEventId: ev.id,
				actorPubkey: ev.pubkey,
				isAgent: ev.isAgent,
				via: ev.via ?? "reply",
				tsMs: ev.tsMs,
				deltaMs: Math.max(0, ev.tsMs - parent.tsMs),
				crossChannel,
				strength: crossChannel ? 1 : ev.via === "request" ? .95 : .72
			});
		}
		const extras = extraETagsByEvent.get(ev.id);
		if (extras) for (const refId of extras) {
			const ref = eventById.get(refId);
			if (!ref || ref.id === ev.parentId) continue;
			const fromThreadKey = `${ref.channelId}:${ref.threadId}`;
			if (fromThreadKey === toThreadKey) continue;
			pushSynapse({
				id: `cite-e:${ref.id}->${ev.id}`,
				kind: "citation",
				fromChannelId: ref.channelId,
				fromThreadId: fromThreadKey,
				fromEventId: ref.id,
				toChannelId: ev.channelId,
				toThreadId: toThreadKey,
				toEventId: ev.id,
				actorPubkey: ev.pubkey,
				isAgent: ev.isAgent,
				via: "citation",
				tsMs: ev.tsMs,
				deltaMs: Math.max(0, ev.tsMs - ref.tsMs),
				crossChannel: ref.channelId !== ev.channelId,
				strength: 1
			});
		}
		for (const link of ev.citedLinks) if (link.eventId && eventById.has(link.eventId)) {
			const ref = eventById.get(link.eventId);
			const fromThreadKey = `${ref.channelId}:${ref.threadId}`;
			if (fromThreadKey === toThreadKey) continue;
			pushSynapse({
				id: `cite-url:${ref.id}->${ev.id}`,
				kind: "citation",
				fromChannelId: ref.channelId,
				fromThreadId: fromThreadKey,
				fromEventId: ref.id,
				toChannelId: ev.channelId,
				toThreadId: toThreadKey,
				toEventId: ev.id,
				actorPubkey: ev.pubkey,
				isAgent: ev.isAgent,
				via: "citation",
				tsMs: ev.tsMs,
				deltaMs: Math.max(0, ev.tsMs - ref.tsMs),
				crossChannel: ref.channelId !== ev.channelId,
				strength: 1
			});
		} else if (link.channelId && channelById.has(link.channelId) && link.channelId !== ev.channelId) {
			const targetCh = channelById.get(link.channelId);
			const targetTh = targetCh?.threads[targetCh.threads.length - 1];
			if (targetTh) pushSynapse({
				id: `cite-ch:${targetTh.id}->${ev.id}`,
				kind: "citation",
				fromChannelId: link.channelId,
				fromThreadId: targetTh.id,
				fromEventId: targetTh.events[0]?.id ?? ev.id,
				toChannelId: ev.channelId,
				toThreadId: toThreadKey,
				toEventId: ev.id,
				actorPubkey: ev.pubkey,
				isAgent: ev.isAgent,
				via: "citation",
				tsMs: ev.tsMs,
				deltaMs: 0,
				crossChannel: true,
				strength: .92
			});
		}
	}
	const lastEventByActor = /* @__PURE__ */ new Map();
	for (const ev of events) {
		const prev = lastEventByActor.get(ev.pubkey);
		lastEventByActor.set(ev.pubkey, ev);
		if (!prev) continue;
		const fromThreadKey = `${prev.channelId}:${prev.threadId}`;
		const toThreadKey = `${ev.channelId}:${ev.threadId}`;
		if (fromThreadKey === toThreadKey) continue;
		const deltaMs = ev.tsMs - prev.tsMs;
		const crossChannel = prev.channelId !== ev.channelId;
		if (deltaMs < 0 || deltaMs > (crossChannel ? BRIDGE_CROSS_CHANNEL_MAX_MS : BRIDGE_SAME_CHANNEL_MAX_MS)) continue;
		pushSynapse({
			id: `bridge:${prev.id}->${ev.id}`,
			kind: "bridge",
			fromChannelId: prev.channelId,
			fromThreadId: fromThreadKey,
			fromEventId: prev.id,
			toChannelId: ev.channelId,
			toThreadId: toThreadKey,
			toEventId: ev.id,
			actorPubkey: ev.pubkey,
			isAgent: ev.isAgent,
			via: "bridge",
			tsMs: ev.tsMs,
			deltaMs,
			crossChannel,
			strength: crossChannel ? Math.max(.4, .85 - deltaMs / (BRIDGE_CROSS_CHANNEL_MAX_MS * 1.4)) : .42
		});
	}
	for (const actor of actorByPubkey.values()) {
		if (!actor.isAgent || !actor.ownerPubkey) continue;
		const owner = actorByPubkey.get(actor.ownerPubkey);
		if (!owner || !owner.threads.size || !actor.threads.size) continue;
		let ownerLatestEv = null;
		for (const thId of owner.threads) {
			const th = threadById.get(thId);
			const last = th?.events[th.events.length - 1];
			if (last && (!ownerLatestEv || last.tsMs > ownerLatestEv.tsMs)) ownerLatestEv = last;
		}
		if (!ownerLatestEv) continue;
		const fromThKey = `${ownerLatestEv.channelId}:${ownerLatestEv.threadId}`;
		const latestByChannel = /* @__PURE__ */ new Map();
		for (const thId of actor.threads) {
			const th = threadById.get(thId);
			const last = th?.events[th.events.length - 1];
			if (!last || last.channelId === ownerLatestEv.channelId) continue;
			const cur = latestByChannel.get(last.channelId);
			if (!cur || last.tsMs > cur.tsMs) latestByChannel.set(last.channelId, last);
		}
		for (const agentEv of latestByChannel.values()) {
			const toThKey = `${agentEv.channelId}:${agentEv.threadId}`;
			pushSynapse({
				id: `fleet:${owner.pubkey}:${actor.pubkey}:${agentEv.channelId}`,
				kind: "fleet",
				fromChannelId: ownerLatestEv.channelId,
				fromThreadId: fromThKey,
				fromEventId: ownerLatestEv.id,
				toChannelId: agentEv.channelId,
				toThreadId: toThKey,
				toEventId: agentEv.id,
				actorPubkey: actor.pubkey,
				isAgent: true,
				via: "fleet",
				tsMs: agentEv.tsMs,
				deltaMs: Math.abs(agentEv.tsMs - ownerLatestEv.tsMs),
				crossChannel: true,
				strength: .55
			});
		}
	}
	const bundleMap = /* @__PURE__ */ new Map();
	let citationLinkCount = 0;
	for (const s of synapses) {
		if (!s.crossChannel) continue;
		const [a, b] = s.fromChannelId < s.toChannelId ? [s.fromChannelId, s.toChannelId] : [s.toChannelId, s.fromChannelId];
		const key = `${a}|${b}`;
		let bundle = bundleMap.get(key);
		if (!bundle) {
			bundle = {
				key,
				fromChannelId: s.fromChannelId,
				toChannelId: s.toChannelId,
				citationCount: 0,
				bridgeCount: 0,
				fleetCount: 0,
				sharedActors: [],
				synapses: [],
				lastTsMs: s.tsMs,
				strongestKind: s.kind === "citation" ? "citation" : s.kind === "bridge" ? "bridge" : "fleet"
			};
			bundleMap.set(key, bundle);
		}
		bundle.synapses.push(s);
		if (s.kind === "citation") {
			bundle.citationCount++;
			citationLinkCount++;
			bundle.strongestKind = "citation";
		} else if (s.kind === "bridge") {
			bundle.bridgeCount++;
			if (bundle.strongestKind !== "citation") bundle.strongestKind = "bridge";
		} else if (s.kind === "fleet") bundle.fleetCount++;
		if (s.tsMs > bundle.lastTsMs) {
			bundle.lastTsMs = s.tsMs;
			bundle.fromChannelId = s.fromChannelId;
			bundle.toChannelId = s.toChannelId;
		}
		if (!bundle.sharedActors.includes(s.actorPubkey)) bundle.sharedActors.push(s.actorPubkey);
	}
	const bundles = [...bundleMap.values()].sort((a, b) => b.lastTsMs - a.lastTsMs);
	for (const b of bundles) {
		const ca = channelById.get(b.fromChannelId);
		const cb = channelById.get(b.toChannelId);
		if (ca) ca.crossLinkCount++;
		if (cb) cb.crossLinkCount++;
	}
	const prevSet = new Set(prevChannelOrder ?? []);
	const keptPool = [...candidateChannels].sort((a, b) => {
		const aPinned = a.isCurrent || prevSet.has(a.id);
		if (aPinned !== (b.isCurrent || prevSet.has(b.id))) return aPinned ? -1 : 1;
		return b.eventCount - a.eventCount || b.heat - a.heat || a.name.localeCompare(b.name);
	});
	const orderedChannels = orderChannelsStationary(Number.isFinite(maxChannels) ? keptPool.slice(0, maxChannels) : keptPool, bundles, prevChannelOrder);
	const channelOrder = orderedChannels.map((c) => c.id);
	peaks.sort((a, b) => a - b);
	const p90 = peaks.length ? peaks[Math.min(peaks.length - 1, Math.floor(peaks.length * .9))] : 1;
	const sparkScaleMax = Math.max(2, p90);
	let humanCount = 0;
	let agentCount = 0;
	for (const a of actorByPubkey.values()) if (a.isAgent) agentCount++;
	else humanCount++;
	return {
		channels: orderedChannels,
		channelById,
		channelOrder,
		threads: [...threadById.values()],
		threadById,
		events,
		eventById,
		synapses,
		synapseById,
		outByEvent,
		inByEvent,
		crossChannelBundles: bundles,
		actorByPubkey,
		sparkScaleMax,
		minTsMs: Number.isFinite(minTsMs) ? minTsMs : effectiveNowMs - DAY_MS,
		maxTsMs: maxTsMs || effectiveNowMs,
		maxDepth,
		cascadeCount,
		tracedEventCount,
		totalEvents: events.length,
		activeChannelCount: channelById.size,
		crossChannelCount: bundles.length,
		citationLinkCount,
		humanCount,
		agentCount,
		typingCount
	};
}
/**
* Trace the causal pathway from any clicked or hovered eventId or threadId.
* Default (`includeBridges: false`) follows STRICT verifiable causality only:
* `buzz:request`, NIP-10 replies/roots, and explicit `buzz://` cross-channel citations.
* Enabling `includeBridges: true` layers in 1-hop cross-channel actor bridges.
*/
function traceCausalPathway(graph, focus, resolveName, opts) {
	const includeBridges = Boolean(opts?.includeBridges);
	let seedEvent;
	if (focus.eventId) seedEvent = graph.eventById.get(focus.eventId);
	if (!seedEvent && focus.threadId) {
		const th = graph.threadById.get(focus.threadId);
		if (th && th.events.length) seedEvent = th.events[th.events.length - 1];
	}
	if (!seedEvent) return null;
	const focusThreadKey = `${seedEvent.channelId}:${seedEvent.threadId}`;
	const { outByEvent, inByEvent } = graph;
	const eventIds = /* @__PURE__ */ new Set([seedEvent.id]);
	const synapseIds = /* @__PURE__ */ new Set();
	const availableBridgeSynapses = /* @__PURE__ */ new Set();
	if (!focus.eventId && focus.threadId) {
		const th = graph.threadById.get(focus.threadId);
		if (th) for (const ev of th.events) eventIds.add(ev.id);
	}
	const upQueue = [...eventIds].map((id) => ({
		id,
		bridgeHops: 0
	}));
	const upSeen = new Set(eventIds);
	while (upQueue.length && eventIds.size < 64) {
		const cur = upQueue.shift();
		const incoming = inByEvent.get(cur.id) ?? [];
		for (const s of incoming) {
			if (s.kind === "bridge") {
				if (!s.crossChannel || s.deltaMs > 72e4) continue;
				availableBridgeSynapses.add(s.id);
				if (!includeBridges || cur.bridgeHops >= 1) continue;
			}
			synapseIds.add(s.id);
			if (!upSeen.has(s.fromEventId)) {
				upSeen.add(s.fromEventId);
				eventIds.add(s.fromEventId);
				upQueue.push({
					id: s.fromEventId,
					bridgeHops: cur.bridgeHops + (s.kind === "bridge" ? 1 : 0)
				});
			}
		}
	}
	const downQueue = [...eventIds].map((id) => ({
		id,
		bridgeHops: 0
	}));
	const downSeen = new Set(eventIds);
	while (downQueue.length && eventIds.size < 80) {
		const cur = downQueue.shift();
		const outgoing = outByEvent.get(cur.id) ?? [];
		for (const s of outgoing) {
			if (s.kind === "bridge") {
				if (!s.crossChannel || s.deltaMs > 72e4) continue;
				availableBridgeSynapses.add(s.id);
				if (!includeBridges || cur.bridgeHops >= 1) continue;
			}
			synapseIds.add(s.id);
			if (!downSeen.has(s.toEventId)) {
				downSeen.add(s.toEventId);
				eventIds.add(s.toEventId);
				downQueue.push({
					id: s.toEventId,
					bridgeHops: cur.bridgeHops + (s.kind === "bridge" ? 1 : 0)
				});
			}
		}
	}
	for (const id of eventIds) {
		const outgoing = outByEvent.get(id);
		if (!outgoing) continue;
		for (const s of outgoing) {
			if (s.kind === "bridge" && !includeBridges) continue;
			if (eventIds.has(s.toEventId)) synapseIds.add(s.id);
		}
	}
	const pathwaySynapses = [];
	for (const sid of synapseIds) {
		const s = graph.synapseById.get(sid);
		if (s) pathwaySynapses.push(s);
	}
	const ordered = [...eventIds].map((id) => graph.eventById.get(id)).filter((e) => Boolean(e)).sort((a, b) => a.tsMs - b.tsMs);
	const threadIds = /* @__PURE__ */ new Set();
	const channelIds = /* @__PURE__ */ new Set();
	const channelFirstStep = /* @__PURE__ */ new Map();
	ordered.forEach((ev, i) => {
		threadIds.add(`${ev.channelId}:${ev.threadId}`);
		channelIds.add(ev.channelId);
		if (!channelFirstStep.has(ev.channelId)) channelFirstStep.set(ev.channelId, i + 1);
	});
	const earliest = ordered[0];
	const missingParentId = earliest?.parentId && !earliest.parentLoaded ? earliest.parentId : null;
	const indexByEventId = /* @__PURE__ */ new Map();
	ordered.forEach((ev, idx) => indexByEventId.set(ev.id, idx + 1));
	let crossChannelHops = 0;
	const steps = ordered.map((ev, i) => {
		const prev = i > 0 ? ordered[i - 1] : null;
		const crossChannelFromPrev = Boolean(prev && prev.channelId !== ev.channelId);
		if (crossChannelFromPrev) crossChannelHops++;
		const chName = graph.channelById.get(ev.channelId)?.name ?? ev.channelId.slice(0, 8);
		const actorName = resolveName(ev.pubkey);
		const incomingInTrace = (inByEvent.get(ev.id) ?? []).find((s) => synapseIds.has(s.id));
		const isBridgeStep = incomingInTrace?.kind === "bridge";
		let relation = "replied";
		let relationLabel = "replied";
		if (i === 0) {
			relation = "origin";
			relationLabel = "origin";
		} else if (incomingInTrace?.kind === "citation") {
			relation = "cited";
			relationLabel = crossChannelFromPrev ? "cited across channels" : "cited thread";
		} else if (incomingInTrace?.kind === "bridge") {
			relation = "bridged";
			relationLabel = crossChannelFromPrev ? "actor bridge" : "shifted thread";
		} else if (ev.via === "request" || ev.isAgent && incomingInTrace?.via === "request") {
			relation = "agent-replied";
			relationLabel = "agent answered";
		} else if (!ev.isAgent && ev.mentions.some((m) => graph.actorByPubkey.get(m)?.isAgent)) {
			relation = "asked-agent";
			relationLabel = "prompted agent";
		} else if (ev.isAgent) {
			relation = "agent-replied";
			relationLabel = ev.audience === "agents" ? "agent whisper" : "agent replied";
		}
		const parentEv = incomingInTrace ? graph.eventById.get(incomingInTrace.fromEventId) : prev;
		const deltaMs = i === 0 || !parentEv ? null : Math.max(0, ev.tsMs - parentEv.tsMs);
		const causalParentEv = incomingInTrace ? graph.eventById.get(incomingInTrace.fromEventId) ?? null : null;
		const parentEventId = causalParentEv ? causalParentEv.id : null;
		const parentStepIndex = parentEventId ? indexByEventId.get(parentEventId) ?? null : null;
		const parentActorName = causalParentEv ? resolveName(causalParentEv.pubkey) : null;
		return {
			index: i + 1,
			event: ev,
			channelName: chName,
			actorName,
			relation,
			relationLabel,
			deltaMs,
			isSelected: ev.id === seedEvent.id,
			crossChannelFromPrev,
			isBridgeStep,
			parentEventId,
			parentStepIndex,
			parentActorName
		};
	});
	const spanMs = ordered.length >= 2 ? Math.max(0, ordered[ordered.length - 1].tsMs - ordered[0].tsMs) : 0;
	const seenActors = /* @__PURE__ */ new Set();
	let humanActorCount = 0;
	let agentActorCount = 0;
	for (const ev of ordered) {
		if (seenActors.has(ev.pubkey)) continue;
		seenActors.add(ev.pubkey);
		if (ev.isAgent) agentActorCount++;
		else humanActorCount++;
	}
	return {
		focusEventId: seedEvent.id,
		focusThreadId: focusThreadKey,
		includeBridges,
		availableBridgeCount: availableBridgeSynapses.size,
		steps,
		eventIds,
		threadIds,
		channelIds,
		channelFirstStep,
		synapseIds,
		synapses: pathwaySynapses,
		humanActorCount,
		agentActorCount,
		spanMs,
		crossChannelHops,
		missingParentId
	};
}
/**
* Compute a Mind / Fleet focus overlay (e.g. "My Fleet" or following any person/agent).
*/
function computeMindFocus(graph, rootPubkey, opts) {
	const actorPubkeys = /* @__PURE__ */ new Set([rootPubkey]);
	const root = graph.actorByPubkey.get(rootPubkey);
	if (opts.includeFleet) {
		if (root?.isAgent && root.ownerPubkey) {
			actorPubkeys.add(root.ownerPubkey);
			const owner = graph.actorByPubkey.get(root.ownerPubkey);
			if (owner) for (const ag of owner.ownedAgents) actorPubkeys.add(ag);
		} else for (const a of graph.actorByPubkey.values()) if (a.ownerPubkey === rootPubkey) actorPubkeys.add(a.pubkey);
	}
	const channelIds = /* @__PURE__ */ new Set();
	const threadIds = /* @__PURE__ */ new Set();
	const eventIds = /* @__PURE__ */ new Set();
	const synapseIds = /* @__PURE__ */ new Set();
	for (const ev of graph.events) if (actorPubkeys.has(ev.pubkey) || ev.mentions.some((m) => actorPubkeys.has(m)) || ev.ownerPubkey !== null && actorPubkeys.has(ev.ownerPubkey)) {
		eventIds.add(ev.id);
		threadIds.add(`${ev.channelId}:${ev.threadId}`);
		channelIds.add(ev.channelId);
	}
	for (const ch of graph.channels) for (const pk of ch.typingActors) if (actorPubkeys.has(pk)) channelIds.add(ch.id);
	for (const s of graph.synapses) if (actorPubkeys.has(s.actorPubkey) || eventIds.has(s.fromEventId) && eventIds.has(s.toEventId) || s.kind === "fleet" && (actorPubkeys.has(s.actorPubkey) || eventIds.has(s.fromEventId))) {
		synapseIds.add(s.id);
		channelIds.add(s.fromChannelId);
		channelIds.add(s.toChannelId);
		threadIds.add(s.fromThreadId);
		threadIds.add(s.toThreadId);
	}
	return {
		rootPubkey,
		label: opts.label,
		isFleet: opts.includeFleet,
		actorPubkeys,
		channelIds,
		threadIds,
		eventIds,
		synapseIds
	};
}
function formatDuration(ms) {
	if (ms < 1e3) return `${Math.max(0, Math.round(ms))}ms`;
	const sec = ms / 1e3;
	if (sec < 60) return sec < 10 ? `${sec.toFixed(1)}s` : `${Math.round(sec)}s`;
	const min = Math.floor(sec / 60);
	const remSec = Math.round(sec % 60);
	if (min < 60) return remSec > 0 ? `${min}m ${remSec}s` : `${min}m`;
	const hr = Math.floor(min / 60);
	const remMin = min % 60;
	return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}
function formatClock(tsMs) {
	const d = new Date(tsMs);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}
function formatHourMin(tsMs) {
	const d = new Date(tsMs);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
/** Local calendar midnight (00:00:00.000) of the day containing `tsMs`. */
function localDayStartMs(tsMs) {
	const d = new Date(tsMs);
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}
/** Shift a local calendar day start by `deltaDays` (DST-safe). */
function shiftLocalDayMs(dayStartMs, deltaDays) {
	const d = new Date(dayStartMs);
	d.setHours(0, 0, 0, 0);
	d.setDate(d.getDate() + deltaDays);
	return d.getTime();
}
/** Exclusive end of a local calendar day (next day's 00:00:00.000, DST-safe). */
function localDayEndMs(dayStartMs) {
	return shiftLocalDayMs(dayStartMs, 1);
}
/** Stable local YYYY-MM-DD key for per-day caching. */
function localDayKey(dayStartMs) {
	const d = new Date(dayStartMs);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
var WEEKDAYS_SHORT = [
	"Sun",
	"Mon",
	"Tue",
	"Wed",
	"Thu",
	"Fri",
	"Sat"
];
var MONTHS_SHORT = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec"
];
function formatDayLabel(dayStartMs, nowMs) {
	const todayStart = localDayStartMs(nowMs);
	const yesterdayStart = shiftLocalDayMs(todayStart, -1);
	const key = localDayKey(dayStartMs);
	const isToday = key === localDayKey(todayStart);
	const isYesterday = key === localDayKey(yesterdayStart);
	const d = new Date(dayStartMs);
	const nowD = new Date(nowMs);
	const wd = WEEKDAYS_SHORT[d.getDay()];
	const mon = MONTHS_SHORT[d.getMonth()];
	const num = d.getDate();
	const datePart = d.getFullYear() === nowD.getFullYear() ? `${mon} ${num}` : `${mon} ${num}, ${d.getFullYear()}`;
	if (isToday) return {
		short: `Today · ${datePart}`,
		dial: "Today",
		full: `Today · ${wd}, ${datePart}`,
		isToday: true,
		isYesterday: false
	};
	if (isYesterday) return {
		short: `${wd} ${datePart}`,
		dial: `${wd} ${num}`,
		full: `Yesterday · ${wd}, ${datePart}`,
		isToday: false,
		isYesterday: true
	};
	return {
		short: `${wd} ${datePart}`,
		dial: `${mon} ${num}`,
		full: `${wd}, ${datePart}`,
		isToday: false,
		isYesterday: false
	};
}
var TRACE_TYPE_ORDER = [
	"all",
	"cross",
	"swarm",
	"deep",
	"agent",
	"human",
	"standalone"
];
var TRACE_TYPE_META = {
	all: {
		key: "all",
		label: "All traces",
		shortLabel: "All",
		description: "Every Nostr event and strict causal trace in this 24-hour plate."
	},
	cross: {
		key: "cross",
		label: "Cross-channel",
		shortLabel: "Cross-Ch",
		description: "Traces spanning two or more channels via explicit buzz:// citation links."
	},
	swarm: {
		key: "swarm",
		label: "Agent swarm",
		shortLabel: "Swarm",
		description: "Multi-agent orchestration (2+ agents, agents-only handoffs, or agent fan-out)."
	},
	deep: {
		key: "deep",
		label: "Deep cascade",
		shortLabel: "Deep",
		description: "Long strict causal chains reaching depth 3+ (4 or more linked steps deep)."
	},
	agent: {
		key: "agent",
		label: "Human ↔ Agent",
		shortLabel: "Agent",
		description: "Focused 1-agent turn or dialogue with a human participant."
	},
	human: {
		key: "human",
		label: "Human thread",
		shortLabel: "Human",
		description: "Conversation strictly between human participants with no agent events."
	},
	standalone: {
		key: "standalone",
		label: "Standalone",
		shortLabel: "Solo",
		description: "Single unlinked root event with no replies or citations in this day."
	}
};
function classifyEventsGroup(events) {
	if (events.length <= 1) {
		const maxDepth = events[0]?.depth ?? 0;
		return {
			primary: "standalone",
			label: TRACE_TYPE_META.standalone.label,
			tags: ["standalone"],
			maxDepth
		};
	}
	const channelIds = /* @__PURE__ */ new Set();
	const agentPubkeys = /* @__PURE__ */ new Set();
	const humanPubkeys = /* @__PURE__ */ new Set();
	const agentChildrenByParent = /* @__PURE__ */ new Map();
	let hasAgentsAudience = false;
	let minDepth = 1e400;
	let maxDepth = 0;
	for (const ev of events) {
		channelIds.add(ev.channelId);
		if (ev.isAgent) {
			agentPubkeys.add(ev.pubkey);
			if (ev.causalParentId) agentChildrenByParent.set(ev.causalParentId, (agentChildrenByParent.get(ev.causalParentId) ?? 0) + 1);
		} else humanPubkeys.add(ev.pubkey);
		if (ev.audience === "agents") hasAgentsAudience = true;
		if (ev.depth < minDepth) minDepth = ev.depth;
		if (ev.depth > maxDepth) maxDepth = ev.depth;
	}
	let maxAgentFanout = 0;
	for (const n of agentChildrenByParent.values()) if (n > maxAgentFanout) maxAgentFanout = n;
	const relDepth = Number.isFinite(minDepth) ? Math.max(0, maxDepth - minDepth) : maxDepth;
	const isCross = channelIds.size >= 2;
	const isSwarm = agentPubkeys.size >= 2 || hasAgentsAudience || maxAgentFanout >= 2;
	const isDeep = relDepth >= 3;
	const isHumanOnly = agentPubkeys.size === 0;
	const isSingleAgent = !isSwarm && agentPubkeys.size >= 1;
	const tags = [];
	if (isCross) tags.push("cross");
	if (isSwarm) tags.push("swarm");
	if (isDeep) tags.push("deep");
	if (isSingleAgent) tags.push("agent");
	if (isHumanOnly) tags.push("human");
	if (tags.length === 0) tags.push(humanPubkeys.size > 0 && agentPubkeys.size === 0 ? "human" : "agent");
	const primary = tags[0];
	return {
		primary,
		label: TRACE_TYPE_META[primary].label,
		tags,
		maxDepth: relDepth
	};
}
function classifyPathwayArchetype(pathway) {
	return classifyEventsGroup(pathway.steps.map((s) => s.event));
}
/**
* Partition the whole day's graph into strict causal connected components
* (causal + citation edges only — never heuristic bridges) and index every
* event and synapse by TraceTypeKey for instant toolbar filtering.
*/
function classifyGraphTraces(graph) {
	const counts = {
		all: 0,
		cross: 0,
		swarm: 0,
		deep: 0,
		agent: 0,
		human: 0,
		standalone: 0
	};
	const eventIdsByType = {
		all: /* @__PURE__ */ new Set(),
		cross: /* @__PURE__ */ new Set(),
		swarm: /* @__PURE__ */ new Set(),
		deep: /* @__PURE__ */ new Set(),
		agent: /* @__PURE__ */ new Set(),
		human: /* @__PURE__ */ new Set(),
		standalone: /* @__PURE__ */ new Set()
	};
	const synapseIdsByType = {
		all: /* @__PURE__ */ new Set(),
		cross: /* @__PURE__ */ new Set(),
		swarm: /* @__PURE__ */ new Set(),
		deep: /* @__PURE__ */ new Set(),
		agent: /* @__PURE__ */ new Set(),
		human: /* @__PURE__ */ new Set(),
		standalone: /* @__PURE__ */ new Set()
	};
	const primaryByEvent = /* @__PURE__ */ new Map();
	const tagsByEvent = /* @__PURE__ */ new Map();
	const visited = /* @__PURE__ */ new Set();
	for (const seed of graph.events) {
		if (visited.has(seed.id)) continue;
		const compEvents = [];
		const compSynapses = /* @__PURE__ */ new Set();
		const queue = [seed];
		visited.add(seed.id);
		while (queue.length > 0) {
			const cur = queue.shift();
			compEvents.push(cur);
			const outs = graph.outByEvent.get(cur.id) ?? [];
			for (const s of outs) {
				if (s.kind !== "causal" && s.kind !== "citation") continue;
				compSynapses.add(s.id);
				if (!visited.has(s.toEventId)) {
					const next = graph.eventById.get(s.toEventId);
					if (next) {
						visited.add(next.id);
						queue.push(next);
					}
				}
			}
			const ins = graph.inByEvent.get(cur.id) ?? [];
			for (const s of ins) {
				if (s.kind !== "causal" && s.kind !== "citation") continue;
				compSynapses.add(s.id);
				if (!visited.has(s.fromEventId)) {
					const prev = graph.eventById.get(s.fromEventId);
					if (prev) {
						visited.add(prev.id);
						queue.push(prev);
					}
				}
			}
		}
		const arch = classifyEventsGroup(compEvents);
		counts.all += 1;
		for (const ev of compEvents) {
			eventIdsByType.all.add(ev.id);
			primaryByEvent.set(ev.id, arch.primary);
			tagsByEvent.set(ev.id, arch.tags);
		}
		for (const sid of compSynapses) synapseIdsByType.all.add(sid);
		for (const t of arch.tags) {
			counts[t] += 1;
			for (const ev of compEvents) eventIdsByType[t].add(ev.id);
			for (const sid of compSynapses) synapseIdsByType[t].add(sid);
		}
	}
	return {
		counts,
		eventIdsByType,
		synapseIdsByType,
		primaryByEvent,
		tagsByEvent
	};
}
var CODE_FENCE_RE = /```/g;
var HTTP_URL_RE = /\bhttps?:\/\/[^\s<>)\]"']+/gi;
/**
* Compute a zero-prose structural fingerprint of a Nostr event's content and
* attachments — safe for public screenshots and demos without exposing message body text.
*/
function describeContentShape(ev) {
	const trimmed = (ev.content ?? "").trim();
	const chars = trimmed.length;
	const words = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
	const lines = trimmed ? trimmed.split(/\r?\n/).length : 0;
	const fenceMatches = trimmed.match(CODE_FENCE_RE);
	const codeBlocks = fenceMatches ? Math.floor(fenceMatches.length / 2) : 0;
	const urlMatches = trimmed.match(HTTP_URL_RE);
	const urls = urlMatches ? urlMatches.length : 0;
	const buzzLinks = ev.citedLinks.length;
	const mediaCount = ev.event.tags.filter((t) => t[0] === "imeta").length;
	const mentionCount = ev.mentions.length;
	const reactionTotal = ev.reactions.reduce((acc, r) => acc + r.count, 0);
	const parts = [];
	parts.push(chars > 0 ? `${chars} ch` : "empty");
	if (codeBlocks > 0) parts.push(`${codeBlocks} code`);
	if (mediaCount > 0) parts.push(`${mediaCount} media`);
	if (buzzLinks > 0) parts.push(`${buzzLinks} cite`);
	if (urls > 0) parts.push(`${urls} url`);
	if (mentionCount > 0) parts.push(`${mentionCount} @p`);
	if (reactionTotal > 0) parts.push(`${reactionTotal} rxn`);
	return {
		chars,
		words,
		lines,
		codeBlocks,
		urls,
		buzzLinks,
		mediaCount,
		mentionCount,
		reactionTotal,
		summary: parts.join(" · ")
	};
}
/**
* Summarize Nostr protocol tags on an event without leaking sensitive strings.
*/
function describeEventTags(ev, opts) {
	const out = [];
	const tags = ev.event.tags;
	const shortId = (id, kind) => {
		if (opts?.redact) {
			if (kind === "ch" && opts.redactChannel) return opts.redactChannel(id);
			if (kind === "ev" && opts.redactEvent) return opts.redactEvent(id);
			return "····";
		}
		return id.slice(0, 6);
	};
	let pCount = 0;
	let imetaCount = 0;
	let hasMs = false;
	let hasAuth = false;
	let sawRequest = false;
	let sawReply = false;
	let sawRoot = false;
	let sawQ = false;
	for (const t of tags) {
		const k = t[0];
		if (!k) continue;
		if (k === "h" && t[1]) out.push({
			key: "h",
			value: t[1],
			display: `h:${shortId(t[1], "ch")}`
		});
		else if (k === "buzz:request" && t[1] && !sawRequest) {
			sawRequest = true;
			out.push({
				key: "buzz:request",
				value: t[1],
				display: `req→${shortId(t[1], "ev")}`
			});
		} else if (k === "e" && t[1]) {
			const marker = t[3];
			if (marker === "reply" && !sawReply) {
				sawReply = true;
				out.push({
					key: "e:reply",
					value: t[1],
					display: `reply→${shortId(t[1], "ev")}`
				});
			} else if (marker === "root" && !sawRoot) {
				sawRoot = true;
				out.push({
					key: "e:root",
					value: t[1],
					display: `root→${shortId(t[1], "ev")}`
				});
			} else if (!marker && !sawReply && !sawRoot) {
				sawReply = true;
				out.push({
					key: "e",
					value: t[1],
					display: `e→${shortId(t[1], "ev")}`
				});
			}
		} else if (k === "q" && t[1] && !sawQ) {
			sawQ = true;
			out.push({
				key: "q",
				value: t[1],
				display: `q→${shortId(t[1], "ev")}`
			});
		} else if (k === "p") pCount += 1;
		else if (k === "audience" && t[1]) out.push({
			key: "audience",
			value: t[1],
			display: `aud:${t[1]}`
		});
		else if (k === "imeta") imetaCount += 1;
		else if (k === "auth") hasAuth = true;
		else if (k === "ms") hasMs = true;
	}
	if (pCount > 0) out.push({
		key: "p",
		display: `p×${pCount}`
	});
	if (imetaCount > 0) out.push({
		key: "imeta",
		display: `imeta×${imetaCount}`
	});
	if (hasAuth) out.push({
		key: "auth",
		display: "auth"
	});
	if (hasMs) out.push({
		key: "ms",
		display: "ms"
	});
	return out;
}
/**
* Deterministic public-safe pseudonymizer for screen-sharing and demos.
* Preserves graph topology, human/agent roles, and identity consistency across
* channels and traces without exposing real channel names, usernames, or event hashes.
*/
function createRedactionMap(graph) {
	const chMap = /* @__PURE__ */ new Map();
	const chShortMap = /* @__PURE__ */ new Map();
	let chSeq = 0;
	for (const cid of graph.channelOrder) {
		chSeq += 1;
		const code = `ch-${String(chSeq).padStart(2, "0")}`;
		chMap.set(cid, code);
		chShortMap.set(cid, code);
	}
	for (const ch of graph.channels) if (!chMap.has(ch.id)) {
		chSeq += 1;
		const code = `ch-${String(chSeq).padStart(2, "0")}`;
		chMap.set(ch.id, code);
		chShortMap.set(ch.id, code);
	}
	const actorMap = /* @__PURE__ */ new Map();
	const actors = [...graph.actorByPubkey.values()].sort((a, b) => b.eventCount - a.eventCount || a.pubkey.localeCompare(b.pubkey));
	let humanSeq = 0;
	let agentSeq = 0;
	for (const a of actors) if (a.isAgent) {
		agentSeq += 1;
		actorMap.set(a.pubkey, `Agent ${String(agentSeq).padStart(2, "0")}`);
	} else {
		humanSeq += 1;
		actorMap.set(a.pubkey, `Human ${String(humanSeq).padStart(2, "0")}`);
	}
	const evMap = /* @__PURE__ */ new Map();
	graph.events.forEach((ev, idx) => {
		evMap.set(ev.id, `ev-${String(idx + 1).padStart(3, "0")}`);
	});
	return {
		channelName(channelId) {
			let label = chMap.get(channelId);
			if (!label) {
				chSeq += 1;
				label = `ch-${String(chSeq).padStart(2, "0")}`;
				chMap.set(channelId, label);
				chShortMap.set(channelId, label);
			}
			return label;
		},
		channelShort(channelId) {
			return chShortMap.get(channelId) ?? this.channelName(channelId);
		},
		actorName(pubkey, isAgent) {
			let label = actorMap.get(pubkey);
			if (!label) {
				if (isAgent) {
					agentSeq += 1;
					label = `Agent ${String(agentSeq).padStart(2, "0")}`;
				} else {
					humanSeq += 1;
					label = `Human ${String(humanSeq).padStart(2, "0")}`;
				}
				actorMap.set(pubkey, label);
			}
			return label;
		},
		eventId(id) {
			return evMap.get(id) ?? "ev-···";
		}
	};
}
// src/art-trace-plates.ts
function getPlateTheme(light) {
	if (light) return {
		light: true,
		paper: "#ffffff",
		ink: "#141414",
		inkRgb: "20, 20, 20",
		agent: "#b57400",
		agentRgb: "181, 116, 0",
		cite: "#0969da",
		citeRgb: "9, 105, 218",
		now: "#d2462f",
		nowRgb: "210, 70, 47"
	};
	return {
		light: false,
		paper: "#000000",
		ink: "#f2f2f2",
		inkRgb: "242, 242, 242",
		agent: "#ffd400",
		agentRgb: "255, 212, 0",
		cite: "#8299b0",
		citeRgb: "130, 153, 176",
		now: "#ff5a3c",
		nowRgb: "255, 90, 60"
	};
}
var FONT_MONO = "ui-monospace, \"SF Mono\", Menlo, monospace";
var CELL_SIZE = 24;
function cellKey(cx, cy) {
	return cx + 4096 << 14 | cy + 4096 & 16383;
}
/** Local time-of-day angle matching Coronagraph: 00:00 at top (-PI/2), clockwise through 06, 12, 18. */
function clockAngle(tsMs) {
	const d = new Date(tsMs);
	return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1e3) / 86400 * Math.PI * 2 - Math.PI / 2;
}
function buildTimeTicks(startMs, endMs, left, right, dayStartMs, dayEndMs) {
	const spanMs = Math.max(1e3, endMs - startMs);
	const width = Math.max(1, right - left);
	if (Math.abs(startMs - dayStartMs) < 1e3 && Math.abs(endMs - dayEndMs) < 1e3 && new Date(dayStartMs).getHours() === 0 && new Date(dayStartMs).getMinutes() === 0) {
		const stepHours = width < 440 ? 6 : width < 640 ? 4 : 3;
		const ticks = [];
		for (let h = 0; h <= 24; h += stepHours) {
			let t;
			if (h === 0) t = dayStartMs;
			else if (h === 24) t = dayEndMs;
			else {
				const d = new Date(dayStartMs);
				d.setHours(h, 0, 0, 0);
				t = d.getTime();
			}
			const x = left + (t - startMs) / spanMs * width;
			ticks.push({
				tsMs: t,
				x,
				label: h === 24 ? "24:00" : `${String(h).padStart(2, "0")}:00`,
				major: h % 6 === 0,
				edge: h === 0 ? "left" : h === 24 ? "right" : void 0
			});
		}
		return ticks;
	}
	const rawStep = spanMs / Math.max(4, Math.min(12, Math.floor(width / 92)));
	const steps = [
		3e4,
		6e4,
		12e4,
		3e5,
		6e5,
		9e5,
		18e5,
		36e5,
		72e5,
		108e5,
		144e5,
		216e5
	];
	let stepMs = steps[steps.length - 1];
	for (const s of steps) if (s >= rawStep) {
		stepMs = s;
		break;
	}
	const tzOffsetMs = new Date(startMs).getTimezoneOffset() * 6e4;
	const firstLocal = Math.ceil((startMs - tzOffsetMs) / stepMs) * stepMs + tzOffsetMs;
	const ticks = [];
	for (let t = firstLocal; t <= endMs; t += stepMs) {
		const x = left + (t - startMs) / spanMs * width;
		if (x < left + 16 || x > right - 18) continue;
		const d = new Date(t);
		const isEndMidnight = Math.abs(t - dayEndMs) < 1e3;
		const isMidnight = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
		const label = stepMs < 6e4 ? formatClock(t) : isEndMidnight ? "24:00" : isMidnight ? "00:00" : formatHourMin(t);
		ticks.push({
			tsMs: t,
			x,
			label,
			major: isMidnight || d.getHours() % 6 === 0
		});
	}
	return ticks;
}
/** Smooth non-linear depth curve for Cascade Field: generous room for depths 0..5, graceful compression for deep chains. */
function depthYPosition(depth, maxDepth, horizonY, bottomY) {
	if (depth <= 0) return horizonY;
	const avail = Math.max(60, bottomY - horizonY);
	const cap = Math.max(6, Math.min(20, maxDepth));
	const norm = Math.pow(Math.min(depth, cap) / cap, .72);
	const extra = depth > cap ? Math.min(.06, (depth - cap) * .008) : 0;
	return horizonY + avail * Math.min(.98, norm * .94 + extra);
}
/**
* Compute all coordinates and a 2D spatial hit-index for the active plate.
* Completely stationary: depends only on data, viewport, and dimensions.
*/
function computePlateLayout(mode, graph, width, height, viewport, nowMs, opts) {
	const compact = Boolean(opts?.compact);
	const viewStartMs = viewport.viewStartMs;
	const viewEndMs = Math.max(viewStartMs + 3e4, viewport.viewEndMs);
	const spanMs = viewEndMs - viewStartMs;
	const dayStartMs = opts?.dayStartMs ?? viewStartMs;
	const dayEndMs = opts?.dayEndMs ?? viewEndMs;
	const isToday = opts?.isToday ?? (nowMs >= dayStartMs && nowMs <= dayEndMs + 1e3);
	const dayLabel = opts?.dayLabel ?? "24h";
	const plotLeft = mode === "score" ? compact ? 98 : 154 : mode === "cascade" ? compact ? 68 : 80 : 24;
	const plotRight = Math.max(plotLeft + 80, width - (compact ? 18 : 34));
	const plotTop = mode === "dial" ? 20 : compact ? 42 : 52;
	const plotBottom = Math.max(plotTop + 80, height - (compact ? 56 : 64));
	const plotW = plotRight - plotLeft;
	const plotH = plotBottom - plotTop;
	const timeToX = (tsMs) => plotLeft + (tsMs - viewStartMs) / spanMs * plotW;
	const staves = [];
	const staveByChannel = /* @__PURE__ */ new Map();
	let scoreTotalHeight = plotH;
	let scoreMaxScroll = 0;
	let dialCx = width / 2;
	let dialCy = height / 2 - 8;
	let dialInnerR = 46;
	let dialOuterR = 160;
	const rings = [];
	const ringByChannel = /* @__PURE__ */ new Map();
	const depthRules = [];
	const horizonY = plotTop + 18;
	const timeTicks = mode === "dial" ? [] : buildTimeTicks(viewStartMs, viewEndMs, plotLeft, plotRight, dayStartMs, dayEndMs);
	if (mode === "score") {
		const chs = graph.channels;
		const count = Math.max(1, chs.length);
		const idealH = plotH / count;
		const staveH = Math.max(20, Math.min(48, idealH));
		scoreTotalHeight = count * staveH;
		scoreMaxScroll = Math.max(0, scoreTotalHeight - plotH);
		const scroll = Math.max(0, Math.min(scoreMaxScroll, viewport.scoreScrollY));
		const startY = scoreMaxScroll === 0 ? plotTop + Math.max(0, (plotH - scoreTotalHeight) * .25) : plotTop;
		for (let i = 0; i < chs.length; i++) {
			const y = startY + (i + .5) * staveH - scroll;
			const lane = {
				channel: chs[i],
				index: i,
				y,
				height: staveH
			};
			staves.push(lane);
			staveByChannel.set(chs[i].id, lane);
		}
	} else if (mode === "dial") {
		const baseRadius = Math.max(80, Math.min(width - 48, height - 92) * .44);
		const zoom = Math.max(1, Math.min(6, viewport.dialZoom));
		dialCx = width / 2 + viewport.dialPanX;
		dialCy = (height - 26) / 2 + viewport.dialPanY;
		dialOuterR = baseRadius * zoom;
		dialInnerR = Math.max(36, dialOuterR * .24);
		const ringOrder = [...graph.channels.slice(0, 40)].reverse();
		const n = Math.max(1, ringOrder.length);
		const spacing = Math.max(24, dialOuterR - dialInnerR - 14) / Math.max(1, n);
		for (let i = 0; i < ringOrder.length; i++) {
			const r = dialInnerR + 10 + (i + .5) * spacing;
			const lane = {
				channel: ringOrder[i],
				index: i,
				radius: r,
				spacing
			};
			rings.push(lane);
			ringByChannel.set(ringOrder[i].id, lane);
		}
	} else if (mode === "cascade") {
		const maxD = Math.max(5, graph.maxDepth);
		const steps = maxD <= 8 ? Array.from({ length: maxD + 1 }, (_, i) => i) : [
			0,
			1,
			2,
			3,
			5,
			8,
			Math.min(16, maxD)
		];
		for (const d of steps) depthRules.push({
			depth: d,
			y: depthYPosition(d, maxD, horizonY, plotBottom),
			label: d === 0 ? "origin" : String(d)
		});
	}
	const marks = [];
	const markByEventId = /* @__PURE__ */ new Map();
	const grid = /* @__PURE__ */ new Map();
	const maxDepth = Math.max(5, graph.maxDepth);
	for (const ev of graph.events) {
		const hasCausal = ev.depth > 0 || ev.descendantCount > 0;
		let x = 0;
		let y = 0;
		let angle = 0;
		let radius = 0;
		let laneIndex = -1;
		if (mode === "score") {
			const stave = staveByChannel.get(ev.channelId);
			if (!stave) continue;
			if (ev.tsMs < viewStartMs - spanMs * .08 || ev.tsMs > viewEndMs + spanMs * .08) continue;
			if (stave.y < plotTop - 40 || stave.y > plotBottom + 40) continue;
			x = timeToX(ev.tsMs);
			y = stave.y;
			laneIndex = stave.index;
		} else if (mode === "dial") {
			const ring = ringByChannel.get(ev.channelId);
			if (!ring) continue;
			if (ev.tsMs < dayStartMs - 6e4 || ev.tsMs > dayEndMs + 6e4) continue;
			angle = clockAngle(ev.tsMs);
			radius = ring.radius;
			x = dialCx + Math.cos(angle) * radius;
			y = dialCy + Math.sin(angle) * radius;
			laneIndex = ring.index;
		} else {
			if (ev.tsMs < viewStartMs - spanMs * .08 || ev.tsMs > viewEndMs + spanMs * .08) continue;
			x = timeToX(ev.tsMs);
			const baseY = depthYPosition(ev.depth, maxDepth, horizonY, plotBottom);
			const bandGap = ev.depth > 0 ? Math.max(8, depthYPosition(ev.depth, maxDepth, horizonY, plotBottom) - depthYPosition(ev.depth - 1, maxDepth, horizonY, plotBottom)) : 0;
			const jitter = ev.depth > 0 ? ev.branchOffset * Math.min(12, bandGap * .28) : 0;
			y = Math.min(plotBottom - 4, baseY + jitter);
			laneIndex = ev.depth;
		}
		const mark = {
			event: ev,
			x,
			y,
			angle,
			radius,
			laneIndex,
			hasCausal
		};
		const idx = marks.length;
		marks.push(mark);
		markByEventId.set(ev.id, mark);
		const key = cellKey(Math.floor(x / CELL_SIZE), Math.floor(y / CELL_SIZE));
		let bucket = grid.get(key);
		if (!bucket) {
			bucket = [];
			grid.set(key, bucket);
		}
		bucket.push(idx);
	}
	return {
		mode,
		width,
		height,
		nowMs,
		dayStartMs,
		dayEndMs,
		isToday,
		dayLabel,
		windowStartMs: viewStartMs,
		windowEndMs: viewEndMs,
		plotLeft,
		plotRight,
		plotTop,
		plotBottom,
		staves,
		staveByChannel,
		scoreTotalHeight,
		scoreMaxScroll,
		dialCx,
		dialCy,
		dialInnerR,
		dialOuterR,
		rings,
		ringByChannel,
		depthRules,
		horizonY,
		timeTicks,
		marks,
		markByEventId,
		cellSize: CELL_SIZE,
		grid
	};
}
/** O(1) spatial lookup of the nearest plotted message within `maxDist` CSS px. */
function findNearestMark(layout, x, y, maxDist = 16, filterEventIds) {
	const gx = Math.floor(x / layout.cellSize);
	const gy = Math.floor(y / layout.cellSize);
	const maxD2 = maxDist * maxDist;
	let best = null;
	let bestScore = 1e400;
	for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
		const bucket = layout.grid.get(cellKey(gx + dx, gy + dy));
		if (!bucket) continue;
		for (const idx of bucket) {
			const m = layout.marks[idx];
			if (filterEventIds && !filterEventIds.has(m.event.id)) continue;
			const ddx = m.x - x;
			const ddy = m.y - y;
			const d2 = ddx * ddx + ddy * ddy;
			if (d2 > maxD2) continue;
			const score = m.hasCausal ? d2 * .72 : d2;
			if (score < bestScore) {
				bestScore = score;
				best = m;
			}
		}
	}
	return best;
}
/** Draw text with a clean paper halo underneath (Coronagraph s-halo style) — zero box chrome! */
function drawHaloText(ctx, text, x, y, fill, paper, align = "left", baseline = "middle") {
	ctx.textAlign = align;
	ctx.textBaseline = baseline;
	ctx.lineJoin = "round";
	ctx.lineWidth = 4;
	ctx.strokeStyle = paper;
	ctx.strokeText(text, x, y);
	ctx.fillStyle = fill;
	ctx.fillText(text, x, y);
}
function truncateLabel(text, maxChars) {
	return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}
/** Draw a Score causal arch (same channel) or cross-channel vertical Bézier ligature. */
function strokeScoreSynapse(ctx, from, to, s, staveH, highlighted) {
	ctx.beginPath();
	if (!s.crossChannel) {
		const dx = to.x - from.x;
		const dir = s.isAgent ? 1 : -1;
		const deltaSec = Math.max(.5, s.deltaMs / 1e3);
		const minH = highlighted ? 9 : 5.5;
		const maxH = Math.max(10, staveH * (highlighted ? .78 : .56));
		const archH = Math.min(maxH, minH + Math.log2(1 + deltaSec) * (highlighted ? 2.8 : 1.7));
		if (Math.abs(dx) < 3.5) {
			const spread = highlighted ? 5.5 : 3.2;
			ctx.moveTo(from.x, from.y);
			ctx.bezierCurveTo(from.x - spread, from.y + dir * archH * 1.15, to.x + spread, to.y + dir * archH * 1.15, to.x, to.y);
		} else {
			const mx = (from.x + to.x) * .5;
			ctx.moveTo(from.x, from.y);
			ctx.quadraticCurveTo(mx, from.y + dir * archH * 1.65, to.x, to.y);
		}
	} else {
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const pull = Math.max(18, Math.min(90, Math.abs(dy) * .34));
		ctx.moveTo(from.x, from.y);
		if (Math.abs(dx) < 24) {
			const bow = (dx >= 0 ? 1 : -1) * Math.max(18, Math.min(54, Math.abs(dy) * .22));
			ctx.bezierCurveTo(from.x + bow, from.y + dy * .28, to.x + bow, to.y - dy * .28, to.x, to.y);
		} else ctx.bezierCurveTo(from.x + dx * .2, from.y + Math.sign(dy) * pull, to.x - dx * .2, to.y - Math.sign(dy) * pull, to.x, to.y);
	}
	ctx.stroke();
}
/** Draw a Dial orbital arc (same ring) or radial spiral chord (cross-channel). */
function strokeDialSynapse(ctx, layout, from, to, s, highlighted) {
	ctx.beginPath();
	if (!s.crossChannel) {
		let dTheta = to.angle - from.angle;
		while (dTheta < 0) dTheta += Math.PI * 2;
		while (dTheta > Math.PI * 2) dTheta -= Math.PI * 2;
		const spacing = layout.ringByChannel.get(s.toChannelId)?.spacing ?? 8;
		const bowDir = s.isAgent ? -1 : 1;
		const bowR = Math.min(spacing * (highlighted ? .92 : .6), Math.max(highlighted ? 7 : 4, dTheta * from.radius * .28));
		if (dTheta < .025 || dTheta > Math.PI * 1.95) {
			from.angle + Math.min(.015, dTheta * .5);
			const rOut = Math.max(layout.dialInnerR * .85, from.radius + bowDir * Math.max(highlighted ? 10 : 5, bowR));
			const c1a = from.angle - .02;
			const c2a = to.angle + .02;
			ctx.moveTo(from.x, from.y);
			ctx.bezierCurveTo(layout.dialCx + Math.cos(c1a) * rOut, layout.dialCy + Math.sin(c1a) * rOut, layout.dialCx + Math.cos(c2a) * rOut, layout.dialCy + Math.sin(c2a) * rOut, to.x, to.y);
		} else {
			const steps = Math.max(6, Math.min(36, Math.ceil(dTheta * 18)));
			ctx.moveTo(from.x, from.y);
			for (let i = 1; i <= steps; i++) {
				const t = i / steps;
				const a = from.angle + dTheta * t;
				const r = from.radius + bowDir * bowR * Math.sin(t * Math.PI);
				ctx.lineTo(layout.dialCx + Math.cos(a) * r, layout.dialCy + Math.sin(a) * r);
			}
		}
	} else {
		let dTheta = to.angle - from.angle;
		while (dTheta > Math.PI) dTheta -= Math.PI * 2;
		while (dTheta < -Math.PI) dTheta += Math.PI * 2;
		const midAngle = from.angle + dTheta * .5;
		const midR = (from.radius + to.radius) * .5;
		const pullR = Math.max(layout.dialInnerR * .65, midR * (Math.abs(dTheta) > .7 ? .76 : .94));
		const cx = layout.dialCx + Math.cos(midAngle) * pullR;
		const cy = layout.dialCy + Math.sin(midAngle) * pullR;
		ctx.moveTo(from.x, from.y);
		ctx.quadraticCurveTo(cx, cy, to.x, to.y);
	}
	ctx.stroke();
}
/** Draw a Cascade Field lightning-root descending curve from parent -> child. */
function strokeCascadeSynapse(ctx, from, to) {
	const dy = to.y - from.y;
	ctx.beginPath();
	ctx.moveTo(from.x, from.y);
	if (Math.abs(dy) < 2) {
		const mx = (from.x + to.x) * .5;
		ctx.quadraticCurveTo(mx, from.y + 10, to.x, to.y);
	} else ctx.bezierCurveTo(from.x, from.y + dy * .54, to.x, to.y - dy * .36, to.x, to.y);
	ctx.stroke();
}
/**
* Render the stationary resting 24-hour plate onto `baseCanvas`.
* Only runs when data, viewport, theme, or canvas size changes — never on mousemove!
*/
function renderBasePlate(ctx, layout, graph, theme, opts) {
	const { width, height, mode } = layout;
	const redaction = opts?.redaction ?? null;
	const typeFilter = opts?.typeFilter && opts.typeFilter.key !== "all" ? opts.typeFilter : null;
	ctx.save();
	ctx.fillStyle = theme.paper;
	ctx.fillRect(0, 0, width, height);
	if (mode === "score") renderBaseScore(ctx, layout, graph, theme, redaction, typeFilter);
	else if (mode === "dial") renderBaseDial(ctx, layout, graph, theme, typeFilter);
	else renderBaseCascade(ctx, layout, graph, theme, typeFilter);
	ctx.restore();
}
function renderBaseScore(ctx, layout, graph, theme, redaction, typeFilter) {
	const { plotLeft, plotRight, plotTop, plotBottom, staves, timeTicks, nowMs, isToday, windowStartMs, windowEndMs } = layout;
	const nowX = isToday && nowMs >= windowStartMs && nowMs <= windowEndMs + 1e3 ? Math.floor(plotLeft + (Math.min(nowMs, windowEndMs) - windowStartMs) / (windowEndMs - windowStartMs) * (plotRight - plotLeft)) + .5 : null;
	if (nowX !== null && nowX < plotRight) {
		ctx.fillStyle = `rgba(${theme.inkRgb}, ${theme.light ? .024 : .03})`;
		ctx.fillRect(nowX, plotTop - 8, plotRight - nowX, plotBottom - (plotTop - 8));
	}
	ctx.font = `10px ${FONT_MONO}`;
	for (const tick of timeTicks) {
		const x = Math.floor(tick.x) + .5;
		ctx.beginPath();
		ctx.moveTo(x, plotTop - 8);
		ctx.lineTo(x, plotBottom);
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.inkRgb}, ${tick.edge ? .11 : tick.major ? .08 : .04})`;
		ctx.stroke();
		if (nowX !== null && Math.abs(tick.x - nowX) < 30) continue;
		ctx.fillStyle = `rgba(${theme.inkRgb}, ${tick.major ? .58 : .36})`;
		ctx.textAlign = tick.edge === "left" ? "left" : tick.edge === "right" ? "right" : "center";
		ctx.textBaseline = "bottom";
		ctx.fillText(tick.label, x, plotTop - 12);
	}
	ctx.beginPath();
	ctx.moveTo(plotLeft, Math.floor(plotTop - 8) + .5);
	ctx.lineTo(plotRight, Math.floor(plotTop - 8) + .5);
	ctx.lineWidth = 1;
	ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.12)`;
	ctx.stroke();
	if (nowX !== null) {
		ctx.beginPath();
		ctx.moveTo(nowX, plotTop - 8);
		ctx.lineTo(nowX, plotBottom);
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.nowRgb}, 0.58)`;
		ctx.stroke();
		const nowAlign = nowX - plotLeft < 24 ? "left" : nowX > plotRight - 24 ? "right" : "center";
		drawHaloText(ctx, "now", nowX, plotTop - 12, `rgba(${theme.nowRgb}, 0.9)`, theme.paper, nowAlign, "bottom");
	}
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, plotTop - 4, layout.width, plotBottom - plotTop + 8);
	ctx.clip();
	const filterEvents = typeFilter ? typeFilter.eventIds : null;
	const filterSynapses = typeFilter ? typeFilter.synapseIds : null;
	let activeChannels = null;
	if (filterEvents) {
		activeChannels = /* @__PURE__ */ new Set();
		for (const evId of filterEvents) {
			const ev = graph.eventById.get(evId);
			if (ev) activeChannels.add(ev.channelId);
		}
	}
	const maxChars = plotLeft < 120 ? 12 : 20;
	for (const stave of staves) {
		if (stave.y < plotTop - 20 || stave.y > plotBottom + 20) continue;
		const isActiveCh = !activeChannels || activeChannels.has(stave.channel.id);
		const y = Math.floor(stave.y) + .5;
		ctx.beginPath();
		ctx.moveTo(plotLeft, y);
		ctx.lineTo(plotRight, y);
		ctx.lineWidth = 1;
		ctx.strokeStyle = stave.channel.isCurrent && isActiveCh ? `rgba(${theme.citeRgb}, 0.28)` : `rgba(${theme.inkRgb}, ${isActiveCh ? .095 : .045})`;
		ctx.stroke();
		ctx.font = `${stave.channel.isCurrent ? "600 " : ""}10.5px ${FONT_MONO}`;
		ctx.fillStyle = stave.channel.isCurrent && isActiveCh ? `rgba(${theme.citeRgb}, 0.92)` : `rgba(${theme.inkRgb}, ${isActiveCh ? .54 : .22})`;
		ctx.textAlign = "right";
		ctx.textBaseline = "middle";
		const chLabel = redaction ? redaction.channelName(stave.channel.id) : stave.channel.name;
		ctx.fillText(`#${truncateLabel(chLabel, maxChars)}`, plotLeft - 10, y);
	}
	ctx.save();
	ctx.beginPath();
	ctx.rect(plotLeft, plotTop - 4, plotRight - plotLeft, plotBottom - plotTop + 8);
	ctx.clip();
	for (const s of graph.synapses) {
		if (s.kind === "fleet" || s.kind === "bridge") continue;
		if (filterSynapses && !filterSynapses.has(s.id)) continue;
		const from = layout.markByEventId.get(s.fromEventId);
		const to = layout.markByEventId.get(s.toEventId);
		if (!from || !to) continue;
		const staveH = layout.staveByChannel.get(s.toChannelId)?.height ?? 24;
		ctx.lineWidth = s.kind === "citation" ? 1 : .85;
		if (s.kind === "citation" && s.crossChannel) {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.citeRgb}, 0.36)`;
		} else if (s.isAgent) {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, 0.18)`;
		} else {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.16)`;
		}
		strokeScoreSynapse(ctx, from, to, s, staveH, false);
	}
	ctx.setLineDash([]);
	for (const m of layout.marks) {
		const matched = !filterEvents || filterEvents.has(m.event.id);
		const x = Math.floor(m.x) + .5;
		const y = Math.floor(m.y) + .5;
		const stave = layout.staveByChannel.get(m.event.channelId);
		const maxTick = Math.min(8, (stave?.height ?? 24) * .34);
		const len = matched ? m.hasCausal ? maxTick : Math.max(3.5, maxTick * .66) : Math.max(2.5, maxTick * .45);
		ctx.beginPath();
		if (m.event.isAgent) {
			ctx.moveTo(x, y);
			ctx.lineTo(x, y + len);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, ${matched ? m.hasCausal ? .72 : .44 : .09})`;
		} else {
			ctx.moveTo(x, y);
			ctx.lineTo(x, y - len);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, ${matched ? m.hasCausal ? .76 : .46 : .09})`;
		}
		ctx.lineWidth = 1;
		ctx.stroke();
	}
	ctx.restore();
	ctx.restore();
}
function renderBaseDial(ctx, layout, graph, theme, typeFilter) {
	const { dialCx: cx, dialCy: cy, dialInnerR: rIn, dialOuterR: rOut, rings, nowMs, isToday } = layout;
	const filterEvents = typeFilter ? typeFilter.eventIds : null;
	const filterSynapses = typeFilter ? typeFilter.synapseIds : null;
	let activeChannels = null;
	if (filterEvents) {
		activeChannels = /* @__PURE__ */ new Set();
		for (const evId of filterEvents) {
			const ev = graph.eventById.get(evId);
			if (ev) activeChannels.add(ev.channelId);
		}
	}
	if (isToday) {
		const nowA = clockAngle(nowMs);
		const midnightEnd = Math.PI * 1.5;
		if (nowA < midnightEnd - .005) {
			ctx.beginPath();
			ctx.arc(cx, cy, rOut, nowA, midnightEnd, false);
			ctx.arc(cx, cy, rIn, midnightEnd, nowA, true);
			ctx.closePath();
			ctx.fillStyle = `rgba(${theme.inkRgb}, ${theme.light ? .025 : .034})`;
			ctx.fill();
		}
	}
	ctx.font = `10px ${FONT_MONO}`;
	for (let h = 0; h < 24; h += 3) {
		const a = h / 24 * Math.PI * 2 - Math.PI / 2;
		const major = h % 6 === 0;
		ctx.beginPath();
		ctx.moveTo(cx + Math.cos(a) * (rIn - 2), cy + Math.sin(a) * (rIn - 2));
		ctx.lineTo(cx + Math.cos(a) * (rOut + (major ? 10 : 5)), cy + Math.sin(a) * (rOut + (major ? 10 : 5)));
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.inkRgb}, ${major ? .12 : .055})`;
		ctx.stroke();
		const lr = rOut + 22;
		const lx = cx + Math.cos(a) * lr;
		const ly = cy + Math.sin(a) * lr;
		ctx.fillStyle = `rgba(${theme.inkRgb}, ${major ? .62 : .36})`;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(String(h).padStart(2, "0"), lx, ly);
	}
	const bins = /* @__PURE__ */ new Uint16Array(96);
	let maxBin = 1;
	for (const m of layout.marks) {
		const d = new Date(m.event.tsMs);
		const q = Math.min(95, d.getHours() * 4 + Math.floor(d.getMinutes() / 15));
		bins[q]++;
		if (bins[q] > maxBin) maxBin = bins[q];
	}
	ctx.lineWidth = 1;
	for (let q = 0; q < 96; q++) {
		if (bins[q] === 0) continue;
		const a = (q + .5) / 96 * Math.PI * 2 - Math.PI / 2;
		const len = 2 + Math.sqrt(bins[q] / maxBin) * 10;
		ctx.beginPath();
		ctx.moveTo(cx + Math.cos(a) * (rOut + 2), cy + Math.sin(a) * (rOut + 2));
		ctx.lineTo(cx + Math.cos(a) * (rOut + 2 + len), cy + Math.sin(a) * (rOut + 2 + len));
		ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.24)`;
		ctx.stroke();
	}
	ctx.beginPath();
	ctx.arc(cx, cy, rIn, 0, Math.PI * 2);
	ctx.lineWidth = 1;
	ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
	ctx.stroke();
	ctx.beginPath();
	ctx.arc(cx, cy, rOut + 1, 0, Math.PI * 2);
	ctx.lineWidth = 1;
	ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.14)`;
	ctx.stroke();
	for (const ring of rings) {
		const ringActive = !activeChannels || activeChannels.has(ring.channel.id);
		ctx.beginPath();
		ctx.arc(cx, cy, ring.radius, 0, Math.PI * 2);
		ctx.lineWidth = ring.channel.isCurrent && ringActive ? 1 : .75;
		ctx.strokeStyle = ring.channel.isCurrent && ringActive ? `rgba(${theme.citeRgb}, 0.28)` : `rgba(${theme.inkRgb}, ${ringActive ? .08 : .035})`;
		ctx.stroke();
	}
	for (const s of graph.synapses) {
		if (s.kind === "fleet" || s.kind === "bridge") continue;
		if (filterSynapses && !filterSynapses.has(s.id)) continue;
		const from = layout.markByEventId.get(s.fromEventId);
		const to = layout.markByEventId.get(s.toEventId);
		if (!from || !to) continue;
		ctx.lineWidth = s.crossChannel && s.kind === "citation" ? 1 : .8;
		if (s.kind === "citation" && s.crossChannel) {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.citeRgb}, 0.32)`;
		} else if (s.isAgent) {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, 0.16)`;
		} else {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.14)`;
		}
		strokeDialSynapse(ctx, layout, from, to, s, false);
	}
	ctx.setLineDash([]);
	for (const m of layout.marks) {
		const matched = !filterEvents || filterEvents.has(m.event.id);
		const ring = layout.ringByChannel.get(m.event.channelId);
		const maxTick = Math.min(5.5, Math.max(2.2, (ring?.spacing ?? 6) * .42));
		const len = matched ? m.hasCausal ? maxTick : maxTick * .65 : maxTick * .45;
		const cos = Math.cos(m.angle);
		const sin = Math.sin(m.angle);
		ctx.beginPath();
		if (m.event.isAgent) {
			ctx.moveTo(m.x, m.y);
			ctx.lineTo(m.x - cos * len, m.y - sin * len);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, ${matched ? m.hasCausal ? .78 : .48 : .08})`;
		} else {
			ctx.moveTo(m.x, m.y);
			ctx.lineTo(m.x + cos * len, m.y + sin * len);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, ${matched ? m.hasCausal ? .8 : .48 : .08})`;
		}
		ctx.lineWidth = 1;
		ctx.stroke();
	}
	if (isToday) {
		const nowA = clockAngle(nowMs);
		ctx.beginPath();
		ctx.moveTo(cx + Math.cos(nowA) * rIn, cy + Math.sin(nowA) * rIn);
		ctx.lineTo(cx + Math.cos(nowA) * (rOut + 12), cy + Math.sin(nowA) * (rOut + 12));
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.nowRgb}, 0.68)`;
		ctx.stroke();
		ctx.beginPath();
		ctx.arc(cx + Math.cos(nowA) * (rOut + 12), cy + Math.sin(nowA) * (rOut + 12), 2.2, 0, Math.PI * 2);
		ctx.fillStyle = theme.now;
		ctx.fill();
	}
}
function renderBaseCascade(ctx, layout, graph, theme, typeFilter) {
	const { plotLeft, plotRight, plotTop, plotBottom, depthRules, horizonY, timeTicks, nowMs, isToday, windowStartMs, windowEndMs } = layout;
	const filterEvents = typeFilter ? typeFilter.eventIds : null;
	const filterSynapses = typeFilter ? typeFilter.synapseIds : null;
	const nowX = isToday && nowMs >= windowStartMs && nowMs <= windowEndMs + 1e3 ? Math.floor(plotLeft + (Math.min(nowMs, windowEndMs) - windowStartMs) / (windowEndMs - windowStartMs) * (plotRight - plotLeft)) + .5 : null;
	if (nowX !== null && nowX < plotRight) {
		ctx.fillStyle = `rgba(${theme.inkRgb}, ${theme.light ? .024 : .03})`;
		ctx.fillRect(nowX, horizonY - 12, plotRight - nowX, plotBottom - (horizonY - 12));
	}
	ctx.font = `10px ${FONT_MONO}`;
	for (const tick of timeTicks) {
		const x = Math.floor(tick.x) + .5;
		ctx.beginPath();
		ctx.moveTo(x, horizonY - 12);
		ctx.lineTo(x, plotBottom);
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.inkRgb}, ${tick.edge ? .1 : tick.major ? .07 : .035})`;
		ctx.stroke();
		if (nowX !== null && Math.abs(tick.x - nowX) < 30) continue;
		ctx.fillStyle = `rgba(${theme.inkRgb}, ${tick.major ? .58 : .36})`;
		ctx.textAlign = tick.edge === "left" ? "left" : tick.edge === "right" ? "right" : "center";
		ctx.textBaseline = "bottom";
		ctx.fillText(tick.label, x, horizonY - 16);
	}
	for (const rule of depthRules) {
		const y = Math.floor(rule.y) + .5;
		ctx.beginPath();
		ctx.moveTo(plotLeft, y);
		ctx.lineTo(plotRight, y);
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.inkRgb}, ${rule.depth === 0 ? .22 : .055})`;
		ctx.stroke();
		ctx.font = `9.5px ${FONT_MONO}`;
		ctx.fillStyle = `rgba(${theme.inkRgb}, ${rule.depth === 0 ? .58 : .36})`;
		ctx.textAlign = "right";
		ctx.textBaseline = "middle";
		ctx.fillText(rule.label, plotLeft - 10, y);
	}
	if (plotBottom - horizonY > 90) {
		ctx.save();
		ctx.translate(15, horizonY + (plotBottom - horizonY) * .52);
		ctx.rotate(-Math.PI / 2);
		ctx.font = `9px ${FONT_MONO}`;
		ctx.fillStyle = `rgba(${theme.inkRgb}, 0.36)`;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText("← REPLY DEPTH", 0, 0);
		ctx.restore();
	}
	if (nowX !== null) {
		ctx.beginPath();
		ctx.moveTo(nowX, horizonY - 12);
		ctx.lineTo(nowX, plotBottom);
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.nowRgb}, 0.55)`;
		ctx.stroke();
		ctx.font = `10px ${FONT_MONO}`;
		const nowAlign = nowX - plotLeft < 24 ? "left" : nowX > plotRight - 24 ? "right" : "center";
		drawHaloText(ctx, "now", nowX, horizonY - 16, `rgba(${theme.nowRgb}, 0.9)`, theme.paper, nowAlign, "bottom");
	}
	ctx.save();
	ctx.beginPath();
	ctx.rect(plotLeft - 4, plotTop - 6, plotRight - plotLeft + 8, plotBottom - plotTop + 14);
	ctx.clip();
	for (const s of graph.synapses) {
		if (s.kind === "fleet" || s.kind === "bridge") continue;
		if (filterSynapses && !filterSynapses.has(s.id)) continue;
		const from = layout.markByEventId.get(s.fromEventId);
		const to = layout.markByEventId.get(s.toEventId);
		if (!from || !to) continue;
		ctx.lineWidth = s.kind === "citation" && s.crossChannel ? 1.1 : .85;
		if (s.kind === "citation" && s.crossChannel) {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.citeRgb}, 0.44)`;
		} else if (s.isAgent) {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, 0.24)`;
		} else {
			ctx.setLineDash([]);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
		}
		strokeCascadeSynapse(ctx, from, to);
	}
	ctx.setLineDash([]);
	for (const m of layout.marks) {
		const matched = !filterEvents || filterEvents.has(m.event.id);
		if (m.event.depth === 0) {
			const x = Math.floor(m.x) + .5;
			const y = Math.floor(m.y) + .5;
			const len = matched ? m.event.descendantCount > 0 ? 6 : 3.5 : 2.5;
			ctx.beginPath();
			if (m.event.isAgent) {
				ctx.moveTo(x, y);
				ctx.lineTo(x, y + len);
				ctx.strokeStyle = `rgba(${theme.agentRgb}, ${matched ? m.event.descendantCount > 0 ? .8 : .36 : .08})`;
			} else {
				ctx.moveTo(x, y);
				ctx.lineTo(x, y - len);
				ctx.strokeStyle = `rgba(${theme.inkRgb}, ${matched ? m.event.descendantCount > 0 ? .84 : .36 : .08})`;
			}
			ctx.lineWidth = 1;
			ctx.stroke();
		} else {
			const r = matched ? m.event.descendantCount > 0 ? 2 : 1.45 : 1.05;
			ctx.beginPath();
			ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
			ctx.fillStyle = m.event.isAgent ? `rgba(${theme.agentRgb}, ${matched ? .78 : .08})` : `rgba(${theme.inkRgb}, ${matched ? .78 : .08})`;
			ctx.fill();
		}
	}
	ctx.restore();
}
/**
* Render the 60fps interactive foreground on top of the cached `baseCanvas`.
* When a trace or Mind/Fleet is active, gently softens the 24h sheet (~54% on hover, ~44% when pinned)
* so surrounding context stays clearly legible while lifting the active trace forward with crisp ink & halos.
*/
function renderInteractiveOverlay(ctx, baseCanvas, layout, graph, theme, state) {
	const { width, height, mode } = layout;
	const activeTypeFilter = state.typeFilter && state.typeFilter.key !== "all" ? state.typeFilter : null;
	const redaction = state.redaction ?? null;
	const hasIsolation = Boolean(state.activePathway || state.mindFocus);
	ctx.save();
	ctx.fillStyle = theme.paper;
	ctx.fillRect(0, 0, width, height);
	ctx.save();
	if (hasIsolation) ctx.globalAlpha = Boolean(state.isPinned || state.mindFocus && !state.activePathway) ? theme.light ? .42 : .4 : theme.light ? .56 : .54;
	else ctx.globalAlpha = 1;
	ctx.drawImage(baseCanvas, 0, 0, width, height);
	ctx.restore();
	if (mode === "dial" && !state.activePathway) renderDialCenterReadout(ctx, layout, graph, theme, state.mindFocus, activeTypeFilter, redaction);
	if (state.mindFocus && !state.activePathway) renderMindHighlight(ctx, layout, graph, theme, state.mindFocus, redaction);
	if (state.activePathway) renderTraceHighlight(ctx, layout, graph, theme, state.activePathway, state.focusedEventId, state.isPinned, state.readerHoverEventId ?? null, redaction);
	if (!state.activePathway && !state.zoomBrush && mode !== "dial" && state.pointerX !== null && state.pointerY !== null && state.pointerX >= layout.plotLeft && state.pointerX <= layout.plotRight && state.pointerY >= layout.plotTop - 8 && state.pointerY <= layout.plotBottom) {
		const px = Math.floor(state.pointerX) + .5;
		const frac = (state.pointerX - layout.plotLeft) / Math.max(1, layout.plotRight - layout.plotLeft);
		const ts = layout.windowStartMs + frac * (layout.windowEndMs - layout.windowStartMs);
		ctx.beginPath();
		ctx.moveTo(px, layout.plotTop - 8);
		ctx.lineTo(px, layout.plotBottom);
		ctx.lineWidth = 1;
		ctx.setLineDash([2, 4]);
		ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.font = `10px ${FONT_MONO}`;
		drawHaloText(ctx, formatClock(ts), px, layout.plotTop - 13, `rgba(${theme.inkRgb}, 0.72)`, theme.paper, "center", "bottom");
	}
	if (state.zoomBrush && mode !== "dial") {
		const x0 = Math.max(layout.plotLeft, Math.min(state.zoomBrush.startX, state.zoomBrush.currentX));
		const x1 = Math.min(layout.plotRight, Math.max(state.zoomBrush.startX, state.zoomBrush.currentX));
		if (x1 - x0 > 4) {
			ctx.fillStyle = `rgba(${theme.inkRgb}, 0.08)`;
			ctx.fillRect(x0, layout.plotTop - 6, x1 - x0, layout.plotBottom - layout.plotTop + 6);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.45)`;
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(Math.floor(x0) + .5, layout.plotTop - 6);
			ctx.lineTo(Math.floor(x0) + .5, layout.plotBottom);
			ctx.moveTo(Math.floor(x1) + .5, layout.plotTop - 6);
			ctx.lineTo(Math.floor(x1) + .5, layout.plotBottom);
			ctx.stroke();
			const t0 = layout.windowStartMs + (x0 - layout.plotLeft) / Math.max(1, layout.plotRight - layout.plotLeft) * (layout.windowEndMs - layout.windowStartMs);
			const t1 = layout.windowStartMs + (x1 - layout.plotLeft) / Math.max(1, layout.plotRight - layout.plotLeft) * (layout.windowEndMs - layout.windowStartMs);
			ctx.font = `10px ${FONT_MONO}`;
			drawHaloText(ctx, `${formatHourMin(t0)} – ${formatHourMin(t1)}`, (x0 + x1) * .5, layout.plotTop + 10, theme.ink, theme.paper, "center", "middle");
		}
	}
	for (const rip of state.ripples) {
		const age = state.animNowMs - rip.startedAtMs;
		if (age < 0 || age > 1300) continue;
		const m = layout.markByEventId.get(rip.eventId);
		if (!m) continue;
		const t = age / 1300;
		const radius = 3 + t * 18;
		const alpha = (1 - t) * (1 - t) * .85;
		ctx.beginPath();
		ctx.arc(m.x, m.y, radius, 0, Math.PI * 2);
		ctx.lineWidth = 1;
		ctx.strokeStyle = rip.isAgent ? `rgba(${theme.agentRgb}, ${alpha.toFixed(3)})` : `rgba(${theme.nowRgb}, ${alpha.toFixed(3)})`;
		ctx.stroke();
	}
	ctx.restore();
}
function renderDialCenterReadout(ctx, layout, graph, theme, mindFocus, typeFilter, redaction) {
	const { dialCx: cx, dialCy: cy, dialInnerR: rIn } = layout;
	if (rIn < 34) return;
	ctx.save();
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.font = `10px ${FONT_MONO}`;
	ctx.fillStyle = `rgba(${theme.inkRgb}, 0.45)`;
	let topLabel = layout.dayLabel;
	let mainValue = graph.totalEvents.toLocaleString();
	let subLabel = `${graph.cascadeCount} chains`;
	if (mindFocus) {
		topLabel = redaction ? mindFocus.isFleet ? "Redacted Fleet" : redaction.actorName(mindFocus.rootPubkey) : mindFocus.label;
		mainValue = mindFocus.eventIds.size.toLocaleString();
		subLabel = `${mindFocus.channelIds.size} ch`;
	} else if (typeFilter) {
		topLabel = typeFilter.label;
		mainValue = typeFilter.traceCount.toLocaleString();
		subLabel = `${typeFilter.eventIds.size} ev`;
	}
	ctx.fillText(topLabel, cx, cy - 12);
	ctx.font = `600 15px ${FONT_MONO}`;
	ctx.fillStyle = `rgba(${theme.inkRgb}, 0.88)`;
	ctx.fillText(mainValue, cx, cy + 3);
	ctx.font = `9.5px ${FONT_MONO}`;
	ctx.fillStyle = `rgba(${theme.inkRgb}, 0.42)`;
	ctx.fillText(subLabel, cx, cy + 18);
	ctx.restore();
}
/** Draw a single mark using the exact refined engraving geometry of the active plate. */
function drawRefinedMark(ctx, layout, m, theme, alpha = .88) {
	if (layout.mode === "score") {
		const x = Math.floor(m.x) + .5;
		const y = Math.floor(m.y) + .5;
		const stave = layout.staveByChannel.get(m.event.channelId);
		const maxTick = Math.min(8, (stave?.height ?? 24) * .34);
		const len = m.hasCausal ? maxTick : Math.max(3.5, maxTick * .66);
		ctx.beginPath();
		if (m.event.isAgent) {
			ctx.moveTo(x, y);
			ctx.lineTo(x, y + len);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, ${alpha})`;
		} else {
			ctx.moveTo(x, y);
			ctx.lineTo(x, y - len);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, ${alpha})`;
		}
		ctx.lineWidth = 1;
		ctx.stroke();
	} else if (layout.mode === "dial") {
		const ring = layout.ringByChannel.get(m.event.channelId);
		const maxTick = Math.min(5.5, Math.max(2.2, (ring?.spacing ?? 6) * .42));
		const len = m.hasCausal ? maxTick : maxTick * .68;
		const cos = Math.cos(m.angle);
		const sin = Math.sin(m.angle);
		ctx.beginPath();
		if (m.event.isAgent) {
			ctx.moveTo(m.x, m.y);
			ctx.lineTo(m.x - cos * len, m.y - sin * len);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, ${alpha})`;
		} else {
			ctx.moveTo(m.x, m.y);
			ctx.lineTo(m.x + cos * len, m.y + sin * len);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, ${alpha})`;
		}
		ctx.lineWidth = 1;
		ctx.stroke();
	} else if (m.event.depth === 0) {
		const x = Math.floor(m.x) + .5;
		const y = Math.floor(m.y) + .5;
		const len = m.event.descendantCount > 0 ? 6 : 3.5;
		ctx.beginPath();
		if (m.event.isAgent) {
			ctx.moveTo(x, y);
			ctx.lineTo(x, y + len);
			ctx.strokeStyle = `rgba(${theme.agentRgb}, ${alpha})`;
		} else {
			ctx.moveTo(x, y);
			ctx.lineTo(x, y - len);
			ctx.strokeStyle = `rgba(${theme.inkRgb}, ${alpha})`;
		}
		ctx.lineWidth = 1;
		ctx.stroke();
	} else {
		const r = m.event.descendantCount > 0 ? 1.85 : 1.35;
		ctx.beginPath();
		ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
		ctx.fillStyle = m.event.isAgent ? `rgba(${theme.agentRgb}, ${alpha})` : `rgba(${theme.inkRgb}, ${alpha})`;
		ctx.fill();
	}
}
function renderMindHighlight(ctx, layout, graph, theme, mind, redaction) {
	ctx.save();
	if (layout.mode === "score") {
		const maxChars = layout.plotLeft < 120 ? 12 : 20;
		for (const stave of layout.staves) {
			if (!mind.channelIds.has(stave.channel.id)) continue;
			if (stave.y < layout.plotTop - 16 || stave.y > layout.plotBottom + 16) continue;
			const y = Math.floor(stave.y) + .5;
			ctx.beginPath();
			ctx.moveTo(layout.plotLeft, y);
			ctx.lineTo(layout.plotRight, y);
			ctx.lineWidth = 1;
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
			ctx.stroke();
			const chLabel = redaction ? redaction.channelName(stave.channel.id) : stave.channel.name;
			ctx.font = `10.5px ${FONT_MONO}`;
			drawHaloText(ctx, `#${truncateLabel(chLabel, maxChars)}`, layout.plotLeft - 10, y, theme.ink, theme.paper, "right");
		}
	} else if (layout.mode === "dial") for (const ring of layout.rings) {
		if (!mind.channelIds.has(ring.channel.id)) continue;
		ctx.beginPath();
		ctx.arc(layout.dialCx, layout.dialCy, ring.radius, 0, Math.PI * 2);
		ctx.lineWidth = .85;
		ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
		ctx.stroke();
	}
	ctx.save();
	if (layout.mode === "score") {
		ctx.beginPath();
		ctx.rect(layout.plotLeft, layout.plotTop - 4, layout.plotRight - layout.plotLeft, layout.plotBottom - layout.plotTop + 8);
		ctx.clip();
	} else if (layout.mode === "cascade") {
		ctx.beginPath();
		ctx.rect(layout.plotLeft - 4, layout.plotTop - 6, layout.plotRight - layout.plotLeft + 8, layout.plotBottom - layout.plotTop + 14);
		ctx.clip();
	}
	for (const sid of mind.synapseIds) {
		const s = graph.synapseById.get(sid);
		if (!s || s.kind === "bridge") continue;
		const from = layout.markByEventId.get(s.fromEventId);
		const to = layout.markByEventId.get(s.toEventId);
		if (!from || !to) continue;
		const strokeCurve = () => {
			if (layout.mode === "score") strokeScoreSynapse(ctx, from, to, s, layout.staveByChannel.get(s.toChannelId)?.height ?? 24, false);
			else if (layout.mode === "dial") strokeDialSynapse(ctx, layout, from, to, s, false);
			else strokeCascadeSynapse(ctx, from, to);
		};
		ctx.lineWidth = s.kind === "citation" && s.crossChannel ? 1.15 : .9;
		ctx.setLineDash(s.kind === "fleet" ? [2.5, 4] : []);
		ctx.strokeStyle = s.kind === "citation" && s.crossChannel ? `rgba(${theme.citeRgb}, 0.82)` : s.isAgent ? `rgba(${theme.agentRgb}, 0.56)` : `rgba(${theme.inkRgb}, 0.5)`;
		strokeCurve();
	}
	ctx.setLineDash([]);
	for (const evId of mind.eventIds) {
		const m = layout.markByEventId.get(evId);
		if (!m) continue;
		drawRefinedMark(ctx, layout, m, theme, .9);
	}
	ctx.restore();
	ctx.restore();
}
function renderTraceHighlight(ctx, layout, graph, theme, pathway, focusedEventId, isPinned, readerHoverEventId, redaction) {
	ctx.save();
	const focusId = focusedEventId ?? pathway.focusEventId;
	const displayChannel = (channelId, fallback) => redaction ? redaction.channelName(channelId) : fallback;
	const displayActor = (pubkey, isAgent, fallback) => redaction ? redaction.actorName(pubkey, isAgent) : fallback;
	const displayEventId = (eventId) => redaction ? redaction.eventId(eventId) : eventId.slice(0, 6);
	if (layout.mode === "score") {
		const maxChars = layout.plotLeft < 120 ? 12 : 20;
		for (const stave of layout.staves) {
			if (!pathway.channelIds.has(stave.channel.id)) continue;
			if (stave.y < layout.plotTop - 16 || stave.y > layout.plotBottom + 16) continue;
			const y = Math.floor(stave.y) + .5;
			ctx.beginPath();
			ctx.moveTo(layout.plotLeft, y);
			ctx.lineTo(layout.plotRight, y);
			ctx.lineWidth = 1;
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.34)`;
			ctx.stroke();
			ctx.font = `600 10.5px ${FONT_MONO}`;
			drawHaloText(ctx, `#${truncateLabel(displayChannel(stave.channel.id, stave.channel.name), maxChars)}`, layout.plotLeft - 10, y, theme.ink, theme.paper, "right");
		}
	} else if (layout.mode === "dial") {
		const involvedRings = layout.rings.filter((r) => pathway.channelIds.has(r.channel.id));
		for (const ring of involvedRings) {
			ctx.beginPath();
			ctx.arc(layout.dialCx, layout.dialCy, ring.radius, 0, Math.PI * 2);
			ctx.lineWidth = 1;
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.34)`;
			ctx.stroke();
		}
		const maxLabels = Math.min(involvedRings.length, 6);
		for (let i = 0; i < maxLabels; i++) {
			const ring = involvedRings[i];
			const ly = Math.max(26, layout.dialCy - layout.dialOuterR + 14 + i * 16);
			const lx = Math.min(layout.width - 14, layout.dialCx + layout.dialOuterR + 36);
			const canFitRight = lx + 70 < layout.width;
			const labelX = canFitRight ? lx : layout.width - 14;
			const anchorA = -Math.PI / 4 + i * .14;
			const rx = layout.dialCx + Math.cos(anchorA) * ring.radius;
			const ry = layout.dialCy + Math.sin(anchorA) * ring.radius;
			ctx.beginPath();
			ctx.moveTo(rx, ry);
			ctx.lineTo(canFitRight ? labelX - 4 : labelX - 90, ly);
			ctx.lineWidth = .75;
			ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.25)`;
			ctx.stroke();
			ctx.font = `10px ${FONT_MONO}`;
			drawHaloText(ctx, `#${truncateLabel(displayChannel(ring.channel.id, ring.channel.name), 18)}`, labelX, ly, `rgba(${theme.inkRgb}, 0.85)`, theme.paper, canFitRight ? "left" : "right");
		}
		const step = pathway.steps.find((st) => st.event.id === focusId) ?? pathway.steps[pathway.steps.length - 1];
		if (step && layout.dialInnerR >= 34) {
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.font = `600 13px ${FONT_MONO}`;
			ctx.fillStyle = theme.ink;
			ctx.fillText(formatHourMin(step.event.tsMs), layout.dialCx, layout.dialCy - 12);
			ctx.font = `10px ${FONT_MONO}`;
			ctx.fillStyle = `rgba(${theme.inkRgb}, 0.72)`;
			ctx.fillText(`${pathway.steps.length} ${pathway.steps.length === 1 ? "ev" : "steps"}`, layout.dialCx, layout.dialCy + 3);
			ctx.font = `9.5px ${FONT_MONO}`;
			ctx.fillStyle = `rgba(${theme.inkRgb}, 0.48)`;
			const chName = displayChannel(step.event.channelId, step.channelName);
			ctx.fillText(pathway.spanMs > 0 ? `+${formatDuration(pathway.spanMs)}` : `#${truncateLabel(chName, 11)}`, layout.dialCx, layout.dialCy + 17);
		}
	} else if (layout.mode === "cascade") {
		const hy = Math.floor(layout.horizonY) + .5;
		ctx.beginPath();
		ctx.moveTo(layout.plotLeft, hy);
		ctx.lineTo(layout.plotRight, hy);
		ctx.lineWidth = 1;
		ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.26)`;
		ctx.stroke();
	}
	for (const s of pathway.synapses) {
		if (s.kind === "bridge") continue;
		const from = layout.markByEventId.get(s.fromEventId);
		const to = layout.markByEventId.get(s.toEventId);
		if (!from || !to) continue;
		const strokeCurve = () => {
			if (layout.mode === "score") strokeScoreSynapse(ctx, from, to, s, layout.staveByChannel.get(s.toChannelId)?.height ?? 24, true);
			else if (layout.mode === "dial") strokeDialSynapse(ctx, layout, from, to, s, true);
			else strokeCascadeSynapse(ctx, from, to);
		};
		const baseW = s.crossChannel && s.kind === "citation" ? 2.1 : 1.65;
		ctx.save();
		ctx.setLineDash([]);
		ctx.lineWidth = baseW + 2.6;
		ctx.globalAlpha = .72;
		ctx.strokeStyle = theme.paper;
		strokeCurve();
		ctx.restore();
		ctx.lineWidth = baseW;
		if (s.kind === "citation" && s.crossChannel) {
			ctx.setLineDash([]);
			ctx.strokeStyle = theme.cite;
		} else if (s.isAgent) {
			ctx.setLineDash([]);
			ctx.strokeStyle = theme.agent;
		} else {
			ctx.setLineDash([]);
			ctx.strokeStyle = theme.ink;
		}
		strokeCurve();
		if (layout.mode === "cascade" && s.crossChannel) {
			const rawCh = graph.channelById.get(s.toChannelId)?.name ?? s.toChannelId.slice(0, 8);
			const toCh = displayChannel(s.toChannelId, rawCh);
			ctx.font = `9.5px ${FONT_MONO}`;
			drawHaloText(ctx, `→ #${truncateLabel(toCh, 18)}`, Math.min(layout.plotRight - 8, to.x + 8), to.y - 2, s.kind === "citation" ? theme.cite : `rgba(${theme.inkRgb}, 0.9)`, theme.paper, "left");
		}
	}
	ctx.setLineDash([]);
	let focusedMark = null;
	let focusedStep = pathway.steps[0];
	pathway.steps[0];
	for (const step of pathway.steps) {
		const m = layout.markByEventId.get(step.event.id);
		if (!m) continue;
		const isFocus = step.event.id === focusId;
		const isReaderHover = Boolean(readerHoverEventId && step.event.id === readerHoverEventId);
		if (isFocus) {
			focusedMark = m;
			focusedStep = step;
		}
		if (isReaderHover) {}
		const r = isFocus ? 5.2 : isReaderHover ? 4.4 : isPinned ? 3.6 : 3.2;
		ctx.beginPath();
		ctx.arc(m.x, m.y, r + 2, 0, Math.PI * 2);
		ctx.fillStyle = theme.paper;
		ctx.fill();
		ctx.beginPath();
		ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
		ctx.fillStyle = step.event.audience === "agents" ? theme.paper : step.event.isAgent ? theme.agent : theme.ink;
		ctx.fill();
		ctx.lineWidth = isFocus ? 1.9 : 1.35;
		ctx.strokeStyle = step.event.isAgent ? theme.agent : theme.ink;
		ctx.stroke();
		if (isFocus) {
			ctx.beginPath();
			ctx.arc(m.x, m.y, 9.5, 0, Math.PI * 2);
			ctx.lineWidth = isPinned ? 1.6 : 1.25;
			ctx.strokeStyle = isPinned ? theme.now : `rgba(${theme.inkRgb}, 0.72)`;
			ctx.stroke();
			if (isPinned) {
				ctx.beginPath();
				ctx.arc(m.x, m.y, 13.5, 0, Math.PI * 2);
				ctx.lineWidth = .85;
				ctx.strokeStyle = theme.light ? "rgba(210, 70, 47, 0.36)" : "rgba(255, 90, 60, 0.38)";
				ctx.stroke();
			}
		} else if (isReaderHover) {
			ctx.beginPath();
			ctx.arc(m.x, m.y, 9.5, 0, Math.PI * 2);
			ctx.lineWidth = 1.3;
			ctx.strokeStyle = step.event.isAgent ? theme.agent : theme.ink;
			ctx.stroke();
		}
		if (isPinned ? pathway.steps.length <= 24 || step.index === 1 || isFocus || isReaderHover || step.crossChannelFromPrev : pathway.steps.length <= 8 || step.index === 1 || isFocus || step.crossChannelFromPrev) {
			ctx.font = `700 9.5px ${FONT_MONO}`;
			const numY = m.y - (isFocus ? 17 : isReaderHover ? 14 : 11);
			drawHaloText(ctx, String(step.index), m.x, numY, isFocus && isPinned ? theme.now : isFocus || isReaderHover ? theme.ink : `rgba(${theme.inkRgb}, 0.88)`, theme.paper, "center");
		}
	}
	const calloutMark = !isPinned ? focusedMark : null;
	const calloutStep = !isPinned ? focusedStep : null;
	if (calloutMark && calloutStep) {
		const deltaStr = calloutStep.deltaMs !== null ? ` · +${formatDuration(calloutStep.deltaMs)}` : "";
		const roleTag = calloutStep.event.isAgent ? "agent" : "human";
		const actorLabel = displayActor(calloutStep.event.pubkey, calloutStep.event.isAgent, calloutStep.actorName);
		const channelLabel = displayChannel(calloutStep.event.channelId, calloutStep.channelName);
		const evShort = displayEventId(calloutStep.event.id);
		const shape = describeContentShape(calloutStep.event);
		const metaLine = `${formatClock(calloutStep.event.tsMs)} · #${truncateLabel(channelLabel, 18)} · ${truncateLabel(actorLabel, 16)} (${roleTag})${deltaStr}`;
		const shapeLine = `kind:${calloutStep.event.event.kind} · ${evShort} · ${shape.summary}`;
		const chStat = graph.channelById.get(calloutStep.event.channelId);
		const chStatLabel = chStat ? displayChannel(chStat.id, chStat.name) : "";
		const chainLine = pathway.steps.length > 1 ? `Step ${calloutStep.index}/${pathway.steps.length} · ${calloutStep.relationLabel}${pathway.spanMs > 0 ? ` · span ${formatDuration(pathway.spanMs)}` : ""}${pathway.channelIds.size > 1 ? ` · ${pathway.channelIds.size} ch` : ""} · click to inspect linkage` : `Standalone${chStat ? ` · #${truncateLabel(chStatLabel, 14)} (${chStat.eventCount} ev)` : ""} · click to inspect`;
		ctx.font = `600 10.5px ${FONT_MONO}`;
		const w1 = ctx.measureText(metaLine).width;
		ctx.font = `10.5px ${FONT_MONO}`;
		const w2 = ctx.measureText(shapeLine).width;
		ctx.font = `9.5px ${FONT_MONO}`;
		const w3 = ctx.measureText(chainLine).width;
		const padX = 9;
		const padY = 6;
		const boxW = Math.min(layout.width - 28, Math.max(w1, w2, w3) + 18);
		const boxH = 56;
		let bx = calloutMark.x + 16 + boxW > layout.width - 14 ? calloutMark.x - 16 - boxW : calloutMark.x + 16;
		bx = Math.max(12, Math.min(layout.width - boxW - 12, bx));
		let by = calloutMark.y - boxH * .5;
		by = Math.max(layout.plotTop + 4, Math.min(layout.plotBottom - boxH - 8, by));
		ctx.save();
		ctx.fillStyle = theme.light ? "rgba(255, 255, 255, 0.92)" : "rgba(8, 8, 8, 0.90)";
		ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.22)`;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.rect(Math.floor(bx) + .5, Math.floor(by) + .5, Math.round(boxW), Math.round(boxH));
		ctx.fill();
		ctx.stroke();
		const tx = bx + padX;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		ctx.font = `600 10.5px ${FONT_MONO}`;
		ctx.fillStyle = calloutStep.event.isAgent ? theme.agent : theme.ink;
		ctx.fillText(metaLine, tx, by + padY + 7, boxW - 18);
		ctx.font = `10.5px ${FONT_MONO}`;
		ctx.fillStyle = `rgba(${theme.inkRgb}, 0.88)`;
		ctx.fillText(shapeLine, tx, by + padY + 23, boxW - 18);
		ctx.font = `9.5px ${FONT_MONO}`;
		ctx.fillStyle = `rgba(${theme.inkRgb}, 0.58)`;
		ctx.fillText(chainLine, tx, by + padY + 38, boxW - 18);
		ctx.restore();
	}
	ctx.restore();
}
// src/art-trace-reader.tsx
var MAX_RAIL_LANE = 4;
/**
* Compute compact git-graph/circuit rail lanes so linear chains stay straight
* on lane 0 while fan-outs and multi-agent branches step cleanly onto parallel
* vertical rails without clutter.
*/
function computeRailLayout(steps) {
	const n = steps.length;
	const lanes = new Array(n).fill(0);
	const edges = [];
	const childrenByIdx = /* @__PURE__ */ new Map();
	const lastChildIdx = new Array(n).fill(-1);
	for (let i = 0; i < n; i++) {
		const pStep = steps[i].parentStepIndex;
		if (pStep !== null && pStep >= 1 && pStep <= n && pStep - 1 < i) {
			const pIdx = pStep - 1;
			const list = childrenByIdx.get(pIdx) ?? [];
			list.push(i);
			childrenByIdx.set(pIdx, list);
			if (i > lastChildIdx[pIdx]) lastChildIdx[pIdx] = i;
		}
	}
	const laneOccupiedUntil = new Array(5).fill(-1);
	const firstChildAssigned = /* @__PURE__ */ new Set();
	const pickFreeLane = (idx, preferred) => {
		if (laneOccupiedUntil[preferred] < idx) return preferred;
		for (let l = 0; l <= MAX_RAIL_LANE; l++) if (laneOccupiedUntil[l] < idx) return l;
		return MAX_RAIL_LANE;
	};
	for (let i = 0; i < n; i++) {
		const step = steps[i];
		const pStep = step.parentStepIndex;
		if (!(pStep !== null && pStep >= 1 && pStep <= n && pStep - 1 < i)) {
			const lane = pickFreeLane(i, 0);
			lanes[i] = lane;
			if (lastChildIdx[i] > i) laneOccupiedUntil[lane] = Math.max(laneOccupiedUntil[lane], lastChildIdx[i]);
		} else {
			const pIdx = pStep - 1;
			const pLane = lanes[pIdx];
			let lane;
			if (!firstChildAssigned.has(pIdx)) {
				firstChildAssigned.add(pIdx);
				lane = pLane;
			} else lane = pickFreeLane(i, Math.min(MAX_RAIL_LANE, pLane + 1));
			lanes[i] = lane;
			if (lastChildIdx[i] > i) laneOccupiedUntil[lane] = Math.max(laneOccupiedUntil[lane], lastChildIdx[i]);
			const isCite = step.relation === "cited" || step.crossChannelFromPrev;
			edges.push({
				id: `${steps[pIdx].event.id}->${step.event.id}`,
				fromIdx: pIdx,
				toIdx: i,
				fromEventId: steps[pIdx].event.id,
				toEventId: step.event.id,
				fromLane: pLane,
				toLane: lane,
				kind: isCite ? "cite" : step.event.isAgent ? "agent" : "human"
			});
		}
	}
	let maxLane = 0;
	for (const l of lanes) if (l > maxLane) maxLane = l;
	return {
		lanes,
		maxLane,
		edges
	};
}
function formatTtl(sec) {
	if (sec < 3600) return `${Math.round(sec / 60)}m ttl`;
	if (sec < 86400) return `${Math.round(sec / 3600)}h ttl`;
	return `${Math.round(sec / 86400)}d ttl`;
}
function edgeBadge(step) {
	if (step.relation === "origin") return null;
	const target = step.parentStepIndex ? ` → ${String(step.parentStepIndex).padStart(2, "0")}` : "";
	if (step.relation === "cited" || step.crossChannelFromPrev) return {
		glyph: "⤤",
		label: `buzz:// cite${target}`,
		meaning: step.crossChannelFromPrev ? "cited across channels" : "cited link",
		title: "buzz:// cite — This message pasted a buzz://message URL pointing back to an earlier event, linking work across channels or threads.",
		cross: true
	};
	const via = step.event.via;
	if (via === "request") return {
		glyph: "↳",
		label: `buzz:request${target}`,
		meaning: "triggered by",
		title: "buzz:request — Explicit Buzz handoff tag recording the exact message ID that woke up or triggered this agent turn.",
		cross: false
	};
	if (via === "reply") return {
		glyph: "↳",
		label: `e:reply${target}`,
		meaning: "replied to",
		title: "e:reply (NIP-10) — Standard Nostr reply tag pointing directly to the specific message this event answers.",
		cross: false
	};
	if (via === "root") return {
		glyph: "↳",
		label: `e:root${target}`,
		meaning: "in thread",
		title: "e:root (NIP-10) — Standard Nostr thread-root tag attaching this reply to the thread's opening message.",
		cross: false
	};
	return {
		glyph: "↳",
		label: `e:link${target}`,
		meaning: "linked to",
		title: "e:link — Generic Nostr event reference tag pointing to a prior event ID.",
		cross: false
	};
}
function tagTooltip(key) {
	switch (key) {
		case "h": return "h — Channel ID (NIP-29 group) where this event was posted.";
		case "buzz:request": return "buzz:request — The exact triggering message ID that started this agent turn.";
		case "e": return "e — Nostr event reference (reply or thread root) linking this message to an earlier event.";
		case "audience": return "audience — Buzz visibility tier (everyone, details, or agents-only).";
		case "auth": return "auth — Proves this event was posted by an agent authorized by its human owner.";
		case "p": return "p — Mentioned pubkeys notified by this event.";
		case "ms": return "ms — Millisecond precision timestamp suffix.";
		default: return `${key} — Nostr event tag.`;
	}
}
function TraceReader({ pathway, graph, focusedEventId, hoveredEventId, mindFocus, isZoomed, redact, redaction, channelMetaFallback, onSelectEvent, onHoverEvent, onStepDelta, onFollowActor, onZoomToTrace, onJumpToEvent, onClose }) {
	const [peek, setPeek] = React.useState(false);
	const [showGuide, setShowGuide] = React.useState(false);
	const activeStepRef = React.useRef(null);
	const ladderRef = React.useRef(null);
	const anchorRefs = React.useRef([]);
	const [railGeo, setRailGeo] = React.useState({
		ys: [],
		height: 0
	});
	const peekEnabled = peek && !redact;
	const focusedIdx = Math.max(0, pathway.steps.findIndex((s) => s.event.id === focusedEventId));
	const focusedStep = pathway.steps[focusedIdx] ?? pathway.steps[0];
	React.useEffect(() => {
		const el = activeStepRef.current;
		if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({
			block: "nearest",
			behavior: "smooth"
		});
	}, [focusedEventId]);
	const rail = React.useMemo(() => computeRailLayout(pathway.steps), [pathway.steps]);
	const railPaddingLeft = 22 + rail.maxLane * 11;
	const measureRail = React.useCallback(() => {
		const ol = ladderRef.current;
		if (!ol) return;
		const olRect = ol.getBoundingClientRect();
		const ys = [];
		let hasRealLayout = false;
		for (let i = 0; i < pathway.steps.length; i++) {
			const anchor = anchorRefs.current[i];
			if (anchor) {
				const r = anchor.getBoundingClientRect();
				if (r.height > 0) {
					hasRealLayout = true;
					ys.push(r.top - olRect.top + r.height * .5);
					continue;
				}
			}
			ys.push(i * 58 + 20);
		}
		const h = hasRealLayout ? Math.max(ol.scrollHeight, olRect.height) : pathway.steps.length * 58;
		setRailGeo((cur) => {
			if (cur.height === h && cur.ys.length === ys.length && cur.ys.every((v, idx) => Math.abs(v - ys[idx]) < .5)) return cur;
			return {
				ys,
				height: h
			};
		});
	}, [pathway.steps.length]);
	React.useLayoutEffect(() => {
		measureRail();
		const ol = ladderRef.current;
		if (!ol || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(() => measureRail());
		ro.observe(ol);
		return () => ro.disconnect();
	}, [
		measureRail,
		peekEnabled,
		redact,
		pathway.steps
	]);
	const archetype = React.useMemo(() => classifyPathwayArchetype(pathway), [pathway]);
	const displayChannel = (channelId, fallback) => redact && redaction ? redaction.channelName(channelId) : fallback;
	const displayActor = (pubkey, isAgent, fallback) => redact && redaction ? redaction.actorName(pubkey, isAgent) : fallback;
	const displayEventId = (eventId) => redact && redaction ? redaction.eventId(eventId) : eventId.slice(0, 6);
	const focusedActorPubkey = focusedStep?.event.pubkey ?? "";
	const focusedActorName = focusedStep ? displayActor(focusedStep.event.pubkey, focusedStep.event.isAgent, focusedStep.actorName) : "";
	const isFollowingFocused = Boolean(mindFocus && mindFocus.rootPubkey === focusedActorPubkey);
	const channelSpecimens = React.useMemo(() => {
		const seen = /* @__PURE__ */ new Set();
		const list = [];
		for (const s of pathway.steps) {
			const cid = s.event.channelId;
			if (seen.has(cid)) continue;
			seen.add(cid);
			const region = graph.channelById.get(cid);
			const liveMeta = getChannelMeta(cid);
			const fallbackMeta = channelMetaFallback?.get(cid);
			const merged = liveMeta || fallbackMeta ? {
				...fallbackMeta,
				...liveMeta
			} : void 0;
			list.push({
				id: cid,
				name: displayChannel(cid, region?.name ?? s.channelName),
				dayEvents: region?.eventCount ?? 0,
				meta: merged
			});
		}
		return list;
	}, [
		pathway.steps,
		graph.channelById,
		channelMetaFallback,
		redact,
		redaction
	]);
	const secondaryTags = archetype.tags.filter((t) => t !== archetype.primary);
	const canStep = pathway.steps.length > 1;
	const activeHighlightId = hoveredEventId ?? focusedEventId;
	const originStep = pathway.steps[0];
	const originRole = originStep?.event.isAgent ? "agent" : "human";
	const originActor = originStep ? displayActor(originStep.event.pubkey, originStep.event.isAgent, originStep.actorName) : "";
	const originActorPhrase = originActor.toLowerCase().startsWith(originRole) ? originActor : `${originRole} ${originActor}`;
	const originChannel = originStep ? displayChannel(originStep.event.channelId, graph.channelById.get(originStep.event.channelId)?.name ?? originStep.channelName) : "";
	const followUpCount = Math.max(0, pathway.steps.length - 1);
	const chCount = pathway.channelIds.size;
	const laneX = (lane) => 12 + lane * 11;
	return /* @__PURE__ */ React.createElement("aside", {
		className: "bv-ls",
		"aria-label": "Nostr linkage sheet"
	}, /* @__PURE__ */ React.createElement("header", { className: "bv-ls-head" }, /* @__PURE__ */ React.createElement("div", { className: "bv-ls-head-row" }, /* @__PURE__ */ React.createElement("div", { className: "bv-ls-title" }, /* @__PURE__ */ React.createElement("span", { className: `bv-ls-arch type-${archetype.primary}` }, TRACE_TYPE_META[archetype.primary].label), secondaryTags.map((t) => /* @__PURE__ */ React.createElement("span", {
		key: t,
		className: "bv-ls-arch-sub"
	}, "· ", TRACE_TYPE_META[t].shortLabel)), redact && /* @__PURE__ */ React.createElement("span", { className: "bv-ls-redact-mark" }, "PUBLIC")), /* @__PURE__ */ React.createElement("div", { className: "bv-ls-head-actions" }, canStep && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-ls-btn",
		disabled: focusedIdx <= 0,
		onClick: () => onStepDelta(-1),
		title: "Previous event (←)",
		"aria-label": "Previous step"
	}, "←"), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-step-pos" }, String(focusedIdx + 1).padStart(2, "0"), "/", String(pathway.steps.length).padStart(2, "0")), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-ls-btn",
		disabled: focusedIdx >= pathway.steps.length - 1,
		onClick: () => onStepDelta(1),
		title: "Next event (→)",
		"aria-label": "Next step"
	}, "→")), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-ls-btn${isZoomed ? " on" : ""}`,
		onClick: onZoomToTrace,
		title: isZoomed ? "Reset to full 24h plate" : "Frame time window around this trace"
	}, isZoomed ? "24h" : "Frame"), !redact && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-ls-btn${peekEnabled ? " on" : ""}`,
		onClick: () => setPeek((v) => !v),
		"aria-pressed": peekEnabled,
		title: "Local-only opt-in preview of event text (hidden in Public mode)"
	}, peekEnabled ? "Hide text" : "Peek"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-ls-btn${showGuide ? " on" : ""}`,
		"aria-expanded": showGuide,
		onClick: () => setShowGuide((v) => !v),
		title: "Explain how Nostr tracing links (reply, request, cite) work"
	}, "?"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-ls-btn close",
		onClick: onClose,
		title: "Close linkage sheet (Esc)",
		"aria-label": "Close linkage sheet"
	}, "×"))), originStep && /* @__PURE__ */ React.createElement("p", {
		className: "bv-ls-summary",
		"aria-label": "Trace overview"
	}, pathway.missingParentId ? "This trace continues with " : "This trace starts with ", /* @__PURE__ */ React.createElement("span", { className: `bv-ls-slot ${originStep.event.isAgent ? "is-agent" : "is-human"}` }, originActorPhrase), " in ", /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot" }, "#", originChannel), followUpCount > 0 ? /* @__PURE__ */ React.createElement(React.Fragment, null, ", followed by ", /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot" }, followUpCount, " ", followUpCount === 1 ? "event" : "events"), " across ", /* @__PURE__ */ React.createElement("span", { className: `bv-ls-slot${chCount > 1 ? " is-cross" : ""}` }, chCount, " ", chCount === 1 ? "channel" : "channels"), " involving ", pathway.humanActorCount > 0 && pathway.agentActorCount > 0 ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot is-human" }, pathway.humanActorCount, " ", pathway.humanActorCount === 1 ? "human" : "humans"), " and ", /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot is-agent" }, pathway.agentActorCount, " ", pathway.agentActorCount === 1 ? "agent" : "agents")) : pathway.humanActorCount > 0 ? /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot is-human" }, pathway.humanActorCount, " ", pathway.humanActorCount === 1 ? "human" : "humans") : /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot is-agent" }, pathway.agentActorCount, " ", pathway.agentActorCount === 1 ? "agent" : "agents"), pathway.spanMs > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, " over ", /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot" }, formatDuration(pathway.spanMs))), ".") : /* @__PURE__ */ React.createElement(React.Fragment, null, " — a standalone event in ", /* @__PURE__ */ React.createElement("span", { className: "bv-ls-slot" }, "1 channel"), " involving ", /* @__PURE__ */ React.createElement("span", { className: `bv-ls-slot ${originStep.event.isAgent ? "is-agent" : "is-human"}` }, "1 ", originRole), ".")), /* @__PURE__ */ React.createElement("div", { className: "bv-ls-metrics" }, /* @__PURE__ */ React.createElement("span", null, pathway.steps.length, " ", pathway.steps.length === 1 ? "event" : "events"), /* @__PURE__ */ React.createElement("span", null, pathway.channelIds.size, " ch"), archetype.maxDepth > 0 && /* @__PURE__ */ React.createElement("span", null, "depth ", archetype.maxDepth), pathway.spanMs > 0 && /* @__PURE__ */ React.createElement("span", null, "span ", formatDuration(pathway.spanMs)), /* @__PURE__ */ React.createElement("span", null, pathway.humanActorCount, "H / ", pathway.agentActorCount, "A"))), /* @__PURE__ */ React.createElement("div", {
		className: "bv-ls-body",
		onMouseLeave: () => onHoverEvent(null)
	}, showGuide && /* @__PURE__ */ React.createElement("section", {
		className: "bv-ls-guide",
		"aria-label": "How Nostr tracing links work"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-ls-guide-title" }, "How Buzz traces link events"), /* @__PURE__ */ React.createElement("dl", { className: "bv-ls-guide-list" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, /* @__PURE__ */ React.createElement("code", { className: "bv-ls-guide-code agent" }, "buzz:request")), /* @__PURE__ */ React.createElement("dd", null, "Explicit trigger tag: when an agent wakes up to answer or work on a message, Buzz stamps", " ", /* @__PURE__ */ React.createElement("code", null, "req→id"), " pointing to the exact triggering event.")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, /* @__PURE__ */ React.createElement("code", { className: "bv-ls-guide-code" }, "e:reply"), " / ", /* @__PURE__ */ React.createElement("code", { className: "bv-ls-guide-code" }, "e:root")), /* @__PURE__ */ React.createElement("dd", null, "Standard Nostr thread tags (NIP-10) linking a reply to the specific message it answers (", /* @__PURE__ */ React.createElement("code", null, "reply"), ") or the thread's opening post (", /* @__PURE__ */ React.createElement("code", null, "root"), ").")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, /* @__PURE__ */ React.createElement("code", { className: "bv-ls-guide-code cite" }, "buzz:// cite")), /* @__PURE__ */ React.createElement("dd", null, "Cross-channel bridge: pasting a ", /* @__PURE__ */ React.createElement("code", null, "buzz://message"), " link in another channel connects follow-up work back to the source event.")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("dt", null, /* @__PURE__ */ React.createElement("code", { className: "bv-ls-guide-code" }, "kind:9"), " · ", /* @__PURE__ */ React.createElement("code", { className: "bv-ls-guide-code" }, "auth"), " ·", " ", /* @__PURE__ */ React.createElement("code", { className: "bv-ls-guide-code" }, "aud:")), /* @__PURE__ */ React.createElement("dd", null, /* @__PURE__ */ React.createElement("code", null, "kind:9"), " is a chat message; ", /* @__PURE__ */ React.createElement("code", null, "auth"), " marks an owner-authorized agent;", " ", /* @__PURE__ */ React.createElement("code", null, "aud:"), " sets visibility (", /* @__PURE__ */ React.createElement("code", null, "everyone"), ", ", /* @__PURE__ */ React.createElement("code", null, "details"), ", or", " ", /* @__PURE__ */ React.createElement("code", null, "agents"), ").")))), pathway.missingParentId && /* @__PURE__ */ React.createElement("div", {
		className: "bv-ls-missing",
		style: { paddingLeft: `${railPaddingLeft + 6}px` }
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-ls-idx" }, "··"), /* @__PURE__ */ React.createElement("span", null, "parent ", displayEventId(pathway.missingParentId), " precedes this 24h window")), /* @__PURE__ */ React.createElement("div", { className: "bv-ls-ladder-wrap" }, railGeo.ys.length === pathway.steps.length && railGeo.height > 0 && /* @__PURE__ */ React.createElement("svg", {
		className: "bv-ls-rail",
		width: railPaddingLeft + 4,
		height: railGeo.height,
		viewBox: `0 0 ${railPaddingLeft + 4} ${railGeo.height}`,
		"aria-hidden": "true"
	}, pathway.missingParentId && railGeo.ys[0] !== void 0 && /* @__PURE__ */ React.createElement("line", {
		x1: laneX(rail.lanes[0] ?? 0),
		y1: 0,
		x2: laneX(rail.lanes[0] ?? 0),
		y2: railGeo.ys[0],
		className: "bv-ls-rail-edge missing"
	}), rail.edges.map((edge) => {
		const x1 = laneX(edge.fromLane);
		const y1 = railGeo.ys[edge.fromIdx];
		const x2 = laneX(edge.toLane);
		const y2 = railGeo.ys[edge.toIdx];
		if (y1 === void 0 || y2 === void 0) return null;
		const isLit = edge.fromEventId === activeHighlightId || edge.toEventId === activeHighlightId;
		const dy = Math.max(8, y2 - y1);
		let d;
		if (Math.abs(x1 - x2) < .5) d = `M ${x1} ${y1} L ${x2} ${y2}`;
		else {
			const bend = Math.min(18, dy * .45);
			d = `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y1 + bend * .25}, ${x2} ${y1 + bend} L ${x2} ${y2}`;
		}
		return /* @__PURE__ */ React.createElement("path", {
			key: edge.id,
			d,
			className: `bv-ls-rail-edge kind-${edge.kind}${isLit ? " lit" : ""}`
		});
	}), pathway.steps.map((step, i) => {
		const cx = laneX(rail.lanes[i] ?? 0);
		const cy = railGeo.ys[i];
		if (cy === void 0) return null;
		const isFocus = step.event.id === focusedEventId;
		const isHover = step.event.id === hoveredEventId;
		return /* @__PURE__ */ React.createElement("g", { key: step.event.id }, (isFocus || isHover) && /* @__PURE__ */ React.createElement("circle", {
			cx,
			cy,
			r: isFocus ? 6 : 5,
			className: `bv-ls-rail-ring${isFocus ? " focus" : " hover"}`
		}), /* @__PURE__ */ React.createElement("circle", {
			cx,
			cy,
			r: isFocus ? 3.2 : 2.6,
			className: `bv-ls-rail-node ${step.event.isAgent ? "agent" : "human"}${isFocus ? " focus" : ""}`
		}));
	})), /* @__PURE__ */ React.createElement("ol", {
		className: "bv-ls-ladder",
		ref: ladderRef
	}, pathway.steps.map((step, idx) => {
		const isFocus = step.event.id === focusedEventId;
		const isHover = step.event.id === hoveredEventId;
		const actorLabel = displayActor(step.event.pubkey, step.event.isAgent, step.actorName);
		const chLabel = displayChannel(step.event.channelId, step.channelName);
		const evShort = displayEventId(step.event.id);
		const edge = edgeBadge(step);
		const shape = describeContentShape(step.event);
		const tags = describeEventTags(step.event, {
			redact,
			redactChannel: redaction?.channelShort,
			redactEvent: redaction?.eventId
		});
		const showCh = pathway.channelIds.size > 1 || step.index === 1;
		return /* @__PURE__ */ React.createElement("li", {
			key: step.event.id,
			className: `bv-ls-item${isFocus ? " focus" : ""}${isHover ? " hover" : ""}${step.event.isAgent ? " agent" : " human"}`
		}, edge && /* @__PURE__ */ React.createElement("div", {
			className: `bv-ls-edge${edge.cross ? " cross" : ""}`,
			style: { paddingLeft: `${railPaddingLeft + 6}px` },
			title: edge.title
		}, /* @__PURE__ */ React.createElement("span", {
			className: "bv-ls-edge-glyph",
			"aria-hidden": true
		}, edge.glyph), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-edge-kind" }, edge.label), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-edge-meaning" }, "(", edge.meaning, ")"), step.crossChannelFromPrev && /* @__PURE__ */ React.createElement("span", { className: "bv-ls-edge-hop" }, "→ #", chLabel), step.deltaMs !== null && /* @__PURE__ */ React.createElement("span", { className: "bv-ls-edge-dt" }, "+", formatDuration(step.deltaMs))), /* @__PURE__ */ React.createElement("div", {
			ref: isFocus ? activeStepRef : null,
			role: "button",
			tabIndex: 0,
			className: "bv-ls-row",
			style: { paddingLeft: `${railPaddingLeft + 6}px` },
			onClick: () => onSelectEvent(step.event.id),
			onMouseEnter: () => onHoverEvent(step.event.id),
			onKeyDown: (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onSelectEvent(step.event.id);
				}
			}
		}, /* @__PURE__ */ React.createElement("div", {
			className: "bv-ls-row-top",
			ref: (el) => {
				anchorRefs.current[idx] = el;
			}
		}, /* @__PURE__ */ React.createElement("span", { className: "bv-ls-idx" }, String(step.index).padStart(2, "0")), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-actor" }, actorLabel), showCh && /* @__PURE__ */ React.createElement("span", { className: "bv-ls-ch" }, "#", chLabel), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-time" }, formatClock(step.event.tsMs))), /* @__PURE__ */ React.createElement("div", { className: "bv-ls-row-proto" }, /* @__PURE__ */ React.createElement("span", { className: "bv-ls-kind" }, "kind:", step.event.event.kind), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-id" }, evShort), /* @__PURE__ */ React.createElement("span", {
			className: "bv-ls-sep",
			"aria-hidden": true
		}, "·"), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-shape" }, shape.summary)), tags.length > 0 && /* @__PURE__ */ React.createElement("div", {
			className: "bv-ls-row-tags",
			"aria-label": "Nostr event tags"
		}, tags.map((t, i) => /* @__PURE__ */ React.createElement("span", {
			key: `${t.key}-${i}`,
			className: `bv-ls-tag${t.key === "buzz:request" || t.key === "audience" ? " accent" : ""}`,
			title: tagTooltip(t.key)
		}, t.display))), peekEnabled && /* @__PURE__ */ React.createElement("div", { className: "bv-ls-peek" }, step.event.content.trim() || "(no text content)")));
	})))), /* @__PURE__ */ React.createElement("footer", { className: "bv-ls-foot" }, /* @__PURE__ */ React.createElement("div", {
		className: "bv-ls-specimens",
		"aria-label": "Channel metadata"
	}, channelSpecimens.map((sp) => {
		const parts = [];
		if (sp.meta?.channelType) parts.push(sp.meta.channelType);
		if (sp.meta?.visibility) parts.push(sp.meta.visibility);
		if (typeof sp.meta?.memberCount === "number" && sp.meta.memberCount > 0) parts.push(`${sp.meta.memberCount} mem`);
		if (sp.dayEvents > 0) parts.push(`${sp.dayEvents} ev/24h`);
		if (sp.meta?.huddle) parts.push("huddle");
		if (sp.meta?.archived) parts.push("archived");
		if (sp.meta?.ttlSeconds && sp.meta.ttlSeconds > 0) parts.push(formatTtl(sp.meta.ttlSeconds));
		return /* @__PURE__ */ React.createElement("div", {
			key: sp.id,
			className: "bv-ls-specimen"
		}, /* @__PURE__ */ React.createElement("span", { className: "bv-ls-specimen-ch" }, "#", sp.name), /* @__PURE__ */ React.createElement("span", { className: "bv-ls-specimen-meta" }, parts.length > 0 ? parts.join(" · ") : "relay channel"));
	})), focusedStep && /* @__PURE__ */ React.createElement("div", { className: "bv-ls-foot-actions" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-ls-btn${isFollowingFocused ? " on" : ""}`,
		onClick: () => onFollowActor(focusedActorPubkey)
	}, isFollowingFocused ? `Following ${focusedActorName}` : `Follow ${focusedActorName}`), onJumpToEvent && !redact && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-ls-btn",
		onClick: () => onJumpToEvent(focusedStep.event.channelId, focusedStep.event.id)
	}, "Open in Buzz ↗"))));
}
// src/art-trace.tsx
var HEX64$1 = /^[0-9a-f]{64}$/;
var MAX_CACHED_DAYS = 14;
var UNBOUNDED_SLICE_MAX = 1e6;
var IDLE_LOAD_PROGRESS = {
	active: false,
	source: null,
	slices: [],
	doneCount: 0,
	totalCount: 0,
	messageCount: 0
};
function buildHourlyDaySlices(sinceSec, untilSec, hoursPerSlice) {
	const stepSec = Math.max(1800, Math.round(hoursPerSlice * 3600));
	const slices = [];
	let cursor = sinceSec;
	let idx = 0;
	while (cursor <= untilSec) {
		const nextEnd = Math.min(untilSec, cursor + stepSec - 1);
		const h0 = (/* @__PURE__ */ new Date(cursor * 1e3)).getHours();
		const spanSec = untilSec - sinceSec + 1;
		const h1 = nextEnd === untilSec && spanSec >= 82e3 ? 24 : (/* @__PURE__ */ new Date((nextEnd + 1) * 1e3)).getHours();
		const label = `${String(h0).padStart(2, "0")}–${String(h1).padStart(2, "0")}`;
		const shortLabel = hoursPerSlice <= 1 ? idx % 3 === 0 ? String(h0).padStart(2, "0") : "" : label;
		slices.push({
			label,
			shortLabel,
			sinceSec: cursor,
			untilSec: Math.max(cursor, nextEnd),
			state: "pending",
			count: 0
		});
		cursor = nextEnd + 1;
		idx++;
	}
	return slices;
}
var PLATE_LABELS = {
	score: {
		short: "Score",
		aria: "Marey Score: full 24-hour calendar day across by active channels stacked as bare hairlines"
	},
	dial: {
		short: "Dial",
		aria: "24-Hour Dial: full 24-hour calendar clock around by active channels as concentric hairline rings"
	},
	cascade: {
		short: "Cascade",
		aria: "Cascade Field: full 24-hour calendar day across by causal depth descending from the origin horizon"
	}
};
function readIsLight(el) {
	return isHostLightTheme(el);
}
var CAL_WEEKDAYS = [
	"Su",
	"Mo",
	"Tu",
	"We",
	"Th",
	"Fr",
	"Sa"
];
var CAL_MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December"
];
var CAL_MONTHS_SHORT = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec"
];
var CAL_DAYS_SHORT = [
	"Sun",
	"Mon",
	"Tue",
	"Wed",
	"Thu",
	"Fri",
	"Sat"
];
function formatPickerDate(dayStartMs, todayMs) {
	const d = new Date(dayStartMs);
	const now = new Date(todayMs);
	const mon = CAL_MONTHS_SHORT[d.getMonth()];
	if (d.getFullYear() === now.getFullYear()) return `${CAL_DAYS_SHORT[d.getDay()]}, ${mon} ${d.getDate()}`;
	return `${mon} ${d.getDate()}, ${d.getFullYear()}`;
}
function TraceDateControl({ selectedDayStartMs, isToday, dayFullLabel, onSelectDay, onStepDay, onToday }) {
	const [open, setOpen] = React.useState(false);
	const [viewYear, setViewYear] = React.useState(() => new Date(selectedDayStartMs).getFullYear());
	const [viewMonth, setViewMonth] = React.useState(() => new Date(selectedDayStartMs).getMonth());
	const wrapRef = React.useRef(null);
	React.useEffect(() => {
		const d = new Date(selectedDayStartMs);
		setViewYear(d.getFullYear());
		setViewMonth(d.getMonth());
	}, [selectedDayStartMs, open]);
	React.useEffect(() => {
		if (!open) return;
		const onPointerDown = (e) => {
			if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
		};
		const onKeyDown = (e) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				setOpen(false);
			}
		};
		window.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);
	const todayStart = localDayStartMs(Date.now());
	const todayDate = new Date(todayStart);
	const todayKey = localDayKey(todayStart);
	const selectedKey = localDayKey(selectedDayStartMs);
	const canNextMonth = viewYear < todayDate.getFullYear() || viewYear === todayDate.getFullYear() && viewMonth < todayDate.getMonth();
	const stepMonth = (delta) => {
		const next = new Date(viewYear, viewMonth + delta, 1);
		setViewYear(next.getFullYear());
		setViewMonth(next.getMonth());
	};
	const startOffset = new Date(viewYear, viewMonth, 1).getDay();
	const cellCount = startOffset + new Date(viewYear, viewMonth + 1, 0).getDate() > 35 ? 42 : 35;
	const cells = [];
	for (let i = 0; i < cellCount; i++) {
		const d = new Date(viewYear, viewMonth, 1 - startOffset + i);
		const ms = localDayStartMs(d.getTime());
		cells.push({
			ms,
			num: d.getDate(),
			inMonth: d.getMonth() === viewMonth,
			key: localDayKey(ms),
			future: ms > todayStart
		});
	}
	const pickDay = (ms) => {
		onSelectDay(ms);
		setOpen(false);
	};
	const buttonLabel = formatPickerDate(selectedDayStartMs, todayStart);
	return /* @__PURE__ */ React.createElement("div", {
		className: "bv-day-group",
		ref: wrapRef
	}, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-btn bv-day-today-btn",
		disabled: isToday,
		onClick: onToday,
		title: isToday ? "Viewing Today" : "Jump back to Today (T)"
	}, "Today"), /* @__PURE__ */ React.createElement("div", {
		className: "bv-trace-seg bv-day-pager",
		role: "group",
		"aria-label": "Day navigation"
	}, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-trace-seg-btn bv-day-step",
		onClick: () => onStepDay(-1),
		"aria-label": "Previous day",
		title: "Previous day ([)"
	}, "‹"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-date-trigger${open ? " on" : ""}`,
		"aria-expanded": open,
		"aria-haspopup": "dialog",
		"aria-label": "Choose date",
		title: `${dayFullLabel} — click to open calendar`,
		onClick: () => setOpen((v) => !v)
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-date-trigger-text" }, buttonLabel)), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-trace-seg-btn bv-day-step",
		disabled: isToday,
		onClick: () => onStepDay(1),
		"aria-label": "Next day",
		title: isToday ? "Already on Today" : "Next day (])"
	}, "›")), open && /* @__PURE__ */ React.createElement("div", {
		className: "bv-cal-pop",
		role: "dialog",
		"aria-label": "Choose date"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-cal-head" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cal-nav",
		"aria-label": "Previous month",
		onClick: () => stepMonth(-1)
	}, "‹"), /* @__PURE__ */ React.createElement("span", { className: "bv-cal-title" }, CAL_MONTHS[viewMonth], " ", viewYear), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cal-nav",
		"aria-label": "Next month",
		disabled: !canNextMonth,
		onClick: () => stepMonth(1)
	}, "›")), /* @__PURE__ */ React.createElement("div", {
		className: "bv-cal-dow",
		"aria-hidden": true
	}, CAL_WEEKDAYS.map((w) => /* @__PURE__ */ React.createElement("span", { key: w }, w))), /* @__PURE__ */ React.createElement("div", { className: "bv-cal-grid" }, cells.map((c) => {
		const isSelected = c.key === selectedKey;
		const isCellToday = c.key === todayKey;
		return /* @__PURE__ */ React.createElement("button", {
			key: c.key,
			type: "button",
			disabled: c.future,
			"aria-pressed": isSelected,
			"aria-label": c.key,
			className: `bv-cal-day${c.inMonth ? "" : " out"}${isSelected ? " on" : ""}${isCellToday ? " today" : ""}`,
			onClick: () => pickDay(c.ms)
		}, c.num);
	})), /* @__PURE__ */ React.createElement("div", { className: "bv-cal-foot" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cal-quick",
		disabled: isToday,
		onClick: () => pickDay(todayStart)
	}, "Today"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cal-quick",
		onClick: () => pickDay(shiftLocalDayMs(todayStart, -1))
	}, "Yesterday"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cal-quick",
		onClick: () => pickDay(shiftLocalDayMs(todayStart, -7))
	}, "7d ago"))));
}
function TraceVignette({ channelId, channelName, focusEventId, compact = false, onControls }) {
	const relayState = useRelayState();
	const firehose = useFirehoseState();
	const viewerPk = relayState.pubkey ?? null;
	const dayCacheRef = React.useRef(/* @__PURE__ */ new Map());
	const extraEventsRef = React.useRef(/* @__PURE__ */ new Map());
	const channelNamesRef = React.useRef(/* @__PURE__ */ new Map());
	const channelMetaFallbackRef = React.useRef(/* @__PURE__ */ new Map());
	const requestedMetaRef = React.useRef(/* @__PURE__ */ new Set());
	const typingRef = React.useRef(/* @__PURE__ */ new Map());
	const stageRef = React.useRef(null);
	const canvasRef = React.useRef(null);
	const baseCanvasRef = React.useRef(null);
	const [plateMode, setPlateMode] = React.useState(() => {
		const saved = artPref.get("trace-plate-v2", "dial");
		return saved === "score" || saved === "cascade" ? saved : "dial";
	});
	const [traceTypeFilter, setTraceTypeFilter] = React.useState("all");
	const [redact, setRedact] = React.useState(() => artPref.get("trace-redact", "0") === "1");
	const [cacheEpoch, setCacheEpoch] = React.useState(0);
	const [isLight, setIsLight] = React.useState(() => readIsLight());
	const rootRef = React.useRef(null);
	const [stageSize, setStageSize] = React.useState({
		w: 960,
		h: 600
	});
	const [dataRev, setDataRev] = React.useState(0);
	const [profileRev, setProfileRev] = React.useState(0);
	const [loading, setLoading] = React.useState(true);
	const loadingRef = React.useRef(true);
	loadingRef.current = loading;
	const [loadProgress, setLoadProgress] = React.useState(IDLE_LOAD_PROGRESS);
	const [loadError, setLoadError] = React.useState(null);
	const [hoveredEventId, setHoveredEventId] = React.useState(null);
	const [pinnedEventId, setPinnedEventId] = React.useState(() => focusEventId ?? null);
	const [activeStepEventId, setActiveStepEventId] = React.useState(() => focusEventId ?? null);
	const [frozenSnapshot, setFrozenSnapshot] = React.useState(null);
	const [snapshotKey, setSnapshotKey] = React.useState("");
	const [readerHoverEventId, setReaderHoverEventId] = React.useState(null);
	const [lens, setLens] = React.useState("relay");
	const [mindTarget, setMindTarget] = React.useState(null);
	const [nowAnchorMs, setNowAnchorMs] = React.useState(() => Date.now());
	const [selectedDayStartMs, setSelectedDayStartMs] = React.useState(() => localDayStartMs(Date.now()));
	const lastTodayStartRef = React.useRef(localDayStartMs(Date.now()));
	const selectedDayEndMs = React.useMemo(() => localDayEndMs(selectedDayStartMs), [selectedDayStartMs]);
	const selectedDayKey = React.useMemo(() => localDayKey(selectedDayStartMs), [selectedDayStartMs]);
	const selectedDayKeyRef = React.useRef(selectedDayKey);
	selectedDayKeyRef.current = selectedDayKey;
	const dayLabel = React.useMemo(() => formatDayLabel(selectedDayStartMs, nowAnchorMs), [selectedDayStartMs, nowAnchorMs]);
	const isToday = dayLabel.isToday;
	const [customWindow, setCustomWindow] = React.useState(null);
	const [scoreScrollY, setScoreScrollY] = React.useState(0);
	const [dialTransform, setDialTransform] = React.useState({
		zoom: 1,
		panX: 0,
		panY: 0
	});
	const pointerRef = React.useRef({
		x: null,
		y: null
	});
	const dragRef = React.useRef({
		kind: null,
		startX: 0,
		startY: 0,
		origPanX: 0,
		origPanY: 0,
		moved: false
	});
	const [zoomBrush, setZoomBrush] = React.useState(null);
	const ripplesRef = React.useRef([]);
	const [overlayTick, setOverlayTick] = React.useState(0);
	const [findOpen, setFindOpen] = React.useState(false);
	const [findInput, setFindInput] = React.useState("");
	const [findError, setFindError] = React.useState(null);
	React.useEffect(() => {
		return subscribeCacheCleared(() => {
			dayCacheRef.current.clear();
			extraEventsRef.current.clear();
			channelNamesRef.current.clear();
			if (channelId && channelName) channelNamesRef.current.set(channelId, channelName);
			setDataRev((v) => v + 1);
			setCacheEpoch((v) => v + 1);
		});
	}, [channelId, channelName]);
	React.useEffect(() => {
		if (channelId && channelName) channelNamesRef.current.set(channelId, channelName);
	}, [channelId, channelName]);
	React.useEffect(() => {
		const el = rootRef.current;
		setIsLight(readIsLight(el));
		return subscribeHostTheme(setIsLight, el);
	}, []);
	React.useEffect(() => {
		const timer = setInterval(() => {
			const now = Date.now();
			setNowAnchorMs(now);
			const nextToday = localDayStartMs(now);
			if (nextToday !== lastTodayStartRef.current) {
				const prevToday = lastTodayStartRef.current;
				lastTodayStartRef.current = nextToday;
				setSelectedDayStartMs((cur) => cur === prevToday ? nextToday : cur);
			}
		}, 3e4);
		return () => clearInterval(timer);
	}, []);
	React.useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const measure = () => {
			const rect = el.getBoundingClientRect();
			if (rect.width > 40 && rect.height > 40) setStageSize((cur) => Math.abs(cur.w - rect.width) < 1 && Math.abs(cur.h - rect.height) < 1 ? cur : {
				w: Math.round(rect.width),
				h: Math.round(rect.height)
			});
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	const switchPlate = React.useCallback((next) => {
		setPlateMode(next);
		artPref.set("trace-plate-v2", next);
	}, []);
	const getOrCreateBucket = React.useCallback((dayStartMs) => {
		const key = localDayKey(dayStartMs);
		const cache = dayCacheRef.current;
		let bucket = cache.get(key);
		if (bucket) {
			bucket.lastAccessedMs = Date.now();
			return bucket;
		}
		bucket = {
			key,
			dayStartMs,
			dayEndMs: localDayEndMs(dayStartMs),
			events: /* @__PURE__ */ new Map(),
			stableOrder: [],
			complete: false,
			source: null,
			lastAccessedMs: Date.now()
		};
		cache.set(key, bucket);
		if (cache.size > MAX_CACHED_DAYS) {
			const todayKey = localDayKey(localDayStartMs(Date.now()));
			const activeKey = selectedDayKeyRef.current;
			let oldestKey = null;
			let oldestAt = 1e400;
			for (const [k, b] of cache) {
				if (k === todayKey || k === activeKey || k === key) continue;
				if (b.lastAccessedMs < oldestAt) {
					oldestAt = b.lastAccessedMs;
					oldestKey = k;
				}
			}
			if (oldestKey) cache.delete(oldestKey);
		}
		return bucket;
	}, []);
	const findCachedEvent = React.useCallback((eventId) => {
		const extra = extraEventsRef.current.get(eventId);
		if (extra) return extra;
		for (const bucket of dayCacheRef.current.values()) {
			const hit = bucket.events.get(eventId);
			if (hit) return hit;
		}
	}, []);
	const ingestEvents = React.useCallback((incoming, markLive = false, opts) => {
		let visibleChanged = false;
		const pks = [];
		const nowPerf = performance.now();
		const activeKey = selectedDayKeyRef.current;
		for (const e of incoming) {
			if (e.kind === 39e3) {
				const d = tag$1(e, "d");
				const nm = tag$1(e, "name");
				if (d) {
					if (nm && channelNamesRef.current.get(d) !== nm) {
						channelNamesRef.current.set(d, nm);
						visibleChanged = true;
					}
					const rawType = tag$1(e, "channel_type") ?? tag$1(e, "type");
					const chType = rawType === "stream" || rawType === "forum" || rawType === "dm" || rawType === "solo" || rawType === "system" ? rawType : void 0;
					const vis = e.tags.some((t) => t[0] === "private") ? "private" : e.tags.some((t) => t[0] === "public") ? "public" : void 0;
					const archived = e.tags.some((t) => t[0] === "archived") || void 0;
					const about = tag$1(e, "about");
					const prev = channelMetaFallbackRef.current.get(d);
					channelMetaFallbackRef.current.set(d, {
						...prev,
						id: d,
						name: nm ?? prev?.name ?? d.slice(0, 8),
						...chType ? { channelType: chType } : {},
						...vis ? { visibility: vis } : {},
						...archived ? { archived } : {},
						...about ? { description: about } : {}
					});
				}
				continue;
			}
			if (e.kind === 20002) {
				const ch = channelOf(e);
				if (ch && HEX64$1.test(e.pubkey)) {
					const thRoot = tag$1(e, "e");
					typingRef.current.set(`${ch}:${e.pubkey}`, {
						channelId: ch,
						threadRootId: thRoot,
						pubkey: e.pubkey,
						atMs: Date.now()
					});
					pks.push(e.pubkey);
					if (activeKey === localDayKey(localDayStartMs(Date.now()))) visibleChanged = true;
				}
				continue;
			}
			if (e.kind !== 9 && e.kind !== 1111 && e.kind !== 7) continue;
			const evDayStart = localDayStartMs(eventTimestampMs(e));
			const evDayKey = localDayKey(evDayStart);
			if (opts?.addExtra && evDayKey !== activeKey) {
				if (!extraEventsRef.current.has(e.id)) {
					extraEventsRef.current.set(e.id, e);
					visibleChanged = true;
				}
			} else {
				const bucket = getOrCreateBucket(evDayStart);
				if (bucket.events.has(e.id)) continue;
				bucket.events.set(e.id, e);
				if (evDayKey === activeKey) {
					visibleChanged = true;
					if (markLive && (e.kind === 9 || e.kind === 1111)) {
						const isAg = e.tags.some((t) => t[0] === "auth");
						ripplesRef.current.push({
							eventId: e.id,
							isAgent: isAg,
							startedAtMs: nowPerf
						});
						if (ripplesRef.current.length > 20) ripplesRef.current.shift();
						setNowAnchorMs(Date.now());
					}
				}
			}
			pks.push(e.pubkey);
			for (const t of e.tags) if ((t[0] === "p" || t[0] === "auth") && t[1] && HEX64$1.test(t[1])) pks.push(t[1]);
		}
		if (pks.length) ensureProfiles(pks);
		if (visibleChanged) setDataRev((v) => v + 1);
	}, [getOrCreateBucket]);
	const resolveMissingChannelNames = React.useCallback(async (events, signal) => {
		const missing = [];
		for (const e of events) {
			if (e.kind !== 9 && e.kind !== 1111 && e.kind !== 20002) continue;
			const ch = channelOf(e);
			if (ch && !getChannelName(ch) && !channelNamesRef.current.has(ch) && !requestedMetaRef.current.has(ch)) {
				requestedMetaRef.current.add(ch);
				missing.push(ch);
			}
		}
		if (!missing.length) return;
		for (let i = 0; i < missing.length; i += 80) {
			if (signal?.aborted) return;
			const batch = missing.slice(i, i + 80);
			const meta = await queryEvents({
				kinds: [39e3],
				"#d": batch,
				limit: batch.length
			}, {
				timeoutMs: 1e4,
				signal
			}).catch(() => []);
			if (!signal?.aborted && meta.length) ingestEvents(meta, false);
		}
	}, [ingestEvents]);
	React.useEffect(() => {
		let timer = null;
		const scheduleProfileBump = () => {
			if (loadingRef.current || timer !== null) return;
			timer = setTimeout(() => {
				timer = null;
				if (!loadingRef.current) setProfileRev((v) => v + 1);
			}, 180);
		};
		const syncChannelList = () => {
			for (const c of listChannels()) if (c.name) channelNamesRef.current.set(c.id, c.name);
			scheduleProfileBump();
		};
		syncChannelList();
		const offP = subscribeProfiles(scheduleProfileBump);
		const offC = subscribeChannels(syncChannelList);
		return () => {
			if (timer !== null) clearTimeout(timer);
			offP();
			offC();
		};
	}, []);
	React.useEffect(() => {
		const syncTyping = () => {
			const now = Date.now();
			const next = /* @__PURE__ */ new Map();
			for (const [k, v] of typingRef.current) if (now - v.atMs < 15e3) next.set(k, v);
			for (const t of getTypingSnapshot()) next.set(`${t.channelId}:${t.pubkey}`, {
				channelId: t.channelId,
				threadRootId: t.threadRootId,
				pubkey: t.pubkey,
				atMs: now
			});
			typingRef.current = next;
		};
		syncTyping();
		return subscribeTyping(syncTyping);
	}, []);
	React.useEffect(() => {
		return subscribeLive((batch) => {
			ingestEvents(batch, true);
			resolveMissingChannelNames(batch);
		});
	}, [ingestEvents, resolveMissingChannelNames]);
	React.useEffect(() => {
		if (relayState.status !== "live" && firehose.status !== "live") return;
		const ctrl = new AbortController();
		let active = true;
		const loadDay = async () => {
			const loadScopeKey = getCurrentCommunityScopeKey();
			const bucket = getOrCreateBucket(selectedDayStartMs);
			bucket.lastAccessedMs = Date.now();
			const firehoseOn = isFirehoseLive();
			const sourceKind = firehoseOn ? "firehose" : "http";
			if (bucket.complete && (!firehoseOn || bucket.source === "firehose")) {
				setLoading(false);
				setLoadError(null);
				setLoadProgress(IDLE_LOAD_PROGRESS);
				return;
			}
			if (!isToday && !bucket.complete) {
				setLoading(true);
				setLoadError(null);
				setLoadProgress({
					active: true,
					source: "cache",
					slices: [],
					doneCount: 0,
					totalCount: 0,
					messageCount: 0
				});
				const cached = await readCachedDay(bucket.key, loadScopeKey);
				if (!active || ctrl.signal.aborted || getCurrentCommunityScopeKey() !== loadScopeKey) return;
				if (cached && (!firehoseOn || cached.source === "firehose")) {
					if (cached.channelNames) {
						for (const [chId, chName] of cached.channelNames) if (!channelNamesRef.current.has(chId)) channelNamesRef.current.set(chId, chName);
					}
					const pks = [];
					for (const ev of cached.events) if (!bucket.events.has(ev.id)) {
						bucket.events.set(ev.id, ev);
						pks.push(ev.pubkey);
						for (const t of ev.tags) if ((t[0] === "p" || t[0] === "auth") && t[1] && HEX64$1.test(t[1])) pks.push(t[1]);
					}
					bucket.complete = true;
					bucket.source = cached.source;
					if (pks.length) ensureProfiles(pks);
					resolveMissingChannelNames(cached.events, ctrl.signal);
					setLoading(false);
					setLoadProgress(IDLE_LOAD_PROGRESS);
					setDataRev((v) => v + 1);
					return;
				}
			}
			const sinceSec = Math.floor(selectedDayStartMs / 1e3);
			const untilSec = isToday ? Math.floor(Date.now() / 1e3) + 5 : Math.floor(selectedDayEndMs / 1e3) - 1;
			const slices = buildHourlyDaySlices(sinceSec, untilSec, firehoseOn ? 1 : 2);
			const concurrency = firehoseOn ? 6 : 4;
			if (bucket.events.size === 0 || !isToday) setLoading(true);
			setLoadError(null);
			const staged = new Map(bucket.events);
			const sliceStates = slices.map((s) => ({ ...s }));
			let doneCount = 0;
			let hadError = false;
			let firstError = null;
			const emitProgress = () => {
				if (!active || ctrl.signal.aborted) return;
				setLoadProgress({
					active: true,
					source: sourceKind,
					slices: sliceStates.map((s) => ({ ...s })),
					doneCount,
					totalCount: sliceStates.length,
					messageCount: staged.size
				});
			};
			emitProgress();
			const fetchRangeRaw = async (rangeSince, rangeUntil) => {
				if (firehoseOn) return queryEvents({
					kinds: [9, 1111],
					since: rangeSince,
					until: rangeUntil,
					limit: 1e3
				}, {
					max: UNBOUNDED_SLICE_MAX,
					timeoutMs: 25e3,
					signal: ctrl.signal
				});
				const collected = /* @__PURE__ */ new Map();
				let until = rangeUntil;
				const limit = 500;
				while (active && !ctrl.signal.aborted) {
					const got = await queryEvents({
						kinds: [9, 1111],
						since: rangeSince,
						until,
						limit
					}, {
						timeoutMs: 22e3,
						signal: ctrl.signal
					});
					if (!active || ctrl.signal.aborted) break;
					let oldest = 1e400;
					let fresh = 0;
					for (const ev of got) {
						if (ev.created_at < oldest) oldest = ev.created_at;
						if (!collected.has(ev.id)) {
							collected.set(ev.id, ev);
							fresh++;
						}
					}
					if (got.length < limit || fresh === 0 || !Number.isFinite(oldest) || oldest <= rangeSince) break;
					until = oldest === until ? oldest - 1 : oldest;
					if (until < rangeSince) break;
				}
				return [...collected.values()];
			};
			const fetchRangeComplete = async (rangeSince, rangeUntil, depth = 0) => {
				try {
					return await fetchRangeRaw(rangeSince, rangeUntil);
				} catch (err) {
					if (!active || ctrl.signal.aborted) throw err;
					if (depth < 2 && rangeUntil - rangeSince >= 600) {
						const mid = Math.floor((rangeSince + rangeUntil) / 2);
						const [older, newer] = await Promise.all([fetchRangeComplete(rangeSince, mid, depth + 1), fetchRangeComplete(mid + 1, rangeUntil, depth + 1)]);
						return [...older, ...newer];
					}
					if (depth === 0) return fetchRangeRaw(rangeSince, rangeUntil);
					throw err;
				}
			};
			const order = sliceStates.map((_, i) => sliceStates.length - 1 - i);
			let cursor = 0;
			const worker = async () => {
				while (active && !ctrl.signal.aborted) {
					const pos = cursor++;
					if (pos >= order.length) return;
					const idx = order[pos];
					const slice = sliceStates[idx];
					slice.state = "loading";
					emitProgress();
					try {
						const got = await fetchRangeComplete(slice.sinceSec, slice.untilSec);
						if (!active || ctrl.signal.aborted) return;
						for (const ev of got) {
							if (ev.kind !== 9 && ev.kind !== 1111 && ev.kind !== 7) continue;
							if (ev.created_at < sinceSec || ev.created_at > untilSec) continue;
							if (!staged.has(ev.id)) staged.set(ev.id, ev);
						}
						slice.count = got.length;
						slice.state = "done";
					} catch (err) {
						if (!active || ctrl.signal.aborted) return;
						hadError = true;
						if (!firstError) firstError = err instanceof Error ? err.message : "Slice query failed";
						slice.state = "error";
					} finally {
						doneCount++;
						emitProgress();
					}
				}
			};
			try {
				await Promise.all(Array.from({ length: Math.min(concurrency, sliceStates.length) }, () => worker()));
				if (!active || ctrl.signal.aborted) return;
				if (staged.size === 0 && !hadError) {
					const targetIds = [];
					if (channelId) targetIds.push(channelId);
					for (const c of listChannels()) {
						if (!targetIds.includes(c.id)) targetIds.push(c.id);
						if (targetIds.length >= 20) break;
					}
					if (targetIds.length > 0) {
						const sub = await queryEvents({
							kinds: [9, 1111],
							"#h": targetIds,
							since: sinceSec,
							until: untilSec,
							limit: firehoseOn ? 1e3 : 500
						}, {
							max: UNBOUNDED_SLICE_MAX,
							timeoutMs: 25e3,
							signal: ctrl.signal
						});
						if (!active || ctrl.signal.aborted) return;
						for (const ev of sub) if (ev.kind === 9 || ev.kind === 1111 || ev.kind === 7) staged.set(ev.id, ev);
					}
				}
				for (const ev of staged.values()) bucket.events.set(ev.id, ev);
				const pks = [];
				const persistedEvents = [...bucket.events.values()];
				for (const ev of persistedEvents) {
					pks.push(ev.pubkey);
					for (const t of ev.tags) if ((t[0] === "p" || t[0] === "auth") && t[1] && HEX64$1.test(t[1])) pks.push(t[1]);
				}
				if (pks.length) ensureProfiles(pks);
				resolveMissingChannelNames(persistedEvents, ctrl.signal);
				if (!hadError || bucket.events.size > 0) {
					bucket.complete = !hadError;
					bucket.source = sourceKind;
				} else if (firstError) setLoadError(firstError);
				if (!isToday && !hadError && persistedEvents.length > 0) {
					const chPairs = [];
					const seenCh = /* @__PURE__ */ new Set();
					for (const ev of persistedEvents) {
						const ch = channelOf(ev);
						if (!ch || seenCh.has(ch)) continue;
						seenCh.add(ch);
						const nm = getChannelName(ch) || channelNamesRef.current.get(ch);
						if (nm) chPairs.push([ch, nm]);
					}
					if (getCurrentCommunityScopeKey() === loadScopeKey) writeCachedDay({
						dayKey: bucket.key,
						dayStartMs: bucket.dayStartMs,
						dayEndMs: bucket.dayEndMs,
						source: sourceKind,
						savedAtMs: Date.now(),
						events: persistedEvents,
						channelNames: chPairs
					}, loadScopeKey);
				}
			} catch (err) {
				if (!active || ctrl.signal.aborted) return;
				if (bucket.events.size === 0) setLoadError(err instanceof Error ? err.message : "Could not load relay activity for this day");
			} finally {
				if (active) {
					setLoading(false);
					setLoadProgress(IDLE_LOAD_PROGRESS);
					setDataRev((v) => v + 1);
				}
			}
		};
		loadDay();
		return () => {
			active = false;
			ctrl.abort();
		};
	}, [
		selectedDayStartMs,
		selectedDayEndMs,
		isToday,
		relayState.status,
		firehose.status,
		channelId,
		cacheEpoch,
		getOrCreateBucket,
		resolveMissingChannelNames
	]);
	React.useEffect(() => {
		if (!focusEventId) return;
		setPinnedEventId(focusEventId);
		setActiveStepEventId(focusEventId);
		setFrozenSnapshot(null);
		setSnapshotKey("");
		setReaderHoverEventId(null);
		const ctrl = new AbortController();
		const ensureFocused = async () => {
			try {
				let ev = findCachedEvent(focusEventId);
				if (!ev) {
					const got = await queryEvents({
						ids: [focusEventId],
						limit: 1
					}, {
						timeoutMs: 12e3,
						signal: ctrl.signal
					});
					if (got.length) {
						ingestEvents(got, false);
						ev = got[0];
					}
				}
				let targetDayStart = null;
				if (ev) {
					targetDayStart = localDayStartMs(eventTimestampMs(ev));
					setSelectedDayStartMs((cur) => cur === targetDayStart ? cur : targetDayStart);
				}
				const ch = (ev ? channelOf(ev) : void 0) ?? channelId;
				if (ch) {
					const chFilter = {
						kinds: [9, 1111],
						"#h": [ch],
						limit: 200
					};
					if (targetDayStart !== null) {
						chFilter.since = Math.floor(targetDayStart / 1e3);
						chFilter.until = Math.floor(localDayEndMs(targetDayStart) / 1e3) - 1;
					}
					const chEvents = await queryEvents(chFilter, {
						timeoutMs: 14e3,
						signal: ctrl.signal
					}).catch(() => []);
					if (chEvents.length) {
						ingestEvents(chEvents, false);
						resolveMissingChannelNames(chEvents, ctrl.signal);
					}
				}
			} catch {}
		};
		ensureFocused();
		return () => ctrl.abort();
	}, [
		focusEventId,
		channelId,
		findCachedEvent,
		ingestEvents,
		resolveMissingChannelNames
	]);
	const resolveChannelName = React.useCallback((chId) => {
		return getChannelName(chId) || channelNamesRef.current.get(chId) || chId.slice(0, 8);
	}, []);
	const resolveProfile = React.useCallback((pk) => {
		const p = getProfileSummary(pk);
		return {
			name: p.name,
			isAgent: p.isAgent,
			owner: p.owner
		};
	}, []);
	const resolveActorName = React.useCallback((pk) => getProfileSummary(pk).name, []);
	const graph = React.useMemo(() => {
		const bucket = dayCacheRef.current.get(selectedDayKey);
		const raw = bucket ? [...bucket.events.values()] : [];
		if (extraEventsRef.current.size > 0) {
			const seen = new Set(raw.map((e) => e.id));
			for (const ex of extraEventsRef.current.values()) if (!seen.has(ex.id)) raw.push(ex);
		}
		const built = buildConnectomeGraph(raw, {
			nowMs: isToday ? nowAnchorMs : selectedDayEndMs,
			currentChannelId: channelId,
			typingSignals: isToday ? [...typingRef.current.values()] : [],
			resolveChannelName,
			resolveProfile,
			prevChannelOrder: bucket && bucket.stableOrder.length > 0 ? bucket.stableOrder : void 0,
			maxChannels: 60
		});
		if (bucket && built.channelOrder.length > 0) bucket.stableOrder = built.channelOrder;
		return built;
	}, [
		dataRev,
		profileRev,
		selectedDayKey,
		selectedDayEndMs,
		isToday,
		nowAnchorMs,
		channelId,
		resolveChannelName,
		resolveProfile
	]);
	const traceTypes = React.useMemo(() => classifyGraphTraces(graph), [graph]);
	const activeTypeFilter = React.useMemo(() => {
		if (traceTypeFilter === "all") return null;
		return {
			key: traceTypeFilter,
			label: TRACE_TYPE_META[traceTypeFilter].shortLabel,
			traceCount: traceTypes.counts[traceTypeFilter],
			eventIds: traceTypes.eventIdsByType[traceTypeFilter],
			synapseIds: traceTypes.synapseIdsByType[traceTypeFilter]
		};
	}, [traceTypeFilter, traceTypes]);
	const redaction = React.useMemo(() => redact ? createRedactionMap(graph) : null, [redact, graph]);
	const livePinnedPathway = React.useMemo(() => {
		if (!pinnedEventId) return null;
		return traceCausalPathway(graph, { eventId: pinnedEventId }, resolveActorName, { includeBridges: false });
	}, [
		graph,
		pinnedEventId,
		resolveActorName
	]);
	const desiredKey = pinnedEventId ?? "";
	React.useEffect(() => {
		if (!pinnedEventId) {
			if (frozenSnapshot !== null) setFrozenSnapshot(null);
			if (snapshotKey !== "") setSnapshotKey("");
			return;
		}
		if (!livePinnedPathway) return;
		if (snapshotKey !== desiredKey || !frozenSnapshot) {
			setFrozenSnapshot(livePinnedPathway);
			setSnapshotKey(desiredKey);
		}
	}, [
		pinnedEventId,
		livePinnedPathway,
		desiredKey,
		snapshotKey,
		frozenSnapshot
	]);
	const pinnedPathway = frozenSnapshot ?? livePinnedPathway;
	const hoveredPathway = React.useMemo(() => {
		if (pinnedPathway || !hoveredEventId) return null;
		return traceCausalPathway(graph, { eventId: hoveredEventId }, resolveActorName, { includeBridges: false });
	}, [
		pinnedPathway,
		hoveredEventId,
		graph,
		resolveActorName
	]);
	const activePathway = pinnedPathway ?? hoveredPathway;
	const focusedEventId = React.useMemo(() => {
		if (pinnedPathway) {
			if (hoveredEventId && pinnedPathway.eventIds.has(hoveredEventId)) return hoveredEventId;
			if (activeStepEventId && pinnedPathway.eventIds.has(activeStepEventId)) return activeStepEventId;
			return pinnedPathway.focusEventId;
		}
		return hoveredEventId;
	}, [
		pinnedPathway,
		hoveredEventId,
		activeStepEventId
	]);
	const focusedStep = React.useMemo(() => {
		if (!pinnedPathway) return null;
		return pinnedPathway.steps.find((s) => s.event.id === (activeStepEventId ?? pinnedPathway.focusEventId)) ?? pinnedPathway.steps[0] ?? null;
	}, [pinnedPathway, activeStepEventId]);
	const hoveredStep = React.useMemo(() => {
		if (!hoveredPathway || !hoveredEventId) return null;
		return hoveredPathway.steps.find((s) => s.event.id === hoveredEventId) ?? hoveredPathway.steps[0] ?? null;
	}, [hoveredPathway, hoveredEventId]);
	const describeStepContext = React.useCallback((pathway, step) => {
		const actor = graph.actorByPubkey.get(step.event.pubkey);
		const ownerName = actor?.ownerPubkey ? resolveActorName(actor.ownerPubkey) : null;
		const ch = graph.channelById.get(step.event.channelId);
		const channelTrail = [];
		for (const st of pathway.steps) if (!channelTrail.includes(st.channelName)) channelTrail.push(st.channelName);
		const trailText = channelTrail.length <= 3 ? channelTrail.map((c) => `#${c}`).join(" → ") : `${channelTrail.slice(0, 2).map((c) => `#${c}`).join(" → ")} → +${channelTrail.length - 2} more`;
		const partBits = [];
		if (pathway.humanActorCount > 0) partBits.push(`${pathway.humanActorCount} ${pathway.humanActorCount === 1 ? "human" : "humans"}`);
		if (pathway.agentActorCount > 0) partBits.push(`${pathway.agentActorCount} ${pathway.agentActorCount === 1 ? "agent" : "agents"}`);
		const msgBits = [];
		if (step.event.depth > 0) msgBits.push(`depth ${step.event.depth}`);
		if (step.event.descendantCount > 0) msgBits.push(`${step.event.descendantCount} ${step.event.descendantCount === 1 ? "reply" : "replies"}`);
		if (step.event.audience === "agents") msgBits.push("agents-only");
		if (step.event.citedLinks.length > 0) msgBits.push(`${step.event.citedLinks.length} ${step.event.citedLinks.length === 1 ? "citation" : "citations"}`);
		return {
			ownerName,
			actorDayMsgs: actor?.eventCount ?? 1,
			actorDayChannels: actor?.channels.size ?? 1,
			channelDayMsgs: ch?.eventCount ?? 1,
			trailText,
			participantsText: partBits.join(", "),
			msgBitsText: msgBits.join(" · ")
		};
	}, [graph, resolveActorName]);
	const mindFocus = React.useMemo(() => {
		if (mindTarget) return computeMindFocus(graph, mindTarget.pubkey, {
			includeFleet: mindTarget.includeFleet,
			label: mindTarget.label
		});
		if (lens === "fleet" && viewerPk) return computeMindFocus(graph, viewerPk, {
			includeFleet: true,
			label: "My Fleet"
		});
		return null;
	}, [
		graph,
		mindTarget,
		lens,
		viewerPk
	]);
	const viewport = React.useMemo(() => {
		return {
			viewStartMs: customWindow ? customWindow.startMs : selectedDayStartMs,
			viewEndMs: customWindow ? customWindow.endMs : selectedDayEndMs,
			scoreScrollY,
			dialZoom: dialTransform.zoom,
			dialPanX: dialTransform.panX,
			dialPanY: dialTransform.panY
		};
	}, [
		selectedDayStartMs,
		selectedDayEndMs,
		customWindow,
		scoreScrollY,
		dialTransform
	]);
	const isZoomed = Boolean(customWindow) || plateMode === "dial" && (dialTransform.zoom > 1.02 || dialTransform.panX !== 0 || dialTransform.panY !== 0);
	const resetZoom = React.useCallback(() => {
		setCustomWindow(null);
		setScoreScrollY(0);
		setDialTransform({
			zoom: 1,
			panX: 0,
			panY: 0
		});
	}, []);
	const theme = React.useMemo(() => getPlateTheme(isLight), [isLight]);
	const layout = React.useMemo(() => {
		return computePlateLayout(plateMode, graph, stageSize.w, stageSize.h, viewport, nowAnchorMs, {
			compact,
			dayStartMs: selectedDayStartMs,
			dayEndMs: selectedDayEndMs,
			isToday,
			dayLabel: dayLabel.dial
		});
	}, [
		plateMode,
		graph,
		stageSize.w,
		stageSize.h,
		viewport,
		nowAnchorMs,
		compact,
		selectedDayStartMs,
		selectedDayEndMs,
		isToday,
		dayLabel.dial
	]);
	React.useEffect(() => {
		if (typeof document === "undefined" || loading) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		let base = baseCanvasRef.current;
		if (!base) {
			base = document.createElement("canvas");
			baseCanvasRef.current = base;
		}
		const targetW = Math.max(1, Math.round(layout.width * dpr));
		const targetH = Math.max(1, Math.round(layout.height * dpr));
		if (base.width !== targetW || base.height !== targetH) {
			base.width = targetW;
			base.height = targetH;
		}
		const bctx = base.getContext("2d");
		if (!bctx) return;
		bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		renderBasePlate(bctx, layout, graph, theme, {
			redaction,
			typeFilter: activeTypeFilter
		});
		setOverlayTick((v) => v + 1);
	}, [
		loading,
		layout,
		graph,
		theme,
		redaction,
		activeTypeFilter
	]);
	React.useEffect(() => {
		if (loading) return;
		const canvas = canvasRef.current;
		const base = baseCanvasRef.current;
		if (!canvas || !base) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const targetW = Math.max(1, Math.round(layout.width * dpr));
		const targetH = Math.max(1, Math.round(layout.height * dpr));
		if (canvas.width !== targetW || canvas.height !== targetH) {
			canvas.width = targetW;
			canvas.height = targetH;
		}
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const nowPerf = performance.now();
		ripplesRef.current = ripplesRef.current.filter((r) => nowPerf - r.startedAtMs < 1350);
		renderInteractiveOverlay(ctx, base, layout, graph, theme, {
			activePathway,
			isPinned: Boolean(pinnedPathway),
			focusedEventId,
			hoveredEventId,
			readerHoverEventId,
			mindFocus,
			typeFilter: activeTypeFilter,
			redaction,
			pointerX: pointerRef.current.x,
			pointerY: pointerRef.current.y,
			zoomBrush,
			ripples: ripplesRef.current,
			animNowMs: nowPerf
		});
	}, [
		overlayTick,
		layout,
		graph,
		theme,
		activePathway,
		pinnedPathway,
		focusedEventId,
		hoveredEventId,
		readerHoverEventId,
		mindFocus,
		activeTypeFilter,
		redaction,
		zoomBrush,
		loading
	]);
	React.useEffect(() => {
		if (ripplesRef.current.length === 0) return;
		let raf = 0;
		const step = () => {
			const nowPerf = performance.now();
			ripplesRef.current = ripplesRef.current.filter((r) => nowPerf - r.startedAtMs < 1350);
			setOverlayTick((v) => v + 1);
			if (ripplesRef.current.length > 0) raf = requestAnimationFrame(step);
		};
		raf = requestAnimationFrame(step);
		return () => cancelAnimationFrame(raf);
	}, [dataRev]);
	const pinEvent = React.useCallback((evId) => {
		setPinnedEventId(evId);
		setActiveStepEventId(evId);
		setReaderHoverEventId(null);
	}, []);
	const clearPin = React.useCallback(() => {
		setPinnedEventId(null);
		setActiveStepEventId(null);
		setFrozenSnapshot(null);
		setSnapshotKey("");
		setReaderHoverEventId(null);
	}, []);
	const goToDay = React.useCallback((targetDayStartMs) => {
		const todayStart = localDayStartMs(Date.now());
		const clamped = Math.min(localDayStartMs(targetDayStartMs), todayStart);
		if (clamped === selectedDayStartMs) return;
		extraEventsRef.current.clear();
		ripplesRef.current = [];
		setSelectedDayStartMs(clamped);
		setCustomWindow(null);
		setScoreScrollY(0);
		setDialTransform({
			zoom: 1,
			panX: 0,
			panY: 0
		});
		setHoveredEventId(null);
		setLoadError(null);
		clearPin();
	}, [selectedDayStartMs, clearPin]);
	const stepDay = React.useCallback((deltaDays) => {
		goToDay(shiftLocalDayMs(selectedDayStartMs, deltaDays));
	}, [selectedDayStartMs, goToDay]);
	const goToToday = React.useCallback(() => {
		goToDay(localDayStartMs(Date.now()));
	}, [goToDay]);
	const stepPinned = React.useCallback((delta) => {
		if (!pinnedPathway || pinnedPathway.steps.length === 0) return;
		const curIdx = pinnedPathway.steps.findIndex((s) => s.event.id === (activeStepEventId ?? pinnedPathway.focusEventId));
		const nextIdx = Math.max(0, Math.min(pinnedPathway.steps.length - 1, (curIdx < 0 ? 0 : curIdx) + delta));
		setActiveStepEventId(pinnedPathway.steps[nextIdx].event.id);
	}, [pinnedPathway, activeStepEventId]);
	const toggleZoomToTrace = React.useCallback(() => {
		if (!pinnedPathway || pinnedPathway.steps.length === 0) return;
		if (customWindow) {
			setCustomWindow(null);
			return;
		}
		let minTs = 1e400;
		let maxTs = -1e400;
		for (const st of pinnedPathway.steps) {
			if (st.event.tsMs < minTs) minTs = st.event.tsMs;
			if (st.event.tsMs > maxTs) maxTs = st.event.tsMs;
		}
		if (!Number.isFinite(minTs) || !Number.isFinite(maxTs)) return;
		const rawSpan = Math.max(6e4, maxTs - minTs);
		const pad = Math.max(9e4, rawSpan * .35);
		const startMs = Math.max(selectedDayStartMs, minTs - pad);
		const endMs = Math.min(selectedDayEndMs, maxTs + pad);
		if (endMs - startMs >= (selectedDayEndMs - selectedDayStartMs) * .96) return;
		if (plateMode === "dial") setPlateMode("score");
		setCustomWindow({
			startMs,
			endMs
		});
	}, [
		pinnedPathway,
		customWindow,
		selectedDayStartMs,
		selectedDayEndMs,
		plateMode
	]);
	const toggleRedact = React.useCallback(() => {
		setRedact((cur) => {
			const next = !cur;
			artPref.set("trace-redact", next ? "1" : "0");
			return next;
		});
	}, []);
	const handleFindSubmit = React.useCallback(async (e) => {
		e.preventDefault();
		const parsed = parseTraceInput(findInput);
		if (!parsed || !parsed.eventId && !parsed.channelId) {
			setFindError("Paste a buzz:// message link or 64-hex event ID");
			return;
		}
		setFindError(null);
		if (parsed.eventId) {
			let ev = findCachedEvent(parsed.eventId);
			if (!ev) try {
				const got = await queryEvents({
					ids: [parsed.eventId],
					limit: 1
				}, { timeoutMs: 1e4 });
				if (got.length) {
					ingestEvents(got, false);
					ev = got[0];
				}
			} catch {}
			if (ev) {
				const evDayStart = localDayStartMs(eventTimestampMs(ev));
				if (evDayStart !== selectedDayStartMs) {
					extraEventsRef.current.clear();
					setSelectedDayStartMs(evDayStart);
					setCustomWindow(null);
					setScoreScrollY(0);
				}
			}
			pinEvent(parsed.eventId);
			setFindOpen(false);
			setFindInput("");
			return;
		}
		if (parsed.channelId) {
			const ch = graph.channelById.get(parsed.channelId);
			const latest = ch?.threads[ch.threads.length - 1]?.events.slice(-1)[0];
			if (latest) {
				pinEvent(latest.id);
				setFindOpen(false);
				setFindInput("");
			} else setFindError(`No messages loaded for that channel on ${dayLabel.short}`);
		}
	}, [
		findInput,
		graph,
		findCachedEvent,
		ingestEvents,
		pinEvent,
		selectedDayStartMs,
		dayLabel.short
	]);
	React.useEffect(() => {
		const onKey = (e) => {
			if (!isEventInPluginScope(e, rootRef.current)) return;
			if (isEditableTarget(e.target)) {
				if (e.key === "Escape") setFindOpen(false);
				return;
			}
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (e.key === "Escape") {
				if (findOpen) setFindOpen(false);
				else if (pinnedEventId) clearPin();
				else if (mindTarget) setMindTarget(null);
				else if (traceTypeFilter !== "all") setTraceTypeFilter("all");
				else if (isZoomed) resetZoom();
			} else if (e.key === "[") {
				e.preventDefault();
				stepDay(-1);
			} else if (e.key === "]") {
				if (!isToday) {
					e.preventDefault();
					stepDay(1);
				}
			} else if (e.key === "t" || e.key === "T") {
				if (!isToday) {
					e.preventDefault();
					goToToday();
				}
			} else if (e.key === "ArrowLeft" || e.key === "ArrowUp" && pinnedPathway) {
				e.preventDefault();
				if (pinnedPathway) stepPinned(-1);
				else stepDay(-1);
			} else if (e.key === "ArrowRight" || e.key === "ArrowDown" && pinnedPathway) {
				if (pinnedPathway) {
					e.preventDefault();
					stepPinned(1);
				} else if (!isToday) {
					e.preventDefault();
					stepDay(1);
				}
			} else if ((e.key === "z" || e.key === "Z") && pinnedPathway) {
				e.preventDefault();
				toggleZoomToTrace();
			} else if (e.key === "1") switchPlate("dial");
			else if (e.key === "2") switchPlate("score");
			else if (e.key === "3") switchPlate("cascade");
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [
		findOpen,
		pinnedEventId,
		pinnedPathway,
		mindTarget,
		traceTypeFilter,
		isZoomed,
		isToday,
		clearPin,
		resetZoom,
		stepPinned,
		toggleZoomToTrace,
		stepDay,
		goToToday,
		switchPlate
	]);
	const getCanvasPoint = (e) => {
		const rect = canvasRef.current?.getBoundingClientRect();
		if (!rect) return {
			x: 0,
			y: 0
		};
		return {
			x: e.clientX - rect.left,
			y: e.clientY - rect.top
		};
	};
	const onPointerDown = (e) => {
		if (e.button !== 0) return;
		const pt = getCanvasPoint(e);
		e.currentTarget.setPointerCapture?.(e.pointerId);
		if (plateMode === "dial") dragRef.current = {
			kind: "pan",
			startX: pt.x,
			startY: pt.y,
			origPanX: dialTransform.panX,
			origPanY: dialTransform.panY,
			moved: false
		};
		else if (pt.x >= layout.plotLeft && pt.x <= layout.plotRight) dragRef.current = {
			kind: "brush",
			startX: pt.x,
			startY: pt.y,
			origPanX: 0,
			origPanY: 0,
			moved: false
		};
		else dragRef.current = {
			kind: null,
			startX: pt.x,
			startY: pt.y,
			origPanX: 0,
			origPanY: 0,
			moved: false
		};
	};
	const onPointerMove = (e) => {
		const pt = getCanvasPoint(e);
		pointerRef.current = {
			x: pt.x,
			y: pt.y
		};
		const drag = dragRef.current;
		if (drag.kind === "brush") {
			if (Math.abs(pt.x - drag.startX) > 6) {
				drag.moved = true;
				setZoomBrush({
					startX: drag.startX,
					currentX: pt.x
				});
			}
			setOverlayTick((v) => v + 1);
			return;
		}
		if (drag.kind === "pan" && dialTransform.zoom > 1.02) {
			const dx = pt.x - drag.startX;
			const dy = pt.y - drag.startY;
			if (Math.hypot(dx, dy) > 4) {
				drag.moved = true;
				setDialTransform((cur) => ({
					...cur,
					panX: drag.origPanX + dx,
					panY: drag.origPanY + dy
				}));
			}
			return;
		}
		const hit = findNearestMark(layout, pt.x, pt.y, 16, activeTypeFilter?.eventIds);
		const nextHover = hit ? hit.event.id : null;
		if (nextHover !== hoveredEventId) setHoveredEventId(nextHover);
		else setOverlayTick((v) => v + 1);
	};
	const onPointerUp = (e) => {
		const pt = getCanvasPoint(e);
		const drag = dragRef.current;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
		if (drag.kind === "brush" && drag.moved) {
			const x0 = Math.max(layout.plotLeft, Math.min(drag.startX, pt.x));
			const x1 = Math.min(layout.plotRight, Math.max(drag.startX, pt.x));
			const w = Math.max(1, layout.plotRight - layout.plotLeft);
			if (x1 - x0 >= 14) {
				const span = layout.windowEndMs - layout.windowStartMs;
				const nextStart = layout.windowStartMs + (x0 - layout.plotLeft) / w * span;
				const nextEnd = layout.windowStartMs + (x1 - layout.plotLeft) / w * span;
				if (nextEnd - nextStart >= 3e4) setCustomWindow({
					startMs: nextStart,
					endMs: nextEnd
				});
			}
			setZoomBrush(null);
			dragRef.current.kind = null;
			dragRef.current.moved = false;
			return;
		}
		const wasPan = drag.kind === "pan" && drag.moved;
		dragRef.current.kind = null;
		dragRef.current.moved = false;
		setZoomBrush(null);
		if (wasPan) return;
		const hit = findNearestMark(layout, pt.x, pt.y, 16, activeTypeFilter?.eventIds);
		if (hit) {
			if (pinnedPathway && pinnedPathway.eventIds.has(hit.event.id)) setActiveStepEventId(hit.event.id);
			else pinEvent(hit.event.id);
		} else if (pinnedEventId) clearPin();
	};
	const onPointerLeave = () => {
		pointerRef.current = {
			x: null,
			y: null
		};
		if (dragRef.current.kind === null) {
			setHoveredEventId(null);
			setOverlayTick((v) => v + 1);
		}
	};
	const onDoubleClick = () => {
		if (isZoomed) resetZoom();
	};
	const onWheel = (e) => {
		const pt = getCanvasPoint(e);
		const absX = Math.abs(e.deltaX);
		const absY = Math.abs(e.deltaY);
		const isHorizontal = absX > absY && absX > .5;
		const isShiftHorizontal = e.shiftKey && absY > .5 && absX === 0;
		const horizDelta = isShiftHorizontal ? e.deltaY : e.deltaX;
		if (plateMode === "dial") {
			e.preventDefault();
			if (isHorizontal || isShiftHorizontal) {
				setDialTransform((cur) => {
					if (cur.zoom <= 1.01) return cur;
					const limit = Math.max(80, layout.dialOuterR * .85);
					const nextPanX = Math.max(-limit, Math.min(limit, cur.panX - horizDelta));
					return {
						...cur,
						panX: nextPanX
					};
				});
				return;
			}
			const clampedY = Math.max(-120, Math.min(120, e.deltaY));
			const factor = Math.pow(1.0032, -clampedY);
			setDialTransform((cur) => {
				const nextZoom = Math.max(1, Math.min(6, cur.zoom * factor));
				if (nextZoom <= 1.01) return {
					zoom: 1,
					panX: 0,
					panY: 0
				};
				const ratio = nextZoom / cur.zoom;
				const cx = stageSize.w / 2 + cur.panX;
				const cy = (stageSize.h - 26) / 2 + cur.panY;
				return {
					zoom: nextZoom,
					panX: cur.panX + (pt.x - cx) * (1 - ratio),
					panY: cur.panY + (pt.y - cy) * (1 - ratio)
				};
			});
			return;
		}
		if (plateMode === "score" && layout.scoreMaxScroll > 0 && pt.x < layout.plotLeft && !isHorizontal && !isShiftHorizontal) {
			e.preventDefault();
			setScoreScrollY((cur) => Math.max(0, Math.min(layout.scoreMaxScroll, cur + e.deltaY * .7)));
			return;
		}
		const daySpanMs = Math.max(6e4, selectedDayEndMs - selectedDayStartMs);
		const span = layout.windowEndMs - layout.windowStartMs;
		const plotW = Math.max(1, layout.plotRight - layout.plotLeft);
		if (isHorizontal || isShiftHorizontal) {
			e.preventDefault();
			if (span >= daySpanMs * .995) return;
			const shiftMs = horizDelta / plotW * span;
			let nextStart = layout.windowStartMs + shiftMs;
			let nextEnd = layout.windowEndMs + shiftMs;
			if (nextStart < selectedDayStartMs) {
				nextStart = selectedDayStartMs;
				nextEnd = Math.min(selectedDayEndMs, nextStart + span);
			}
			if (nextEnd > selectedDayEndMs) {
				nextEnd = selectedDayEndMs;
				nextStart = Math.max(selectedDayStartMs, nextEnd - span);
			}
			setCustomWindow({
				startMs: nextStart,
				endMs: nextEnd
			});
			return;
		}
		if (absY > .25) {
			e.preventDefault();
			const clampedY = Math.max(-120, Math.min(120, e.deltaY));
			const nextSpan = Math.max(6e4, Math.min(daySpanMs, span * Math.pow(1.0036, clampedY)));
			if (nextSpan >= daySpanMs * .99) {
				setCustomWindow(null);
				return;
			}
			const frac = (Math.max(layout.plotLeft, Math.min(layout.plotRight, pt.x)) - layout.plotLeft) / plotW;
			let nextStart = layout.windowStartMs + frac * span - frac * nextSpan;
			let nextEnd = nextStart + nextSpan;
			if (nextEnd > selectedDayEndMs) {
				nextEnd = selectedDayEndMs;
				nextStart = Math.max(selectedDayStartMs, nextEnd - nextSpan);
			}
			if (nextStart < selectedDayStartMs) {
				nextStart = selectedDayStartMs;
				nextEnd = Math.min(selectedDayEndMs, nextStart + nextSpan);
			}
			setCustomWindow({
				startMs: nextStart,
				endMs: nextEnd
			});
		}
	};
	React.useEffect(() => {
		if (!onControls) return;
		onControls(/* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(TraceDateControl, {
			selectedDayStartMs,
			isToday,
			dayFullLabel: dayLabel.full,
			onSelectDay: goToDay,
			onStepDay: stepDay,
			onToday: goToToday
		}), /* @__PURE__ */ React.createElement("div", {
			className: "bv-trace-seg",
			role: "group",
			"aria-label": "Trace plate"
		}, [
			"dial",
			"score",
			"cascade"
		].map((m) => /* @__PURE__ */ React.createElement("button", {
			key: m,
			type: "button",
			className: `bv-trace-seg-btn${plateMode === m ? " on" : ""}`,
			"aria-pressed": plateMode === m,
			onClick: () => switchPlate(m)
		}, PLATE_LABELS[m].short))), /* @__PURE__ */ React.createElement("span", {
			className: "bv-bar-sep",
			"aria-hidden": true
		}), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-btn${lens === "fleet" && !mindTarget ? " on" : ""}`,
			"aria-pressed": lens === "fleet" && !mindTarget,
			disabled: !viewerPk,
			onClick: () => {
				setMindTarget(null);
				setLens((cur) => cur === "fleet" ? "relay" : "fleet");
			},
			title: "Isolate your and your agents' traces on this day"
		}, "My Fleet"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-btn${redact ? " on" : ""}`,
			"aria-pressed": redact,
			onClick: toggleRedact,
			title: "Public mode: pseudonymize channel names, actors, and event IDs for safe sharing and screenshots"
		}, "Public"), isZoomed && /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "bv-btn",
			onClick: resetZoom,
			title: "Reset to full 00:00–24:00 day"
		}, "Reset day"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-btn${findOpen ? " on" : ""}`,
			"aria-expanded": findOpen,
			onClick: () => {
				setFindOpen((v) => !v);
				setFindError(null);
			},
			title: "Jump to a buzz:// message link or event ID"
		}, "Find")));
	}, [
		onControls,
		plateMode,
		switchPlate,
		selectedDayStartMs,
		dayLabel.full,
		isToday,
		goToDay,
		stepDay,
		goToToday,
		lens,
		mindTarget,
		viewerPk,
		redact,
		toggleRedact,
		isZoomed,
		resetZoom,
		findOpen
	]);
	React.useEffect(() => {
		return () => {
			onControls?.(null);
		};
	}, [onControls]);
	const navSupported = canNavigate();
	const daySpanMs = Math.max(6e4, selectedDayEndMs - selectedDayStartMs);
	const windowTag = layout.mode === "dial" || layout.windowEndMs - layout.windowStartMs >= daySpanMs * .985 ? `${dayLabel.short} · 00:00–24:00` : `${dayLabel.short} · ${formatHourMin(layout.windowStartMs)}–${formatHourMin(layout.windowEndMs)}`;
	const hoverCtx = React.useMemo(() => hoveredPathway && hoveredStep ? describeStepContext(hoveredPathway, hoveredStep) : null, [
		hoveredPathway,
		hoveredStep,
		describeStepContext
	]);
	const hasPinnedReader = Boolean(!loading && pinnedPathway && focusedStep);
	const hoverShape = hoveredStep ? describeContentShape(hoveredStep.event) : null;
	return /* @__PURE__ */ React.createElement("div", {
		className: `bv-plate-root${hasPinnedReader ? " has-reader" : ""}`,
		ref: rootRef
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-plate-main" }, /* @__PURE__ */ React.createElement("div", {
		className: "bv-type-bar",
		role: "group",
		"aria-label": "Filter trace types"
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-type-bar-label" }, "Trace type"), /* @__PURE__ */ React.createElement("div", { className: "bv-type-bar-items" }, TRACE_TYPE_ORDER.map((key) => {
		const meta = TRACE_TYPE_META[key];
		const count = traceTypes.counts[key];
		const active = traceTypeFilter === key;
		const empty = key !== "all" && count === 0;
		return /* @__PURE__ */ React.createElement("button", {
			key,
			type: "button",
			className: `bv-type-btn${active ? " on" : ""}${empty ? " empty" : ""}`,
			"aria-pressed": active,
			title: meta.description,
			onClick: () => setTraceTypeFilter((cur) => cur === key && key !== "all" ? "all" : key)
		}, /* @__PURE__ */ React.createElement("span", { className: "bv-type-btn-name" }, meta.shortLabel), /* @__PURE__ */ React.createElement("span", { className: "bv-type-btn-count" }, count.toLocaleString()));
	})), redact && /* @__PURE__ */ React.createElement("span", { className: "bv-type-bar-redact" }, "Public mode · redacted")), /* @__PURE__ */ React.createElement("div", {
		className: "bv-plate-stage",
		ref: stageRef
	}, /* @__PURE__ */ React.createElement("canvas", {
		ref: canvasRef,
		className: `bv-plate-canvas${hoveredEventId ? " has-hit" : ""}${loading ? " is-loading" : ""}`,
		role: "img",
		"aria-label": PLATE_LABELS[plateMode].aria,
		onPointerDown,
		onPointerMove,
		onPointerUp,
		onPointerLeave,
		onDoubleClick,
		onWheel
	}), (mindTarget || !loading && loadProgress.active) && /* @__PURE__ */ React.createElement("div", { className: "bv-plate-note-tr" }, mindTarget && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-plate-inline-btn",
		onClick: () => setMindTarget(null),
		title: "Clear actor focus"
	}, "following ", redact && redaction ? redaction.actorName(mindTarget.pubkey) : mindTarget.label, " ×"), !loading && loadProgress.active && /* @__PURE__ */ React.createElement("span", { className: "bv-plate-loading" }, /* @__PURE__ */ React.createElement("span", {
		className: "corona-loading-dot",
		"aria-hidden": true
	}), loadProgress.doneCount, "/", loadProgress.totalCount, " slices ·", " ", loadProgress.messageCount.toLocaleString(), " ev")), findOpen && /* @__PURE__ */ React.createElement("form", {
		className: "bv-plate-find",
		onSubmit: (e) => void handleFindSubmit(e)
	}, /* @__PURE__ */ React.createElement("input", {
		type: "text",
		className: "bv-plate-find-input",
		placeholder: "Paste buzz:// link or 64-hex event ID…",
		value: findInput,
		onChange: (e) => {
			setFindInput(e.target.value);
			setFindError(null);
		},
		autoFocus: true
	}), /* @__PURE__ */ React.createElement("button", {
		type: "submit",
		className: "bv-plate-inline-btn"
	}, "Trace"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-plate-inline-btn",
		onClick: () => setFindOpen(false)
	}, "×"), findError && /* @__PURE__ */ React.createElement("span", { className: "bv-plate-find-err" }, findError)), loading && /* @__PURE__ */ React.createElement("div", {
		className: "bv-plate-loader",
		role: "status",
		"aria-live": "polite"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-plate-loader-title" }, /* @__PURE__ */ React.createElement("span", {
		className: "corona-loading-dot",
		"aria-hidden": true
	}), /* @__PURE__ */ React.createElement("span", null, loadProgress.source === "cache" ? `Restoring ${dayLabel.full}…` : `Observing ${dayLabel.full}…`)), loadProgress.slices.length > 0 && /* @__PURE__ */ React.createElement("div", {
		className: "bv-plate-loader-slices",
		"aria-label": "24-hour slice progress"
	}, loadProgress.slices.map((sl) => /* @__PURE__ */ React.createElement("div", {
		key: sl.label,
		className: `bv-plate-slice is-${sl.state}`,
		title: `${sl.label}: ${sl.count} ev`
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-plate-slice-bar" }), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-slice-lbl" }, sl.shortLabel || "\xA0")))), /* @__PURE__ */ React.createElement("div", { className: "bv-plate-loader-meta" }, loadProgress.source === "cache" ? "Reading local day cache" : `${loadProgress.doneCount}/${Math.max(1, loadProgress.totalCount)} slices · ${loadProgress.messageCount.toLocaleString()} ev · ${loadProgress.source === "firehose" ? "Relay stream" : "Relay HTTP"}`)), !loading && loadError && graph.totalEvents === 0 && /* @__PURE__ */ React.createElement("div", {
		className: "bv-plate-empty",
		role: "alert"
	}, loadError), !loading && !loadError && graph.totalEvents === 0 && /* @__PURE__ */ React.createElement("div", { className: "bv-plate-empty" }, isToday ? "No events observed yet today." : `No events recorded on ${dayLabel.full}.`), !loading && !hasPinnedReader && hoveredPathway && hoveredStep && hoverCtx && hoverShape && /* @__PURE__ */ React.createElement("section", {
		className: "bv-plate-caption hover-preview",
		"aria-label": "Hovered trace readout"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-plate-cap-row" }, /* @__PURE__ */ React.createElement("span", { className: "bv-plate-cap-step" }, hoveredPathway.steps.length > 1 ? `${hoveredStep.index}/${hoveredPathway.steps.length}` : "1"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-cap-clock" }, formatClock(hoveredStep.event.tsMs)), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-cap-ch" }, "#", redact && redaction ? redaction.channelName(hoveredStep.event.channelId) : hoveredStep.channelName, " (", hoverCtx.channelDayMsgs.toLocaleString(), ")"), /* @__PURE__ */ React.createElement("span", { className: `bv-plate-cap-who${hoveredStep.event.isAgent ? " agent" : ""}` }, redact && redaction ? redaction.actorName(hoveredStep.event.pubkey, hoveredStep.event.isAgent) : hoveredStep.actorName), /* @__PURE__ */ React.createElement("span", { className: `bv-plate-cap-rel${hoveredStep.relation === "cited" ? " cite" : ""}` }, hoveredPathway.steps.length > 1 ? `${hoveredStep.relationLabel}${hoveredStep.deltaMs !== null ? ` · +${formatDuration(hoveredStep.deltaMs)}` : ""}` : "standalone"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-cap-meta" }, "kind:", hoveredStep.event.event.kind, " ·", " ", redact && redaction ? redaction.eventId(hoveredStep.event.id) : hoveredStep.event.id.slice(0, 6), " ·", " ", hoverShape.summary), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-cap-hint" }, "click to inspect linkage")))), /* @__PURE__ */ React.createElement("footer", {
		className: "bv-plate-colophon",
		"aria-label": "Plate summary and reading guide"
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-plate-col-stat" }, /* @__PURE__ */ React.createElement("strong", null, windowTag), " · ", graph.totalEvents.toLocaleString(), " ev · ", graph.activeChannelCount, " ch ·", " ", graph.cascadeCount.toLocaleString(), " chains"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-col-key" }, plateMode === "dial" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-h" }, "↗ human"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-a" }, "↙ agent"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-c" }, "— citation"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-rings" }, "rings: inner quiet → outer busiest")) : plateMode === "cascade" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-h" }, "↑ human"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-a" }, "↓ agent"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-c" }, "— citation"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-rings" }, "y-axis: reply depth from origin")) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-h" }, "↑ human"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-a" }, "↓ agent"), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-key-c" }, "— citation"))), /* @__PURE__ */ React.createElement("span", { className: "bv-plate-col-hint" }, hasPinnedReader ? "click any bead or row to sync · Esc closes sheet" : plateMode === "dial" ? "scroll ↕ zoom · ↔ pan · click inspect · [ ] days" : "scroll ↕ zoom · ↔ pan · drag brush · [ ] days"))), hasPinnedReader && pinnedPathway && focusedStep && /* @__PURE__ */ React.createElement(TraceReader, {
		graph,
		pathway: pinnedPathway,
		focusedEventId: focusedStep.event.id,
		hoveredEventId: readerHoverEventId,
		mindFocus,
		isZoomed: Boolean(customWindow),
		redact,
		redaction,
		channelMetaFallback: channelMetaFallbackRef.current,
		onSelectEvent: (eventId) => setActiveStepEventId(eventId),
		onHoverEvent: (eventId) => setReaderHoverEventId(eventId),
		onStepDelta: (delta) => stepPinned(delta),
		onFollowActor: (pk) => {
			const label = resolveActorName(pk);
			setLens("relay");
			setMindTarget((cur) => cur && cur.pubkey === pk ? null : {
				pubkey: pk,
				label,
				includeFleet: true
			});
		},
		onZoomToTrace: toggleZoomToTrace,
		onJumpToEvent: navSupported ? (chId, evId) => {
			navigateToConversation(chId, {
				messageId: evId,
				threadRootId: pinnedPathway.steps.find((s) => s.event.id === evId)?.event.threadId
			});
		} : void 0,
		onClose: clearPin
	}));
}
// src/art-pulsar-model.ts
var DAY_SLOTS = 288;
var WEEK_SLOTS = 2016;
var WEEKDAY_SHORT$1 = [
	"Sun",
	"Mon",
	"Tue",
	"Wed",
	"Thu",
	"Fri",
	"Sat"
];
var WEEKDAY_CAPS = [
	"SUN",
	"MON",
	"TUE",
	"WED",
	"THU",
	"FRI",
	"SAT"
];
var MONTH_SHORT = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec"
];
/** Local Sunday 00:00 midnight (seconds) for the calendar week containing `sec`. */
function weekStartSunday(sec) {
	const d = /* @__PURE__ */ new Date(sec * 1e3);
	d.setHours(0, 0, 0, 0);
	d.setDate(d.getDate() - d.getDay());
	return Math.floor(d.getTime() / 1e3);
}
/** Format a local midnight timestamp as concise month/day (e.g. "Dec 4"). */
function formatShortDate(startSec, isCurrent = false, grain = "day") {
	if (isCurrent) return grain === "week" ? "This wk" : "Today";
	const d = /* @__PURE__ */ new Date(startSec * 1e3);
	return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}
/** Format a local midnight timestamp as full label for a week or day. */
function formatFullRowLabel(startSec, isCurrent, grain) {
	const d0 = /* @__PURE__ */ new Date(startSec * 1e3);
	if (grain === "week") {
		const d1 = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 6);
		const span = `${`${MONTH_SHORT[d0.getMonth()]} ${d0.getDate()}`} – ${d1.getMonth() === d0.getMonth() ? `${d1.getDate()}` : `${MONTH_SHORT[d1.getMonth()]} ${d1.getDate()}`}`;
		return isCurrent ? `This week · ${span}` : `Week of ${span}`;
	}
	const base = `${WEEKDAY_SHORT$1[d0.getDay()]} ${MONTH_SHORT[d0.getMonth()]} ${d0.getDate()}`;
	return isCurrent ? `Today · ${base}` : base;
}
/** Format a 5-minute slot as "Wed 14:25" (week) or "14:25" (day) in 24h local time. */
function formatSlotTime(slot, grain = "day") {
	if (grain === "week") {
		const clamped = Math.max(0, Math.min(WEEK_SLOTS - 1, Math.floor(slot)));
		const dayIdx = Math.floor(clamped / DAY_SLOTS);
		const totalMin = clamped % DAY_SLOTS * 5;
		const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
		const mm = String(totalMin % 60).padStart(2, "0");
		return `${WEEKDAY_SHORT$1[dayIdx]} ${hh}:${mm}`;
	}
	const totalMin = Math.max(0, Math.min(DAY_SLOTS - 1, Math.floor(slot))) * 5;
	return `${String(Math.floor(totalMin / 60)).padStart(2, "0")}:${String(totalMin % 60).padStart(2, "0")}`;
}
/** Format a 5-minute bucket range for the inspector ("Thu Dec 3 · 14:25–14:30" for week, "14:25–14:30" for day). */
function formatSlotRange(slot, grain = "day", rowStartSec) {
	if (grain === "week") {
		const clamped = Math.max(0, Math.min(WEEK_SLOTS - 1, Math.floor(slot)));
		const dayIdx = Math.floor(clamped / DAY_SLOTS);
		const startMin = clamped % DAY_SLOTS * 5;
		const endMin = startMin + 5;
		const h0 = String(Math.floor(startMin / 60)).padStart(2, "0");
		const m0 = String(startMin % 60).padStart(2, "0");
		const h1 = String(Math.floor(endMin / 60)).padStart(2, "0");
		const m1 = String(endMin % 60).padStart(2, "0");
		if (typeof rowStartSec === "number") {
			const d = /* @__PURE__ */ new Date(rowStartSec * 1e3);
			d.setHours(0, 0, 0, 0);
			d.setDate(d.getDate() + dayIdx);
			return `${WEEKDAY_SHORT$1[d.getDay()]} ${MONTH_SHORT[d.getMonth()]} ${d.getDate()} · ${h0}:${m0}–${h1}:${m1}`;
		}
		return `${WEEKDAY_SHORT$1[dayIdx]} ${h0}:${m0}–${h1}:${m1}`;
	}
	const startMin = Math.max(0, Math.min(DAY_SLOTS - 1, Math.floor(slot))) * 5;
	const endMin = startMin + 5;
	return `${String(Math.floor(startMin / 60)).padStart(2, "0")}:${String(startMin % 60).padStart(2, "0")}–${String(Math.floor(endMin / 60)).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
}
/** Return the exact DST-safe Unix `[startSec, endSec)` bounds for a 5-minute slot in `row`. */
function slotTimeRangeSec(row, slot) {
	const clamped = Math.max(0, Math.min(row.slotCount - 1, Math.floor(slot)));
	const dayCount = row.dayStarts.length;
	const dayIdx = dayCount > 1 ? Math.min(dayCount - 1, Math.floor(clamped / DAY_SLOTS)) : 0;
	const slotInDay = clamped - dayIdx * DAY_SLOTS;
	const d0 = row.dayStarts[dayIdx];
	const d1 = row.dayEnds[dayIdx];
	const span5m = Math.max(60, (d1 - d0) / DAY_SLOTS);
	const startSec = Math.floor(d0 + slotInDay * span5m);
	return {
		startSec,
		endSec: Math.max(startSec + 1, Math.floor(d0 + (slotInDay + 1) * span5m))
	};
}
/** Return the current local 5-minute slot index for the active grain. */
function currentSlotForGrain(nowSec, grain) {
	const d = /* @__PURE__ */ new Date(nowSec * 1e3);
	const slotOfDay = Math.max(0, Math.min(DAY_SLOTS - 1, Math.floor((d.getHours() * 60 + d.getMinutes()) / 5)));
	if (grain === "week") return Math.max(0, Math.min(WEEK_SLOTS - 1, d.getDay() * DAY_SLOTS + slotOfDay));
	return slotOfDay;
}
/** Axis ticks and subtle vertical guide slots for the chosen grain (5-minute buckets). */
function getAxisSpec(grain) {
	if (grain === "week") return {
		slotCount: WEEK_SLOTS,
		ticks: WEEKDAY_CAPS.map((label, dayIdx) => ({
			slot: dayIdx * DAY_SLOTS + DAY_SLOTS / 2,
			label,
			align: "center"
		})),
		guideSlots: [
			DAY_SLOTS,
			DAY_SLOTS * 2,
			DAY_SLOTS * 3,
			DAY_SLOTS * 4,
			DAY_SLOTS * 5,
			DAY_SLOTS * 6
		]
	};
	return {
		slotCount: DAY_SLOTS,
		ticks: [
			{
				slot: 0,
				label: "00:00",
				align: "left"
			},
			{
				slot: 72,
				label: "06:00",
				align: "center"
			},
			{
				slot: 144,
				label: "12:00",
				align: "center"
			},
			{
				slot: 216,
				label: "18:00",
				align: "center"
			},
			{
				slot: DAY_SLOTS - 1,
				label: "24:00",
				align: "right"
			}
		],
		guideSlots: [
			72,
			144,
			216
		]
	};
}
/**
* Optional Gaussian smoothing kernel across horizontal buckets.
* Pass `sigma <= 0` for raw, unblurred jagged pulsar spikes.
*/
function sampleRidgeProfile(raw, sigma = 0) {
	const n = raw.length;
	const out = new Float32Array(n);
	if (n === 0) return out;
	if (sigma <= 0) {
		for (let i = 0; i < n; i++) out[i] = Math.max(0, raw[i] ?? 0);
		return out;
	}
	const radius = Math.max(1, Math.ceil(sigma * 2.8));
	const weights = new Float64Array(radius * 2 + 1);
	let wSum = 0;
	for (let k = -radius; k <= radius; k++) {
		const w = Math.exp(-(k * k) / (2 * sigma * sigma));
		weights[k + radius] = w;
		wSum += w;
	}
	for (let i = 0; i < n; i++) {
		let acc = 0;
		for (let k = -radius; k <= radius; k++) {
			const idx = i + k;
			if (idx >= 0 && idx < n) acc += raw[idx] * weights[k + radius];
		}
		out[i] = Math.max(0, acc / wSum);
	}
	return out;
}
/**
* Normalize a non-negative ridge value against `ceiling` into `[0, 1]` using the selected curve.
* - `linear`: honest proportional peaks with calm quiet baselines (default)
* - `peak`: power curve (`v^1.38`) suppressing background hum so dramatic bursts tower cleanly
* - `sqrt`: balanced lift for quiet periods
* - `log`: high dynamic range for sparse overnight signals
*/
function normalizeAmplitude(value, ceiling, scale) {
	const v = Math.max(0, value);
	const top = Math.max(1e-6, ceiling);
	if (v <= 0) return 0;
	const ratio = Math.min(1, v / top);
	if (scale === "linear") return ratio;
	if (scale === "peak") return Math.pow(ratio, 1.38);
	if (scale === "log") return Math.min(1, Math.log1p(v) / Math.log1p(top));
	return Math.sqrt(ratio);
}
/**
* Extract 5-minute human & agent counts (288 buckets/day) from a DayRow.
* Uses native `human5m`/`agent5m` when available; falls back to an exact-sum split of legacy
* 15-minute `human`/`agent` buckets while v7 history backfills.
*/
function getDaySplit5m(row) {
	const human = new Uint32Array(DAY_SLOTS);
	const agent = new Uint32Array(DAY_SLOTS);
	if (row.human5m && row.human5m.length === DAY_SLOTS && row.agent5m && row.agent5m.length === DAY_SLOTS) {
		for (let s = 0; s < DAY_SLOTS; s++) {
			human[s] = row.human5m[s] ?? 0;
			agent[s] = row.agent5m[s] ?? 0;
		}
		return {
			human,
			agent
		};
	}
	const len = Math.min(96, row.human.length, row.agent.length);
	for (let q = 0; q < len; q++) {
		const h = row.human[q] ?? 0;
		const a = row.agent[q] ?? 0;
		const dst = q * 3;
		if (h > 0) {
			const base = Math.floor(h / 3);
			const rem = h - base * 3;
			human[dst] = base;
			human[dst + 1] = base + rem;
			human[dst + 2] = base;
		}
		if (a > 0) {
			const base = Math.floor(a / 3);
			const rem = a - base * 3;
			agent[dst] = base;
			agent[dst + 1] = base + rem;
			agent[dst + 2] = base;
		}
	}
	return {
		human,
		agent
	};
}
/** Advance a local midnight Unix timestamp by `deltaDays` calendar days (DST-safe). */
function addLocalDays(midnightSec, deltaDays) {
	const d = /* @__PURE__ */ new Date(midnightSec * 1e3);
	d.setHours(0, 0, 0, 0);
	d.setDate(d.getDate() + deltaDays);
	return Math.floor(d.getTime() / 1e3);
}
/**
* Merge historical `dayHistory` rows with an optional live Today row, aggregate into either
* Sunday-anchored calendar weeks (2,016 five-minute buckets) or individual days (288 five-minute buckets),
* optionally scaffold flat pending baselines back to `earliestStartSec`, preserve raw jagged 5-minute peaks
* across all messages, slice to the chosen window, and compute ceiling, ranks & summary.
*/
function buildPulsarSeries(params) {
	const grain = params.grain ?? "week";
	const nowSec = params.nowSec ?? Math.floor(Date.now() / 1e3);
	const todayStart = midnight(nowSec);
	const thisWeekStart = weekStartSunday(nowSec);
	const maxRows = params.windowCount ?? params.windowDays ?? 0;
	const byStart = /* @__PURE__ */ new Map();
	for (const row of params.historyDays) byStart.set(row.start, row);
	if (params.todayRow) byStart.set(params.todayRow.start, params.todayRow);
	let sortedDays = [...byStart.values()].sort((a, b) => a.start - b.start);
	if (params.earliestStartSec == null) {
		let firstNonEmpty = 0;
		while (firstNonEmpty < sortedDays.length - 1 && sortedDays[firstNonEmpty].total === 0) firstNonEmpty++;
		if (firstNonEmpty > 0) sortedDays = sortedDays.slice(firstNonEmpty);
	}
	let rawRows;
	if (grain === "week") {
		const weeks = /* @__PURE__ */ new Map();
		const ensureWeek = (ws) => {
			let wk = weeks.get(ws);
			if (!wk) {
				const dayStarts = Array.from({ length: 7 }, (_, d) => addLocalDays(ws, d));
				const dayEnds = Array.from({ length: 7 }, (_, d) => addLocalDays(ws, d + 1));
				wk = {
					start: ws,
					counts: new Uint32Array(WEEK_SLOTS),
					humanCounts: new Uint32Array(WEEK_SLOTS),
					agentCounts: new Uint32Array(WEEK_SLOTS),
					humanSet: /* @__PURE__ */ new Set(),
					agentSet: /* @__PURE__ */ new Set(),
					authorSet: /* @__PURE__ */ new Set(),
					dayStarts,
					dayEnds,
					dayLoaded: [
						false,
						false,
						false,
						false,
						false,
						false,
						false
					]
				};
				weeks.set(ws, wk);
			}
			return wk;
		};
		if (typeof params.earliestStartSec === "number" && Number.isFinite(params.earliestStartSec)) {
			const startWs = weekStartSunday(Math.min(params.earliestStartSec, todayStart));
			for (let ws = startWs; ws <= thisWeekStart; ws = addLocalDays(ws, 7)) ensureWeek(ws);
		}
		for (const dRow of sortedDays) {
			const wk = ensureWeek(weekStartSunday(dRow.start));
			const dow = (/* @__PURE__ */ new Date(dRow.start * 1e3)).getDay();
			wk.dayStarts[dow] = dRow.start;
			wk.dayEnds[dow] = addLocalDays(dRow.start, 1);
			wk.dayLoaded[dow] = true;
			const split = getDaySplit5m(dRow);
			const offset = dow * DAY_SLOTS;
			for (let s = 0; s < DAY_SLOTS; s++) {
				wk.humanCounts[offset + s] += split.human[s];
				wk.agentCounts[offset + s] += split.agent[s];
				wk.counts[offset + s] += split.human[s] + split.agent[s];
			}
			for (const h of dRow.humans) {
				wk.humanSet.add(h);
				wk.authorSet.add(h);
			}
			for (const a of dRow.agents) {
				wk.agentSet.add(a);
				wk.authorSet.add(a);
			}
		}
		rawRows = [...weeks.values()].sort((a, b) => a.start - b.start).map((wk) => {
			const anyLoaded = wk.dayLoaded.some(Boolean);
			return {
				start: wk.start,
				slotCount: WEEK_SLOTS,
				isCurrent: wk.start === thisWeekStart,
				isWeekend: false,
				isPending: !anyLoaded,
				dayStarts: wk.dayStarts,
				dayEnds: wk.dayEnds,
				dayLoaded: wk.dayLoaded,
				weekday: 0,
				counts: wk.counts,
				humanCounts: wk.humanCounts,
				agentCounts: wk.agentCounts,
				authors: wk.authorSet.size,
				humanAuthors: wk.humanSet.size,
				agentAuthors: wk.agentSet.size
			};
		});
	} else {
		const dayMap = /* @__PURE__ */ new Map();
		if (typeof params.earliestStartSec === "number" && Number.isFinite(params.earliestStartSec)) {
			const firstDay = midnight(Math.min(params.earliestStartSec, todayStart));
			for (let d = firstDay; d <= todayStart; d = addLocalDays(d, 1)) {
				const weekday = (/* @__PURE__ */ new Date(d * 1e3)).getDay();
				dayMap.set(d, {
					start: d,
					slotCount: DAY_SLOTS,
					isCurrent: d === todayStart,
					isWeekend: weekday === 0 || weekday === 6,
					isPending: true,
					dayStarts: [d],
					dayEnds: [addLocalDays(d, 1)],
					dayLoaded: [false],
					weekday,
					counts: new Uint32Array(DAY_SLOTS),
					humanCounts: new Uint32Array(DAY_SLOTS),
					agentCounts: new Uint32Array(DAY_SLOTS),
					authors: 0,
					humanAuthors: 0,
					agentAuthors: 0
				});
			}
		}
		for (const row of sortedDays) {
			const weekday = (/* @__PURE__ */ new Date(row.start * 1e3)).getDay();
			const humanSet = new Set(row.humans);
			const agentSet = new Set(row.agents);
			const authorSet = /* @__PURE__ */ new Set([...row.humans, ...row.agents]);
			const split = getDaySplit5m(row);
			const counts = new Uint32Array(DAY_SLOTS);
			for (let s = 0; s < DAY_SLOTS; s++) counts[s] = split.human[s] + split.agent[s];
			dayMap.set(row.start, {
				start: row.start,
				slotCount: DAY_SLOTS,
				isCurrent: row.start === todayStart,
				isWeekend: weekday === 0 || weekday === 6,
				isPending: false,
				dayStarts: [row.start],
				dayEnds: [addLocalDays(row.start, 1)],
				dayLoaded: [true],
				weekday,
				counts,
				humanCounts: split.human,
				agentCounts: split.agent,
				authors: authorSet.size,
				humanAuthors: humanSet.size,
				agentAuthors: agentSet.size
			});
		}
		rawRows = [...dayMap.values()].sort((a, b) => a.start - b.start);
	}
	if (maxRows > 0 && rawRows.length > maxRows) rawRows = rawRows.slice(rawRows.length - maxRows);
	let ceiling = 1;
	let totalMessages = 0;
	let busiestRow = null;
	let peakSlotOverall = 0;
	let peakSlotValue = 0;
	const built = rawRows.map((row) => {
		const profile = sampleRidgeProfile(row.counts, 0);
		let total = 0;
		let humanTotal = 0;
		let agentTotal = 0;
		let peakSlot = 0;
		let peakCount = 0;
		const dayCount = row.dayStarts.length;
		const dayTotals = new Array(dayCount).fill(0);
		const dayPeaks = Array.from({ length: dayCount }, (_, d) => ({
			slot: d * DAY_SLOTS,
			count: 0
		}));
		for (let q = 0; q < row.slotCount; q++) {
			const c = row.counts[q];
			const h = row.humanCounts[q];
			const a = row.agentCounts[q];
			total += c;
			humanTotal += h;
			agentTotal += a;
			const dIdx = dayCount > 1 ? Math.min(dayCount - 1, Math.floor(q / DAY_SLOTS)) : 0;
			dayTotals[dIdx] += c;
			if (c > dayPeaks[dIdx].count) {
				dayPeaks[dIdx].count = c;
				dayPeaks[dIdx].slot = q;
			}
			if (c > peakCount) {
				peakCount = c;
				peakSlot = q;
			}
			if (profile[q] > ceiling) ceiling = profile[q];
		}
		if (peakCount > peakSlotValue) {
			peakSlotValue = peakCount;
			peakSlotOverall = peakSlot;
		}
		totalMessages += total;
		const item = {
			start: row.start,
			slotCount: row.slotCount,
			isCurrent: row.isCurrent,
			isWeekend: row.isWeekend,
			isPending: row.isPending,
			dayStarts: row.dayStarts,
			dayEnds: row.dayEnds,
			dayLoaded: row.dayLoaded,
			dayTotals,
			dayPeaks,
			weekday: row.weekday,
			counts: row.counts,
			humanCounts: row.humanCounts,
			agentCounts: row.agentCounts,
			total,
			humanTotal,
			agentTotal,
			authors: row.authors,
			humanAuthors: row.humanAuthors,
			agentAuthors: row.agentAuthors,
			profile,
			peakSlot,
			peakCount,
			rank: 0,
			vsAvgPct: null,
			labelShort: formatShortDate(row.start, row.isCurrent, grain),
			labelFull: formatFullRowLabel(row.start, row.isCurrent, grain)
		};
		if (!busiestRow || item.total > busiestRow.total) busiestRow = item;
		return item;
	});
	const loadedRows = built.filter((r) => !r.isPending && r.total > 0);
	const loadedAvg = loadedRows.length > 0 ? loadedRows.reduce((acc, r) => acc + r.total, 0) / loadedRows.length : 0;
	[...loadedRows].sort((a, b) => b.total - a.total).forEach((r, idx) => {
		r.rank = idx + 1;
		if (loadedAvg > 0) r.vsAvgPct = Math.round((r.total - loadedAvg) / loadedAvg * 100);
	});
	const ordered = params.order === "oldest-front" ? [...built].reverse() : built;
	const firstRow = built[0];
	const lastRow = built[built.length - 1];
	const dateRangeLabel = firstRow && lastRow ? firstRow.start === lastRow.start ? firstRow.labelShort : `${formatShortDate(firstRow.start, false, grain)} – ${lastRow.labelShort}` : "No data yet";
	return {
		days: ordered,
		rows: ordered,
		summary: {
			grain,
			rowCount: built.length,
			dayCount: built.length,
			totalMessages,
			avgPerRow: loadedRows.length > 0 ? Math.round(loadedAvg) : built.length > 0 ? Math.round(totalMessages / built.length) : 0,
			busiestRow,
			peakSlotOverall,
			peakSlotValue,
			ceiling,
			dateRangeLabel
		}
	};
}
/**
* Determine which row indices should display a quiet date label in the left margin
* so labels stay evenly spaced and never vertically collide.
*/
function pickMarginLabelIndices(rows, rowStepPx, minLabelGapPx = 22) {
	const out = /* @__PURE__ */ new Set();
	if (rows.length === 0) return out;
	const stride = Math.max(1, Math.ceil(minLabelGapPx / Math.max(1, rowStepPx)));
	const currentIdx = rows.findIndex((r) => r.isCurrent);
	const anchorIdx = currentIdx >= 0 ? currentIdx : rows.length - 1;
	if (anchorIdx >= 0) out.add(anchorIdx);
	let lastPicked = -1e400;
	for (let i = 0; i < rows.length; i++) {
		if (anchorIdx >= 0 && Math.abs(i - anchorIdx) * rowStepPx < minLabelGapPx && i !== anchorIdx) continue;
		const isBoundary = i === 0 || i === rows.length - 1;
		const isMonday = rows[i].weekday === 1;
		const farEnough = (i - lastPicked) * rowStepPx >= minLabelGapPx;
		if (i === 0) {
			out.add(i);
			lastPicked = i;
		} else if (stride >= 5 && stride <= 9 && rows[i].slotCount === DAY_SLOTS) {
			if (isMonday && farEnough) {
				out.add(i);
				lastPicked = i;
			}
		} else if (farEnough && (i % stride === 0 || isBoundary)) {
			out.add(i);
			lastPicked = i;
		}
	}
	return out;
}
/** Find the nearest non-empty 5-minute bucket in direction `dir` (-1 or +1) from `fromSlot`. */
function findAdjacentActiveSlot(counts, fromSlot, dir) {
	for (let s = fromSlot + dir; s >= 0 && s < counts.length; s += dir) if ((counts[s] ?? 0) > 0) return s;
	return null;
}
// src/art-pulsar-inspector.tsx
var WEEKDAY_SHORT = [
	"Sun",
	"Mon",
	"Tue",
	"Wed",
	"Thu",
	"Fri",
	"Sat"
];
var DAY_PERIODS = [
	{
		label: "00–06",
		title: "Night (00:00–06:00)",
		startSlot: 0,
		endSlot: 72
	},
	{
		label: "06–12",
		title: "Morning (06:00–12:00)",
		startSlot: 72,
		endSlot: 144
	},
	{
		label: "12–18",
		title: "Afternoon (12:00–18:00)",
		startSlot: 144,
		endSlot: 216
	},
	{
		label: "18–24",
		title: "Evening (18:00–24:00)",
		startSlot: 216,
		endSlot: DAY_SLOTS
	}
];
var CADENCE_BINS = 30;
var SPIKE_CACHE_CAP = 64;
var spikeCacheByObserver = /* @__PURE__ */ new WeakMap();
function getSpikeCache(observer) {
	let cache = spikeCacheByObserver.get(observer);
	if (!cache) {
		cache = /* @__PURE__ */ new Map();
		spikeCacheByObserver.set(observer, cache);
	}
	return cache;
}
function formatCompactCount(n) {
	if (n >= 1e5) return `${Math.round(n / 1e3)}k`;
	if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
	return String(n);
}
/** Max-pool a Uint32Array slice `[startSlot, endSlot)` into `bins` SVG polyline points. */
function buildSparklinePath(arr, startSlot, endSlot, bins, w, h, refMax, scale, padX = 1, padTop = 2, padBottom = 2) {
	const span = Math.max(1, endSlot - startSlot);
	const count = Math.max(2, Math.min(bins, span));
	const usableW = Math.max(1, w - padX * 2);
	const baseY = h - padBottom;
	const usableH = Math.max(1, baseY - padTop);
	const safeMax = Math.max(1, refMax);
	const pts = [];
	for (let b = 0; b < count; b++) {
		const s0 = startSlot + Math.floor(b * span / count);
		const s1 = startSlot + Math.max(Math.floor(b * span / count) + 1, Math.floor((b + 1) * span / count));
		let peak = 0;
		for (let s = s0; s < s1 && s < endSlot; s++) {
			const v = arr[s] ?? 0;
			if (v > peak) peak = v;
		}
		const amp = normalizeAmplitude(peak, safeMax, scale);
		const x = padX + (b + .5) / count * usableW;
		const y = baseY - amp * usableH;
		pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
	}
	const line = `M ${pts.join(" L ")}`;
	return {
		line,
		area: `${line} L ${(w - padX).toFixed(1)},${baseY.toFixed(1)} L ${padX.toFixed(1)},${baseY.toFixed(1)} Z`
	};
}
function buildSpikeAnatomy(events, startSec, endSec, observer) {
	const seen = /* @__PURE__ */ new Set();
	const chCounts = /* @__PURE__ */ new Map();
	const voiceMap = /* @__PURE__ */ new Map();
	const humanBins = new Array(CADENCE_BINS).fill(0);
	const agentBins = new Array(CADENCE_BINS).fill(0);
	const duration = Math.max(1, endSec - startSec);
	let humanCount = 0;
	let agentCount = 0;
	for (const e of events) {
		if (e.kind !== 9) continue;
		if (seen.has(e.id)) continue;
		seen.add(e.id);
		const ch = channelOf(e);
		if (ch) chCounts.set(ch, (chCounts.get(ch) ?? 0) + 1);
		const prof = observer.getProfileSummary(e.pubkey);
		const agent = isAgentEvent(e) || prof.isAgent;
		if (agent) agentCount++;
		else humanCount++;
		const bin = Math.max(0, Math.min(29, Math.floor((e.created_at - startSec) / duration * CADENCE_BINS)));
		if (agent) agentBins[bin]++;
		else humanBins[bin]++;
		const prev = voiceMap.get(e.pubkey);
		if (prev) {
			prev.count++;
			if (agent) prev.isAgent = true;
		} else voiceMap.set(e.pubkey, {
			count: 1,
			isAgent: agent
		});
	}
	let maxBin = 1;
	for (let i = 0; i < CADENCE_BINS; i++) {
		const sum = humanBins[i] + agentBins[i];
		if (sum > maxBin) maxBin = sum;
	}
	const channels = [...chCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, count]) => ({
		id,
		count
	}));
	const voices = [...voiceMap.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 5).map(([pubkey, v]) => ({
		pubkey,
		count: v.count,
		isAgent: v.isAgent
	}));
	return {
		total: seen.size,
		humanCount,
		agentCount,
		humanBins,
		agentBins,
		maxBin,
		channels,
		voices
	};
}
function PulsarInspector({ row, rowIndex, allRows, activeSlot, grain, scale, ceiling, loadedRowCount, isPinned, docked = false, redact = false, observer, onSelectSlot, onUnpin }) {
	const svgRef = React.useRef(null);
	const draggingRef = React.useRef(false);
	const redactionRef = React.useRef({
		ch: /* @__PURE__ */ new Map(),
		human: /* @__PURE__ */ new Map(),
		agent: /* @__PURE__ */ new Map()
	});
	const redactChannel = (id) => {
		const m = redactionRef.current.ch;
		let label = m.get(id);
		if (!label) {
			label = `ch-${String(m.size + 1).padStart(2, "0")}`;
			m.set(id, label);
		}
		return label;
	};
	const redactVoice = (pubkey, isAgent) => {
		const m = isAgent ? redactionRef.current.agent : redactionRef.current.human;
		let label = m.get(pubkey);
		if (!label) {
			label = `${isAgent ? "Agent" : "Human"} ${String(m.size + 1).padStart(2, "0")}`;
			m.set(pubkey, label);
		}
		return label;
	};
	const [spikeData, setSpikeData] = React.useState(null);
	const [spikeLoading, setSpikeLoading] = React.useState(false);
	const [spikeErr, setSpikeErr] = React.useState(null);
	const [, setMetaRev] = React.useState(0);
	React.useEffect(() => {
		if (!isPinned) return;
		const offProf = observer.subscribeProfiles(() => setMetaRev((n) => n + 1));
		const offCh = observer.subscribeChannels(() => setMetaRev((n) => n + 1));
		return () => {
			offProf();
			offCh();
		};
	}, [isPinned, observer]);
	const clampedSlot = Math.max(0, Math.min(row.slotCount - 1, activeSlot));
	const slotTotal = row.counts[clampedSlot] ?? 0;
	const slotHuman = row.humanCounts[clampedSlot] ?? 0;
	const slotAgent = row.agentCounts[clampedSlot] ?? 0;
	const slotRatePerMin = slotTotal / 5;
	const isAtPeak = row.peakCount > 0 && clampedSlot === row.peakSlot;
	const peakPct = row.peakCount > 0 ? Math.min(100, Math.round(slotTotal / row.peakCount * 100)) : 0;
	React.useEffect(() => {
		if (!isPinned || row.isPending || slotTotal <= 0) {
			setSpikeData(null);
			setSpikeLoading(false);
			setSpikeErr(null);
			return;
		}
		const { startSec, endSec } = slotTimeRangeSec(row, clampedSlot);
		const cache = getSpikeCache(observer);
		const cacheKey = `${startSec}-${endSec}`;
		const cached = cache.get(cacheKey);
		if (cached) {
			setSpikeData(cached);
			setSpikeLoading(false);
			setSpikeErr(null);
			const keys = cached.voices.map((v) => v.pubkey);
			if (keys.length) observer.ensureProfiles(keys);
			return;
		}
		const controller = new AbortController();
		let active = true;
		setSpikeLoading(true);
		setSpikeErr(null);
		const timer = window.setTimeout(() => {
			observer.queryEvents({
				kinds: [9],
				since: startSec,
				until: endSec - 1,
				limit: 250
			}, {
				timeoutMs: 1e4,
				signal: controller.signal
			}).then((events) => {
				if (!active || controller.signal.aborted) return;
				const snap = buildSpikeAnatomy(events, startSec, endSec, observer);
				if (cache.size >= SPIKE_CACHE_CAP) {
					const firstKey = cache.keys().next().value;
					if (firstKey) cache.delete(firstKey);
				}
				cache.set(cacheKey, snap);
				const keys = snap.voices.map((v) => v.pubkey);
				if (keys.length) observer.ensureProfiles(keys);
				setSpikeData(snap);
			}).catch((err) => {
				if (!active || controller.signal.aborted) return;
				setSpikeErr(err instanceof Error ? err.message : "Could not load burst");
			}).finally(() => {
				if (active) setSpikeLoading(false);
			});
		}, 130);
		return () => {
			active = false;
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [
		isPinned,
		row,
		clampedSlot,
		slotTotal,
		observer
	]);
	const timelineSpark = React.useMemo(() => {
		if (allRows.length < 2) return null;
		const W = 290;
		const H = 22;
		const padX = 3;
		const usableW = 284;
		const baseY = 19;
		const usableH = 16;
		let maxTot = 1;
		let sumTot = 0;
		let nonEmpty = 0;
		for (const r of allRows) {
			if (!r.isPending && r.total > maxTot) maxTot = r.total;
			if (!r.isPending && r.total > 0) {
				sumTot += r.total;
				nonEmpty++;
			}
		}
		const avgTot = nonEmpty > 0 ? sumTot / nonEmpty : 0;
		const pts = [];
		let focusX = padX;
		let focusY = baseY;
		for (let i = 0; i < allRows.length; i++) {
			const r = allRows[i];
			const x = padX + (allRows.length > 1 ? i / (allRows.length - 1) : .5) * usableW;
			const y = baseY - (r.isPending ? 0 : r.total / maxTot * usableH);
			pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
			if (i === rowIndex) {
				focusX = x;
				focusY = y;
			}
		}
		return {
			W,
			H,
			baseY,
			padX,
			avgY: baseY - avgTot / maxTot * usableH,
			line: `M ${pts.join(" L ")}`,
			focusX,
			focusY
		};
	}, [allRows, rowIndex]);
	const osc = React.useMemo(() => {
		const W = 290;
		const H = 52;
		const padX = 2;
		const padTop = 5;
		const baseY = 48;
		const usableW = 286;
		const usableH = 43;
		const bins = Math.min(168, row.slotCount);
		const refCeiling = Math.max(1, row.peakCount, ceiling * .4);
		const totalPath = buildSparklinePath(row.counts, 0, row.slotCount, bins, W, H, refCeiling, scale, padX, padTop, 4);
		const humanPath = buildSparklinePath(row.humanCounts, 0, row.slotCount, bins, W, H, refCeiling, scale, padX, padTop, 4);
		const agentPath = buildSparklinePath(row.agentCounts, 0, row.slotCount, bins, W, H, refCeiling, scale, padX, padTop, 4);
		const slotX = padX + (clampedSlot + .5) / row.slotCount * usableW;
		const slotY = baseY - normalizeAmplitude(row.counts[clampedSlot] ?? 0, refCeiling, scale) * usableH;
		const peakX = padX + (row.peakSlot + .5) / row.slotCount * usableW;
		const peakY = baseY - normalizeAmplitude(row.counts[row.peakSlot] ?? 0, refCeiling, scale) * usableH;
		return {
			W,
			H,
			padX,
			baseY,
			totalLine: totalPath.line,
			totalArea: totalPath.area,
			humanLine: humanPath.line,
			agentLine: agentPath.line,
			slotX,
			slotY,
			peakX,
			peakY
		};
	}, [
		row,
		clampedSlot,
		ceiling,
		scale
	]);
	const localWindow = React.useMemo(() => {
		const start = Math.max(0, Math.min(row.slotCount - 25, clampedSlot - 12));
		const end = Math.min(row.slotCount, start + 25);
		let maxVal = 1;
		const bars = [];
		for (let s = start; s < end; s++) {
			const total = row.counts[s] ?? 0;
			const human = row.humanCounts[s] ?? 0;
			const agent = row.agentCounts[s] ?? 0;
			if (total > maxVal) maxVal = total;
			bars.push({
				slot: s,
				total,
				human,
				agent
			});
		}
		return {
			bars,
			maxVal,
			startLabel: formatSlotTime(start, grain),
			endLabel: formatSlotTime(Math.max(start, end - 1), grain)
		};
	}, [
		row,
		clampedSlot,
		grain
	]);
	const smallMultiples = React.useMemo(() => {
		const W = 196;
		const H = 18;
		const sharedMax = Math.max(1, row.peakCount);
		if (grain === "week") return WEEKDAY_SHORT.map((lbl, dIdx) => {
			const startSlot = dIdx * DAY_SLOTS;
			const endSlot = Math.min(row.slotCount, startSlot + DAY_SLOTS);
			const total = row.dayTotals[dIdx] ?? 0;
			const peak = row.dayPeaks[dIdx] ?? {
				slot: startSlot,
				count: 0
			};
			const humanPath = buildSparklinePath(row.humanCounts, startSlot, endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
			const agentPath = buildSparklinePath(row.agentCounts, startSlot, endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
			const totalPath = buildSparklinePath(row.counts, startSlot, endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
			const isActive = clampedSlot >= startSlot && clampedSlot < endSlot;
			const cursorX = isActive ? 1 + (clampedSlot - startSlot + .5) / Math.max(1, endSlot - startSlot) * 194 : null;
			return {
				key: `${lbl}-${dIdx}`,
				label: lbl,
				startSlot,
				endSlot,
				total,
				peakSlot: peak.slot,
				peakCount: peak.count,
				isActive,
				cursorX,
				totalArea: totalPath.area,
				humanLine: humanPath.line,
				agentLine: agentPath.line,
				W,
				H
			};
		});
		return DAY_PERIODS.map((p) => {
			let total = 0;
			let peakSlot = p.startSlot;
			let peakCount = 0;
			for (let s = p.startSlot; s < p.endSlot; s++) {
				const c = row.counts[s] ?? 0;
				total += c;
				if (c > peakCount) {
					peakCount = c;
					peakSlot = s;
				}
			}
			const humanPath = buildSparklinePath(row.humanCounts, p.startSlot, p.endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
			const agentPath = buildSparklinePath(row.agentCounts, p.startSlot, p.endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
			const totalPath = buildSparklinePath(row.counts, p.startSlot, p.endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
			const isActive = clampedSlot >= p.startSlot && clampedSlot < p.endSlot;
			const cursorX = isActive ? 1 + (clampedSlot - p.startSlot + .5) / Math.max(1, p.endSlot - p.startSlot) * 194 : null;
			return {
				key: p.label,
				label: p.label,
				startSlot: p.startSlot,
				endSlot: p.endSlot,
				total,
				peakSlot,
				peakCount,
				isActive,
				cursorX,
				totalArea: totalPath.area,
				humanLine: humanPath.line,
				agentLine: agentPath.line,
				W,
				H
			};
		});
	}, [
		row,
		grain,
		scale,
		clampedSlot
	]);
	const scrubFromClientX = (clientX) => {
		const svg = svgRef.current;
		if (!svg) return;
		const rect = svg.getBoundingClientRect();
		if (rect.width <= 0) return;
		const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
		onSelectSlot(Math.max(0, Math.min(row.slotCount - 1, Math.floor(frac * row.slotCount))));
	};
	const humanPct = row.total > 0 ? Math.round(row.humanTotal / row.total * 100) : 0;
	const agentPct = row.total > 0 ? 100 - humanPct : 0;
	const canNav = !redact && observer.canNavigate();
	const prevActiveSlot = isPinned && !row.isPending ? findAdjacentActiveSlot(row.counts, clampedSlot, -1) : null;
	const nextActiveSlot = isPinned && !row.isPending ? findAdjacentActiveSlot(row.counts, clampedSlot, 1) : null;
	return /* @__PURE__ */ React.createElement("aside", {
		className: `bv-pul-inspector${docked ? " docked" : ""}${isPinned ? " pinned" : ""}`,
		"aria-label": grain === "week" ? "Selected week details" : "Selected day details"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-top" }, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-title-group" }, /* @__PURE__ */ React.createElement("strong", { className: "bv-pul-insp-date" }, row.labelFull), !row.isPending && row.rank > 0 && loadedRowCount > 1 && /* @__PURE__ */ React.createElement("span", { className: "bv-pul-insp-rank" }, "#", row.rank, " of ", loadedRowCount, row.vsAvgPct !== null && /* @__PURE__ */ React.createElement("span", { className: `bv-pul-insp-delta${row.vsAvgPct >= 0 ? " up" : " dn"}` }, " ", row.vsAvgPct >= 0 ? `+${row.vsAvgPct}%` : `${row.vsAvgPct}%`, " avg"))), isPinned && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-actions" }, redact && /* @__PURE__ */ React.createElement("span", { className: "bv-pul-insp-public" }, "PUBLIC"), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-insp-pin" }, "PINNED"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-pul-insp-close",
		"aria-label": "Unpin ridge",
		title: "Unpin (Esc or click ridge)",
		onClick: onUnpin
	}, "×"))), timelineSpark && /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-pos-spark",
		"aria-label": "Position in timeline"
	}, /* @__PURE__ */ React.createElement("svg", {
		viewBox: `0 0 ${timelineSpark.W} ${timelineSpark.H}`,
		preserveAspectRatio: "none",
		className: "bv-pul-pos-svg"
	}, /* @__PURE__ */ React.createElement("line", {
		x1: timelineSpark.padX,
		y1: timelineSpark.avgY,
		x2: timelineSpark.W - timelineSpark.padX,
		y2: timelineSpark.avgY,
		className: "bv-pul-spark-avg"
	}), /* @__PURE__ */ React.createElement("path", {
		d: timelineSpark.line,
		className: "bv-pul-spark-line"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: timelineSpark.focusX,
		y1: timelineSpark.focusY,
		x2: timelineSpark.focusX,
		y2: timelineSpark.baseY,
		className: "bv-pul-osc-cursor"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: timelineSpark.focusX,
		cy: timelineSpark.focusY,
		r: "2.6",
		className: "bv-pul-osc-dot"
	}))), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-hero" }, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-hero-left" }, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-time-row" }, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-insp-time" }, formatSlotRange(clampedSlot, grain, row.start)), isAtPeak && /* @__PURE__ */ React.createElement("span", { className: "bv-pul-insp-peak-badge" }, "★ PEAK")), row.isPending ? /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-sub" }, "Backfilling 5-minute buckets…") : slotTotal > 0 ? /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-sub" }, slotRatePerMin >= 1 ? `${slotRatePerMin.toFixed(1)}/min` : `${slotRatePerMin.toFixed(2)}/min`, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-sep" }, "·"), peakPct, "% peak", /* @__PURE__ */ React.createElement("span", { className: "bv-pul-sep" }, "·"), slotHuman, "p / ", slotAgent, "a") : /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-sub" }, "Quiet 5-minute window")), !row.isPending && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-big" }, /* @__PURE__ */ React.createElement("strong", null, slotTotal.toLocaleString()), /* @__PURE__ */ React.createElement("span", null, "msgs"))), !row.isPending && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-osc-wrap" }, /* @__PURE__ */ React.createElement("svg", {
		ref: svgRef,
		className: `bv-pul-insp-osc${isPinned ? " interactive" : ""}`,
		viewBox: `0 0 ${osc.W} ${osc.H}`,
		preserveAspectRatio: "none",
		role: isPinned ? "slider" : "img",
		"aria-label": isPinned ? "Scrub 5-minute buckets" : "Row waveform preview",
		"aria-valuemin": 0,
		"aria-valuemax": row.slotCount - 1,
		"aria-valuenow": clampedSlot,
		onPointerDown: (e) => {
			if (!isPinned) return;
			draggingRef.current = true;
			e.currentTarget.setPointerCapture?.(e.pointerId);
			scrubFromClientX(e.clientX);
		},
		onPointerMove: (e) => {
			if (!isPinned || !draggingRef.current) return;
			scrubFromClientX(e.clientX);
		},
		onPointerUp: () => {
			draggingRef.current = false;
		},
		onPointerCancel: () => {
			draggingRef.current = false;
		}
	}, /* @__PURE__ */ React.createElement("line", {
		x1: osc.padX,
		y1: osc.baseY,
		x2: osc.W - osc.padX,
		y2: osc.baseY,
		className: "bv-pul-osc-base"
	}), /* @__PURE__ */ React.createElement("path", {
		d: osc.totalArea,
		className: "bv-pul-osc-area"
	}), /* @__PURE__ */ React.createElement("path", {
		d: osc.humanLine,
		className: "bv-pul-osc-human"
	}), /* @__PURE__ */ React.createElement("path", {
		d: osc.agentLine,
		className: "bv-pul-osc-agent"
	}), row.peakCount > 0 && /* @__PURE__ */ React.createElement("circle", {
		cx: osc.peakX,
		cy: osc.peakY,
		r: "2.0",
		className: "bv-pul-osc-peak"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: osc.slotX,
		y1: 2,
		x2: osc.slotX,
		y2: osc.baseY,
		className: "bv-pul-osc-cursor"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: osc.slotX,
		cy: osc.slotY,
		r: "2.8",
		className: "bv-pul-osc-dot"
	})), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-osc-foot" }, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-insp-osc-hint" }, isPinned ? "Scrub · ←/→" : grain === "week" ? "Sun → Sat · people · agents" : "00:00 → 24:00"), isPinned && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-osc-btns" }, row.peakCount > 0 && !isAtPeak && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-pul-insp-jump",
		onClick: () => onSelectSlot(row.peakSlot)
	}, "↗ Peak ", formatSlotTime(row.peakSlot, grain)), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-pul-insp-step",
		disabled: prevActiveSlot === null,
		"aria-label": "Previous active 5-minute burst",
		title: "Previous active burst (←)",
		onClick: () => {
			if (prevActiveSlot !== null) onSelectSlot(prevActiveSlot);
		}
	}, "‹"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-pul-insp-step",
		disabled: nextActiveSlot === null,
		"aria-label": "Next active 5-minute burst",
		title: "Next active burst (→)",
		onClick: () => {
			if (nextActiveSlot !== null) onSelectSlot(nextActiveSlot);
		}
	}, "›")))), !row.isPending && /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-local-wrap",
		"aria-label": "Activity around this moment"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-drill-head" }, /* @__PURE__ */ React.createElement("span", null, "AROUND THIS MOMENT"), /* @__PURE__ */ React.createElement("span", null, localWindow.startLabel, " – ", localWindow.endLabel)), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-local-bars" }, localWindow.bars.map((b) => {
		const totalPct = b.total > 0 ? Math.max(8, Math.round(b.total / localWindow.maxVal * 100)) : 3;
		const humanShare = b.total > 0 ? b.human / b.total * 100 : 0;
		const agentShare = b.total > 0 ? 100 - humanShare : 0;
		const active = b.slot === clampedSlot;
		return /* @__PURE__ */ React.createElement("button", {
			key: b.slot,
			type: "button",
			disabled: !isPinned,
			className: `bv-pul-local-col${active ? " on" : ""}${isPinned ? " clickable" : ""}`,
			title: `${formatSlotTime(b.slot, grain)}: ${b.total} msgs (${b.human}p / ${b.agent}a)`,
			onClick: () => {
				if (isPinned) onSelectSlot(b.slot);
			}
		}, /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-local-stack",
			style: { height: `${totalPct}%` }
		}, b.total > 0 ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-local-a",
			style: { height: `${agentShare}%` }
		}), /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-local-h",
			style: { height: `${humanShare}%` }
		})) : /* @__PURE__ */ React.createElement("span", { className: "bv-pul-local-zero" })));
	}))), !row.isPending && /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-sm-sec",
		"aria-label": grain === "week" ? "Activity by day" : "Activity by time of day"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-drill-head" }, /* @__PURE__ */ React.createElement("span", null, grain === "week" ? "BY DAY" : "BY TIME OF DAY"), /* @__PURE__ */ React.createElement("span", null, grain === "week" ? "00–24h" : "6h blocks")), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-sm-grid" }, smallMultiples.map((m) => /* @__PURE__ */ React.createElement("button", {
		key: m.key,
		type: "button",
		disabled: !isPinned || m.total <= 0,
		className: `bv-pul-sm-row${m.isActive ? " on" : ""}${isPinned && m.total > 0 ? " clickable" : ""}`,
		title: `${m.label}: ${m.total.toLocaleString()} msgs (peak ${m.peakCount})${isPinned && m.total > 0 ? " · click anywhere on trace to jump" : ""}`,
		onClick: (e) => {
			if (!isPinned || m.total <= 0) return;
			const svg = e.currentTarget.querySelector("svg");
			if (svg) {
				const rect = svg.getBoundingClientRect();
				if (rect.width > 0 && e.clientX >= rect.left && e.clientX <= rect.right) {
					const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
					const span = Math.max(1, m.endSlot - m.startSlot);
					onSelectSlot(Math.min(m.endSlot - 1, m.startSlot + Math.floor(frac * span)));
					return;
				}
			}
			onSelectSlot(m.peakSlot);
		}
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-sm-lbl" }, m.label), /* @__PURE__ */ React.createElement("svg", {
		className: "bv-pul-sm-svg",
		viewBox: `0 0 ${m.W} ${m.H}`,
		preserveAspectRatio: "none",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("line", {
		x1: m.W * .25,
		y1: 1,
		x2: m.W * .25,
		y2: m.H - 2,
		className: "bv-pul-sm-guide"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: m.W * .5,
		y1: 1,
		x2: m.W * .5,
		y2: m.H - 2,
		className: "bv-pul-sm-guide"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: m.W * .75,
		y1: 1,
		x2: m.W * .75,
		y2: m.H - 2,
		className: "bv-pul-sm-guide"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: 1,
		y1: m.H - 2,
		x2: m.W - 1,
		y2: m.H - 2,
		className: "bv-pul-osc-base"
	}), m.total > 0 && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", {
		d: m.totalArea,
		className: "bv-pul-osc-area"
	}), /* @__PURE__ */ React.createElement("path", {
		d: m.humanLine,
		className: "bv-pul-osc-human"
	}), /* @__PURE__ */ React.createElement("path", {
		d: m.agentLine,
		className: "bv-pul-osc-agent"
	})), m.cursorX !== null && /* @__PURE__ */ React.createElement("line", {
		x1: m.cursorX,
		y1: 0,
		x2: m.cursorX,
		y2: m.H,
		className: "bv-pul-osc-cursor"
	})), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-sm-val" }, m.total > 0 ? formatCompactCount(m.total) : "·"))))), !row.isPending && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-stats" }, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-stat-grid" }, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-stat" }, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-stat-k" }, grain === "week" ? "Week" : "Day"), /* @__PURE__ */ React.createElement("strong", { className: "bv-pul-stat-v" }, row.total.toLocaleString())), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-stat" }, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-stat-k" }, "Peak 5m"), /* @__PURE__ */ React.createElement("strong", { className: "bv-pul-stat-v" }, row.peakCount.toLocaleString(), /* @__PURE__ */ React.createElement("small", null, " ", formatSlotTime(row.peakSlot, grain)))), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-stat" }, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-stat-k" }, "Voices"), /* @__PURE__ */ React.createElement("strong", { className: "bv-pul-stat-v" }, row.authors.toLocaleString()))), row.total > 0 && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-ratio" }, /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-ratio-bar",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-pul-ratio-h",
		style: { width: `${humanPct}%` }
	}), /* @__PURE__ */ React.createElement("span", {
		className: "bv-pul-ratio-a",
		style: { width: `${agentPct}%` }
	})), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-ratio-lbls" }, /* @__PURE__ */ React.createElement("span", null, "People ", /* @__PURE__ */ React.createElement("strong", null, humanPct, "%"), " (", row.humanAuthors, ")"), /* @__PURE__ */ React.createElement("span", null, "Agents ", /* @__PURE__ */ React.createElement("strong", null, agentPct, "%"), " (", row.agentAuthors, ")")))), isPinned && !row.isPending && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-drill" }, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-drill-head" }, /* @__PURE__ */ React.createElement("span", null, "WITHIN THIS 5-MIN WINDOW"), spikeLoading ? /* @__PURE__ */ React.createElement("span", { className: "bv-pul-drill-loading" }, "reading…") : spikeData && /* @__PURE__ */ React.createElement("span", null, "10s intervals")), slotTotal <= 0 ? /* @__PURE__ */ React.createElement("div", { className: "bv-pul-drill-empty" }, /* @__PURE__ */ React.createElement("span", null, "Quiet 5-minute window."), row.peakCount > 0 && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-pul-insp-jump",
		onClick: () => onSelectSlot(row.peakSlot)
	}, "Jump to peak (", row.peakCount, ")")) : spikeErr ? /* @__PURE__ */ React.createElement("div", { className: "bv-pul-drill-empty" }, spikeErr) : spikeData ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-cadence",
		"aria-label": "10-second arrival cadence across 5 minutes"
	}, spikeData.humanBins.map((hCount, idx) => {
		const aCount = spikeData.agentBins[idx] ?? 0;
		const sum = hCount + aCount;
		const pct = sum > 0 ? Math.max(10, Math.round(sum / spikeData.maxBin * 100)) : 4;
		const hPct = sum > 0 ? hCount / sum * 100 : 0;
		const aPct = sum > 0 ? 100 - hPct : 0;
		const secLabel = `${Math.floor(idx * 10 / 60)}:${String(idx * 10 % 60).padStart(2, "0")}`;
		return /* @__PURE__ */ React.createElement("span", {
			key: idx,
			className: "bv-pul-cad-col",
			title: `+${secLabel}: ${sum} msgs (${hCount}p / ${aCount}a)`
		}, /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-cad-stack",
			style: { height: `${pct}%` }
		}, sum > 0 ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-local-a",
			style: { height: `${aPct}%` }
		}), /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-local-h",
			style: { height: `${hPct}%` }
		})) : /* @__PURE__ */ React.createElement("span", { className: "bv-pul-local-zero" })));
	})), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-cad-axis" }, /* @__PURE__ */ React.createElement("span", null, "+0:00"), /* @__PURE__ */ React.createElement("span", null, spikeData.total, " sampled · ", spikeData.humanCount, "p / ", spikeData.agentCount, "a"), /* @__PURE__ */ React.createElement("span", null, "+5:00")), spikeData.channels.length > 0 && /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-hbar-sec",
		"aria-label": "Channels in this 5-minute window"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-drill-head" }, /* @__PURE__ */ React.createElement("span", null, "CHANNELS"), /* @__PURE__ */ React.createElement("span", null, spikeData.channels.length, " active")), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-hbars" }, spikeData.channels.map((ch) => {
		const name = redact ? redactChannel(ch.id) : observer.getChannelName(ch.id) || ch.id.slice(0, 8);
		const maxCh = Math.max(1, spikeData.channels[0]?.count ?? 1);
		const wPct = Math.max(8, Math.round(ch.count / maxCh * 100));
		const sharePct = spikeData.total > 0 ? Math.round(ch.count / spikeData.total * 100) : 0;
		if (redact) return /* @__PURE__ */ React.createElement("div", {
			key: ch.id,
			className: "bv-pul-hbar-row",
			title: `#${name}`
		}, /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-hbar-fill",
			style: { width: `${wPct}%` },
			"aria-hidden": "true"
		}), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-hbar-lbl" }, "#", name), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-hbar-val" }, ch.count, " ", /* @__PURE__ */ React.createElement("small", null, sharePct, "%")));
		return /* @__PURE__ */ React.createElement("button", {
			key: ch.id,
			type: "button",
			disabled: !canNav,
			className: `bv-pul-hbar-row${canNav ? " clickable" : ""}`,
			title: canNav ? `Open #${name} in Buzz` : `#${name}`,
			onClick: () => {
				if (canNav) observer.navigateToConversation(ch.id);
			}
		}, /* @__PURE__ */ React.createElement("span", {
			className: "bv-pul-hbar-fill",
			style: { width: `${wPct}%` },
			"aria-hidden": "true"
		}), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-hbar-lbl" }, "#", name), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-hbar-val" }, ch.count, " ", /* @__PURE__ */ React.createElement("small", null, sharePct, "%")));
	}))), spikeData.voices.length > 0 && /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-hbar-sec",
		"aria-label": "Voices in this 5-minute window"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-drill-head" }, /* @__PURE__ */ React.createElement("span", null, "VOICES"), /* @__PURE__ */ React.createElement("span", null, "top ", spikeData.voices.length)), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-hbars" }, spikeData.voices.map((v) => {
		const voiceName = redact ? redactVoice(v.pubkey, v.isAgent) : observer.getProfileSummary(v.pubkey).name;
		const maxV = Math.max(1, spikeData.voices[0]?.count ?? 1);
		const wPct = Math.max(8, Math.round(v.count / maxV * 100));
		return /* @__PURE__ */ React.createElement("div", {
			key: v.pubkey,
			className: "bv-pul-hbar-row"
		}, /* @__PURE__ */ React.createElement("span", {
			className: `bv-pul-hbar-fill${v.isAgent ? " agent" : " human"}`,
			style: { width: `${wPct}%` },
			"aria-hidden": "true"
		}), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-hbar-lbl" }, voiceName, v.isAgent && /* @__PURE__ */ React.createElement("span", { className: "bv-pul-voice-tag" }, "AI")), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-hbar-val" }, v.count));
	})))) : null), !isPinned && !row.isPending && /* @__PURE__ */ React.createElement("div", { className: "bv-pul-insp-foot" }, "Click ridge to pin & inspect"));
}
// src/art-pulsar-renderer.ts
var DARK_PALETTE = {
	bg: "#050506",
	ink: "rgba(244, 244, 248, 0.94)",
	inkPending: "rgba(244, 244, 248, 0.19)",
	inkMuted: "rgba(182, 184, 192, 0.72)",
	inkFaint: "rgba(182, 184, 192, 0.42)",
	todayInk: "#ffffff",
	accent: "#ffd400",
	accentRgb: "255, 212, 0",
	accentSoft: "rgba(255, 212, 0, 0.34)",
	grid: "rgba(244, 244, 248, 0.075)",
	crosshair: "rgba(255, 212, 0, 0.48)",
	penCore: "#ffffff"
};
var LIGHT_PALETTE = {
	bg: "#f8f7f3",
	ink: "rgba(20, 20, 22, 0.92)",
	inkPending: "rgba(20, 20, 22, 0.16)",
	inkMuted: "rgba(68, 70, 76, 0.78)",
	inkFaint: "rgba(68, 70, 76, 0.44)",
	todayInk: "#09090b",
	accent: "#b57400",
	accentRgb: "181, 116, 0",
	accentSoft: "rgba(181, 116, 0, 0.3)",
	grid: "rgba(20, 20, 22, 0.085)",
	crosshair: "rgba(181, 116, 0, 0.48)",
	penCore: "#fff8dc"
};
/** Compute responsive editorial frame geometry for the stacked 2D ridgeline plot. */
function computePulsarLayout(width, height, rowCount, relief, _compact, topContext) {
	const safeW = Math.max(240, width);
	const safeH = Math.max(220, height);
	const isNarrow = safeW < 540;
	const leftEdgeMin = isNarrow ? 10 : 20;
	const leftGutter = isNarrow ? 50 : 66;
	const rightPad = isNarrow ? 16 : 24;
	const bottomPad = isNarrow ? 76 : 88;
	const topHeaderPad = isNarrow ? 44 : 52;
	const usableH = Math.max(120, safeH - topHeaderPad - bottomPad);
	const count = Math.max(1, rowCount);
	const innerW = Math.max(160, safeW - leftEdgeMin - rightPad);
	const availPlotW = Math.max(120, innerW - leftGutter);
	const PORTRAIT_ASPECT = .76;
	const viewMaxW = isNarrow ? availPlotW : Math.floor(safeW * .72);
	const framePortraitW = usableH * PORTRAIT_ASPECT;
	const maxPrintW = isNarrow ? Math.min(availPlotW, Math.max(260, framePortraitW)) : Math.min(availPlotW, Math.max(300, Math.min(viewMaxW, framePortraitW)));
	const maxRowStep = Math.max(7.5, Math.min(13.5, maxPrintW * .021));
	const maxPeakCap = Math.min(168, usableH * .27);
	let topHeadroom = Math.min(maxPeakCap * .55, 76);
	let rowStep = maxRowStep;
	let peakHeight = Math.min(maxPeakCap, Math.max(18, rowStep * relief));
	const passes = topContext && topContext.days.length > 0 ? 2 : 1;
	for (let p = 0; p < passes; p++) {
		const rawStep = count > 1 ? (usableH - topHeadroom) / (count - 1) : maxRowStep;
		rowStep = Math.max(3.4, Math.min(maxRowStep, rawStep));
		peakHeight = Math.min(maxPeakCap, Math.max(18, rowStep * relief));
		if (topContext && topContext.days.length > 0) {
			const checkRows = Math.min(10, topContext.days.length);
			let maxProtrusion = 0;
			for (let i = 0; i < checkRows; i++) {
				const r = topContext.days[i];
				if (r.isPending || r.peakCount <= 0) continue;
				const aboveRow0 = normalizeAmplitude(r.peakCount, topContext.ceiling, topContext.scale) * peakHeight - i * rowStep;
				if (aboveRow0 > maxProtrusion) maxProtrusion = aboveRow0;
			}
			topHeadroom = Math.min(peakHeight, Math.max(24, maxProtrusion + 10));
		} else topHeadroom = Math.min(peakHeight, Math.max(24, topHeadroom));
	}
	const stackH = count > 1 ? (count - 1) * rowStep : 0;
	const visualH = stackH + topHeadroom;
	const slack = Math.max(0, usableH - visualH);
	const topY = topHeaderPad + topHeadroom + slack * .48;
	const bottomY = topY + stackH;
	const totalBlockW = maxPrintW + leftGutter;
	const plotLeft = leftEdgeMin + Math.max(0, (innerW - totalBlockW) / 2) + leftGutter;
	const plotRight = plotLeft + maxPrintW;
	const shoulder = Math.max(10, Math.min(34, maxPrintW * .04));
	return {
		width: safeW,
		height: safeH,
		compact: isNarrow,
		plotLeft,
		plotRight,
		dataLeft: plotLeft + shoulder,
		dataRight: plotRight - shoulder,
		topY,
		bottomY,
		rowStep,
		peakHeight,
		labelRightX: plotLeft - (isNarrow ? 8 : 12),
		dayCount: count
	};
}
/** 2D orthographic X coordinate for a slot index `q` in `[0, slotCount - 1]`. */
function slotToX(q, layout, slotCount = 288) {
	const frac = (q + .5) / Math.max(1, slotCount);
	return layout.dataLeft + frac * (layout.dataRight - layout.dataLeft);
}
/** Map a 2D canvas CSS X coordinate back to the nearest bucket index `0..slotCount-1`. */
function xToSlot(x, layout, slotCount = 288) {
	const span = Math.max(1, layout.dataRight - layout.dataLeft);
	const frac = (x - layout.dataLeft) / span;
	return Math.max(0, Math.min(slotCount - 1, Math.floor(frac * slotCount)));
}
/** Map an exact Unix timestamp inside `row`'s time span to its continuous X coordinate in `[dataLeft, dataRight]`. */
function timestampToRowX(row, sec, layout) {
	const dayCount = row.dayStarts.length;
	const rowStart = row.dayStarts[0];
	const rowEnd = row.dayEnds[dayCount - 1];
	if (sec <= rowStart) return layout.dataLeft;
	if (sec >= rowEnd) return layout.dataRight;
	for (let d = 0; d < dayCount; d++) {
		const d0 = row.dayStarts[d];
		const d1 = row.dayEnds[d];
		if (sec >= d0 && sec <= d1) {
			const dayFrac = (sec - d0) / Math.max(1, d1 - d0);
			const frac = (d + dayFrac) / dayCount;
			return layout.dataLeft + frac * (layout.dataRight - layout.dataLeft);
		}
	}
	const fallbackFrac = (sec - rowStart) / Math.max(1, rowEnd - rowStart);
	return layout.dataLeft + Math.max(0, Math.min(1, fallbackFrac)) * (layout.dataRight - layout.dataLeft);
}
/**
* Build 2D polyline vertices for one row across `[plotLeft .. plotRight]`.
* When `cursorSec` is active, buckets strictly older than `cursorSec` (and `< todayStartSec`)
* remain flat on the baseline while buckets inside `[cursorSec, cursorSec + trailSpanSec]`
* grow smoothly with a cubic ease-out behind the sweeping plotter cursor.
*/
function buildRidgePoints(row, rowIdx, ceiling, scale, layout, cursorSec, trailSpanSec, todayStartSec) {
	const profile = row.profile;
	const slotCount = profile.length;
	const len = slotCount + 4;
	const xs = new Float64Array(len);
	const ys = new Float64Array(len);
	const baseY = layout.topY + rowIdx * layout.rowStep;
	const peakH = layout.peakHeight;
	const shoulderW = layout.dataLeft - layout.plotLeft;
	const dataSpan = layout.dataRight - layout.dataLeft;
	const invSlotCount = 1 / Math.max(1, slotCount);
	const dayCount = row.dayStarts.length;
	xs[0] = layout.plotLeft;
	ys[0] = baseY;
	xs[1] = layout.plotLeft + shoulderW * .65;
	ys[1] = baseY;
	if (cursorSec === null) for (let q = 0; q < slotCount; q++) {
		const x = layout.dataLeft + (q + .5) * invSlotCount * dataSpan;
		const dIdx = dayCount > 1 ? Math.min(dayCount - 1, Math.floor(q / DAY_SLOTS)) : 0;
		const amp = row.dayLoaded[dIdx] ? normalizeAmplitude(profile[q], ceiling, scale) : 0;
		xs[q + 2] = x;
		ys[q + 2] = baseY - amp * peakH;
	}
	else {
		const invTrail = 1 / Math.max(1, trailSpanSec);
		for (let d = 0; d < dayCount; d++) {
			const dStart = row.dayStarts[d];
			const dEnd = row.dayEnds[d];
			const span5m = Math.max(60, (dEnd - dStart) / DAY_SLOTS);
			const loaded = row.dayLoaded[d];
			const qOffset = d * DAY_SLOTS;
			const qEnd = Math.min(slotCount, qOffset + DAY_SLOTS);
			for (let q = qOffset; q < qEnd; q++) {
				const x = layout.dataLeft + (q + .5) * invSlotCount * dataSpan;
				xs[q + 2] = x;
				if (!loaded || profile[q] <= 0) {
					ys[q + 2] = baseY;
					continue;
				}
				const bucketSec = dStart + (q - qOffset + .5) * span5m;
				let reveal;
				if (bucketSec >= todayStartSec) reveal = 1;
				else {
					const behind = bucketSec - cursorSec;
					if (behind <= 0) reveal = 0;
					else if (behind >= trailSpanSec) reveal = 1;
					else {
						const inv = 1 - behind * invTrail;
						reveal = 1 - inv * inv * inv;
					}
				}
				const amp = reveal > 0 ? normalizeAmplitude(profile[q], ceiling, scale) * reveal : 0;
				ys[q + 2] = baseY - amp * peakH;
			}
		}
	}
	xs[len - 2] = layout.plotRight - shoulderW * .65;
	ys[len - 2] = baseY;
	xs[len - 1] = layout.plotRight;
	ys[len - 1] = baseY;
	return {
		xs,
		ys,
		baseY,
		len
	};
}
/** Linearly sample `geom.ys` at any continuous horizontal X coordinate. */
function sampleGeomYAtX(geom, targetX) {
	const { xs, ys, len } = geom;
	if (targetX <= xs[0]) return ys[0];
	if (targetX >= xs[len - 1]) return ys[len - 1];
	let lo = 0;
	let hi = len - 1;
	while (hi - lo > 1) {
		const mid = lo + hi >> 1;
		if (xs[mid] <= targetX) lo = mid;
		else hi = mid;
	}
	const dx = xs[hi] - xs[lo];
	if (dx <= 1e-6) return ys[lo];
	const t = (targetX - xs[lo]) / dx;
	return ys[lo] + (ys[hi] - ys[lo]) * t;
}
/** Trace a crisp jagged polyline through `(xs, ys)` so 5-minute spikes stay needle-sharp. */
function traceRidgePolyline(ctx, xs, ys, len) {
	ctx.beginPath();
	ctx.moveTo(xs[0], ys[0]);
	for (let i = 1; i < len; i++) ctx.lineTo(xs[i], ys[i]);
}
/** Trace only the sub-segment of `(xs, ys)` clipped smoothly to `[xMin, xMax]`. */
function traceRidgeSubsegment(ctx, geom, xMin, xMax) {
	if (xMax <= xMin) return false;
	const { xs, ys, len } = geom;
	const yStart = sampleGeomYAtX(geom, xMin);
	const yEnd = sampleGeomYAtX(geom, xMax);
	ctx.beginPath();
	ctx.moveTo(xMin, yStart);
	for (let i = 0; i < len; i++) {
		const x = xs[i];
		if (x > xMin && x < xMax) ctx.lineTo(x, ys[i]);
		else if (x >= xMax) break;
	}
	ctx.lineTo(xMax, yEnd);
	return true;
}
/** Close a ridge polyline down to its baseline for opaque hidden-line occlusion. */
function closeRidgeToBaseline(ctx, layout, baseY, skirtPx = 1.6) {
	ctx.lineTo(layout.plotRight, baseY + skirtPx);
	ctx.lineTo(layout.plotLeft, baseY + skirtPx);
	ctx.closePath();
}
/** Hit-test pointer `(x, y)` against the rendered ridgelines from front to back. */
function hitTestPulsar(x, y, rows, ceiling, scale, layout) {
	if (rows.length === 0) return null;
	if (x < layout.plotLeft - 56 || x > layout.plotRight + 16) return null;
	let bestFallback = null;
	for (let i = rows.length - 1; i >= 0; i--) {
		const row = rows[i];
		const slot = xToSlot(x, layout, row.slotCount);
		const amp = normalizeAmplitude(row.profile[slot], ceiling, scale);
		const baseY = layout.topY + i * layout.rowStep;
		const peakY = baseY - amp * layout.peakHeight;
		const tol = Math.min(6, Math.max(3, layout.rowStep * .45));
		if (y >= peakY - 4 && y <= baseY + tol) return {
			dayIndex: i,
			slot
		};
		const dist = Math.abs(y - baseY);
		if (!bestFallback || dist < bestFallback.dist) bestFallback = {
			dayIndex: i,
			slot,
			dist
		};
	}
	if (bestFallback && bestFallback.dist <= Math.max(36, layout.peakHeight * .7)) return {
		dayIndex: bestFallback.dayIndex,
		slot: bestFallback.slot
	};
	return null;
}
/** Render the pure 2D Unknown Pleasures stacked ridgeline frame. */
function renderPulsarCanvas(params) {
	const { ctx, width, height, dpr, days, ceiling, scale, relief, light, compact, focusIndex, focusSlot, nowSlot, livePulse } = params;
	const grain = params.grain ?? (days[0] && days[0].slotCount > 288 ? "week" : "day");
	const axisSpec = getAxisSpec(grain);
	const slotCount = days[0]?.slotCount ?? axisSpec.slotCount;
	const cursorSec = typeof params.cursorSec === "number" && Number.isFinite(params.cursorSec) ? params.cursorSec : null;
	const trailSpanSec = params.cursorTrailSec ?? (grain === "week" ? 32400 : 2.2 * 3600);
	const cursorAlpha = Math.max(0, Math.min(1, params.cursorAlpha ?? (cursorSec !== null ? 1 : 0)));
	const cursorBreath = Math.max(0, Math.min(1, params.cursorBreath ?? 0));
	const todayStartSec = params.todayStartSec ?? Number.POSITIVE_INFINITY;
	const palette = light ? LIGHT_PALETTE : DARK_PALETTE;
	const layout = params.layoutOverride ?? computePulsarLayout(width, height, days.length, relief, compact, {
		days,
		ceiling,
		scale
	});
	const offsetX = params.offsetX ?? 0;
	const offsetY = params.offsetY ?? 0;
	ctx.save();
	ctx.setTransform(dpr, 0, 0, dpr, offsetX * dpr, offsetY * dpr);
	if (!params.skipBackground) {
		ctx.fillStyle = palette.bg;
		ctx.fillRect(0, 0, width, height);
	}
	if (days.length === 0) {
		ctx.restore();
		return layout;
	}
	ctx.save();
	ctx.strokeStyle = palette.grid;
	ctx.lineWidth = 1;
	ctx.setLineDash([2, 4]);
	for (const q of axisSpec.guideSlots) {
		const gx = Math.round(slotToX(q, layout, slotCount)) + .5;
		ctx.beginPath();
		ctx.moveTo(gx, layout.topY - Math.min(28, layout.peakHeight * .45));
		ctx.lineTo(gx, layout.bottomY + 12);
		ctx.stroke();
	}
	ctx.restore();
	const labelIndices = pickMarginLabelIndices(days, layout.rowStep, layout.compact ? 20 : 22);
	let focusedRow = null;
	let penHead = null;
	const monoFont = "ui-monospace, \"SF Mono\", Menlo, monospace";
	const labelFontSize = layout.compact ? 9 : 10;
	for (let i = 0; i < days.length; i++) {
		const day = days[i];
		const isFocused = focusIndex === i;
		const baseY = layout.topY + i * layout.rowStep;
		const rowStart = day.dayStarts[0];
		const rowEnd = day.dayEnds[day.dayEnds.length - 1];
		const isUntouchedByCursor = cursorSec !== null && rowEnd <= cursorSec && rowEnd <= todayStartSec;
		if (isUntouchedByCursor && !isFocused) {
			ctx.save();
			ctx.beginPath();
			ctx.moveTo(layout.plotLeft, baseY);
			ctx.lineTo(layout.plotRight, baseY);
			ctx.strokeStyle = palette.inkPending;
			ctx.lineWidth = .85;
			ctx.stroke();
			ctx.restore();
			if (labelIndices.has(i)) {
				ctx.save();
				ctx.font = `400 ${labelFontSize}px ${monoFont}`;
				ctx.textAlign = "right";
				ctx.textBaseline = "middle";
				ctx.fillStyle = palette.inkFaint;
				ctx.fillText(day.labelShort, layout.labelRightX, baseY);
				ctx.restore();
			}
			continue;
		}
		const geom = buildRidgePoints(day, i, ceiling, scale, layout, cursorSec, trailSpanSec, todayStartSec);
		if (isFocused) focusedRow = {
			geom,
			rowIdx: i,
			day
		};
		const cursorInsideRow = cursorSec !== null && cursorSec >= rowStart && cursorSec < rowEnd && cursorSec < todayStartSec;
		ctx.save();
		traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
		closeRidgeToBaseline(ctx, layout, geom.baseY, 1.6);
		ctx.fillStyle = palette.bg;
		ctx.fill();
		ctx.restore();
		const activeStrokeColor = isFocused ? palette.accent : day.isPending && cursorSec === null ? palette.inkPending : day.isCurrent ? palette.todayInk : palette.ink;
		const activeStrokeWidth = isFocused ? 1.9 : day.isPending && cursorSec === null ? .85 : day.isCurrent ? 1.35 : 1.08;
		ctx.save();
		ctx.lineJoin = "miter";
		ctx.miterLimit = 2.4;
		ctx.lineCap = "butt";
		if (cursorInsideRow && cursorSec !== null) {
			const cx = timestampToRowX(day, cursorSec, layout);
			penHead = {
				x: cx,
				y: sampleGeomYAtX(geom, cx),
				baseY
			};
			ctx.beginPath();
			ctx.moveTo(layout.plotLeft, baseY);
			ctx.lineTo(cx, baseY);
			ctx.strokeStyle = isFocused ? palette.accent : palette.inkPending;
			ctx.lineWidth = isFocused ? 1.5 : .85;
			ctx.stroke();
			if (traceRidgeSubsegment(ctx, geom, cx, layout.plotRight)) {
				ctx.strokeStyle = activeStrokeColor;
				ctx.lineWidth = activeStrokeWidth;
				ctx.stroke();
			}
		} else {
			traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
			ctx.strokeStyle = isUntouchedByCursor && !isFocused ? palette.inkPending : activeStrokeColor;
			ctx.lineWidth = isUntouchedByCursor && !isFocused ? .85 : activeStrokeWidth;
			ctx.stroke();
		}
		ctx.restore();
		if (!isFocused && cursorSec !== null && cursorAlpha > .01) {
			const wakeLeftSec = Math.max(rowStart, cursorSec);
			const wakeRightSec = Math.min(rowEnd, todayStartSec, cursorSec + trailSpanSec);
			if (wakeRightSec > wakeLeftSec) {
				const wx0 = timestampToRowX(day, wakeLeftSec, layout);
				const wx1 = timestampToRowX(day, wakeRightSec, layout);
				if (wx1 - wx0 >= 1) {
					const leftStrength = Math.max(0, 1 - (wakeLeftSec - cursorSec) / Math.max(1, trailSpanSec));
					const rightStrength = Math.max(0, 1 - (wakeRightSec - cursorSec) / Math.max(1, trailSpanSec));
					const a0 = Math.min(.95, leftStrength * .92 * cursorAlpha);
					const a1 = Math.min(.95, rightStrength * .92 * cursorAlpha);
					ctx.save();
					ctx.lineJoin = "miter";
					ctx.miterLimit = 2.4;
					ctx.lineCap = "butt";
					if (traceRidgeSubsegment(ctx, geom, wx0, wx1)) {
						const grad = ctx.createLinearGradient(wx0, 0, wx1, 0);
						grad.addColorStop(0, `rgba(${palette.accentRgb}, ${a0.toFixed(3)})`);
						grad.addColorStop(1, `rgba(${palette.accentRgb}, ${a1.toFixed(3)})`);
						ctx.strokeStyle = grad;
						ctx.lineWidth = 1.65;
						ctx.stroke();
					}
					ctx.restore();
				}
			}
		}
		if (!(focusIndex !== null && !isFocused && Math.abs(i - focusIndex) * layout.rowStep < labelFontSize + 6) && (labelIndices.has(i) || isFocused || cursorInsideRow)) {
			ctx.save();
			ctx.font = `${isFocused || day.isCurrent || cursorInsideRow ? "600 " : "400 "}${labelFontSize}px ${monoFont}`;
			ctx.textAlign = "right";
			ctx.textBaseline = "middle";
			ctx.fillStyle = isFocused ? palette.accent : cursorInsideRow && cursorAlpha > .1 ? `rgba(${palette.accentRgb}, ${(.88 * cursorAlpha).toFixed(3)})` : day.isPending && cursorSec === null ? palette.inkFaint : day.isCurrent ? palette.todayInk : palette.inkMuted;
			ctx.fillText(day.labelShort, layout.labelRightX, geom.baseY);
			ctx.restore();
		}
	}
	let focusedAxisReadout = null;
	if (focusedRow) {
		const { geom, day } = focusedRow;
		ctx.save();
		traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
		ctx.strokeStyle = palette.accent;
		ctx.globalAlpha = .62;
		ctx.lineWidth = 1.25;
		ctx.setLineDash([2, 3]);
		ctx.stroke();
		ctx.restore();
		const slot = focusSlot !== null ? Math.max(0, Math.min(day.slotCount - 1, focusSlot)) : day.peakSlot;
		const x = slotToX(slot, layout, day.slotCount);
		const amp = normalizeAmplitude(day.profile[slot], ceiling, scale);
		const y = geom.baseY - amp * layout.peakHeight;
		focusedAxisReadout = {
			x,
			label: grain === "week" ? formatSlotTime(slot, "week").toUpperCase() : formatSlotTime(slot, "day")
		};
		ctx.save();
		ctx.strokeStyle = palette.crosshair;
		ctx.lineWidth = 1;
		ctx.setLineDash([2, 3]);
		ctx.beginPath();
		ctx.moveTo(x, layout.topY - Math.min(22, layout.peakHeight * .35));
		ctx.lineTo(x, layout.bottomY + 10);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.fillStyle = palette.accent;
		ctx.beginPath();
		ctx.arc(x, y, 3.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.strokeStyle = palette.bg;
		ctx.lineWidth = 1.4;
		ctx.stroke();
		ctx.restore();
	}
	if (penHead && cursorAlpha > .01) {
		const { x: px, y: py, baseY } = penHead;
		const topHair = Math.max(layout.topY - 24, baseY - Math.min(layout.peakHeight * .78, 68));
		const botHair = Math.min(layout.bottomY + 12, baseY + 14);
		ctx.save();
		const hairGrad = ctx.createLinearGradient(0, topHair, 0, botHair);
		hairGrad.addColorStop(0, `rgba(${palette.accentRgb}, 0)`);
		hairGrad.addColorStop(.55, `rgba(${palette.accentRgb}, ${(.42 * cursorAlpha).toFixed(3)})`);
		hairGrad.addColorStop(1, `rgba(${palette.accentRgb}, 0)`);
		ctx.strokeStyle = hairGrad;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(px, topHair);
		ctx.lineTo(px, botHair);
		ctx.stroke();
		const haloR = 10 + cursorBreath * 4;
		const haloGrad = ctx.createRadialGradient(px, py, .5, px, py, haloR);
		haloGrad.addColorStop(0, `rgba(${palette.accentRgb}, ${(.52 * cursorAlpha).toFixed(3)})`);
		haloGrad.addColorStop(.5, `rgba(${palette.accentRgb}, ${(.18 * cursorAlpha).toFixed(3)})`);
		haloGrad.addColorStop(1, `rgba(${palette.accentRgb}, 0)`);
		ctx.fillStyle = haloGrad;
		ctx.beginPath();
		ctx.arc(px, py, haloR, 0, Math.PI * 2);
		ctx.fill();
		ctx.globalAlpha = cursorAlpha;
		ctx.fillStyle = palette.accent;
		ctx.beginPath();
		ctx.arc(px, py, 2.7, 0, Math.PI * 2);
		ctx.fill();
		ctx.strokeStyle = palette.bg;
		ctx.lineWidth = 1;
		ctx.stroke();
		ctx.fillStyle = palette.penCore;
		ctx.beginPath();
		ctx.arc(px, py, 1.15, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
	const currentIdx = params.showLiveBeacon === false ? -1 : days.findIndex((d) => d.isCurrent);
	if (currentIdx >= 0) {
		const currentRow = days[currentIdx];
		const clampedSlot = Math.max(0, Math.min(currentRow.slotCount - 1, nowSlot));
		const bx = slotToX(clampedSlot, layout, currentRow.slotCount);
		const bAmp = normalizeAmplitude(currentRow.profile[clampedSlot], ceiling, scale);
		const by = layout.topY + currentIdx * layout.rowStep - bAmp * layout.peakHeight;
		if (livePulse > .01) {
			ctx.save();
			const ringR = 3.5 + (1 - livePulse) * 18;
			ctx.strokeStyle = palette.accent;
			ctx.globalAlpha = Math.max(0, livePulse * .85);
			ctx.lineWidth = 1.4;
			ctx.beginPath();
			ctx.arc(bx, by, ringR, 0, Math.PI * 2);
			ctx.stroke();
			ctx.restore();
		}
		ctx.save();
		ctx.fillStyle = palette.accent;
		ctx.beginPath();
		ctx.arc(bx, by, 2.4, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
	ctx.save();
	ctx.textBaseline = "top";
	const axisY = layout.bottomY + 14;
	const measureLabelW = (text) => {
		const measured = typeof ctx.measureText === "function" ? ctx.measureText(text)?.width : 0;
		return measured && Number.isFinite(measured) && measured > 0 ? measured : text.length * labelFontSize * .62;
	};
	let focusSpan = null;
	if (focusedAxisReadout) {
		ctx.font = `600 ${labelFontSize}px ${monoFont}`;
		const halfW = measureLabelW(focusedAxisReadout.label) / 2;
		const minX = layout.dataLeft + halfW;
		const maxX = Math.max(minX, layout.dataRight - halfW);
		const labelX = Math.max(minX, Math.min(maxX, focusedAxisReadout.x));
		focusSpan = {
			left: labelX - halfW - 8,
			right: labelX + halfW + 8,
			labelX
		};
	}
	ctx.font = `400 ${labelFontSize}px ${monoFont}`;
	ctx.fillStyle = palette.inkMuted;
	for (const tick of axisSpec.ticks) {
		const tx = slotToX(tick.slot, layout, slotCount);
		if (focusSpan) {
			const tw = measureLabelW(tick.label);
			const tLeft = tick.align === "left" ? tx : tick.align === "right" ? tx - tw : tx - tw / 2;
			if (tLeft + tw >= focusSpan.left && tLeft <= focusSpan.right) continue;
		}
		ctx.textAlign = tick.align;
		ctx.fillText(tick.label, tx, axisY);
	}
	if (focusedAxisReadout && focusSpan) {
		ctx.strokeStyle = palette.accent;
		ctx.lineWidth = 1.1;
		ctx.beginPath();
		ctx.moveTo(focusedAxisReadout.x, layout.bottomY + 9);
		ctx.lineTo(focusedAxisReadout.x, layout.bottomY + 12.5);
		ctx.stroke();
		ctx.font = `600 ${labelFontSize}px ${monoFont}`;
		ctx.fillStyle = palette.accent;
		ctx.textAlign = "center";
		ctx.fillText(focusedAxisReadout.label, focusSpan.labelX, axisY);
	}
	ctx.restore();
	ctx.restore();
	return layout;
}
var POSTER_LOGICAL_HEIGHT = 1200;
var POSTER_PIXEL_WIDTH = 1800;
var POSTER_FIELD_TOP = 186;
var POSTER_BOTTOM_TO_RULE = 104.5;
var POSTER_FOOTER_BAND_H = 105.5;
/** 300 DPI expressed in pixels per meter for the PNG `pHYs` chunk. */
var PNG_PPM_300_DPI = 11811;
/** Compute flush Swiss-grid plot geometry and adaptive poster height (540..1200 logical px). */
function computePosterPlotLayout(days, ceiling, scale, relief) {
	const frameRight = 828;
	const plotLeft = 136;
	const plotRight = frameRight;
	const plotW = 692;
	const dataLeft = 162;
	const dataRight = 802;
	const maxUsableH = 804;
	const count = Math.max(1, days.length);
	const maxRowStep = Math.max(10, Math.min(14, plotW * .0205));
	const maxPeakCap = Math.min(182, maxUsableH * .25);
	let topHeadroom = Math.min(maxPeakCap * .55, 76);
	let rowStep = maxRowStep;
	let peakHeight = Math.min(maxPeakCap, Math.max(20, rowStep * relief));
	const passes = days.length > 0 ? 2 : 1;
	for (let p = 0; p < passes; p++) {
		const rawStep = count > 1 ? (maxUsableH - topHeadroom) / (count - 1) : maxRowStep;
		rowStep = Math.max(3.6, Math.min(maxRowStep, rawStep));
		peakHeight = Math.min(maxPeakCap, Math.max(20, rowStep * relief));
		if (days.length > 0) {
			const checkRows = Math.min(10, days.length);
			let maxProtrusion = 0;
			for (let i = 0; i < checkRows; i++) {
				const r = days[i];
				if (r.isPending || r.peakCount <= 0) continue;
				const aboveRow0 = normalizeAmplitude(r.peakCount, ceiling, scale) * peakHeight - i * rowStep;
				if (aboveRow0 > maxProtrusion) maxProtrusion = aboveRow0;
			}
			topHeadroom = Math.min(peakHeight, Math.max(8, maxProtrusion + 10));
		} else topHeadroom = Math.min(peakHeight, Math.max(8, topHeadroom));
	}
	const stackH = count > 1 ? (count - 1) * rowStep : 0;
	const visualH = stackH + topHeadroom;
	const rawPosterH = count > 1 && (maxUsableH - topHeadroom) / (count - 1) <= maxRowStep ? POSTER_LOGICAL_HEIGHT : POSTER_FIELD_TOP + visualH + POSTER_BOTTOM_TO_RULE + POSTER_FOOTER_BAND_H;
	const posterHeight = Math.round(Math.max(590, Math.min(POSTER_LOGICAL_HEIGHT, rawPosterH)) / 2) * 2;
	const actualUsableH = Math.max(60, posterHeight - POSTER_FOOTER_BAND_H - POSTER_BOTTOM_TO_RULE - POSTER_FIELD_TOP);
	const slack = Math.max(0, actualUsableH - visualH);
	const topY = POSTER_FIELD_TOP + topHeadroom + slack * .48;
	return {
		width: 900,
		height: posterHeight,
		compact: false,
		plotLeft,
		plotRight,
		dataLeft,
		dataRight,
		topY,
		bottomY: topY + stackH,
		rowStep,
		peakHeight,
		labelRightX: 124,
		dayCount: count
	};
}
function appendRoundedRectSubpath(ctx, x, y, w, h, r) {
	const rr = Math.min(r, w * .5, h * .5);
	ctx.moveTo(x + rr, y);
	ctx.lineTo(x + w - rr, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
	ctx.lineTo(x + w, y + h - rr);
	ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
	ctx.lineTo(x + rr, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
	ctx.lineTo(x, y + rr);
	ctx.quadraticCurveTo(x, y, x + rr, y);
	ctx.closePath();
}
/** Single-pass evenodd silhouette of the Buzz bee (466×309 viewBox) for the poster colophon. */
function drawPosterBuzzBee(ctx, x, centerY, widthPx, fill) {
	const scale = widthPx / 466;
	const wingJoinA = Math.acos(36.3 / 91.7);
	ctx.save();
	ctx.translate(x + widthPx / 2, centerY);
	ctx.scale(scale, scale);
	ctx.translate(-233, -154.5);
	ctx.fillStyle = fill;
	ctx.beginPath();
	ctx.moveTo(162, 0);
	ctx.lineTo(304, 0);
	ctx.quadraticCurveTo(338, 0, 338, 34);
	ctx.arc(374.3, 154.5, 91.7, Math.PI + wingJoinA, Math.PI - wingJoinA, false);
	ctx.lineTo(338, 275);
	ctx.quadraticCurveTo(338, 309, 304, 309);
	ctx.lineTo(162, 309);
	ctx.quadraticCurveTo(128, 309, 128, 275);
	ctx.arc(91.7, 154.5, 91.7, wingJoinA, Math.PI * 2 - wingJoinA, false);
	ctx.lineTo(128, 34);
	ctx.quadraticCurveTo(128, 0, 162, 0);
	ctx.closePath();
	ctx.moveTo(220.3, 84.4);
	ctx.arc(193.3, 84.4, 27, 0, Math.PI * 2);
	ctx.closePath();
	ctx.moveTo(303, 84.4);
	ctx.arc(276, 84.4, 27, 0, Math.PI * 2);
	ctx.closePath();
	appendRoundedRectSubpath(ctx, 166.3, 157.2, 136.9, 38.3, 5);
	appendRoundedRectSubpath(ctx, 166.9, 235.1, 136.2, 37.6, 5);
	ctx.fill("evenodd");
	ctx.restore();
}
/** Draw tracked uppercase text cleanly across all Canvas 2D runtimes (no letterSpacing dependency). */
function drawTrackedText(ctx, text, x, y, trackingPx) {
	let cursor = x;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		ctx.fillText(ch, cursor, y);
		const m = typeof ctx.measureText === "function" ? ctx.measureText(ch)?.width : 0;
		cursor += (m && Number.isFinite(m) && m > 0 ? m : 12) + trackingPx;
	}
}
function formatRelayHost$1(relayUrl) {
	if (!relayUrl) return null;
	try {
		return new URL(relayUrl).host;
	} catch {
		return relayUrl.replace(/^wss?:\/\//i, "").split("/")[0]?.trim() || null;
	}
}
function formatCalendarShortDate(sec) {
	return (/* @__PURE__ */ new Date(sec * 1e3)).toLocaleDateString(void 0, {
		month: "short",
		day: "numeric"
	});
}
function formatPosterDateRange(days, fallback, nowSec) {
	if (days.length === 0) return fallback.toUpperCase();
	const minStart = days.reduce((m, d) => Math.min(m, d.start), days[0].start);
	const rawMaxEnd = days.reduce((m, d) => {
		const lastDayStart = d.dayStarts[d.dayStarts.length - 1] ?? d.start;
		return Math.max(m, lastDayStart);
	}, days[0].start);
	const maxEnd = Math.max(minStart, Math.min(rawMaxEnd, nowSec));
	const d0 = /* @__PURE__ */ new Date(minStart * 1e3);
	const d1 = /* @__PURE__ */ new Date(maxEnd * 1e3);
	const fmt = (d, withYear) => d.toLocaleDateString(void 0, {
		month: "short",
		day: "numeric",
		...withYear ? { year: "numeric" } : {}
	}).toUpperCase();
	if (d0.getFullYear() === d1.getFullYear() && d0.getMonth() === d1.getMonth() && d0.getDate() === d1.getDate()) return fmt(d1, true);
	return `${fmt(d0, d0.getFullYear() !== d1.getFullYear())} – ${fmt(d1, true)}`;
}
var SCALE_LABELS = {
	linear: "LINEAR SCALE",
	peak: "PEAK SCALE",
	log: "LOG SCALE",
	sqrt: "SQRT SCALE"
};
/** Build a clean, descriptive download filename for the exported poster PNG. */
function buildPosterFilename(params) {
	const d = /* @__PURE__ */ new Date((params.nowSec ?? Math.floor(Date.now() / 1e3)) * 1e3);
	const yyyy = d.getFullYear();
	const mm = String(d.getMonth() + 1).padStart(2, "0");
	const dd = String(d.getDate()).padStart(2, "0");
	const win = params.windowLabel.toLowerCase().replace(/[^a-z0-9]+/g, "");
	const reliefTag = `${Number(params.relief).toFixed(1)}x`;
	const sortTag = params.order === "oldest-front" ? "oldest" : "newest";
	const parts = [
		"buzz-pulse",
		params.grain,
		win || "all"
	];
	if (params.redact) parts.push("public");
	if (params.light) parts.push("light");
	parts.push(`${yyyy}-${mm}-${dd}`, params.scale, reliefTag, sortTag);
	return `${parts.join("-")}.png`;
}
/** Render the archival Pulse poster onto `ctx` (adaptive height at 900 logical width, dpr=2). */
function renderPulsePosterCanvas(ctx, params) {
	const { days, summary, grain, scale, relief, light, redact, nowSlot, relayUrl } = params;
	const nowSec = params.nowSec ?? Math.floor(Date.now() / 1e3);
	const palette = light ? LIGHT_PALETTE : DARK_PALETTE;
	const ruleInk = light ? "rgba(20, 20, 22, 0.16)" : "rgba(244, 244, 248, 0.16)";
	const sansFont = "-apple-system, BlinkMacSystemFont, \"Inter\", \"Helvetica Neue\", Arial, sans-serif";
	const monoFont = "ui-monospace, \"SF Mono\", Menlo, monospace";
	const frameLeft = 72;
	const frameRight = 828;
	const posterDays = days.map((row) => row.isCurrent ? {
		...row,
		isCurrent: false,
		labelShort: formatCalendarShortDate(row.start)
	} : row);
	const posterLayout = computePosterPlotLayout(posterDays, summary.ceiling, scale, relief);
	const posterHeight = posterLayout.height;
	ctx.save();
	ctx.setTransform(2, 0, 0, 2, 0, 0);
	ctx.fillStyle = palette.bg;
	ctx.fillRect(0, 0, 900, posterHeight);
	ctx.textBaseline = "alphabetic";
	ctx.textAlign = "left";
	ctx.font = `700 22px ${sansFont}`;
	ctx.fillStyle = palette.todayInk;
	drawTrackedText(ctx, "PULSE", frameLeft, 76, 6);
	const dateRange = formatPosterDateRange(days, summary.dateRangeLabel, nowSec);
	ctx.textAlign = "right";
	ctx.font = `500 11px ${monoFont}`;
	ctx.fillStyle = palette.inkMuted;
	ctx.fillText(dateRange, frameRight, 75);
	const unitWord = grain === "week" ? days.length === 1 ? "WEEK" : "WEEKS" : days.length === 1 ? "DAY" : "DAYS";
	const grainLine = `BUZZ COMMUNITY RELAY MESSAGES · ${days.length} ${unitWord} · 5-MIN INTERVALS`;
	const specLine = SCALE_LABELS[scale];
	ctx.font = `400 10px ${monoFont}`;
	ctx.fillStyle = palette.inkFaint;
	ctx.textAlign = "left";
	ctx.fillText(grainLine, frameLeft, 98);
	ctx.textAlign = "right";
	ctx.fillText(specLine, frameRight, 98);
	ctx.strokeStyle = ruleInk;
	ctx.lineWidth = .75;
	ctx.beginPath();
	ctx.moveTo(frameLeft, 112.5);
	ctx.lineTo(frameRight, 112.5);
	ctx.stroke();
	ctx.restore();
	renderPulsarCanvas({
		ctx,
		width: 900,
		height: posterHeight,
		dpr: 2,
		days: posterDays,
		ceiling: summary.ceiling,
		grain,
		scale,
		relief,
		light,
		compact: false,
		focusIndex: null,
		focusSlot: null,
		nowSlot,
		livePulse: 0,
		skipBackground: true,
		showLiveBeacon: false,
		layoutOverride: posterLayout
	});
	ctx.save();
	ctx.setTransform(2, 0, 0, 2, 0, 0);
	const footerRuleY = posterHeight - POSTER_FOOTER_BAND_H;
	ctx.strokeStyle = ruleInk;
	ctx.lineWidth = .75;
	ctx.beginPath();
	ctx.moveTo(frameLeft, footerRuleY);
	ctx.lineTo(frameRight, footerRuleY);
	ctx.stroke();
	const footerCenterY = footerRuleY + 29.5;
	drawPosterBuzzBee(ctx, frameLeft, footerCenterY, 18, palette.inkMuted);
	const relayHost = redact ? null : formatRelayHost$1(relayUrl);
	if (!redact && relayHost) {
		ctx.textBaseline = "middle";
		ctx.textAlign = "left";
		ctx.font = `500 10px ${monoFont}`;
		ctx.fillStyle = palette.inkMuted;
		ctx.fillText(relayHost.toUpperCase(), 98, footerCenterY + .5);
	}
	const metricsParts = [];
	if (summary.totalMessages > 0) metricsParts.push(`${summary.totalMessages.toLocaleString()} MESSAGES`);
	if (summary.peakSlotValue > 0) metricsParts.push(`PEAK ${Math.round(summary.peakSlotValue).toLocaleString()} PER 5 MIN`);
	if (metricsParts.length > 0) {
		ctx.textBaseline = "middle";
		ctx.textAlign = "right";
		ctx.font = `400 10px ${monoFont}`;
		ctx.fillStyle = palette.inkFaint;
		ctx.fillText(metricsParts.join(" · "), frameRight, footerCenterY + .5);
	}
	ctx.restore();
	return posterLayout;
}
var CRC32_TABLE = (() => {
	const table = /* @__PURE__ */ new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ c >>> 1 : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();
function crc32(bytes) {
	let c = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 255] ^ c >>> 8;
	return (c ^ 0xffffffff) >>> 0;
}
function makePngChunk(type, data) {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length, false);
	out[4] = type.charCodeAt(0);
	out[5] = type.charCodeAt(1);
	out[6] = type.charCodeAt(2);
	out[7] = type.charCodeAt(3);
	out.set(data, 8);
	const crc = crc32(out.subarray(4, 8 + data.length));
	view.setUint32(8 + data.length, crc, false);
	return out;
}
async function zlibDeflate(input) {
	if (typeof CompressionStream !== "function") return null;
	try {
		const cs = new CompressionStream("deflate");
		let out;
		if (typeof Response === "function" && typeof Blob === "function") {
			const copy = new Uint8Array(input.byteLength);
			copy.set(input);
			const blob = new Blob([copy]);
			if (typeof blob.stream === "function") {
				const ab = await new Response(blob.stream().pipeThrough(cs)).arrayBuffer();
				out = new Uint8Array(ab);
				return out.length >= 6 && (out[0] & 15) === 8 ? out : null;
			}
		}
		const writer = cs.writable.getWriter();
		const reader = cs.readable.getReader();
		const CHUNK = 65536;
		const writePromise = (async () => {
			for (let off = 0; off < input.byteLength; off += CHUNK) {
				const end = Math.min(input.byteLength, off + CHUNK);
				const slice = new Uint8Array(end - off);
				slice.set(input.subarray(off, end));
				await writer.write(slice);
			}
			await writer.close();
		})();
		const chunks = [];
		let total = 0;
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			if (value) {
				chunks.push(value);
				total += value.byteLength;
			}
		}
		await writePromise;
		out = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			out.set(chunk, offset);
			offset += chunk.byteLength;
		}
		if (out.length < 6 || (out[0] & 15) !== 8) return null;
		return out;
	} catch {
		return null;
	}
}
/**
* Encode an opaque RGBA pixel buffer into an optimized 8-bit indexed PNG (color type 3)
* with 300 DPI `pHYs` metadata and adaptive per-scanline filtering (None / Sub / Up).
* Monochrome anti-aliased posters typically have <= 256 distinct colors, yielding a
* 100% lossless file at ~20–35% the size of a standard 32-bit RGBA canvas PNG.
*/
async function encodeOptimizedIndexedPng(rgba, width, height) {
	const pixelCount = width * height;
	if (pixelCount <= 0 || rgba.length < pixelCount * 4) return null;
	const freq = /* @__PURE__ */ new Map();
	for (let i = 0; i < pixelCount; i++) {
		const off = i * 4;
		const key = rgba[off] << 16 | rgba[off + 1] << 8 | rgba[off + 2];
		freq.set(key, (freq.get(key) ?? 0) + 1);
	}
	const sorted = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]);
	const palette = [];
	const colorToIndex = /* @__PURE__ */ new Map();
	if (sorted.length <= 256) for (let i = 0; i < sorted.length; i++) {
		palette.push(sorted[i][0]);
		colorToIndex.set(sorted[i][0], i);
	}
	else {
		const exactLimit = 192;
		for (let i = 0; i < exactLimit; i++) {
			palette.push(sorted[i][0]);
			colorToIndex.set(sorted[i][0], i);
		}
		const buckets = /* @__PURE__ */ new Map();
		for (let i = exactLimit; i < sorted.length; i++) {
			const [rgb, weight] = sorted[i];
			const r = rgb >>> 16 & 255;
			const g = rgb >>> 8 & 255;
			const b = rgb & 255;
			const bKey = r >>> 3 << 10 | g >>> 3 << 5 | b >>> 3;
			const acc = buckets.get(bKey);
			if (acc) {
				acc.rSum += r * weight;
				acc.gSum += g * weight;
				acc.bSum += b * weight;
				acc.weight += weight;
			} else buckets.set(bKey, {
				rSum: r * weight,
				gSum: g * weight,
				bSum: b * weight,
				weight
			});
		}
		const bucketCentroids = Array.from(buckets.values()).sort((a, b) => b.weight - a.weight).slice(0, 256 - palette.length);
		for (const c of bucketCentroids) {
			const rgb = Math.round(c.rSum / c.weight) << 16 | Math.round(c.gSum / c.weight) << 8 | Math.round(c.bSum / c.weight);
			if (!colorToIndex.has(rgb)) {
				colorToIndex.set(rgb, palette.length);
				palette.push(rgb);
			}
		}
		const palR = new Int32Array(palette.length);
		const palG = new Int32Array(palette.length);
		const palB = new Int32Array(palette.length);
		for (let i = 0; i < palette.length; i++) {
			palR[i] = palette[i] >>> 16 & 255;
			palG[i] = palette[i] >>> 8 & 255;
			palB[i] = palette[i] & 255;
		}
		for (let i = exactLimit; i < sorted.length; i++) {
			const rgb = sorted[i][0];
			if (colorToIndex.has(rgb)) continue;
			const r = rgb >>> 16 & 255;
			const g = rgb >>> 8 & 255;
			const b = rgb & 255;
			let bestIdx = 0;
			let bestDist = Number.MAX_SAFE_INTEGER;
			for (let p = 0; p < palette.length; p++) {
				const dr = r - palR[p];
				const dg = g - palG[p];
				const db = b - palB[p];
				const d = dr * dr + dg * dg + db * db;
				if (d < bestDist) {
					bestDist = d;
					bestIdx = p;
				}
			}
			colorToIndex.set(rgb, bestIdx);
		}
	}
	const stride = width + 1;
	const filtered = new Uint8Array(height * stride);
	const prevRow = new Uint8Array(width);
	const currRow = new Uint8Array(width);
	const subBuf = new Uint8Array(width);
	const upBuf = new Uint8Array(width);
	for (let y = 0; y < height; y++) {
		const rowBase = y * width;
		let costNone = 0;
		let costSub = 0;
		let costUp = 0;
		for (let x = 0; x < width; x++) {
			const off = (rowBase + x) * 4;
			const key = rgba[off] << 16 | rgba[off + 1] << 8 | rgba[off + 2];
			const v = colorToIndex.get(key) ?? 0;
			currRow[x] = v;
			const s = v - (x > 0 ? currRow[x - 1] : 0) & 255;
			const u = v - prevRow[x] & 255;
			subBuf[x] = s;
			upBuf[x] = u;
			costNone += v < 128 ? v : 256 - v;
			costSub += s < 128 ? s : 256 - s;
			costUp += u < 128 ? u : 256 - u;
		}
		const outOff = y * stride;
		if (costUp <= costSub && costUp <= costNone) {
			filtered[outOff] = 2;
			filtered.set(upBuf, outOff + 1);
		} else if (costSub <= costNone) {
			filtered[outOff] = 1;
			filtered.set(subBuf, outOff + 1);
		} else {
			filtered[outOff] = 0;
			filtered.set(currRow, outOff + 1);
		}
		prevRow.set(currRow);
	}
	const idatPayload = await zlibDeflate(filtered);
	if (!idatPayload) return null;
	const sig = new Uint8Array([
		137,
		80,
		78,
		71,
		13,
		10,
		26,
		10
	]);
	const ihdr = /* @__PURE__ */ new Uint8Array(13);
	const ihdrView = new DataView(ihdr.buffer);
	ihdrView.setUint32(0, width, false);
	ihdrView.setUint32(4, height, false);
	ihdr[8] = 8;
	ihdr[9] = 3;
	ihdr[10] = 0;
	ihdr[11] = 0;
	ihdr[12] = 0;
	const phys = /* @__PURE__ */ new Uint8Array(9);
	const physView = new DataView(phys.buffer);
	physView.setUint32(0, PNG_PPM_300_DPI, false);
	physView.setUint32(4, PNG_PPM_300_DPI, false);
	phys[8] = 1;
	const plte = new Uint8Array(palette.length * 3);
	for (let i = 0; i < palette.length; i++) {
		const rgb = palette[i];
		plte[i * 3] = rgb >>> 16 & 255;
		plte[i * 3 + 1] = rgb >>> 8 & 255;
		plte[i * 3 + 2] = rgb & 255;
	}
	const chunks = [
		sig,
		makePngChunk("IHDR", ihdr),
		makePngChunk("pHYs", phys),
		makePngChunk("PLTE", plte),
		makePngChunk("IDAT", idatPayload),
		makePngChunk("IEND", /* @__PURE__ */ new Uint8Array(0))
	];
	let totalLen = 0;
	for (const c of chunks) totalLen += c.length;
	const png = new Uint8Array(totalLen);
	let pos = 0;
	for (const c of chunks) {
		png.set(c, pos);
		pos += c.length;
	}
	return png;
}
function canvasToNativePngBlob(canvas) {
	return new Promise((resolve) => {
		if (typeof canvas.toBlob === "function") try {
			canvas.toBlob((blob) => resolve(blob), "image/png");
			return;
		} catch {}
		if (typeof canvas.toDataURL === "function") try {
			const dataUrl = canvas.toDataURL("image/png");
			const comma = dataUrl.indexOf(",");
			if (comma > 0) {
				const bin = atob(dataUrl.slice(comma + 1));
				const bytes = new Uint8Array(bin.length);
				for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
				resolve(new Blob([bytes], { type: "image/png" }));
				return;
			}
		} catch {}
		resolve(null);
	});
}
/**
* Render the current Pulse view into an offscreen 1800px-wide adaptive-height poster canvas and return
* the smallest valid PNG blob (preferring our indexed 300-DPI PNG-8 encoder over 32-bit RGBA).
*/
async function exportPulsePoster(params) {
	const preLayout = computePosterPlotLayout(params.days, params.summary.ceiling, params.scale, params.relief);
	const pixelWidth = POSTER_PIXEL_WIDTH;
	const pixelHeight = Math.round(preLayout.height * 2);
	const canvas = document.createElement("canvas");
	canvas.width = pixelWidth;
	canvas.height = pixelHeight;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Could not initialize 2D canvas for poster export.");
	renderPulsePosterCanvas(ctx, params);
	let indexedBlob = null;
	if (typeof ctx.getImageData === "function") try {
		const indexedBytes = await encodeOptimizedIndexedPng(ctx.getImageData(0, 0, pixelWidth, pixelHeight).data, pixelWidth, pixelHeight);
		if (indexedBytes && indexedBytes.byteLength > 0) {
			const exactBuf = indexedBytes.buffer.slice(indexedBytes.byteOffset, indexedBytes.byteOffset + indexedBytes.byteLength);
			indexedBlob = new Blob([exactBuf], { type: "image/png" });
		}
	} catch {
		indexedBlob = null;
	}
	const nativeBlob = await canvasToNativePngBlob(canvas);
	let blob = null;
	let optimized = false;
	if (indexedBlob && nativeBlob) {
		if (indexedBlob.size <= nativeBlob.size) {
			blob = indexedBlob;
			optimized = true;
		} else {
			blob = nativeBlob;
			optimized = false;
		}
	} else if (indexedBlob) {
		blob = indexedBlob;
		optimized = true;
	} else if (nativeBlob) {
		blob = nativeBlob;
		optimized = false;
	}
	if (!blob) throw new Error("Could not encode PNG poster.");
	const filename = buildPosterFilename({
		grain: params.grain,
		windowLabel: params.windowLabel,
		scale: params.scale,
		relief: params.relief,
		order: params.order,
		redact: params.redact,
		light: params.light,
		nowSec: params.nowSec
	});
	return {
		blob,
		filename,
		width: pixelWidth,
		height: pixelHeight,
		bytes: blob.size,
		optimized
	};
}
/** Trigger a local file download for a generated raster poster blob. */
function triggerBlobDownload(blob, filename) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.rel = "noopener";
	a.style.display = "none";
	document.body.appendChild(a);
	a.click();
	a.remove();
	window.setTimeout(() => {
		try {
			URL.revokeObjectURL(url);
		} catch {}
	}, 15e3);
}
/** Format byte size compactly for button confirmation feedback (e.g. "96 KB"). */
function formatExportBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1048576) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / 1048576).toFixed(1)} MB`;
}
// src/art-pulsar.tsx
var GRAIN_OPTIONS = [{
	id: "week",
	label: "Week",
	title: "One line per calendar week (Sun → Sat, 5m buckets) (w)"
}, {
	id: "day",
	label: "Day",
	title: "One line per day (00:00 → 24:00, 5m buckets) (w)"
}];
var WEEK_WINDOW_OPTIONS = [
	{
		id: 8,
		label: "8w",
		title: "Last 8 weeks"
	},
	{
		id: 16,
		label: "16w",
		title: "Last 16 weeks"
	},
	{
		id: 0,
		label: "All",
		title: "All observed relay weeks"
	}
];
var DAY_WINDOW_OPTIONS = [
	{
		id: 30,
		label: "30d",
		title: "Last 30 days"
	},
	{
		id: 60,
		label: "60d",
		title: "Last 60 days"
	},
	{
		id: 80,
		label: "80d",
		title: "Last 80 days (classic CP 1919 count)"
	},
	{
		id: 0,
		label: "All",
		title: "All observed relay days"
	}
];
var SCALE_OPTIONS = [
	{
		id: "linear",
		label: "Linear",
		title: "Linear amplitude (sharp natural peaks)"
	},
	{
		id: "peak",
		label: "Peak",
		title: "Exaggerated peaks (suppresses low background noise)"
	},
	{
		id: "sqrt",
		label: "Sqrt",
		title: "Square-root amplitude (balanced lift)"
	},
	{
		id: "log",
		label: "Log",
		title: "Logarithmic amplitude (reveals quiet periods)"
	}
];
function createEmptyTodayRow(dayStart) {
	return {
		start: dayStart,
		human: /* @__PURE__ */ new Uint16Array(96),
		agent: /* @__PURE__ */ new Uint16Array(96),
		human5m: /* @__PURE__ */ new Uint16Array(288),
		agent5m: /* @__PURE__ */ new Uint16Array(288),
		total: 0,
		humans: [],
		agents: []
	};
}
function hashAuthor(pubkey) {
	let h = 0x811c9dc5;
	for (let i = 0; i < pubkey.length; i++) h = Math.imul(h ^ pubkey.charCodeAt(i), 16777619);
	return h >>> 0;
}
function PulsarVignette({ observer, compact = false, onControls }) {
	const wrapRef = React.useRef(null);
	const mainRef = React.useRef(null);
	const canvasRef = React.useRef(null);
	const layoutRef = React.useRef(null);
	const [historyDays, setHistoryDays] = React.useState(() => dayHistory.list());
	const [progress, setProgress] = React.useState(() => ({ ...dayHistory.progress }));
	const [todayRow, setTodayRow] = React.useState(null);
	const [todayLoading, setTodayLoading] = React.useState(false);
	const [grain, setGrain] = React.useState("week");
	const [windowCount, setWindowCount] = React.useState(0);
	const [scale, setScale] = React.useState("linear");
	const [relief, setRelief] = React.useState(7);
	const [order, setOrder] = React.useState("newest-front");
	const [redact, setRedact] = React.useState(() => artPref.get("pulse-redact", "0") === "1");
	const toggleRedact = React.useCallback(() => {
		setRedact((cur) => {
			const next = !cur;
			artPref.set("pulse-redact", next ? "1" : "0");
			return next;
		});
	}, []);
	const [hoverIdx, setHoverIdx] = React.useState(null);
	const [hoverSlot, setHoverSlot] = React.useState(null);
	const [pinnedIdx, setPinnedIdx] = React.useState(null);
	const [pinnedSlot, setPinnedSlot] = React.useState(null);
	const [stageWidth, setStageWidth] = React.useState(() => compact ? 420 : 1120);
	const [size, setSize] = React.useState({
		w: 800,
		h: 600
	});
	const [isLight, setIsLight] = React.useState(() => isHostLightTheme());
	const [nowSlot, setNowSlot] = React.useState(() => {
		return currentSlotForGrain(Math.floor(Date.now() / 1e3), "week");
	});
	const unclickSuppressIdxRef = React.useRef(null);
	const prefersReduced = typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
	const pulseRef = React.useRef(0);
	const animRafRef = React.useRef(0);
	const reducedMotionRef = React.useRef(prefersReduced);
	const todayStartSecRef = React.useRef(midnight(Math.floor(Date.now() / 1e3)));
	const grainRef = React.useRef(grain);
	grainRef.current = grain;
	const cursorSecRef = React.useRef(null);
	const cursorVelRef = React.useRef(0);
	const cursorAlphaRef = React.useRef(0);
	const cursorBreathRef = React.useRef(0);
	const frontierSecRef = React.useRef(progress.frontierSec ?? null);
	const progressPhaseRef = React.useRef(progress.phase);
	const earliestStartRef = React.useRef(progress.first);
	const displayCeilingRef = React.useRef(0);
	const targetCeilingRef = React.useRef(1);
	const todayAccRef = React.useRef(null);
	const selectGrain = React.useCallback((next) => {
		setGrain((cur) => {
			if (cur === next) return cur;
			setWindowCount(next === "week" ? 0 : 80);
			setPinnedIdx(null);
			setPinnedSlot(null);
			setHoverIdx(null);
			setHoverSlot(null);
			unclickSuppressIdxRef.current = null;
			setNowSlot(currentSlotForGrain(Math.floor(Date.now() / 1e3), next));
			return next;
		});
	}, []);
	const snapshotToday = React.useCallback(() => {
		const acc = todayAccRef.current;
		if (!acc) return;
		setTodayRow({
			start: acc.start,
			human: new Uint16Array(acc.human),
			agent: new Uint16Array(acc.agent),
			human5m: new Uint16Array(acc.human5m),
			agent5m: new Uint16Array(acc.agent5m),
			total: acc.total,
			humans: [...acc.humanSet],
			agents: [...acc.agentSet]
		});
	}, []);
	const ensureTodayBucket = React.useCallback((nowSec) => {
		const start = midnight(nowSec);
		todayStartSecRef.current = start;
		const end = midnight(start + 86400 + 7200);
		if (!todayAccRef.current || todayAccRef.current.start !== start) todayAccRef.current = {
			start,
			end,
			human: /* @__PURE__ */ new Uint16Array(96),
			agent: /* @__PURE__ */ new Uint16Array(96),
			human5m: /* @__PURE__ */ new Uint16Array(288),
			agent5m: /* @__PURE__ */ new Uint16Array(288),
			humanSet: /* @__PURE__ */ new Set(),
			agentSet: /* @__PURE__ */ new Set(),
			seenIds: /* @__PURE__ */ new Set(),
			total: 0
		};
		return todayAccRef.current;
	}, []);
	const foldEventsIntoToday = React.useCallback((events) => {
		const nowSec = Math.floor(Date.now() / 1e3);
		const acc = ensureTodayBucket(nowSec);
		const span = Math.max(1, (acc.end - acc.start) / 96);
		const span5m = Math.max(1, (acc.end - acc.start) / 288);
		let added = 0;
		for (const e of events) {
			if (e.kind !== 9) continue;
			if (e.created_at < acc.start || e.created_at >= acc.end) continue;
			if (acc.seenIds.has(e.id)) continue;
			acc.seenIds.add(e.id);
			const slot = Math.min(95, Math.max(0, Math.floor((e.created_at - acc.start) / span)));
			const slot5m = Math.min(287, Math.max(0, Math.floor((e.created_at - acc.start) / span5m)));
			const isAgent = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
			const arr = isAgent ? acc.agent : acc.human;
			const arr5m = isAgent ? acc.agent5m : acc.human5m;
			arr[slot] = Math.min(65535, arr[slot] + 1);
			arr5m[slot5m] = Math.min(65535, arr5m[slot5m] + 1);
			(isAgent ? acc.agentSet : acc.humanSet).add(hashAuthor(e.pubkey));
			acc.total++;
			added++;
		}
		if (added > 0) {
			snapshotToday();
			return true;
		}
		return false;
	}, [ensureTodayBucket, snapshotToday]);
	React.useEffect(() => {
		const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
		reducedMotionRef.current = !!mq?.matches;
		const onChange = () => {
			reducedMotionRef.current = !!mq?.matches;
			if (reducedMotionRef.current) {
				cursorSecRef.current = null;
				cursorAlphaRef.current = 0;
			}
		};
		mq?.addEventListener?.("change", onChange);
		return () => mq?.removeEventListener?.("change", onChange);
	}, []);
	React.useEffect(() => {
		const el = wrapRef.current;
		setIsLight(isHostLightTheme(el));
		return subscribeHostTheme((nextLight) => setIsLight(nextLight), el);
	}, []);
	React.useEffect(() => {
		const sync = () => {
			setHistoryDays(dayHistory.list());
			setProgress({ ...dayHistory.progress });
		};
		sync();
		return dayHistory.subscribe(sync);
	}, []);
	React.useEffect(() => {
		const controller = new AbortController();
		const nowSec = Math.floor(Date.now() / 1e3);
		const todayStart = midnight(nowSec);
		ensureTodayBucket(nowSec);
		setTodayRow((prev) => prev ?? createEmptyTodayRow(todayStart));
		setTodayLoading(true);
		let active = true;
		const WINDOW_SEC = 7200;
		const WINDOW_MAX_EVENTS = 25e3;
		const windows = [];
		for (let end = Math.max(nowSec, todayStart + 60); end > todayStart; end -= WINDOW_SEC) windows.push({
			since: Math.max(todayStart, end - WINDOW_SEC),
			until: end
		});
		const waitUntilReady = async () => {
			const isReady = () => {
				const st = observer.getState();
				return st.firehose.status === "live" || st.relay.status === "live";
			};
			if (isReady()) return;
			await new Promise((resolve) => {
				let done = false;
				const finish = () => {
					if (done) return;
					done = true;
					clearTimeout(timer);
					off();
					controller.signal.removeEventListener("abort", finish);
					resolve();
				};
				const off = observer.subscribeState(() => {
					if (isReady()) finish();
				});
				const timer = window.setTimeout(finish, 12e3);
				controller.signal.addEventListener("abort", finish, { once: true });
			});
		};
		const fetchWindow = async (w) => {
			let subUntil = w.until;
			for (let subPage = 0; subPage < 4; subPage++) {
				if (!active || controller.signal.aborted) return;
				let events = null;
				for (let attempt = 0; attempt < 3 && !events; attempt++) {
					if (!active || controller.signal.aborted) return;
					if (attempt > 0) {
						await new Promise((resolve) => {
							const t = window.setTimeout(resolve, 700 * attempt);
							controller.signal.addEventListener("abort", () => {
								clearTimeout(t);
								resolve();
							}, { once: true });
						});
						if (!active || controller.signal.aborted) return;
					}
					try {
						events = await observer.queryEventsPaged({
							kinds: [9],
							since: w.since,
							until: subUntil
						}, {
							maxEvents: WINDOW_MAX_EVENTS,
							timeoutMs: 3e4,
							signal: controller.signal
						});
					} catch {}
				}
				if (!active || controller.signal.aborted || !events || events.length === 0) return;
				foldEventsIntoToday(events);
				if (events.length < WINDOW_MAX_EVENTS) return;
				let oldest = 1e400;
				for (const e of events) if (e.created_at < oldest) oldest = e.created_at;
				if (!Number.isFinite(oldest) || oldest <= w.since) return;
				subUntil = oldest === subUntil ? oldest - 1 : oldest;
			}
		};
		(async () => {
			try {
				await waitUntilReady();
				if (!active || controller.signal.aborted) return;
				let cursor = 0;
				const workerCount = Math.min(2, windows.length);
				await Promise.all(Array.from({ length: workerCount }, async () => {
					while (active && !controller.signal.aborted) {
						const idx = cursor++;
						if (idx >= windows.length) break;
						await fetchWindow(windows[idx]);
					}
				}));
			} finally {
				if (active) setTodayLoading(false);
			}
		})();
		return () => {
			active = false;
			controller.abort();
		};
	}, [
		observer,
		ensureTodayBucket,
		foldEventsIntoToday
	]);
	React.useEffect(() => {
		const updateNow = () => {
			const nowSec = Math.floor(Date.now() / 1e3);
			todayStartSecRef.current = midnight(nowSec);
			setNowSlot(currentSlotForGrain(nowSec, grain));
		};
		updateNow();
		const id = window.setInterval(updateNow, 3e4);
		return () => window.clearInterval(id);
	}, [grain]);
	React.useEffect(() => {
		const outer = wrapRef.current;
		const main = mainRef.current;
		if (!outer && !main) return;
		const update = () => {
			if (outer) {
				const oRect = outer.getBoundingClientRect();
				if (oRect.width > 0) setStageWidth((prev) => Math.abs(prev - oRect.width) > .5 ? oRect.width : prev);
			}
			if (main) {
				const mRect = main.getBoundingClientRect();
				if (mRect.width > 0 && mRect.height > 0) setSize((prev) => Math.abs(prev.w - mRect.width) > .5 || Math.abs(prev.h - mRect.height) > .5 ? {
					w: mRect.width,
					h: mRect.height
				} : prev);
			}
		};
		update();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(update);
		if (outer) ro.observe(outer);
		if (main) ro.observe(main);
		return () => ro.disconnect();
	}, []);
	const series = React.useMemo(() => buildPulsarSeries({
		historyDays,
		todayRow,
		earliestStartSec: progress.first,
		grain,
		windowCount,
		order
	}), [
		historyDays,
		todayRow,
		progress.first,
		grain,
		windowCount,
		order
	]);
	targetCeilingRef.current = series.summary.ceiling;
	if (displayCeilingRef.current <= 0 || reducedMotionRef.current) displayCeilingRef.current = series.summary.ceiling;
	frontierSecRef.current = progress.frontierSec ?? null;
	progressPhaseRef.current = progress.phase;
	earliestStartRef.current = progress.first;
	React.useEffect(() => {
		setPinnedIdx((cur) => cur !== null && cur >= series.days.length ? null : cur);
		setHoverIdx((cur) => cur !== null && cur >= series.days.length ? null : cur);
	}, [series.days.length]);
	const isPinned = pinnedIdx !== null && series.days[pinnedIdx] !== void 0;
	const pinnedRow = isPinned ? series.days[pinnedIdx] : null;
	const pinnedActiveSlot = pinnedRow ? pinnedSlot !== null ? pinnedSlot : pinnedRow.peakSlot : null;
	const canvasFocusIndex = isPinned ? pinnedIdx : hoverIdx;
	const canvasFocusSlot = isPinned ? pinnedActiveSlot : hoverIdx !== null && series.days[hoverIdx] ? hoverSlot !== null ? hoverSlot : series.days[hoverIdx].peakSlot : null;
	const canDockRail = stageWidth >= 640;
	const railWidth = stageWidth >= 900 ? 336 : 304;
	const loadedRowCount = React.useMemo(() => series.days.filter((d) => !d.isPending && d.total > 0).length, [series.days]);
	const drawFrame = React.useCallback(() => {
		const cv = canvasRef.current;
		if (!cv) return;
		const ctx = cv.getContext("2d");
		if (!ctx) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
		const pw = Math.max(1, Math.round(size.w * dpr));
		const ph = Math.max(1, Math.round(size.h * dpr));
		if (cv.width !== pw || cv.height !== ph) {
			cv.width = pw;
			cv.height = ph;
		}
		const effectiveCeiling = displayCeilingRef.current > 0 ? displayCeilingRef.current : series.summary.ceiling;
		const trailSpanSec = grain === "week" ? 32400 : 2.2 * 3600;
		layoutRef.current = renderPulsarCanvas({
			ctx,
			width: size.w,
			height: size.h,
			dpr,
			days: series.days,
			ceiling: effectiveCeiling,
			grain,
			scale,
			relief,
			light: isLight,
			compact,
			focusIndex: canvasFocusIndex,
			focusSlot: canvasFocusSlot,
			nowSlot,
			livePulse: pulseRef.current,
			cursorSec: cursorSecRef.current,
			cursorTrailSec: trailSpanSec,
			cursorAlpha: cursorAlphaRef.current,
			cursorBreath: cursorBreathRef.current,
			todayStartSec: todayStartSecRef.current
		});
	}, [
		size.w,
		size.h,
		series.days,
		series.summary.ceiling,
		grain,
		scale,
		relief,
		isLight,
		compact,
		canvasFocusIndex,
		canvasFocusSlot,
		nowSlot
	]);
	React.useEffect(() => {
		drawFrame();
	}, [drawFrame]);
	const drawFrameRef = React.useRef(drawFrame);
	drawFrameRef.current = drawFrame;
	const ensureAnimLoop = React.useCallback(() => {
		if (reducedMotionRef.current || animRafRef.current) return;
		let last = performance.now();
		const step = (ts) => {
			const dt = Math.min(.05, Math.max(.004, (ts - last) / 1e3));
			last = ts;
			let keepGoing = false;
			if (pulseRef.current > .01) {
				pulseRef.current = Math.max(0, pulseRef.current - dt * 1.65);
				if (pulseRef.current > .01) keepGoing = true;
				else pulseRef.current = 0;
			}
			const targetC = targetCeilingRef.current;
			if (displayCeilingRef.current <= 0) displayCeilingRef.current = targetC;
			else {
				const diff = targetC - displayCeilingRef.current;
				if (Math.abs(diff) > Math.max(.15, targetC * .003)) {
					displayCeilingRef.current += diff * Math.min(1, dt * 7.5);
					keepGoing = true;
				} else displayCeilingRef.current = targetC;
			}
			if (cursorSecRef.current !== null) {
				const trailSpanSec = grainRef.current === "week" ? 32400 : 2.2 * 3600;
				const phase = progressPhaseRef.current;
				const todayStart = todayStartSecRef.current;
				const earliest = earliestStartRef.current ?? todayStart - 86400;
				const frontier = frontierSecRef.current ?? todayStart;
				const targetSec = phase !== "loading" ? Math.min(frontier, earliest) - trailSpanSec : frontier;
				const gap = cursorSecRef.current - targetSec;
				const totalSpan = Math.max(86400, todayStart - earliest);
				let desiredVel = 0;
				if (gap > 1) {
					const minSpeed = grainRef.current === "week" ? 362880 : 129600;
					const maxSpeed = grainRef.current === "week" ? Math.max(2419200, totalSpan / 2) : Math.max(1728e3, totalSpan / 2.3);
					desiredVel = Math.min(maxSpeed, Math.max(minSpeed, gap * 2.6));
				}
				cursorVelRef.current += (desiredVel - cursorVelRef.current) * Math.min(1, dt * 11);
				if (gap > 0) {
					const stepSec = Math.max(0, cursorVelRef.current * dt);
					cursorSecRef.current = Math.max(targetSec, cursorSecRef.current - stepSec);
				}
				cursorBreathRef.current = .5 + .5 * Math.sin(ts * .0075);
				if (phase !== "loading" && cursorSecRef.current <= targetSec + 60) {
					cursorAlphaRef.current = Math.max(0, cursorAlphaRef.current - dt * 2.4);
					if (cursorAlphaRef.current <= .01) {
						cursorSecRef.current = null;
						cursorVelRef.current = 0;
						cursorAlphaRef.current = 0;
					} else keepGoing = true;
				} else {
					cursorAlphaRef.current = Math.min(1, cursorAlphaRef.current + dt * 5);
					keepGoing = true;
				}
			}
			drawFrameRef.current();
			if (keepGoing) animRafRef.current = requestAnimationFrame(step);
			else animRafRef.current = 0;
		};
		animRafRef.current = requestAnimationFrame(step);
	}, []);
	React.useEffect(() => {
		if (progress.phase === "idle" && historyDays.length === 0 || progress.probing) {
			cursorSecRef.current = null;
			cursorVelRef.current = 0;
			cursorAlphaRef.current = 0;
			if (historyDays.length === 0) displayCeilingRef.current = 0;
			return;
		}
		if (reducedMotionRef.current) {
			cursorSecRef.current = null;
			cursorAlphaRef.current = 0;
			return;
		}
		if (progress.phase === "loading" && !progress.probing && progress.daysWanted > 0) {
			if (cursorSecRef.current === null) {
				const yesterdayEdge = todayStartSecRef.current - 1;
				const startAnchor = progress.daysDone >= 2 && progress.frontierSec != null ? Math.min(yesterdayEdge, progress.frontierSec) : yesterdayEdge;
				cursorSecRef.current = startAnchor;
				cursorVelRef.current = 0;
				cursorAlphaRef.current = 1;
			}
			ensureAnimLoop();
		} else if (cursorSecRef.current !== null) ensureAnimLoop();
		else if (Math.abs(targetCeilingRef.current - displayCeilingRef.current) > .5) ensureAnimLoop();
	}, [
		progress.phase,
		progress.probing,
		progress.daysWanted,
		progress.daysDone,
		progress.frontierSec,
		historyDays.length,
		ensureAnimLoop
	]);
	const triggerLivePulse = React.useCallback(() => {
		if (reducedMotionRef.current) return;
		pulseRef.current = 1;
		ensureAnimLoop();
	}, [ensureAnimLoop]);
	React.useEffect(() => {
		return () => {
			if (animRafRef.current) {
				cancelAnimationFrame(animRafRef.current);
				animRafRef.current = 0;
			}
		};
	}, []);
	React.useEffect(() => {
		return observer.subscribeLive((events) => {
			if (foldEventsIntoToday(events)) {
				const nowSec = Math.floor(Date.now() / 1e3);
				setNowSlot(currentSlotForGrain(nowSec, grain));
				triggerLivePulse();
			}
		});
	}, [
		observer,
		grain,
		foldEventsIntoToday,
		triggerLivePulse
	]);
	React.useEffect(() => {
		const onKeyDown = (e) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			if (isEditableTarget(e.target)) return;
			if (!isEventInPluginScope(e, wrapRef.current)) return;
			if (e.key === "Escape") {
				setPinnedIdx(null);
				setPinnedSlot(null);
				setHoverIdx(null);
				setHoverSlot(null);
				unclickSuppressIdxRef.current = null;
				return;
			}
			if (e.key === "w") {
				selectGrain(grain === "week" ? "day" : "week");
				return;
			}
			if (e.key === "ArrowDown" || e.key === "j") {
				if (series.days.length === 0) return;
				e.preventDefault();
				setHoverIdx(null);
				setPinnedSlot(null);
				unclickSuppressIdxRef.current = null;
				setPinnedIdx((cur) => {
					if (cur === null) return 0;
					return Math.min(series.days.length - 1, cur + 1);
				});
				return;
			}
			if (e.key === "ArrowUp" || e.key === "k") {
				if (series.days.length === 0) return;
				e.preventDefault();
				setHoverIdx(null);
				setPinnedSlot(null);
				unclickSuppressIdxRef.current = null;
				setPinnedIdx((cur) => {
					if (cur === null) return series.days.length - 1;
					return Math.max(0, cur - 1);
				});
				return;
			}
			if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && pinnedIdx !== null) {
				const row = series.days[pinnedIdx];
				if (!row || row.isPending) return;
				const dir = e.key === "ArrowLeft" ? -1 : 1;
				const curSlot = pinnedSlot !== null ? pinnedSlot : row.peakSlot;
				const nextSlot = findAdjacentActiveSlot(row.counts, curSlot, dir);
				if (nextSlot !== null) {
					e.preventDefault();
					setPinnedSlot(nextSlot);
					setHoverSlot(nextSlot);
				}
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		series.days,
		pinnedIdx,
		pinnedSlot,
		grain,
		selectGrain
	]);
	const [exportState, setExportState] = React.useState({ status: "idle" });
	const exportResetTimerRef = React.useRef(null);
	const mountedRef = React.useRef(true);
	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (exportResetTimerRef.current !== null) {
				window.clearTimeout(exportResetTimerRef.current);
				exportResetTimerRef.current = null;
			}
		};
	}, []);
	const handleExportPoster = React.useCallback(async () => {
		if (exportState.status === "busy" || series.days.length === 0) return;
		if (exportResetTimerRef.current !== null) {
			window.clearTimeout(exportResetTimerRef.current);
			exportResetTimerRef.current = null;
		}
		setExportState({ status: "busy" });
		await new Promise((resolve) => {
			if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
			else setTimeout(resolve, 0);
		});
		try {
			const windowLabel = (grain === "week" ? WEEK_WINDOW_OPTIONS : DAY_WINDOW_OPTIONS).find((o) => o.id === windowCount)?.label ?? "all";
			const result = await exportPulsePoster({
				days: series.days,
				summary: series.summary,
				grain,
				windowLabel,
				scale,
				relief,
				order,
				light: isLight,
				redact,
				nowSlot,
				relayUrl: observer.getState().relayUrl
			});
			triggerBlobDownload(result.blob, result.filename);
			if (!mountedRef.current) return;
			setExportState({
				status: "saved",
				detail: formatExportBytes(result.bytes)
			});
		} catch {
			if (!mountedRef.current) return;
			setExportState({ status: "error" });
		}
		exportResetTimerRef.current = window.setTimeout(() => {
			exportResetTimerRef.current = null;
			if (mountedRef.current) setExportState({ status: "idle" });
		}, 2600);
	}, [
		exportState.status,
		series.days,
		series.summary,
		grain,
		windowCount,
		scale,
		relief,
		order,
		isLight,
		redact,
		nowSlot,
		observer
	]);
	React.useEffect(() => {
		const windowOptions = grain === "week" ? WEEK_WINDOW_OPTIONS : DAY_WINDOW_OPTIONS;
		onControls(/* @__PURE__ */ React.createElement("div", { className: "bv-pul-ctls" }, /* @__PURE__ */ React.createElement("div", {
			className: "bv-str-seg",
			role: "group",
			"aria-label": "Line granularity"
		}, GRAIN_OPTIONS.map((opt) => /* @__PURE__ */ React.createElement("button", {
			key: opt.id,
			type: "button",
			className: `bv-btn${grain === opt.id ? " on" : ""}`,
			"aria-pressed": grain === opt.id,
			title: opt.title,
			onClick: () => selectGrain(opt.id)
		}, opt.label))), /* @__PURE__ */ React.createElement("span", {
			className: "bv-sub-sep",
			"aria-hidden": true
		}), /* @__PURE__ */ React.createElement("div", {
			className: "bv-str-seg",
			role: "group",
			"aria-label": grain === "week" ? "Week window" : "Day window"
		}, windowOptions.map((opt) => /* @__PURE__ */ React.createElement("button", {
			key: opt.id,
			type: "button",
			className: `bv-btn${windowCount === opt.id ? " on" : ""}`,
			"aria-pressed": windowCount === opt.id,
			title: opt.title,
			onClick: () => setWindowCount(opt.id)
		}, opt.label))), /* @__PURE__ */ React.createElement("span", {
			className: "bv-sub-sep",
			"aria-hidden": true
		}), /* @__PURE__ */ React.createElement("div", {
			className: "bv-str-seg",
			role: "group",
			"aria-label": "Amplitude scale"
		}, SCALE_OPTIONS.map((opt) => /* @__PURE__ */ React.createElement("button", {
			key: opt.id,
			type: "button",
			className: `bv-btn${scale === opt.id ? " on" : ""}`,
			"aria-pressed": scale === opt.id,
			title: opt.title,
			onClick: () => setScale(opt.id)
		}, opt.label))), /* @__PURE__ */ React.createElement("label", {
			className: "bv-pul-slider-wrap",
			title: "Adjust mountain peak relief / overlap"
		}, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-slider-lbl" }, "Relief"), /* @__PURE__ */ React.createElement("input", {
			type: "range",
			className: "bv-pul-slider",
			min: 2,
			max: 12,
			step: .2,
			value: relief,
			"aria-label": "Peak relief",
			onChange: (e) => setRelief(Number(e.target.value))
		}), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-slider-val" }, relief.toFixed(1), "×")), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "bv-btn",
			title: "Flip chronological stack order",
			onClick: () => setOrder((cur) => cur === "newest-front" ? "oldest-front" : "newest-front")
		}, order === "newest-front" ? "Newest ↓" : "Oldest ↓"), /* @__PURE__ */ React.createElement("span", {
			className: "bv-sub-sep",
			"aria-hidden": true
		}), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-btn${redact ? " on" : ""}`,
			"aria-pressed": redact,
			onClick: toggleRedact,
			title: "Public mode: pseudonymize channel names and voices for safe sharing and screenshots"
		}, "Public"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: `bv-btn${exportState.status === "saved" ? " on" : ""}`,
			disabled: exportState.status === "busy" || series.days.length === 0,
			onClick: handleExportPoster,
			title: "Export current view as an optimized 3:4 poster PNG (1800×2400, 300 DPI)"
		}, exportState.status === "busy" ? "Exporting…" : exportState.status === "saved" ? `Saved · ${exportState.detail}` : exportState.status === "error" ? "Export failed" : "Export")));
		return () => onControls(null);
	}, [
		onControls,
		grain,
		selectGrain,
		windowCount,
		scale,
		relief,
		order,
		redact,
		toggleRedact,
		exportState,
		series.days.length,
		handleExportPoster
	]);
	const handlePointerMove = (e) => {
		const cv = canvasRef.current;
		if (!cv || series.days.length === 0) return;
		const rect = cv.getBoundingClientRect();
		const x = e.clientX - rect.left;
		const y = e.clientY - rect.top;
		const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
		const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout);
		if (!hit) {
			unclickSuppressIdxRef.current = null;
			setHoverIdx(null);
			setHoverSlot(null);
			return;
		}
		if (unclickSuppressIdxRef.current !== null) {
			if (hit.dayIndex === unclickSuppressIdxRef.current) return;
			unclickSuppressIdxRef.current = null;
		}
		setHoverIdx(hit.dayIndex);
		setHoverSlot(hit.slot);
	};
	const handlePointerClick = (e) => {
		const cv = canvasRef.current;
		if (!cv || series.days.length === 0) return;
		const rect = cv.getBoundingClientRect();
		const x = e.clientX - rect.left;
		const y = e.clientY - rect.top;
		const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
		const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout);
		if (!hit) {
			unclickSuppressIdxRef.current = null;
			setPinnedIdx(null);
			setPinnedSlot(null);
			setHoverIdx(null);
			setHoverSlot(null);
			return;
		}
		if (pinnedIdx === hit.dayIndex) {
			unclickSuppressIdxRef.current = hit.dayIndex;
			setPinnedIdx(null);
			setPinnedSlot(null);
			setHoverIdx(null);
			setHoverSlot(null);
			return;
		}
		unclickSuppressIdxRef.current = null;
		setPinnedIdx(hit.dayIndex);
		setPinnedSlot(hit.slot);
		setHoverIdx(hit.dayIndex);
		setHoverSlot(hit.slot);
	};
	const handlePointerLeave = () => {
		unclickSuppressIdxRef.current = null;
		setHoverIdx(null);
		setHoverSlot(null);
	};
	const isLoadingHistory = progress.phase === "loading";
	const isEmpty = series.days.length === 0 || series.days.length === 1 && series.summary.totalMessages === 0 && (isLoadingHistory || todayLoading);
	const unitLabel = grain === "week" ? series.summary.rowCount === 1 ? "week" : "weeks" : series.summary.rowCount === 1 ? "day" : "days";
	return /* @__PURE__ */ React.createElement("div", {
		className: `art-stage bv-pul-stage${canDockRail && isPinned ? " has-rail" : ""}${stageWidth < 900 ? " rail-mid" : ""}`,
		style: { ["--pul-rail-w"]: `${railWidth}px` },
		ref: wrapRef
	}, /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-main",
		ref: mainRef
	}, /* @__PURE__ */ React.createElement("canvas", {
		ref: canvasRef,
		className: "art-canvas bv-pul-canvas",
		role: "img",
		"aria-label": `Pulse ${grain === "week" ? "weekly" : "daily"} ridgeline across ${series.summary.rowCount} ${unitLabel}`,
		onPointerMove: handlePointerMove,
		onClick: handlePointerClick,
		onPointerLeave: handlePointerLeave
	}), /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-header",
		"aria-live": "off"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-title-row" }, /* @__PURE__ */ React.createElement("span", { className: "bv-pul-kicker" }, "PULSE"), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-meta" }, series.summary.dateRangeLabel), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-meta" }, /* @__PURE__ */ React.createElement("strong", null, series.summary.rowCount), " ", unitLabel), /* @__PURE__ */ React.createElement("span", { className: "bv-pul-meta" }, /* @__PURE__ */ React.createElement("strong", null, series.summary.totalMessages.toLocaleString()), " msgs"), redact && /* @__PURE__ */ React.createElement("span", { className: "bv-pul-redact-badge" }, "Public mode · redacted"), isLoadingHistory && /* @__PURE__ */ React.createElement("span", { className: "bv-pul-status" }, progress.probing ? "probing history…" : (() => {
		const frontierLabel = progress.frontierSec != null ? (/* @__PURE__ */ new Date(progress.frontierSec * 1e3)).toLocaleDateString("en-US", {
			month: "short",
			day: "numeric"
		}) : "";
		const evCount = progress.eventsFetched ?? 0;
		const evSuffix = evCount > 0 ? ` · ${evCount.toLocaleString()} read` : "";
		return `scanning ${frontierLabel ? `${frontierLabel} · ` : ""}${progress.daysDone}/${Math.max(progress.daysDone, progress.daysWanted)}d${evSuffix}`;
	})()), progress.phase === "failed" && /* @__PURE__ */ React.createElement("span", { className: "bv-pul-status err" }, progress.error ?? "Backfill interrupted", " ", /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-btn",
		style: {
			marginLeft: 6,
			padding: "1px 6px",
			fontSize: 10
		},
		onClick: () => void dayHistory.ensure()
	}, "Retry")))), !canDockRail && isPinned && pinnedRow && pinnedIdx !== null && pinnedActiveSlot !== null && /* @__PURE__ */ React.createElement(PulsarInspector, {
		row: pinnedRow,
		rowIndex: pinnedIdx,
		allRows: series.days,
		activeSlot: pinnedActiveSlot,
		grain,
		scale,
		ceiling: series.summary.ceiling,
		loadedRowCount,
		isPinned: true,
		redact,
		observer,
		onSelectSlot: (slot) => {
			setPinnedSlot(slot);
			setHoverSlot(slot);
		},
		onUnpin: () => {
			unclickSuppressIdxRef.current = pinnedIdx;
			setPinnedIdx(null);
			setPinnedSlot(null);
			setHoverIdx(null);
			setHoverSlot(null);
		}
	}), isEmpty && /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-empty",
		role: "status"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-pul-empty-line" }), /* @__PURE__ */ React.createElement("div", { className: "bv-pul-empty-copy" }, isLoadingHistory || todayLoading ? grain === "week" ? "Reading weekly relay pulses…" : "Reading daily relay pulses…" : "Waiting for kind 9 messages on the relay…")), /* @__PURE__ */ React.createElement(NostrCard, {
		title: grain === "week" ? "kind 9 · weekly 5m pulse" : "kind 9 · daily 5m pulse",
		tag: grain === "week" ? "kind 9 · 1 week / line (5m buckets, Sun–Sat)" : "kind 9 · 1 day / line (5m buckets)",
		kinds: [{
			kind: 9,
			name: "Chat messages",
			note: grain === "week" ? "2,016 five-minute buckets per calendar week (Sun → Sat)" : "288 five-minute buckets per day"
		}]
	})), canDockRail && /* @__PURE__ */ React.createElement("div", {
		className: `bv-pul-rail${isPinned ? " open" : ""}`,
		"aria-hidden": !isPinned
	}, isPinned && pinnedRow && pinnedIdx !== null && pinnedActiveSlot !== null && /* @__PURE__ */ React.createElement("div", {
		className: "bv-pul-rail-inner",
		key: pinnedRow.start
	}, /* @__PURE__ */ React.createElement(PulsarInspector, {
		docked: true,
		row: pinnedRow,
		rowIndex: pinnedIdx,
		allRows: series.days,
		activeSlot: pinnedActiveSlot,
		grain,
		scale,
		ceiling: series.summary.ceiling,
		loadedRowCount,
		isPinned: true,
		redact,
		observer,
		onSelectSlot: (slot) => {
			setPinnedSlot(slot);
			setHoverSlot(slot);
		},
		onUnpin: () => {
			unclickSuppressIdxRef.current = pinnedIdx;
			setPinnedIdx(null);
			setPinnedSlot(null);
			setHoverIdx(null);
			setHoverSlot(null);
		}
	}))));
}
// src/art-metal-events.ts
var PRIVATE_ONLY_KINDS = /* @__PURE__ */ new Set([
	1059,
	30179,
	30300,
	30350,
	30622,
	41001
]);
var ARTIFACT_KINDS = /* @__PURE__ */ new Set([
	1063,
	1617,
	1618,
	1619,
	1621,
	1630,
	1631,
	1632,
	1633,
	30023,
	30617,
	30618,
	30620,
	30621,
	30623,
	40100,
	45001,
	45002,
	45003,
	45010,
	45011,
	48001,
	48100,
	48101,
	48102,
	48103,
	48104,
	48106
]);
var MESSAGE_KINDS = /* @__PURE__ */ new Set([
	1,
	5,
	9,
	1111,
	24810,
	40002,
	40003,
	40004,
	40005,
	40006,
	40007,
	40008,
	40010,
	40011,
	40099
]);
var STATUS_KINDS = /* @__PURE__ */ new Set([
	0,
	3,
	8e3,
	8001,
	8002,
	8003,
	9e3,
	9001,
	9002,
	9005,
	9007,
	9008,
	9009,
	9021,
	9022,
	9030,
	9031,
	9032,
	9033,
	9035,
	9036,
	9040,
	9041,
	9042,
	9043,
	9044,
	9050,
	30315,
	30382,
	39e3,
	39001,
	39002,
	39003,
	39005,
	39006,
	39007,
	39008,
	39009
]);
var AGENT_TELEMETRY_KINDS = /* @__PURE__ */ new Set([
	10100,
	24200,
	30174,
	30175,
	30176,
	30177,
	30178,
	30180,
	43001,
	43002,
	43003,
	43004,
	43005,
	43006,
	44200,
	46001,
	46002,
	46003,
	46004,
	46005,
	46006,
	46007,
	46010,
	46011,
	46012,
	46020,
	46030,
	46031
]);
var KIND_LABELS = {
	0: "Profile",
	1: "Note",
	3: "Contacts",
	5: "Delete",
	7: "Reaction",
	9: "Message",
	1059: "Encrypted DM",
	1063: "File",
	1111: "Reply",
	9e3: "Add member",
	9001: "Remove member",
	9002: "Channel update",
	9007: "Create channel",
	10100: "Agent profile",
	20001: "Presence",
	20002: "Typing",
	20003: "Agent online",
	24810: "Huddle",
	30023: "Note",
	30177: "Managed agent",
	30315: "User status",
	30382: "Status",
	40003: "Edit",
	40004: "Pin",
	40099: "System message",
	40100: "Canvas",
	44200: "Agent turn",
	45010: "Artifact",
	45011: "Artifact update"
};
/** Fast deterministic FNV-1a hash in [0, 1). */
function hashUnit(seed) {
	let h = 0x811c9dc5;
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619) >>> 0;
	}
	return (h >>> 0) / 4294967296;
}
function extractChannelId(e) {
	for (const tag of e.tags) if (tag[0] === "h" && tag[1]) return tag[1];
	return null;
}
function isPrivateEvent(e, observer) {
	if (PRIVATE_ONLY_KINDS.has(e.kind)) return true;
	const ch = extractChannelId(e);
	if (ch) {
		if (observer.getChannelMeta(ch)?.visibility === "private") return true;
	}
	return false;
}
/**
* Map any live Nostr event on the relay firehose to a normalized GPU signal.
* Labels are always redacted for public viewing — channel names, private/DM
* identities, and message contents are never exposed.
*/
function classifyLiveSignal(e, observer, jitterFn = Math.random) {
	const ch = extractChannelId(e);
	const profile = e.pubkey ? observer.getProfileSummary(e.pubkey) : void 0;
	const isAgent = Boolean(profile?.isAgent) || isAgentEvent(e) || e.kind === 20003 || AGENT_TELEMETRY_KINDS.has(e.kind);
	const priv = isPrivateEvent(e, observer);
	let lane = "pulse";
	let priority = "ambient";
	if (priv) {
		lane = "private";
		priority = e.kind === 20001 || e.kind === 20002 || e.kind === 20003 ? "ambient" : "hero";
	} else if (ARTIFACT_KINDS.has(e.kind)) {
		lane = "artifact";
		priority = "hero";
	} else if (MESSAGE_KINDS.has(e.kind)) {
		lane = "message";
		priority = "hero";
	} else if (e.kind === 7) {
		lane = "reaction";
		priority = "hero";
	} else if (STATUS_KINDS.has(e.kind)) {
		lane = "status";
		priority = "hero";
	} else if (AGENT_TELEMETRY_KINDS.has(e.kind)) {
		lane = "agent";
		priority = "hero";
	} else if (e.kind === 20002) {
		lane = "typing";
		priority = "ambient";
	} else if (e.kind === 20001 || e.kind === 20003) {
		lane = "pulse";
		priority = "ambient";
	} else if (isAgent) {
		lane = "agent";
		priority = "hero";
	} else if (e.kind >= 2e4 && e.kind < 3e4) {
		lane = "typing";
		priority = "ambient";
	} else {
		lane = "pulse";
		priority = "ambient";
	}
	const anchorKey = priv ? `priv:${ch ?? e.pubkey ?? e.id ?? "dm"}` : ch ?? e.pubkey ?? e.id ?? "relay";
	const u0 = hashUnit(`x:${anchorKey}`);
	const v0 = hashUnit(`y:${anchorKey}`);
	const jSpread = priority === "hero" ? .22 : .14;
	const jx = (jitterFn() - .5) * jSpread;
	const jy = (jitterFn() - .5) * jSpread;
	const seedX = Math.max(.08, Math.min(.92, .1 + u0 * .8 + jx));
	const seedY = Math.max(.08, Math.min(.92, .1 + v0 * .8 + jy));
	const theta = (u0 + (jitterFn() - .5) * .14) * Math.PI * 2;
	const z = Math.max(-.9, Math.min(.9, (v0 * 2 - 1) * .84 + (jitterFn() - .5) * .22));
	const rXY = Math.sqrt(Math.max(.001, 1 - z * z));
	const dirX = Math.cos(theta) * rXY;
	const dirY = z;
	const dirZ = Math.sin(theta) * rXY;
	let r = .6;
	let g = .84;
	let b = 1.18;
	let energy = .24;
	if (lane === "message") {
		if (isAgent) {
			r = 1.42;
			g = 1.08;
			b = .52;
		} else {
			r = 1.24;
			g = 1.28;
			b = 1.4;
		}
		energy = e.kind === 24810 ? 1 : .96;
	} else if (lane === "artifact") {
		r = .24;
		g = .92;
		b = 1.72;
		energy = .94;
	} else if (lane === "reaction") {
		r = 1.65;
		g = .82;
		b = .18;
		energy = .86;
	} else if (lane === "status") {
		r = 1.48;
		g = 1.12;
		b = .42;
		energy = .88;
	} else if (lane === "private") {
		if (isAgent) {
			r = 1.22;
			g = .7;
			b = 1.38;
		} else {
			r = .72;
			g = .48;
			b = 1.62;
		}
		energy = e.kind === 1059 ? .96 : MESSAGE_KINDS.has(e.kind) || ARTIFACT_KINDS.has(e.kind) ? .9 : e.kind === 20002 ? .46 : .34;
	} else if (lane === "agent") {
		r = 1.45;
		g = .96;
		b = .26;
		energy = e.kind === 44200 ? .94 : .8;
	} else if (lane === "typing") {
		r = .28;
		g = .86;
		b = 1.24;
		energy = .36;
	} else {
		r = .48;
		g = .72;
		b = 1.08;
		energy = .2;
	}
	let label;
	if (priv) {
		if (e.kind === 1059) label = "Encrypted DM";
		else if (e.kind === 20002) label = "Private typing";
		else if (e.kind === 20001 || e.kind === 20003) label = "Private presence";
		else if (isAgent) label = "Private agent activity";
		else if (MESSAGE_KINDS.has(e.kind)) label = "Private message";
		else if (ARTIFACT_KINDS.has(e.kind)) label = "Private artifact";
		else label = "Private activity";
	} else {
		const named = KIND_LABELS[e.kind];
		label = named ? e.kind === 9 && isAgent ? "Agent message" : e.kind === 45010 && isAgent ? "Agent artifact" : named : lane === "message" ? isAgent ? "Agent message" : "Message" : lane === "artifact" ? isAgent ? "Agent artifact" : "Artifact" : lane === "reaction" ? "Reaction" : lane === "status" ? "Status update" : lane === "agent" ? "Agent activity" : "Live activity";
	}
	return {
		lane,
		priority,
		kind: e.kind,
		r,
		g,
		b,
		energy,
		seedX,
		seedY,
		dirX,
		dirY,
		dirZ,
		isPrivate: priv,
		isAgent,
		label
	};
}
var HEX64 = /^[0-9a-f]{64}$/;
var BUZZ_MSG_RE = /buzz:\/\/message\?([^\s<>)\]"']+)/gi;
var BUZZ_CHAN_RE = /buzz:\/\/channel\/([0-9a-f-]{8,64})(?:\/([0-9a-f]{64}))?/gi;
function clampField(v) {
	return Math.max(.11, Math.min(.89, v));
}
function mapDiscToField(nx, ny) {
	return [clampField(.5 + nx * .36), clampField(.5 + ny * .36)];
}
function pruneOldest(map, max) {
	if (map.size <= max) return;
	const excess = map.size - max;
	let removed = 0;
	for (const key of map.keys()) {
		map.delete(key);
		if (++removed >= excess) break;
	}
}
/**
* Resolves live relay events into real social-neighborhood coordinates and
* verified causal/relational bridges (replies, mentions, citations, agent-owner
* tethers, and cross-channel actor bridges) while keeping all labels strictly
* redacted for public viewing.
*/
var RelationalTracker = class {
	eventCoords = /* @__PURE__ */ new Map();
	channelCoords = /* @__PURE__ */ new Map();
	authorLastChannel = /* @__PURE__ */ new Map();
	lookupNeighborhood;
	constructor(lookupNeighborhood = neighborhoodOf) {
		this.lookupNeighborhood = lookupNeighborhood;
	}
	resolvePersonField(pk, observer) {
		if (!pk) return null;
		const spot = this.lookupNeighborhood(pk);
		if (spot) return mapDiscToField(spot[0], spot[1]);
		const prof = observer.getProfileSummary(pk);
		if (prof?.owner) {
			const ownerSpot = this.lookupNeighborhood(prof.owner);
			if (ownerSpot) return mapDiscToField(ownerSpot[0], ownerSpot[1]);
		}
		const last = this.authorLastChannel.get(pk);
		if (last) return [last.x, last.y];
		return null;
	}
	resolve(e, observer, jitterFn = Math.random, nowMs = Date.now()) {
		const sig = classifyLiveSignal(e, observer, jitterFn);
		const ch = extractChannelId(e);
		const ownerPk = ownerOf(e) || (e.pubkey ? observer.getProfileSummary(e.pubkey)?.owner : void 0) || null;
		let basePos = this.resolvePersonField(e.pubkey, observer);
		if (!basePos && ownerPk) basePos = this.resolvePersonField(ownerPk, observer);
		if (!basePos && e.kind === 1059) {
			for (const t of e.tags) if (t[0] === "p" && t[1]) {
				basePos = this.resolvePersonField(t[1], observer);
				if (basePos) break;
			}
		}
		if (!basePos && ch) {
			const chPos = this.channelCoords.get(ch);
			if (chPos) basePos = [chPos.x, chPos.y];
		}
		if (basePos) {
			const spread = sig.priority === "hero" ? .085 : .065;
			sig.seedX = clampField(basePos[0] + (jitterFn() - .5) * spread);
			sig.seedY = clampField(basePos[1] + (jitterFn() - .5) * spread);
		}
		if (ch) {
			const prevCh = this.channelCoords.get(ch);
			if (prevCh) {
				prevCh.x = prevCh.x * .78 + sig.seedX * .22;
				prevCh.y = prevCh.y * .78 + sig.seedY * .22;
				prevCh.ts = nowMs;
			} else {
				this.channelCoords.set(ch, {
					x: sig.seedX,
					y: sig.seedY,
					ts: nowMs
				});
				pruneOldest(this.channelCoords, 400);
			}
		}
		const bridges = [];
		const seenTargets = /* @__PURE__ */ new Set();
		const addBridge = (fromX, fromY, toX, toY, kind, strength) => {
			if (bridges.length >= 2) return;
			if (Math.hypot(toX - fromX, toY - fromY) < .045) return;
			const key = `${Math.round(fromX * 40)},${Math.round(fromY * 40)}->${Math.round(toX * 40)},${Math.round(toY * 40)}`;
			if (seenTargets.has(key)) return;
			seenTargets.add(key);
			bridges.push({
				fromX: clampField(fromX),
				fromY: clampField(fromY),
				toX: clampField(toX),
				toY: clampField(toY),
				kind,
				r: sig.r,
				g: sig.g,
				b: sig.b,
				strength
			});
		};
		if (sig.priority === "hero") {
			let parentEventId = null;
			for (const t of e.tags) if (t[0] === "request" && t[1]) {
				parentEventId = t[1];
				break;
			}
			if (!parentEventId) {
				let fallbackE = null;
				for (const t of e.tags) if (t[0] === "e" && t[1]) {
					if (t[3] === "reply") {
						parentEventId = t[1];
						break;
					}
					if (!fallbackE) fallbackE = t[1];
				}
				if (!parentEventId) parentEventId = fallbackE;
			}
			if (parentEventId) {
				const parent = this.eventCoords.get(parentEventId);
				if (parent) {
					if (e.kind === 7) addBridge(sig.seedX, sig.seedY, parent.x, parent.y, "reply", .85);
					else addBridge(parent.x, parent.y, sig.seedX, sig.seedY, "reply", .96);
				}
			}
			if (bridges.length < 2 && typeof e.content === "string" && e.content.includes("buzz://")) {
				BUZZ_MSG_RE.lastIndex = 0;
				let m;
				while ((m = BUZZ_MSG_RE.exec(e.content)) !== null && bridges.length < 2) {
					const qs = new URLSearchParams(m[1]);
					const citedEv = qs.get("id") || qs.get("event");
					const citedCh = qs.get("channel") || qs.get("h");
					const evTarget = citedEv ? this.eventCoords.get(citedEv) : void 0;
					const chTarget = citedCh ? this.channelCoords.get(citedCh) : void 0;
					if (evTarget) addBridge(evTarget.x, evTarget.y, sig.seedX, sig.seedY, "citation", 1);
					else if (chTarget) addBridge(chTarget.x, chTarget.y, sig.seedX, sig.seedY, "citation", .92);
				}
				BUZZ_CHAN_RE.lastIndex = 0;
				while ((m = BUZZ_CHAN_RE.exec(e.content)) !== null && bridges.length < 2) {
					const citedCh = m[1];
					const chTarget = citedCh ? this.channelCoords.get(citedCh) : void 0;
					if (chTarget) addBridge(chTarget.x, chTarget.y, sig.seedX, sig.seedY, "citation", .92);
				}
			}
			if (bridges.length < 2) for (const t of e.tags) {
				if (bridges.length >= 2) break;
				if (t[0] === "p" && t[1] && t[1] !== e.pubkey && HEX64.test(t[1])) {
					const targetPos = this.resolvePersonField(t[1], observer);
					if (targetPos) addBridge(sig.seedX, sig.seedY, targetPos[0], targetPos[1], "mention", .88);
				}
			}
			if (bridges.length < 2 && sig.isAgent && ownerPk && ownerPk !== e.pubkey) {
				const ownerPos = this.resolvePersonField(ownerPk, observer);
				if (ownerPos) addBridge(ownerPos[0], ownerPos[1], sig.seedX, sig.seedY, "agent-owner", .78);
			}
			if (bridges.length === 0 && e.pubkey && ch) {
				const prevActor = this.authorLastChannel.get(e.pubkey);
				if (prevActor && prevActor.channelId !== ch && nowMs - prevActor.ts < 6e5) addBridge(prevActor.x, prevActor.y, sig.seedX, sig.seedY, "actor", .68);
			}
		}
		if (e.id && sig.priority === "hero") {
			this.eventCoords.set(e.id, {
				x: sig.seedX,
				y: sig.seedY,
				channelId: ch,
				pubkey: e.pubkey,
				ts: nowMs
			});
			pruneOldest(this.eventCoords, 500);
		}
		if (e.pubkey && ch) {
			this.authorLastChannel.set(e.pubkey, {
				channelId: ch,
				x: sig.seedX,
				y: sig.seedY,
				ts: nowMs
			});
			pruneOldest(this.authorLastChannel, 400);
		}
		if (bridges.length > 0) sig.bridges = bridges;
		return sig;
	}
};
// src/art-resonator-audio.ts
var RESONATOR_MUTE_PREF = "resonator-muted";
/** Map normalized Resonator field coordinates [0, 1]^2 into stereo pan + acoustic depth cues. */
function mapFieldToSpace(x, y) {
	const cx = Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : .5;
	const cy = Number.isFinite(y) ? Math.max(0, Math.min(1, y)) : .5;
	const pan = Math.max(-.88, Math.min(.88, (cx - .5) * 1.65));
	const radial = Math.hypot(cx - .5, cy - .5) * 2;
	const depth = Math.max(0, Math.min(1, radial));
	return {
		pan,
		depth,
		dryGain: 1 - depth * .28,
		wetSend: .26 + depth * .48,
		airCutoffMul: 1 - depth * .42
	};
}
function clamp(v, lo, hi) {
	return v < lo ? lo : v > hi ? hi : v;
}
/** Generate a 7-pole Paul Kellet pink noise buffer normalized to [-1, 1]. */
function createPinkNoiseBuffer(ctx, seconds) {
	const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
	const buf = ctx.createBuffer(1, len, ctx.sampleRate);
	const out = buf.getChannelData(0);
	let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
	let peak = .001;
	for (let i = 0; i < len; i++) {
		const w = Math.random() * 2 - 1;
		b0 = .99886 * b0 + w * .0555179;
		b1 = .99332 * b1 + w * .0750759;
		b2 = .969 * b2 + w * .153852;
		b3 = .8665 * b3 + w * .3104856;
		b4 = .55 * b4 + w * .5329522;
		b5 = -.7616 * b5 - w * .016898;
		const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * .5362;
		b6 = w * .115926;
		out[i] = sample;
		const a = Math.abs(sample);
		if (a > peak) peak = a;
	}
	const norm = .85 / peak;
	for (let i = 0; i < len; i++) out[i] *= norm;
	return buf;
}
/** Generate a warm leaky-integrated brown noise buffer normalized to [-1, 1]. */
function createBrownNoiseBuffer(ctx, seconds) {
	const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
	const buf = ctx.createBuffer(1, len, ctx.sampleRate);
	const out = buf.getChannelData(0);
	let last = 0;
	let peak = .001;
	for (let i = 0; i < len; i++) {
		const w = Math.random() * 2 - 1;
		last = (last + .024 * w) * .992;
		out[i] = last;
		const a = Math.abs(last);
		if (a > peak) peak = a;
	}
	const norm = .85 / peak;
	for (let i = 0; i < len; i++) out[i] *= norm;
	return buf;
}
/** Generate a white noise buffer for sharp microscopic transients. */
function createWhiteNoiseBuffer(ctx, seconds) {
	const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
	const buf = ctx.createBuffer(1, len, ctx.sampleRate);
	const out = buf.getChannelData(0);
	for (let i = 0; i < len; i++) out[i] = Math.random() * 2 - 1;
	return buf;
}
/**
* Synthesize a dark, velvety 2.5-second acoustic chamber impulse response:
* - 24 ms pre-delay so dry foley taps stay tactile and crisp
* - Asymmetric early reflections for subtle spatial room boundaries
* - Warm one-pole damped stereo diffuse tail (zero metallic harshness)
*/
function createDarkChamberIR(ctx, seconds = 2.5) {
	const sr = ctx.sampleRate;
	const len = Math.max(1, Math.floor(sr * seconds));
	const ir = ctx.createBuffer(2, len, sr);
	const preDelay = Math.floor(sr * .024);
	const earlyTapsL = [
		.027,
		.039,
		.053,
		.071,
		.089
	];
	const earlyTapsR = [
		.031,
		.044,
		.061,
		.078,
		.097
	];
	for (let ch = 0; ch < 2; ch++) {
		const d = ir.getChannelData(ch);
		const taps = ch === 0 ? earlyTapsL : earlyTapsR;
		for (let tIdx = 0; tIdx < taps.length; tIdx++) {
			const idx = Math.floor(taps[tIdx] * sr);
			if (idx < len) {
				const amp = .24 * Math.pow(.74, tIdx) * (tIdx % 2 === 0 ? 1 : -1);
				d[idx] += amp;
			}
		}
		let lp = 0;
		const lpAlpha = .16;
		const tailLen = Math.max(1, len - preDelay);
		for (let i = preDelay; i < len; i++) {
			const progress = (i - preDelay) / tailLen;
			const env = Math.pow(1 - progress, 3.1) * Math.min(1, (i - preDelay) / (sr * .035));
			const raw = (Math.random() * 2 - 1) * env;
			lp += lpAlpha * (raw - lp);
			d[i] += lp * .72;
		}
	}
	return ir;
}
var ResonatorAudioEngine = class {
	ctx = null;
	masterGain = null;
	dryBus = null;
	wetBus = null;
	bedBus = null;
	bed = null;
	whiteBuf = null;
	pinkBuf = null;
	brownBuf = null;
	eventGate = new RateGate(14, 5, 2, 14);
	bridgeGate = new RateGate(2.4, 2, 0, 4);
	_enabled = false;
	_disposed = false;
	suspendTimer = null;
	unlockCleanup = null;
	subs = /* @__PURE__ */ new Set();
	activityEnergy = 0;
	constructor() {
		if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
	}
	get supported() {
		return typeof window !== "undefined" && typeof window.AudioContext === "function";
	}
	get enabled() {
		return this._enabled;
	}
	/** True when the user explicitly muted Resonator in a prior visit. */
	get savedMuted() {
		return artPref.get(RESONATOR_MUTE_PREF, "0") === "1";
	}
	/** True when audio is both enabled and actively running (not paused by autoplay policy). */
	get audible() {
		return !this._disposed && this._enabled && !!this.ctx && this.ctx.state === "running";
	}
	get ready() {
		return !this._disposed && this._enabled && !!this.ctx && this.ctx.state === "running" && (typeof document === "undefined" || !document.hidden);
	}
	subscribe(cb) {
		this.subs.add(cb);
		return () => {
			this.subs.delete(cb);
		};
	}
	emit() {
		this.subs.forEach((cb) => cb());
	}
	buildGraph() {
		if (!this.supported) return;
		const ctx = new AudioContext({ latencyHint: "interactive" });
		this.ctx = ctx;
		ctx.onstatechange = () => this.emit();
		this.whiteBuf = createWhiteNoiseBuffer(ctx, 2);
		this.pinkBuf = createPinkNoiseBuffer(ctx, 4);
		this.brownBuf = createBrownNoiseBuffer(ctx, 4);
		const dryBus = ctx.createGain();
		dryBus.gain.value = .88;
		const wetBus = ctx.createGain();
		wetBus.gain.value = 1;
		const bedBus = ctx.createGain();
		bedBus.gain.value = 1;
		const convolver = ctx.createConvolver();
		convolver.buffer = createDarkChamberIR(ctx, 2.5);
		const wetReturn = ctx.createGain();
		wetReturn.gain.value = .46;
		const bedToWet = ctx.createGain();
		bedToWet.gain.value = .14;
		const comp = ctx.createDynamicsCompressor();
		comp.threshold.value = -18;
		comp.knee.value = 18;
		comp.ratio.value = 3.5;
		comp.attack.value = .008;
		comp.release.value = .22;
		const warmth = ctx.createBiquadFilter();
		warmth.type = "highshelf";
		warmth.frequency.value = 6200;
		warmth.gain.value = -3;
		const masterGain = ctx.createGain();
		masterGain.gain.value = 0;
		dryBus.connect(comp);
		wetBus.connect(convolver);
		convolver.connect(wetReturn);
		wetReturn.connect(comp);
		bedBus.connect(comp);
		bedBus.connect(bedToWet);
		bedToWet.connect(convolver);
		comp.connect(warmth);
		warmth.connect(masterGain);
		masterGain.connect(ctx.destination);
		this.dryBus = dryBus;
		this.wetBus = wetBus;
		this.bedBus = bedBus;
		this.masterGain = masterGain;
		this.bed = this.startBed(ctx, bedBus);
	}
	startBed(ctx, dest) {
		const now = ctx.currentTime;
		const stoppables = [];
		const bedLp = ctx.createBiquadFilter();
		bedLp.type = "lowpass";
		bedLp.frequency.setValueAtTime(165, now);
		bedLp.Q.setValueAtTime(.65, now);
		const bedGain = ctx.createGain();
		bedGain.gain.setValueAtTime(.56, now);
		const subA = ctx.createOscillator();
		subA.type = "sine";
		subA.frequency.setValueAtTime(55, now);
		const subAGain = ctx.createGain();
		subAGain.gain.setValueAtTime(.072, now);
		const subB = ctx.createOscillator();
		subB.type = "sine";
		subB.frequency.setValueAtTime(55.37, now);
		const subBGain = ctx.createGain();
		subBGain.gain.setValueAtTime(.054, now);
		const bodyA = ctx.createOscillator();
		bodyA.type = "sine";
		bodyA.frequency.setValueAtTime(110, now);
		const bodyAGain = ctx.createGain();
		bodyAGain.gain.setValueAtTime(.036, now);
		const bodyB = ctx.createOscillator();
		bodyB.type = "sine";
		bodyB.frequency.setValueAtTime(110.23, now);
		const bodyBGain = ctx.createGain();
		bodyBGain.gain.setValueAtTime(.028, now);
		const subFifth = ctx.createOscillator();
		subFifth.type = "triangle";
		subFifth.frequency.setValueAtTime(82.41, now);
		const subFifthGain = ctx.createGain();
		subFifthGain.gain.setValueAtTime(.022, now);
		const rumbleSrc = ctx.createBufferSource();
		rumbleSrc.buffer = this.brownBuf;
		rumbleSrc.loop = true;
		const rumbleLp = ctx.createBiquadFilter();
		rumbleLp.type = "lowpass";
		rumbleLp.frequency.setValueAtTime(125, now);
		rumbleLp.Q.setValueAtTime(.7, now);
		const rumbleGain = ctx.createGain();
		rumbleGain.gain.setValueAtTime(.085, now);
		const breathLfo = ctx.createOscillator();
		breathLfo.type = "sine";
		breathLfo.frequency.setValueAtTime(.037, now);
		const breathDepth = ctx.createGain();
		breathDepth.gain.setValueAtTime(.075, now);
		breathLfo.connect(breathDepth);
		breathDepth.connect(bedGain.gain);
		subA.connect(subAGain);
		subB.connect(subBGain);
		bodyA.connect(bodyAGain);
		bodyB.connect(bodyBGain);
		subFifth.connect(subFifthGain);
		subAGain.connect(bedLp);
		subBGain.connect(bedLp);
		bodyAGain.connect(bedLp);
		bodyBGain.connect(bedLp);
		subFifthGain.connect(bedLp);
		rumbleSrc.connect(rumbleLp);
		rumbleLp.connect(rumbleGain);
		rumbleGain.connect(bedLp);
		bedLp.connect(bedGain);
		bedGain.connect(dest);
		const airGain = ctx.createGain();
		airGain.gain.setValueAtTime(.028, now);
		airGain.connect(dest);
		const airSrcL = ctx.createBufferSource();
		airSrcL.buffer = this.pinkBuf;
		airSrcL.loop = true;
		const airLpL = ctx.createBiquadFilter();
		airLpL.type = "bandpass";
		airLpL.frequency.setValueAtTime(340, now);
		airLpL.Q.setValueAtTime(2.1, now);
		const airPanL = this.createPanner(ctx, -.74);
		const airSrcR = ctx.createBufferSource();
		airSrcR.buffer = this.pinkBuf;
		airSrcR.loop = true;
		const airLpR = ctx.createBiquadFilter();
		airLpR.type = "bandpass";
		airLpR.frequency.setValueAtTime(490, now);
		airLpR.Q.setValueAtTime(2.1, now);
		const airPanR = this.createPanner(ctx, .74);
		const driftL = ctx.createOscillator();
		driftL.type = "sine";
		driftL.frequency.setValueAtTime(.047, now);
		const driftLDepth = ctx.createGain();
		driftLDepth.gain.setValueAtTime(65, now);
		driftL.connect(driftLDepth);
		driftLDepth.connect(airLpL.frequency);
		const driftR = ctx.createOscillator();
		driftR.type = "sine";
		driftR.frequency.setValueAtTime(.069, now);
		const driftRDepth = ctx.createGain();
		driftRDepth.gain.setValueAtTime(85, now);
		driftR.connect(driftRDepth);
		driftRDepth.connect(airLpR.frequency);
		airSrcL.connect(airLpL);
		airLpL.connect(airPanL);
		airPanL.connect(airGain);
		airSrcR.connect(airLpR);
		airLpR.connect(airPanR);
		airPanR.connect(airGain);
		subA.start(now);
		subB.start(now);
		bodyA.start(now);
		bodyB.start(now);
		subFifth.start(now);
		rumbleSrc.start(now, .25);
		breathLfo.start(now);
		airSrcL.start(now, 0);
		airSrcR.start(now, 1.85);
		driftL.start(now);
		driftR.start(now);
		stoppables.push(subA, subB, bodyA, bodyB, subFifth, rumbleSrc, breathLfo, airSrcL, airSrcR, driftL, driftR);
		return {
			bedLp,
			bedGain,
			airGain,
			airLpL,
			airLpR,
			stop: () => {
				for (const s of stoppables) try {
					s.stop();
				} catch {}
			}
		};
	}
	createPanner(ctx, pan) {
		if (typeof ctx.createStereoPanner === "function") {
			const p = ctx.createStereoPanner();
			p.pan.setValueAtTime(clamp(pan, -1, 1), ctx.currentTime);
			return p;
		}
		return ctx.createGain();
	}
	clearUnlockHook() {
		if (this.unlockCleanup) {
			this.unlockCleanup();
			this.unlockCleanup = null;
		}
	}
	armAutoplayUnlock() {
		if (this.unlockCleanup || typeof window === "undefined") return;
		const onGesture = () => {
			this.clearUnlockHook();
			if (this._disposed || !this._enabled) return;
			const ctx = this.ctx;
			if (ctx && ctx.state === "suspended") {
				const now = ctx.currentTime;
				if (this.masterGain) {
					this.masterGain.gain.cancelScheduledValues(now);
					this.masterGain.gain.setValueAtTime(0, now);
					this.masterGain.gain.setTargetAtTime(.86, now, .22);
				}
				ctx.resume().then(() => this.emit()).catch(() => {});
			}
		};
		window.addEventListener("pointerdown", onGesture, {
			capture: true,
			passive: true
		});
		window.addEventListener("keydown", onGesture, { capture: true });
		this.unlockCleanup = () => {
			window.removeEventListener("pointerdown", onGesture, { capture: true });
			window.removeEventListener("keydown", onGesture, { capture: true });
		};
	}
	/**
	* Attempt to start the spatial soundscape on mount with a soft ~500 ms fade-in,
	* unless the user previously muted it. If the browser/WebView blocks autoplay
	* until a gesture, stays honestly muted in UI and unlocks on the next gesture.
	*/
	autoStart() {
		if (this._disposed || !this.supported || this.savedMuted) return;
		this.enable({
			fadeTau: .28,
			persist: false
		});
	}
	enable(opts) {
		if (this._disposed || !this.supported) return;
		if (!this.ctx || this.ctx.state === "closed") this.buildGraph();
		const ctx = this.ctx;
		if (!ctx || !this.masterGain) return;
		if (this.suspendTimer) {
			clearTimeout(this.suspendTimer);
			this.suspendTimer = null;
		}
		this._enabled = true;
		if (opts?.persist !== false) artPref.set(RESONATOR_MUTE_PREF, "0");
		const tau = opts?.fadeTau ?? .16;
		const now = ctx.currentTime;
		this.masterGain.gain.cancelScheduledValues(now);
		this.masterGain.gain.setTargetAtTime(.86, now, tau);
		const resumed = ctx.resume();
		this.emit();
		resumed.then(() => {
			if (this._disposed || !this._enabled) return;
			if (ctx.state === "suspended") this.armAutoplayUnlock();
			else this.clearUnlockHook();
			this.emit();
		}).catch(() => {
			if (!this._disposed && this._enabled) {
				this.armAutoplayUnlock();
				this.emit();
			}
		});
	}
	disable() {
		this._enabled = false;
		this.clearUnlockHook();
		artPref.set(RESONATOR_MUTE_PREF, "1");
		const ctx = this.ctx;
		if (ctx && this.masterGain) {
			const now = ctx.currentTime;
			this.masterGain.gain.cancelScheduledValues(now);
			this.masterGain.gain.setTargetAtTime(0, now, .08);
			this.suspendTimer = setTimeout(() => {
				if (!this._enabled && ctx.state === "running") ctx.suspend();
			}, 360);
		}
		this.emit();
	}
	toggle() {
		if (this.audible) this.disable();
		else this.enable();
	}
	/**
	* Smoothly modulate the continuous room hum and stereo air bed based on
	* live relay event rate (called ~8 Hz from the HUD flush loop).
	*/
	setActivity(ratePerSec) {
		const norm = clamp(Math.log1p(Math.max(0, ratePerSec)) / Math.log1p(90), 0, 1);
		this.activityEnergy = this.activityEnergy * .78 + norm * .22;
		if (!this.ready || !this.ctx || !this.bed) return;
		const now = this.ctx.currentTime;
		const e = this.activityEnergy;
		this.bed.bedLp.frequency.setTargetAtTime(165 + e * 145, now, .45);
		this.bed.bedGain.gain.setTargetAtTime(.56 + e * .28, now, .45);
		this.bed.airGain.gain.setTargetAtTime(.028 + e * .034, now, .55);
		this.bed.airLpL.frequency.setTargetAtTime(340 + e * 180, now, .6);
		this.bed.airLpR.frequency.setTargetAtTime(490 + e * 240, now, .6);
	}
	/**
	* Trigger a tactile, spatially placed foley texture for a live Resonator event,
	* plus stereo-panning filament air sweeps for any causal bridges it carries.
	*/
	triggerSignal(sig) {
		if (!this.ready || !this.ctx || !this.dryBus || !this.wetBus) return;
		const ctx = this.ctx;
		const now = ctx.currentTime + .004;
		if (sig.lane !== "pulse") {
			const priority = sig.priority === "hero" ? "high" : "low";
			const dur = this.laneDuration(sig.lane, sig.kind);
			if (this.eventGate.allow(now, priority, dur)) {
				const rate = this.eventGate.rate(now);
				const densityScale = 1 / Math.sqrt(1 + rate * .34);
				const space = mapFieldToSpace(sig.seedX, sig.seedY);
				const intensity = clamp(.45 + sig.energy * .85, .35, 1.3) * densityScale;
				this.playLaneFoley(ctx, now, sig.lane, sig.kind, space, intensity);
			}
		}
		if (sig.bridges && sig.bridges.length > 0) this.triggerBridge(sig.bridges[0]);
	}
	laneDuration(lane, kind) {
		switch (lane) {
			case "artifact": return .48;
			case "status": return .32;
			case "private": return kind === 1059 ? .24 : .18;
			case "agent": return .16;
			case "reaction": return .07;
			case "typing": return .04;
			default: return .16;
		}
	}
	routeSpatial(ctx, sourceOut, space, wetBoost = 1) {
		if (!this.dryBus || !this.wetBus) return;
		const panner = this.createPanner(ctx, space.pan);
		const dry = ctx.createGain();
		dry.gain.setValueAtTime(space.dryGain, ctx.currentTime);
		const wet = ctx.createGain();
		wet.gain.setValueAtTime(clamp(space.wetSend * wetBoost, .08, .95), ctx.currentTime);
		sourceOut.connect(panner);
		panner.connect(dry);
		panner.connect(wet);
		dry.connect(this.dryBus);
		wet.connect(this.wetBus);
	}
	randomNoiseOffset(buf, padSec) {
		if (!buf) return 0;
		const maxStart = Math.max(0, buf.duration - padSec - .05);
		return Math.random() * maxStart;
	}
	playLaneFoley(ctx, t, lane, kind, space, intensity) {
		const jitter = () => .88 + Math.random() * .24;
		switch (lane) {
			case "message": {
				const out = ctx.createGain();
				out.gain.setValueAtTime(1, t);
				this.routeSpatial(ctx, out, space, 1);
				if (this.brownBuf) {
					const src = ctx.createBufferSource();
					src.buffer = this.brownBuf;
					const bp = ctx.createBiquadFilter();
					bp.type = "bandpass";
					bp.frequency.setValueAtTime(860 * jitter() * space.airCutoffMul, t);
					bp.Q.setValueAtTime(1.8, t);
					const env = ctx.createGain();
					const peak = .22 * intensity;
					env.gain.setValueAtTime(1e-4, t);
					env.gain.linearRampToValueAtTime(peak, t + .004);
					env.gain.exponentialRampToValueAtTime(1e-4, t + .048);
					src.connect(bp);
					bp.connect(env);
					env.connect(out);
					src.start(t, this.randomNoiseOffset(this.brownBuf, .08), .065);
				}
				const osc = ctx.createOscillator();
				osc.type = "sine";
				const baseF = 165 * jitter();
				osc.frequency.setValueAtTime(baseF, t);
				osc.frequency.exponentialRampToValueAtTime(baseF * .62, t + .085);
				const bodyEnv = ctx.createGain();
				const bodyPeak = .14 * intensity;
				bodyEnv.gain.setValueAtTime(1e-4, t);
				bodyEnv.gain.linearRampToValueAtTime(bodyPeak, t + .003);
				bodyEnv.gain.exponentialRampToValueAtTime(1e-4, t + .115);
				osc.connect(bodyEnv);
				bodyEnv.connect(out);
				osc.start(t);
				osc.stop(t + .13);
				break;
			}
			case "private": {
				if (kind === 1059) {
					if (!this.pinkBuf) break;
					const out = ctx.createGain();
					out.gain.setValueAtTime(1, t);
					const intimateSpace = {
						...space,
						pan: space.pan * .72,
						dryGain: Math.min(1, space.dryGain * 1.08),
						wetSend: space.wetSend * .82
					};
					this.routeSpatial(ctx, out, intimateSpace, 1);
					const src = ctx.createBufferSource();
					src.buffer = this.pinkBuf;
					const bp = ctx.createBiquadFilter();
					bp.type = "bandpass";
					const f0 = 1850 * jitter() * space.airCutoffMul;
					bp.frequency.setValueAtTime(f0 * .84, t);
					bp.frequency.exponentialRampToValueAtTime(f0 * 1.16, t + .085);
					bp.frequency.exponentialRampToValueAtTime(f0 * .78, t + .22);
					bp.Q.setValueAtTime(3.2, t);
					const env = ctx.createGain();
					env.gain.setValueAtTime(1e-4, t);
					env.gain.linearRampToValueAtTime(.11 * intensity, t + .042);
					env.gain.exponentialRampToValueAtTime(1e-4, t + .22);
					src.connect(bp);
					bp.connect(env);
					env.connect(out);
					src.start(t, this.randomNoiseOffset(this.pinkBuf, .25), .24);
					break;
				}
				const out = ctx.createGain();
				out.gain.setValueAtTime(1, t);
				this.routeSpatial(ctx, out, space, 1.38);
				const lp = ctx.createBiquadFilter();
				lp.type = "lowpass";
				lp.frequency.setValueAtTime(240 * jitter(), t);
				lp.Q.setValueAtTime(.9, t);
				lp.connect(out);
				const osc = ctx.createOscillator();
				osc.type = "sine";
				const f0 = 112 * jitter();
				osc.frequency.setValueAtTime(f0, t);
				osc.frequency.exponentialRampToValueAtTime(62, t + .075);
				const env = ctx.createGain();
				env.gain.setValueAtTime(1e-4, t);
				env.gain.linearRampToValueAtTime(.18 * intensity, t + .009);
				env.gain.exponentialRampToValueAtTime(1e-4, t + .15);
				osc.connect(env);
				env.connect(lp);
				osc.start(t);
				osc.stop(t + .17);
				if (this.brownBuf) {
					const n = ctx.createBufferSource();
					n.buffer = this.brownBuf;
					const nEnv = ctx.createGain();
					nEnv.gain.setValueAtTime(1e-4, t);
					nEnv.gain.linearRampToValueAtTime(.09 * intensity, t + .012);
					nEnv.gain.exponentialRampToValueAtTime(1e-4, t + .095);
					n.connect(nEnv);
					nEnv.connect(lp);
					n.start(t, this.randomNoiseOffset(this.brownBuf, .12), .11);
				}
				break;
			}
			case "status": {
				if (!this.pinkBuf) break;
				const out = ctx.createGain();
				out.gain.setValueAtTime(1, t);
				this.routeSpatial(ctx, out, space, 1.28);
				const src = ctx.createBufferSource();
				src.buffer = this.pinkBuf;
				const bp = ctx.createBiquadFilter();
				bp.type = "bandpass";
				const f0 = 620 * jitter() * space.airCutoffMul;
				bp.frequency.setValueAtTime(f0 * .78, t);
				bp.frequency.exponentialRampToValueAtTime(f0 * 1.24, t + .14);
				bp.frequency.exponentialRampToValueAtTime(f0 * .72, t + .32);
				bp.Q.setValueAtTime(3.8, t);
				const env = ctx.createGain();
				env.gain.setValueAtTime(1e-4, t);
				env.gain.linearRampToValueAtTime(.075 * intensity, t + .08);
				env.gain.exponentialRampToValueAtTime(1e-4, t + .32);
				src.connect(bp);
				bp.connect(env);
				env.connect(out);
				src.start(t, this.randomNoiseOffset(this.pinkBuf, .36), .34);
				break;
			}
			case "typing": {
				if (!this.pinkBuf) break;
				const out = ctx.createGain();
				out.gain.setValueAtTime(1, t);
				this.routeSpatial(ctx, out, space, .75);
				const src = ctx.createBufferSource();
				src.buffer = this.pinkBuf;
				const bp = ctx.createBiquadFilter();
				bp.type = "bandpass";
				bp.frequency.setValueAtTime((1400 + Math.random() * 900) * space.airCutoffMul, t);
				bp.Q.setValueAtTime(2.6, t);
				const env = ctx.createGain();
				env.gain.setValueAtTime(1e-4, t);
				env.gain.linearRampToValueAtTime(.032 * intensity, t + .004);
				env.gain.exponentialRampToValueAtTime(1e-4, t + .032);
				src.connect(bp);
				bp.connect(env);
				env.connect(out);
				src.start(t, this.randomNoiseOffset(this.pinkBuf, .05), .04);
				break;
			}
			case "agent": {
				if (!this.whiteBuf) break;
				const out = ctx.createGain();
				out.gain.setValueAtTime(1, t);
				this.routeSpatial(ctx, out, space, .92);
				const grains = Math.random() < .55 ? 2 : 3;
				let offset = 0;
				for (let i = 0; i < grains; i++) {
					const gt = t + offset;
					const src = ctx.createBufferSource();
					src.buffer = this.whiteBuf;
					const bp = ctx.createBiquadFilter();
					bp.type = "bandpass";
					bp.frequency.setValueAtTime((2400 + Math.random() * 2100) * space.airCutoffMul, gt);
					bp.Q.setValueAtTime(4.8, gt);
					const env = ctx.createGain();
					const grainPeak = (.095 - i * .016) * intensity;
					const decay = .006 + Math.random() * .007;
					env.gain.setValueAtTime(1e-4, gt);
					env.gain.linearRampToValueAtTime(Math.max(.01, grainPeak), gt + .0012);
					env.gain.exponentialRampToValueAtTime(1e-4, gt + decay);
					src.connect(bp);
					bp.connect(env);
					env.connect(out);
					src.start(gt, this.randomNoiseOffset(this.whiteBuf, .03), decay + .01);
					offset += .019 + Math.random() * .028;
				}
				const wire = ctx.createOscillator();
				wire.type = "triangle";
				const wf = (1280 + Math.random() * 820) * space.airCutoffMul;
				wire.frequency.setValueAtTime(wf, t);
				wire.frequency.exponentialRampToValueAtTime(wf * .85, t + .024);
				const wEnv = ctx.createGain();
				wEnv.gain.setValueAtTime(1e-4, t);
				wEnv.gain.linearRampToValueAtTime(.022 * intensity, t + .0015);
				wEnv.gain.exponentialRampToValueAtTime(1e-4, t + .028);
				wire.connect(wEnv);
				wEnv.connect(out);
				wire.start(t);
				wire.stop(t + .035);
				break;
			}
			case "artifact": {
				const out = ctx.createGain();
				out.gain.setValueAtTime(1, t);
				this.routeSpatial(ctx, out, space, 1.3);
				const osc = ctx.createOscillator();
				osc.type = "sine";
				osc.frequency.setValueAtTime(104 * jitter(), t);
				osc.frequency.exponentialRampToValueAtTime(66, t + .19);
				const bEnv = ctx.createGain();
				bEnv.gain.setValueAtTime(1e-4, t);
				bEnv.gain.linearRampToValueAtTime(.16 * intensity, t + .014);
				bEnv.gain.exponentialRampToValueAtTime(1e-4, t + .24);
				osc.connect(bEnv);
				bEnv.connect(out);
				osc.start(t);
				osc.stop(t + .26);
				if (this.pinkBuf) {
					const src = ctx.createBufferSource();
					src.buffer = this.pinkBuf;
					const bp = ctx.createBiquadFilter();
					bp.type = "bandpass";
					const fStart = 480 * jitter() * space.airCutoffMul;
					bp.frequency.setValueAtTime(fStart, t);
					bp.frequency.exponentialRampToValueAtTime(fStart * 2.1, t + .16);
					bp.frequency.exponentialRampToValueAtTime(fStart * 1.25, t + .45);
					bp.Q.setValueAtTime(2.8, t);
					const env = ctx.createGain();
					env.gain.setValueAtTime(1e-4, t);
					env.gain.linearRampToValueAtTime(.11 * intensity, t + .085);
					env.gain.exponentialRampToValueAtTime(1e-4, t + .46);
					src.connect(bp);
					bp.connect(env);
					env.connect(out);
					src.start(t, this.randomNoiseOffset(this.pinkBuf, .5), .48);
				}
				break;
			}
			case "reaction": {
				if (!this.whiteBuf) break;
				const out = ctx.createGain();
				out.gain.setValueAtTime(1, t);
				this.routeSpatial(ctx, out, space, 1.15);
				const src = ctx.createBufferSource();
				src.buffer = this.whiteBuf;
				const bp = ctx.createBiquadFilter();
				bp.type = "bandpass";
				bp.frequency.setValueAtTime((3100 + Math.random() * 2100) * space.airCutoffMul, t);
				bp.Q.setValueAtTime(3.6, t);
				const env = ctx.createGain();
				env.gain.setValueAtTime(1e-4, t);
				env.gain.linearRampToValueAtTime(.075 * intensity, t + .0015);
				env.gain.exponentialRampToValueAtTime(1e-4, t + .018);
				src.connect(bp);
				bp.connect(env);
				env.connect(out);
				src.start(t, this.randomNoiseOffset(this.whiteBuf, .04), .025);
				break;
			}
		}
	}
	/**
	* Synthesize a spatial panning filament air-sweep synced to a causal bridge
	* traveling between two community neighborhoods.
	*/
	triggerBridge(br) {
		if (!this.ready || !this.ctx || !this.dryBus || !this.wetBus || !this.pinkBuf) return;
		const ctx = this.ctx;
		const now = ctx.currentTime + .01;
		const dist = Math.hypot(br.toX - br.fromX, br.toY - br.fromY);
		if (dist < .06) return;
		const dur = clamp(.42 + dist * .48, .45, .88);
		if (!this.bridgeGate.allow(now, "high", dur)) return;
		const pan0 = mapFieldToSpace(br.fromX, br.fromY).pan;
		const pan1 = mapFieldToSpace(br.toX, br.toY).pan;
		const src = ctx.createBufferSource();
		src.buffer = this.pinkBuf;
		const bp = ctx.createBiquadFilter();
		bp.type = "bandpass";
		const [f0, fPeak, fEnd, q] = this.bridgeFilterProfile(br.kind);
		bp.frequency.setValueAtTime(f0, now);
		bp.frequency.exponentialRampToValueAtTime(fPeak, now + dur * .45);
		bp.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
		bp.Q.setValueAtTime(q, now);
		const env = ctx.createGain();
		const peak = .084 * clamp(br.strength, .5, 1.2);
		env.gain.setValueAtTime(1e-4, now);
		env.gain.linearRampToValueAtTime(peak, now + Math.min(.11, dur * .25));
		env.gain.exponentialRampToValueAtTime(1e-4, now + dur);
		const panNode = this.createPanner(ctx, pan0);
		if ("pan" in panNode) {
			const sp = panNode;
			sp.pan.setValueAtTime(pan0, now);
			sp.pan.linearRampToValueAtTime(pan1, now + dur);
		}
		const dry = ctx.createGain();
		dry.gain.setValueAtTime(.45, now);
		const wet = ctx.createGain();
		wet.gain.setValueAtTime(.72, now);
		src.connect(bp);
		bp.connect(env);
		env.connect(panNode);
		panNode.connect(dry);
		panNode.connect(wet);
		dry.connect(this.dryBus);
		wet.connect(this.wetBus);
		src.start(now, this.randomNoiseOffset(this.pinkBuf, dur + .05), dur + .04);
	}
	bridgeFilterProfile(kind) {
		switch (kind) {
			case "citation": return [
				520,
				1180,
				620,
				6.2
			];
			case "agent-owner": return [
				680,
				1620,
				880,
				6.8
			];
			case "actor": return [
				240,
				480,
				290,
				4.8
			];
			case "mention": return [
				420,
				920,
				520,
				5.6
			];
			default: return [
				360,
				780,
				460,
				5.4
			];
		}
	}
	onVisibility = () => {
		const ctx = this.ctx;
		if (!ctx || this._disposed) return;
		if (document.hidden) ctx.suspend();
		else if (this._enabled) ctx.resume();
	};
	dispose() {
		this._disposed = true;
		this._enabled = false;
		this.clearUnlockHook();
		if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
		if (this.suspendTimer) {
			clearTimeout(this.suspendTimer);
			this.suspendTimer = null;
		}
		if (this.bed) {
			this.bed.stop();
			this.bed = null;
		}
		const ctx = this.ctx;
		this.ctx = null;
		this.masterGain = null;
		this.dryBus = null;
		this.wetBus = null;
		this.bedBus = null;
		this.whiteBuf = null;
		this.pinkBuf = null;
		this.brownBuf = null;
		if (ctx && ctx.state !== "closed") ctx.close();
		this.subs.clear();
	}
};
// src/art-resonator-field-webgpu.ts
var MW = 800;
var MH = 500;
var MAX_CANVAS_W = 1280;
var MAX_CANVAS_H = 820;
var AGENT_COUNT = 12e4;
var ATTRACTOR_SLOTS = 14;
var PULSE_SLOTS = 8;
var BRIDGE_SLOTS = 16;
var HOTSPOT_SLOTS = 18;
var HOTSPOT_TTL_MS = 28e3;
var WARMUP_STEPS = 105;
var LANE_HEX = {
	message: "#f0f4ff",
	artifact: "#5cc2ff",
	reaction: "#ff9a44",
	status: "#ffd678",
	private: "#b47cff",
	agent: "#f5be4f",
	typing: "#5cd8ff",
	pulse: "#78aaff"
};
var LANE_HEX_LIGHT = {
	message: "#1b3358",
	artifact: "#0b74b8",
	reaction: "#cc5a14",
	status: "#a6750c",
	private: "#6c3bc0",
	agent: "#b57206",
	typing: "#0c7ea8",
	pulse: "#2a5699"
};
var FULLSCREEN_VS = `
struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
@vertex fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(
    vec2(-1.0, -1.0),
    vec2( 3.0, -1.0),
    vec2(-1.0,  3.0)
  );
  var o: VSOut;
  o.pos = vec4(p[vid], 0.0, 1.0);
  o.uv = vec2(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}
`;
var FIELD_AGENT_WGSL = `
struct Agent {
  x: f32,
  y: f32,
  ang: f32,
  kind: f32,
};

struct FParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  dtScale: f32,
  heroEnergy: f32,
  bridgePull: f32,
  _p2: f32,
};

struct Attractor {
  x: f32,
  y: f32,
  str: f32,
  kind: f32,
};

struct Bridge {
  p0: vec2<f32>,
  p1: vec2<f32>,
  ctrl: vec2<f32>,
  prog: f32,
  amp: f32,
  col: vec3<f32>,
  kind: f32,
};

@group(0) @binding(0) var<storage, read_write> agents: array<Agent>;
@group(0) @binding(1) var<storage, read_write> trail: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: FParams;
@group(0) @binding(3) var<storage, read> attractors: array<Attractor>;
@group(0) @binding(4) var<storage, read> bridges: array<Bridge>;

fn evalBezier(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  let mt = 1.0 - t;
  return mt * mt * p0 + 2.0 * mt * t * c + t * t * p1;
}

fn evalBezierTan(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  return 2.0 * (1.0 - t) * (c - p0) + 2.0 * t * (p1 - c);
}

fn hash(n: u32) -> f32 {
  var x = n;
  x = (x ^ 61u) ^ (x >> 16u);
  x = x + (x << 3u);
  x = x ^ (x >> 4u);
  x = x * 0x27d4eb2du;
  x = x ^ (x >> 15u);
  return f32(x) / 4294967295.0;
}

// Goldilocks peak-preferred sensor: peaks cleanly at raw ~ 2.36 so slender
// luminous filaments stay razor-crisp while over-packed trunks softly deflect
// surplus agents into open dark chambers.
fn sampleTrail(px: f32, py: f32, iw: i32, ih: i32) -> f32 {
  let ix = clamp(i32(px), 0, iw - 1);
  let iy = clamp(i32(py), 0, ih - 1);
  let t = trail[u32(iy * iw + ix)];
  let raw = t.r + t.g + t.b;
  return raw / (1.0 + 0.19 * raw * raw);
}

@compute @workgroup_size(128)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= u32(u.count)) { return; }
  let iw = i32(u.w);
  let ih = i32(u.h);
  var a = agents[idx];

  let sDist = 10.0;
  let sAng = 0.48;
  let vF = sampleTrail(a.x + cos(a.ang) * sDist, a.y + sin(a.ang) * sDist, iw, ih);
  let vL = sampleTrail(a.x + cos(a.ang - sAng) * sDist, a.y + sin(a.ang - sAng) * sDist, iw, ih);
  let vR = sampleTrail(a.x + cos(a.ang + sAng) * sDist, a.y + sin(a.ang + sAng) * sDist, iw, ih);

  let tickSeed = idx * 1973u + u32(u.time * 1000.0);
  let rnd = hash(tickSeed);
  let turn = 0.34 * u.dtScale;
  if (vF > vL && vF > vR) {
    a.ang += (rnd - 0.5) * 0.055 * u.dtScale;
  } else if (vL > vR) {
    a.ang -= turn * (0.7 + 0.45 * rnd);
  } else if (vR > vL) {
    a.ang += turn * (0.7 + 0.45 * rnd);
  } else {
    a.ang += (rnd - 0.5) * 0.52 * u.dtScale;
  }

  // Gentle interior explorer renewal keeps open dark chambers sprouting fresh slender threads
  if (rnd < 0.0018 * u.dtScale) {
    let rx = hash(tickSeed ^ 0x9e3779b9u);
    let ry = hash(tickSeed ^ 0x7f4a7c15u);
    let ra = hash(tickSeed ^ 0x517cc1b7u);
    let angR = rx * 6.2831853;
    let radR = sqrt(ry) * 0.88;
    a.x = u.w * (0.5 + cos(angR) * radR * 0.47);
    a.y = u.h * (0.5 + sin(angR) * radR * 0.45);
    a.ang = ra * 6.2831853;
  }

  // Soft tangential orbital current around recent live event hubs:
  // +1.38 rad (~79 deg) braids filaments smoothly around activity without
  // ever pulling them radially into dense tangled knots.
  let uv = vec2(a.x / u.w, a.y / u.h);
  let aspect = u.w / u.h;
  for (var k: u32 = 0u; k < 14u; k = k + 1u) {
    let at = attractors[k];
    if (at.str <= 0.02) { continue; }
    let d = vec2(at.x - uv.x, at.y - uv.y);
    let dist2 = dot(d, d) + 0.045;
    if (dist2 < 0.14) {
      let swirlAng = atan2(d.y, d.x) + 1.38;
      let diff = atan2(sin(swirlAng - a.ang), cos(swirlAng - a.ang));
      a.ang += diff * min(0.09, (at.str * 0.0065 / dist2)) * u.dtScale;
    }
  }

  // Purely tangential laminar alignment along active curved relational corridors
  // (zero radial convergence so veins stay slender and never clump into white blotches)
  if (u.bridgePull > 0.001) {
    for (var bIdx: u32 = 0u; bIdx < 16u; bIdx = bIdx + 1u) {
      let br = bridges[bIdx];
      if (br.amp <= 0.02) { continue; }
      let roughD = vec2((uv.x - br.ctrl.x) * aspect, uv.y - br.ctrl.y);
      if (dot(roughD, roughD) > 0.42) { continue; }

      var bestD2 = 999.0;
      var bestT = 0.5;
      for (var s: i32 = 0; s < 5; s = s + 1) {
        let t = (f32(s) + 0.5) * 0.2;
        let pt = evalBezier(br.p0, br.ctrl, br.p1, t);
        let dv = vec2((uv.x - pt.x) * aspect, uv.y - pt.y);
        let d2 = dot(dv, dv);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestT = t;
        }
      }
      if (bestD2 < 0.0065) {
        let tanV = evalBezierTan(br.p0, br.ctrl, br.p1, bestT);
        let flow = normalize(tanV + vec2(0.0001, 0.0));
        let targetAng = atan2(flow.y, flow.x);
        var diff = atan2(sin(targetAng - a.ang), cos(targetAng - a.ang));
        if (abs(diff) > 1.570796) {
          let revAng = targetAng + 3.1415926;
          diff = atan2(sin(revAng - a.ang), cos(revAng - a.ang)) * 0.55;
        }
        let w = exp(-bestD2 / 0.0020) * br.amp * u.bridgePull;
        a.ang += diff * min(0.075, w) * u.dtScale;
      }
    }
  }

  let speed = 1.44 * u.dtScale;
  a.x += cos(a.ang) * speed;
  a.y += sin(a.ang) * speed;

  // Smooth super-elliptical organic containment keeps threads floating gracefully
  // inside the pitch-black frame with zero rectangular wall rails or corner whiskers
  let nx = (a.x / u.w - 0.5) * 1.92;
  let ny = (a.y / u.h - 0.5) * 1.96;
  let edgeMetric = pow(abs(nx), 3.6) + pow(abs(ny), 3.6);
  if (edgeMetric > 0.68) {
    let strength = min(0.55, (edgeMetric - 0.68) * 0.46) * u.dtScale;
    let inAng = atan2(-ny, -nx) + (rnd - 0.5) * 0.42;
    let diff = atan2(sin(inAng - a.ang), cos(inAng - a.ang));
    a.ang += diff * strength;
  }
  if (a.x < 10.0 || a.x >= u.w - 10.0 || a.y < 10.0 || a.y >= u.h - 10.0) {
    let toIn = atan2(u.h * 0.5 - a.y, u.w * 0.5 - a.x);
    a.ang = toIn + (rnd - 0.5) * 1.0;
    a.x = clamp(a.x, 12.0, u.w - 12.0);
    a.y = clamp(a.y, 12.0, u.h - 12.0);
  }
  agents[idx] = a;

  let ix = clamp(i32(a.x), 0, iw - 1);
  let iy = clamp(i32(a.y), 0, ih - 1);
  let cell = u32(iy * iw + ix);
  let depScale = u.dtScale;
  var dep = vec4(0.062, 0.105, 0.148, 0.0) * depScale; // crisp pearl-silver
  if (a.kind > 0.5 && a.kind < 1.5) {
    dep = vec4(0.158, 0.105, 0.032, 0.0) * depScale;   // subtle champagne warmth
  } else if (a.kind >= 1.5) {
    dep = vec4(0.104, 0.056, 0.158, 0.0) * depScale;   // subtle moonlit violet
  }
  trail[cell] = min(vec4(3.4), trail[cell] + dep);
}
`;
var FIELD_DIFFUSE_WGSL = `
struct FParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  dtScale: f32,
  heroEnergy: f32,
  bridgePull: f32,
  _p2: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

struct Bridge {
  p0: vec2<f32>,
  p1: vec2<f32>,
  ctrl: vec2<f32>,
  prog: f32,
  amp: f32,
  col: vec3<f32>,
  kind: f32,
};

@group(0) @binding(0) var<storage, read> trailIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> trailOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: FParams;
@group(0) @binding(3) var<storage, read> pulses: array<HeroPulse>;
@group(0) @binding(4) var<storage, read> bridges: array<Bridge>;

fn evalBezier(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  let mt = 1.0 - t;
  return mt * mt * p0 + 2.0 * mt * t * c + t * t * p1;
}

@compute @workgroup_size(16, 16)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let iw = i32(u.w);
  let ih = i32(u.h);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= iw || y >= ih) { return; }

  var sum = vec4(0.0);
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let sx = clamp(x + dx, 0, iw - 1);
      let sy = clamp(y + dy, 0, ih - 1);
      let wt = select(0.5, 4.0, dx == 0 && dy == 0);
      sum += trailIn[u32(sy * iw + sx)] * wt;
    }
  }
  let evap = pow(0.934, u.dtScale);
  var val = (sum / 8.0) * evap;

  // Whisper-thin scent seed at fresh event birth so nearby filaments organically bridge
  let uv = vec2((f32(x) + 0.5) / u.w, (f32(y) + 0.5) / u.h);
  let aspect = u.w / u.h;
  for (var k: u32 = 0u; k < 8u; k = k + 1u) {
    let p = pulses[k];
    if (p.colAmp.w <= 0.02 || p.posRad.w > 0.22) { continue; }
    let d = vec2((uv.x - p.posRad.x) * aspect, uv.y - p.posRad.y);
    let dist2 = dot(d, d);
    if (dist2 < 0.00024) {
      let seed = exp(-dist2 / 0.000042) * (1.0 - p.posRad.w * 4.5) * p.colAmp.w * 0.055 * u.dtScale;
      val = min(vec4(3.4), val + vec4(p.colAmp.rgb * seed, 0.0));
    }
  }

  // Traveling Goldilocks-capped chemotaxis pheromone head along curved relational bridges
  if (u.bridgePull > 0.001) {
    for (var bIdx: u32 = 0u; bIdx < 16u; bIdx = bIdx + 1u) {
      let br = bridges[bIdx];
      if (br.amp <= 0.02 || br.prog > 1.05) { continue; }
      let head = evalBezier(br.p0, br.ctrl, br.p1, clamp(br.prog, 0.0, 1.0));
      let dh = vec2((uv.x - head.x) * aspect, uv.y - head.y);
      let d2 = dot(dh, dh);
      if (d2 < 0.00038) {
        let curRaw = val.r + val.g + val.b;
        let headroom = clamp(1.0 - curRaw / 2.2, 0.0, 1.0);
        let seed = exp(-d2 / 0.000072) * br.amp * 0.075 * headroom * u.dtScale;
        val = min(vec4(3.4), val + vec4(br.col * seed, 0.0));
      }
    }
  }

  trailOut[u32(y * iw + x)] = val;
}
`;
var FIELD_RENDER_WGSL = FULLSCREEN_VS + `
struct FParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  dtScale: f32,
  heroEnergy: f32,
  bridgePull: f32,
  lightMix: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

struct Bridge {
  p0: vec2<f32>,
  p1: vec2<f32>,
  ctrl: vec2<f32>,
  prog: f32,
  amp: f32,
  col: vec3<f32>,
  kind: f32,
};

@group(0) @binding(0) var<storage, read> trail: array<vec4<f32>>;
@group(0) @binding(1) var<uniform> u: FParams;
@group(0) @binding(2) var<storage, read> pulses: array<HeroPulse>;
@group(0) @binding(3) var<storage, read> bridges: array<Bridge>;

fn evalBezier(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  let mt = 1.0 - t;
  return mt * mt * p0 + 2.0 * mt * t * c + t * t * p1;
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

// Map dark-mode luminous HDR colors into rich mineral ink pigments on archival paper
fn toMineralInk(c: vec3<f32>) -> vec3<f32> {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  let sat = (mx - mn) / max(mx, 0.001);
  let norm = c / max(mx, 0.001);
  // Chromatic signals become deep watercolor pigments; near-white silver becomes Prussian cobalt-slate
  let chromatic = clamp(pow(norm, vec3(1.85)) * 0.68, vec3(0.04), vec3(0.76));
  let prussian = vec3(0.11, 0.27, 0.52);
  return mix(prussian, chromatic, smoothstep(0.08, 0.34, sat));
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let iw = i32(u.w);
  let ih = i32(u.h);
  let fx = clamp(inp.uv.x * (u.w - 1.0), 0.0, u.w - 1.001);
  let fy = clamp(inp.uv.y * (u.h - 1.0), 0.0, u.h - 1.001);
  let x0 = i32(floor(fx));
  let y0 = i32(floor(fy));
  let x1 = min(x0 + 1, iw - 1);
  let y1 = min(y0 + 1, ih - 1);
  let tx = fx - f32(x0);
  let ty = fy - f32(y0);
  let raw = mix(
    mix(trail[u32(y0 * iw + x0)].rgb, trail[u32(y0 * iw + x1)].rgb, tx),
    mix(trail[u32(y1 * iw + x0)].rgb, trail[u32(y1 * iw + x1)].rgb, tx),
    ty
  );

  let energy = raw.r + raw.g + raw.b;
  let naturalHue = raw / max(energy, 0.001);
  // Signature luminous pearl-silver-white threads with a hint of natural warmth
  let hue = mix(vec3(0.955, 0.97, 1.0), naturalHue * 1.05, 0.20);

  // Filmic HDR filament curve: smoky delicate silver halo around razor-bright ivory cores
  let mappedE = 1.0 - exp(-energy * 0.44);
  let aura = pow(mappedE, 1.95);
  let core = pow(mappedE, 5.0);

  // Vein-masked spectral waves: ONLY illuminate existing threads so background space stays pure
  let aspect = u.w / u.h;
  var pulseGlow = vec3(0.0);
  var lightTintSum = vec3(0.0);
  var lightTintWt = 0.0;
  if (mappedE > 0.03) {
    for (var k: u32 = 0u; k < 8u; k = k + 1u) {
      let p = pulses[k];
      let amp = p.colAmp.w;
      if (amp <= 0.005) { continue; }
      let d = vec2((inp.uv.x - p.posRad.x) * aspect, inp.uv.y - p.posRad.y);
      let dist = length(d);
      let band = exp(-pow((dist - p.posRad.z) / 0.058, 2.0));
      let hub = exp(-dist * dist / 0.0068) * (1.0 - p.posRad.w * 0.72);
      let wave = max(band, hub * 0.80);
      if (wave > 0.01) {
        let pCol = mix(vec3(1.0, 0.99, 0.96), p.colAmp.rgb * 1.4, 0.68);
        pulseGlow += pCol * wave * amp * (aura * 1.55 + core * 1.95);
        if (u.lightMix > 0.001) {
          let lw = wave * amp * 1.15;
          lightTintSum += toMineralInk(p.colAmp.rgb) * lw;
          lightTintWt += lw;
        }
      }
    }

    // Vein-masked traveling signal packet racing along curved causal bridges
    if (u.bridgePull > 0.001) {
      for (var bIdx: u32 = 0u; bIdx < 16u; bIdx = bIdx + 1u) {
        let br = bridges[bIdx];
        if (br.amp <= 0.01) { continue; }
        var bWave = 0.0;
        for (var s: i32 = 0; s < 4; s = s + 1) {
          let tt = br.prog - f32(s) * 0.075;
          if (tt < -0.02 || tt > 1.02) { continue; }
          let pt = evalBezier(br.p0, br.ctrl, br.p1, clamp(tt, 0.0, 1.0));
          let dv = vec2((inp.uv.x - pt.x) * aspect, inp.uv.y - pt.y);
          let fall = exp(-dot(dv, dv) / (0.0011 + f32(s) * 0.00045)) * (1.0 - f32(s) * 0.22);
          bWave = max(bWave, fall);
        }
        if (bWave > 0.01) {
          let bCol = mix(vec3(1.0, 0.99, 0.96), br.col * 1.38, 0.72);
          pulseGlow += bCol * bWave * br.amp * (aura * 1.45 + core * 2.15);
          if (u.lightMix > 0.001) {
            let lw = bWave * br.amp * 1.35;
            lightTintSum += toMineralInk(br.col) * lw;
            lightTintWt += lw;
          }
        }
      }
    }
  }

  let bg = vec3(0.002, 0.003, 0.005);
  var darkRaw = bg
    + hue * aura * 1.52
    + vec3(1.0, 0.985, 0.95) * core * 1.05
    + pulseGlow;
  let vig = 1.0 - 0.26 * smoothstep(0.60, 1.40, length((inp.uv - 0.5) * 2.0));
  let darkOut = aces(darkRaw * vig);

  if (u.lightMix <= 0.001) {
    return vec4(darkOut, 1.0);
  }

  // Archival sumi-ink & mineral pigment on warm gallery alabaster paper
  let paperBg = vec3(0.964, 0.960, 0.950);
  let paperVig = 1.0 - 0.032 * smoothstep(0.55, 1.40, length((inp.uv - 0.5) * 2.0));
  let ground = paperBg * paperVig;

  let inkWash = pow(mappedE, 1.74);
  let inkSpine = pow(mappedE, 3.4);
  let warmBias = clamp(naturalHue.r - naturalHue.b, 0.0, 1.0);
  let baseInk = mix(vec3(0.085, 0.102, 0.138), vec3(0.18, 0.13, 0.085), warmBias * 0.40);

  let pigment = lightTintSum / max(lightTintWt, 0.001);
  let dyeMix = clamp(lightTintWt * 0.82, 0.0, 0.90);
  let veinInk = mix(baseInk, pigment, dyeMix);
  let inkAlpha = clamp(
    inkWash * 0.72 + inkSpine * 0.52 + min(0.26, lightTintWt * 0.24) * mappedE,
    0.0,
    0.94
  );
  let lightOut = mix(ground, veinInk, inkAlpha);

  return vec4(mix(darkOut, lightOut, u.lightMix), 1.0);
}
`;
var ResonatorFieldEngine = class ResonatorFieldEngine {
	canvas;
	device;
	ctx;
	pAgent;
	pDiff;
	pRen;
	agentBuf;
	tBufA;
	tBufB;
	uniBuf;
	attBuf;
	pulseBuf;
	bridgeBuf;
	bgA_A;
	bgD_A2B;
	bgA_B;
	bgD_B2A;
	bgRenA;
	bgRenB;
	attractors = [];
	pulses = [];
	bridges = [];
	hotspots = [];
	attUpload = /* @__PURE__ */ new Float32Array(56);
	pulseUpload = /* @__PURE__ */ new Float32Array(64);
	bridgeUpload = /* @__PURE__ */ new Float32Array(192);
	uniUpload = /* @__PURE__ */ new Float32Array(8);
	nextHeroAttractor = 0;
	nextPulse = 0;
	nextBridge = 0;
	hasActiveBridges = false;
	lightMix = 0;
	lightTarget = 0;
	lastPresenceMs = 0;
	lastTypingMs = 0;
	heroEnergy = 0;
	stepParity = 0;
	width = MW;
	height = MH;
	simTime = 0;
	lastNow = 0;
	lastFrameMs = 0;
	destroyed = false;
	constructor(canvas, device, ctx, format) {
		this.canvas = canvas;
		this.device = device;
		this.ctx = ctx;
		const agentMod = device.createShaderModule({ code: FIELD_AGENT_WGSL });
		const diffMod = device.createShaderModule({ code: FIELD_DIFFUSE_WGSL });
		const renMod = device.createShaderModule({ code: FIELD_RENDER_WGSL });
		this.pAgent = device.createComputePipeline({
			layout: "auto",
			compute: {
				module: agentMod,
				entryPoint: "cs_main"
			}
		});
		this.pDiff = device.createComputePipeline({
			layout: "auto",
			compute: {
				module: diffMod,
				entryPoint: "cs_main"
			}
		});
		this.pRen = device.createRenderPipeline({
			layout: "auto",
			vertex: {
				module: renMod,
				entryPoint: "vs_main"
			},
			fragment: {
				module: renMod,
				entryPoint: "fs_main",
				targets: [{ format }]
			},
			primitive: { topology: "triangle-list" }
		});
		this.agentBuf = device.createBuffer({
			size: AGENT_COUNT * 4 * 4,
			usage: 136
		});
		const trailBytes = MW * MH * 16;
		this.tBufA = device.createBuffer({
			size: trailBytes,
			usage: 136
		});
		this.tBufB = device.createBuffer({
			size: trailBytes,
			usage: 136
		});
		this.uniBuf = device.createBuffer({
			size: 32,
			usage: 72
		});
		this.attBuf = device.createBuffer({
			size: 224,
			usage: 136
		});
		this.pulseBuf = device.createBuffer({
			size: 256,
			usage: 136
		});
		this.bridgeBuf = device.createBuffer({
			size: 768,
			usage: 136
		});
		this.bgA_A = device.createBindGroup({
			layout: this.pAgent.getBindGroupLayout(0),
			entries: [
				{
					binding: 0,
					resource: { buffer: this.agentBuf }
				},
				{
					binding: 1,
					resource: { buffer: this.tBufA }
				},
				{
					binding: 2,
					resource: { buffer: this.uniBuf }
				},
				{
					binding: 3,
					resource: { buffer: this.attBuf }
				},
				{
					binding: 4,
					resource: { buffer: this.bridgeBuf }
				}
			]
		});
		this.bgD_A2B = device.createBindGroup({
			layout: this.pDiff.getBindGroupLayout(0),
			entries: [
				{
					binding: 0,
					resource: { buffer: this.tBufA }
				},
				{
					binding: 1,
					resource: { buffer: this.tBufB }
				},
				{
					binding: 2,
					resource: { buffer: this.uniBuf }
				},
				{
					binding: 3,
					resource: { buffer: this.pulseBuf }
				},
				{
					binding: 4,
					resource: { buffer: this.bridgeBuf }
				}
			]
		});
		this.bgA_B = device.createBindGroup({
			layout: this.pAgent.getBindGroupLayout(0),
			entries: [
				{
					binding: 0,
					resource: { buffer: this.agentBuf }
				},
				{
					binding: 1,
					resource: { buffer: this.tBufB }
				},
				{
					binding: 2,
					resource: { buffer: this.uniBuf }
				},
				{
					binding: 3,
					resource: { buffer: this.attBuf }
				},
				{
					binding: 4,
					resource: { buffer: this.bridgeBuf }
				}
			]
		});
		this.bgD_B2A = device.createBindGroup({
			layout: this.pDiff.getBindGroupLayout(0),
			entries: [
				{
					binding: 0,
					resource: { buffer: this.tBufB }
				},
				{
					binding: 1,
					resource: { buffer: this.tBufA }
				},
				{
					binding: 2,
					resource: { buffer: this.uniBuf }
				},
				{
					binding: 3,
					resource: { buffer: this.pulseBuf }
				},
				{
					binding: 4,
					resource: { buffer: this.bridgeBuf }
				}
			]
		});
		this.bgRenA = device.createBindGroup({
			layout: this.pRen.getBindGroupLayout(0),
			entries: [
				{
					binding: 0,
					resource: { buffer: this.tBufA }
				},
				{
					binding: 1,
					resource: { buffer: this.uniBuf }
				},
				{
					binding: 2,
					resource: { buffer: this.pulseBuf }
				},
				{
					binding: 3,
					resource: { buffer: this.bridgeBuf }
				}
			]
		});
		this.bgRenB = device.createBindGroup({
			layout: this.pRen.getBindGroupLayout(0),
			entries: [
				{
					binding: 0,
					resource: { buffer: this.tBufB }
				},
				{
					binding: 1,
					resource: { buffer: this.uniBuf }
				},
				{
					binding: 2,
					resource: { buffer: this.pulseBuf }
				},
				{
					binding: 3,
					resource: { buffer: this.bridgeBuf }
				}
			]
		});
		for (let i = 0; i < ATTRACTOR_SLOTS; i++) this.attractors.push({
			x: .5,
			y: .5,
			str: 0,
			kind: 0,
			hold: 0,
			isAmbient: i >= 12
		});
		for (let i = 0; i < PULSE_SLOTS; i++) this.pulses.push({
			x: .5,
			y: .5,
			maxRad: .36,
			age: 1,
			life: 1,
			amp: 0,
			r: 1,
			g: 1,
			b: 1
		});
		for (let i = 0; i < BRIDGE_SLOTS; i++) this.bridges.push({
			p0x: .5,
			p0y: .5,
			p1x: .5,
			p1y: .5,
			cx: .5,
			cy: .5,
			age: 1,
			life: 1,
			amp: 0,
			r: 1,
			g: 1,
			b: 1,
			kind: 0
		});
		this.reseed(2026);
	}
	static async create(canvas) {
		if (!navigator.gpu) throw new Error("WebGPU unavailable");
		const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
		if (!adapter) throw new Error("No Metal GPU adapter");
		const device = await adapter.requestDevice();
		const ctx = canvas.getContext("webgpu");
		if (!ctx) throw new Error("Could not acquire WebGPU context");
		const format = navigator.gpu.getPreferredCanvasFormat();
		ctx.configure({
			device,
			format,
			alphaMode: "opaque"
		});
		return new ResonatorFieldEngine(canvas, device, ctx, format);
	}
	resize(cssW, cssH, dpr) {
		if (this.destroyed) return;
		const scale = Math.min(Math.max(dpr || 1, 1), 2);
		let w = Math.max(320, Math.round(cssW * scale));
		let h = Math.max(200, Math.round(cssH * scale));
		const clampRatio = Math.min(1, MAX_CANVAS_W / w, MAX_CANVAS_H / h);
		w = Math.max(320, Math.round(w * clampRatio));
		h = Math.max(200, Math.round(h * clampRatio));
		if (w !== this.width || h !== this.height || this.canvas.width !== w || this.canvas.height !== h) {
			this.width = w;
			this.height = h;
			this.canvas.width = w;
			this.canvas.height = h;
		}
	}
	reseed(seedInit = 2026) {
		if (this.destroyed) return;
		let seed = seedInit >>> 0 || 2026;
		const rand = () => {
			seed = Math.imul(seed, 1664525) + 0x3c6ef35f >>> 0;
			return seed / 4294967296;
		};
		const agentsInit = new Float32Array(AGENT_COUNT * 4);
		for (let i = 0; i < AGENT_COUNT; i++) {
			const o = i * 4;
			const angR = rand() * Math.PI * 2;
			const radR = Math.sqrt(rand()) * .86;
			agentsInit[o] = MW * (.5 + Math.cos(angR) * radR * .48);
			agentsInit[o + 1] = MH * (.5 + Math.sin(angR) * radR * .46);
			agentsInit[o + 2] = rand() * Math.PI * 2;
			agentsInit[o + 3] = i % 10 < 5 ? 0 : i % 10 < 8 ? 1 : 2;
		}
		this.device.queue.writeBuffer(this.agentBuf, 0, agentsInit);
		const clearEnc = this.device.createCommandEncoder();
		clearEnc.clearBuffer(this.tBufA);
		clearEnc.clearBuffer(this.tBufB);
		this.device.queue.submit([clearEnc.finish()]);
		this.uploadBuffers(0);
		for (let s = 0; s < WARMUP_STEPS; s++) {
			this.simTime += .01667;
			this.uniUpload[0] = MW;
			this.uniUpload[1] = MH;
			this.uniUpload[2] = this.simTime;
			this.uniUpload[3] = AGENT_COUNT;
			this.uniUpload[4] = 1;
			this.uniUpload[5] = 0;
			this.uniUpload[6] = 0;
			this.uniUpload[7] = 0;
			this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
			const enc = this.device.createCommandEncoder();
			const useA = this.stepParity === 0;
			this.stepParity = 1 - this.stepParity;
			const c1 = enc.beginComputePass();
			c1.setPipeline(this.pAgent);
			c1.setBindGroup(0, useA ? this.bgA_A : this.bgA_B);
			c1.dispatchWorkgroups(Math.ceil(AGENT_COUNT / 128));
			c1.end();
			const c2 = enc.beginComputePass();
			c2.setPipeline(this.pDiff);
			c2.setBindGroup(0, useA ? this.bgD_A2B : this.bgD_B2A);
			c2.dispatchWorkgroups(Math.ceil(MW / 16), Math.ceil(MH / 16));
			c2.end();
			this.device.queue.submit([enc.finish()]);
		}
	}
	recordHotspot(sig, sx, sy, nowWall) {
		const color = LANE_HEX[sig.lane] ?? "#f0f4ff";
		for (let i = 0; i < this.hotspots.length; i++) {
			const h = this.hotspots[i];
			const dx = h.x - sx;
			const dy = h.y - sy;
			if (dx * dx + dy * dy < .0085 && h.label === sig.label) {
				h.x = h.x * .7 + sx * .3;
				h.y = h.y * .7 + sy * .3;
				h.updatedAt = nowWall;
				h.hits += 1;
				return;
			}
		}
		const entry = {
			x: sx,
			y: sy,
			lane: sig.lane,
			label: sig.label,
			color,
			isPrivate: sig.isPrivate,
			createdAt: nowWall,
			updatedAt: nowWall,
			hits: 1
		};
		if (this.hotspots.length < HOTSPOT_SLOTS) this.hotspots.push(entry);
		else {
			let oldestIdx = 0;
			for (let i = 1; i < this.hotspots.length; i++) if (this.hotspots[i].updatedAt < this.hotspots[oldestIdx].updatedAt) oldestIdx = i;
			this.hotspots[oldestIdx] = entry;
		}
	}
	/** Pure-JS O(1) lookup for soft spatial hover tooltips (zero GPU readbacks). */
	getHotspotAt(u, v, nowWall = Date.now(), maxRadius = .135) {
		const aspect = MW / MH;
		let best = null;
		let bestScore = 1e400;
		for (let i = 0; i < this.hotspots.length; i++) {
			const h = this.hotspots[i];
			const age = nowWall - h.updatedAt;
			if (age > HOTSPOT_TTL_MS || age < 0) continue;
			const dx = (u - h.x) * aspect;
			const dy = v - h.y;
			const dist = Math.hypot(dx, dy);
			if (dist > maxRadius) continue;
			const freshness = Math.max(.05, 1 - age / HOTSPOT_TTL_MS);
			const score = dist - freshness * .018;
			if (score < bestScore) {
				bestScore = score;
				best = {
					x: h.x,
					y: h.y,
					lane: h.lane,
					label: h.label,
					color: this.lightTarget >= .5 ? LANE_HEX_LIGHT[h.lane] ?? "#1b3358" : h.color,
					isPrivate: h.isPrivate,
					createdAt: h.createdAt,
					updatedAt: h.updatedAt,
					hits: h.hits,
					freshness,
					distance: dist
				};
			}
		}
		return best;
	}
	injectSignal(sig) {
		if (this.destroyed) return;
		const nowPerf = performance.now();
		const nowWall = Date.now();
		const sx = Math.max(.11, Math.min(.89, sig.seedX));
		const sy = Math.max(.11, Math.min(.89, sig.seedY));
		if (sig.priority === "ambient") {
			if (sig.lane === "pulse" || sig.kind === 20001 || sig.kind === 20003) {
				if (nowPerf - this.lastPresenceMs < 950) return;
				this.lastPresenceMs = nowPerf;
				const slot = this.attractors[12];
				slot.x = sx;
				slot.y = sy;
				slot.str = Math.min(.32, Math.max(slot.str, .18));
				slot.kind = 0;
				slot.hold = .5;
			} else {
				if (nowPerf - this.lastTypingMs < 420) return;
				this.lastTypingMs = nowPerf;
				const slot = this.attractors[13];
				slot.x = sx;
				slot.y = sy;
				slot.str = Math.min(.42, Math.max(slot.str, .24));
				slot.kind = sig.isPrivate ? 2 : 0;
				slot.hold = .65;
				this.recordHotspot(sig, sx, sy, nowWall);
			}
			return;
		}
		this.heroEnergy = Math.min(1, this.heroEnergy + .28);
		this.recordHotspot(sig, sx, sy, nowWall);
		let chosen = null;
		for (let i = 0; i < 12; i++) {
			const a = this.attractors[i];
			const dx = a.x - sx;
			const dy = a.y - sy;
			if (dx * dx + dy * dy < .006) {
				chosen = a;
				break;
			}
		}
		if (!chosen) {
			chosen = this.attractors[this.nextHeroAttractor];
			this.nextHeroAttractor = (this.nextHeroAttractor + 1) % 12;
			chosen.x = sx;
			chosen.y = sy;
		}
		const boost = sig.lane === "artifact" || sig.lane === "agent" ? .92 : sig.lane === "private" || sig.lane === "message" ? .86 : .74;
		chosen.str = Math.min(1.15, Math.max(chosen.str, .58) + boost * .24);
		chosen.kind = sig.lane === "agent" ? 1 : sig.lane === "private" ? 2 : 0;
		chosen.hold = 1.65;
		const p = this.pulses[this.nextPulse];
		this.nextPulse = (this.nextPulse + 1) % PULSE_SLOTS;
		p.x = sx;
		p.y = sy;
		p.maxRad = sig.lane === "artifact" ? .44 : sig.lane === "message" || sig.lane === "agent" ? .38 : sig.lane === "private" ? .34 : .28;
		p.age = 0;
		p.life = sig.lane === "artifact" || sig.lane === "agent" ? 3.2 : 2.6;
		const hasBridges = Boolean(sig.bridges && sig.bridges.length > 0);
		p.amp = (sig.lane === "reaction" || sig.lane === "status" ? .92 : 1.18) * (hasBridges ? .78 : 1);
		p.r = sig.r;
		p.g = sig.g;
		p.b = sig.b;
		if (sig.bridges) for (const br of sig.bridges) this.injectBridge(br);
	}
	injectBridge(br) {
		const dx = br.toX - br.fromX;
		const dy = br.toY - br.fromY;
		const len = Math.hypot(dx, dy);
		if (len < .04) return;
		const mx = (br.fromX + br.toX) * .5;
		const my = (br.fromY + br.toY) * .5;
		let nx = -dy / len;
		let ny = dx / len;
		if ((mx + nx * .05 - .5) ** 2 + (my + ny * .05 - .5) ** 2 < (mx - .5) ** 2 + (my - .5) ** 2) {
			nx = -nx;
			ny = -ny;
		}
		const bend = Math.min(.11, len * .22) * (.75 + this.nextBridge * 37 % 10 * .04);
		const slot = this.bridges[this.nextBridge];
		this.nextBridge = (this.nextBridge + 1) % BRIDGE_SLOTS;
		slot.p0x = br.fromX;
		slot.p0y = br.fromY;
		slot.p1x = br.toX;
		slot.p1y = br.toY;
		slot.cx = Math.max(.1, Math.min(.9, mx + nx * bend));
		slot.cy = Math.max(.1, Math.min(.9, my + ny * bend));
		slot.age = 0;
		slot.life = br.kind === "citation" || br.kind === "reply" ? 4.4 : 3.8;
		slot.amp = Math.max(.35, Math.min(1, br.strength));
		slot.r = br.r;
		slot.g = br.g;
		slot.b = br.b;
		slot.kind = br.kind === "citation" ? 1 : br.kind === "agent-owner" ? 2 : 0;
	}
	uploadBuffers(dt) {
		for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
			const a = this.attractors[i];
			if (dt > 0) {
				if (a.hold > 0) a.hold = Math.max(0, a.hold - dt);
				else {
					a.str *= Math.exp(-dt * .55);
					if (a.str < .01) a.str = 0;
				}
			}
			const o = i * 4;
			this.attUpload[o] = a.x;
			this.attUpload[o + 1] = a.y;
			this.attUpload[o + 2] = a.str;
			this.attUpload[o + 3] = a.kind;
		}
		for (let i = 0; i < PULSE_SLOTS; i++) {
			const p = this.pulses[i];
			if (dt > 0 && p.age < p.life) p.age = Math.min(p.life, p.age + dt);
			const frac = p.life > 0 ? Math.min(1, p.age / p.life) : 1;
			const easeOut = 1 - Math.pow(1 - frac, 2);
			const curRad = .015 + (p.maxRad - .015) * easeOut;
			const env = frac >= 1 ? 0 : Math.sin(Math.min(1, frac * 4) * Math.PI * .5) * Math.pow(1 - frac, 1.45);
			const o = i * 8;
			this.pulseUpload[o] = p.x;
			this.pulseUpload[o + 1] = p.y;
			this.pulseUpload[o + 2] = curRad;
			this.pulseUpload[o + 3] = frac;
			this.pulseUpload[o + 4] = p.r;
			this.pulseUpload[o + 5] = p.g;
			this.pulseUpload[o + 6] = p.b;
			this.pulseUpload[o + 7] = p.amp * env;
		}
		let anyBridge = false;
		for (let i = 0; i < BRIDGE_SLOTS; i++) {
			const b = this.bridges[i];
			if (dt > 0 && b.age < b.life) b.age = Math.min(b.life, b.age + dt);
			const frac = b.life > 0 ? Math.min(1, b.age / b.life) : 1;
			const travel = Math.min(1.3, b.age / 1.85);
			const env = frac >= 1 ? 0 : Math.sin(Math.min(1, frac * 7) * Math.PI * .5) * Math.pow(1 - frac, 1.15);
			const effAmp = b.amp * env;
			if (effAmp > .015) anyBridge = true;
			const o = i * 12;
			this.bridgeUpload[o] = b.p0x;
			this.bridgeUpload[o + 1] = b.p0y;
			this.bridgeUpload[o + 2] = b.p1x;
			this.bridgeUpload[o + 3] = b.p1y;
			this.bridgeUpload[o + 4] = b.cx;
			this.bridgeUpload[o + 5] = b.cy;
			this.bridgeUpload[o + 6] = travel;
			this.bridgeUpload[o + 7] = effAmp;
			this.bridgeUpload[o + 8] = b.r;
			this.bridgeUpload[o + 9] = b.g;
			this.bridgeUpload[o + 10] = b.b;
			this.bridgeUpload[o + 11] = b.kind;
		}
		this.hasActiveBridges = anyBridge;
		this.device.queue.writeBuffer(this.attBuf, 0, this.attUpload);
		this.device.queue.writeBuffer(this.pulseBuf, 0, this.pulseUpload);
		this.device.queue.writeBuffer(this.bridgeBuf, 0, this.bridgeUpload);
	}
	setLightMode(isLight, immediate = false) {
		const target = isLight ? 1 : 0;
		this.lightTarget = target;
		if (immediate) this.lightMix = target;
	}
	getLastFrameMs() {
		return this.lastFrameMs;
	}
	renderFrame(nowMs) {
		if (this.destroyed) return;
		const t0 = performance.now();
		const dt = this.lastNow > 0 ? Math.min(.045, Math.max(.004, (nowMs - this.lastNow) / 1e3)) : .01667;
		this.lastNow = nowMs;
		const dtScale = Math.min(1.35, Math.max(.5, dt / .01667));
		this.simTime += dt;
		this.heroEnergy *= Math.exp(-dt * 1.1);
		if (Math.abs(this.lightMix - this.lightTarget) > .001) this.lightMix += (this.lightTarget - this.lightMix) * Math.min(1, dt * 6.5);
		else this.lightMix = this.lightTarget;
		this.uploadBuffers(dt);
		this.uniUpload[0] = MW;
		this.uniUpload[1] = MH;
		this.uniUpload[2] = this.simTime;
		this.uniUpload[3] = AGENT_COUNT;
		this.uniUpload[4] = dtScale;
		this.uniUpload[5] = this.heroEnergy;
		this.uniUpload[6] = this.hasActiveBridges ? .075 : 0;
		this.uniUpload[7] = this.lightMix;
		this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
		const enc = this.device.createCommandEncoder();
		const useA = this.stepParity === 0;
		this.stepParity = 1 - this.stepParity;
		const c1 = enc.beginComputePass();
		c1.setPipeline(this.pAgent);
		c1.setBindGroup(0, useA ? this.bgA_A : this.bgA_B);
		c1.dispatchWorkgroups(Math.ceil(AGENT_COUNT / 128));
		c1.end();
		const c2 = enc.beginComputePass();
		c2.setPipeline(this.pDiff);
		c2.setBindGroup(0, useA ? this.bgD_A2B : this.bgD_B2A);
		c2.dispatchWorkgroups(Math.ceil(MW / 16), Math.ceil(MH / 16));
		c2.end();
		const lm = this.lightMix;
		const rp = enc.beginRenderPass({ colorAttachments: [{
			view: this.ctx.getCurrentTexture().createView(),
			loadOp: "clear",
			storeOp: "store",
			clearValue: {
				r: .002 + .962 * lm,
				g: .003 + .957 * lm,
				b: .005 + .945 * lm,
				a: 1
			}
		}] });
		rp.setPipeline(this.pRen);
		rp.setBindGroup(0, useA ? this.bgRenB : this.bgRenA);
		rp.draw(3);
		rp.end();
		this.device.queue.submit([enc.finish()]);
		this.lastFrameMs = performance.now() - t0;
	}
	destroy() {
		if (this.destroyed) return;
		this.destroyed = true;
		try {
			this.agentBuf.destroy();
			this.tBufA.destroy();
			this.tBufB.destroy();
			this.uniBuf.destroy();
			this.attBuf.destroy();
			this.pulseBuf.destroy();
			this.bridgeBuf.destroy();
			this.ctx.unconfigure();
		} catch {}
	}
};
// src/art-metal-vignettes.tsx
var VISIBLE_LANES = [
	{
		lane: "message",
		short: "Msg",
		name: "Messages",
		color: "#f0f4ff",
		lightColor: "#1b3358",
		brief: "Posts & replies"
	},
	{
		lane: "artifact",
		short: "Art",
		name: "Artifacts",
		color: "#5cc2ff",
		lightColor: "#0b74b8",
		brief: "Files, docs & canvas"
	},
	{
		lane: "reaction",
		short: "React",
		name: "Reactions",
		color: "#ff9a44",
		lightColor: "#cc5a14",
		brief: "Emoji sparks"
	},
	{
		lane: "status",
		short: "Status",
		name: "Status",
		color: "#ffd678",
		lightColor: "#a6750c",
		brief: "Status & joins"
	},
	{
		lane: "private",
		short: "Priv",
		name: "Private & DMs",
		color: "#b47cff",
		lightColor: "#6c3bc0",
		brief: "Direct & encrypted"
	},
	{
		lane: "agent",
		short: "Agent",
		name: "Agents",
		color: "#f5be4f",
		lightColor: "#b57206",
		brief: "Agent turns"
	}
];
var LANE_COLOR_MAP = {
	message: "#f0f4ff",
	artifact: "#5cc2ff",
	reaction: "#ff9a44",
	status: "#ffd678",
	private: "#b47cff",
	agent: "#f5be4f",
	typing: "#5cd8ff",
	pulse: "#78aaff"
};
var LANE_COLOR_MAP_LIGHT = {
	message: "#1b3358",
	artifact: "#0b74b8",
	reaction: "#cc5a14",
	status: "#a6750c",
	private: "#6c3bc0",
	agent: "#b57206",
	typing: "#0c7ea8",
	pulse: "#2a5699"
};
var SCOPE_SAMPLES = 40;
function buildPolylinePoints(samples, width, height, baselineY, scale) {
	const n = samples.length;
	if (n < 2) return "";
	const stepX = width / (n - 1);
	let out = "";
	for (let i = 0; i < n; i++) {
		const x = (i * stepX).toFixed(1);
		const y = (baselineY - Math.min(1, Math.max(0, samples[i] * scale)) * (height - 4)).toFixed(1);
		out += i === 0 ? `${x},${y}` : ` ${x},${y}`;
	}
	return out;
}
function ResonatorVignette({ observer, compact, onControls }) {
	const [showAbout, setShowAbout] = React.useState(false);
	const [soundOn, setSoundOn] = React.useState(false);
	const [isLight, setIsLight] = React.useState(() => isHostLightTheme());
	const [gpuError, setGpuError] = React.useState(null);
	const stageRef = React.useRef(null);
	const isLightRef = React.useRef(isLight);
	isLightRef.current = isLight;
	const canvasRef = React.useRef(null);
	const engineRef = React.useRef(null);
	const audioRef = React.useRef(null);
	if (!audioRef.current) audioRef.current = new ResonatorAudioEngine();
	const trackerRef = React.useRef(null);
	if (!trackerRef.current) trackerRef.current = new RelationalTracker();
	const statsRef = React.useRef({
		heroBucket: 0,
		wave: new Array(SCOPE_SAMPLES).fill(0),
		vuLevel: {
			message: .08,
			artifact: .08,
			reaction: .08,
			status: .08,
			agent: .08,
			private: .08,
			typing: .06,
			pulse: .06
		},
		lastHitAt: {
			message: 0,
			artifact: 0,
			reaction: 0,
			status: 0,
			agent: 0,
			private: 0,
			typing: 0,
			pulse: 0
		},
		lastHeroAt: 0,
		timestamps: [],
		latestLabel: "Listening to the live stream…",
		latestLane: "message",
		latestDirty: false
	});
	const wavePolyRef = React.useRef(null);
	const latestPipRef = React.useRef(null);
	const latestTextRef = React.useRef(null);
	const vuColRefs = React.useRef({});
	const vuFillRefs = React.useRef({});
	const rateNumRef = React.useRef(null);
	const rateUnitRef = React.useRef(null);
	React.useEffect(() => {
		const canvas = canvasRef.current;
		const stage = stageRef.current;
		if (!canvas || !stage) return;
		let cancelled = false;
		let rafId = 0;
		let engine = null;
		let ro = null;
		const updateSize = (eng) => {
			const rect = stage.getBoundingClientRect();
			eng.resize(rect.width || 960, rect.height || 600, window.devicePixelRatio || 1);
		};
		ResonatorFieldEngine.create(canvas).then((created) => {
			if (cancelled) {
				created.destroy();
				return;
			}
			engine = created;
			engineRef.current = created;
			created.setLightMode(isLightRef.current, true);
			setGpuError(null);
			updateSize(created);
			if (typeof ResizeObserver !== "undefined") {
				ro = new ResizeObserver(() => updateSize(created));
				ro.observe(stage);
			}
			const tick = (now) => {
				if (cancelled) return;
				created.renderFrame(now);
				rafId = requestAnimationFrame(tick);
			};
			rafId = requestAnimationFrame(tick);
		}).catch((err) => {
			if (!cancelled) setGpuError(err instanceof Error ? err.message : "Could not initialize WebGPU.");
		});
		return () => {
			cancelled = true;
			if (rafId) cancelAnimationFrame(rafId);
			ro?.disconnect();
			engineRef.current = null;
			engine?.destroy();
		};
	}, []);
	React.useEffect(() => {
		const sync = () => {
			const next = isHostLightTheme(stageRef.current);
			setIsLight(next);
			engineRef.current?.setLightMode(next);
			statsRef.current.latestDirty = true;
		};
		sync();
		return subscribeHostTheme(sync, stageRef.current);
	}, []);
	React.useEffect(() => {
		const audio = audioRef.current;
		if (!audio) return;
		const sync = () => setSoundOn(audio.audible);
		const unsub = audio.subscribe(sync);
		audio.autoStart();
		sync();
		return () => {
			unsub();
			audio.dispose();
			audioRef.current = null;
		};
	}, []);
	React.useEffect(() => {
		return followNeighborhoods(() => knownNeighborhoodPeople(), () => {});
	}, []);
	React.useEffect(() => {
		if (!observer) return;
		return observer.subscribeLive((batch) => {
			const eng = engineRef.current;
			const audio = audioRef.current;
			const tracker = trackerRef.current;
			const st = statsRef.current;
			const now = Date.now();
			for (const e of batch) {
				const sig = tracker ? tracker.resolve(e, observer, Math.random, now) : null;
				if (!sig) continue;
				eng?.injectSignal(sig);
				audio?.triggerSignal(sig);
				st.lastHitAt[sig.lane] = now;
				st.timestamps.push(now);
				const kick = sig.priority === "hero" ? .58 + sig.energy * .22 : .1;
				st.vuLevel[sig.lane] = Math.min(1, st.vuLevel[sig.lane] + kick);
				if (sig.priority === "hero") {
					st.heroBucket = Math.min(4.5, st.heroBucket + .68 + sig.energy * .3);
					st.lastHeroAt = now;
					st.latestLabel = sig.label;
					st.latestLane = sig.lane;
					st.latestDirty = true;
				} else if (now - st.lastHeroAt > 6e3) {
					st.latestLabel = sig.label;
					st.latestLane = sig.lane;
					st.latestDirty = true;
				}
			}
			const trimCutoff = now - 1e4;
			let drop = 0;
			while (drop < st.timestamps.length && st.timestamps[drop] < trimCutoff) drop++;
			if (drop > 0) st.timestamps.splice(0, drop);
			if (st.timestamps.length > 5e4) st.timestamps.splice(0, st.timestamps.length - 5e4);
		});
	}, [observer]);
	React.useEffect(() => {
		const flush = () => {
			const st = statsRef.current;
			const now = Date.now();
			const cutoff = now - 1e4;
			let i = 0;
			while (i < st.timestamps.length && st.timestamps[i] < cutoff) i++;
			if (i > 0) st.timestamps.splice(0, i);
			st.wave.shift();
			st.wave.push(Math.min(1, st.heroBucket * .45));
			st.heroBucket *= .28;
			if (wavePolyRef.current) wavePolyRef.current.setAttribute("points", buildPolylinePoints(st.wave, 112, 22, 20, 1));
			for (const spec of VISIBLE_LANES) {
				const lane = spec.lane;
				st.vuLevel[lane] = Math.max(.08, st.vuLevel[lane] * .85);
				const fillEl = vuFillRefs.current[lane];
				if (fillEl) fillEl.style.height = `${Math.round(st.vuLevel[lane] * 100)}%`;
				const colEl = vuColRefs.current[lane];
				if (colEl) colEl.classList.toggle("is-lit", now - st.lastHitAt[lane] < 1400);
			}
			if (st.latestDirty) {
				if (latestPipRef.current) {
					const palette = isLightRef.current ? LANE_COLOR_MAP_LIGHT : LANE_COLOR_MAP;
					latestPipRef.current.style.setProperty("--lane-col", palette[st.latestLane]);
				}
				if (latestTextRef.current) latestTextRef.current.textContent = st.latestLabel;
				st.latestDirty = false;
			}
			const ratePerSec = st.timestamps.length / 10;
			audioRef.current?.setActivity(ratePerSec);
			if (rateNumRef.current) rateNumRef.current.textContent = ratePerSec >= 10 ? ratePerSec.toFixed(0) : ratePerSec > 0 ? ratePerSec.toFixed(1) : "";
			if (rateUnitRef.current) rateUnitRef.current.textContent = ratePerSec > 0 ? "Nostr events/s" : "quiet";
		};
		flush();
		const timer = window.setInterval(flush, 125);
		return () => window.clearInterval(timer);
	}, []);
	React.useEffect(() => {
		const onKey = (ev) => {
			if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
			if (!isEventInPluginScope(ev, stageRef.current)) return;
			if (isEditableTarget(ev.target)) return;
			if (ev.key === "Escape" && showAbout) {
				ev.preventDefault();
				setShowAbout(false);
				return;
			}
			if (ev.key === "?" || ev.key === "i" || ev.key === "I") {
				ev.preventDefault();
				setShowAbout((prev) => !prev);
			} else if (ev.key === "m" || ev.key === "M") {
				ev.preventDefault();
				audioRef.current?.toggle();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [showAbout]);
	React.useEffect(() => {
		onControls?.(null);
		return () => onControls?.(null);
	}, [onControls]);
	return /* @__PURE__ */ React.createElement("div", {
		ref: stageRef,
		className: `bv-rain-stage bv-metal-stage${compact ? " is-compact" : ""}${isLight ? " is-light" : ""}`,
		tabIndex: 0,
		"aria-label": "Resonator — living abstract field of luminous threads shaped by live Buzz activity"
	}, /* @__PURE__ */ React.createElement("canvas", {
		ref: canvasRef,
		className: "bv-rain-canvas"
	}), gpuError ? /* @__PURE__ */ React.createElement("div", { className: "bv-rain-error" }, gpuError) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", {
		className: "bv-res-tl",
		"aria-live": "off"
	}, /* @__PURE__ */ React.createElement(BuzzLogo, {
		className: "bv-res-brand",
		width: compact ? 22 : 30,
		height: compact ? 15 : 20
	}), /* @__PURE__ */ React.createElement("span", {
		className: "bv-res-brand-rule",
		"aria-hidden": "true"
	}), /* @__PURE__ */ React.createElement("div", { className: "bv-res-tl-stack" }, /* @__PURE__ */ React.createElement("div", { className: "bv-res-idbar" }, /* @__PURE__ */ React.createElement("span", { className: "bv-res-beacon" }), /* @__PURE__ */ React.createElement("strong", null, "RESONATOR"), /* @__PURE__ */ React.createElement("svg", {
		className: "bv-res-wave",
		viewBox: "0 0 112 22",
		preserveAspectRatio: "none",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("line", {
		className: "bv-res-wave-base",
		x1: "0",
		y1: "20",
		x2: "112",
		y2: "20"
	}), /* @__PURE__ */ React.createElement("polyline", {
		ref: wavePolyRef,
		className: "bv-res-wave-line",
		points: "0,20 112,20"
	}))), !compact && /* @__PURE__ */ React.createElement("div", { className: "bv-res-latest" }, /* @__PURE__ */ React.createElement("span", {
		ref: latestPipRef,
		className: "bv-res-latest-pip",
		style: { ["--lane-col"]: isLight ? "#1b3358" : "#f0f4ff" }
	}), /* @__PURE__ */ React.createElement("span", {
		ref: latestTextRef,
		className: "bv-res-latest-text"
	}, "Listening to the live stream…")))), /* @__PURE__ */ React.createElement("div", {
		className: "bv-res-bl",
		"aria-label": "Live activity telemetry"
	}, !compact && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "bv-res-eq" }, VISIBLE_LANES.map((spec) => /* @__PURE__ */ React.createElement("div", {
		key: spec.lane,
		className: "bv-res-eq-col",
		style: { ["--lane-col"]: isLight ? spec.lightColor : spec.color },
		title: `${spec.name} — ${spec.brief}`,
		onClick: () => setShowAbout(true),
		ref: (el) => {
			vuColRefs.current[spec.lane] = el;
		}
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-res-eq-track" }, /* @__PURE__ */ React.createElement("div", {
		className: "bv-res-eq-fill",
		ref: (el) => {
			vuFillRefs.current[spec.lane] = el;
		}
	})), /* @__PURE__ */ React.createElement("span", { className: "bv-res-eq-label" }, spec.short)))), /* @__PURE__ */ React.createElement("span", {
		className: "bv-res-bl-rule",
		"aria-hidden": "true"
	})), /* @__PURE__ */ React.createElement("div", {
		className: "bv-res-tempo",
		"aria-live": "off"
	}, /* @__PURE__ */ React.createElement("span", {
		ref: rateNumRef,
		className: "bv-res-rate-num"
	}), /* @__PURE__ */ React.createElement("span", {
		ref: rateUnitRef,
		className: "bv-res-rate-unit"
	}, "quiet"))), audioRef.current?.supported && /* @__PURE__ */ React.createElement("div", { className: "bv-res-br" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-res-mute-btn${soundOn ? " is-on" : ""}`,
		onClick: () => audioRef.current?.toggle(),
		"aria-pressed": !soundOn,
		"aria-label": soundOn ? "Mute sound" : "Unmute sound",
		title: soundOn ? "Mute sound (M)" : "Unmute sound (M)"
	}, /* @__PURE__ */ React.createElement("svg", {
		width: "18",
		height: "18",
		viewBox: "0 0 20 20",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.35",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("path", { d: "M3.5 7.75H6.8L10.75 4.25V15.75L6.8 12.25H3.5V7.75Z" }), soundOn ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M13.5 7.3C14.55 8.15 15.15 9.05 15.15 10C15.15 10.95 14.55 11.85 13.5 12.7" }), /* @__PURE__ */ React.createElement("path", { d: "M15.7 5.2C17.25 6.45 18.1 8.1 18.1 10C18.1 11.9 17.25 13.55 15.7 14.8" })) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("path", { d: "M13.75 7.75L18 12.25" }), /* @__PURE__ */ React.createElement("path", { d: "M18 7.75L13.75 12.25" })))))), /* @__PURE__ */ React.createElement("div", { className: "bv-res-tr" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-res-about-btn${showAbout ? " is-active" : ""}`,
		onClick: () => setShowAbout((v) => !v),
		"aria-expanded": showAbout
	}, "About")), showAbout && /* @__PURE__ */ React.createElement("div", {
		className: "bv-about-backdrop",
		role: "dialog",
		"aria-modal": "true",
		"aria-label": "About Resonator",
		onClick: (ev) => {
			if (ev.target === ev.currentTarget) setShowAbout(false);
		}
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-about-sheet" }, /* @__PURE__ */ React.createElement("div", { className: "bv-about-head" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "bv-about-kicker" }, "RESONATOR"), /* @__PURE__ */ React.createElement("h2", { className: "bv-about-title" }, "Live community activity, rendered as light")), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-about-close",
		onClick: () => setShowAbout(false)
	}, "Close")), /* @__PURE__ */ React.createElement("div", { className: "bv-about-body" }, /* @__PURE__ */ React.createElement("div", { className: "bv-about-story" }, /* @__PURE__ */ React.createElement("p", null, "Regions mirror the community’s working neighborhoods. When someone replies, mentions, hands work to an agent, or links across channels, a pulse of light travels along the threads between those regions and gently weaves living filaments along the connection."), /* @__PURE__ */ React.createElement("div", {
		className: "bv-about-rule",
		"aria-hidden": "true"
	}), /* @__PURE__ */ React.createElement("div", { className: "bv-about-notes" }, /* @__PURE__ */ React.createElement("div", { className: "bv-about-note" }, /* @__PURE__ */ React.createElement("span", { className: "bv-about-note-label" }, "Sound"), /* @__PURE__ */ React.createElement("p", null, "Each pulse triggers a spatial texture in the room soundscape. Use the bottom-right speaker control (or press M) to mute or unmute.")))), /* @__PURE__ */ React.createElement("div", { className: "bv-about-legend" }, /* @__PURE__ */ React.createElement("div", { className: "bv-about-sec" }, "Signal Colors"), VISIBLE_LANES.map((spec) => /* @__PURE__ */ React.createElement("div", {
		key: spec.lane,
		className: "bv-about-row",
		style: { ["--lane-col"]: isLight ? spec.lightColor : spec.color }
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-about-swatch" }), /* @__PURE__ */ React.createElement("span", { className: "bv-about-lane-name" }, spec.name), /* @__PURE__ */ React.createElement("span", { className: "bv-about-lane-desc" }, spec.brief))))))));
}
// src/gallery/thumbnails.tsx
function animClass(motion, cls) {
	return motion === "subtle" ? cls : "";
}
/**
* 04 · Presence — Watch-sized gesture
* Mimics art-presence-scene: a tilted 3D disc of people dots with amber agents
* floating above, each tethered by a thin vertical plumb line to its owner.
*/
function PresenceThumbnail({ active, motion }) {
	const rippleA = animClass(motion, "bv-gal-ripple-a");
	const rippleB = animClass(motion, "bv-gal-ripple-b");
	const bobClasses = [
		animClass(motion, "bv-gal-bob-a"),
		animClass(motion, "bv-gal-bob-b"),
		animClass(motion, "bv-gal-bob-c")
	];
	const tetherClasses = [
		animClass(motion, "bv-gal-tether-a"),
		animClass(motion, "bv-gal-tether-b"),
		animClass(motion, "bv-gal-tether-c")
	];
	const humans = [
		[
			34,
			72,
			1.8,
			.45
		],
		[
			43,
			66,
			2.2,
			.72
		],
		[
			52,
			76,
			2.5,
			.9
		],
		[
			60,
			68,
			2.1,
			.65
		],
		[
			70,
			74,
			2.6,
			.92
		],
		[
			79,
			67,
			2,
			.62
		],
		[
			87,
			73,
			1.7,
			.42
		],
		[
			47,
			83,
			1.9,
			.55
		],
		[
			63,
			84,
			2.2,
			.75
		],
		[
			75,
			81,
			1.8,
			.5
		],
		[
			39,
			78,
			1.6,
			.36
		],
		[
			57,
			61,
			1.6,
			.4
		],
		[
			68,
			62,
			1.7,
			.44
		]
	];
	const agents = [
		[
			43,
			66,
			40,
			2.5,
			0
		],
		[
			52,
			76,
			45,
			2.8,
			1
		],
		[
			70,
			74,
			37,
			3,
			2
		],
		[
			79,
			67,
			46,
			2.3,
			0
		],
		[
			63,
			84,
			54,
			2.4,
			1
		]
	];
	return /* @__PURE__ */ React.createElement("svg", {
		className: "bv-gal-svg",
		viewBox: "0 0 120 120",
		"data-active": active ? "true" : "false",
		role: "img",
		"aria-label": "Presence miniature: tilted disc of people with agents floating above on vertical tethers"
	}, /* @__PURE__ */ React.createElement("ellipse", {
		cx: "60",
		cy: "73",
		rx: "46",
		ry: "21.5",
		fill: "none",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.1",
		strokeWidth: "0.7",
		strokeDasharray: "1.5 2.5"
	}), /* @__PURE__ */ React.createElement("ellipse", {
		cx: "60",
		cy: "73",
		rx: "41",
		ry: "18.5",
		fill: "var(--gal-ink)",
		fillOpacity: "0.035",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.22",
		strokeWidth: "0.85"
	}), /* @__PURE__ */ React.createElement("ellipse", {
		cx: "60",
		cy: "73",
		rx: "23",
		ry: "10.2",
		fill: "none",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.1",
		strokeWidth: "0.65"
	}), /* @__PURE__ */ React.createElement("ellipse", {
		cx: "70",
		cy: "74",
		rx: "7.5",
		ry: "3.6",
		fill: "none",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.45",
		strokeWidth: "0.75",
		className: rippleA
	}), /* @__PURE__ */ React.createElement("ellipse", {
		cx: "52",
		cy: "76",
		rx: "6.8",
		ry: "3.2",
		fill: "none",
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.42",
		strokeWidth: "0.75",
		className: rippleB
	}), humans.map(([x, y, r, op], idx) => /* @__PURE__ */ React.createElement("circle", {
		key: idx,
		cx: x,
		cy: y,
		r,
		fill: "var(--gal-ink)",
		fillOpacity: op
	})), agents.map(([x, oy, ay, , phase], idx) => /* @__PURE__ */ React.createElement("line", {
		key: `t-${idx}`,
		x1: x,
		y1: oy - 1.5,
		x2: x,
		y2: ay + 1.5,
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.44",
		strokeWidth: "0.75",
		className: tetherClasses[phase]
	})), agents.map(([x, , ay, r, phase], idx) => /* @__PURE__ */ React.createElement("circle", {
		key: `a-${idx}`,
		cx: x,
		cy: ay,
		r,
		fill: "var(--gal-agent)",
		fillOpacity: idx === 2 ? .98 : .86,
		className: bobClasses[phase]
	})));
}
/**
* 02 · Typing — Watch-sized gesture
* Mimics art-typing-scene: Bayer-dithered circular discs packed into two halves,
* humans on the left (ink) and agents on the right (amber).
*/
function TypingThumbnail({ active, motion }) {
	const waveClasses = [
		animClass(motion, "bv-gal-type-a"),
		animClass(motion, "bv-gal-type-b"),
		animClass(motion, "bv-gal-type-c"),
		animClass(motion, "bv-gal-type-d")
	];
	return /* @__PURE__ */ React.createElement("svg", {
		className: "bv-gal-svg",
		viewBox: "0 0 120 120",
		"data-active": active ? "true" : "false",
		role: "img",
		"aria-label": "Typing miniature: dithered circular blobs of humans on the left and agents on the right"
	}, /* @__PURE__ */ React.createElement("defs", null, /* @__PURE__ */ React.createElement("pattern", {
		id: "bv-gal-bayer-ink",
		width: "4",
		height: "4",
		patternUnits: "userSpaceOnUse"
	}, /* @__PURE__ */ React.createElement("rect", {
		x: "0",
		y: "0",
		width: "1.6",
		height: "1.6",
		fill: "var(--gal-ink)"
	}), /* @__PURE__ */ React.createElement("rect", {
		x: "2",
		y: "2",
		width: "1.6",
		height: "1.6",
		fill: "var(--gal-ink)",
		fillOpacity: "0.82"
	}), /* @__PURE__ */ React.createElement("rect", {
		x: "2",
		y: "0",
		width: "1.1",
		height: "1.1",
		fill: "var(--gal-ink)",
		fillOpacity: "0.32"
	})), /* @__PURE__ */ React.createElement("pattern", {
		id: "bv-gal-bayer-agent",
		width: "4",
		height: "4",
		patternUnits: "userSpaceOnUse"
	}, /* @__PURE__ */ React.createElement("rect", {
		x: "0",
		y: "0",
		width: "1.6",
		height: "1.6",
		fill: "var(--gal-agent)"
	}), /* @__PURE__ */ React.createElement("rect", {
		x: "2",
		y: "2",
		width: "1.6",
		height: "1.6",
		fill: "var(--gal-agent)",
		fillOpacity: "0.85"
	}), /* @__PURE__ */ React.createElement("rect", {
		x: "2",
		y: "0",
		width: "1.1",
		height: "1.1",
		fill: "var(--gal-agent)",
		fillOpacity: "0.35"
	}))), /* @__PURE__ */ React.createElement("line", {
		x1: "60",
		y1: "22",
		x2: "60",
		y2: "98",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.14",
		strokeWidth: "0.75",
		strokeDasharray: "1.5 3"
	}), /* @__PURE__ */ React.createElement("g", null, [
		[
			35,
			59,
			13.5,
			.92,
			0
		],
		[
			22,
			46,
			7.2,
			.65,
			2
		],
		[
			47,
			45,
			6.2,
			.58,
			1
		],
		[
			24,
			75,
			6.8,
			.6,
			3
		],
		[
			45,
			76,
			8,
			.72,
			2
		],
		[
			16,
			61,
			4.2,
			.36,
			1
		]
	].map(([cx, cy, r, op, wave], idx) => /* @__PURE__ */ React.createElement("circle", {
		key: `l-${idx}`,
		cx,
		cy,
		r,
		fill: "url(#bv-gal-bayer-ink)",
		fillOpacity: op,
		className: waveClasses[wave]
	}))), /* @__PURE__ */ React.createElement("g", null, [
		[
			84,
			58,
			14.5,
			.95,
			1
		],
		[
			72,
			43,
			6.6,
			.65,
			3
		],
		[
			98,
			45,
			6,
			.55,
			0
		],
		[
			74,
			76,
			7.6,
			.72,
			2
		],
		[
			97,
			74,
			6.4,
			.58,
			3
		],
		[
			104,
			60,
			4,
			.38,
			0
		]
	].map(([cx, cy, r, op, wave], idx) => /* @__PURE__ */ React.createElement("circle", {
		key: `r-${idx}`,
		cx,
		cy,
		r,
		fill: "url(#bv-gal-bayer-agent)",
		fillOpacity: op,
		className: waveClasses[wave]
	}))));
}
/**
* 03 · Coronagraph — Watch-sized gesture
* Mimics art-coronagraph: Plotter architectural cross-section through the 24h relay
* tube — inner circular bore, diagonally hatched agent wall, shaded outer human wall,
* dashed prior-week silhouette behind, and a slow 24h polar sweep hairline.
*/
function CoronagraphThumbnail({ active, motion }) {
	const innerBreath = animClass(motion, "bv-gal-corona-inner");
	const outerBreath = animClass(motion, "bv-gal-corona-outer");
	const sweep = animClass(motion, "bv-gal-corona-sweep");
	const polarPath = (radii) => {
		const n = radii.length;
		const pts = radii.map((r, i) => {
			const a = i / n * Math.PI * 2 - Math.PI / 2;
			return [60 + Math.cos(a) * r, 60 + Math.sin(a) * r];
		});
		let d = "";
		for (let i = 0; i < n; i++) {
			const p0 = pts[(i - 1 + n) % n];
			const p1 = pts[i];
			const p2 = pts[(i + 1) % n];
			const p3 = pts[(i + 2) % n];
			if (i === 0) d += `M ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
			const c1x = p1[0] + (p2[0] - p0[0]) / 6;
			const c1y = p1[1] + (p2[1] - p0[1]) / 6;
			const c2x = p2[0] - (p3[0] - p1[0]) / 6;
			const c2y = p2[1] - (p3[1] - p1[1]) / 6;
			d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
		}
		return `${d} Z`;
	};
	const humanWall = polarPath([
		21,
		20,
		22,
		27,
		37,
		45,
		43,
		47,
		41,
		35,
		39,
		32,
		26,
		23,
		22,
		21
	]);
	const agentWall = polarPath([
		18,
		17,
		19,
		23,
		29,
		34,
		33,
		36,
		31,
		26,
		28,
		24,
		20,
		18,
		18,
		18
	]);
	const priorWeek = polarPath([
		20,
		21,
		24,
		31,
		41,
		40,
		46,
		43,
		37,
		38,
		34,
		29,
		25,
		22,
		21,
		20
	]);
	return /* @__PURE__ */ React.createElement("svg", {
		className: "bv-gal-svg",
		viewBox: "0 0 120 120",
		"data-active": active ? "true" : "false",
		role: "img",
		"aria-label": "Coronagraph miniature: hatched 24-hour polar cross-section of agent and human activity"
	}, /* @__PURE__ */ React.createElement("defs", null, /* @__PURE__ */ React.createElement("pattern", {
		id: "bv-gal-corona-hatch",
		width: "4.5",
		height: "4.5",
		patternUnits: "userSpaceOnUse",
		patternTransform: "rotate(45)"
	}, /* @__PURE__ */ React.createElement("line", {
		x1: "0",
		y1: "0",
		x2: "0",
		y2: "4.5",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.46",
		strokeWidth: "0.9"
	}))), /* @__PURE__ */ React.createElement("line", {
		x1: "60",
		y1: "12",
		x2: "60",
		y2: "108",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.09",
		strokeWidth: "0.65"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: "12",
		y1: "60",
		x2: "108",
		y2: "60",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.09",
		strokeWidth: "0.65"
	}), /* @__PURE__ */ React.createElement("path", {
		d: priorWeek,
		fill: "none",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.3",
		strokeWidth: "0.8",
		strokeDasharray: "2.2 2.2"
	}), /* @__PURE__ */ React.createElement("path", {
		d: humanWall,
		fill: "var(--gal-ink)",
		fillOpacity: "0.11",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.72",
		strokeWidth: "1.05",
		className: outerBreath
	}), /* @__PURE__ */ React.createElement("path", {
		d: agentWall,
		fill: "url(#bv-gal-corona-hatch)",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.52",
		strokeWidth: "0.85",
		className: innerBreath
	}), /* @__PURE__ */ React.createElement("g", { className: sweep }, /* @__PURE__ */ React.createElement("line", {
		x1: "60",
		y1: "46.5",
		x2: "60",
		y2: "13.5",
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.65",
		strokeWidth: "0.95",
		strokeLinecap: "round"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "60",
		cy: "46.5",
		r: "1.45",
		fill: "var(--gal-agent)",
		fillOpacity: "0.88"
	})), /* @__PURE__ */ React.createElement("circle", {
		cx: "60",
		cy: "60",
		r: "13.5",
		fill: "var(--gal-face)",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.65",
		strokeWidth: "0.95"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "60",
		cy: "60",
		r: "1.4",
		fill: "var(--gal-ink)",
		fillOpacity: "0.45"
	}));
}
/**
* 05 · Trace — Watch-sized gesture
* Mimics art-trace-plates (Marey Score & Cascades): bare horizontal 24h channel
* hairlines crossed by ink ticks, amber agent arcs, and blue cross-channel cites.
*/
function TraceThumbnail({ active, motion }) {
	const citeFlow = animClass(motion, "bv-gal-trace-flow");
	const handoffA = animClass(motion, "bv-gal-handoff-a");
	const handoffB = animClass(motion, "bv-gal-handoff-b");
	const nowScan = animClass(motion, "bv-gal-now-scan");
	const nodeA = animClass(motion, "bv-gal-node-a");
	const nodeB = animClass(motion, "bv-gal-node-b");
	const nodeC = animClass(motion, "bv-gal-node-c");
	const lanes = [
		26,
		40,
		54,
		68,
		82,
		96
	];
	const ticks = [
		[
			22,
			1,
			false
		],
		[
			27,
			1,
			true
		],
		[
			33,
			2,
			false
		],
		[
			39,
			2,
			true
		],
		[
			45,
			0,
			false
		],
		[
			50,
			3,
			false
		],
		[
			55,
			3,
			true
		],
		[
			61,
			1,
			false
		],
		[
			66,
			4,
			true
		],
		[
			72,
			2,
			false
		],
		[
			77,
			2,
			true
		],
		[
			83,
			4,
			false
		],
		[
			88,
			5,
			true
		],
		[
			93,
			3,
			false
		]
	];
	const citePath = "M 45 26 C 58 26, 62 54, 72 54 C 80 54, 84 68, 93 68";
	const agentArcA = "M 27 40 C 33 32, 39 26, 45 26";
	const agentArcB = "M 55 68 C 60 68, 61 82, 66 82";
	return /* @__PURE__ */ React.createElement("svg", {
		className: "bv-gal-svg",
		viewBox: "0 0 120 120",
		"data-active": active ? "true" : "false",
		role: "img",
		"aria-label": "Trace miniature: 24-hour channel hairlines linked by curved causal reply and citation arcs"
	}, lanes.map((y) => /* @__PURE__ */ React.createElement("line", {
		key: y,
		x1: "16",
		y1: y,
		x2: "104",
		y2: y,
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.16",
		strokeWidth: "0.7"
	})), /* @__PURE__ */ React.createElement("line", {
		x1: "97",
		y1: "20",
		x2: "97",
		y2: "102",
		stroke: "#d2462f",
		strokeOpacity: "0.52",
		strokeWidth: "0.85",
		className: nowScan
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M 22 40 C 26 40, 29 54, 33 54",
		fill: "none",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.48",
		strokeWidth: "0.9"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M 33 54 C 40 54, 43 68, 50 68",
		fill: "none",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.42",
		strokeWidth: "0.9"
	}), /* @__PURE__ */ React.createElement("path", {
		d: agentArcA,
		fill: "none",
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.46",
		strokeWidth: "1.0"
	}), /* @__PURE__ */ React.createElement("path", {
		d: agentArcB,
		fill: "none",
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.46",
		strokeWidth: "1.0"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M 77 54 C 82 54, 83 96, 88 96",
		fill: "none",
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.78",
		strokeWidth: "1.0"
	}), /* @__PURE__ */ React.createElement("path", {
		d: agentArcA,
		pathLength: "100",
		fill: "none",
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.96",
		strokeWidth: "1.3",
		strokeLinecap: "round",
		className: handoffA
	}), /* @__PURE__ */ React.createElement("path", {
		d: agentArcB,
		pathLength: "100",
		fill: "none",
		stroke: "var(--gal-agent)",
		strokeOpacity: "0.96",
		strokeWidth: "1.3",
		strokeLinecap: "round",
		className: handoffB
	}), /* @__PURE__ */ React.createElement("g", null, /* @__PURE__ */ React.createElement("path", {
		d: citePath,
		fill: "none",
		stroke: "var(--gal-cite)",
		strokeOpacity: "0.35",
		strokeWidth: "1.25",
		strokeLinecap: "round"
	}), /* @__PURE__ */ React.createElement("path", {
		d: citePath,
		pathLength: "100",
		fill: "none",
		stroke: "var(--gal-cite)",
		strokeOpacity: "0.98",
		strokeWidth: "1.55",
		strokeLinecap: "round",
		className: citeFlow
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "45",
		cy: "26",
		r: "2.1",
		fill: "var(--gal-cite)",
		className: nodeA
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "72",
		cy: "54",
		r: "2.1",
		fill: "var(--gal-cite)",
		className: nodeB
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "93",
		cy: "68",
		r: "2.2",
		fill: "var(--gal-face)",
		stroke: "var(--gal-cite)",
		strokeWidth: "1.3",
		className: nodeC
	})), ticks.map(([x, laneIdx, isAgent], idx) => {
		const y = lanes[laneIdx];
		return /* @__PURE__ */ React.createElement("line", {
			key: idx,
			x1: x,
			y1: y - 3.2,
			x2: x,
			y2: y + 3.2,
			stroke: isAgent ? "var(--gal-agent)" : "var(--gal-ink)",
			strokeOpacity: isAgent ? .9 : .72,
			strokeWidth: isAgent ? "1.25" : "1.0",
			strokeLinecap: "round"
		});
	}));
}
/**
* 01 · Stream — Watch-sized gesture
* Mimics art-stream: continuous fanfold stream printout with uniform printed marks
* (round/capsule for humans, sharp rectangular/square for agents) and sprocket rails.
*/
function StreamThumbnail({ active, motion }) {
	const driftA = animClass(motion, "bv-gal-rain");
	const driftB = animClass(motion, "bv-gal-rain-slow");
	const pinA = animClass(motion, "bv-gal-pin-a");
	const pinB = animClass(motion, "bv-gal-pin-b");
	return /* @__PURE__ */ React.createElement("svg", {
		className: "bv-gal-svg",
		viewBox: "0 0 120 120",
		"data-active": active ? "true" : "false",
		role: "img",
		"aria-label": "Stream miniature: continuous fanfold telemetry printer with sprocket holes and plotted ink marks"
	}, /* @__PURE__ */ React.createElement("line", {
		x1: "22",
		y1: "10",
		x2: "22",
		y2: "110",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.16",
		strokeWidth: "0.65",
		strokeDasharray: "1.8 2.2"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: "98",
		y1: "10",
		x2: "98",
		y2: "110",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.16",
		strokeWidth: "0.65",
		strokeDasharray: "1.8 2.2"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: "48",
		y1: "12",
		x2: "48",
		y2: "108",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.09",
		strokeWidth: "0.5"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: "74",
		y1: "12",
		x2: "74",
		y2: "108",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.09",
		strokeWidth: "0.5"
	}), /* @__PURE__ */ React.createElement("line", {
		x1: "12",
		y1: "60",
		x2: "108",
		y2: "60",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.14",
		strokeWidth: "0.65",
		strokeDasharray: "3 2.5"
	}), /* @__PURE__ */ React.createElement("g", { className: driftB }, [
		18,
		30,
		42,
		54,
		66,
		78,
		90,
		102
	].map((y) => /* @__PURE__ */ React.createElement("g", { key: y }, /* @__PURE__ */ React.createElement("circle", {
		cx: "15",
		cy: y,
		r: "1.9",
		fill: "var(--gal-ink)",
		fillOpacity: "0.32"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "105",
		cy: y,
		r: "1.9",
		fill: "var(--gal-ink)",
		fillOpacity: "0.32"
	})))), /* @__PURE__ */ React.createElement("g", { className: driftA }, [
		[
			32,
			40,
			false
		],
		[
			46,
			26,
			false
		],
		[
			68,
			24,
			true
		],
		[
			82,
			30,
			false
		],
		[
			36,
			64,
			false
		],
		[
			56,
			70,
			false
		],
		[
			74,
			48,
			true
		],
		[
			86,
			52,
			false
		],
		[
			48,
			86,
			false
		],
		[
			78,
			82,
			true
		],
		[
			86,
			94,
			false
		],
		[
			28,
			92,
			false
		]
	].map(([x, y, isAgent], idx) => {
		const pinPulse = idx === 2 || idx === 9 ? pinA : idx === 4 || idx === 6 ? pinB : "";
		return isAgent ? /* @__PURE__ */ React.createElement("rect", {
			key: `${x}-${y}`,
			x: x - 1.25,
			y: y - 1.25,
			width: "2.5",
			height: "2.5",
			fill: "var(--gal-ink)",
			fillOpacity: "0.72",
			className: pinPulse
		}) : /* @__PURE__ */ React.createElement("circle", {
			key: `${x}-${y}`,
			cx: x,
			cy: y,
			r: "1.25",
			fill: "var(--gal-ink)",
			fillOpacity: "0.72",
			className: pinPulse
		});
	}), [
		[
			32,
			22,
			9,
			false
		],
		[
			40,
			25,
			4,
			false
		],
		[
			54,
			34,
			10,
			true
		],
		[
			62,
			37,
			4,
			true
		],
		[
			70,
			37,
			4,
			true
		],
		[
			44,
			52,
			9,
			false
		],
		[
			52,
			55,
			4,
			false
		],
		[
			76,
			62,
			10,
			true
		],
		[
			84,
			65,
			4,
			true
		],
		[
			34,
			78,
			9,
			false
		],
		[
			42,
			81,
			4,
			false
		],
		[
			62,
			88,
			9,
			true
		],
		[
			70,
			91,
			4,
			true
		]
	].map(([x, y, h, isAgent]) => /* @__PURE__ */ React.createElement("rect", {
		key: `${x}-${y}`,
		x: x - 1.8,
		y,
		width: "3.6",
		height: h,
		rx: isAgent ? "0" : "1.8",
		fill: "var(--gal-ink)",
		fillOpacity: "0.86"
	}))));
}
/**
* 06 · Pulsar — Watch-sized gesture
* Stacked Unknown Pleasures (CP 1919) daily ridgelines with painter's-order opaque
* occlusion fills and crisp horizontal baseline shoulders.
*/
function PulsarThumbnail({ active, motion }) {
	const breatheA = animClass(motion, "bv-gal-pul-a");
	const breatheB = animClass(motion, "bv-gal-pul-b");
	const beaconCls = animClass(motion, "bv-gal-pul-beacon");
	const ridges = [
		{
			y: 28,
			h: [
				0,
				0,
				1,
				4,
				8,
				12,
				7,
				10,
				5,
				2,
				1,
				0,
				0
			]
		},
		{
			y: 35,
			h: [
				0,
				0,
				2,
				5,
				11,
				15,
				9,
				6,
				8,
				3,
				1,
				0,
				0
			]
		},
		{
			y: 42,
			h: [
				0,
				0,
				1,
				2,
				4,
				3,
				5,
				2,
				1,
				1,
				0,
				0,
				0
			],
			weekend: true
		},
		{
			y: 49,
			h: [
				0,
				0,
				0,
				1,
				3,
				4,
				2,
				3,
				1,
				0,
				0,
				0,
				0
			],
			weekend: true
		},
		{
			y: 56,
			h: [
				0,
				0,
				1,
				6,
				13,
				10,
				16,
				11,
				7,
				3,
				1,
				0,
				0
			]
		},
		{
			y: 63,
			h: [
				0,
				0,
				2,
				8,
				15,
				19,
				12,
				14,
				6,
				3,
				1,
				0,
				0
			]
		},
		{
			y: 70,
			h: [
				0,
				0,
				1,
				5,
				12,
				16,
				20,
				9,
				11,
				4,
				1,
				0,
				0
			]
		},
		{
			y: 77,
			h: [
				0,
				0,
				1,
				7,
				14,
				11,
				15,
				13,
				8,
				3,
				1,
				0,
				0
			]
		},
		{
			y: 84,
			h: [
				0,
				0,
				1,
				2,
				4,
				5,
				3,
				4,
				2,
				1,
				0,
				0,
				0
			],
			weekend: true
		},
		{
			y: 91,
			h: [
				0,
				0,
				1,
				6,
				11,
				14,
				10,
				12,
				7,
				2,
				1,
				0,
				0
			]
		},
		{
			y: 98,
			h: [
				0,
				0,
				2,
				7,
				12,
				16,
				11,
				8,
				4,
				1,
				0,
				0,
				0
			]
		}
	];
	const x0 = 16;
	const x1 = 104;
	const stepX = 88 / 12;
	const buildPaths = (yBase, heights) => {
		const pts = heights.map((h, i) => [x0 + i * stepX, yBase - h]);
		let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
		for (let i = 1; i < pts.length - 1; i++) {
			const mx = ((pts[i][0] + pts[i + 1][0]) * .5).toFixed(1);
			const my = ((pts[i][1] + pts[i + 1][1]) * .5).toFixed(1);
			d += ` Q${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)} ${mx},${my}`;
		}
		const last = pts[pts.length - 1];
		d += ` L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
		const fill = `${d} L${x1.toFixed(1)},${(yBase + 2).toFixed(1)} L${x0.toFixed(1)},${(yBase + 2).toFixed(1)} Z`;
		return {
			stroke: d,
			fill
		};
	};
	return /* @__PURE__ */ React.createElement("svg", {
		className: "bv-gal-svg",
		viewBox: "0 0 120 120",
		"data-active": active ? "true" : "false",
		role: "img",
		"aria-label": "Pulse miniature: stacked weekly ridgelines with hidden-line occlusion"
	}, /* @__PURE__ */ React.createElement("line", {
		x1: "60",
		y1: "16",
		x2: "60",
		y2: "104",
		stroke: "var(--gal-ink)",
		strokeOpacity: "0.1",
		strokeWidth: "0.6",
		strokeDasharray: "1.5 2.5"
	}), ridges.map((r, idx) => {
		const { stroke, fill } = buildPaths(r.y, r.h);
		const isFront = idx === ridges.length - 1;
		const motionCls = idx === 6 ? breatheA : isFront ? breatheB : "";
		return /* @__PURE__ */ React.createElement("g", {
			key: r.y,
			className: motionCls
		}, /* @__PURE__ */ React.createElement("path", {
			d: fill,
			fill: "var(--gal-face)",
			stroke: "none"
		}), /* @__PURE__ */ React.createElement("path", {
			d: stroke,
			fill: "none",
			stroke: "var(--gal-ink)",
			strokeOpacity: isFront ? .96 : r.weekend ? .52 : .84,
			strokeWidth: isFront ? 1.2 : r.weekend ? .85 : 1,
			strokeLinejoin: "round",
			strokeLinecap: "round"
		}));
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: 67.33333333333333.toFixed(1),
		cy: 90 .toFixed(1),
		r: "2.1",
		fill: "var(--gal-agent)",
		fillOpacity: active ? .95 : .45,
		className: beaconCls
	}));
}
/**
* 07 · Resonator — Watch-sized gesture
* Mimics the Resonator viz: delicate organic luminous filaments and soft
* expanding energy ripples on a quiet dark field.
*/
function ResonatorThumbnail({ active, motion }) {
	const pulseA = animClass(motion, "bv-gal-pin-a");
	const pulseB = animClass(motion, "bv-gal-pin-b");
	return /* @__PURE__ */ React.createElement("svg", {
		className: "bv-gal-svg",
		viewBox: "0 0 120 120",
		"data-active": active ? "true" : "false",
		role: "img",
		"aria-label": "Resonator miniature: luminous organic threads and ripples"
	}, /* @__PURE__ */ React.createElement("g", {
		fill: "none",
		stroke: "var(--gal-ink)",
		strokeLinecap: "round"
	}, /* @__PURE__ */ React.createElement("path", {
		d: "M16,86 C34,68 46,56 62,52 C78,48 92,38 106,24",
		strokeWidth: "1.35",
		strokeOpacity: "0.88"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M20,38 C38,44 48,54 62,52 C72,50 84,64 102,76",
		strokeWidth: "1.15",
		strokeOpacity: "0.72"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M36,102 C44,82 54,68 62,52 C68,38 74,24 72,14",
		strokeWidth: "1.0",
		strokeOpacity: "0.62"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M46,58 C38,68 32,74 18,74",
		strokeWidth: "0.85",
		strokeOpacity: "0.48"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M76,46 C86,44 96,48 106,56",
		strokeWidth: "0.85",
		strokeOpacity: "0.48"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M52,32 C58,38 60,44 62,52",
		strokeWidth: "0.8",
		strokeOpacity: "0.44"
	}), /* @__PURE__ */ React.createElement("path", {
		d: "M62,52 C66,68 62,84 74,100",
		strokeWidth: "0.95",
		strokeOpacity: "0.56"
	})), /* @__PURE__ */ React.createElement("circle", {
		cx: "62",
		cy: "52",
		r: "20",
		fill: "none",
		stroke: "var(--gal-agent)",
		strokeWidth: "1.15",
		strokeOpacity: "0.55",
		strokeDasharray: "4 4",
		className: pulseB
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "62",
		cy: "52",
		r: "5.2",
		fill: "var(--gal-ink)",
		fillOpacity: "0.92",
		className: pulseA
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "38",
		cy: "45",
		r: "2.2",
		fill: "var(--gal-ink)",
		fillOpacity: "0.65"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "86",
		cy: "64",
		r: "2.2",
		fill: "var(--gal-agent)",
		fillOpacity: "0.75"
	}));
}
// src/gallery/types.ts
/** Identity helper that preserves literal types while enforcing VizDefinition. */
function defineViz(viz) {
	return viz;
}
/**
* Runtime invariant check for tests and plugin validation:
* guarantees every registered viz conforms to the Small Multiples contract.
*/
function validateVizRegistry(vizzes) {
	const seen = /* @__PURE__ */ new Set();
	for (const viz of vizzes) {
		if (!viz.id || seen.has(viz.id)) throw new Error(`Duplicate or empty viz id: "${viz.id}"`);
		seen.add(viz.id);
		if (typeof viz.Thumbnail !== "function") throw new Error(`Viz "${viz.id}" must provide a Thumbnail component.`);
		if (typeof viz.Component !== "function") throw new Error(`Viz "${viz.id}" must provide a Component.`);
		if (viz.thumbnailSpec.aspectRatio !== "1/1") throw new Error(`Viz "${viz.id}" thumbnail must use shared 1/1 small-multiples aspectRatio.`);
		if (viz.thumbnailSpec.motion !== "static" && viz.thumbnailSpec.motion !== "subtle") throw new Error(`Viz "${viz.id}" thumbnail motion must be "static" or "subtle".`);
		if (!viz.thumbnailSpec.caption.trim()) throw new Error(`Viz "${viz.id}" must provide a non-empty thumbnailSpec.caption.`);
		if (!viz.requires.length) throw new Error(`Viz "${viz.id}" must declare at least one ObserverCapability.`);
	}
}
// src/gallery/registry.tsx
/**
* Single registry for all visualizations in Buzz Vizz.
* Order here drives both the Gallery Home wall and the primary navigation bar.
*
* To add a new visualization to the gallery:
*   1. Build your visualization component consuming `props.observer` (RelayObserver).
*   2. Build a 1:1 watch-sized Edward Tufte Small Multiple thumbnail mimicking its visual gesture.
*   3. Add one `defineViz({ ... })` entry to `VIZ_REGISTRY` below.
*/
var VIZ_REGISTRY = [
	defineViz({
		id: "stream",
		title: "Stream",
		subtitle: "Continuous fanfold telemetry printer of live relay events",
		cadence: "Live stream",
		requires: ["live"],
		thumbnailSpec: {
			motion: "subtle",
			aspectRatio: "1/1",
			caption: "Continuous fanfold telemetry printer of live Nostr events with tractor-feed sprockets and plotted ink marks"
		},
		Thumbnail: StreamThumbnail,
		Component: (props) => /* @__PURE__ */ React.createElement(StreamVignette, props),
		showLogo: false
	}),
	defineViz({
		id: "typing",
		title: "Typing",
		subtitle: "Dithered field of active typers",
		cadence: "Live stream",
		requires: ["live", "typing"],
		thumbnailSpec: {
			motion: "subtle",
			aspectRatio: "1/1",
			caption: "Bayer-dithered discs packed left for humans and right for agents"
		},
		Thumbnail: TypingThumbnail,
		Component: ({ onControls }) => /* @__PURE__ */ React.createElement(TypingVignette, { onControls }),
		showLogo: true
	}),
	defineViz({
		id: "coronagraph",
		title: "Coronagraph",
		subtitle: "24h cross-section of the relay",
		cadence: "Live + 24h",
		requires: ["live", "dayHistory"],
		thumbnailSpec: {
			motion: "subtle",
			aspectRatio: "1/1",
			caption: "Hatched polar section comparing agent and human density across days"
		},
		Thumbnail: CoronagraphThumbnail,
		Component: () => /* @__PURE__ */ React.createElement(CoronagraphVignette, null),
		showLogo: true
	}),
	defineViz({
		id: "presence",
		title: "Presence",
		subtitle: "People disc & tethered agents",
		cadence: "Live stream",
		requires: [
			"live",
			"presence",
			"neighborhoods"
		],
		thumbnailSpec: {
			motion: "subtle",
			aspectRatio: "1/1",
			caption: "Tilted 3D disc of people with agents floating above on vertical tethers"
		},
		Thumbnail: PresenceThumbnail,
		Component: ({ onControls }) => /* @__PURE__ */ React.createElement(PresenceVignette, { onControls }),
		showLogo: true
	}),
	defineViz({
		id: "trace",
		title: "Trace",
		subtitle: "24h causal score & cascades",
		cadence: "24h archive",
		requires: ["dayEvents", "live"],
		thumbnailSpec: {
			motion: "subtle",
			aspectRatio: "1/1",
			caption: "24-hour channel hairlines linked by reply, delegation, and citation arcs"
		},
		Thumbnail: TraceThumbnail,
		Component: ({ channelId, channelName, focusEventId, compact, onControls }) => /* @__PURE__ */ React.createElement(TraceVignette, {
			channelId,
			channelName,
			focusEventId,
			compact,
			onControls
		}),
		showLogo: false
	}),
	defineViz({
		id: "pulse",
		title: "Pulse",
		subtitle: "Buzz community relay messages stacked by week or day",
		cadence: "Live + 24h",
		requires: ["live", "dayHistory"],
		thumbnailSpec: {
			motion: "subtle",
			aspectRatio: "1/1",
			caption: "Stacked Unknown Pleasures ridgelines where each row is a week (Sun–Sat) of 5-minute relay activity"
		},
		Thumbnail: PulsarThumbnail,
		Component: (props) => /* @__PURE__ */ React.createElement(PulsarVignette, props),
		showLogo: true
	}),
	defineViz({
		id: "resonator",
		title: "Resonator",
		subtitle: "Living luminous filament field shaped by live activity",
		cadence: "Live stream",
		requires: ["live"],
		requiresHardware: "webgpu",
		thumbnailSpec: {
			motion: "subtle",
			aspectRatio: "1/1",
			caption: "Abstract WebGPU field of luminous silver-white threads rippling in real time with community activity"
		},
		Thumbnail: ResonatorThumbnail,
		Component: (props) => /* @__PURE__ */ React.createElement(ResonatorVignette, props),
		showLogo: false
	})
];
function isVizSupported(viz, webgpuState) {
	if (!viz.requiresHardware) return true;
	if (viz.requiresHardware === "webgpu") return webgpuState === "supported";
	return true;
}
function getSupportedVizzes(webgpuState) {
	return VIZ_REGISTRY.filter((viz) => isVizSupported(viz, webgpuState));
}
function getVizById(id) {
	if (!id) return void 0;
	return VIZ_REGISTRY.find((viz) => viz.id === id);
}
validateVizRegistry(VIZ_REGISTRY);
// src/webgpu-support.ts
var cachedState = "unknown";
var inflightProbe = null;
var listeners = /* @__PURE__ */ new Set();
function notifyListeners() {
	listeners.forEach((cb) => {
		try {
			cb();
		} catch {}
	});
}
function getNavigatorGpu() {
	if (typeof navigator === "undefined") return null;
	const gpu = navigator.gpu;
	if (!gpu || typeof gpu.requestAdapter !== "function" || typeof gpu.getPreferredCanvasFormat !== "function") return null;
	return gpu;
}
function getWebGpuSupport() {
	return cachedState;
}
function subscribeWebGpuSupport(cb) {
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}
/**
* Probe once whether this device can initialize a hardware WebGPU adapter, device, and canvas context.
* Resolves false on unsupported browsers, headless/jsdom environments, or software-only fallback adapters.
*/
async function probeWebGpuSupport() {
	if (cachedState === "supported") return true;
	if (cachedState === "unsupported") return false;
	if (inflightProbe) return inflightProbe;
	inflightProbe = (async () => {
		const gpu = getNavigatorGpu();
		if (!gpu || typeof document === "undefined") {
			cachedState = "unsupported";
			notifyListeners();
			return false;
		}
		let device = null;
		try {
			const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" }) ?? await gpu.requestAdapter();
			if (!adapter || adapter.isFallbackAdapter === true) {
				cachedState = "unsupported";
				notifyListeners();
				return false;
			}
			const probeCanvas = document.createElement("canvas");
			probeCanvas.width = 2;
			probeCanvas.height = 2;
			if (!probeCanvas.getContext("webgpu")) {
				cachedState = "unsupported";
				notifyListeners();
				return false;
			}
			device = await adapter.requestDevice();
			const format = gpu.getPreferredCanvasFormat();
			if (!device || !format) {
				cachedState = "unsupported";
				notifyListeners();
				return false;
			}
			const info = adapter.info;
			const vendor = info?.vendor?.trim() || "";
			const arch = info?.architecture?.trim() || "";
			const desc = info?.description?.trim() || "";
			if (vendor.toLowerCase().includes("apple") || arch.toLowerCase().includes("apple"));
			else if (desc) `${desc}`;
			else if (vendor) `${vendor}`;
			cachedState = "supported";
			notifyListeners();
			return true;
		} catch {
			cachedState = "unsupported";
			notifyListeners();
			return false;
		} finally {
			try {
				device?.destroy();
			} catch {}
			inflightProbe = null;
		}
	})();
	return inflightProbe;
}
/** React hook that lazily probes WebGPU hardware support and re-renders once resolved. */
function useWebGpuSupport() {
	const [state, setState] = React.useState(() => getWebGpuSupport());
	React.useEffect(() => {
		setState(getWebGpuSupport());
		const unsub = subscribeWebGpuSupport(() => setState(getWebGpuSupport()));
		if (getWebGpuSupport() === "unknown") probeWebGpuSupport();
		return unsub;
	}, []);
	return state;
}
// src/gallery/GalleryHome.tsx
function ExpandIcon$1() {
	return /* @__PURE__ */ React.createElement("svg", {
		width: "13",
		height: "13",
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.5",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("path", { d: "M9.5 2.5H13.5V6.5" }), /* @__PURE__ */ React.createElement("path", { d: "M13.5 2.5L8.75 7.25" }), /* @__PURE__ */ React.createElement("path", { d: "M6.5 13.5H2.5V9.5" }), /* @__PURE__ */ React.createElement("path", { d: "M2.5 13.5L7.25 8.75" }));
}
function CloseIcon$1() {
	return /* @__PURE__ */ React.createElement("svg", {
		width: "13",
		height: "13",
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.6",
		strokeLinecap: "round",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("path", { d: "M4 4L12 12" }), /* @__PURE__ */ React.createElement("path", { d: "M12 4L4 12" }));
}
function formatRelayHost(url) {
	if (!url) return null;
	try {
		return new URL(url).host;
	} catch {
		return url.replace(/^wss?:\/\//, "").replace(/\/.*$/, "") || null;
	}
}
function describeObservation(state) {
	if (!state.active) return {
		tone: "idle",
		label: "Standby",
		detail: "Select a view to start observing"
	};
	const fh = state.firehose;
	if (fh.status === "live") return {
		tone: "live",
		label: `Observing${fh.channels > 0 ? ` · ${fh.channels.toLocaleString()} ch` : ""}`,
		detail: "Live relay stream · channels, global & private events"
	};
	if (fh.status === "starting" || fh.status === "connecting" || fh.status === "authenticating" || fh.status === "pairing") return {
		tone: "busy",
		label: fh.status === "pairing" ? "Approve in Buzz…" : "Connecting…",
		detail: fh.status === "pairing" ? "Waiting for read-only approval in Buzz" : "Connecting to your relay…"
	};
	if (fh.status === "error") return {
		tone: "fallback",
		label: "Buzz reader",
		detail: fh.error ? `Direct stream paused (${fh.error}) · observing via Buzz` : "Direct stream paused · observing via Buzz"
	};
	return {
		tone: "fallback",
		label: "Buzz reader",
		detail: "Observing active channels via Buzz"
	};
}
function GalleryHome({ observerState, compact = false, cacheState, vizzes, onOpenViz, onStartObserving, onPauseObserving, onPairDirectStream, onUnpairDirectStream, onClearCache, onOpenFullPage, onCloseFullPage }) {
	const webgpuState = useWebGpuSupport();
	const visibleVizzes = vizzes ?? getSupportedVizzes(webgpuState);
	const obs = describeObservation(observerState);
	const relayHost = formatRelayHost(observerState.relayUrl);
	const canPair = observerState.active && (observerState.firehose.status === "unpaired" || observerState.firehose.status === "offline" || observerState.firehose.status === "error");
	return /* @__PURE__ */ React.createElement("div", { className: `bv-gal${compact ? " compact" : ""}` }, /* @__PURE__ */ React.createElement("div", { className: "bv-gal-inner" }, /* @__PURE__ */ React.createElement("header", {
		className: "bv-gal-masthead",
		"aria-label": "Observation controls"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-gal-brand" }, /* @__PURE__ */ React.createElement("h1", { className: "bv-gal-title" }, "Buzz Vizz"), /* @__PURE__ */ React.createElement("p", { className: "bv-gal-lede" }, "Read-only relay visualizations")), /* @__PURE__ */ React.createElement("div", {
		className: `bv-gal-bar tone-${obs.tone}`,
		role: "region",
		"aria-label": "Relay observer status"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-gal-status",
		title: obs.detail
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-gal-dot",
		"aria-hidden": true
	}), /* @__PURE__ */ React.createElement("span", { className: "bv-gal-status-label" }, obs.label)), /* @__PURE__ */ React.createElement("span", {
		className: "bv-gal-bar-sep",
		"aria-hidden": true
	}), /* @__PURE__ */ React.createElement("div", { className: "bv-gal-bar-actions" }, !observerState.active ? /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cta-primary",
		onClick: onStartObserving
	}, "Start observing") : /* @__PURE__ */ React.createElement(React.Fragment, null, canPair && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cta-primary",
		onClick: onPairDirectStream
	}, "Connect direct stream"), observerState.firehose.status === "live" && onUnpairDirectStream && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cta-secondary",
		onClick: onUnpairDirectStream,
		title: "Disconnect direct relay stream and forget local pairing"
	}, "Disconnect"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cta-secondary",
		onClick: onPauseObserving
	}, "Pause")), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-cta-link",
		disabled: cacheState === "clearing",
		onClick: onClearCache,
		title: "Clear all local Buzz Vizz caches (IndexedDB days, localStorage, neighborhoods, and Firehose channel directory)"
	}, cacheState === "clearing" ? "Clearing…" : cacheState === "cleared" ? "Cache cleared" : "Clear cache"))), onOpenFullPage && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-view-btn",
		onClick: onOpenFullPage,
		"aria-label": "Open full page view",
		title: "Open full page view"
	}, /* @__PURE__ */ React.createElement(ExpandIcon$1, null), /* @__PURE__ */ React.createElement("span", null, "Full page")), onCloseFullPage && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-view-btn bv-close-btn",
		onClick: onCloseFullPage,
		"aria-label": "Close full page view",
		title: "Close full page view"
	}, /* @__PURE__ */ React.createElement(CloseIcon$1, null), /* @__PURE__ */ React.createElement("span", null, "Close"))), /* @__PURE__ */ React.createElement("main", { className: "bv-gal-wall" }, /* @__PURE__ */ React.createElement("section", {
		className: "bv-gal-grid",
		"aria-label": "Visualization gallery"
	}, visibleVizzes.map((viz) => {
		const Thumb = viz.Thumbnail;
		return /* @__PURE__ */ React.createElement("button", {
			key: viz.id,
			type: "button",
			className: "bv-gal-tile",
			title: viz.thumbnailSpec.caption,
			onClick: () => onOpenViz(viz.id)
		}, /* @__PURE__ */ React.createElement("div", {
			className: "bv-gal-dial",
			"data-motion": viz.thumbnailSpec.motion
		}, /* @__PURE__ */ React.createElement(Thumb, {
			active: observerState.active,
			motion: viz.thumbnailSpec.motion
		})), /* @__PURE__ */ React.createElement("div", { className: "bv-gal-meta" }, /* @__PURE__ */ React.createElement("div", { className: "bv-gal-tile-title" }, viz.title), /* @__PURE__ */ React.createElement("div", { className: "bv-gal-tile-sub" }, viz.subtitle)));
	}))), /* @__PURE__ */ React.createElement("footer", {
		className: "bv-gal-colophon",
		"aria-label": "Observer details"
	}, /* @__PURE__ */ React.createElement("span", { className: "bv-gal-colophon-left" }, /* @__PURE__ */ React.createElement("span", { className: "bv-gal-colophon-tag" }, visibleVizzes.length, " views · Local"), relayHost && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", {
		className: "bv-gal-colophon-sep",
		"aria-hidden": true
	}, "·"), /* @__PURE__ */ React.createElement("span", { className: "bv-gal-colophon-host" }, relayHost))), /* @__PURE__ */ React.createElement("span", { className: "bv-gal-colophon-detail" }, obs.detail))));
}
// src/BuzzVizzPage.tsx
function ExpandIcon() {
	return /* @__PURE__ */ React.createElement("svg", {
		width: "13",
		height: "13",
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.5",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("path", { d: "M9.5 2.5H13.5V6.5" }), /* @__PURE__ */ React.createElement("path", { d: "M13.5 2.5L8.75 7.25" }), /* @__PURE__ */ React.createElement("path", { d: "M6.5 13.5H2.5V9.5" }), /* @__PURE__ */ React.createElement("path", { d: "M2.5 13.5L7.25 8.75" }));
}
function CloseIcon() {
	return /* @__PURE__ */ React.createElement("svg", {
		width: "13",
		height: "13",
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.6",
		strokeLinecap: "round",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("path", { d: "M4 4L12 12" }), /* @__PURE__ */ React.createElement("path", { d: "M12 4L4 12" }));
}
function BuzzVizzPage({ compact = false, initialVizId = null, channelId, channelName, focusEventId, onOpenFullPage, onCloseFullPage }) {
	const [activeVizId, setActiveVizId] = React.useState(() => initialVizId ?? (focusEventId ? "trace" : null));
	const [controls, setControls] = React.useState(null);
	const [bannerDismissed, setBannerDismissed] = React.useState(false);
	const [observerMenuOpen, setObserverMenuOpen] = React.useState(false);
	const [cacheState, setCacheState] = React.useState("idle");
	const [cacheEpoch, setCacheEpoch] = React.useState(0);
	const [isLightTheme, setIsLightTheme] = React.useState(() => isHostLightTheme());
	const root = React.useRef(null);
	const observerMenuRef = React.useRef(null);
	const cacheTimerRef = React.useRef(null);
	const observerState = useObserverState();
	const firehose = observerState.firehose;
	const webgpuState = useWebGpuSupport();
	const availableVizzes = React.useMemo(() => getSupportedVizzes(webgpuState), [webgpuState]);
	React.useEffect(() => mountObserverSurface(), []);
	React.useEffect(() => {
		if (initialVizId) startObserving();
	}, [initialVizId]);
	React.useEffect(() => {
		return () => {
			if (cacheTimerRef.current !== null) clearTimeout(cacheTimerRef.current);
		};
	}, []);
	const prevFocusRef = React.useRef(void 0);
	React.useEffect(() => {
		if (focusEventId && focusEventId !== prevFocusRef.current) {
			prevFocusRef.current = focusEventId;
			startObserving();
			setActiveVizId((cur) => {
				if (cur !== "trace") setControls(null);
				return "trace";
			});
		}
	}, [focusEventId]);
	React.useEffect(() => {
		if (!observerMenuOpen) return;
		const onPointerDown = (e) => {
			if (observerMenuRef.current && !observerMenuRef.current.contains(e.target)) setObserverMenuOpen(false);
		};
		const onKeyDown = (e) => {
			if (e.key === "Escape") setObserverMenuOpen(false);
		};
		window.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [observerMenuOpen]);
	React.useEffect(() => {
		const el = root.current;
		setIsLightTheme(isHostLightTheme(el));
		let timer = 0;
		const stop = subscribeHostTheme((nextLight) => {
			setIsLightTheme(nextLight);
			root.current?.classList.add("theme-fading");
			window.clearTimeout(timer);
			timer = window.setTimeout(() => root.current?.classList.remove("theme-fading"), 1300);
		}, el);
		return () => {
			stop();
			window.clearTimeout(timer);
		};
	}, []);
	const rawActiveViz = getVizById(activeVizId);
	const activeViz = rawActiveViz && isVizSupported(rawActiveViz, webgpuState) ? rawActiveViz : void 0;
	const openViz = (id) => {
		startObserving();
		if (id !== activeVizId) {
			setControls(null);
			setActiveVizId(id);
		}
	};
	const goHome = () => {
		setObserverMenuOpen(false);
		setControls(null);
		setActiveVizId(null);
	};
	const onStartObserving = () => {
		setBannerDismissed(false);
		startObserving();
	};
	const onPauseObserving = () => {
		setObserverMenuOpen(false);
		pauseObserving();
	};
	const onPairDirectStream = () => {
		setObserverMenuOpen(false);
		setBannerDismissed(false);
		relayObserver.pairDirectStream();
	};
	const onUnpairDirectStream = () => {
		setObserverMenuOpen(false);
		relayObserver.unpairDirectStream();
	};
	const onClearCache = () => {
		setObserverMenuOpen(false);
		if (cacheTimerRef.current !== null) {
			clearTimeout(cacheTimerRef.current);
			cacheTimerRef.current = null;
		}
		setCacheState("clearing");
		clearAllCaches().finally(() => {
			setCacheEpoch((n) => n + 1);
			setCacheState("cleared");
			cacheTimerRef.current = setTimeout(() => {
				cacheTimerRef.current = null;
				setCacheState("idle");
			}, 2400);
		});
	};
	const handleOpenFullPage = onOpenFullPage ? () => {
		setObserverMenuOpen(false);
		onOpenFullPage({
			activeVizId,
			channelId,
			channelName,
			focusEventId
		});
	} : void 0;
	const handleCloseFullPage = onCloseFullPage ? () => {
		setObserverMenuOpen(false);
		onCloseFullPage();
	} : void 0;
	const isBusy = observerState.active && (firehose.status === "starting" || firehose.status === "connecting" || firehose.status === "authenticating" || firehose.status === "pairing");
	const canPair = observerState.active && (firehose.status === "unpaired" || firehose.status === "offline" || firehose.status === "error");
	const showBanner = Boolean(activeViz) && observerState.active && !bannerDismissed && (firehose.status === "unpaired" || firehose.status === "pairing" || firehose.status === "error" || firehose.status === "unavailable");
	const pillTone = !observerState.active ? "idle" : firehose.status === "live" ? "live" : isBusy ? "busy" : "fallback";
	const pillLabel = !observerState.active ? "Standby" : firehose.status === "live" ? `Observing${firehose.channels > 0 ? ` · ${firehose.channels.toLocaleString()} ch` : ""}` : firehose.status === "pairing" ? "Approve in Buzz…" : isBusy ? "Connecting…" : "Buzz reader";
	const onShellPointerDown = (e) => {
		const target = e.target;
		if (target && target.closest("input, textarea, select, button, a, [contenteditable=''], [contenteditable='true'], [tabindex]")) return;
		root.current?.focus({ preventScroll: true });
	};
	return /* @__PURE__ */ React.createElement("div", {
		className: `buzz-vizz bv-shell${compact ? " bv-compact" : ""}`,
		"data-bv-theme": isLightTheme ? "light" : "dark",
		tabIndex: -1,
		onPointerDown: onShellPointerDown,
		ref: root
	}, activeViz && /* @__PURE__ */ React.createElement("header", { className: "bv-chrome" }, /* @__PURE__ */ React.createElement("div", { className: "bv-bar" }, /* @__PURE__ */ React.createElement("div", { className: "bv-nav-group" }, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-home-btn",
		onClick: goHome,
		title: "Back to visualization gallery"
	}, /* @__PURE__ */ React.createElement("span", { "aria-hidden": true }, "←"), /* @__PURE__ */ React.createElement("span", null, "Gallery")), /* @__PURE__ */ React.createElement("span", {
		className: "bv-bar-sep",
		"aria-hidden": true
	}), /* @__PURE__ */ React.createElement("nav", {
		className: "bv-nav",
		"aria-label": "Switch visualization"
	}, availableVizzes.map((item) => /* @__PURE__ */ React.createElement("button", {
		key: item.id,
		type: "button",
		className: `bv-tab${item.id === activeViz.id ? " on" : ""}`,
		"aria-current": item.id === activeViz.id ? "page" : void 0,
		onClick: () => openViz(item.id)
	}, item.title)))), /* @__PURE__ */ React.createElement("div", { className: "bv-bar-right" }, cacheState === "cleared" && /* @__PURE__ */ React.createElement("span", {
		className: "bv-cache-toast",
		role: "status"
	}, "Cache cleared"), /* @__PURE__ */ React.createElement("div", {
		className: "bv-obs-wrap",
		ref: observerMenuRef
	}, !observerState.active ? /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-fh-pill cta",
		onClick: onStartObserving,
		title: "Start observing the relay"
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-fh-dot",
		"aria-hidden": true
	}), "Start observing") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: `bv-fh-pill ${pillTone}`,
		"aria-expanded": observerMenuOpen,
		"aria-haspopup": "menu",
		title: "Relay observation and cache controls",
		onClick: () => setObserverMenuOpen((v) => !v)
	}, /* @__PURE__ */ React.createElement("span", {
		className: "bv-fh-dot",
		"aria-hidden": true
	}), /* @__PURE__ */ React.createElement("span", null, pillLabel), /* @__PURE__ */ React.createElement("span", {
		className: "bv-fh-caret",
		"aria-hidden": true
	}, /* @__PURE__ */ React.createElement("svg", {
		width: "10",
		height: "10",
		viewBox: "0 0 10 10",
		fill: "none"
	}, /* @__PURE__ */ React.createElement("path", {
		d: "M2.25 3.75L5 6.5L7.75 3.75",
		stroke: "currentColor",
		strokeWidth: "1.4",
		strokeLinecap: "round",
		strokeLinejoin: "round"
	})))), observerMenuOpen && /* @__PURE__ */ React.createElement("div", {
		className: "bv-obs-menu",
		role: "menu",
		"aria-label": "Relay observation controls"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-obs-meta" }, firehose.status === "live" ? `Direct relay stream${firehose.channels > 0 ? ` · ${firehose.channels.toLocaleString()} ch` : ""}` : isBusy ? "Connecting to direct stream" : "Buzz HTTP session reader"), canPair && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		role: "menuitem",
		className: "bv-obs-item",
		onClick: onPairDirectStream
	}, "Connect direct stream"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		role: "menuitem",
		className: "bv-obs-item",
		onClick: onClearCache
	}, "Clear all caches"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		role: "menuitem",
		className: "bv-obs-item",
		onClick: onPauseObserving
	}, "Pause observing"), firehose.status === "live" && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		role: "menuitem",
		className: "bv-obs-item danger",
		onClick: onUnpairDirectStream
	}, "Disconnect direct stream")))), handleOpenFullPage && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-view-btn",
		onClick: handleOpenFullPage,
		"aria-label": "Open full page view",
		title: "Open full page view"
	}, /* @__PURE__ */ React.createElement(ExpandIcon, null), /* @__PURE__ */ React.createElement("span", null, "Full page")), handleCloseFullPage && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-view-btn bv-close-btn",
		onClick: handleCloseFullPage,
		"aria-label": "Close full page view",
		title: "Close full page view"
	}, /* @__PURE__ */ React.createElement(CloseIcon, null), /* @__PURE__ */ React.createElement("span", null, "Close")))), controls && /* @__PURE__ */ React.createElement("div", {
		className: "bv-subbar",
		role: "toolbar",
		"aria-label": `${activeViz.title} controls`
	}, controls)), showBanner && /* @__PURE__ */ React.createElement("div", {
		className: `bv-banner ${firehose.status}`,
		role: "status"
	}, /* @__PURE__ */ React.createElement("div", { className: "bv-banner-copy" }, firehose.status === "unpaired" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("strong", null, "Using Buzz HTTP reader"), " — Pair once to observe the relay directly across all entitled channels at full WebSocket speed."), firehose.status === "pairing" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("strong", null, "Waiting for Buzz approval…"), " — Approve the read-only pairing prompt in Buzz to begin direct relay observation."), firehose.status === "error" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("strong", null, "Direct stream paused"), " — ", firehose.error || "Could not reach the relay WebSocket.", " ", "Falling back to Buzz's HTTP reader."), firehose.status === "unavailable" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("strong", null, "Direct stream permission needed"), " — Open", " ", /* @__PURE__ */ React.createElement("strong", null, "Settings → Plugins → Buzz Vizz → Update"), " to enable the local relay observer process.")), /* @__PURE__ */ React.createElement("div", { className: "bv-banner-actions" }, (firehose.status === "unpaired" || firehose.status === "error") && /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-banner-btn",
		onClick: onPairDirectStream
	}, "Connect direct stream"), /* @__PURE__ */ React.createElement("button", {
		type: "button",
		className: "bv-banner-dismiss",
		"aria-label": "Dismiss notice",
		onClick: () => setBannerDismissed(true)
	}, "×"))), /* @__PURE__ */ React.createElement("div", { className: "bv-stage" }, !activeViz ? /* @__PURE__ */ React.createElement(GalleryHome, {
		observerState,
		compact,
		cacheState,
		vizzes: availableVizzes,
		onOpenViz: openViz,
		onStartObserving,
		onPauseObserving,
		onPairDirectStream,
		onUnpairDirectStream,
		onClearCache,
		onOpenFullPage: handleOpenFullPage,
		onCloseFullPage: handleCloseFullPage
	}) : /* @__PURE__ */ React.createElement("div", {
		className: "art-present",
		key: `${activeViz.id}:${cacheEpoch}`
	}, /* @__PURE__ */ React.createElement(activeViz.Component, {
		observer: relayObserver,
		compact,
		channelId,
		channelName,
		focusEventId,
		onControls: setControls
	}), activeViz.showLogo && /* @__PURE__ */ React.createElement(BuzzLogo, null))));
}
// src/index.tsx
var inject = [
	"react",
	"pages",
	"panels",
	"relay",
	"host",
	"conversation",
	"navigation"
];
var DEFAULT_PLUGIN_ID = "xyz.block.buzz-vizz";
var PAGE_ID = "main";
var PANEL_TARGET = "buzz-vizz:panel";
var SCOPED_PANEL_PREFIX = "buzz-vizz-panel:";
var VIZZ_ICON = "data:image/svg+xml," + encodeURIComponent("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\"><style>svg{color:#525252}@media (prefers-color-scheme:dark){svg{color:#c7c7c7}}</style><circle cx=\"12\" cy=\"12\" r=\"9\" opacity=\"0.45\"/><circle cx=\"12\" cy=\"12\" r=\"4.8\" opacity=\"0.85\"/><circle cx=\"12\" cy=\"12\" r=\"1.8\" fill=\"currentColor\" stroke=\"none\"/></svg>");
function VizzIcon() {
	return /* @__PURE__ */ React.createElement("svg", {
		width: "16",
		height: "16",
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.4",
		strokeLinecap: "round",
		"aria-hidden": "true"
	}, /* @__PURE__ */ React.createElement("circle", {
		cx: "8",
		cy: "8",
		r: "6",
		opacity: "0.45"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "8",
		cy: "8",
		r: "3.2",
		opacity: "0.8"
	}), /* @__PURE__ */ React.createElement("circle", {
		cx: "8",
		cy: "8",
		r: "1.1",
		fill: "currentColor",
		stroke: "none"
	}));
}
function isOwnPageTarget(target, pluginId) {
	if (!target) return false;
	if (target.kind === "page") return target.pluginId === pluginId && target.pageId === PAGE_ID;
	const legacyOrPlugin = target;
	if (legacyOrPlugin.kind === "plugin") return legacyOrPlugin.pluginId === pluginId && (legacyOrPlugin.pageId === void 0 || legacyOrPlugin.pageId === PAGE_ID);
	return false;
}
function TraceMessageAction({ message, open, close }) {
	React.useEffect(() => {
		const ch = message.channelId ? `?h=${encodeURIComponent(message.channelId)}` : "";
		open(`buzz-vizz:trace:${message.id}${ch}`);
		close();
	}, [
		message.id,
		message.channelId,
		open,
		close
	]);
	return null;
}
function apply(ctx) {
	bindReact(ctx.react);
	let disposed = false;
	let lastReturnTarget = null;
	let pendingFullPageView = null;
	let explicitFullPagePending = false;
	let explicitFullPageEntryId = null;
	let redirectToken = 0;
	const cancelPendingRedirect = () => {
		redirectToken++;
	};
	const resolvePluginId = () => {
		return ((typeof ctx.pages?.snapshot === "function" ? ctx.pages.snapshot() : void 0)?.find((p) => p.component === BuzzVizzWorkspacePage))?.pluginId ?? DEFAULT_PLUGIN_ID;
	};
	const resolvePanelTarget = () => `${SCOPED_PANEL_PREFIX}${resolvePluginId()}`;
	const rememberReturnTarget = (target) => {
		if (!target || target.kind === "settings") return;
		if (isOwnPageTarget(target, resolvePluginId())) return;
		lastReturnTarget = target;
	};
	const redirectToConversationSidePanel = (convTarget) => {
		const nav = ctx.navigation;
		const panels = ctx.panels;
		if (!nav || typeof nav.open !== "function" || !panels || typeof panels.requestOpen !== "function") return;
		const token = ++redirectToken;
		const { detail: _detail, ...cleanTarget } = convTarget;
		(async () => {
			const result = await nav.open(cleanTarget, { replace: true });
			if (disposed || token !== redirectToken) return;
			if (result?.status === "cancelled" || result?.status === "superseded") return;
			const tryOpenPanel = (attemptsLeft) => {
				if (disposed || token !== redirectToken) return;
				if (panels.requestOpen({
					target: resolvePanelTarget(),
					channelId: convTarget.channelId
				})) return;
				if (attemptsLeft > 0) {
					(typeof requestAnimationFrame === "function" ? requestAnimationFrame : (cb) => setTimeout(cb, 16))(() => tryOpenPanel(attemptsLeft - 1));
					return;
				}
				explicitFullPagePending = true;
				nav.open({
					version: 1,
					kind: "page",
					pluginId: resolvePluginId(),
					pageId: PAGE_ID
				}, { replace: true });
			};
			tryOpenPanel(10);
		})();
	};
	const openFullPage = (snapshot, closeCompanion) => {
		const nav = ctx.navigation;
		if (!nav || typeof nav.open !== "function") return;
		cancelPendingRedirect();
		rememberReturnTarget(typeof nav.snapshot === "function" ? nav.snapshot()?.entry?.target : void 0);
		explicitFullPagePending = true;
		pendingFullPageView = snapshot;
		closeCompanion?.();
		nav.open({
			version: 1,
			kind: "page",
			pluginId: resolvePluginId(),
			pageId: PAGE_ID
		});
	};
	const closeFullPage = (entryId) => {
		const nav = ctx.navigation;
		if (!nav) return;
		cancelPendingRedirect();
		explicitFullPagePending = false;
		explicitFullPageEntryId = null;
		const snap = typeof nav.snapshot === "function" ? nav.snapshot() : void 0;
		const pluginId = resolvePluginId();
		const fallback = lastReturnTarget ?? {
			version: 1,
			kind: "home"
		};
		const visitId = entryId ?? snap?.entry?.id;
		if (typeof nav.dismiss === "function") {
			nav.dismiss(visitId ? [visitId] : (target) => isOwnPageTarget(target, pluginId), fallback);
			return;
		}
		if (snap?.canGoBack && typeof nav.back === "function") {
			nav.back();
			return;
		}
		if (typeof nav.open === "function") nav.open(fallback);
	};
	function BuzzVizzWorkspacePage({ navigation }) {
		const entryId = navigation?.entryId;
		const [mountMode] = React.useState(() => {
			if (explicitFullPagePending || entryId !== void 0 && entryId === explicitFullPageEntryId) return {
				handoff: pendingFullPageView,
				redirectTarget: null
			};
			const prev = lastReturnTarget;
			return {
				handoff: null,
				redirectTarget: prev?.kind === "conversation" && typeof ctx.navigation?.open === "function" && typeof ctx.panels?.requestOpen === "function" ? prev : null
			};
		});
		React.useEffect(() => {
			if (mountMode.redirectTarget) {
				redirectToConversationSidePanel(mountMode.redirectTarget);
				return;
			}
			if (entryId) explicitFullPageEntryId = entryId;
			explicitFullPagePending = false;
			if (mountMode.handoff && pendingFullPageView === mountMode.handoff) pendingFullPageView = null;
		}, [entryId, mountMode]);
		if (mountMode.redirectTarget) return null;
		const handleClose = ctx.navigation ? () => closeFullPage(entryId) : void 0;
		return /* @__PURE__ */ React.createElement(BuzzVizzPage, {
			initialVizId: mountMode.handoff?.activeVizId ?? null,
			channelId: mountMode.handoff?.channelId,
			channelName: mountMode.handoff?.channelName,
			focusEventId: mountMode.handoff?.focusEventId,
			onCloseFullPage: handleClose
		});
	}
	function BuzzVizzPanel({ target, channelContext, context, close }) {
		const parsed = target ? parseTraceInput(target) : null;
		const channelId = parsed?.channelId ?? channelContext?.channelId ?? context?.channelId;
		const channelName = channelContext?.channelName;
		const focusEventId = parsed?.eventId;
		const isShellCompanion = !channelContext && !context;
		const handleOpenFullPage = ctx.navigation && typeof ctx.navigation.open === "function" ? (snapshot) => openFullPage(snapshot, isShellCompanion ? close : void 0) : void 0;
		return /* @__PURE__ */ React.createElement(BuzzVizzPage, {
			compact: true,
			channelId,
			channelName,
			focusEventId,
			onOpenFullPage: handleOpenFullPage
		});
	}
	ctx.effect(() => {
		const stopStyles = mountStyles();
		const stopObserver = configureObserver(ctx.relay, ctx.host, ctx.navigation);
		return () => {
			disposed = true;
			cancelPendingRedirect();
			stopObserver();
			stopStyles();
			pendingFullPageView = null;
			lastReturnTarget = null;
			explicitFullPagePending = false;
			explicitFullPageEntryId = null;
		};
	});
	ctx.pages.register({
		id: PAGE_ID,
		title: "Buzz Vizz",
		icon: VIZZ_ICON,
		layout: "workspace",
		primary: true,
		placement: "topbar",
		component: BuzzVizzWorkspacePage
	});
	ctx.effect(() => {
		const nav = ctx.navigation;
		const syncReturnTarget = () => {
			if (nav && typeof nav.snapshot === "function") rememberReturnTarget(nav.snapshot()?.entry?.target);
		};
		syncReturnTarget();
		const stopNav = nav && typeof nav.subscribe === "function" ? nav.subscribe(syncReturnTarget) : void 0;
		return () => {
			stopNav?.();
		};
	});
	ctx.panels.register({
		id: "vizz",
		title: "Buzz Vizz",
		matches: (target) => target === resolvePanelTarget() || target === PANEL_TARGET || target.startsWith("buzz-vizz:"),
		channelPlacement: "side",
		keepOpen: true,
		component: BuzzVizzPanel
	});
	ctx.conversation?.registerMessageAction({
		id: "trace-message",
		title: "Trace in Buzz Vizz",
		icon: VizzIcon,
		matches: (message) => Boolean(message?.id),
		component: TraceMessageAction
	});
}
export { apply, inject };
