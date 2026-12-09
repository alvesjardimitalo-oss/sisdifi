// SISDIFI — Folha de pagamentos: regras do fluxo em etapas.
//
// Arquivos do RH → nº do primeiro empenho → saldo das contas → ficha, fonte e
// conta de cada empenho (descontando do saldo) → confirmar a folha → descontos
// de consignados e pensões por fonte, levados para Consignações por mês.
//
// Tudo aqui é cálculo puro (sem tela e sem banco), em centavos inteiros.

import { DESTINOS } from './minuta-pdf.js';

/** Categoria do desconto na folha → nome do destino na tela de consignações. */
export const CATEGORIA_PARA_DESTINO = {
  Caixa: DESTINOS[0], Sicoob: DESTINOS[1], Bradesco: DESTINOS[2], Pensao: DESTINOS[3]
};
const CATEGORIAS = Object.keys(CATEGORIA_PARA_DESTINO);

const texto = v => String(v ?? '').trim();
/** Fonte no padrão do orçamento: 1.500.000.0000. Aceita 1500, 15000000000 etc. */
export function normalizarFonte(f) {
  const s = texto(f);
  if (!s) return '';
  const d = s.replace(/\D/g, '');
  if (/^\d\.\d{3}\.\d{3}\.\d{4}$/.test(s)) return s;
  if (d.length === 4) return d[0] + '.' + d.slice(1) + '.000.0000';
  if (d.length === 11) return d[0] + '.' + d.slice(1, 4) + '.' + d.slice(4, 7) + '.' + d.slice(7);
  return s;
}
const mesmaFonte = (a, b) => !!a && !!b && normalizarFonte(a) === normalizarFonte(b);

/** Cria o identificador estável de uma conta cadastrada. */
export function novaContaId(contas = []) {
  let n = contas.length + 1;
  const usados = new Set(contas.map(c => c.id));
  while (usados.has('c' + n)) n++;
  return 'c' + n;
}

export function rotuloConta(c) {
  if (!c) return '';
  return [texto(c.nome), texto(c.numero)].filter(Boolean).join(' · ');
}

/**
 * Deduz o BRUTO de cada empenho do saldo da conta escolhida, na ordem dos
 * empenhos. Devolve a situação de cada conta e o saldo depois de cada empenho.
 * Saldo não informado (campo vazio) é diferente de zero: a conta fica pendente.
 */
export function saldosDasContas(contas = [], saldos = {}, empenhos = []) {
  const porId = new Map(contas.map(c => [c.id, {
    ...c, saldo: Number.isSafeInteger(saldos[c.id]) ? saldos[c.id] : null,
    utilizado: 0, empenhos: []
  }]));
  const apos = {}, semConta = [], contaInexistente = [];
  for (const e of empenhos) {
    const id = texto(e.contaId);
    if (!id) { semConta.push(e); continue; }
    const c = porId.get(id);
    if (!c) { contaInexistente.push(e); continue; }
    c.utilizado += e.bruto || 0;
    c.empenhos.push(e.empenho);
    apos[e.id] = c.saldo == null ? null : c.saldo - c.utilizado;
  }
  const lista = [...porId.values()].map(c => ({
    ...c, restante: c.saldo == null ? null : c.saldo - c.utilizado,
    insuficiente: c.saldo != null && c.saldo - c.utilizado < 0,
    semSaldo: c.saldo == null
  }));
  return {
    contas: lista, apos, semConta, contaInexistente,
    totalSaldo: lista.reduce((s, c) => s + (c.saldo || 0), 0),
    totalUtilizado: lista.reduce((s, c) => s + c.utilizado, 0),
    insuficientes: lista.filter(c => c.insuficiente),
    semSaldo: lista.filter(c => c.semSaldo && c.utilizado > 0)
  };
}

/** Avisos da conta escolhida para um empenho (não altera nada). */
/* Uma conta pode pagar mais de uma fonte: o Custeio SUS paga a 1600 e a dos
   agentes, 1604 ("1600, 1604"). */
export const fontesDaContaTexto = f => String(f || '').split(/[,;/]|\s+e\s+/).map(x => x.trim()).filter(Boolean);
export const contaTemFonte = (conta, fonte) => fontesDaContaTexto(conta?.fonte).some(f => mesmaFonte(f, fonte));

