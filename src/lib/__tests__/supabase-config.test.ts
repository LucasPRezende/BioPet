import { describe, it, expect } from 'vitest'
import { resolveSupabaseConfig } from '@/lib/supabase'

describe('resolveSupabaseConfig — fail-fast no cliente servidor', () => {
  it('falha quando NEXT_PUBLIC_SUPABASE_URL está ausente', () => {
    expect(() =>
      resolveSupabaseConfig({
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      } as unknown as NodeJS.ProcessEnv),
    ).toThrow(/NEXT_PUBLIC_SUPABASE_URL/)
  })

  it('falha quando SUPABASE_SERVICE_ROLE_KEY está ausente mesmo se anon/publishable existir', () => {
    expect(() =>
      resolveSupabaseConfig({
        NEXT_PUBLIC_SUPABASE_URL: 'https://exemplo.supabase.co',
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY: 'sb_publishable_fake',
      } as unknown as NodeJS.ProcessEnv),
    ).toThrow(/SUPABASE_SERVICE_ROLE_KEY/)
  })

  it('retorna URL e serviceRoleKey limpas quando ambas estão configuradas', () => {
    const cfg = resolveSupabaseConfig({
      NEXT_PUBLIC_SUPABASE_URL: '  https://exemplo.supabase.co  ',
      SUPABASE_SERVICE_ROLE_KEY: '  service-role-secret  ',
    } as unknown as NodeJS.ProcessEnv)

    expect(cfg).toEqual({
      url: 'https://exemplo.supabase.co',
      serviceRoleKey: 'service-role-secret',
    })
  })
})
