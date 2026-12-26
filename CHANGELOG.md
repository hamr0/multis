# Changelog

All notable changes to multis. Pre-stable (0.x) — versions track feature milestones, not releases.

## [0.23.1] — 2026-12-26

### Changed

- **Dependencies:** `bare-agent` `^0.63.0` → `^0.65.0`, `litectx` `^0.36.0` → `^0.44.0`, `mammoth` `^1.8.0` → `^1.13.0`, `@huggingface/transformers` `^4.2.0` → `^4.3.2`. `cron-parser` `^5.10.1` is now a direct dependency, so `/cron` cannot be left without it.

### Fixed

- **`/remind`, `/cron`, `/jobs` and `/cancel` work again.** Jobs keep their chat, platform and `--agent` flag, so `--agent` jobs now run the agent. One-time reminders fire once, and `/cancel` takes the number shown by `/jobs`. `/jobs` marks a recurring job that can no longer be scheduled as failed.
- **A one-time reminder or job result that cannot be sent is retried** after 1, 5 and 15 minutes, then hourly. It is dropped only after 24 hours and at least 5 tries. A failed send does not run an `--agent` job again. Repeating jobs are not retried.
- **A job is sent only on its own platform**, and the scheduler starts after the platforms have connected.
- **`--agent` with no task is rejected** by `/remind` and `/cron`.
- **The tool-round limit (`max_tool_rounds`) applies to each question.** It was counted across the whole process, so tools stopped working until a restart. A `/plan` counts as one question.
- **Telegram messages over 4096 characters are split** instead of failing to send.
- **A slow file search says it took too long.** A cut-off text search returns the matches it had found, without saying the list is incomplete. A cut-off `find_files` can still lose matches.
- **multis refuses to start if it cannot write its memory database**, and names the file to fix.

### Security

- **`--agent` jobs get read-only tools only:** `search_docs`, `recall_memory`, `read_file`, `grep_files`, `find_files` and `system_info`. They cannot run shell commands or send files.
- **A spent cost cap (`max_cost_per_run`) now stops chat too**, including `/ask`, `/plan` steps and `--agent` jobs. A contact sees no figures: they get the hand-off line once and you are notified. To lift the cap: `multis stop`, raise it, delete `~/.multis/run/budget.json`, `multis start`. Planning a `/plan` and the `/remember` duplicate check are not counted. A one-time `--agent` job that fires while the cap is spent is not run later.
- **Halt and approval notices are never sent to a contact.**
- **`grep_files` and `find_files` leave out files under denied paths**, even when the search starts above them. This does not cover shell commands (`cat` can still read a denied file) or hard links.
- **The screenshot tool no longer takes an output path.** It saves to a new temporary directory, so it cannot overwrite a file.
- **`mammoth` below 1.13.0 can be frozen by a small DOCX** (GHSA-fp33-4hh4-xjj5), and `semver` is updated to 7.8.6 (GHSA-rfgr-cjwv-66j6).

### Upgrade note

- **Some `governance.json` command entries accepted by 0.23.0 now stop startup.** The error names the entry.
  - `denylist` entries must be a plain command name, optionally followed by arguments, one space apart. The name starts with an ASCII letter or digit and holds only letters, digits and `_ . + -`; the entry ends in a letter, digit, `_` or `++`. Refused, for example: paths as the command (`/usr/bin/curl`, `./run.sh`), quotes, shell characters, leading, trailing or doubled spaces, tabs, a trailing `/` or other punctuation (`rm -rf /`), and non-ASCII names. Write the plain command name (`curl`, `rm`). A name ending in `++` is accepted but never asks for the PIN.
  - `allowlist` entries holding `;`, `&`, `<`, `>`, a backquote or a line break are now refused. Some pattern characters 0.23.0 refused there (such as `*`, `?`, `^`) are now accepted and matched as literal text.
- **Jobs saved by earlier versions are never sent**, because they have no chat. `/jobs` still lists them; remove them with `/cancel <job-id>` and create them again.

## [0.23.0] — 2026-12-02

### Changed

- **Breaking: Node >= 22 is now required** (`engines.node` was `>=20.0.0`). `multis doctor` checks the Node version and fails below 22. Docs updated to say Node 22+.
- **Bumped `bareguard` `^0.12.0` → `^0.41.0` and `bare-agent` `^0.29.0` → `^0.63.0`.** The bare-agent GUESSTIMATE pricing warning is now logged once per process. multis sets no cost cap by default (`security.max_cost_per_run` is unset), so no pricing option was added; a briefly added `llm.rates` knob was removed again.
- **bareguard 0.40+ closed defaults are now stated explicitly.** `tools.allowlist` is derived from the capability registry, `bash.allow` is always set, and `net.allowDomains` is `['*']` with `denyPrivateIps` on. Behaviour for existing setups is unchanged; nothing is left implicitly open or closed.
- **`llm.legacy_max_tokens` is now passed through to the OpenAI provider.**
- **`package.json` `allowScripts` no longer lists `sharp`** (sharp 0.35.x has no install script). npm 12 global installs need `--allow-scripts=better-sqlite3,onnxruntime-node,protobufjs`.

### Fixed

- **A bad `governance.json` now fails closed with a clear error.** Previously only a missing file fell back to empty rules. Now only a missing file (ENOENT) does; unparseable JSON throws an error naming the file instead of silently loading no rules.
- **`multis start` checks governance before spawning the daemon**, so a bad file is reported in the terminal rather than the daemon dying in the background.

### Security

- **`governance.json` entries are validated.** Regex or glob-style command entries (containing `.*`, `.+`, `^`, `$`, `?`, `{`, `}`, `)` and similar) are rejected, because bareguard matches commands as a literal prefix and such entries never match what the owner intended. Relative path entries are rejected too; use absolute paths.
- **`npm audit --omit=dev` now reports 0 vulnerabilities** (the previously accepted `sprintf-js` moderate is gone).

### Upgrade note

- An existing `~/.multis/auth/governance.json` containing regex/glob-style command entries, relative paths, or invalid JSON now stops `multis start` (and the daemon) with a readable message naming the bad entry. Edit or remove those entries, then start again.

## [0.22.7] — 2026-10-11

### Changed

- **Bumped `litectx` `^0.35.0` → `^0.36.0`.** 0.36.0 changes episode-to-fact promotion to count recall→fetch cycles instead of raw recall appearances. multis recalls with `body:true`, so promotion keeps working unchanged (verified against the installed 0.36.0: a DB written by 0.35 opens, scopes stay fenced, and 11 `body:true` recalls promote an episode at the threshold of 10; no-body recalls and fetch-only access count 0). Promotion counts accumulated under 0.35 are not backfilled, so episodes that were near the threshold restart counting. Comment and doc wording that described raw recall appearances was updated (`src/config.js`, `src/context/index.js`, PRD, `CLAUDE.md`, blueprint). No new feature.

## [0.22.6] — 2026-10-11

### Security

- **`npm audit fix` (lockfile-only, no `--force`) clears the high advisories in `adm-zip`, `sharp` and `@xmldom/xmldom`, plus `protobufjs`.** Resolved versions: `@huggingface/transformers` 4.3.1, `onnxruntime-node` 1.30.0, `adm-zip` 0.6.1, `sharp` 0.35.5, `protobufjs` 7.6.6, `@xmldom/xmldom` 0.8.15, `mammoth` 1.13.0. One moderate advisory remains: `sprintf-js` via `mammoth` → `argparse`, fixable only by a breaking `mammoth` downgrade — accepted.

### Fixed

- **`npm test` no longer launches real desktop programs.** The desktop-tools shell-injection test spawned the real `xdg-open` (plus `xclip`, `gnome-screenshot`/`grim`, `nmcli`) with the `$(touch …)` payload, popping a file-manager error dialog on every run. Recording stubs on `PATH` now stand in for them, and the test asserts each received the payload verbatim as a single argv element (stronger than the old sentinel-only check). Test-only; no end-user behaviour change.

## [0.22.5] — 2026-10-11

### Changed

