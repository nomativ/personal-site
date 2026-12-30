# skylines-mcp demo

A small city with a live agent. Its page is `/skylines`; the home page has a preview linking to it.

- `sim.ts`: the city. Pure, deterministic functions.
- `scripted.ts`: the first turn, from a real Rockdale session.
- `live.ts`: the browser side of the agent loop. Tools run here, against the sim.
- `SkylinesDemo.tsx`: map, chat, plan card, Stop.
- `SkylinesStory.tsx`: the story under the demo, empty for your own words. Pictures go in `public/skylines/`.
- `/api/agent.ts`: Vercel Function that calls Claude, with spending caps.

Preview: `pnpm dev`, then open `/skylines`. The home page shows a preview that links there. The scripted first turn works without anything set up.
The live agent needs `vercel dev` (so `/api` runs) and these environment variables:

| Variable | What |
|---|---|
| `ANTHROPIC_API_KEY` | Server only. Never put it in a `VITE_` variable. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Set by the Upstash integration on Vercel. Required in production; local dev falls back to memory. |
| `SKYLINES_DAILY_CAP_USD` | Default 5. The route stops answering for the day once spend reaches it. |
| `SKYLINES_CALLS_PER_VISITOR` | Default 80 model calls per visitor per day (a visitor turn can take a few). |
| `SKYLINES_MODEL` | Default `claude-haiku-5-5`. |

The spend counter uses list prices in `api/agent.ts`. Set a monthly limit in the Anthropic Console as a backstop.
