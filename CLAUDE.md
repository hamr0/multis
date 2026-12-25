## Dev Rules

**POC first.** Always validate logic with a ~15min proof-of-concept before building. Cover happy path + common edges. POC works → design properly → build with tests. Never ship the POC.

**Build incrementally.** Break work into small independent modules. One piece at a time, each must work on its own before integrating.

**Dependency hierarchy — follow strictly:** vanilla language → standard library → external (only when stdlib can't do it in <100 lines). External deps must be maintained, lightweight, and widely adopted. Exception: always use vetted libraries for security-critical code (crypto, auth, sanitization).

**Lightweight over complex.** Fewer moving parts, fewer deps, less config. Express over NestJS, Flask over Django, unless the project genuinely needs the framework. Simple > clever. Readable > elegant.

**Open-source only.** No vendor lock-in. Every line of code must have a purpose — no speculative code, no premature abstractions.

For full development and testing standards, see `.claude/remember/AGENT_RULES.md`.

# multis

Personal chatbot/assistant that runs locally. Control your laptop and query your documents from Telegram, Beeper, or Matrix. Local-first, LLM-agnostic, governance-first.

## Tech Stack

- Node.js >= 22, vanilla (minimal deps)
- Telegraf (Telegram), better-sqlite3 (SQLite + FTS5), pdfjs-dist (PDF.js), mammoth
- bare-agent ^0.65.0 (Loop, Retry, CircuitBreaker, Scheduler, Planner/runPlan, wireGate + actionTranslator, HaltError)
- cron-parser ^5.10.1 (`/cron`; optional in bare-agent, declared here so it is always installed)
- bareguard ^0.41.0 (Gate, audit, budget, humanChannel, classifyCommand, limits.maxToolRounds — ESM, dynamic-imported from CJS)
- litectx ^0.36.0 (docs + memory store: ingest/recall/remember/forget, assemble — ESM, dynamic-imported from CJS)
- Beeper Desktop API on localhost:23373 (opt-in)
- LLM: Anthropic, OpenAI, Ollama (configurable via .env)

## Commands

```
npm install          # install deps
npm start            # node src/index.js
npm run dev          # node --watch src/index.js
npm test             # node --test test/**/*.test.js
```

## Project Layout

| Path | Purpose |
|------|---------|
| src/index.js | Entry point, starts platforms |
| src/config.js | Load ~/.multis/config.json + .env |
| src/bot/handlers.js | Message router, all command handlers |
| src/platforms/ | Platform adapters (telegram.js, beeper.js, base.js, message.js) |
| src/governance/gate.js | bareguard Gate factory — ESM dynamic-import, action translation (exec→bash, read_file→read), maps governance.json → bash/fs/content/secrets/budget/limits |
| src/governance/human-channel.js | Single `humanPrompt` for every ask/halt event — routes back to chat via `event.action._ctx.{platform, chatId, senderId}` |
| src/governance/audit.js | Append-only app-event log (50+ call sites; distinct from bareguard's `gate.jsonl`) |
| src/skills/executor.js | Shell exec, file read (no governance here — gating happens at bareguard Gate via wireGate's policy) |
| src/context/ | Thin litectx policy wrapper — doc + memory ingest, scoped recall, retention (litectx owns parse/chunk/store/rank) |
| src/llm/ | LLM providers + RAG prompt builder |
| ~/.multis/ | Runtime data: config.json, data/ (db, memory), auth/, logs/, run/ |

## Key Patterns

1. **Platform abstraction**: All platforms implement base.js, emit normalized Message objects to a shared router in handlers.js
2. **Command routing**: All platforms use `/` prefix. Beeper commands only work from personal/Note-to-self chats. Plain text routes to implicit `/ask` (RAG pipeline)
3. **Owner model**: First paired user becomes owner. Owner-only commands: exec, read, index. Check with `isOwner(userId, config)`
4. **Two-stage memory pipeline**: messages → recent.json (cap: 10) → Stage 1: LLM summarize → memory.md → Stage 2: condense to DB when >= 5 sections

## Config and Secrets

- API keys in `.env` (TELEGRAM_BOT_TOKEN, ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, LLM_PROVIDER, LLM_MODEL)
- Runtime config auto-created at ~/.multis/config.json from .multis-template/
- Pairing code auto-generated, printed on startup

## POC Status

POC 1-5 done (bot, skills, indexing, RAG, memory). POC 6 next (daemon + CLI + security + data isolation). POC 7 (multi-platform) planned.

## Constraints

- Each POC < 500 lines
- No frameworks beyond Telegraf
- Single user, no shared hosting
- Telegraf: `bot.on('text')` fires for ALL messages including commands -- filter with `text.startsWith('/')`

## Adding Features

- New command: add handler in handlers.js, add case to createMessageRouter switch, update help text
- New LLM provider: bare-agent handles providers; configure provider/model/apiKey in config.json `llm` block
- New platform: extend platforms/base.js, add to index.js startup

## Deep Reference

-> docs/00-context/knowledge-base.md (topic index with links to full docs)

<!-- MEMORY:START -->
@.claude/remember/MEMORY.md
<!-- MEMORY:END -->

<!-- AGENT_RULES:START -->
Consult when building something new or adding a feature — a standards guide, not hot
context like MEMORY.md above:
.claude/remember/AGENT_RULES.md
<!-- AGENT_RULES:END -->
