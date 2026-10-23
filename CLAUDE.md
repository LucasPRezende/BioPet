## Testes automatizados (obrigatório)

Toda feature nova e toda correção de bug **precisa vir com testes automatizados** no mesmo commit. Não é opcional.

- **O que testar:** a regra de negócio, não a tela. Preço, status, permissões, prazos, comissões, estoque, travas do agente. Bug corrigido ganha um teste que falharia antes da correção.
- **Onde:** `src/lib/__tests__/` (regras do sistema e rotas) e `src/lib/agente/__tests__/unit/` (agente). Arquivo `nome.test.ts`.
- **Banco:** não use o banco de verdade nos testes unitários. Use o banco falso de `src/lib/__tests__/fake-supabase.ts` (`vi.mock('@/lib/supabase', async () => (await import('./fake-supabase')).modulo)`). Lógica nova que dá para separar do banco vai numa função pura e testável.
- **Rodar:** `npm test` precisa passar antes de commitar. O comportamento da IA com o modelo de verdade é `npm run test:agent` (custa chamada de API; rodar quando mexer no prompt ou nas tools).
- **Regras de negócio:** `docs/REGRAS_DE_NEGOCIO.md` lista as regras numeradas. Feature nova que cria ou muda regra atualiza esse documento e marca a regra como testada.

<!-- VERCEL BEST PRACTICES START -->
## Best practices for developing on Vercel

These defaults are optimized for AI coding agents (and humans) working on apps that deploy to Vercel.

- Treat Vercel Functions as stateless + ephemeral (no durable RAM/FS, no background daemons), use Blob or marketplace integrations for preserving state
- Edge Functions (standalone) are deprecated; prefer Vercel Functions
- Don't start new projects on Vercel KV/Postgres (both discontinued); use Marketplace Redis/Postgres instead
- Store secrets in Vercel Env Variables; not in git or `NEXT_PUBLIC_*`
- Provision Marketplace native integrations with `vercel integration add` (CI/agent-friendly)
- Sync env + project settings with `vercel env pull` / `vercel pull` when you need local/offline parity
- Use `waitUntil` for post-response work; avoid the deprecated Function `context` parameter
- Set Function regions near your primary data source; avoid cross-region DB/service roundtrips
- Tune Fluid Compute knobs (e.g., `maxDuration`, memory/CPU) for long I/O-heavy calls (LLMs, APIs)
- Use Runtime Cache for fast **regional** caching + tag invalidation (don't treat it as global KV)
- Use Cron Jobs for schedules; cron runs in UTC and triggers your production URL via HTTP GET
- Use Vercel Blob for uploads/media; Use Edge Config for small, globally-read config
- If Enable Deployment Protection is enabled, use a bypass secret to directly access them
- Add OpenTelemetry via `@vercel/otel` on Node; don't expect OTEL support on the Edge runtime
- Enable Web Analytics + Speed Insights early
- Use AI Gateway for model routing, set AI_GATEWAY_API_KEY, using a model string (e.g. 'anthropic/claude-sonnet-4.6'), Gateway is already default in AI SDK
  needed. Always curl https://ai-gateway.vercel.sh/v1/models first; never trust model IDs from memory
- For durable agent loops or untrusted code: use Workflow (pause/resume/state) + Sandbox; use Vercel MCP for secure infra access
<!-- VERCEL BEST PRACTICES END -->
