# skylines-mcp demo

A small city with a live agent. Its page is `/skylines`; the home page has a preview linking to it.

- `sim.ts`: the city. Pure, deterministic functions.
- `scripted.ts`: the first turn, from a real Rockdale session.
- `live.ts`: the browser side of the agent loop. Tools run here, against the sim.
- `SkylinesDemo.tsx`: chat, plan card, Stop, and the clock (a week every 4 seconds, paused while the agent works or a plan is open).
- `City3D.tsx`: loads the 3D view on demand; falls back to the flat map without WebGL.
- `ambience.ts`, `SoundButton.tsx`: the background sound, generated with Web Audio, and its on/off button. Browsers may hold it until the first click or key.
- `scene/`: the 3D city, in Three.js. `CityScene.ts` is the view and camera, `streets.ts` roads, traffic and people, `outskirts.ts` the scenery past the map (the sim knows nothing about it), `railway.ts` Downtown's elevated trains, `nature.ts` the land and plants, `places.ts` which model stands where, `models.ts` shared parts, `lamplight.ts` where lamps shine at night, `look.ts` the wind, the fading edges, lit windows, blur and color grade. All models are made in code, so there are no asset licenses.
- Three places (`AREAS` and `createCity` in `sim.ts`): Town, Downtown and Farmland. Each has its own zone names, first turn (`scripted.ts`), city and conversation. The Downtown and Farmland first asks are placeholders.
- `SkylinesStory.tsx`: the story under the demo, empty for your own words. Pictures go in `public/skylines/`.
- `/api/agent.ts`: Vercel Function that calls Claude, with spending caps.

Preview: `pnpm dev`, then open `/skylines`. The home page shows a preview that links there. The scripted first turn works without anything set up.
The live agent runs under `pnpm dev` too (see `localAgent` in `vite.config.ts`). It needs these variables, in `.env.local` for local work (git ignores it) and in the Vercel project settings once deployed:

| Variable | What |
|---|---|
| `ANTHROPIC_API_KEY` | Server only. Never put it in a `VITE_` variable. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Set by the Upstash integration on Vercel. `KV_REST_API_URL` and `KV_REST_API_TOKEN` work too. Required on every deployment, previews included; local dev falls back to memory. |
| `SKYLINES_DAILY_CAP_USD` | Default 5. The route stops answering for the day once spend reaches it. |
| `SKYLINES_CALLS_PER_VISITOR` | Default 80 model calls per visitor per day (a visitor turn can take a few). |
| `SKYLINES_MODEL` | Default `claude-haiku-5-5`. Must have a price in `api/agent.ts`, or the route stays off. |

The spend counter uses list prices in `api/agent.ts`. Set a monthly limit in the Anthropic Console as a backstop.

Tests: `pnpm test` covers the spending caps, what the route accepts, and the plan rules. They never call the real API. Keep them out of `api/`, where Vercel would publish them as endpoints.
