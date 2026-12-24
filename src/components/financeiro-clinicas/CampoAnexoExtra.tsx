'use client'

// Campos de um anexo extra (16.18): arquivo, o que é e se vai para a clínica.
// Usado ao registrar o pagamento e depois, na aba Comprovantes.

import { TIPOS_ARQUIVO, type NovoAnexo } from './util'
import { INPUT, LABEL } from './ui'

export default function CampoAnexoExtra({ anexo, onMudar, opcional }: {
  anexo: NovoAnexo; onMudar: (a: NovoAnexo) => void; opcional?: boolean
}) {
  return (
    <div className="space-y-3">
      <div>
        <label className={LABEL}>{opcional ? 'Anexo extra (opcional)' : 'Foto ou PDF *'}</label>
        <input type="file" accept={TIPOS_ARQUIVO} onChange={e => onMudar({ ...anexo, arquivo: e.target.files?.[0] ?? null })}
          className="block w-full text-sm text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-gray-100 file:text-gray-700 file:text-xs file:font-semibold" />
        {opcional && !anexo.arquivo && (
          <p className="text-[11px] text-gray-500 mt-1">Ex.: o print da mensagem em que a conta foi combinada.</p>
        )}
      </div>
      {(anexo.arquivo || !opcional) && (
        <>
          <div>
            <label className={LABEL}>O que é *</label>
            <input value={anexo.descricao} onChange={e => onMudar({ ...anexo, descricao: e.target.value })} maxLength={200}
              className={INPUT} placeholder="Ex.: conversa com a conta combinada" />
          </div>
          <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={anexo.paraClinica}
              onChange={e => onMudar({ ...anexo, paraClinica: e.target.checked })} />
            <span>
              Incluir no fechamento com comprovantes da clínica
              <span className="block text-[11px] text-gray-500">
                {anexo.paraClinica
                  ? '⚠ A clínica vai ver a imagem inteira. Confira se não aparecem outras conversas.'
                  : 'Sem marcar, só a equipe da BioPet vê.'}
              </span>
            </span>
          </label>
        </>
      )}
    </div>
  )
}
