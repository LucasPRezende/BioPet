import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { execFileSync } from 'child_process'

/** Senhas das contas admin já estiveram no repositório, que é público. */
describe('segredos fora do repositório', () => {
  const seed = readFileSync('scripts/seed-admins.ts', 'utf8')

  it('o seed sorteia as senhas iniciais em vez de trazê-las escritas', () => {
    expect(seed).not.toMatch(/hashPassword\(\s*['"`]/)
    expect(seed).toMatch(/randomBytes\(/)
  })

  it('as permissões locais do Claude não são versionadas', () => {
    const rastreados = execFileSync('git', ['ls-files', '.claude/settings.local.json'], { encoding: 'utf8' })
    expect(rastreados.trim()).toBe('')
    expect(readFileSync('.gitignore', 'utf8')).toContain('.claude/settings.local.json')
  })
})
