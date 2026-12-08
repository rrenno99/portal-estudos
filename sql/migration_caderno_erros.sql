-- =============================================
--  Migration: caderno_erros (Caderno de Erros com revisao espacada)
--
--  Cada linha e um erro que o aluno registrou (em simulado, lista de
--  questoes, prova ou aula). O erro volta para revisao em intervalos
--  crescentes: 1, 3, 7, 15 e 30 dias. Acertou a revisao -> sobe uma
--  etapa. Errou de novo -> volta para a etapa 0 (revisao no dia seguinte).
--  Passou da ultima etapa -> status 'dominado'.
-- =============================================

CREATE TABLE IF NOT EXISTS public.caderno_erros (
  id               UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id          UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  materia          TEXT NOT NULL,
  topico           TEXT,
  origem           TEXT NOT NULL DEFAULT 'questoes'
                   CHECK (origem IN ('simulado', 'questoes', 'prova', 'aula', 'outro')),
  origem_ref       TEXT,            -- ex.: "Simulado TI 01 - Q12" ou link da questao
  banca            TEXT,
  enunciado        TEXT,            -- resumo da questao ou do ponto cobrado
  resposta_marcada TEXT,
  resposta_correta TEXT,
  motivo           TEXT NOT NULL DEFAULT 'nao_sabia'
                   CHECK (motivo IN ('nao_sabia', 'confundiu', 'falta_atencao', 'faltou_tempo', 'chutou')),
  licao            TEXT,            -- a regra/licao para nao errar de novo
  etapa            SMALLINT NOT NULL DEFAULT 0 CHECK (etapa BETWEEN 0 AND 5),
  proxima_revisao  DATE NOT NULL DEFAULT (CURRENT_DATE + 1),
  revisoes         INTEGER NOT NULL DEFAULT 0,
  reincidencias    INTEGER NOT NULL DEFAULT 0,
  ultima_revisao   TIMESTAMPTZ,
  status           TEXT NOT NULL DEFAULT 'ativo'
                   CHECK (status IN ('ativo', 'dominado', 'arquivado')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_caderno_erros_user_rev
  ON public.caderno_erros (user_id, status, proxima_revisao);
CREATE INDEX IF NOT EXISTS idx_caderno_erros_user_materia
  ON public.caderno_erros (user_id, materia);

-- updated_at automatico (funcao propria, com search_path fixo)
CREATE OR REPLACE FUNCTION public.caderno_erros_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_caderno_erros_touch ON public.caderno_erros;
CREATE TRIGGER trg_caderno_erros_touch
  BEFORE UPDATE ON public.caderno_erros
  FOR EACH ROW EXECUTE FUNCTION public.caderno_erros_touch();

-- RLS: cada aluno so ve e mexe nos proprios erros
ALTER TABLE public.caderno_erros ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  CREATE POLICY "Aluno le proprios erros" ON public.caderno_erros
    FOR SELECT USING (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "Aluno cria proprios erros" ON public.caderno_erros
    FOR INSERT WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "Aluno atualiza proprios erros" ON public.caderno_erros
    FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY "Aluno apaga proprios erros" ON public.caderno_erros
    FOR DELETE USING (auth.uid() = user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Data API GRANTs (convencao do projeto; RLS continua sendo a seguranca real)
GRANT ALL ON TABLE public.caderno_erros TO postgres, anon, authenticated, service_role;
