// 13º salário de dezembro (parcela final) e o fechamento da folha.
//
// O servidor recebe 50% do 13º adiantado no mês do aniversário (verba 150, sem
// desconto) e o restante em dezembro, num cálculo próprio (TIPO CÁLCULO 05):
// 151 = 13º inteiro, 850 = devolução negativa do adiantamento já pago, e então
// INSS (206), IR (215) e pensão do 13º (238). O "VALOR BRUTO DO EMPENHO" do RH
// já vem sem o adiantamento. Estrutura conferida no resumo de dezembro/2026
// (63 lotações); os valores abaixo são fictícios.
import assert from 'node:assert/strict';
import { analisarResumoVerbas, descontarFolhasProprias, prepararEmpenhos, parcelaDoDecimo, ehDecimoFinal } from '../assets/js/folha-empenhos.js';
import { etapasDaFolha, assinaturaDosAvisos } from '../assets/js/folha-fluxo.js';
import { modeloDoEmpenho } from '../assets/js/folha-transcrever.js';

let ok = 0; const falhas = [];
const t = (nome, fn) => { try { fn(); ok++; } catch (e) { falhas.push(nome + ': ' + e.message); } };

function bloco({ tipo = '05-DÉCIMO TERCEIRO SALÁRIO', lotacao, vinculo = 'PESSOAL EFETIVO', fixa, outras = [], descontos = [], rodape }) {
  const l = ['MUNICÍPIO: FREI INOCENCIO RESUMO DE VERBAS FOLHA: 1', 'TIPO CÁLCULO: ' + tipo,
    'ENTIDADE: PREFEITURA MUNICIPAL REFERENCIA: DEZEMBRO/2026', 'VERBA DESCRIÇÃO VALOR',
    'LOTAÇÃO...: ' + lotacao, 'PREF. MUNIC. DE FREI INOCENCIO', 'SECRETARIA MUNIC. DE OBRAS PUBLICAS', 'MANUT. VIAS', vinculo,
    'CLASSIFICAÇÃO CONTÁBIL: 0 - FIXA', ...fixa, 'TOTAL DA CLASSIFICAÇÃO: 0,00'];
  if (outras.length) l.push('CLASSIFICAÇÃO CONTÁBIL: 2 - OUTRAS', ...outras, 'TOTAL DA CLASSIFICAÇÃO: 0,00');
  if (descontos.length) l.push('CLASSIFICAÇÃO CONTÁBIL: 2 - OUTRAS', ...descontos, 'TOTAL DA CLASSIFICAÇÃO: 0,00');
  for (const [k, v] of Object.entries(rodape)) l.push(k + '...........: ' + v);
  return l;
}
const rod = (prov, desc, liq, extra = {}) => ({ 'TOTAL BRUTO DE PROVENTOS': prov, 'TOTAL BRUTO DE DESCONTOS': desc,
  'TOTAL LÍQUIDO': liq, 'TOTAL GERAL DE PROVENTOS': prov, 'VALOR BRUTO DO EMPENHO': extra.bruto || prov,
  'VALOR DO DESCONTO NA LIQUIDAÇÃO': desc, 'VALOR LIQUIDO DO EMPENHO': extra.liquidoEmpenho || liq, ...(extra.mais || {}) });

const linhas = [
  // Efetivos com pensão do 13º.
  ...bloco({ lotacao: '002.012.296.00001', fixa: ['151 DECIMO TERCEIRO SALARIO 10.000,00', '850 ADIANTAMENTO DE 13 SALARIO -5.000,00'],
    descontos: ['206 INSS 13 SALARIO 800,00', '215 IMPOSTO DE RENDA 13 SALARIO 300,00', '238 DESC. 13º PENSÃO ALIMENTAÇÃO 200,00'],
    rodape: rod('5.000,00', '1.300,00', '3.700,00') }),
  // Salário-maternidade do 13º (verba 847): fora do bruto do empenho, vira OP.
  ...bloco({ lotacao: '002.004.230.00002', fixa: ['151 DECIMO TERCEIRO SALARIO 4.000,00', '850 ADIANTAMENTO DE 13 SALARIO -2.000,00'],
    outras: ['847 SALARIO MATERNIDADE 13 INSS 500,00'], descontos: ['206 INSS 13 SALARIO 300,00'],
    rodape: rod('2.500,00', '300,00', '2.200,00', { bruto: '2.000,00', liquidoEmpenho: '1.700,00', mais: { 'SALARIO MATERNIDADE 13 INSS': '500,00' } }) }),
  // Admitido depois do aniversário: 13º sem adiantamento (sem 850), mas com INSS.
  ...bloco({ lotacao: '002.001.203.00006', vinculo: 'AGENTE POLITICO', fixa: ['151 DECIMO TERCEIRO SALARIO 1.000,00'],
    descontos: ['206 INSS 13 SALARIO 75,00'], rodape: rod('1.000,00', '75,00', '925,00') })
];
const decimo = analisarResumoVerbas(linhas, { tipo: 'decimo', nome: '13_final.pdf' });

