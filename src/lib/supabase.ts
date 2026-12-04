import 'server-only'
import { createClient, SupabaseClient } from '@supabase/supabase-js'

export function resolveSupabaseConfig(env: NodeJS.ProcessEnv = process.env): {
  url: string
  serviceRoleKey: string
} {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim()

  if (!url) {
    throw new Error('[supabase] NEXT_PUBLIC_SUPABASE_URL não configurada.')
  }
  if (!serviceRoleKey) {
    throw new Error(
      '[supabase] SUPABASE_SERVICE_ROLE_KEY não configurada. O cliente servidor nunca deve usar chave pública/anon.',
    )
  }

  return { url, serviceRoleKey }
}

// Lazy init: o Next.js 14 importa modules durante o build (collecting page data)
// mas process.env não está disponível nesse momento. O Proxy adia a criação do
// client para o primeiro acesso em runtime (dentro de um route handler).
let _client: SupabaseClient | null = null

function getClient(): SupabaseClient {
  if (!_client) {
    const { url, serviceRoleKey } = resolveSupabaseConfig()
    _client = createClient(url, serviceRoleKey, {
      global: {
        fetch: (reqUrl, init) => fetch(reqUrl, { ...init, cache: 'no-store' }),
      },
    })
  }
  return _client
}

export const supabase = new Proxy({} as SupabaseClient, {
  get(_, prop: string | symbol) {
    const client = getClient()
    const value = client[prop as keyof SupabaseClient]
    return typeof value === 'function' ? value.bind(client) : value
  },
})