export function avisosDaConta(empenho, conta) {
  if (!empenho.contaId) return ['Escolher a conta bancária'];
  if (!conta) return ['A conta escolhida não está mais cadastrada'];
  const avisos = [];
  if (conta.fonte && empenho.fonte && !contaTemFonte(conta, empenho.fonte))
    avisos.push('A fonte do empenho (' + empenho.fonte + ') é diferente da fonte da conta (' + conta.fonte + ')');
  return avisos;
}

/** Conta sugerida para uma fonte: só quando existe exatamente uma conta com ela. */
export function contaParaFonte(contas = [], fonte) {
  const achadas = contas.filter(c => contaTemFonte(c, fonte));
  return achadas.length === 1 ? achadas[0] : null;
}

/**
 * Descontos de consignados e pensões por banco e fonte de recurso do empenho.
 * Uma linha por combinação banco + fonte completa: é a OP extraorçamentária.
 */
export function consignadosPorFonte(empenhos = []) {
  const mapa = new Map(), pendentes = [];
  for (const e of empenhos) {
    for (const cat of CATEGORIAS) {
      const valor = e.bancos?.[cat] || 0;
      if (!valor) continue;
      const destino = CATEGORIA_PARA_DESTINO[cat];
      const fonteCompleta = normalizarFonte(e.fonte);
      const item = { empenho: e.empenho, tipo: e.tipo, lotacao: e.lotacao, secretaria: e.secretaria || '',
        ficha: e.ficha || '', valor };
      if (!fonteCompleta) { pendentes.push({ ...item, destino }); continue; }
      const chave = destino + '|' + fonteCompleta;
      if (!mapa.has(chave)) mapa.set(chave, { destino, categoria: cat, fonteCompleta,
        fonte: fonteCompleta.replace(/\D/g, '').slice(0, 4), total: 0, empenhos: [] });
      const g = mapa.get(chave);
      g.total += valor;
      g.empenhos.push(item);
    }
  }
  const itens = [...mapa.values()].sort((a, b) =>
    DESTINOS.indexOf(a.destino) - DESTINOS.indexOf(b.destino)
    || a.fonteCompleta.localeCompare(b.fonteCompleta, 'pt-BR', { numeric: true }));
  const totais = Object.fromEntries(DESTINOS.map(d => [d, 0]));
  for (const g of itens) totais[g.destino] += g.total;
  for (const p of pendentes) totais[p.destino] += p.valor;
  return { itens, pendentes, totais, total: Object.values(totais).reduce((s, v) => s + v, 0) };
}

/**
 * Situação de cada etapa. `pronta` libera a próxima; `pendencias` explica o que
 * falta, em português, para a tela mostrar sem interpretar.
 */