- **Publish workflow hardened against a Hugging Face outage or hang.** The always-on embeddings test downloads the `Xenova/all-MiniLM-L6-v2` model on a fresh runner, and transformers' fetch has no timeout. `publish.yml` now caches the model (`actions/cache`, restored *after* `npm ci` because transformers.js keeps it inside `node_modules`, which `npm ci` deletes; key = model id + installed transformers version), caps the whole job at 10 minutes (about 5.6x the longest recent successful run), caps the Test step at 6 minutes, bounds the registry poll (`npm view` with a 15s fetch timeout and one retry, about 40s per call), and emits a warning-only step when the model cache is empty. This bounds a hang; it does not stop a Hugging Face outage from blocking a cache-miss publish. The cache has not yet been verified on a real Actions run.
- **`/forget` relevance threshold stays at 0.30; docs and comments now state the measured, overlapping ranges.** Unrelated KNN noise reaches a cosine of about 0.32 while genuine paraphrases span about 0.29-0.49, so no single cosine threshold separates them. 0.30 is recorded as an accepted trade-off (`src/bot/handlers.js`, `src/config.js`, `docs/01-product/prd.md`), and the PRD describes the filter as keeping `keyword` OR `sim >= threshold` (not the retired `score > 0`). Comment and doc changes only — no behaviour change.
- **`CLAUDE.md`**: `AGENT_RULES.md` is now an on-demand reference (plain path) rather than an auto-loaded `@` include, so it is not pulled into every session.
- **Docs refreshed**: testing guide (641-test count, stale per-layer counts removed, the embeddings test's Hugging Face dependency and the publish model cache noted), knowledge base, and PRD.
- **Always-on embeddings-mode `/forget` test** (`test/`): the suite was BM25-only, so nothing exercised the embeddings-on `/forget` path — the production default (`memory.semantic:true`). The new test runs the real `factCandidates` and the real `/forget` handler against the installed litectx with the real embedder, asserts `keyword` true/false, and asserts that an exact-word fact with cosine below the 0.30 threshold is still offered while KNN noise is not. Mutation-proven against both the keyword mapping and the filter clause. Test-only; no end-user behaviour change.

## [0.22.4] — 2026-10-10

### Changed — litectx 0.30 → 0.35: `/forget` relevance filter moves off the retired `score` proxy

- **Bumped `litectx` `^0.30.0` → `^0.35.0`.** 0.35.0 redefines `recall`'s `score` to the per-query min-max-scaled **fused** rank value (scaled BM25 + embedWeight × scaled cosine), so a meaning-only KNN nominee now scores `> 0` too — `score > 0` is no longer a reliable "this hit matched a query word" signal. 0.35.0 ships a dedicated per-hit boolean `keyword` for that instead (requested by multis, recorded in `docs/01-product/prd.md` §7): `true` = matched the FTS keyword index, `false` = added by meaning only. `keyword` is slightly wider than "contains the word" (id/path tokens count, terms are porter-stemmed), both erring toward keep — the safe direction for `/forget`.
- **Targeted `/forget <topic>` now filters on `keyword` instead of `score > 0`** (`src/bot/handlers.js`, `src/context/index.js factCandidates`). Behaviour is unchanged where it already worked — an exact-word hit is still kept even when its cosine is below the match threshold (the load-bearing case; validated at a real cosine of 0.23 against the installed 0.35.0), and an unrelated topic that KNN surfaced as its always-present nearest neighbour is still dropped (the "unicorn bug" the filter exists to stop). The BM25-only passthrough (no cosine → keep all, recall is already keyword-precise) is retained, so the embeddings-off path is byte-identical. `factCandidates` now carries `keyword` through and no longer returns the (now-meaningless-as-a-keyword-proxy) `score`; `sim` (the M13 cosine) is unchanged.
- Validated against the **installed** 0.35.0 artifact (failable POC: `keyword` correct for lexical vs. meaning-only hits, a keyword hit kept at cosine 0.23 while a cosine-only filter drops it) and mutation-proven in the suite (drop the `keyword` clause → the low-cosine keyword hit is wrongly filtered; strip the mapping → the real-path `factCandidates` test fails). 639/639.

### Fixed

- **The publish workflow now fails when `package-lock.json`'s version drifts from `package.json`.** npm writes that field on install, so a release that bumps `package.json` without running one leaves it behind — and nothing caught it: `npm ci` fails when the lockfile's *dependency* entries disagree, but never checks the lockfile's copy of the project's own version. `scripts/check-lockfile.mjs` (`npm run check:lockfile`) compares both places npm writes it and runs in the publish workflow. No lockfile is not a failure.

## [0.22.3] — 2026-07-15

### Changed — foundation refresh: bare-agent 0.19 → 0.29, litectx 0.27 → 0.30

- **Bumped `bare-agent` `^0.19.0` → `^0.29.0`.** Every multis-consumed primitive (Loop, Retry, CircuitBreaker, HaltError, unitAssembler, Scheduler, Planner/runPlan, wireGate + defaultActionTranslator, the Anthropic/OpenAI/Ollama providers) verified against the installed artifact — no signature broke; the `halt:<rule>` error token (the ceremony park/lockout contract) is byte-identical. The bump also unsticks bare-agent's `bareguard` optional-peer range (`^0.9.0` → `>=0.9.0 <0.13.0`), which had been unsatisfied since multis moved to bareguard 0.12.0. Free pickups requiring no multis change: a truncated round's tool calls are refused, not executed with missing arguments (BA-4 closure); providers gracefully degrade when a model rejects a non-default temperature; Ollama's dropped `maxTokens` fixed.
- **Bounded loop terminations now reach chat honestly.** bare-agent ≥0.27 stopped laundering non-clean stops into clean empty answers: the Loop now reports `truncated:max_tokens` / `refusal` / `context_exceeded` (BA-6/BA-13), short-circuits a governance deny-spin at 3 consecutive denials (`denied:<tool>`, BA-11) and a byte-identical failing tool call at 3 repeats (`stuck:<tool>`, BA-12). multis's agent loop previously knew only `halt:*` tokens and would have thrown these raw at the chat as `LLM error: denied:exec`. It now maps each bounded exit to the model's preserved partial text (BA-5) plus an honest `(stopped early — …)` note, keeps tool names out of the reply (contacts can reach this path — the full token goes to the audit log as `loop_bounded`), and still throws on genuinely unexpected errors. Where a truncated or safety-refused round used to read as a silent empty answer and a deny-spin burned every tool round, both now end early and say so. Regression-tested red→green through the real router, including a live deny-spin through the wired bareguard gate.
- **Bumped `litectx` `^0.27.0` → `^0.30.0`.** Validated against the installed artifact with a DB written by 0.27.0: the index-format-stamp migration (0.29.0) opens the old DB cleanly, buffer-ingested doc bodies survive the new stale-pointer drift gate (`recall({body:true})` intact — the gate keys on content hash, which a buffer-ingested doc can't drift), facts/episodes and scope fences hold, `scoped().forget({id})` (M14) and `ingest → {chunks, mode}` unchanged, `assemble` (M5) still exported. 0.28.0's `WRITE_KINDS` export and 0.30.0's MCP warm-index/embedding-backfill are additive or MCP-only — inert for multis. No multis code change needed.

### Changed

- **`.gitignore` now default-denies every dot-directory** (`.*/`), re-admitting only what ships. Agent/IDE scratch (`.claude/`, `.litectx/`, `.idea/`, and whatever the next tool invents) is ignored by default instead of chasing each new scratch dir with its own line. **`.multis-template/` is explicitly re-admitted** — it ships in the npm `files` allowlist and `multis init` reads it, so a blanket dot-dir ignore would have resurrected the 0.19.1 fresh-install `ENOENT`. `.github/` likewise re-admitted. Repo hygiene only — no code or published-artifact change.
- **`CLAUDE.md`**: `AGENT_RULES.md` moved into its own marked include block, separate from the hot `MEMORY.md` context, with a note on when to consult it (a standards guide, not hot context).

## [0.22.2] — 2026-07-09

### Changed — npm 12 native-module install

- **npm 12 (released 2026-07-09) blocks dependency install-scripts by default**, which stops multis's native modules (`better-sqlite3`, `onnxruntime-node`) from building. Adopted npm's sanctioned handling: a committed `allowScripts` allowlist in `package.json` (generated via `npm approve-scripts`, name-only so routine dep bumps don't re-prompt) covering the five native-build packages, all of which already ran under npm ≤ 11.
- The publish workflow stays pinned to `npm@11` (which builds native addons without the allowlist and, unlike npm 12.0.0, has a working `npm publish --provenance` — npm 12.0.0's provenance path `require`s a `sigstore` module it fails to bundle). The committed `allowScripts` allowlist is there for consumers on npm 12; CI moves to `npm@12 + npm ci --strict-allow-scripts` once npm fixes provenance publishing.
- **README + customer guide** now document the end-user install on npm 12+: `npm install -g --allow-scripts=… multis` (or a one-time `npm config set allow-scripts=… --location=user`). A package's own `allowScripts` does not carry to consumers, so global installers must allow the scripts themselves; on npm ≤ 11 (Node 20) the plain install still works.

## [0.22.1] — 2026-07-09

### Fixed

- **A flood of dropped writes no longer floods your audit log.** When a contact blew past the write limit, multis recorded *every* dropped message to the audit log — one blocking disk write per message — which reintroduced the very event-loop/log flood the write limit exists to prevent. It now records the block **once per streak** (matching how the reply-side limit already behaves), so a sustained flood produces a single audit line, not thousands.
- **Restored the `AGENT_RULES.md` include path in `CLAUDE.md`.** The 0.22.0-cleanup memory move updated the `MEMORY.md` include but left the sibling `@.claude/memory/AGENT_RULES.md` reference (and its prose pointer) dangling at the old path — so the development/testing standards silently stopped loading. Both now point at `.claude/remember/AGENT_RULES.md`.

### Removed — repo cleanup

- Dropped the `.aurora/` tooling directory (indexing metadata, agent manifest, BM25 index scratch) — external tooling artifacts, not part of multis.
- Deleted `litectx-asks/PRD-memory-axis-scoring-and-scoped-delete.md` — delivered in litectx 0.27.0 and consumed in 0.19.4; zero litectx asks remain open.
- `CLAUDE.md` memory include path updated to `.claude/remember/MEMORY.md`.
- Removed the Aurora managed block (instructions + `lsp`/`mem_search` MCP tool docs) from `CLAUDE.md` — Aurora tooling is fully retired from this repo; historical mentions in docs/logs kept as records.

## [0.22.0] — 2026-07-08

### Changed — a spamming contact can no longer bloat your memory store

**Every message a contact sent used to be saved forever-ish, with no limit.** The per-customer rate limit only ever capped how many *replies* the bot sends (10/min, 100/day) — it never limited how many messages got *saved* into the searchable memory store. So a contact who flooded you with thousands of messages wrote thousands of rows into the database, each one running an embedding computation, bounded only by the 30-day auto-cleanup. multis now bounds the *write* side too: customer message captures pass through a dedicated write limit (default **60/min, 2000/day per contact** — deliberately generous, so it only ever catches an actual flood, never a busy customer). Over the cap, the message is quietly dropped from the store and the block is recorded in your audit log. Your own notes, `/remember` facts, indexed documents, and the bot's internal memory promotions are **never** limited.

This closes the last item on the baresuite migration roadmap (M7): it reuses the shared context library's write-gate slot, backed by multis's existing rate limiter. The raw daily log (a plain-text backup, never searched) stays intentionally unbounded so you keep a complete forensic record even during a flood.

### Fixed

- **Partial `security` config no longer blanks the limit defaults.** If you hand-edited `config.json` to set just one knob on `rate_limit` or `write_limit` (e.g. `{"enabled": true}`), the other knobs used to silently blank out and fall back to the limiter's built-in 10/100 — wrong for `write_limit`, whose intended cap is 60/2000. `loadConfig` now deep-merges each limit block, so a partial override keeps every default you didn't touch.

## [0.21.0] — 2026-07-07

### Changed — command danger is judged by the shared governance library now, not a multis hand-roll

**One classifier, maintained in one place.** Deciding whether a shell command is harmless, needs your PIN, or is walled outright used to run on multis's own hand-written pattern list. That list quietly *drifted* from reality: a security audit found it waved through `env -i rm file` (the `rm` hidden behind an `env` wrapper), `find . -exec rm -rf {} +`, and `find /path -delete` — all real deletions it scored as harmless. multis now consumes **bareguard's `classifyCommand`** as the single source of truth, and the drifting hand-rolled code is deleted. What this means for you: those previously-missed shapes are now caught, and because the shared classifier is cross-platform, the same protection holds on macOS and Windows for free (the old list was Linux-only).

**Inline interpreter code now asks for your PIN.** A command like `python3 -c "…"` or `node -e "…"` can do anything — including delete your files — but reads as harmless to any pattern matcher, because the dangerous part is *arbitrary code*, not a recognizable command. These now require your PIN before they run, so a hijacked model can't silently reach for an interpreter as an escape hatch. (Honest limit: this catches the *inline* form only — running a *script file* is not gated, and the hard boundary remains the filesystem/exec scope, not this speed bump.)

**Everything that was walled stays walled, exactly.** `rm -rf /`, wiping a whole system directory (`/etc`, `/usr`, …) or a whole home account, `dd` to a raw device, `mkfs`, fork bombs, `shutdown`/`reboot` — all still hit the hard wall (no PIN, no override). One-level-deeper paths like `rm -rf /home/you/project/build` stay an ordinary PIN prompt, so a routine build-clean never becomes un-runnable. Verified end-to-end against the installed library.

### Security

- **A PIN is now mandatory at setup (F4).** `multis init` requires you to set a 4–6 digit PIN — the ceremony that guards every destructive action can no longer be left unset by skipping the prompt.
- **The config file is written `0600` on the Beeper setup path too (config-F1).** It holds your PIN hash, API keys, and MCP token; the Beeper wizard now routes its write through the perms-asserting save path instead of leaving a freshly-created config world-readable.
- **Fail-safe classifier default.** An unrecognized classification result now fails toward the PIN ceremony, never toward running free.

Full suite 627/627.

## [0.20.0] — 2026-07-06

### Added — a named assistant you can summon, and a clearer "how much do I participate" ladder (M8)

**One engagement ladder instead of a mode mesh.** How much the bot participates in a chat is now a single axis, most → least: **business** (auto-respond to everyone) · **personal** (respond only when you call the assistant by name) · **silent** (capture only, never respond) · **off** (excluded entirely). Your **account type owns the engaged rung** — a personal-assistant account's chats default to *personal*, a business account's to *business* — and a per-chat `/mode` can only step a chat *down* to silent/off or back up to the account default. It can't cross streams: a personal account can't make one chat auto-respond, and a business account can't make one chat name-triggered. To change how the bot engages *all* chats, you change the account type. (This removes the old global-vs-per-chat confusion. The one behavior change: personal-assistant chats now default to *personal* rather than *silent* — they'll reply when named instead of staying fully quiet.)

**A name for the assistant** (`/name`, default `multis`). In *personal* mode the bot replies only when this name appears in a message (whole-word, case-insensitive — "multis" fires, "multisystem" doesn't). And every reply the bot sends to a **contact** (personal *or* business) is prefixed `[Name] …` so the other party always knows they're talking to a bot, not you — an honest, deliberate disclosure. Set it with `/name <new name>`; init now asks for it too. (Pick a distinctive name — a generic word like "bot" will over-trigger.) The name is also the assistant's **identity**: ask "what's your name?" and it answers with the name you set, in every role — held firm even against earlier messages in the conversation that used a different name.

Summoning is **contact-side**: a contact names the assistant in the chat and it replies (scoped to that contact + your public knowledge base — never your private data). To have the assistant act across your contacts on your behalf ("send Melanie my address"), you drive it from your note-to-self channel, where it has your full context.

**Changing account type is clean.** Re-running `multis init` to switch account type now remaps each chat's mode to the new type's ladder — an engaged chat stays engaged (business↔personal), a muted one stays muted (silent/off untouched) — so no stale cross-type mode bleeds through. On Telegram, `/mode` no longer reaches into Beeper chats: it's the personal-bot transport, so it just reports the account type and points role changes at `multis init`.

**Bounded.** The new personal auto-respond path is rate-limited per contact by the same limiter that guards business — a contact can't drive unbounded model calls by spamming the bot's name. Full suite 613/613.

## [0.19.4] — 2026-07-06

### Changed — absorbed litectx 0.27.0, removing two internal workarounds (no behavior change)

litectx 0.27.0 shipped the two library primitives multis had filed as asks while running on workarounds. Both are now consumed (dep bumped `^0.25.0` → `^0.27.0`):

- **Saving a note is a touch leaner (M13).** The fast local similarity check in front of `/remember`'s update-vs-new judge used to re-compute the semantic vectors itself, because the underlying library didn't expose the similarity score it had already calculated. It now reads that score directly — same behavior and same conservative threshold, just without the redundant work. No user-visible change beyond a marginally quicker save.
- **Forgetting a specific note is fenced by the library, not by a convention (M14).** Deleting one note by topic is now scoped to your chat by a structural guarantee inside litectx (a note from another chat simply can't be matched), replacing an earlier belt-and-braces approach that leaned on an app-level invariant. Same protection, fewer moving parts.

Both were validated failably against the *installed* 0.27.0 (including the negative cases — the similarity score is absent in keyword-only mode; a cross-chat delete removes nothing), plus a mutation-proven end-to-end drive of the real save path. Full suite 578/578 green.

## [0.19.3] — 2026-07-05

### Added — saving a note skips an unnecessary AI call when it's clearly about something new (M13)

When you save a note (`/remember` or by asking the assistant to remember something), multis checks whether it *updates* an existing note (a moved wedding date, a corrected weight) so it can revise the old note in place instead of piling up contradictions. That check used to make an AI call **every single time**. Now a fast local similarity check runs first: if the new note isn't close to anything you've already saved — which is the common case — it's obviously new, so the AI call is **skipped entirely** and the note is saved directly. Only when something genuinely similar exists does the AI judge run, exactly as before.

The similarity check reuses the semantic-search model multis already loads (no new dependency, no download) and takes about 2 ms — versus a full AI round-trip it replaces on most saves. It's deliberately **conservative**: it only ever skips the AI when a note is *clearly* unrelated, so a real update is never missed (the worst case of the tuning erring is simply that the AI runs when it didn't strictly need to). The threshold is configurable (`memory.supersede_threshold`, default 0.30) and every decision is logged so it can be tuned to your real usage. Requires semantic recall (`memory.semantic`, on by default); with it off, behavior is unchanged. Full suite 569/569 green.

### Changed — `/forget` can now remove a *specific* note, not just wipe everything (M14)

`/forget` was all-or-nothing — it cleared this chat's entire memory, and it ignored anything you typed after it. Now:

- **`/forget <topic>`** finds the notes matching that topic and removes just those. One match → it shows you the note and asks for your PIN. Several → it lists them numbered so you pick which one, then asks for your PIN. Nothing relevant → it tells you so (and never offers to delete an unrelated note by mistake).
- **`/forget all`** still wipes everything — now with an explicit warning first.
- **`/forget` on its own** no longer erases anything — it just shows you the two options. (Previously a bare `/forget` wiped the whole chat, which was easy to trigger by accident.)

Removing a note also removes the conversation that produced it, so a note you forget can't quietly come back later. Deleting is still PIN-protected, and always scoped to the current chat — it can never touch another chat's memory or your knowledge base. Requires semantic recall (`memory.semantic`, on by default) for topic matching; the match threshold is configurable (`memory.forget_match_threshold`, default 0.30). Full suite 578/578 green.

## [0.19.2] — 2026-07-05

### Fixed — the published package no longer ships development artifacts (packaging hardening)

Global install (`npm install -g multis`) is now a verified, documented first-class path, and the package is dramatically slimmer. Two things changed:

- **The tarball dropped from ~7 MB to 169 kB.** The package was built from an `.npmignore` *blacklist*, which silently shipped local development cruft to every user — including a **6.2 MB litectx database file** (`.litectx/index.db-wal`), browser-automation scratch files, internal library-ask specs, and `CLAUDE.md`. Switched to an explicit **`files` allowlist** in `package.json` (ships only `bin/`, `src/`, `skills/`, `.multis-template/`, and the README/LICENSE/CHANGELOG) — so only what the app needs at runtime is published, and a future stray file can't leak. Verified end-to-end against a real global install (44 files, all runtime paths intact, `multis init` seeds config with no `ENOENT`).
- **Docs now lead with global install.** The README and Customer Guide document `npm install -g multis && multis init && multis start` as the recommended path (previously only the from-source clone flow was shown; the guide's clone URL placeholder was also corrected).

No runtime code change — packaging + docs only. Existing installs are unaffected. Full suite 564/564 green.

## [0.19.1] — 2026-07-04

### Fixed — a fresh `npm install -g multis` can now run `multis init`

The published package was missing the default-config template it copies on first run. `.npmignore` excluded `.multis-template/`, but `multis init` reads `config.json`, `governance.json`, and `tools.json` from that directory to seed `~/.multis/` — so a brand-new global install would fail with `ENOENT` at first launch. The template now ships in the tarball (55 files, up from 52). This was pre-existing since the first publish, not a 0.19.0 regression; existing installs were unaffected (they already had a seeded config). No code change — packaging manifest only.

## [0.19.0] — 2026-07-04

### Added — long, tool-heavy conversations stay coherent and stop ballooning your token cost (M5)

When the assistant works a request that chains several tool calls — searching your laptop, reading files, searching again — the running conversation used to grow with every step and get sent to the model in full each round, driving up latency and cost with no ceiling. It's now **budget-fitted**: each round the transcript sent to the model is trimmed to a token budget (`memory.context_budget`, default 24000), always keeping your question and the most recent turns and dropping the oldest middle history, and never splitting a tool call from its result. A normal chat is far under the budget so nothing changes; the fit only engages when a turn actually grows large. Set `memory.context_budget` to `0` to disable (send the full history).

This is pure context-engineering, handled by litectx's `assemble` (0.25.0) wired through bare-agent's `Loop` (0.19.0) — **the same libraries multis already depends on**, no new dependency. It does **not** touch the documents or saved notes the assistant retrieves to answer a question — those are still the top few most-relevant. Full suite green, `npm audit` clean.

## [0.18.0] — 2026-06-28

### Changed — memory now learns from what you use, not from summarizing every conversation (M4)

multis's durable memory was rebuilt on litectx's native promotion ladder, **retiring the old two-stage capture pipeline** that ran an extra LLM pass to summarize each conversation and condense the results into a `memory.md` file. The new model is simpler and earns its keep:

- **Every exchange is recorded as a short-lived episode**, scoped to that chat — it lives on a rolling window (**default ~90 days**, set by `memory.episode_window_days`) and then expires unless it earns promotion. So a chat you pick back up after weeks still has its thread.
- **The episodes you keep coming back to are promoted to durable facts** — promotion is by genuine use (an item recalled often within that window), copied **verbatim, with no summarizer in the loop**. The thin layer of things that actually matter persists as durable facts; the flood of one-off chatter expires. (Durability is the promotion ladder, not the expiry timer — anything worth keeping becomes a fact and never expires.)
- **`/remember <note>`** still saves a durable note instantly (top trust, no waiting) — and now, if your note **restates something it already knows** (a moved deadline, a corrected detail, a new weight/address), it **updates that fact in place** and **tells you what it replaced** (`Noted — updated your earlier note (was: …)`), so a wrong update is visible and you can correct it. Distinct facts are kept side by side; only a genuine same-subject update overwrites, and never across chats.

**Why it's better:** memory reflects what's proven useful rather than what an LLM guessed was important on the spot, and there's no per-conversation summarization cost or drift. Per-chat isolation is enforced at the store — one customer's memory can never surface in another's, and the guard **fails closed** (a missing scope refuses rather than showing everything).

This consumes the litectx boundaries multis filed for M4 — **0.21** (per-tenant fact/episode isolation), **0.22** (tenant-scoped `forget`), **0.23** (time-ordered recency + per-scope count + semantic-recall fence), **0.24** (tenant-fenced supersede-by-key, behind the same-subject judge above), and **0.25** (configurable episode window, set to 90 days) — each validated against the **published** artifact (failable, with deliberately-unfenced controls that still leak to prove the tests can fail). The bot also **no longer keeps a separate `recent.json` conversation file** — the conversation thread it replays is now the memory ladder itself. Full suite **555/555**, `npm audit` clean.

### Added — the assistant understands reworded questions (semantic recall)

Memory recall now matches **meaning, not just keywords**: ask *"how often should I cycle access tokens?"* and it finds the note that says *"rotate credentials every 90 days"* — even with no words in common. Previously a question had to share a keyword with the saved memory to match. (On by default — `memory.semantic`; the first run downloads a small local model and adds ~2s to startup. Set it to `false` to stay keyword-only with no model.)

### Changed — `/forget` and `/memory`

- **`/forget`** now clears exactly this chat's durable memory (tenant-fenced at the store) **and** its conversation thread — a clean slate that cannot touch any other chat's memory or the shared knowledge base.
- **`/memory`** now lists this chat's **durable facts and recent episodes**, newest-first, with a count of each — instead of a raw dump of the recent conversation.

## [0.17.8] — 2026-06-25

### Added — plain-text/CSV files are searchable, and vague questions recall your recent notes

Dropping a `.txt`, `.log`, `.csv`, or `.text` file into the chat now **indexes its contents** for retrieval — previously these were stored but invisible to search (only PDF/DOCX/Markdown were chunked). The `/index` reply now tells you whether a file became **searchable** or was **stored-only**, instead of a bare chunk count you had to interpret. And an all-stopword question like *"what did I say?"* — which has no keyword to match — now **falls back to your most recent notes** for that chat instead of "no matching memories". (Rides litectx 0.19/0.20.)

### Changed — the agent loop and governance run on the current foundation

Upgraded the underlying agent loop and governance engine (bare-agent → 0.19, bareguard → 0.9), and simplified how a natural-language destructive action pauses for your PIN (it now halts the turn directly instead of through a workaround). The visible effect is internal robustness; one new safeguard is user-relevant: if you set a per-run cost cap and a turn can't be priced (an unknown model), the assistant now **stops rather than silently continuing** under an unenforceable cap — configurable (`security.fail_closed_on_unpriced`, on by default), with no effect unless you've set a cost cap.

### Fixed — a "Locked out" message no longer arrives twice

After three wrong PINs, a further plain-language destructive request showed the **"Locked out"** notice *and* a second paraphrase of it. Now it's a single clean notice. Covered by a regression test; root cause was the locked path feeding a tool-result string back for the model to re-narrate.

### Changed — removed temporary diagnostic logging

The event-loop diagnostic instrumentation (added to chase an intermittent Beeper `tools/call` timeout) is **removed** — the cause was traced to harmless suspend/resume wake transients and cold-startup cost, never a runtime stall during message handling. Side benefit: the daemon log no longer records snippets of message text or chat IDs.

## [0.17.7] — 2026-06-25

### Fixed — a destructive request you've answered no longer "sticks" and repeats

Asking in plain language to delete or change something prompted for your PIN, but the request was written into the chat's memory with **no record of how it ended** — so after you supplied the PIN and the action ran, the assistant would re-issue the same destructive request on your *next* message, again and again ("stuck on delete"). Now a request enters the conversation **only when it completes, paired with its outcome** — while it's waiting on your PIN the conversation holds nothing about it, so there's nothing to replay. Your PIN keystrokes are never written to memory. Found and fixed live (2026-06-24/25), proven by a keystone regression test and a live run on Beeper.

### Changed — one unified flow for every prompt that needs a reply (PIN, pick-a-chat, setup wizards)

The PIN ceremony, the `/index` and `/mode` choosers, the business-persona menu, and the `/pin` change wizard previously each had their own ad-hoc "waiting for your reply" handling — four near-copies where the bug above lived in the seams. They now share **one** flow, so they behave consistently:

- A stray message while a prompt is open gets a **"⏳ Still waiting…"** nudge (and is *not* answered as a normal question or silently dropped) — one prompt at a time.
- **"cancel"** (or just issuing another `/command`, for the choosers) aborts the pending prompt cleanly.
- A successful action with no output now confirms **"✓ Done."** instead of leaving you guessing — a failure already showed its error.

No command changed what it does; only the shared prompt mechanics. Live-verified on Beeper with no poll-loop stalls.

### Fixed — a natural-language destructive action no longer hangs instead of running

Asking in plain language for a destructive action ("delete the file ~/x") prompted for your PIN correctly, but the agent loop kept running *after* the prompt — so the assistant re-prompted, re-reasoned, and eventually hit the tool-round cap, leaking a raw `halt:gate.terminated` to the chat while the action **never executed**. The PIN prompt now **ends the turn cleanly** (the parked action waits for your reply and runs on the correct PIN), so the natural-language path behaves exactly like `/exec`. The slash (`/exec`) path was never affected. Found and fixed live, 2026-06-24; covered by a deterministic regression test (`test/integration/llm-ceremony-halt.test.js`). The root cause — bare-agent swallowing a `HaltError` thrown from a tool body rather than from a governance seam — is filed as an upstream ask; multis halts from the correct seam in the meantime.

### Fixed — a wrong PIN is retry-able, not a dead end

Entering a wrong PIN used to cancel the action outright, so your next (correct) PIN had nothing to resume and fell through. Now a wrong PIN **re-parks** the same action and tells you how many attempts remain (the 3 you always had before lockout) — reply the correct PIN and it runs. A genuine lockout (3 strikes, or a reply during an active lockout) is still terminal.

### Fixed — internal: cleaner audit + lockout signalling

A parked PIN ceremony is no longer mis-logged as a `loop_error` in `audit.log` (it's a clean governance exit; the action's `govern` line is the real record). A PIN reply received *during* an active lockout window is now treated as terminal rather than silently re-parking.

## [0.17.6] — 2026-06-23

### Fixed — the approval prompt no longer deadlocks Beeper (the ceremony's latent twin)

A second inline-blocking approval — bareguard's yes/no `ask`, fired when a tool call matched a risk-word or injection pattern — could freeze Beeper's serial poll loop for the full timeout (~60s), the same shape as the PIN ceremony before its park-and-resume fix. Proven reproducible with a regression test. (Found during Tier-A testing, 2026-06-23.)

### Changed — one operator gate: everything risky goes through the PIN

The interactive yes/no approval is **removed** — it deadlocked Beeper *and* was a vestigial 4th tier (M9 already collapsed to benign / destructive→PIN / catastrophic→wall). Its coverage folds into the destructive PIN tier: a tool call carrying destructive-intent risk-words (`delete`/`drop`/`truncate`/`destroy`/`remove`/`purge`/`revoke`/`force-push`) or an injection pattern now escalates to the **same PIN ceremony** (park-and-resume) as `rm`/`sudo`. One consistent gate on both transports; the deterministic deny-floor (`rm -rf /` etc.) and the round-cap halt are unchanged. As a backstop, any remaining ask path (the opt-in always-ask-before-exec) fails closed on Beeper instead of freezing.

### Added — park-and-remind for the PIN ceremony

While a PIN is pending, replying with something *other* than your PIN (or `cancel`) no longer burns the ceremony or leaks to the assistant as a query — you get a **`⏳ Still waiting for your PIN`** reminder, the action stays parked, and your correct PIN still runs it. `cancel` (or stop/abort/no) aborts it. One pending action per chat, so firing several queues the rest behind the reminder.

## [0.17.4] — 2026-06-23

### Security — Telegram is owner-only; a non-owner can't reach RAG, commands, or pairing

On a Telegram bot, **only the owner** is served. Previously a second person who paired with the code could send a question and get a real answer from the assistant loop — and a query about owner-only material came back with a revealing *"you need owner privileges to access those details,"* which **confirmed that gated content existed**. (No document content leaked — owner material stays scope-fenced — but the existence hint, and the owner's tool-oriented prompt, should never reach a stranger.) Telegram is the **personal-bot** channel, bound to the owner; customers belong on Beeper.

Now every non-owner Telegram message — a question, any command, `/start`, even a file upload — gets a flat `This is a private assistant.` **before** any routing, RAG, or pairing runs. The owner is unaffected, and the first-`/start`-becomes-owner bootstrap on a fresh install still works. Each turned-away sender is recorded once in the audit log (`telegram_reject`, deduped per sender so a spammer can't flood it), so probing stays visible. (Found live during Tier-A testing, 2026-06-23.)

### Fixed — destructive ceremonies no longer deadlock the Beeper message loop

A PIN-gated action on Beeper (`/mode off`, a destructive `/exec`, `/forget`, or a natural-language destructive request) **froze the entire Beeper message loop** for the full PIN timeout (~5 min), ignored the PIN you typed, then cancelled. Root cause: Beeper polls messages **serially** (it `await`s each handler under an overlap guard), but the ceremony **blocked inline** waiting for your PIN — which can only arrive on the *next* poll, that the blocked loop never runs. Telegram was immune (it dispatches each message concurrently), which is why it looked fine there.

The ceremony is now **park-and-resume**: the governed core returns a "needs ceremony" signal instead of blocking, the handler prompts + parks the action and returns (freeing the loop), and your PIN on the next poll verifies and runs it. Identical on Telegram and Beeper. Guarded by a regression test that reproduces the serial-poll deadlock. (Found live, 2026-06-22.)

### Changed — the PIN prompt names the chat, not its raw room id

The ceremony prompt for an app-verb (e.g. `/mode off`) showed the internal Matrix room id (`set_mode(target=!ovoHr…, mode=off)`). It now reads `set "Amora" to off`. The `/exec` echo still shows the **verbatim** shell command — for shell, the exact text is the security-relevant thing you approve.

### Removed — legacy inline PIN-challenge path (internal)

Retired `createPinChallenge` / `runCeremony` / the `pinChallenge` dep now that every door uses park-and-resume; `pin-challenge.test.js` replaced by `ceremony-prompt.test.js` covering the new verify/prompt builders. No second parallel PIN path.

## [0.17.3] — 2026-06-22

### Changed — `/mode` is one model: a read-only overview + explicit actions

The bare `/mode` list was numbered (`1) 2) 3)`) but **not** selectable — a stray number reply wasn't captured and fell through to the agent (answering a random RAG query). `/mode` is now a read-only **overview**: it leads with the chats the bot is actively engaging (business/silent) and collapses the `off` ones to a count (a long mostly-`off` dump is noise, not status), de-numbered so nothing *looks* pickable that isn't, with a footer showing the two real ways to act — `/mode silent <name>` (by name) or `/mode silent` (pick from a list). One mental model: **`/mode` shows and teaches; `/mode <mode> [name]` acts.**

### Fixed — `/mode` picker disambiguates same-titled chats

When two chats share a title (e.g. two WhatsApp rooms for one contact, both shown as "Amr Hassan"), the numbered `/mode` picker rendered identical lines — so setting a mode could land on the *wrong* room with no error: a **silent no-op** (a business chat that never responds, because the room actually receiving messages stayed `off`). Colliding titles now carry their **last-active date** (`Amr Hassan · active 2026-06-22`) so the live room is obvious; selection stays by number, and uniquely-named chats are unchanged. Applies to every `/mode` list — the no-arg view, the "multiple matches" lists, the self-chat picker, and the business assign-chats picker. (A malformed/corrupted `lastActive` no longer throws — it falls back to "no activity".)

### Added — test coverage (internal)

- Init **role ⟺ transport** binding + the role-switch flip, and `saveConfig` secret-file perms (`~/.multis` 0700, `config.json` 0600) — the 0.17.2 wizard had only mode-mapping coverage.
- `tools.test.js` now sandboxes `setMultisDir` for the whole file, so tool-execution audit writes never touch the real `~/.multis/logs/audit.log` (the suite had been polluting the live account).

## [0.17.2] — 2026-06-22

### Changed — init wizard is intent-first; role ⟺ transport bound 1:1 (PRD §3g)

`multis init` no longer forks Personal/Business up front and sub-branches the platform choice. Step 1 is now a single 3-way intent question, and the role determines the channel:

- **Personal bot → Telegram** (just for you; runs commands, searches your docs)
- **Personal assistant → Beeper** (runs stuff for you AND keeps up with your messengers — logs contacts, never replies to them)
- **Business chatbot → Beeper** (auto-responds to customers across every channel, escalates to you)

Rationale: a Telegram-only "admin" can't *see* your real contacts and a secondary admin channel is useless, so transport is bound to role rather than offered as a matrix. With the binding, the intent uniquely determines the channel — so the cleanest flow is intent-first (no role-at-the-end step, no orphan combos, no "business-without-Beeper" warning). Re-running `init` is update-in-place (shows the current role, Enter to keep, overrides only what changes; never wipes).

- `config.bot_mode` is now **3-valued** (`business` / `personal-assistant` / `personal-bot`) via one shared `defaultModeForRole` helper driving both `getChatMode` sites (handlers + beeper): business→business, assistant→silent, bot→off. Legacy `personal` is aliased to `personal-assistant` — **no migration**, existing configs keep their behavior.
- Cleaned the M9-flagged global-`/mode` footgun: it now stores a canonical role, not a raw chat-mode word.

### Added — init/doctor beeperbox deploy-shape clarity (PRD §3f)

- `init` and `doctor` now label a discovered beeperbox as **local** vs **remote** (from the URL).
- Pointing setup at a **raw Beeper Desktop** port (`:23373`/`:23374`/`:23380`) is detected and clearly rejected (*"that's raw Beeper Desktop, not a beeperbox — run one in front"*) instead of a generic "unreachable".
- Failure copy distinguishes *reachable-but-not-a-beeperbox* from *nothing-there* (connection refused). Discriminator validated live against `:23375` (beeperbox), `:23373` (raw Beeper), and a dead port.
- *Note:* lite-vs-docker is **not** detected — they are the same binary with an identical MCP verb surface, so a true distinction would need a new beeperbox server-info field (not faked, no cosmetic prompt).

## [0.17.1] — 2026-06-22

M9 — intent-first command dispatch + the single-owner model. Host/app actions now resolve to a declared capability and run through one `runGovernedAction` core (intent → arg-validation → Axis-A floor → ceremony → execute → audit); the limited-admin tier is gone (single owner + customers). Merged to `main` after the full LIVE‡ security gate (C1 + SEC1–SEC12 + P1/P3) and a pre-merge `/security` pass.

### Security — pre-merge `/security` + `/diff-review` pass (6 fixes, all mutation-proven)

A four-domain security audit of the M9 branch before merge found the M9 core itself clean (auth boundary tightens, governed-core ceremony holds, secrets scrubbed, approvals route to owner), and surfaced two **pre-existing, live** RCEs in the desktop tools plus four hardenings. All fixed red→green:

- **CRITICAL — `media_control` RCE.** `playerctl ${action}` was interpolated raw into `/bin/bash` and the schema `enum` is not enforced at the adapter, so `action: "pause; touch X"` ran arbitrary commands. Now validated against the action allowlist at runtime and executed via `execArgv` (no shell). The volume path is clamped to a 0-100 integer and also runs argv-only.
- **HIGH — `find_files` `-delete`.** The model-controlled `path` was `find`'s first argv token with no `--`, so `path: "-delete"` was parsed as the `-delete` *action* (find with no path defaults to cwd) and recursively deleted. A path that `find` could read as an option (leading `-`) is now rejected.
- **MEDIUM — audit parity.** An Axis-A floor deny in `runGovernedAction` left no `audit.log` trace (only `gate.jsonl`), breaking the parity the `denied-owner` fix intended. Floor denies now record `status:'denied-floor'`.
- **MEDIUM — fs-floor secret fence.** `governance.json` shipped `paths.denied: []`. The file tools (read/find/grep) now deny `~/.multis/config.json`(+`.bak`), `~/.ssh`, and `/etc/shadow` — a defense-in-depth fence so a content-injection-hijacked model can't read the bot's own credentials back out (the app's internal `loadConfig` uses `fs` directly, never the gated tools, so it never self-locks).
- **MEDIUM — destructive classifier.** `makeDestructiveCheck` inspected only the first command token, so `ls; rm -rf x` classified benign. It now scans every chained segment (`;`/`&&`/`||`/`|`) like the catastrophic check. (Contained today by the metachar floor; this stops classification silently depending on it.)
- **LOW — `grep_files` flag allowlist.** The free-form `options` string accepted arbitrary `grep` flags (`-f <file>`, `--include`); now only the safe combinable short flags are permitted.

The model layer is assumed compromised by content injection (M9 negative POC), so these owner-only tools matter: the safety can't rest on the model declining. Regression tests added for all six (the two RCEs run their exploit safely in a tmp sandbox to prove red→green); fs-deny proven against the real bareguard gate including `~`-form path expansion. 462/462 green, `npm audit` 0.

### Removed — the limited-admin tier (`/admin`, `admins[]`, `isAdmin`, `isAdminChat`)

The second-tier "limited admin" principal is gone. It never fit the architecture: multis runs on the **owner's** machine watching the **owner's** Beeper inbox, so every Beeper chat is "owner ↔ someone" — a third party has no independent channel to the bot (only their conversation *with the owner*), making a Beeper "limited admin" circular ("which chat is admin? the one with me"). A Telegram-only admin is a half-operator (gets escalation pings but can't see or act in chats — those live in Beeper). A useful operator must SEE+ACT, which means the **Beeper account itself** (multi-device); at that point they *are* the owner identity, with nothing to designate. And the PIN can't separate shared-account operators — note-to-self is synced, so any PIN is visible to everyone on the account; the PIN's real job is a **destructive-action speed bump**, not access control.

- **Model now (LOCKED):** `owner` (one identity, any number of trusted devices/people sharing the Beeper account) + `customers`. Telegram is the owner's remote control, not an operator host. There is no reduced-privilege tier — a shared-account operator is a full owner (the PIN still gates destructive actions; benign host reads run free).
- **Removed:** the `/admin` command and its `routeAdmin`/`handleAdminFlowReply` designation flow; `admins[]` (config field, template default, and migration); `isAdmin`/`addAdmin`/`removeAdmin`; Beeper `isAdminChat` routing (which also **closes the off-mode footgun** — an admin-designated chat could bypass the off-mode early-exit); `Message.isAdminChat`; and the help "admin" role tier (now just `all`/`owner`). Beeper commands are now owner-note-to-self only.
- **Kept (different concept, same word):** the `admin` *document scope* (the owner's private KB — `/index … admin`, `recall(scope:'admin')`, memory capture). The scope selector was already keyed on `isOwner`, so memory/RAG isolation is unchanged.
- Deleted `test/admin.test.js`; reframed the `/index` host-FS-floor tests from "limited admin cannot" to "a non-owner cannot" (a paired non-owner, so the test exercises the `routeIndex` owner-only floor, not the pairing gate). 456/456 green. If a genuinely restricted remote helper is ever needed, that's a future reply-only **relay-operator** build, not this tier.

### Fixed — `/mode` chat directory is beeperbox-live; `config.chats` no longer drifts

The Beeper chat directory is **beeperbox's** (always current); multis's `config.chats` is only the mode overlay + names for chats it has acted on. Two fixes restore that split:

- **No more upsert drift.** `findBeeperChat` used to dump the *entire* recent-~24 `list_inbox` window into `config.chats` on **every** `/mode <name>` lookup — and that window is recency-ordered, so `config.chats` grew in uneven jumps (observed 25→35→43) and a *failed* lookup silently rewrote config. It now filters for matches **first** and persists **only the matched chat(s)** (with name/network, since `setChatMode` stores just `{mode}`); a miss writes nothing (`backupConfig`/`saveConfig` run only when a match is actually persisted). Mutation-proven red→green (re-introducing the bulk upsert fails the test).
- **The `/mode` menu is live.** `listBeeperChats` is now async **live-first**: every chat-listing menu (Telegram `/mode` status, Beeper `/mode` status, the self-chat picker, the business-menu "assign chats" picker) asks `list_inbox` (beeperbox = the source of truth) and merges in any *configured* chat that fell out of the recent window so its mode stays visible. Display-only (no upsert); degrades to config-only when beeperbox is unreachable. Validated live against the running beeperbox (24 live chats pulled + merge confirmed), plus 4 integration tests.

### Tests — LIVE‡ owner-testable gate rows proven (SEC2/SEC4/SEC10–12)

The owner-testable rows of the M9 LIVE‡ merge gate are now proven with **failable real-input tests** against the real production functions and installed libraries (not assertions, not mocks of the thing under test):

- **SEC2 (parser bounds)** — over-limit inputs driven at the production `context.indexBuffer` → installed litectx 0.18.0. `maxSize`/`maxPages` are set **below litectx's own defaults**, so a rejection can only come from multis's wiring (failability proven: with no bound wired, litectx's 10 MB default lets a 2 MB doc through). 11 MB → rejected before parse (no OOM); a 2-page PDF rejected at a 1-page cap. `parseTimeoutMs` is per-page and cannot interrupt a single CPU-bound page (documented upstream) — noted, not over-claimed.
- **SEC4 (PIN on the NL path)** — added the consumer-level **wrong-PIN-cancels** case (correct-PIN-resumes-the-same-action and catastrophic-wall were already covered).
- **SEC12 (asset cap)** — a >25 MB base64 attachment is rejected (`download_asset`) **before** `Buffer.from` materializes it (no OOM); the small-payload test is the control.
- SEC10 (exec env scrub) and SEC11 (audit redaction) were already covered by real failable tests.

**Lib finding filed, not papered over (Principle 8):** litectx 0.18.0 ingests `.txt`/`.text`/`.log`/`.csv` as **0 searchable chunks** despite multis advertising `txt` in `allowedTypes` — written up as a request (`docs/01-product/litectx-asks/plaintext-chunker.md`, PRD §7).

### Fixed — audit fidelity: a denied host attempt now leaves a forensic trace

A non-owner probing host verbs left **no record** in either log. The owner-floor in `runGovernedAction` returns *before* the Axis-A floor (bareguard), so a slash-door `owner_only` denial never reached `audit.log` *or* `gate.jsonl` — invisible. (The NL door's denial was recorded in `gate.jsonl` by the wired gate, so the two doors disagreed.) Surfaced live during the M9 LIVE‡ owner-flip run: a non-owner's `/exec`, `/read`, `/index` and an NL "find my resume" (the model genuinely attempted `read` against `/home/...` twice — both `denied-owner`) all held the boundary, but the slash attempts were untraceable. Now the core records every denial through the same audit dep — `owner_only` → `status:'denied-owner'`, declined destructive ceremony → `status:'denied-ceremony'` (joining the existing catastrophic `'blocked'` and successful `'executed'`). Boundary behavior is unchanged (nothing new runs or is denied); only observability improves, consistently across both doors. Red→green (2 tests), integration-smoked against the real audit dep.

### Changed — M9 intent-first dispatch: one governed core (increments 1 & 2)

Host and app actions now resolve to a **declared capability** (a capability registry where each entry declares `args + scope + severity`) and run through a single `runGovernedAction` core — the only place auth, ceremony, and audit happen. The flow is: owner-floor → schema arg-validation → Axis-A floor (bareguard's deterministic boundary) → severity classify → ceremony (benign runs free · destructive → PIN · catastrophic → PIN+CONFIRM, with verbatim-arg echo) → execute → record plain-language intent.

- **Increment 1 — slash door.** `/exec`→`run_shell`, `/read`→`read_file`, `/index`→`index` flow through the core. **Removed** the router-level `PIN_PROTECTED` double-path, the orphaned `pin_command` resume case, the dead `enforceGate`, and the unused `execCommand`/`readFile` imports. **Fixes the dead-3-tier bug:** the core returns an explicit `{ok:true}` allow signal instead of the old `null` (which `bare-agent`'s Loop read as DENY — so a destructive command was denied even after a correct PIN). The Axis-A floor runs *inside* the core (single-sourced for both doors), mutation-proven load-bearing (a bypass would have leaked `/etc/passwd` / run `rm`).
- **Increment 2 — app-verb door.** `/forget` now requires the **PIN** before wiping a chat's memory; `/mode … off` (per-chat) requires the PIN before turning a chat off — both via one `commitMode` helper that funnels every mode-commit site (including the interactive picker-resume) through the core. `/remember` and `/memory` run through the core too (benign, audited). The picker clears its pending *before* the ceremony so a PIN reply routes to the gate waiter, not back into the picker.
- **Increment 3 — LLM door.** The bare-agent tool path now runs a ceremony-bearing tool's `execute` through the same core: gate.js `policy` is reduced to the thin Axis-A floor (owner-bypass + bareguard's allowlist/fs.deny/secrets/budget/rounds), and the destructive ceremony lives once, in the core, for both doors. Fixes a **latent regression** found while building: the slash door (increment 1) silently *walled* every destructive command — they aren't allowlisted, so the floor denied them before the ceremony could run. Fix: `bash.allow = allowlist ∪ denylist` (the denylist is severity classification, not permission; its commands must pass the floor to *reach* the ceremony). Unknown commands (neither list) stay denied.

### Changed — command governance simplified to 3 honest tiers (catastrophic is now a hard wall)

The catastrophic tier (`rm -rf` of a root/home target, `dd` to a device, `mkfs`, fork bomb, `shutdown`) is now a **hard wall** — it never runs through the bot, with **no PIN+CONFIRM override** (the owner uses a real terminal). This replaces the previous "catastrophic → PIN + typed CONFIRM" tier: there's no legitimate automation need, the negative POC showed the model is hijackable, so the strongest catch (a wall) beats a ceremony. The wall lives in *our* core (`runGovernedAction`); bareguard's built-in `rm -rf /…` content-deny is complementary and **untouched**. The CONFIRM challenge (`createConfirmChallenge`, `confirmChallenge` plumbing) is removed entirely. Net tiers: **benign** (run free) · **destructive** (PIN speed bump — `rm <file>`, `rm -rf ./relative`, `sudo`, `chmod`, `kill`) · **catastrophic** (hard wall).

### Removed — `/unpair`

`/unpair` is gone. Removing a limited admin is already `/admin remove` (owner-only, and structurally cannot touch the owner); the only account in the paired list is the owner's, so a self-unpair would risk orphaning the bot with no owner left. Full teardown remains a CLI action (`multis stop` → `rm -rf ~/.multis`).

### Removed — global `/mode off` (no target)

Global `/mode off` is gone. It was both **redundant** (to halt the bot you stop the daemon — `multis stop` — which actually frees the process; a global off would keep it running but playing dead, with no way to re-enable from chat since `off` ignores incoming messages) and a **footgun** (it wrote `bot_mode='off'` directly, bypassing the governed core, and that value was inert — `getChatMode` mapped global `off`→`business`). `/mode off` with no target now refuses and points the owner at `multis stop` (to halt) or per-chat `/mode off <chat>` (to mute one conversation, unchanged). Global `business`/`silent`/`personal` defaults are untouched.

### Tests — M0 door-convergence parity net + audit fidelity

- **`test/e2e/parity.test.js`** — proves M9's load-bearing claim ("one governed core, both doors") *directly*: the **slash door** (`/exec`) and the **LLM door** (the model's `exec` tool call) are driven with the **same** command + governance and asserted to produce **byte-identical** governed records — same verbatim ceremony echo, same plain-language govern audit line, same PIN-gated execution, same catastrophic hard-wall. Mutation-proven (bypassing the LLM door's core routing turns all three red). The natural-language door (`"silence Amr"`→app-verb) is documented as a future third column — it was POC-validated but not wired (app-verbs aren't exposed to the LLM).
- **Audit fidelity** — a catastrophic *blocked* action now records `status:'blocked'` (was hardcoded `'executed'`, ignoring the `blocked:true` the core already passed). The wall itself was always correct; only the audit label was wrong.

## [0.17.0] - 2026-06-19

Baresuite migration milestone — M-B (beeperbox MCP swap) + M3 (litectx 0.18.0 doc index) + security overhaul + init rewrite. Merged behind a reduced `/security` + `/diff-review` gate; full LIVE‡ pass follows M9.

### Security — pre-merge gate: shell-injection class closed in the agent tools

A `/security` + `/diff-review` pass before merging the migration branch found and fixed a **command-injection / gate-bypass** class in the LLM agent tools:

- **`find_files` / `grep_files` (HIGH, proven RCE).** Both built a `bash` string by interpolating LLM-supplied args via `JSON.stringify`, which escapes `"`/`\` but **not** `$` or backticks — so `name: "$(…)"` or a `;`-laden `options` executed arbitrary shell. Because these tools translate to a `read` action at the gate, the dangerous string never reached bareguard's shell-metachar deny — a full bypass of command governance, reachable via prompt injection on the owner/agent path. Proven live (red), fixed, re-proven (green). **Fix:** a new no-shell `execArgv(file, args)` (argv via `execFile`) in `src/skills/executor.js`; `find`/`grep` now pass argv, so `$()`/`;`/backticks are inert literals. `--` terminates grep flags.
- **Desktop tools hardened (`open_url`, `notify`, `wifi`, `clipboard`, `screenshot`).** Same `JSON.stringify`-into-shell pattern. Single-command tools moved to `execArgv` (no shell); the two that genuinely need a shell (clipboard pipe, screenshot `||` fallback) use a single-quote escaper `shq()`. Regression tests assert `$()` stays inert across all of them.
- **PIN-resume dependency fix.** After a correct PIN, the resumed command was handed the `memoryManagers` Map in the `getMem` slot and dropped `platformRegistry` — a latent crash for PIN-gated `/ask`/`/remember`. Now matches the normal dispatch path.

### Removed — Termux / Android device-control tools

The 11 Android-only Termux tools (`phone_call`, `sms_send`, `sms_list`, `contacts`, `location`, `camera`, `tts`, `torch`, `vibrate`, `volume`, `battery`) are removed, along with Android platform detection, the `android-setup.md` guide, and `scripts/setup-termux.sh`. They were a deferred aspiration (phone control from a Termux-hosted bot) that never shipped in practice; multi-platform reach is delivered by beeperbox instead. The cross-platform tools (`open_url`/`notify`/`clipboard`/`system_info`) drop their `termux-*` branches; `getPlatform()` now returns `linux`/`macos` only.

### Changed — `/help` redesigned (grouped by intent, role-aware, progressive disclosure)

`/help` was a flat ~25-line wall built by splicing owner commands into a base list — alphabetical-ish, with the same `/mode` listed twice (once as the mode setter, once as the business menu). Replaced with a single command catalogue (`HELP_COMMANDS`) rendered **grouped by intent** — **ASK** (find answers) · **REMEMBER** (build memory & knowledge) · **SCHEDULE** (do things later) · **RUN** (act on this machine) · **MANAGE** (configure the bot) — and **filtered to the viewer's role** (`all` / `admin` / `owner`), so a customer sees only Ask + personal memory + status, a limited admin adds `/index` + `/mode`, and the owner sees everything. `/mode` now appears **once**. Adds **progressive disclosure**: `/help <command>` returns that one command's usage + detail (e.g. `/help mode` explains the business menu and silent/off semantics); an unknown or not-permitted topic falls back to the full menu with a nudge (and an owner-only command's detail is never disclosed to a non-owner). One metadata table now drives both views — no more splice-wall drift. 519/519 green; grouping, the `/mode` dedup, role-filtering, and the detail/fallback paths are covered by tests.

### Changed — router pending-state de-tangle (unified PendingRegistry)

The router's "the next message is special" handling had grown into **three parallel, drifting subsystems** — `pinManager.pendingCommands` (PIN entry), human-channel's `pendingHumanResponses` (gate approval/PIN/CONFIRM), and five `config._pending*` objects (admin/index/mode/business-menu/wizard) — each with a different key (a mix of `senderId` and `chatId`), a different TTL (or none), and its own dispatch check at the top of the router. Two real bugs fell out: a PIN reply arriving **after the prompt lapsed** fell through to the RAG pipeline as a *search query* (or was silently dropped), and a reply could be consumed by the wrong pending challenge. Replaced with one store — `src/bot/pending.js` `PendingRegistry`: keyed by the `chatId:senderId` tuple, uniform TTL, **announce-on-expiry**, payload-agnostic so both stored-continuations and parked-promise challenges share it. All four phases now complete:

- **PIN command-entry + pin-change** onto the registry; the dead `PinManager` pending methods removed. A late PIN reply now gets *"PIN entry expired — please re-send the command."* instead of becoming a query. The `chatId:senderId` key also removes the cross-chat / Beeper senderId-drift collisions of the old `senderId`-only mix.
- **The three gate challenges** (approval / PIN / CONFIRM) onto the registry; `pendingHumanResponses` + `handleHumanReply`/`hasPendingHumanReply` + the separate dispatch path deleted. The router top is now a single `pending.get()` + `switch(entry.kind)`.
- **Two concurrency hazards fixed** while here (both pre-existed in the old code): a displaced parked challenge was silently *orphaned* (hung to its own timer) — `set()` now resolves it `null` on overwrite; and two near-simultaneous correct PINs could *double-run* the command (the get→clear window spanned an `await`) — the entry is now claimed synchronously before the first await, with wrong-PIN retry preserved.
- **The five `config._pending*` pickers** (admin / index / mode / business-menu / business-wizard) onto the registry as `switch` cases, and the old per-picker dispatch blocks + `config._pending*` scaffolding deleted. Each picker keeps its own cancel contract: a `/command` cancels the picker and falls through to normal routing; a mode picker's non-numeric reply still re-prompts; an index picker's non-`[123]` reply still drops silently. Pickers now also get **announce-on-expiry** (a late numeric reply is announced as expired, not forwarded to RAG) and a TTL — single-sourced from a new `config.interaction` block (`picker_ttl_minutes: 5`, `wizard_ttl_minutes: 30`, the longer window for the multi-step wizard). Pending pickers are **in-memory only** — a half-finished picker is intentionally dropped on restart. One latent hazard closed for free: with a single entry per `(chat,sender)` the latest prompt is authoritative, so a numeric reply meant for the mode picker can no longer be swallowed by a still-open index prompt.

Behavior-neutral for the live flows (the full picker suite stayed green across the migration); the orphaned-reply, double-execute, displaced-waiter, and picker announce-on-expiry behaviors are each red→green mutation-proven. 514/514 green.

### Changed — dispatch/agent rewrite (obedient-bot-first)

Live dogfooding ("find me X on my laptop") kept failing. Temporary timestamped instrumentation (`src/debug/instr.js`, an event-loop-lag monitor + phase marks, on by default, `MULTIS_INSTR=0` to silence) **pinned the cause** — and it was *not* the intermittent beeperbox 15 s timeout (that never reproduced across the dogfood; the earlier `execSync`→async-`exec` fix appears to have cleared the common case, and the instrumentation stays armed for the rest). The real cause was the prompt/governance wiring. Fixes, all behind 493/493 green:

- **Persona no longer shadows the tool-use prompt.** `buildMemorySystemPrompt` composed the system prompt as `persona || SYSTEM_PROMPT`, so a configured agent persona (e.g. *"You are a helpful personal assistant."*) **replaced** the base prompt that tells the model it has tools — the model then deflected ("I don't have access to a database") and guessed out-of-scope paths that the gate denied, surfaced to the user as a false "I don't have permission". The owner/natural path now always runs the obedient base prompt; persona/constitution is **deferred** to the memory/litectx module (business mode keeps its customer-facing persona). The base prompt is rewritten to be an *obedient* bot: the owner's messages are orders, USE the tools immediately, never claim a lack of access before trying, search instead of guessing a path, and report the real tool error.
- **Owner has full machine access.** `governance.paths` is now `allowed:["/"]`, `denied:[]` — the owner can read/find/grep anywhere (single-owner model: customers never get host tools, gated at `ownerCheck`). Previously a narrow `~/Documents,~/Downloads,…` read scope denied `~/Music`, `/stuff`, etc., which is what broke "find my music".
- **Pasted paths are no longer mis-parsed as commands.** A new `looksLikeCommand` (`/help`, `/ask x`) distinguishes a command from a pasted path (`/home/hamr/resumes/`); a path now routes to the agent as natural language instead of parsing as an unknown command and being silently dropped.
- **Unknown commands reply** (`Unknown command: /x — try /help`) instead of silently no-opping.
- **Halt prompt clarity.** A tool-round-cap halt now renders as a plain *"⚠️ Stopped — I took too many tool steps … try rephrasing"* and **terminates immediately** instead of waiting 60 s on a meaningless "yes to terminate / no to deny" (the old shape also caused a needless `humanChannel` 60 s timeout on every cap halt).

**Still in flight (next passes):** the router pending-state-machine de-tangle is now complete (all four phases — see the *unified PendingRegistry* entry above). Persona/constitution/facts return with the litectx memory module.

### Changed — command governance (3-tier: benign / destructive→PIN / catastrophic→PIN+CONFIRM)

Live dogfooding ("find my music folder and list the subdirs") demanded a PIN for a benign `ls`, then the prompt expired (120 s) and the reply got treated as a new question. The old model PIN-gated **every** `exec`/`read_file` and **hard-denied** the whole denylist. Replaced with an obedient, tiered model (owner-authorized; single-owner — customers still never get host tools, gated at `ownerCheck`):

- **Benign** (allowlisted commands, all reads/finds) → **just run**, no PIN, no prompt. `ls ~/Music` works.
- **Destructive** (the denylist: `rm`, `mv`, `chmod`, `chown`, `kill`, `sudo`, `dd`, …) → **PIN**, then runs. No longer hard-denied — the owner can do it with a PIN.
- **Catastrophic** (a tiny explicit set: `rm -rf` of `/` `~` `/*`, `dd` to a device, `mkfs`/`wipefs`, redirect to a block device, fork bomb, `shutdown`/`reboot`) → **PIN + a typed `CONFIRM`**, then runs. A deliberate speed bump against a fat-fingered disaster; never a hard wall.
- The blanket always-ask on `exec` (`checkpoint_tools`) is now **opt-in** (default `[]`); the PIN prompt **timeout is 5 minutes** (was 2); reads are no longer PIN-gated now that the owner's fs scope is open.

New `createConfirmChallenge` (typed-CONFIRM tier) in `human-channel.js`; tier detection (`isCatastrophic`/`makeDestructiveCheck`) in `gate.js`, unit-tested per pattern. 500/500 green.

### Fixed — `find_files` missed name+extension

`find_files` ran `find -name <exact>`, so "amr-hassan-resume" never matched `amr-hassan-resume.txt`. Now case-insensitive substring by default (`-iname "*<name>*"`), explicit globs honored as-is, depth 5→6. Proven red→green against the real file.

### Changed — `multis init` wizard

- **Branched setup flow.** Step 1 now asks the two real questions separately instead of a flat 3-item list: first **what** (Personal assistant / Business chatbot), then **how to run it**, branched by that choice. Personal → *Your personal bot* (Telegram only) or *Personal bot + messenger assistant* (Telegram + Beeper, all messengers). Business → runs through Beeper (a Telegram bot can't see your real contacts), with an opt-in "also add Telegram as a backup admin channel?".
- **Owner guidance now matches the path — fixes a stray pairing code.** The end screen previously printed "Pairing code … send /start to your bot" whenever `owner_id` was unset, including Beeper-only setups that have no bot to pair with. Now: Telegram paths show the pairing code; Beeper paths show *"you're the owner via your Note-to-self chat"* (per the `isSelf && isPersonalChat` model); both can show when both are enabled.
- **beeperbox auto-detect.** The Beeper step probes `localhost:23375` first; if a beeperbox is already running it shows the account count + labels and offers to adopt it (Enter = yes, or paste a different URL), skipping the URL **and** token prompts. The MCP-token prompt now appears only for a remote/manual endpoint and explains what the token is (its `MCP_AUTH_TOKEN`), that loopback needs none, and that it is **not** the Beeper Desktop `BEEPER_TOKEN`.
- **Config written with secure perms.** `init` now saves `config.json` via `saveConfig`, so it lands `0600` and `~/.multis` `0700` immediately (it holds the PIN hash, LLM API key, and bot/MCP tokens). Previously the wizard's raw `writeFileSync` left a secrets-bearing config world-readable (`0644`) until some later save repaired the mode.
- **No false "keep current" on first run.** The Enter-to-keep prompt now appears only when a real saved `config.json` existed — a true first run (template defaults only) no longer offers to "keep" a setup that was never saved.

### Docs

- **LIVE‡ verification run-sheet** (`docs/01-product/baresuite-migration-live-verification.md`) — the PRD §10 merge gate (the `LIVE‡` security rows: C1, A1–A3, SEC1–SEC6, SEC9–SEC10, plus SEC11–SEC12 spot-checks) turned into an ordered, copy-paste checklist with exact commands, grounded expected output (real reject strings, config knobs, audit signals), and a sign-off table. Makes the manual pre-merge pass mechanical.
- **README rewrite** — reframed to the product's actual scope (a local-first chatbot/assistant for **personal *and* small-business** use), marked **`[WIP]`** with a `Status` section, and added a *Connects to* (today / planned) list. **Connection modes simplified to three** — Telegram, beeperbox-local, beeperbox-remote (the old lite/container/remote split was one component with a different `mcp_url`); self-hosting Matrix is demoted to a *"No Beeper?"* bottom note. Folded the redundant *How the chats get in* into Connection modes (keeping only the MCP-token config), and moved the architecture diagram and source map out to `system-state.md` (now pointers). 177 → 131 lines.
- **Connection-modes clarification** — the modes table's *Best for* column no longer conflates bridge placement with use-case; it now describes only where beeperbox runs. A new note makes explicit that **personal assistant vs. always-on chatbot is set by where `multis` runs** (a machine you own → personal assistant with `/exec`/`/read`; a VPS → chatbot), independent of the connection mode — a GUI home server gives both at once.

## [0.16.0] - 2026-06-16

Milestone state of the `baresuite-migration-m3` branch: multis becomes the first baresuite customer (bare-agent + bareguard as the agent/governance core), Beeper is rewired to a pure beeperbox-MCP client across all three deploy shapes, and two `/security` passes harden the assistant. **489/489 green.** Awaiting the live LIVE‡ verification pass (PRD §10) before merge to `main`.

### Security — full `/security` audit (8 findings) + limited-admin model

A standalone security pass over the whole branch. Each fix is red→green-proven (a regression test that fails without the fix, passes with it); the agent-path PIN fix (#5) was POC-validated first. Findings recorded in `docs/01-product/baresuite-migration-prd.md` §8.

- **Owner/admin model clarified.** The **super-admin** is the owner set at setup. `/admin` designates *limited* admins — staff who get knowledge-base commands (`/mode`, `/index`, `/ask`) but **never** host shell (`/exec`, `/read`) or `/admin`/`/pin` themselves. A single shared PIN gates the privileged surface.
- **#2/#3 — host tools are owner-only at the floor.** A `FORCE_OWNER_ONLY` floor in the tool registry plus `send_file` gated at the capability layer close the host-access surface; `~/.multis` is locked to `0700` and `config.json` to `0600` (it holds the PIN hash and tokens — previously world-readable).
- **#4 — parser input is bounded.** PDF/DOCX ingest now honours size / page / timeout knobs, so a hostile or pathological document can't hang or exhaust the indexer.
- **#8 — the agent loop is bounded.** `max_tool_rounds` carries a default cap, so a runaway tool-calling loop terminates cleanly via the gate.
- **#6 — owner RAG is scoped and fenced.** Owner queries retrieve only `admin`+`kb` scopes, and retrieved document content is fenced as untrusted (it can't smuggle instructions into the prompt).
- **#1 — per-customer rate limit on business-mode inbound.** An abusive customer chat **degrades to escalation** (notify the owner) rather than refusing service — bounded without going dark.
- **#5 — PIN enforced at the capability layer on the agent path.** Privileged tools invoked by the LLM now prompt for the PIN through the single `humanChannel`, closing the gap where the agent path skipped the auth the slash path enforced. POC-validated before build.
- **#7 — approvals route to the owner, not the requester.** A gate `ask` for a privileged action is sent to the owner's chat for approval, so a customer can never approve an action on their own behalf.
- **Path-traversal in the indexing sink** (attacker-named attachment filenames) was fixed earlier in the branch — see the beeperbox v0.7.0 entry below.

### Security — second `/security` pass (defense-in-depth)

An independent 3-agent audit of the branch code surface; every finding grounded at `file:line` before action, red→green where behavioral. Residuals, accepted-as-designed, and verified-clean items are catalogued in PRD §11.

- **Owner-only `admin` index scope.** A *limited admin* could `/index <file> admin` and plant content into the owner's trusted RAG/agent context; `admin` scope is now owner-only (limited admins manage the public KB only).
- **Owner identity tightened (Beeper).** `isOwner` now requires `isSelf` **and** `isPersonalChat` (the note-to-self channel), not bare `isSelf` — a self-message in a random/silent chat, or in a designated limited-admin chat, no longer confers owner. *Behavior change:* the owner dropping a file **into a business chat** now silent-indexes instead of prompting (the scope prompt no longer leaks into a customer-facing chat); note-to-self still prompts.
- **Exec env scrub.** The bot's own credentials (`ANTHROPIC`/`OPENAI`/`GEMINI`/`TELEGRAM`/`MCP_AUTH`) are stripped from the `/exec` child environment, so a command — including one driven by the LLM agent path — can't `echo $ANTHROPIC_API_KEY` and exfiltrate them.
- **Audit-log redaction.** Known secret values are replaced with `***` in the audit log (an `/exec` command or stderr could otherwise persist an inline secret in plaintext). The secret-key list is single-sourced in `config.js` so the scrub and redaction can't drift.
- **Attachment size ceiling.** `download_asset` caps the base64 decode (~25 MB) and `indexBuffer` rejects an oversized buffer **before** writing it to disk — the size cap previously ran only after the attachment was buffered in memory and written out.
- **Rate-limiter eviction.** The per-sender map now sweeps fully-aged senders, so business mode (where any stranger can open a chat) can't grow it unbounded.
- **Smaller hardening.** `config.json.bak` is `chmod 0600` (parity with `config.json`); the parallel `buildRAGPrompt` builder now nonce-fences retrieved chunks like the memory builder.

### Added — `/admin` limited-admin designation

- **`/admin`** (owner-only) designates, lists, and revokes limited-admin chats: `/admin` (pick a chat to promote), `/admin list`, `/admin remove <n>`. Limited admins get `/mode`, `/index`, `/ask`; host shell and admin management stay owner-only. Revocation takes effect immediately. `/help` is role-aware — owner, limited admin, and customer each see their own command block.

### Changed
- **CI:** the publish workflow now polls the npm registry for ~2 min (was ~15s; `--prefer-online` skips npm's view cache) and accepts an `exit 0` publish even if the registry hasn't reflected it yet, so a successful-but-slow-to-reflect publish no longer reports a false failure.
- **`publish.yml` is now manual-only (`workflow_dispatch`) — npm OIDC trusted publishing with provenance, idempotent, and verifies the registry end-state.**

### Baresuite migration — M-B step 3, Beeper attachments consumption (beeperbox v0.7.0)

**Beeper-sourced document indexing is un-paused** — the gap noted in Phase 2 ("owner sends a PDF → KB") is closed by consuming beeperbox **v0.7.0**'s attachment verbs (no shim — the lib grew the capability, multis consumes its public API).

- **`attachments[]` → `_attachments`.** `BeeperPlatform._handleMessage` now maps beeperbox's normalized `attachments[]` (`{type,file_name,mime_type,src_url,size,is_voice_note}`) onto the message's `_attachments` (`{fileName,srcURL,mimeType,size,isVoiceNote}`) that the `handlers.js` indexing pipeline already consumed. The dormant owner-`/index`, scope-prompt, and silent-capture paths re-light.
- **`downloadAsset()` → the `download_asset` MCP verb.** Replaces the raw `:23373` `/v1/assets/download` call; returns the attachment **bytes as a Buffer** (base64 over the MCP line). This is what makes attachment indexing work against a **remote `:23375`-only beeperbox**, not just a local one. The three `handlers.js` call sites drop the old path→`readFileSync` hop.
- **Verified live against the v0.7.0 container:** a real 706112-byte PDF round-trips byte-exact (valid `%PDF-` header) via both `download_asset` reference paths *and* through `BeeperPlatform.downloadAsset`. **442/442 green** (+4 adapter tests: attachment mapping, no-attachments case, verb call + args, no-data throw — mutation-proven).
- **Raw-`:23373` plumbing removed — Beeper is now a pure MCP client end-to-end.** With `downloadAsset` on the verb, the adapter's last raw-Desktop-API code is gone: deleted `_api`, `baseUrl`/`DEFAULT_URL`, `this.token`, and `_loadToken` (plus the `PATHS.beeperToken` path and the `_loadToken` tests). multis no longer reads a Beeper token at all — only the beeperbox MCP URL/token. The config template's stale `platforms.beeper.url` (`:23373`) is replaced with `mcp_url` (`:23375`). Verified live: `start()` + `download_asset` work with **no** Beeper token configured.
- **🔒 Security — path-traversal hardening in the indexing sink (`indexer/index.js`).** Attachment filenames are attacker-controlled (a chat sender names the file), and `indexBuffer` joined the raw name into a temp path — so a name like `../../../…` could escape and overwrite/delete arbitrary files (newly reachable via Beeper business-mode/silent indexing; also closed the pre-existing Telegram-silent path). Now `path.basename`-confined with degenerate names (`''`/`.`/`..`) rejected. Regression test is failability-proven (without the fix it deletes a sentinel outside the temp dir). Found by a `/security` pass on this diff.
- **Full ingest pipeline validated live (v0.8.0 container):** a real Beeper PDF → `download_asset` verb → real `pdfjs` parse → 4 FTS chunks at `scope=admin` → searchable on 6 terms, with a negative control (`zzqq…` → 0 hits) so the check can fail. End-to-end, no mock in the critical path.

### Baresuite migration — M-B step 3, Phase 3 (backend validation, MCP chat discovery, onboarding reframe)

- **3a — startup validation/logging:** `BeeperPlatform.start()` distinguishes an auth failure (401/403 → check `mcp_token`) from an unreachable endpoint, warns (without aborting) when beeperbox is reachable but reports 0 accounts, and logs the connected networks.
- **3b — chat discovery off raw `:23373`:** new `BeeperPlatform.listInbox()` over the `list_inbox` MCP verb; `findBeeperChat()` and `/mode`'s chat listing now use it, so a remote `:23375`-only beeperbox works end-to-end. (`downloadAsset` still uses raw `:23373` until beeperbox ships an attachments verb.)
- **3e — onboarding reframe (guide + wizard):**
  - **Wizard (`setup-beeper.js`) retired the OAuth-PKCE-against-`:23373` flow.** multis no longer logs itself into Beeper Desktop — the Beeper token lives in beeperbox. The wizard now prompts for the beeperbox MCP URL (+ optional token), verifies via `listAccounts`, lists accounts, and detects the Telegram bot chat via `list_inbox`. `multis doctor` / post-start / status now probe the MCP endpoint instead of `:23373/v1/spec`.
  - **Customer guide** reframed to the three deploy shapes (full container / lite / remote) with a topology diagram and an honest limitations matrix; the old "Beeper can't run on a VPS" guidance is reversed (the container runs headless).
- **Tests:** +`listInbox`, +`start` zero-accounts/auth-failure cases. 438/438 green; echo-guard and drain-cap mechanism tests mutation-proven; both the adapter and the wizard helpers live-smoked against a running container.

### Baresuite migration — M-B step 3, Phase 2 (rewire beeper.js onto beeperbox MCP)

**`src/platforms/beeper.js` now consumes beeperbox's MCP verbs** instead of walking the raw `/v1/chats` API — multis is a pure MCP client for watch/send (only `downloadAsset` still touches raw `:23373`, pending an attachments verb). **Bare Beeper Desktop is still supported**, not dropped: beeperbox's `mcp/server.js` is zero-dep vanilla Node and takes `BEEPER_API`, so it runs standalone against an existing local Desktop ("lite mode") and presents the same verbs as the full container. multis talks MCP to whichever shape is deployed — container, local-lite, or remote.

- **Watch → `poll_messages` cursor.** One cursor-advancing poll per tick, drained across `has_more` pages (capped at 10/tick). The cursor persists to `~/.multis/run/beeper-cursor.json` and resumes across restart — no missed or duplicated messages. **Removed:** `_seedLastSeen`, the `/v1/chats?limit=20` walk, the `_seen`/`_processing` dedup sets, and the 30s-gap re-seed (the cursor makes all of it redundant). Also fixes the old recent-25-chats blindness — `poll_messages` is a global feed.
- **Echo-guard → `source:"api"`.** The adapter skips messages beeperbox tagged as its own sends (exact-id matched upstream). **Removed:** the `[multis]` text prefix, `_isLooping`, and `selfIds`/`_isSelf` (routing now reads `sender.is_self` straight off the message).
- **Send → `send_message` with a unique `client_tag`** (no more `[multis]` prefix).
- **Chat metadata** (`title`, `is_note_to_self`) resolved via `get_chat`, cached per chat on first sighting.
- **Policy unchanged** — modes (`off`/`silent`/`business`), personal-chat command gating, natural-language routing, owner model, `_personalChats`/`getAdminChatIds`.
- **Tests:** `test/beeper.test.js` rebuilt on an injected MCP-client seam (cursor seed/resume, `has_more` drain + cap, `source:"api"` skip, bot-chat exclusion, `get_chat` caching, all routing modes). **434/434 green**; the echo-guard and drain-cap mechanism tests are mutation-proven.
- **Known gap — attachments paused.** `poll_messages` doesn't carry attachments yet, so Beeper-sourced document indexing (owner sends a PDF → KB) is paused pending a beeperbox verb (PRD §7, 2026-06-16). No shim in multis (customer contract); the `downloadAsset` seam relights the moment beeperbox surfaces `attachments[]`.

### Baresuite migration — M-B step 3, Phase 1 (beeperbox MCP client)

**Added `src/platforms/beeperbox-mcp.js`** — a vanilla JSON-RPC 2.0 client for beeperbox's MCP HTTP transport (**no new dependency** — global `fetch`; the transport is a plain stateless POST). Exposes the verbs multis composes (`poll_messages`, `send_message`, `note_to_self`, `list_accounts`) with explicit failure paths: HTTP status, JSON-RPC error+code, network failure, timeout (AbortController), non-JSON body, and MCP `isError`. **17 unit tests** (injected-fetch DI seam; the abort-mechanism and `isError` tests are mutation-proven) + a live smoke against the container. **Phase 2** — rewiring `src/platforms/beeper.js` onto this client (dropping the `[multis]` prefix, `_isLooping`, and the hand-rolled seed/dedup/wake-reseed machinery) — is next.

Foundation validated end-to-end against a live container (the basis for Phase 2):

- **`poll_messages`** (beeperbox PR #11) — cursor-based passive watch; proven **exactly-once within a single cursor chain** (4 sequential sends, 0 dup / 0 loss) — the property the old NaN-dedup / wake-flood bugs broke.
- **Exact-id echo-guard** (beeperbox PR #13) — `source:"api"` now resolves `pendingMessageID` → final bridge id and matches by **exact id, not text**. Verified with the discriminating test: two identical-text sends each tagged with their own `client_tag`, no crossing — closes beeperbox's CI-unverifiable limit. Lets multis drop both the `[multis]` prefix **and** `_isLooping`.
- **Container stability** (beeperbox PR #12/#13) — `docker restart` no longer segfaults (stale Xvfb-lock fix); `beepertexts` is supervised (real crash → relaunch in ~10s, verified).
- Upstream asks filed → resolved → verified in `docs/01-product/baresuite-migration-prd.md` §7.

## [0.15.0] - 2026-06-15

### Baresuite migration — M0–M2 + F2/F3 (multis is the first baresuite customer)

multis now consumes the current baresuite (bareguard 0.7.0, bare-agent 0.16.1) and closes the two upstream findings the validation net surfaced. Governing doc: `docs/01-product/baresuite-migration-prd.md`.

#### M0 — validation net

- **New `test/e2e/router.test.js`** — drives the **real** message router with a mock LLM and a **real fileless bareguard Gate** (genuine policy, action translator, owner-bypass, audit). Covers QA smoke steps 5–11 via BOTH the LLM tool-call path and the slash-command path, proving "governance = bareguard" holds uniformly.
- **F1 fix — slash `/exec` `/read` bypassed the gate.** `routeExec`/`routeRead` now run the same `gov.resolve().policy` as the LLM tool path before executing (`enforceGate` helper). Previously they called `execCommand`/`readFile` directly, so governance only applied on the LLM path. (PRD §8.)
- `test/helpers/setup.js` gains `realGov()` (builds the real fileless Gate) and `mockToolProvider`.

#### M1 — bareguard 0.4.2 → 0.7.0

- **Dependency:** `bareguard ^0.4.2 → ^0.7.0`. Additive for multis — full suite green on the bump with no `buildGateConfig` changes required for the bump itself.
- **F2 RESOLVED upstream — no new primitive needed.** The "always ask before every exec" requirement is met by bareguard's `flags` primitive (shipped 0.6.0): `flags:{ type:{ bash:'ask' } }` fires an ask at eval **step 4b — before the allowlist (step 5)** — so an allowlisted command still asks, routed through the single `humanChannel` with `_ctx` intact. The original repro failed only because it ran on 0.4.2, which predates `flags` (the config key was silently ignored). Validated directly against the published `Gate` with negative controls (no-flags → no ask; flags-on-other-type → no ask). Consumed in the F2 cutover below.

#### M2 — bare-agent 0.10.2 → 0.16.1

- **Dependency:** `bare-agent ^0.10.2 → ^0.16.1`. Pinned to **0.16.1** specifically — the release that ships the F3 fix (0.16.0 still had the bug).
- **F3 RESOLVED — LLM cost accounting on the agent loop is live again.** Pre-fix, `CircuitBreaker.wrapProvider` returned a bare `{generate}`, dropping `.model`; `Loop` read `this.provider.model` → null → `estimateCost` → null, so `budget.maxCostUsd` accrued **zero** token cost on every wrapped-provider loop (i.e. the cost cap was silently dead in production). bare-agent 0.16.1 fixes it three ways: `wrapProvider` preserves passthrough props (`...provider`), `Loop` falls back to `result.model`, and the providers emit `model` in their result. Verified against the installed artifact, not a working tree.
- **Real cost-accrual e2e** — the M0 budget-halt test no longer injects spend directly (the workaround for dead F3). It now drives a genuine halt: a first LLM turn reports `claude-haiku-4-5` + token usage → `Loop` derives ~$0.0048 → accrues via `onLlmResult` → trips `max_cost_per_run` ($0.0001) → halts at the exec gate → `humanChannel` with `_ctx.chatId`. Asserts a non-null `costUsd` lands in the audit. Failability-proven (drop the reported model → the test fails).

#### F2 cutover — one approval path

- **Removed the bare-agent `Checkpoint` bridge.** Deleted `src/bot/checkpoint.js`, the `Checkpoint` wiring in `runAgentLoop`, and the separate checkpoint reply interception. Confirm-before-every-exec now flows through bareguard's `flags` primitive and the single `humanChannel` — governance = bareguard, no parallel local approval path.
- **`buildGateConfig` maps `security.checkpoint_tools` → `flags:{ type:{ <gateType>:'ask' } }`** (tool names mapped to gate types: `exec→bash`, `read_file/send_file/grep_files/find_files→read`). Default `['exec']` preserves confirm-before-every-exec; an explicit `[]` opts out.
- **`content.askPatterns` now composes** `[...SAFE_DEFAULT_ASK_PATTERNS, ...injection]` instead of replacing the safe defaults (bareguard treats a set `askPatterns` as a full override, so the defaults were previously dropped).
- **Behavior change:** confirm-before-exec was previously LLM-tool-path only (the checkpoint lived in `runAgentLoop`); it now fires at the shared gate, so **slash `/exec` also asks**. Uniform by design.
- Always-ask covered at three levels: the `flags` primitive in isolation (throwaway POC vs the published Gate, with negative controls), multis wiring (unit + e2e tests asserting `rule: flags.type`, allowlisted-still-asks, `_ctx` preserved, opt-out), and failability (mutation: break the mapping → tests fail). Obsolete checkpoint unit tests removed.

#### M-B (step 2) — beeperbox parity + swap-by-config

multis can now point at a [beeperbox](https://github.com/hamr0/beeperbox) container (headless Beeper on a VPS) by **config alone** — validated end-to-end against a live container with multis's real client. Governed by PRD §E (verbs in beeperbox, policy in the integrator).

- **Token from config (swap-by-config enabler).** `_loadToken()` resolves `platforms.beeper.token` → `BEEPER_TOKEN` env (the same var beeperbox uses) → token file → legacy. Pointing at beeperbox is now `{ url, token }` in config, zero code wiring.
- **Canonical note-to-self detection.** New `_isNoteToSelf()` uses `participants.total === 1 && items[0].isSelf` (beeperbox's rule) — stricter and pagination-proof vs the old `items.every(p=>p.isSelf)` (which would misflag a big group whose loaded participant page happens to show only you). Parity, not a live bugfix — current data showed no divergence; the new test includes a pagination trap that the old rule fails.
- **Documented the `/v1/chats` recent-25 polling bound** (the API caps at 25, recency-ordered; use `/v1/messages/search` for full reach).
- README: documents beeperbox as the self-host-on-VPS deploy path.
- Tests: +2 token-resolution cases (config precedence, env fallback, env-isolated); note-to-self test reshaped with the real `{items,total}` shape + pagination trap. Suite 415 → 417, green.

## [0.14.0] - 2026-05-12

### Changed — Governance seam closed (bareguard 0.4.2 + bare-agent 0.10.2)

The remaining adopter friction from v0.13.0 closed in two upstream patches. multis now meets bareguard at the natural API — no field-hoisting transforms, no doubled round counts.

- **`limits.maxToolRounds` replaces the `maxTurns: rounds * 2` arithmetic.** bareguard 0.4.2 added a sibling primitive that ticks only on non-`llm` records, so `config.llm.max_tool_rounds` maps 1:1. The `*2` multiplier and the regression test that pinned it are gone.
- **Verbatim args form replaces the `bash.cmd` / `fs.path` hoist.** bareguard 0.4.1's `bashCheck` and `fsCheck` already read `args.command` / `args.path` via fallback; with the upstream pin in place we can drop the field hoist. The translator now only maps tool names → bareguard types (`exec → bash`, `read_file/send_file/grep_files/find_files → read`).
- **`gate.js` translator simplified** — symlink resolution now mutates `args.path` directly. Action shape is `{ type, args, _ctx }` end-to-end. File header docstring rewritten.

### Fixed (carries v0.13.x bug fixes)

- `send_file` is now translated to `{type:'read'}` so `fs.deny` gates outbound files (was bypassing the path allowlist).
- Owner-bypass writes a `phase:'denied-owner'` audit entry via `gate.record` before returning the deny string — non-owner attempts no longer disappear from `gate.jsonl`.
- Carrier `resolve()` self-heals: `resolving.catch(() => { resolving = null; })` so a transient ESM-import failure doesn't permanently brick the bot.
- `src/index.js` shutdown handler now calls `PATHS.pid()` (was an undefined `pidPath`, raised `ReferenceError` and leaked the PID file).
- `/status` and the startup banner read the version from `package.json` (was hardcoded `v0.1.0` since the first POC).

### Dependencies

- `bare-agent` `^0.10.1` → `^0.10.2` (README leads with `limits.maxToolRounds`; `actionTranslator` example uses verbatim args form; two new real-bareguard smoke tests cover both).
- `bareguard` `~0.4.1` → `^0.4.2` (added `limits.maxToolRounds`; carry-over from 0.4.1: `bashCheck` / `fsCheck` accept `args.command` / `args.path` via fallback).

### Tests

- 404/404 passing. Translator tests rewritten for the verbatim args shape; `limits.maxToolRounds` tests assert the 1:1 mapping.

### Docs

- New `docs/04-process/qa-smoke.md` — 15-step manual smoke checklist with explicit regression markers for each bug fixed in the v0.13.x cycle (notably step 9 = owner-bypass audit, step 15 = pidPath shutdown).

---

## [0.13.0] - 2026-05-12

### Changed — Governance migrated to bareguard 0.4 + bare-agent 0.10

The Loop-level policy closure introduced in v0.12.0 is replaced by a real **bareguard Gate**. bareguard owns command/path allowlists, budget caps, audit JSONL, secrets redaction, and the single `humanChannel` callback for all human escalations. bareagent's `Loop` only knows about the `policy` predicate it gets from `wireGate(gate)`. multis is bareguard's first production adopter.

- **New `src/governance/gate.js`** — `createGate({config, humanPrompt, ...})` factory. Lazily `await import('bareguard')` (multis is CJS, bareguard is ESM); maps `governance.json` → `bash.allow`/`bash.denyPatterns` + `fs.readScope`/`fs.deny`; configures `secrets.envVars` + `content.askPatterns` (absorbed multis' prompt-injection patterns); routes `security.max_cost_per_run` → `budget.maxCostUsd` and `llm.max_tool_rounds` → `limits.maxTurns` (doubled — bareguard counts both LLM and tool records).
- **New `src/governance/human-channel.js`** — single `humanPrompt` closure handles both ask and halt events. Routes back to the originating chat via `event.action._ctx.{platform, chatId, senderId}` (bareguard 0.4's halt-event contract). Reuses the pending-reply Map pattern from `src/bot/checkpoint.js`.
- **Deleted `createMultisPolicy()`** from `handlers.js`. Replaced by a lazy `createGovernanceCarrier(config)` that resolves `{policy, onLlmResult, onToolResult, filterTools}` from `wireGate(gate)` on first agent loop call.
- **Action shape translation** — `translateAction()` hoists `exec → {type:'bash', cmd}`, `read_file/grep_files/find_files → {type:'read', path}` so bareguard's bash/fs primitives see the canonical fields they expect (they read `action.cmd` and `action.path` at top level, not under `args`).
- **LLM cost recording now wired** — `Loop({onLlmResult})` forwards every `provider.generate` usage to `gate.record({type:'llm'})`. Pre-BA1, `budget.maxCostUsd` only saw tool cost and was effectively a lie for token-heavy / tool-light chatbot workloads.
- **Halts no longer leak to the LLM** — bareagent throws `HaltError` from the policy on halt-severity decisions; Loop catches it and exits with `result.error = 'halt:<rule>'`. The `[HALT:]` string never reaches the model.
- **Audit split** — bareguard writes gate decisions to `~/.multis/logs/gate.jsonl` (forensic, structured by phase). multis' existing `src/governance/audit.js` keeps the 50+ app-event call sites at `~/.multis/logs/audit.log`.
- **Shared budget across chats** — every chat shares one budget cap via `~/.multis/run/budget.json` (`proper-lockfile`).
- **`Checkpoint` retained** for non-policy "always confirm" flows (e.g. `send_email`-style). Per bareagent context, Checkpoint and humanChannel coexist for distinct use cases.
- **Dropped from Loop config:** `maxCost`, `maxRounds`, `audit` (all gone in bare-agent 0.10 — moved to the Gate).
- **Tool name vocabulary preserved** — multis keeps `exec`/`read_file`/`grep_files`/`find_files` as LLM-facing names. Translation happens inside the policy shim, not at the tool definition layer.

### Dependencies

- `bare-agent` `^0.7.0` → `^0.10.1` (10.1 re-exports `HaltError` from main, adds `defaultActionTranslator`, throws on legacy `maxRounds`)
- `bareguard` `^0.4.1` added (4.1 ships the action-shape composition fix and documents the maxTurns ratio)

### Tests

- 403/403 passing. `test/governance.test.js` fully rewritten against the new shape: governance.json → Gate config mapping, action translation, owner gate, end-to-end with fileless audit (`audit.path: null` from bareguard 0.4), halt routing via `event.action._ctx`.

### Adopter feedback round-trip

Three of the four items I filed during the v0.13.0 integration shipped in patch releases by the time the docs landed:

- ✅ **`HaltError` now in `require('bare-agent')`** (bareagent 0.10.1). Dropped the `require.resolve('bare-agent')` + walk-to-`src/errors.js` workaround — back to a clean `const { HaltError } = require('bare-agent')`.
- ✅ **`wireGate(gate, { actionTranslator })`** + exported `defaultActionTranslator` (bareagent 0.10.1). Replaces multis' custom policy shim. The translator hoists `exec → bash.cmd` and `read_file → fs.path` at the seam instead of bypassing wireGate. multis still keeps owner-bypass + symlink resolution on its side (multis-specific behavior, not adapter concerns).
- ✅ **`Loop({ maxRounds })` now throws** with a migration pointer to `limits.maxTurns` (bareagent 0.10.1). Catches anyone migrating from 0.9.
- ✅ **maxTurns semantics documented** in bareguard 0.4.1 README. `maxTurns: rounds * 2` is the recommended pattern.

---

## [0.12.0] - 2026-04-16

### Changed — Governance consolidation (bare-agent v0.7.0)

Multis had two parallel governance systems (command/path allowlist in `validate.js` called from `executor.js`, plus a separate checkpoint tool list). Both are now replaced by **one policy closure** wired into bareagent's Loop at construction time — one hook gates every tool call with per-caller `ctx` routing.

- **Deleted** `src/governance/validate.js` — replaced by `bare-agent/policy` helpers (`pathAllowlist`, `commandAllowlist`, `combinePolicies`). Same `governance.json` config file, same rules, zero duplication.
- **Stripped governance from `executor.js`** — `isCommandAllowed` / `isPathAllowed` / `requireConfirmation` removed. Shell-out logic stays (25+ tools still call `execCommand`). Governance is Loop-level now.
- **New `createMultisPolicy()`** in `handlers.js` — reads `governance.json`, builds a combined policy closure, wired into `Loop({ policy })` with `ctx: { senderId, chatId, isOwner }` forwarded per-run.
- **Dropped dead code:** `requireConfirmation` (printed a message but had no path to confirm), `governance.enabled` flag (always-on, never gated), unused config fields (`rateLimits`, `business.allowed_urls/topics/rules`, `documents.maxSize/allowedTypes`, `governance.auditLog`).
- **Symlink traversal fix** — policy closure resolves `realpathSync` before path allowlist check.
- **`maxCost`** wired from `config.security.max_cost_per_run` (optional runaway cap).
- **`onError`** callback writes Loop errors to audit log with chatId context.

### Changed — Checkpoint simplification

- Removed custom timeout timer from `checkpoint.js`. Uses bareagent's built-in `Checkpoint({ timeout })` — on expiry, auto-denies and routes through `loop:error` + `onError`. No silent hangs.

### Security

- **PIN:** `verifyPin` now uses `crypto.timingSafeEqual` (constant-time comparison).
- **PIN:** Session file mode `0o600`, directory mode `0o700` (owner-only).

### Dependencies

- `bare-agent` `^0.3.0` → `^0.7.0`

### Tests

- 395/395 passing (zero regressions). Governance tests rewritten to use `bare-agent/policy` helpers.

---

## [0.11.2] - 2026-02-28

### Added
- `/mode business` unified menu — replaces `/business` command with 5-option menu (setup, show, clear, global default, assign chats)
- Wizard skip/clear support — re-running wizard shows current values, "skip" preserves them, "clear" resets topics/rules
- Single-line topic format — "Topic: Description" instead of 2-message flow
- Step headers in wizard (Step 1/5 — Name, etc.)
- Emoji/short message guard — emoji-only messages in business chats are silently ignored (no "Usage: /ask" leak)

### Removed
- `/business` command — all functionality moved to `/mode business` menu

### Changed
- Wizard pre-populates from existing `config.business` values
- "Topic: Description" single-line format replaces the 2-step name+description flow

## [0.11.1] - 2026-02-27

### Fixed
- `/mode` picker replies silently dropped — personal/Note-to-self chat defaulted to `off` mode, which allowed `/commands` but blocked non-command replies like picker selections
- `_pendingMode` keyed by `chatId` instead of `senderId` — Beeper senderId can vary across messages from the same user
- `/mode` picker now loops properly: digits select, `/commands` cancel, other text prompts user to pick a number

### Changed
- Personal/Note-to-self chats default to `personal` mode (never restricted) — they are admin command channels
- `/mode` read-only listing now shows numbered entries on both Telegram and Beeper

## [0.11.0] - 2026-02-23

### Added
- `config.chats` as single source of truth for chat metadata (name, network, platform, mode, lastActive)
- `escalate` tool: LLM-driven escalation — sends notifications to ALL admin channels (Telegram + Beeper Note-to-self) automatically, no config needed
- `getAdminChatIds()` on BeeperPlatform — exposes self/note-to-self chats for admin notifications
- Admin presence pause: owner typing in business chat pauses bot for configurable duration (default 30min)
- `/business setup` wizard: input validation (name 2-100 chars, greeting max 500, topics/rules max 200)
- Config backup: `config.json.bak` created before Beeper API discovery writes
- `updateChatMeta()` for upserting chat entries into config.chats
- `platformRegistry` passed to all tool ctx objects (routeAsk, scheduler tick, plan steps)

### Changed
- Business escalation: replaced keyword short-circuit with LLM-driven escalation via `escalate` tool — all business messages now flow through LLM
- Escalation notifications auto-resolve admin channels from platform registry (Telegram owner_id + Beeper self-chats) — `admin_chat` config is optional override only
- `/business setup` wizard: `/commands` typed during wizard now cancel and re-route (no longer swallowed as input)
- `setChatMode()` / `getChatMode()` read/write from `config.chats[chatId].mode` instead of `config.platforms.beeper.chat_modes`
- `listBeeperChats()` reads from `config.chats` (no Beeper API call needed)
- `findBeeperChat()` searches `config.chats` first, falls back to Beeper API for unknown chats
- `buildBusinessPrompt()` escalation guidance rewritten: LLM uses escalate tool, responds naturally and empathetically

### Removed
- `profile.json` per-chat files: `loadProfile()`, `saveProfile()`, `updateProfile()`, `profilePath` removed from ChatMemoryManager
- Keyword short-circuit block in business routing (replaced by LLM + escalate tool)
- `admin_chat` wizard step (auto-resolved from platform registry instead)

### Fixed
- Admin pause: nullish coalescing (`??`) instead of OR (`||`) for `admin_pause_minutes` — 0 is now valid
- Business routing missing `platformRegistry` in toolDeps — escalate tool silently failed to send notifications

## [0.10.0] - 2026-02-23

### Added
- Two-stage memory pipeline: recent → memory.md (stage 1) → DB condensation (stage 2)
- Silent mode capture: silent chats now trigger memory summarization pipeline
- Chat metadata persistence: displayName, network saved to profile.json
- `runCondenseMemory()` for stage 2 memory condensation
- `countMemorySections()` and `updateProfile()` on ChatMemoryManager
- `network` field on normalized Message class

### Changed
- Capture threshold from 20 → 10 messages (was already default, now explicit)
- Off mode is strict zero-I/O: no logs, no recent, no memory
- Personal/note-to-self chats can no longer be set to silent or off
- Off-mode self messages that aren't commands are now skipped in Beeper

### Fixed
- Silent mode chats never triggered capture despite accumulating messages

## [0.9.0] - 2026-02-21

### Added
- Beeper file indexing: send PDF/DOCX/MD/TXT via Note-to-self with `/index <scope>` to download and index
- Interactive scope prompt when no scope specified (reply 1 for public, 2 for admin)
- `BeeperPlatform.downloadAsset()` for Beeper Desktop API file downloads
- `/business setup|show|clear` command with conversational wizard for configuring business persona
- `buildBusinessPrompt()` compiles structured config (name, greeting, topics, rules, allowed_urls) into system prompt
- Business mode LLM always responds — no more canned "rephrase" messages on 0 KB matches
- `allowed_urls` field in business config for reference links in customer responses

### Changed
- Removed retry-based escalation (`max_retries_before_escalate`, `escalationRetries` Map)
- Keyword escalation still works — "refund", "complaint" etc. fast-track to admin
- `admin_chat` moved into `escalation` sub-object (legacy location still migrated)

### Fixed
- Removed stale DEBUG log from Beeper adapter

## [0.8.0] - 2026-02-20

### Fixed
- Beeper hibernate/sleep detection: re-seed seen messages after >30s poll gap
- Telegram stale message drop after sleep resume
- Skip business escalation when KB is empty — let LLM answer freely
- Save assistant replies on escalation and clarification paths to preserve conversation history

## [0.7.0] - 2026-02-19

### Added
- bare-agent integration: replaced custom LLM provider clients
- Agent loop via bare-agent `Loop` with configurable max rounds
- Retry with backoff on 429/5xx via bare-agent `Retry`
- Circuit breaker: shared per-process, opens after N failures
- Human checkpoints: yes/no approval before dangerous tool calls (e.g. `exec`)
- `/plan <goal>` command: breaks goals into steps, executes sequentially
- `/remind <duration> <action>` — one-shot reminders
- `/cron <expression> <action>` — recurring scheduled tasks
- `/jobs` — list active scheduled jobs
- `/cancel <id>` — cancel a scheduled job
- Scheduler persists to `~/.multis/data/scheduler.json`

### Removed
- `src/llm/client.js` — custom HTTP provider code replaced by bare-agent

## [0.6.0] - 2026-02-16

### Added
- Multi-agent personas: `config.agents` with per-agent persona and model
- Agent resolution: @mention → per-chat assignment → mode default → first agent
- `/agent`, `/agents` commands
- Tool-calling agent loop: LLM → tool_use → execute → loop (max 5 rounds)
- 24+ tool definitions: filesystem, shell, knowledge, desktop, Android/Termux
- Tool registry with platform + owner filtering via `tools.json`
- `recall_memory` tool with recency fallback for stopword queries
- `grep_files`, `find_files`, `send_file` tools
- Unified `/` command prefix across all platforms
- `/mode` interactive picker, search by name
- Telegram as admin for Beeper chats via platform registry
- Schema evolution: type/element/role fields on chunks

### Fixed
- Beeper triple-response: `Number()` on non-numeric IDs = NaN broke dedup → string Set
- `isOwner` broken for Beeper (Telegram ID vs Beeper senderId) → `msg.isSelf`
- Schema migration crash: CREATE INDEX before migration → reordered
- Double-stringified JSON in capture
- Removed `isSelf` PIN bypass

### Changed
- Beeper commands restricted to personal chats only
- Mode semantics clarified: off = ignore, silent = archive only, business = auto-respond

## [0.5.0] - 2026-02-11

### Added
- PIN auth: 4-6 digit, SHA-256 hashed, 24h timeout, 3-fail lockout
- Prompt injection detection with pattern matching + dedicated audit log
- Business escalation: 4-tier ladder (KB → clarify → escalate → human)
- Scoped search: SQL-level role filtering (`WHERE role IN (...)`)
- `/index` requires explicit `public` or `admin` scope — no silent defaults
- CLI menu: `multis init/start/stop/status/doctor`
- Init wizard with re-init skip-by-default, inline platform + LLM verification
- ACT-R activation decay: `ln(1 + sum)`, blended BM25 + activation scoring

## [0.4.0] - 2026-02-11

### Added
- Per-chat memory: ChatMemoryManager with profile.json, recent.json, memory.md, daily logs
- LLM-summarized capture when rolling window overflows
- `generateWithMessages()` on all LLM providers
- `buildMemorySystemPrompt()` — composes memory + RAG chunks
- `/memory`, `/remember`, `/forget` commands
- Admin identity aggregation: shared `admin/memory.md` across platforms

## [0.3.0] - 2026-02-10

### Added
- LLM RAG pipeline: FTS5 search → buildRAGPrompt → LLM → answer with citations
- Per-provider system prompt handling (Anthropic/Ollama use body.system, OpenAI uses role message)
- Chat modes: personal/business per chat, persisted to config
- Natural language routing: plain text → implicit `/ask`
- Beeper: self-chat → natural language, business chats → auto-respond

## [0.2.0] - 2026-02-09

### Added
- Platform abstraction: base class + Telegram/Beeper adapters
- Normalized Message class with cross-platform command parsing
- Beeper Desktop API integration (polling, token auth, `setup-beeper.js`)
- Document indexing: PDF, DOCX, MD, TXT parsers
- Hierarchical section-based chunking (2000ch, 200 overlap, sentence boundaries)
- SQLite FTS5 store with BM25 search
- `/index`, `/search`, `/docs` commands + Telegram file upload

## [0.1.0] - 2026-02-09

### Added
- Telegram echo bot with Telegraf
- Pairing code auth (deep link + manual `/start`)
- `/exec`, `/read`, `/skills`, `/help` commands
- Governance: command allowlist/denylist + path restrictions
- Audit logging to `~/.multis/audit.log`
- Owner model: first paired user = owner
- Config: `.env` + `~/.multis/config.json`
- npm name reserved: `multis@0.1.0`
