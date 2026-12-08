"""
Gera supabase/seed_labs_v58.sql (catálogo dos Labs Parceiros sem frete) a partir
das tabelas de preço em PDF da Labocani e da Hormonalle.

Uso (rodar com -I, os PDFs vêm de fora):
  python -I scripts/gerar-seed-labs-v58.py <labocani.pdf|txt> <hormonalle.pdf|txt> [saida.sql]

Aceita o PDF original (extrai com pypdf, modo layout) ou o .txt já extraído
nesse mesmo modo. Sem 3º argumento grava em supabase/seed_labs_v58.sql.

O que o parser faz:
- Labocani (tabela fev/2025): uma linha por exame com "R$ x,xx" no fim; nomes
  que quebram de linha continuam na(s) linha(s) seguinte(s) sem preço;
  "Mat. enviado: ..." vira o material do item anterior; o PDF duplica alguns
  textos ("ALT (TGP)ALT (TGP)", "R$ 11,00 R$ 11,00") — fica um só.
- Hormonalle: colunas Valor e Prazo (dias úteis); o nome quebrado em 2 linhas
  tem o valor na ÚLTIMA linha; cabeçalhos de seção também podem quebrar.
- "Sob Consulta" / "a Consultar" → sob_consulta = true e custo NULL.
"""

import os
import re
import sys

# ── Leitura ───────────────────────────────────────────────────────────────────

def ler_texto(caminho):
    if caminho.lower().endswith('.pdf'):
        import pypdf
        r = pypdf.PdfReader(caminho)
        partes = []
        for i, p in enumerate(r.pages):
            partes.append(f'\n===== PAGE {i + 1} =====\n')
            partes.append(p.extract_text(extraction_mode='layout') or '')
        return ''.join(partes)
    with open(caminho, encoding='utf-8') as f:
        return f.read()


def espacos(s):
    return re.sub(r'\s+', ' ', s).strip()


def sem_espaco(s):
    return re.sub(r'\s+', '', s)