export function etapasDaFolha({ arquivos = {}, primeiro, contas = [], saldos = {}, previsao, maternidade, alertas = [], avisosArquivos = [], conferiuFichas = false }) {
  const temFolha = Object.values(arquivos).some(a => a?.registros?.length);
  const e1 = [];
  if (!temFolha) e1.push('Envie o Resumo de Verbas da folha mensal');
  if (temFolha && !arquivos.principal) e1.push('Falta o Resumo de Verbas da folha mensal');
  if (maternidade?.avisos?.length) e1.push('Confirme as servidoras com salário-maternidade (' + maternidade.avisos.length + ' aviso(s))');
  if (alertas.length || avisosArquivos.length) e1.push('Revise os ' + (alertas.length + avisosArquivos.length) + ' aviso(s) da leitura dos PDFs');

  const e2 = [];
  if (!Number.isSafeInteger(Number(primeiro)) || Number(primeiro) < 1) e2.push('Informe o número do primeiro empenho');

  const e3 = [];
  if (!contas.length) e3.push('Cadastre ao menos uma conta bancária');
  const semSaldo = contas.filter(c => !Number.isSafeInteger(saldos[c.id]));
  if (semSaldo.length) e3.push('Informe o saldo de ' + semSaldo.map(rotuloConta).join(', '));
  const semFonte = contas.filter(c => !texto(c.fonte));
  if (semFonte.length) e3.push('Informe a fonte de ' + semFonte.map(rotuloConta).join(', '));

  const e4 = [];
  const empenhos = previsao?.empenhos || [];
  const situacao = saldosDasContas(contas, saldos, empenhos);
  const semFicha = empenhos.filter(e => !e.ficha || !e.fonte).length;
  if (semFicha) e4.push(semFicha + ' empenho(s) sem ficha ou fonte');
  if (situacao.semConta.length) e4.push(situacao.semConta.length + ' empenho(s) sem conta bancária');
  if (situacao.contaInexistente.length) e4.push(situacao.contaInexistente.length + ' empenho(s) com conta que não está cadastrada');
  const fonteDiferente = empenhos.filter(e => {
    const c = contas.find(x => x.id === e.contaId);
    return c && avisosDaConta(e, c).length;
  }).length;
  if (fonteDiferente) e4.push(fonteDiferente + ' empenho(s) com fonte diferente da conta');
  const outros = empenhos.filter(e => (e.problemas || []).some(p => !/^Informar ficha e fonte/.test(p))).length;
  if (outros) e4.push(outros + ' empenho(s) com outras pendências da folha');
  if (!conferiuFichas && empenhos.length) e4.push('Marque que conferiu fichas e fontes na LOA');

  const etapas = [
    { id: 'arquivos', titulo: 'Arquivos do RH', pendencias: e1 },
    { id: 'numero', titulo: 'Primeiro empenho', pendencias: e2 },
    { id: 'saldos', titulo: 'Saldo das contas', pendencias: e3 },
    { id: 'fichas', titulo: 'Ficha, fonte e conta', pendencias: e4 }
  ].map(x => ({ ...x, pronta: !x.pendencias.length }));
  return { etapas, situacao, podeConfirmar: temFolha && etapas.every(x => x.pronta) };
}

