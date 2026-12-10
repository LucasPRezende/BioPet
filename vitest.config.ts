import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// Resolve o alias "@/..." (igual ao tsconfig) para o Vitest.
export default defineConfig({
  // O tsconfig usa "jsx": "preserve" (quem compila é o Next). Nos testes que
  // renderizam componente (.tsx) o Vite precisa transformar o JSX ele mesmo.
  oxc: {
    jsx: { runtime: 'automatic' },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Permite testar módulos marcados com 'server-only' fora do Next
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    // Os testes determinísticos e comportamentais rodam por scripts separados
    // (ver package.json). Aqui só o include geral.
    include: ['src/**/__tests__/**/*.test.ts'],
  },
})