def desduplicar(s):
    """'X X', 'XX' ou 'X Xsem-espaços' (artefato do PDF) → 'X'."""
    s = espacos(s)
    alvo = sem_espaco(s)
    if len(alvo) % 2 == 0:
        metade = alvo[: len(alvo) // 2]
        if metade == alvo[len(alvo) // 2:]:
            # corta o texto original no ponto em que a primeira cópia termina
            vistos = 0
            for i, ch in enumerate(s):
                if not ch.isspace():
                    vistos += 1
                if vistos == len(metade):
                    return s[: i + 1].strip()
    return s


def dinheiro(txt):
    """'R$ 1.190,00' → 1190.0"""
    m = re.search(r'([\d.]+,\d{2})', txt)
    return float(m.group(1).replace('.', '').replace(',', '.'))


# ── Labocani ──────────────────────────────────────────────────────────────────

LABOCANI_CATEGORIAS = {
    'HEMATOLOGIA', 'BIOQUÍMICAS', 'URIANÁLISE', 'SOROLOGIAS', 'HORMÔNIOS',
    'PARASITOLOGIA', 'MICROBIOLOGIA', 'ANATOMIA PATOLÓGICA',
    'BIOLOGIA MOLECULAR/PCR', 'DIVERSOS', 'Perfis Promocionais',
}

RE_PRECO_LBC = re.compile(r'^(.*?)\s+((?:R\$\s*[\d.]+,\d{2}\s*)+|a Consultar)\s*$')


def parse_labocani(texto):
    exames, avisos = [], []
    categoria = None
    atual = None          # último exame (recebe continuação de nome / material)
    for bruta in texto.splitlines():
        linha = bruta.strip()
        if not linha or linha.startswith('====='):
            continue
        if linha.startswith('Naprimeira coluna') or linha.startswith('Na primeira coluna'):
            break  # fim da tabela: notas e responsável técnico
        if 'CNPJ' in linha or 'www.labocani' in linha or 'Tels.:' in linha \
                or linha.startswith('Labocani -') or linha.startswith('Estrada do Areal') \
                or linha.startswith('TABELA DE PREÇOS'):
            continue

        # Cabeçalho de seção: "... CATEGORIA ... PREÇOS" ou "Perfis Promocionais"
        cab = linha
        if cab.endswith('PREÇOS'):
            cab = re.sub(r'(\s*PREÇOS)+$', '', cab)
            cab = re.sub(r'^TUBO\s+', '', cab)
            cab = re.sub(r'\(.*?\)', '', cab)              # "(Enviado para o Tecsa Laboratório)"
            cab = desduplicar(cab)
            if cab in LABOCANI_CATEGORIAS:
                categoria, atual = cab, None
                continue
            avisos.append(f'Labocani: cabeçalho não reconhecido: {linha!r}')
            continue
        if espacos(linha) in LABOCANI_CATEGORIAS:
            categoria, atual = espacos(linha), None
            continue

        m = RE_PRECO_LBC.match(linha)
        if m:
            nome = desduplicar(m.group(1))
            valor = m.group(2)
            sob = 'Consultar' in valor
            ex = {
                'nome': nome, 'categoria': categoria, 'material': None,
                'prazo': None, 'custo': None if sob else dinheiro(valor), 'sob_consulta': sob,
            }
            exames.append(ex)
            atual = ex
            continue

        # Linha sem preço: material ou continuação do nome do item anterior
        if atual is None:
            avisos.append(f'Labocani: linha ignorada (sem item anterior): {linha!r}')
            continue
        mm = re.match(r'^Mat\.\s*enviado:\s*(.*?)\.?$', linha)
        if mm:
            atual['material'] = mm.group(1).strip()
            continue
        atual['nome'] = espacos(atual['nome'] + ' ' + desduplicar(linha))

    # Ajustes pontuais
    for ex in exames:
        m = re.match(r'^(.*?)\s*\(Material enviado:\s*(.*?)\)$', ex['nome'])
        if m:  # "ACTH (Material enviado: tubo com edta)"
            ex['nome'], ex['material'] = m.group(1).strip(), m.group(2).strip()
        ex['nome'] = re.sub(r'\(\s+', '(', ex['nome'])
        ex['nome'] = re.sub(r'\s+\)', ')', ex['nome'])
    return exames, avisos


# ── Hormonalle ────────────────────────────────────────────────────────────────

RE_VALOR_HML = re.compile(
    r'^(.*?)\s+(R\$\s*[\d.]+,\d{2}|Sob Consulta)\s+(\d+|Sob Consulta)\s*$')

# Artefatos de extração do PDF (letra separada do resto da palavra)
CORRECOES_HML = {
    'L ACTATO': 'LACTATO',
    'A .L .T (T.G.P)': 'A.L.T (T.G.P)',
}

HML_CATEGORIA_EQUINOS = 'EXAMES PARA EQUINOS'


def juntar_quebra(a, b):
    """Junta nome quebrado: 'MONITORA-' + 'MENTO' → 'MONITORAMENTO';
    'PÓS-' + '-PRANDIAL)' → 'PÓS-PRANDIAL)'."""
    a, b = espacos(a), espacos(b)
    if a.endswith('-') and b.startswith('-'):
        return a + b[1:]
    if re.search(r'[A-ZÀ-Ú]-$', a) and re.match(r'^[A-ZÀ-Ú]', b) and not b.startswith('LC'):
        return a[:-1] + b
    return a + ' ' + b


def parse_hormonalle(texto):
    exames, avisos = [], []
    categoria = None
    pendente = ''
    for bruta in texto.splitlines():
        linha = bruta.strip()
        if linha.startswith('====='):
            pendente = ''
            continue
        if not linha:
            continue
        if linha.startswith('•') or linha.startswith('**'):
            break  # notas de rodapé: acabou a tabela

        if 'Valor' in linha and re.search(r'P\s*r\s*a\s*z\s*o', linha):
            cab = re.split(r'\s{2,}Valor', linha)[0]
            cab = espacos((pendente + ' ' + cab) if pendente else cab)
            pendente = ''
            categoria = 'Equinos' if cab == HML_CATEGORIA_EQUINOS else cab
            continue

        if categoria is None:
            continue  # capa ("TABELA HORMONALLE")

        m = RE_VALOR_HML.match(espacos(linha))
        if m:
            nome = juntar_quebra(pendente, m.group(1)) if pendente else espacos(m.group(1))
            pendente = ''
            nome = CORRECOES_HML.get(nome, nome)
            nome = re.sub(r'\(\s+', '(', nome)
            nome = re.sub(r'\s+\)', ')', nome)
            valor, prazo = m.group(2), m.group(3)
            sob = valor == 'Sob Consulta'
            exames.append({
                'nome': nome, 'categoria': categoria, 'material': None,
                'prazo': None if prazo == 'Sob Consulta' else int(prazo),
                'custo': None if sob else dinheiro(valor), 'sob_consulta': sob,
            })
            continue

        pendente = juntar_quebra(pendente, linha) if pendente else espacos(linha)

    if pendente:
        avisos.append(f'Hormonalle: texto sem valor no fim da tabela: {pendente!r}')
    return exames, avisos


# ── SQL ───────────────────────────────────────────────────────────────────────

def q(s):
    return 'NULL' if s is None else "'" + s.replace("'", "''") + "'"


def bloco_sql(lab, exames):
    linhas = []
    for e in exames:
        custo = 'NULL::numeric' if e['custo'] is None else f"{e['custo']:.2f}"
        prazo = 'NULL::int' if e['prazo'] is None else str(e['prazo'])
        linhas.append(
            f"  ({q(e['nome'])}, {q(e['categoria'])}, {q(e['material'])}::text, "
            f"{prazo}, {custo}, {'TRUE' if e['sob_consulta'] else 'FALSE'})")
    return (
        f"-- {lab}: {len(exames)} exames\n"
        "INSERT INTO lab_exames (laboratorio_id, nome, categoria, material, prazo_dias_uteis, custo, sob_consulta)\n"
        "SELECT l.id, v.nome, v.categoria, v.material, v.prazo::int, v.custo::numeric, v.sob_consulta\n"
        "FROM (VALUES\n" + ',\n'.join(linhas) + "\n"
        ") AS v(nome, categoria, material, prazo, custo, sob_consulta)\n"
        f"JOIN lab_laboratorios l ON l.nome = {q(lab)}\n"
        "WHERE NOT EXISTS (\n"
        "  SELECT 1 FROM lab_exames e\n"
        "  WHERE e.laboratorio_id = l.id\n"
        "    AND COALESCE(e.categoria, '') = COALESCE(v.categoria, '')\n"
        "    AND e.nome = v.nome\n"
        ");\n"
        "\n"
        f"-- {lab}: desativa (não apaga) o que não está na tabela nova — catálogo antigo do DEV\n"
        "UPDATE lab_exames SET ativo = FALSE, atualizado_em = NOW()\n"
        f"WHERE laboratorio_id = (SELECT id FROM lab_laboratorios WHERE nome = {q(lab)})\n"
        "  AND ativo\n"
        "  AND (COALESCE(categoria, ''), nome) NOT IN (VALUES\n"
        + ',\n'.join(f"    ({q(e['categoria'] or '')}, {q(e['nome'])})" for e in exames) + "\n"
        "  );\n"
    )


CABECALHO = """-- Seed do catálogo dos Labs Parceiros sem frete (migration v58)
--
-- GERADO por scripts/gerar-seed-labs-v58.py — não editar à mão; rode o script de novo.
--
-- Origem (custo = o que a BioPet paga ao lab):
--   Labocani   → "Tabela de Preços Labocani - Rota 4" (TABELA DE PREÇOS - FEVEREIRO DE 2025).
--                Sem prazo na tabela. Itens "a Consultar" entram com sob_consulta = TRUE.
--   Hormonalle → "Tabela Hormonalle" (colunas Valor e Prazo em dias úteis; tabela sem data
--                impressa, recebida em dez/2026). "Sob Consulta" → sob_consulta = TRUE.
--
-- Preço de venda NÃO vem daqui: preco_cliente/preco_parceiro ficam NULL e o sistema
-- calcula custo + margem do lab (ajuste à mão na tela /admin/labs).
--
-- Idempotente: só insere o que ainda não existe (laboratorio_id + categoria + nome,
-- via WHERE NOT EXISTS — não há índice único no catálogo); rodar de novo não duplica
-- nem sobrescreve custo/preço já ajustado.
--
-- Depois de inserir, DESATIVA (ativo = FALSE; nunca apaga — pode haver pedido antigo
-- apontando) os exames da Labocani e da Hormonalle que NÃO estão nas tabelas novas.
-- Serve para o DEV, que tem o catálogo antigo da Hormonalle (branch
-- feature/labs-parceiros, categorias como 'Hormônios'); em PRD não afeta nada.
-- ATENÇÃO: exame criado à mão na tela (/admin/labs -> Novo exame) também é
-- desativado se este seed rodar de novo depois. Outros labs (ex.: Tecsa no DEV)
-- não são tocados. Preços antigos já preenchidos (preco_cliente/preco_parceiro)
-- não são mexidos: no modelo novo contam como "ajustado à mão".
--
-- Rodar DEPOIS da migration_v58.sql (precisa dos labs cadastrados).

BEGIN;

"""


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    saida = sys.argv[3] if len(sys.argv) > 3 else os.path.join(raiz, 'supabase', 'seed_labs_v58.sql')

    lbc, av1 = parse_labocani(ler_texto(sys.argv[1]))
    hml, av2 = parse_hormonalle(ler_texto(sys.argv[2]))

    # O índice único é (lab, categoria, nome): repetido no mesmo INSERT quebraria.
    def sem_duplicados(nome_lab, lista):
        vistos, saida_lista = set(), []
        for e in lista:
            chave = (e['categoria'] or '', e['nome'])
            if chave in vistos:
                av1.append(f'{nome_lab}: duplicado na mesma categoria (fica o 1º): {chave}')
                continue
            vistos.add(chave)
            saida_lista.append(e)
        return saida_lista
    lbc = sem_duplicados('Labocani', lbc)
    hml = sem_duplicados('Hormonalle', hml)

    sql = CABECALHO + bloco_sql('Labocani', lbc) + '\n' + bloco_sql('Hormonalle', hml) + '\nCOMMIT;\n'
    with open(saida, 'w', encoding='utf-8', newline='\n') as f:
        f.write(sql)

    for nome_lab, lista in (('Labocani', lbc), ('Hormonalle', hml)):
        print(f'{nome_lab}: {len(lista)} exames')
        cont = {}
        for e in lista:
            cont[e['categoria']] = cont.get(e['categoria'], 0) + 1
        for c, n in cont.items():
            print(f'  {n:4d}  {c}')
        print(f"  sob consulta: {sum(1 for e in lista if e['sob_consulta'])}")
    for a in av1 + av2:
        print('AVISO:', a)
    print('Gravado em', saida)


if __name__ == '__main__':
    main()