/** Assinatura dos valores confirmados: muda se qualquer empenho mudar. */
export function assinaturaDaFolha(empenhos = [], contas = [], saldos = {}) {
  const base = JSON.stringify([
    empenhos.map(e => [e.empenho, e.id, e.ficha, e.fonte, e.contaId, e.bruto, e.descontoAjustado, e.liquido,
      CATEGORIAS.map(k => e.bancos?.[k] || 0)]),
    contas.map(c => [c.id, c.fonte, saldos[c.id] ?? null])
  ]);
  let h = 2166136261;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

/** Pacote gravado em Consignações por mês quando a folha é confirmada. */
export function previstoParaConsignacoes(previsao, { competencia, confirmadaEm = new Date().toISOString(), assinatura = '', situacao = 'confirmada', servidores = null } = {}) {
  const c = consignadosPorFonte(previsao?.empenhos || []);
  return {
    competencia, situacao, confirmadaEm: situacao === 'confirmada' ? confirmadaEm : null, assinatura,
    primeiro: previsao?.primeiro ?? null, ultimo: previsao?.ultimo ?? null,
    itens: c.itens, pendentes: c.pendentes, totais: c.totais, total: c.total,
    ...(servidores && Object.keys(servidores).length ? { servidores } : {})
  };
}

/**
 * Empréstimos de cada servidor, por lotação, a partir da folha nominal: é o
 * que permite dizer QUAL empréstimo de QUAL servidor foi lançado no banco
 * errado. O banco de cada código vem da descrição completa do resumo de
 * verbas (a folha nominal corta a descrição); se o código não estiver no
 * resumo, usa a descrição da própria folha.
 * Devolve { '002.005.247.00004': [{ matricula, nome, codigo, descricao, destino, valor }] }.
 */
export function consignadosPorServidor(servidores = [], empenhos = [], categoriaDe = () => 'Outros') {
  const porCodigo = new Map();
  for (const e of empenhos || [])
    for (const d of e.rubricasDesconto || []) {
      const cat = categoriaDe(d);
      if (cat && !porCodigo.has(String(d.codigo))) porCodigo.set(String(d.codigo), { cat, descricao: d.descricao || '' });
    }
  const bancos = new Set(['Caixa', 'Sicoob', 'Bradesco']), saida = {};
  for (const sv of servidores || []) {
    if (!sv?.lotacao) continue;
    for (const r of sv.rubricas || []) {
      const ref = porCodigo.get(String(r.codigo));
      const cat = ref ? ref.cat : categoriaDe(r);
      if (!bancos.has(cat) || !(r.valor > 0)) continue;
      (saida[sv.lotacao] ||= []).push({ matricula: sv.matricula || '', nome: sv.nome || '', codigo: String(r.codigo),
        descricao: ref?.descricao || r.descricao || '', destino: CATEGORIA_PARA_DESTINO[cat], valor: r.valor });
    }
  }
  return saida;
}

/**
 * Diz se dois previstos trazem valores diferentes (ignora as datas), para a
 * folha lançada só regravar Consignações quando algum desconto mudar.
 */
export function previstoMudou(a, b) {
  const chave = p => p ? JSON.stringify([p.competencia, p.situacao || 'confirmada', p.assinatura || '', p.primeiro, p.ultimo, p.itens, p.pendentes, p.totais, p.servidores || null]) : '';
  return chave(a) !== chave(b);
}

/**
 * Compara o previsto pela folha com as minutas, por banco e fonte completa.
 * `minutas` é o resultado de agruparOPsPorBancoFonte(arquivos).itens.
 */
export function compararPrevistoComMinutas(previsto, minutas = []) {
  if (!previsto) return [];
  const linhas = new Map();
  const chave = (d, f) => d + '|' + normalizarFonte(f);
  for (const g of previsto.itens || [])
    linhas.set(chave(g.destino, g.fonteCompleta), { destino: g.destino, fonteCompleta: g.fonteCompleta,
      folha: g.total, minuta: 0, empenhos: g.empenhos.length, guias: 0 });
  for (const g of minutas) {
    const k = chave(g.destino, g.fonteCompleta);
    if (!linhas.has(k)) linhas.set(k, { destino: g.destino, fonteCompleta: g.fonteCompleta, folha: 0, minuta: 0, empenhos: 0, guias: 0 });
    const l = linhas.get(k);
    l.minuta += g.total; l.guias += g.guias || 0;
  }
  return [...linhas.values()].map(l => ({ ...l, diferenca: l.minuta - l.folha }))
    .sort((a, b) => DESTINOS.indexOf(a.destino) - DESTINOS.indexOf(b.destino)
      || a.fonteCompleta.localeCompare(b.fonteCompleta, 'pt-BR', { numeric: true }));
}

function dinheiro(c) {
  return (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Confere a minuta empenho a empenho contra a folha, para dizer QUAL empenho
 * foi lançado errado pela Contabilidade, e não só quanto sobra ou falta.
 *
 * Do lado da folha, cada item é o desconto de um empenho para um banco numa
 * fonte. Do lado da minuta, cada registro é uma guia/empenho com banco, fonte
 * e valor. A ordem de busca vai do vínculo mais forte ao mais fraco:
 *  1. mesmo número de empenho (minuta em layout de empenho);
 *  2. mesmo banco, fonte e valor (lançamento certo);
 *  3. mesmo banco e fonte, somando vários empenhos numa guia só;
 *  4. mesma fonte e valor em OUTRO banco → banco errado;
 *  5. mesmo banco e valor em OUTRA fonte → fonte errada;
 *  6. guia que soma descontos de bancos diferentes (até 3) → parte no banco errado;
 *  7. mesmo banco e fonte com valor diferente → valor divergente.
 * O que sobra fica como "não lançado" (folha) ou "sem empenho na folha" (minuta).
 * Nada é alterado: é indicação para conferência.
 */
export function auditarLancamentosPorEmpenho(previsto, registros = []) {
  const folha = [];
  // Pensão não tem minuta: é OP única conferida pela soma na tela da folha.
  for (const g of (previsto?.itens || []).filter(g => g.destino !== DESTINOS[3]))
    for (const e of g.empenhos || [])
      folha.push({ empenho: e.empenho, lotacao: e.lotacao, secretaria: e.secretaria || '', destino: g.destino,
        fonteCompleta: normalizarFonte(g.fonteCompleta), valor: e.valor, usado: false });
  const minuta = registros.filter(r => r && Number.isSafeInteger(r.centavos) && r.centavos > 0)
    .map(r => ({ ...r, fonteNorm: normalizarFonte(r.fonteCompleta || r.fonte), usado: false }));
  const ok = [], problemas = [];
  const doc = r => ({ tipo: r.tipo || 'Documento', numero: r.numero, destino: r.destino || 'Não classificado',
    fonteCompleta: r.fonteNorm, valor: r.centavos, arquivo: r.arquivo || '', pagina: r.pagina ?? null });
  const emp = f => ({ empenho: f.empenho, lotacao: f.lotacao, secretaria: f.secretaria, destino: f.destino, fonteCompleta: f.fonteCompleta, valor: f.valor });
  const livresF = cond => folha.filter(f => !f.usado && cond(f));
  const livresM = cond => minuta.filter(r => !r.usado && cond(r));
  const usar = (fs, rs) => { for (const x of [...fs, ...rs]) x.usado = true; };
  const numeroEmpenho = r => { const m = String(r.numero || '').match(/\/(\d+)/); return m ? Number(m[1]) : null; };

  // 0. Guia a guia. O número da guia se repete em cada banco da mesma
  //    liquidação (a 4952 aparece na Caixa, no Sicoob e no Bradesco): a guia
  //    inteira corresponde a um empenho da folha. Guia com os mesmos valores
  //    por banco está certa; guia com o MESMO total e bancos diferentes teve
  //    empréstimo lançado no banco errado, e a folha nominal diz qual.
  const BANCOS = DESTINOS.slice(0, 3);
  const empGrupos = new Map();
  for (const f of folha) {
    const k = f.empenho + '|' + f.lotacao + '|' + f.fonteCompleta;
    if (!empGrupos.has(k)) empGrupos.set(k, { empenho: f.empenho, lotacao: f.lotacao, secretaria: f.secretaria, fonteCompleta: f.fonteCompleta, itens: [] });
    empGrupos.get(k).itens.push(f);
  }
  const guiaGrupos = new Map();
  for (const r of minuta) {
    if (!r.numero || !BANCOS.includes(r.destino)) continue;
    const k = r.numero + '|' + r.fonteNorm;
    if (!guiaGrupos.has(k)) guiaGrupos.set(k, { numero: r.numero, tipo: r.tipo || 'Guia', fonteCompleta: r.fonteNorm, regs: [] });
    guiaGrupos.get(k).regs.push(r);
  }
  const porBanco = lista => Object.fromEntries(BANCOS.map(d => [d, lista.filter(x => x.destino === d).reduce((s, x) => s + (x.valor ?? x.centavos), 0)]));
  const soma = o => Object.values(o).reduce((s, v) => s + v, 0);
  const livreE = g => g.itens.every(f => !f.usado), livreG = g => g.regs.every(r => !r.usado);
  for (const g of guiaGrupos.values()) {
    const vg = porBanco(g.regs);
    const e = [...empGrupos.values()].find(e => livreE(e) && e.fonteCompleta === g.fonteCompleta && BANCOS.every(d => porBanco(e.itens)[d] === vg[d]));
    if (e) { usar(e.itens, g.regs); ok.push({ empenhos: e.itens.map(emp), documentos: g.regs.map(doc) }); }
  }
  for (const g of guiaGrupos.values()) {
    if (!livreG(g)) continue;
    const vg = porBanco(g.regs), total = soma(vg);
    const cands = [...empGrupos.values()].filter(e => livreE(e) && e.fonteCompleta === g.fonteCompleta && soma(porBanco(e.itens)) === total);
    if (!cands.length) continue;
    const dist = e => { const ve = porBanco(e.itens); return BANCOS.reduce((s, d) => s + Math.abs(ve[d] - vg[d]), 0); };
    const e = cands.sort((a, b) => dist(a) - dist(b))[0], ve = porBanco(e.itens);
    usar(e.itens, g.regs);
    const deltas = Object.fromEntries(BANCOS.map(d => [d, vg[d] - ve[d]]));
    const rubricas = previsto?.servidores?.[e.lotacao] || null;
    const causas = rubricas ? explicarTroca(rubricas, deltas) : null;
    const correcao = BANCOS.filter(d => deltas[d]).map(d => ({ destino: d, lancado: vg[d], correto: ve[d] }));
    const cab = `${g.tipo} ${g.numero} · fonte ${g.fonteCompleta} · empenho ${e.empenho} (lotação ${e.lotacao}): o total está certo (${dinheiro(total)}), mas os bancos foram trocados. ` +
      'Corrija: ' + correcao.map(c => `${c.destino} de ${dinheiro(c.lancado)} para ${dinheiro(c.correto)}`).join('; ') + '.';
    let causa = '';
    if (!rubricas) causa = ' Envie a folha individual (nominal) na Folha de pagamentos para o SISDIFI dizer qual empréstimo de qual servidor foi trocado.';
    else if (!causas?.length) causa = ' Nenhuma troca de até três empréstimos por banco explica a diferença; confira os empréstimos da lotação.';
    else if (causas.length === 1) causa = ' Causa: ' + textoCausa(causas[0]) + '.';
    else causa = ` Há ${causas.length} combinações possíveis: ` + causas.map((c, i) => `(${i + 1}) ${textoCausa(c)}`).join(' ou ') + '.';
    problemas.push({ tipo: 'troca', empenhos: e.itens.map(emp), documentos: g.regs.map(doc), valor: Math.max(...Object.values(deltas)),
      correcao, causas: causas || [], texto: cab + causa });
  }

  // 1. Número do empenho na minuta.
  for (const r of livresM(r => /empenho/i.test(r.tipo || ''))) {
    const n = numeroEmpenho(r);
    const cands = livresF(f => Number(f.empenho) === n && f.fonteCompleta === r.fonteNorm);
    const f = cands.find(f => f.destino === r.destino && f.valor === r.centavos)
      || cands.find(f => f.valor === r.centavos) || cands.find(f => f.destino === r.destino);
    if (!f) continue;
    usar([f], [r]);
    if (f.destino === r.destino && f.valor === r.centavos) ok.push({ empenhos: [emp(f)], documentos: [doc(r)] });
    else if (f.destino !== r.destino)
      problemas.push({ tipo: 'banco', empenhos: [emp(f)], documentos: [doc(r)], valor: f.valor,
        texto: `Empenho ${f.empenho}: na folha o desconto é ${f.destino}, mas foi lançado como ${r.destino || 'receita não classificada'}.` });
    else problemas.push({ tipo: 'valor', empenhos: [emp(f)], documentos: [doc(r)], valor: r.centavos - f.valor,
      texto: `Empenho ${f.empenho}: folha ${dinheiro(f.valor)}, minuta ${dinheiro(r.centavos)} (${r.destino}).` });
  }
  // 2. Banco, fonte e valor iguais.
  for (const r of livresM(() => true)) {
    const f = livresF(f => f.destino === r.destino && f.fonteCompleta === r.fonteNorm && f.valor === r.centavos)[0];
    if (f) { usar([f], [r]); ok.push({ empenhos: [emp(f)], documentos: [doc(r)] }); }
  }
  // 3. Uma guia somando vários empenhos do mesmo banco e fonte.
  for (const r of livresM(() => true)) {
    const fs = combinacaoQueSoma(livresF(f => f.destino === r.destino && f.fonteCompleta === r.fonteNorm), r.centavos);
    if (fs) { usar(fs, [r]); ok.push({ empenhos: fs.map(emp), documentos: [doc(r)] }); }
  }
  // 4. Mesma fonte e valor, outro banco.
  for (const r of livresM(() => true)) {
    const f = livresF(f => f.destino !== r.destino && f.fonteCompleta === r.fonteNorm && f.valor === r.centavos)[0];
    if (!f) continue;
    usar([f], [r]);
    problemas.push({ tipo: 'banco', empenhos: [emp(f)], documentos: [doc(r)], valor: f.valor,
      texto: `Empenho ${f.empenho} (lotação ${f.lotacao}): na folha o desconto de ${dinheiro(f.valor)} é ${f.destino}, mas foi lançado como ${r.destino || 'receita não classificada'} (${r.tipo || 'documento'} ${r.numero}).` });
  }
  // 5. Mesmo banco e valor, outra fonte.
  for (const r of livresM(() => true)) {
    const f = livresF(f => f.destino === r.destino && f.fonteCompleta !== r.fonteNorm && f.valor === r.centavos)[0];
    if (!f) continue;
    usar([f], [r]);
    problemas.push({ tipo: 'fonte', empenhos: [emp(f)], documentos: [doc(r)], valor: f.valor,
      texto: `Empenho ${f.empenho} (lotação ${f.lotacao}): ${f.destino} de ${dinheiro(f.valor)} é da fonte ${f.fonteCompleta} na folha, mas foi lançado na fonte ${r.fonteNorm} (${r.tipo || 'documento'} ${r.numero}).` });
  }
  // 6. Guia que junta descontos de bancos diferentes da mesma fonte.
  for (const r of livresM(() => true)) {
    const fs = combinacaoQueSoma(livresF(f => f.fonteCompleta === r.fonteNorm), r.centavos);
    if (!fs || fs.every(f => f.destino === r.destino)) continue;
    usar(fs, [r]);
    const errados = fs.filter(f => f.destino !== r.destino);
    problemas.push({ tipo: 'banco', empenhos: fs.map(emp), documentos: [doc(r)], valor: errados.reduce((s, f) => s + f.valor, 0),
      texto: `${r.tipo || 'Documento'} ${r.numero} (${r.destino || 'não classificado'}, ${dinheiro(r.centavos)}) junta descontos de outro banco: ` +
        errados.map(f => `empenho ${f.empenho} é ${f.destino} (${dinheiro(f.valor)})`).join('; ') + '.' });
  }
  // 7. Mesmo banco e fonte, valor diferente (pareia pelo valor mais próximo).
  for (const r of livresM(() => true)) {
    const cands = livresF(f => f.destino === r.destino && f.fonteCompleta === r.fonteNorm)
      .sort((a, b) => Math.abs(a.valor - r.centavos) - Math.abs(b.valor - r.centavos));
    const f = cands[0];
    if (!f || livresM(x => x.destino === r.destino && x.fonteNorm === r.fonteNorm).length !== 1 || cands.length !== 1) continue;
    usar([f], [r]);
    problemas.push({ tipo: 'valor', empenhos: [emp(f)], documentos: [doc(r)], valor: r.centavos - f.valor,
      texto: `Empenho ${f.empenho} (lotação ${f.lotacao}), ${f.destino} fonte ${f.fonteCompleta}: folha ${dinheiro(f.valor)}, minuta ${dinheiro(r.centavos)} (${r.tipo || 'documento'} ${r.numero}).` });
  }
  for (const f of livresF(() => true))
    problemas.push({ tipo: 'nao-lancado', empenhos: [emp(f)], documentos: [], valor: f.valor,
      texto: `Empenho ${f.empenho} (lotação ${f.lotacao}): desconto de ${dinheiro(f.valor)} para ${f.destino}, fonte ${f.fonteCompleta}, não encontrado na minuta.` });
  for (const r of livresM(() => true))
    problemas.push({ tipo: 'sem-empenho', empenhos: [], documentos: [doc(r)], valor: r.centavos,
      texto: `${r.tipo || 'Documento'} ${r.numero}: ${dinheiro(r.centavos)} em ${r.destino || 'receita não classificada'}, fonte ${r.fonteNorm}, sem desconto correspondente na folha.` });
  const ordem = ['troca', 'banco', 'fonte', 'valor', 'nao-lancado', 'sem-empenho'];
  problemas.sort((a, b) => ordem.indexOf(a.tipo) - ordem.indexOf(b.tipo));
  return { ok, problemas, conferidos: ok.reduce((s, x) => s + x.empenhos.length, 0), totalFolha: folha.length };
}

/**
 * Quais empréstimos da lotação, lançados no banco errado, explicam as
 * diferenças por banco de uma guia. `deltas` = lançado − folha, por banco.
 * Cada empréstimo lançado errado sai do banco dele e entra noutro; procura o
 * menor conjunto (até 3 empréstimos por banco) que reproduz todas as
 * diferenças. Devolve até 3 soluções, cada uma uma lista de
 * { matricula, nome, codigo, descricao, valor, de, para }.
 */
export function explicarTroca(rubricas = [], deltas = {}) {
  const bancos = Object.keys(deltas);
  if (bancos.every(d => !deltas[d])) return [];
  const itens = rubricas.filter(r => bancos.includes(r.destino)).slice(0, 40);
  const solucoes = [];
  // Cada empréstimo fica no seu banco ou vai para outro; busca por tamanho crescente.
  const busca = (inicio, restam, mov) => {
    if (solucoes.length >= 3) return;
    if (restam === 0) {
      const d = Object.fromEntries(bancos.map(b => [b, 0]));
      for (const m of mov) { d[m.para] += m.valor; d[m.de] -= m.valor; }
      if (bancos.every(b => d[b] === deltas[b])) solucoes.push(mov.map(m => ({ ...m })));
      return;
    }
    for (let i = inicio; i < itens.length; i++) {
      const r = itens[i];
      for (const para of bancos) {
        if (para === r.destino) continue;
        // Só move para banco que recebeu a mais e de banco que recebeu a menos.
        if (!(deltas[para] > 0) || !(deltas[r.destino] < 0)) continue;
        mov.push({ matricula: r.matricula, nome: r.nome, codigo: r.codigo, descricao: r.descricao, valor: r.valor, de: r.destino, para });
        busca(i + 1, restam - 1, mov);
        mov.pop();
        if (solucoes.length >= 3) return;
      }
    }
  };
  // Primeiro só empréstimos saindo do banco que ficou com menos; depois trocas nos dois sentidos.
  for (let n = 1; n <= 3 && !solucoes.length; n++) busca(0, n, []);
  if (solucoes.length) return solucoes;
  return trocaNosDoisSentidos(itens, deltas);
}

// Troca entre dois bancos com empréstimos indo nos dois sentidos (ex.: 799,14 do
// Sicoob lançado na Caixa e 125,97 da Caixa lançado no Sicoob).
function trocaNosDoisSentidos(itens, deltas) {
  const sobra = Object.keys(deltas).filter(d => deltas[d] > 0), falta = Object.keys(deltas).filter(d => deltas[d] < 0);
  if (sobra.length !== 1 || falta.length !== 1) return [];
  const X = sobra[0], Y = falta[0], alvo = deltas[X];
  const subconjuntos = lista => {
    const out = [[]];
    for (let i = 0; i < lista.length; i++) {
      out.push([lista[i]]);
      for (let j = i + 1; j < lista.length; j++) {
        out.push([lista[i], lista[j]]);
        for (let k = j + 1; k < lista.length; k++) out.push([lista[i], lista[j], lista[k]]);
      }
    }
    return out;
  };
  const somaV = l => l.reduce((s, r) => s + r.valor, 0);
  const deX = subconjuntos(itens.filter(r => r.destino === X).slice(0, 25));
  const deY = subconjuntos(itens.filter(r => r.destino === Y).slice(0, 25)).filter(l => l.length);
  const porSoma = new Map();
  for (const a of deX) { const k = somaV(a); if (!porSoma.has(k)) porSoma.set(k, []); porSoma.get(k).push(a); }
  const sol = [];
  for (const b of deY) for (const a of porSoma.get(somaV(b) - alvo) || []) sol.push([...b, ...a]);
  sol.sort((p, q) => p.length - q.length);
  return sol.slice(0, 3).map(l => l.map(r => ({ matricula: r.matricula, nome: r.nome, codigo: r.codigo, descricao: r.descricao, valor: r.valor,
    de: r.destino, para: r.destino === X ? Y : X })));
}

function textoCausa(movs) {
  return movs.map(m => `${m.descricao || 'empréstimo'} (verba ${m.codigo}) de ${dinheiro(m.valor)} de ${m.nome}` +
    (m.matricula ? ` (matr. ${m.matricula})` : '') + ` é ${m.de} na folha e foi lançado como ${m.para}`).join('; ');
}

// Até 3 itens cuja soma dá exatamente `alvo` (o menor conjunto primeiro).
function combinacaoQueSoma(itens, alvo) {
  const n = Math.min(itens.length, 60);
  for (let i = 0; i < n; i++) if (itens[i].valor === alvo) return [itens[i]];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++)
    if (itens[i].valor + itens[j].valor === alvo) return [itens[i], itens[j]];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++)
    if (itens[i].valor + itens[j].valor + itens[k].valor === alvo) return [itens[i], itens[j], itens[k]];
  return null;
}
