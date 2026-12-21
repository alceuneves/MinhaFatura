CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, login TEXT NOT NULL UNIQUE, senha_hash TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS pessoas (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, identificacao TEXT, ativo INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS bancos (id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS cartoes (id INTEGER PRIMARY KEY, banco_id INTEGER REFERENCES bancos(id), nome TEXT NOT NULL, final TEXT NOT NULL, titular_id INTEGER REFERENCES pessoas(id), ativo INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS cartao_pessoas (cartao_id INTEGER NOT NULL REFERENCES cartoes(id), pessoa_id INTEGER NOT NULL REFERENCES pessoas(id), PRIMARY KEY(cartao_id,pessoa_id));
CREATE TABLE IF NOT EXISTS faturas (id INTEGER PRIMARY KEY, banco_id INTEGER REFERENCES bancos(id), periodo TEXT, vencimento TEXT, total_centavos INTEGER, status TEXT NOT NULL DEFAULT 'rascunho', pendencia TEXT, criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS fatura_arquivos (id INTEGER PRIMARY KEY, fatura_id INTEGER NOT NULL REFERENCES faturas(id), nome TEXT NOT NULL, caminho TEXT NOT NULL, hash TEXT NOT NULL, criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS lancamentos (id INTEGER PRIMARY KEY, fatura_id INTEGER NOT NULL REFERENCES faturas(id), data TEXT, estabelecimento TEXT NOT NULL, parcela TEXT, valor_centavos INTEGER NOT NULL, cartao_id INTEGER REFERENCES cartoes(id), tipo TEXT NOT NULL DEFAULT 'compra', pagina INTEGER, texto_origem TEXT, excluido INTEGER NOT NULL DEFAULT 0, origem TEXT NOT NULL DEFAULT 'pdf');
CREATE TABLE IF NOT EXISTS distribuicoes (lancamento_id INTEGER NOT NULL REFERENCES lancamentos(id), pessoa_id INTEGER NOT NULL REFERENCES pessoas(id), valor_centavos INTEGER NOT NULL, PRIMARY KEY(lancamento_id,pessoa_id));
CREATE TABLE IF NOT EXISTS sugestoes_distribuicao (id INTEGER PRIMARY KEY, lancamento_id INTEGER REFERENCES lancamentos(id), regra_id INTEGER, status TEXT NOT NULL DEFAULT 'pendente', criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS regras_distribuicao (id INTEGER PRIMARY KEY, estabelecimento_normalizado TEXT NOT NULL, cartao_id INTEGER REFERENCES cartoes(id), modalidade TEXT, confianca TEXT, confirmacoes INTEGER DEFAULT 0, ativo INTEGER DEFAULT 1, criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS historico_regras (id INTEGER PRIMARY KEY, regra_id INTEGER REFERENCES regras_distribuicao(id), fatura_id INTEGER REFERENCES faturas(id), acao TEXT, detalhes TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS historico_alteracoes (id INTEGER PRIMARY KEY, fatura_id INTEGER REFERENCES faturas(id), lancamento_id INTEGER REFERENCES lancamentos(id), usuario_id INTEGER REFERENCES usuarios(id), acao TEXT NOT NULL, antes TEXT, depois TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS historico_fechamento (id INTEGER PRIMARY KEY, fatura_id INTEGER REFERENCES faturas(id), usuario_id INTEGER REFERENCES usuarios(id), acao TEXT NOT NULL, justificativa TEXT, totais TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS categorias (id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS configuracoes (chave TEXT PRIMARY KEY, valor TEXT);
CREATE INDEX IF NOT EXISTS idx_lancamentos_fatura ON lancamentos(fatura_id);
CREATE INDEX IF NOT EXISTS idx_faturas_periodo ON faturas(periodo,status);

CREATE TABLE IF NOT EXISTS conferencia_fatura (
  fatura_id INTEGER PRIMARY KEY REFERENCES faturas(id),
  periodo_liquido INTEGER NOT NULL,
  compras INTEGER,
  a_pagar INTEGER,
  saldo_anterior INTEGER,
  pagamentos_anteriores INTEGER,
  ajustes_externos INTEGER,
  justificativa_ajustes TEXT,
  revisao_pdf TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS padroes_distribuicao (
  regra_id INTEGER PRIMARY KEY REFERENCES regras_distribuicao(id),
  banco_id INTEGER REFERENCES bancos(id),
  tipo TEXT NOT NULL,
  nome_original TEXT NOT NULL,
  proporcoes TEXT NOT NULL,
  chave_aprendida TEXT UNIQUE,
  origem TEXT NOT NULL CHECK(origem IN ('aprendida', 'permanente')),
  excluida INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fontes_distribuicao (
  fechamento_id INTEGER NOT NULL REFERENCES historico_fechamento(id),
  lancamento_id INTEGER NOT NULL REFERENCES lancamentos(id),
  regra_id INTEGER NOT NULL REFERENCES padroes_distribuicao(regra_id),
  valores TEXT NOT NULL,
  PRIMARY KEY (fechamento_id, lancamento_id)
);
CREATE INDEX IF NOT EXISTS idx_fontes_regra ON fontes_distribuicao(regra_id);
CREATE INDEX IF NOT EXISTS idx_fechamento_fatura ON historico_fechamento(fatura_id,id);
CREATE TABLE IF NOT EXISTS decisoes_sugestao (
  sugestao_id INTEGER PRIMARY KEY REFERENCES sugestoes_distribuicao(id),
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  contexto TEXT NOT NULL,
  detalhes TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sugestao_lancamento ON sugestoes_distribuicao(lancamento_id,regra_id,id);

CREATE TABLE IF NOT EXISTS empresas (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  chave TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS empresas_descricoes (
  chave TEXT PRIMARY KEY,
  descricao TEXT NOT NULL,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id)
);
CREATE TABLE IF NOT EXISTS empresas_descricoes_desvinculadas (
  chave TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS autorizacoes_parcelas (
  lancamento_id INTEGER PRIMARY KEY REFERENCES lancamentos(id),
  assinatura TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS empresa_categorias (
  empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
  categoria_id INTEGER NOT NULL REFERENCES categorias(id)
);
INSERT OR IGNORE INTO categorias (nome) VALUES ('Alimentação'), ('Mercado'), ('Combustível'), ('Lazer');

CREATE TABLE IF NOT EXISTS fatura_dados_pdf (
  fatura_id INTEGER PRIMARY KEY REFERENCES faturas(id),
  metadados TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS fatura_nomes (
  fatura_id INTEGER PRIMARY KEY REFERENCES faturas(id) ON DELETE CASCADE,
  nome TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lancamento_dados_pdf (
  lancamento_id INTEGER PRIMARY KEY REFERENCES lancamentos(id),
  cartao_final TEXT NOT NULL
);
