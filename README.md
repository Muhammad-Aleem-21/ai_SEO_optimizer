# AI SEO Optimizer

A Next.js app where an **AI agent** audits a web page (URL or pasted content) and writes SEO improvements:
titles, meta descriptions, headings, keyword suggestions and content recommendations. Users can edit,
regenerate, copy and save every suggestion. Everything is stored per user in MongoDB Atlas.

## Run it

```bash
npm install
cp .env.example .env.local     # then fill in the values
npm run dev                    # http://localhost:3000
```

`.env.local` needs: `MONGODB_URI` (Atlas), `JWT_SECRET`, and at least one of `GROQ_API_KEY` / `GEMINI_API_KEY`.
In Atlas, allow your IP under Network Access and put the database name (`ai-seo`) in the connection string.

## How the agent works (`src/agent/`)

```
user input -> agent loop -> writer -> critic -> save to MongoDB
```

1. **Agent loop** (`agent.ts`): the model replies with JSON choosing a tool (`fetch_page`, `keyword_stats`,
   `technical_check`). The app runs the tool and feeds the result back. Max 5 steps. If the model stops early
   or fails, the missing tools run automatically.
2. **Writer**: gets the measured data (keyword placement, failed checks, page excerpt) and returns validated
   JSON: weaknesses, 3 titles, 3 meta descriptions, heading outline, keyword tips, content recommendations.
3. **Critic**: plain code that checks title 30-60 chars, meta 120-160 chars, keyword present, exactly one H1.
   If a rule fails, the problems are sent back to the writer (up to 2 fixes).
4. Every step is streamed to the browser (the live **Agent activity** panel) and stored with the audit.

The **SEO score** is rule-based (`lib/seo.ts`), so it is repeatable and comparable between runs. The AI writes
the weaknesses and suggestions; it does not invent the score.

## LLM providers (`src/lib/llm.ts`)

`llmJSON(messages, zodSchema)` calls Groq first, validates the result with Zod, and falls back to Gemini on
rate limits, errors or invalid JSON. Set `PRIMARY_LLM=gemini` to flip the order. Model names are configurable
with `GROQ_MODEL` / `GEMINI_MODEL` because free-tier model lists change often.

## Project layout

```
src/
  app/            pages (landing, login, register, dashboard, audit/new, audit/[id]) + api/
  agent/          agent.ts (loop + critic), tools.ts, prompts.ts
  lib/            db.ts, auth.ts, llm.ts, seo.ts, client.ts, types.ts
  models/         User, Project, Audit (suggestions are embedded in Audit)
  components/     AuditForm, AgentTrace, SuggestionCard, ScoreChart, Navbar, AuthForm
  proxy.ts        redirects logged-out visitors (Next.js 16 name for middleware)
```

## API

| Route | Purpose |
| --- | --- |
| `POST /api/auth` | `{action: register \| login \| logout}`; `GET` returns the current user |
| `GET /api/audits` | dashboard data (audits, projects, saved suggestions) |
| `POST /api/audits` | run the agent, streams steps as NDJSON, saves the audit |
| `GET/DELETE /api/audits/:id` | read or delete an audit |
| `PATCH /api/audits/:id` | edit a suggestion's text or toggle saved |
| `POST /api/audits/:id` | `{action: "regenerate", suggestionId, instruction?}` |

## Security notes

- Passwords are hashed with bcrypt; sessions are JWTs in an httpOnly cookie. Every API route verifies the token
  and filters by `userId`.
- URL fetching blocks private/loopback/link-local addresses and re-checks every redirect (SSRF protection).
- Audits are limited to 20 per hour per user (in-memory; use Redis if you run multiple servers).
- API keys stay on the server.

## Deploying

Vercel works. Audits take 10-40 seconds, so the audit routes set `maxDuration = 60`; the Vercel Hobby plan
may cap this lower, in which case use a Node host such as Render or Railway. In Atlas, allow `0.0.0.0/0`
under Network Access (Vercel's IPs change).
