-- Tubos da Labocani conforme a coluna TUBO da tabela de preços (fev/2025).
-- "Na primeira coluna consta a cor do tubo para exames de sangue." Linhas sem cor
-- (cultura, histopatológico, citologia, perfis promocionais) ficam com a sugestão automática.
-- Requer migration_v60. Casa por laboratório + nome exato; pode rodar mais de uma vez.
BEGIN;

-- citrato: 2 exames
UPDATE lab_exames SET tubos = ARRAY['citrato']
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani')
   AND nome IN (
     'Coagulograma',
     'Fibrinogênio'
   );

-- edta: 49 exames
UPDATE lab_exames SET tubos = ARRAY['edta']
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani')
   AND nome IN (
     '4DX PLUS - Ehrlichia canis + D. Lyme + Filaria+ Anaplasma',
     'ACTH',
     'Análise de Liquido Cavitário',
     'Contagem de Plaquetas',
     'Contagem de Reticulócitos',
     'Coombs direto',
     'DOENCA DO RIM POLICISTICO EM FELINOS (PKD1) (FELINO)',
     'Dirofilaria immits',
     'FIV/FELV',
     'GLICOHEMOGLOBINA - HEMOGLOBINA GLICOSILADA',
     'Hemograma (com proteinas plasmaticas, fibrinogênio e pesquisa de hematozoários em esfregaço)',
     'Hemograma completo+ pesquisa de Hematozoários em capa leucocitária',
     'PAINEL felv PLUS (RNA E DNA)',
     'PCR Qualitativo (enviado para o Tecsa lab.) – Valor individual',
     'PCR Quantitativo (enviado para o Tecsa lab.) – Valor individual',
     'Painel aborto canino',
     'Painel aborto felino',
     'Painel anemia canina',
     'Painel anemia felina básico qualitativo',
     'Painel anemia felina básico quantitativo',
     'Painel anemia felina completo',
     'Painel babesiose canina / diferenciação de subespécies',
     'Painel check-up doenças infecciosas felino',
     'Painel check-up doenças infeciosas canino',
     'Painel fiv plus (RNA E DNA)',
     'Painel hemoparasitas canino básico I (Erlichia + Anaplasma + Babesia)',
     'Painel hemoparasitas canino básico II (Erlichia + Anaplasma + Babesia + Leishmaniose)',
     'Painel hemoparasitas canino completo',
     'Painel hipertermia atípica canino',
     'Painel hipertermia atípica felino',
     'Painel micoplasmoses felinas',
     'Painel neurológico canino básico',
     'Painel neurológico canino completo',
     'Painel neurológico felino',
     'Painel retroviroses felinos (fiv e felv)rna viral e dna proviral',
     'Painel zoonoses canino',
     'Painel zoonoses felino',
     'Pesquisa de Hematozoários em capa leucocitária',
     'Pesquisa de microfilárias (Knott modificado e tubo capilar)',
     'Teste de Compatibilidade sanguinea',
     'VIRUS DA IMUNODEFICIENCIA FELINA (FIV) - DNA PROVIRAL - REAL TIME PCR QUALITATIVO',
     'VIRUS DA IMUNODEFICIENCIA FELINA (FIV) - DNA PROVIRAL - REAL TIME PCR QUANTITATIVO',
     'VIRUS DA IMUNODEFICIENCIA FELINA (FIV) - REAL TIME PCR QUALITATIVO',
     'VIRUS DA IMUNODEFICIENCIA FELINA (FIV) - REAL TIME PCR QUANTITATIVO',
     'VIRUS DA LEUCEMIA FELINA (FELV) - DNA PROVIRAL - REAL TIME PCR QUALITATIVO',
     'VIRUS DA LEUCEMIA FELINA (FELV) - DNA PROVIRAL - REAL TIME PCR QUANTITATIVO',
     'VIRUS DA LEUCEMIA FELINA (FELV) - REAL TIME PCR QUALITATIVO',
     'VIRUS DA LEUCEMIA FELINA (FELV) - REAL TIME PCR QUANTITATIVO',
     'Volume Globular'
   );

-- fezes: 10 exames
UPDATE lab_exames SET tubos = ARRAY['fezes']
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani')
   AND nome IN (
     'COPROPARASITOLOGICO - EXAME DIRETO',
     'COPROPARASITOLOGICO -METODO FAUST',
     'Coprocultura com antibiograma',
     'Coprofuncional',
     'Exame Coprológico (Simples ou MIF) - Willis e Hofhman',
     'PESQUISA DE SANGUE OCULTO',
     'Painel diarreia canina básico',
     'Painel diarreia canina completo',
     'Painel diarreia felina completo',
     'Pesquisa de Giardia Lamblia - Teste rápido'
   );

-- fluoreto: 2 exames
UPDATE lab_exames SET tubos = ARRAY['fluoreto']
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani')
   AND nome IN (
     'Glicose',
     'Lactato'
   );

-- heparina: 1 exames
UPDATE lab_exames SET tubos = ARRAY['heparina']
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani')
   AND nome IN (
     'Hemograma de Silvestres (c/ prot. plasmáticas e pesquisa de hematoz. em esfregaço)'
   );

