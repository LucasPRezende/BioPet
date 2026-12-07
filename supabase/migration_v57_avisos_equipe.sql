-- Migration v57: Avisos da equipe (post-its na agenda)
--
-- Recados curtos entre as administradoras, exibidos só na tela da Agenda e só
-- para quem é admin (ex.: "Dia 10 a Andreza chega mais tarde, tem médico").
-- Pode ter um dia de referência (some sozinho depois desse dia) ou ficar sem
-- data (fica até alguém tirar). Tirar é soft-delete: grava quem e quando.
--
-- Rodar nos dois bancos (dev e PRD) pelo SQL Editor do Supabase.

CREATE TABLE IF NOT EXISTS public.avisos_equipe (
  id            BIGSERIAL PRIMARY KEY,
  texto         TEXT        NOT NULL CHECK (char_length(btrim(texto)) BETWEEN 1 AND 500),
  data_aviso    DATE,
  criado_por    INTEGER     NOT NULL REFERENCES public.system_users(id),
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  removido_por  INTEGER     REFERENCES public.system_users(id),
  removido_em   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS avisos_equipe_ativos_idx
  ON public.avisos_equipe (data_aviso)
  WHERE removido_em IS NULL;

-- Mesmo padrão da v55: acesso só pelo service role do servidor.
ALTER TABLE public.avisos_equipe ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.avisos_equipe FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.avisos_equipe_id_seq FROM anon, authenticated;
