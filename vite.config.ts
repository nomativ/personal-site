import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** Runs api/agent.ts inside `pnpm dev`, the way Vercel runs it in production. */
function localAgent(): Plugin {
  return {
    name: 'local-agent',
    apply: 'serve',
    configureServer(server) {
      // Server-side only: these never reach the browser bundle.
      const env = loadEnv(server.config.mode, process.cwd(), ['ANTHROPIC_', 'SKYLINES_', 'UPSTASH_'])
      for (const [k, v] of Object.entries(env)) process.env[k] ??= v
      server.middlewares.use('/api/agent', async (req, res) => {
        res.setHeader('content-type', 'application/json')
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end('{"error":"method"}')
          return
        }
        try {
          const chunks: Uint8Array[] = []
          for await (const c of req) chunks.push(c as Uint8Array)
          const { POST } = await server.ssrLoadModule('/api/agent.ts') as { POST: (r: Request) => Promise<Response> }
          const answer = await POST(new Request('http://localhost/api/agent', { method: 'POST', body: Buffer.concat(chunks).toString() }))
          res.statusCode = answer.status
          res.end(await answer.text())
        } catch (err) {
          server.config.logger.error(`api/agent: ${err instanceof Error ? err.message : err}`)
          res.statusCode = 500
          res.end('{"error":"failed"}')
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    localAgent(),
  ],
})