t('lê as três lotações sem aviso (inclusive a maternidade do 13º)', () => {
  assert.equal(decimo.registros.length, 3);
  assert.deepEqual(decimo.avisos, []);
  assert.equal(decimo.competencia, '2026-12');
});

t('é a parcela final: a 850 devolve o adiantamento', () => {
  assert.ok(ehDecimoFinal(decimo));
  assert.equal(parcelaDoDecimo(decimo.registros[0]), 'final');
});

const prev = prepararEmpenhos([decimo], 5000, {}, {});
t('INSS e IR no 13º final não travam o empenho', () => {
  for (const e of prev.empenhos) {
    assert.equal(e.parcela13, 'final', e.lotacao);
    assert.deepEqual(e.problemas.filter(p => !/^Informar ficha/.test(p)), [], e.lotacao);
  }
});

t('bruto do empenho já sem o adiantamento; descontos por categoria', () => {
  const e = prev.empenhos.find(x => x.lotacao === '002.012.296.00001');
  assert.equal(e.bruto, 500000);
  assert.equal(e.descontoAjustado, 130000);
  assert.equal(e.composicao.INSS, 80000);
  assert.equal(e.composicao.IRRF, 30000);
  assert.equal(e.bancos.Pensao, 20000, 'a 238 é pensão alimentícia');
});

t('maternidade do 13º vira OP pelo valor do resumo e o INSS fica no empenho', () => {
  const e = prev.empenhos.find(x => x.lotacao === '002.004.230.00002');
  assert.equal(e.bruto, 200000);
  assert.equal(e.maternidade, 50000);
  assert.equal(e.descontoAjustado, 30000);
  const op = prev.extras.find(x => x.empenhoReferencia === e.empenho);
  assert.equal(op.tipo, 'Salário-maternidade');
  assert.equal(op.bruto, 50000);
});

t('o histórico do 13º final é o da parcela final', () => {
  assert.equal(modeloDoEmpenho(prev.empenhos[0]), 'decimoFinal');
});

// --- a folha mensal de dezembro chega depois ---
const mensal = analisarResumoVerbas(bloco({ tipo: '01-FOLHA MENSAL', lotacao: '002.012.296.00001',
  fixa: ['100 VENCIMENTO 20.000,00'], descontos: ['201 I.N.S.S. 1.500,00'], rodape: rod('20.000,00', '1.500,00', '18.500,00') }),
  { tipo: 'principal' });

t('a parcela final do 13º nunca é descontada da folha mensal', () => {
  const r = descontarFolhasProprias([mensal, decimo]);
  assert.equal(r.descontados, 0);
  assert.equal(r.arquivos.find(a => a.tipo === 'principal').registros[0].valores.bruto, 2000000);
});

t('o 13º fixado vem antes e a mensal continua depois dele, sem digitar número', () => {
  const antes = prepararEmpenhos([decimo], 5000, {}, {}, { primeiros: { decimo: 5000 } });
  // O campo geral ainda tem o 5000 usado no 13º: não importa mais.
  const depois = prepararEmpenhos([mensal, decimo], 5000, {}, {}, { primeiros: { decimo: 5000 } });
  assert.deepEqual(depois.empenhos.map(e => e.tipo), ['decimo', 'decimo', 'decimo', 'principal'], '13º primeiro na lista');
  assert.deepEqual(depois.empenhos.filter(e => e.tipo === 'decimo').map(e => e.empenho), antes.empenhos.map(e => e.empenho));
  assert.equal(depois.empenhos.find(e => e.tipo === 'principal').empenho, 5003);
  assert.equal(depois.ultimo, 5003);
  assert.ok(depois.empenhos.every(e => !e.problemas.some(x => /repetido/.test(x))));
  const et = etapasDaFolha({ arquivos: { principal: mensal, decimo }, primeiro: null, primeiros: { decimo: 5000 }, previsao: depois });
  assert.equal(et.etapas.find(x => x.id === 'numero').pronta, true, 'não pede o primeiro número');
});