-- soro: 95 exames
UPDATE lab_exames SET tubos = ARRAY['soro']
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani')
   AND nome IN (
     '17-Hidroxiprogesterona',
     '17-Hidroxiprogesterona - Basal + Pos ACTH',
     'ALDOSTERONA BASAL - RIE',
     'ALT (TGP)',
     'ANTICORPO ANTI NUCLEAR (ANA)',
     'AST (TGO)',
     'Albumina',
     'Amilase',
     'Babesia canis – Sorologia IgG',
     'Babesia canis – Sorologia IgM',
     'Bilirrubina Total, Direta e Indireta',
     'Brometo de Potássio (20 dias)',
     'Brucelose canina',
     'CINOMOSE IGG + PARVOVIROSE IGG + HEPATITE INFECCIOSA CANINA IGG',
     'CINOMOSE IGM + PARVOVIROSE IGM + HEPATITE INFECCIOSA CANINA IGM',
     'Cloreto',
     'Colesterol HDL',
     'Colesterol LDL',
     'Colesterol Total',
     'Cortisol Basal e Pós estimulo com ACTH com duas dosagens: Quimio',
     'Cortisol Basal e Pós estimulo com ACTH com duas dosagens: RIE',
     'Cortisol basal (Quimioluminescência)',
     'Cortisol basal (RIE)',
     'Creatinina Sérica',
     'Creatinofosfoquinase Total (CK)',
     'Cálcio',
     'Cálcio Ionizado',
     'DIMERO - D',
     'Digoxina Sérica',
     'Ehrlichia canis – Sorologia IgG',
     'Ehrlichia canis – Sorologia IgM',
     'Eletroforese de Proteínas',
     'Erlichia canis – Teste rápido',
     'Estradiol',
     'Fenobarbital',
     'Ferro',
     'Fosfatase Alcalina',
     'Fosfatase Alcalina e Frações',
     'Frutosamina',
     'Fósforo',
     'Gama GT',
     'LDH',
     'Leishmaniose (Elisa+RIFI)*',
     'Leishmaniose (Teste rápido-imunocromatográfico)',
     'Leishmaniose Canina - Teste rápido',
     'Leishmaniose canina (Elisa+Rifi) com diluição Total',
     'Leishmaniose felina com diluição Total',
     'Leptospirose Diluição total',
     'Leptospirose Triagem',
     'Lipase',
     'Lipase Imunorreativa Canina',
     'Lipase Imunorreativa Felina',
     'Lipidograma (col total e frações, trig e lipídeos)',
     'MARCADOR SOROLOGICO PARA TUMOR DE MAMA (CEA)',
     'Magnésio',
     'Neospora caninum (sorologia)',
     'Paratormonio PTH Intacto',
     'Perfil alergenos alimentares canino',
     'Perfil alergenos alimentares felino',
     'Perfil alergenos ambientais e alimentares',
     'Perfil doença transmitida pelo carrapato : Babesia IgM+IgG+Ehrlichia IgM+IgG',
     'Peritonite Infecciosa Felina*',
     'Progesterona (mesmo dia)',
     'Proteína C Reativa',
     'Proteína/Albumina/Globulina',
     'SDMA (1 dia)',
     'SSA - SORO AMILOIDE A - FELINO',
     'Sorologia para Cinomose – Titulação IgG ou IgM (preço por cada)',
     'Sorologia para Esporotricose com titulação',
     'Sorologia para RAIVA (Viagem) – exceto Japão',
     'Sódio/Potassio',
     'T3 total (Quimioluminescência)',
     'T3 total (RIE)',
     'T4 Total Pós Levotiroxina - Quimioluminescência',
     'T4 Total Pós Levotiroxina - Radioimunensaio',
     'T4 livre (Quimioluminescência)',
     'T4 livre (RIE)',
     'T4 livre por diálise (RIE)',
     'T4 total (Quimioluminescência)',
     'T4 total (RIE)',
     'TSH canino',
     'Teste alérgico painel c/ 24 alergenos ambientais',
     'Teste de supressão c/ dexametasona (cão/gato) com 2 dosagens (Quimioluminescência)',
     'Teste de supressão c/ dexametasona (cão/gato) com 2 dosagens (RIE)',
     'Teste de supressão c/ dexametasona (cão/gato) com 3 dosagens (Quimioluminescência)',
     'Teste de supressão c/ dexametasona (cão/gato) com 3 dosagens (RIE)',
     'Testosterona',
     'Toxoplasmose felina ou canina *',
     'Triglicerídeos',
     'Tripsinogenio (TLI) – Tripsina imunorreativa canina',
     'Uréia',
     'Vitamina A',
     'Vitamina B12 (Cobalamina)',
     'Ácido Fólico',
     'Ácido Úrico'
   );

-- urina: 8 exames
UPDATE lab_exames SET tubos = ARRAY['urina']
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani')
   AND nome IN (
     'Análise de calculo urinário (Enviado para o Tecsa)',
     'Cristalografia de Cálculos Urinários',
     'EAS',
     'Gama GT Urinário',
     'Relação Cortisol : Creatinnina Urinária',
     'Relação Proteína/Creatinina urinaria',
     'TESTE PARA MUTACAO DO GENE BRAF PARA CARCINOMA DE VESICULA URINARIA E PROSTATA DE CAES',
     'Urocultura com antibiograma'
   );

-- Esperado: 167 exames com tubo.
SELECT count(*) AS com_tubo FROM lab_exames
 WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = 'Labocani') AND tubos IS NOT NULL;
COMMIT;
