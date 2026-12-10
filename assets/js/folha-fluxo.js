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
/** Assinatura de uma lista de avisos: "revisei" vale só para estes avisos. */
export function assinaturaDosAvisos(avisos = []) {
  const base = [...new Set(avisos.map(String))].sort().join('\n');
  let h = 2166136261;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

/* Etapas do fechamento. Cada pendência aqui TRAVA a confirmação, então só
   entra o que de fato impede lançar a folha:
   - a folha pode ser só o 13º (dezembro) ou só a extra: a mensal não é exigida;
   - aviso de leitura é para ler, não para travar: depois de "Revisei os
     avisos" ele sai das pendências (até aparecer um aviso novo);
   - só a conta que paga algum empenho precisa de saldo e fonte: conta
     cadastrada que não entra nesta folha (a do FUNDEB no 13º do Gabinete, por
     exemplo) não segura o fechamento. */
export function etapasDaFolha({ arquivos = {}, primeiro, primeiros = {}, contas = [], saldos = {}, previsao, maternidade, alertas = [], avisosArquivos = [], conferiuFichas = false, avisosRevisados = '' }) {
  const temFolha = Object.values(arquivos).some(a => a?.registros?.length);
  const e1 = [];
  if (!temFolha) e1.push('Envie o Resumo de Verbas (folha mensal, 13º, rescisões ou extra)');
  if (maternidade?.avisos?.length) e1.push('Confirme as servidoras com salário-maternidade (' + maternidade.avisos.length + ' aviso(s))');
  const avisos = [...new Set([...alertas, ...avisosArquivos])];
  if (avisos.length && avisosRevisados !== assinaturaDosAvisos(avisos))
    e1.push('Leia os ' + avisos.length + ' aviso(s) da leitura dos PDFs e marque "Revisei os avisos"');

  const empenhos = previsao?.empenhos || [];
  const e2 = [];
  const tiposPresentes = [...new Set(empenhos.map(e => e.tipo))];
  const proprio = t => Number.isSafeInteger(Number(primeiros?.[t])) && Number(primeiros[t]) > 0;
  // Com algum grupo fixado (o 13º confirmado), os outros continuam depois dele.
  const precisaGeral = !tiposPresentes.some(proprio);
  if (precisaGeral && (!Number.isSafeInteger(Number(primeiro)) || Number(primeiro) < 1)) e2.push('Informe o número do primeiro empenho');
  const repetidos = empenhos.filter(e => (e.problemas || []).some(p => /^Número de empenho .* repetido/.test(p)));
  if (repetidos.length) e2.push(repetidos.length + ' empenho(s) com número repetido entre grupos: mude o primeiro número de um dos grupos');

  const situacao = saldosDasContas(contas, saldos, empenhos);
  const usadas = new Set(empenhos.map(e => texto(e.contaId)).filter(Boolean));
  const e3 = [];
  if (!contas.length) e3.push('Cadastre ao menos uma conta bancária');
  const semSaldo = contas.filter(c => usadas.has(c.id) && !Number.isSafeInteger(saldos[c.id]));
  if (semSaldo.length) e3.push('Informe o saldo de ' + semSaldo.map(rotuloConta).join(', '));
  const semFonte = contas.filter(c => usadas.has(c.id) && !texto(c.fonte));
  if (semFonte.length) e3.push('Informe a fonte de ' + semFonte.map(rotuloConta).join(', '));

  const e4 = [];
  const semFicha = empenhos.filter(e => !e.ficha || !e.fonte).length;
  if (semFicha) e4.push(semFicha + ' empenho(s) sem ficha ou fonte');
  if (situacao.semConta.length) e4.push(situacao.semConta.length + ' empenho(s) sem conta bancária');
  if (situacao.contaInexistente.length) e4.push(situacao.contaInexistente.length + ' empenho(s) com conta que não está cadastrada');
  const fonteDiferente = empenhos.filter(e => {
    const c = contas.find(x => x.id === e.contaId);
    return c && avisosDaConta(e, c).length;
  }).length;
  if (fonteDiferente) e4.push(fonteDiferente + ' empenho(s) com fonte diferente da conta');
  const outros = empenhos.filter(e => (e.problemas || []).some(p => !/^(Informar ficha e fonte|Informar a ficha|Escolher a fonte|Número de empenho)/.test(p))).length;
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
 * teve o desconto de banco lançado errado pela Contabilidade.
 *
 * A FONTE NÃO É CONFERIDA: o contador pode ajustar a fonte na minuta, e isso
 * não é erro. Conta o valor de cada banco em cada empenho.
 *
 * O número da guia se repete em cada banco da mesma liquidação (a 4952 está
 * na Caixa, no Sicoob e no Bradesco): a guia inteira é um empenho da folha.
 *  1. guia com os mesmos valores por banco que um empenho → certo;
 *  2. guia com o mesmo total e bancos diferentes → banco trocado, e a folha
 *     nominal diz qual empréstimo de qual servidor;
 *  3. guia com valores diferentes → casada com o empenho mais parecido (ao
 *     menos um banco igual, ou o mesmo número de empenho) → valor errado;
 *  4. sobras: empenho sem guia (não lançado) e guia sem empenho na folha.
 * Nada é alterado: é indicação para conferência.
 */
export function auditarLancamentosPorEmpenho(previsto, registros = []) {
  const BANCOS = DESTINOS.slice(0, 3);
  // Folha: um grupo por empenho, com o valor de cada banco. Pensão fica fora (não tem minuta).
  const empenhos = new Map();
  for (const g of (previsto?.itens || []).filter(g => BANCOS.includes(g.destino)))
    for (const e of g.empenhos || []) {
      const k = e.empenho + '|' + e.lotacao;
      if (!empenhos.has(k)) empenhos.set(k, { empenho: e.empenho, lotacao: e.lotacao, secretaria: e.secretaria || '',
        fonte: normalizarFonte(g.fonteCompleta), bancos: Object.fromEntries(BANCOS.map(d => [d, 0])), usado: false });
      empenhos.get(k).bancos[g.destino] += e.valor;
    }
  // Minuta: um grupo por número de guia (todas as fontes e bancos juntos).
  const guias = new Map();
  let semNumero = 0;
  for (const r of registros || []) {
    if (!r || !Number.isSafeInteger(r.centavos) || r.centavos <= 0 || !BANCOS.includes(r.destino)) continue;
    const k = r.numero || ('sem-numero-' + (++semNumero));
    if (!guias.has(k)) guias.set(k, { numero: r.numero || '', tipo: r.tipo || 'Guia', fontes: new Set(), regs: [],
      bancos: Object.fromEntries(BANCOS.map(d => [d, 0])), usado: false });
    const g = guias.get(k);
    g.bancos[r.destino] += r.centavos; g.regs.push(r); g.fontes.add(normalizarFonte(r.fonteCompleta || r.fonte));
  }
  const soma = b => BANCOS.reduce((s, d) => s + b[d], 0);
  const iguais = (a, b) => BANCOS.every(d => a[d] === b[d]);
  const dist = (a, b) => BANCOS.reduce((s, d) => s + Math.abs(a[d] - b[d]), 0);
  const numeroEmpenho = g => { const m = /empenho/i.test(g.tipo) && String(g.numero).match(/\/(\d+)/); return m ? Number(m[1]) : null; };
  const livres = () => [...empenhos.values()].filter(e => !e.usado);
  // Em empate, a fonte só desempata: nunca é motivo de erro.
  const melhor = (g, lista) => lista.sort((a, b) => dist(a.bancos, g.bancos) - dist(b.bancos, g.bancos)
    || (g.fontes.has(b.fonte) ? 1 : 0) - (g.fontes.has(a.fonte) ? 1 : 0))[0];
  const ok = [], problemas = [];
  const emp = e => ({ empenho: e.empenho, lotacao: e.lotacao, secretaria: e.secretaria, bancos: { ...e.bancos } });
  const doc = g => ({ tipo: g.tipo, numero: g.numero, bancos: { ...g.bancos }, arquivos: [...new Set(g.regs.map(r => r.arquivo).filter(Boolean))] });
  const correcao = (g, e) => BANCOS.filter(d => g.bancos[d] !== e.bancos[d]).map(d => ({ destino: d, lancado: g.bancos[d], correto: e.bancos[d] }));
  const titulo = (g, e) => `Empenho ${e.empenho} (lotação ${e.lotacao}) · ${g.tipo} ${g.numero}`;
  const textoCorrecao = c => c.map(x => `${x.destino} de ${dinheiro(x.lancado)} para ${dinheiro(x.correto)}`).join('; ');
  const fechar = (g, e) => { g.usado = true; e.usado = true; };

  // 1. Valores iguais em todos os bancos (o mesmo número de empenho primeiro).
  for (const g of guias.values()) {
    const n = numeroEmpenho(g);
    const e = livres().find(e => n !== null && Number(e.empenho) === n && iguais(e.bancos, g.bancos))
      || melhor(g, livres().filter(e => iguais(e.bancos, g.bancos)));
    if (e) { fechar(g, e); ok.push({ empenhos: [emp(e)], documentos: [doc(g)] }); }
  }
  // 2. Mesmo total, bancos diferentes: empréstimo lançado no banco errado.
  for (const g of [...guias.values()].filter(g => !g.usado)) {
    const n = numeroEmpenho(g);
    const cands = livres().filter(e => soma(e.bancos) === soma(g.bancos));
    const e = cands.find(e => n !== null && Number(e.empenho) === n) || melhor(g, cands);
    if (!e) continue;
    fechar(g, e);
    const c = correcao(g, e), deltas = Object.fromEntries(BANCOS.map(d => [d, g.bancos[d] - e.bancos[d]]));
    const rubricas = previsto?.servidores?.[e.lotacao] || null;
    const causas = rubricas ? explicarTroca(rubricas, deltas) : [];
    problemas.push({ tipo: 'troca', empenhos: [emp(e)], documentos: [doc(g)], correcao: c, causas,
      valor: Math.max(...Object.values(deltas)),
      texto: `${titulo(g, e)}: o total está certo (${dinheiro(soma(g.bancos))}), mas os bancos foram trocados. Corrija: ${textoCorrecao(c)}.` +
        (!rubricas ? ' Envie a folha individual (nominal) na Folha de pagamentos para o SISDIFI dizer qual empréstimo de qual servidor foi trocado.'
          : !causas.length ? ' Nenhuma troca de até três empréstimos por banco explica a diferença; confira os empréstimos da lotação.'
          : causas.length === 1 ? ' Causa: ' + textoCausa(causas[0]) + '.'
          : ` Há ${causas.length} combinações possíveis: ` + causas.map((x, i) => `(${i + 1}) ${textoCausa(x)}`).join(' ou ') + '.') });
  }
  // 3. Valores diferentes: casa com o empenho mais parecido (ao menos um banco igual).
  for (const g of [...guias.values()].filter(g => !g.usado)) {
    const n = numeroEmpenho(g);
    const porNumero = n === null ? null : livres().find(e => Number(e.empenho) === n);
    const cands = livres().filter(e => BANCOS.some(d => g.bancos[d] && e.bancos[d] === g.bancos[d]));
    const e = porNumero || (cands.length ? melhor(g, cands) : null);
    if (!e) continue;
    fechar(g, e);
    const c = correcao(g, e);
    const rubricas = previsto?.servidores?.[e.lotacao] || null;
    const faltas = rubricas ? explicarFalta(rubricas, c) : [];
    problemas.push({ tipo: 'valor', empenhos: [emp(e)], documentos: [doc(g)], correcao: c, causas: [], faltas,
      valor: c.reduce((s, x) => s + x.lancado - x.correto, 0),
      texto: `${titulo(g, e)}: valor de banco diferente da folha. Corrija: ${textoCorrecao(c)}.` +
        (faltas.length ? ' Não lançado: ' + faltas.map(f => textoCausa([f]).replace(/ é .* foi lançado como .*$/, '')).join('; ') + '.' : '') });
  }
  // 4. Sobras.
  for (const e of livres())
    problemas.push({ tipo: 'nao-lancado', empenhos: [emp(e)], documentos: [], valor: soma(e.bancos),
      correcao: BANCOS.filter(d => e.bancos[d]).map(d => ({ destino: d, lancado: 0, correto: e.bancos[d] })),
      texto: `Empenho ${e.empenho} (lotação ${e.lotacao}): desconto de ` +
        BANCOS.filter(d => e.bancos[d]).map(d => `${d} ${dinheiro(e.bancos[d])}`).join(', ') + ' não encontrado em nenhuma guia da minuta.' });
  for (const g of [...guias.values()].filter(g => !g.usado))
    problemas.push({ tipo: 'sem-empenho', empenhos: [], documentos: [doc(g)], valor: soma(g.bancos),
      texto: `${g.tipo} ${g.numero || '(sem número)'}: ` + BANCOS.filter(d => g.bancos[d]).map(d => `${d} ${dinheiro(g.bancos[d])}`).join(', ') +
        ' sem empenho correspondente na folha.' });
  const ordem = ['troca', 'valor', 'nao-lancado', 'sem-empenho'];
  problemas.sort((a, b) => ordem.indexOf(a.tipo) - ordem.indexOf(b.tipo));
  const conferidos = ok.length, totalFolha = empenhos.size;
  return { ok, problemas, conferidos, totalFolha };
}

/* Banco lançado a MENOS que a folha: quais empréstimos da lotação, daquele
   banco, somam exatamente o que faltou (até 3). */
function explicarFalta(rubricas, correcao) {
  const out = [];
  for (const c of correcao) {
    const falta = c.correto - c.lancado;
    if (falta <= 0) continue;
    const itens = rubricas.filter(r => r.destino === c.destino).map(r => ({ ...r }));
    const achado = combinacaoQueSoma(itens, falta);
    if (achado) out.push(...achado.map(r => ({ matricula: r.matricula, nome: r.nome, codigo: r.codigo, descricao: r.descricao, valor: r.valor, de: r.destino, para: r.destino })));
  }
  return out;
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