t('número repetido entre grupos vira pendência', () => {
  const p = prepararEmpenhos([mensal, decimo], 5000, {}, {}, { primeiros: { decimo: 5000, principal: 5001 } });
  assert.ok(p.empenhos.some(e => e.problemas.some(x => /repetido em outro grupo/.test(x))));
  const et = etapasDaFolha({ arquivos: { principal: mensal, decimo }, primeiro: 5000, primeiros: { decimo: 5000, principal: 5001 }, previsao: p });
  assert.match(et.etapas.find(x => x.id === 'numero').pendencias.join(' '), /número repetido/);
});

// --- salário-maternidade com INSS maior que o benefício: sem OP, tudo na lotação ---
const comMaternidade = analisarResumoVerbas(bloco({ tipo: '01-FOLHA MENSAL', lotacao: '002.004.217.00001',
  fixa: ['100 VENCIMENTO 3.000,00'], outras: ['163 SALARIO MATERNIDADE 300,00'], descontos: ['201 I.N.S.S. 600,00'],
  rodape: rod('3.300,00', '600,00', '2.700,00', { bruto: '3.000,00', liquidoEmpenho: '2.400,00', mais: { 'SALARIO MATERNIDADE INSS': '300,00' } }) }),
  { tipo: 'principal' });
const ajuste = inss => ({ 'principal|002.004.217.00001': { confirmado: true, inssExtra: inss } });

t('INSS maior que a maternidade: soma ao bruto, INSS fica no empenho, sem OP', () => {
  const p = prepararEmpenhos([comMaternidade], 1, {}, ajuste(45000));
  const e = p.empenhos[0];
  assert.equal(e.bruto, 330000);
  assert.equal(e.descontoAjustado, 60000);
  assert.equal(e.liquido, 270000);
  assert.equal(e.maternidade, 0);
  assert.equal(e.maternidadeNoEmpenho, 30000);
  assert.equal(p.extras.length, 0, 'nenhuma OP');
  assert.ok(!e.problemas.some(x => /não fecha/.test(x)), 'fecha com o total líquido do resumo');
  assert.ok(e.avisos.some(x => /somado ao bruto do empenho, sem OP/.test(x)));
});

t('INSS menor que a maternidade: continua a OP com o INSS', () => {
  const p = prepararEmpenhos([comMaternidade], 1, {}, ajuste(20000));
  const e = p.empenhos[0];
  assert.equal(e.bruto, 300000);
  assert.equal(e.descontoAjustado, 40000);
  const op = p.extras.find(x => x.tipo === 'Salário-maternidade');
  assert.equal(op.bruto, 30000);
  assert.equal(op.liquido, 10000);
});

// --- fechamento ---
const contas = [{ id: 'c1', nome: 'Próprio', fonte: '1.500.000.0000' }, { id: 'c2', nome: 'FUNDEB', fonte: '1.540.000.0000' }];
const comFicha = prepararEmpenhos([decimo], 5000,
  Object.fromEntries(decimo.registros.map(r => ['decimo|' + r.lotacao, { ficha: '100', fonte: '1.500.000.0000' }])), {});
for (const e of comFicha.empenhos) e.contaId = 'c1';

t('o 13º fecha sozinho, sem a folha mensal', () => {
  const et = etapasDaFolha({ arquivos: { decimo }, primeiro: 5000, contas, saldos: { c1: 10000000 },
    previsao: comFicha, conferiuFichas: true });
  assert.deepEqual(et.etapas.flatMap(x => x.pendencias), []);
  assert.ok(et.podeConfirmar);
});

t('conta que não paga nenhum empenho não precisa de saldo', () => {
  const et = etapasDaFolha({ arquivos: { decimo }, primeiro: 5000, contas, saldos: { c1: 1 }, previsao: comFicha, conferiuFichas: true });
  assert.equal(et.etapas.find(x => x.id === 'saldos').pronta, true);
});

t('aviso de leitura deixa de travar depois de "Revisei os avisos"', () => {
  const alertas = ['Lotação X: confira.'];
  const base = { arquivos: { decimo }, primeiro: 5000, contas, saldos: { c1: 10000000 }, previsao: comFicha, conferiuFichas: true, alertas };
  assert.equal(etapasDaFolha(base).podeConfirmar, false);
  assert.equal(etapasDaFolha({ ...base, avisosRevisados: assinaturaDosAvisos(alertas) }).podeConfirmar, true);
  assert.equal(etapasDaFolha({ ...base, alertas: [...alertas, 'Aviso novo'], avisosRevisados: assinaturaDosAvisos(alertas) }).podeConfirmar, false,
    'aviso novo pede nova leitura');
});

console.log(`folha-decimo-final: ${ok} ok, ${falhas.length} falhas`);
for (const f of falhas) console.log('  ✗ ' + f);
if (falhas.length) process.exit(1);
