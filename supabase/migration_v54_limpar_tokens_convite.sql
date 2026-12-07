-- Migration v54: Limpeza de token_convite residual em contas que já concluíram o cadastro
--
-- Antes desta correção, POST /api/vet/cadastro e POST /api/clinica/cadastro marcavam
-- convite_aceito = TRUE sem zerar token_convite, permitindo que o link de convite inicial
-- continuasse válido indefinidamente na rota de recuperação de senha.

UPDATE veterinarios
   SET token_convite = NULL
 WHERE convite_aceito = TRUE
   AND token_convite IS NOT NULL;

UPDATE clinicas
   SET token_convite = NULL
 WHERE convite_aceito = TRUE
   AND token_convite IS NOT NULL;
