// Fluxo em etapas da folha: saldo das contas, ficha/fonte/conta, confirmação
// e consignados por fonte levados para Consignações por mês.
import assert from 'node:assert/strict';
import {
  saldosDasContas, consignadosPorFonte, etapasDaFolha, normalizarFonte, contaParaFonte,
  previstoParaConsignacoes, previstoMudou, auditarLancamentosPorEmpenho, consignadosPorServidor, explicarTroca, compararPrevistoComMinutas, assinaturaDaFolha, avisosDaConta, novaContaId
} from '../assets/js/folha-fluxo.js';
import { analisarResumoVerbas, descontarFolhasProprias, prepararEmpenhos } from '../assets/js/folha-empenhos.js';

let ok = 0; const falhas = [];
const t = (nome, fn) => { try { fn(); ok++; } catch (e) { falhas.push(nome + ': ' + e.message); } };

const emp = (n, extra = {}) => ({ id: 'principal|00' + n, empenho: 5000 + n, tipo: 'principal', lotacao: '002.00' + n,
  bruto: 100000, descontoAjustado: 10000, liquido: 90000, ficha: '10', fonte: '1.540.000.0000', contaId: 'c1',
  bancos: { Caixa: 0, Sicoob: 0, Bradesco: 0, Pensao: 0 }, problemas: [], ...extra });

t('fonte curta vira o código completo do orçamento', () => {
  assert.equal(normalizarFonte('1540'), '1.540.000.0000');
  assert.equal(normalizarFonte('15000000000'), '1.500.000.0000');
  assert.equal(normalizarFonte('1.500.000.0000'), '1.500.000.0000');
  assert.equal(normalizarFonte(''), '');
});

t('o bruto de cada empenho sai do saldo da conta, em ordem', () => {
  const contas = [{ id: 'c1', nome: 'FUNDEB 70%', fonte: '1540' }];
  const s = saldosDasContas(contas, { c1: 250000 }, [emp(0), emp(1), emp(2)]);
  assert.equal(s.contas[0].utilizado, 300000);
  assert.equal(s.contas[0].restante, -50000);
  assert.equal(s.apos['principal|000'], 150000);
  assert.equal(s.apos['principal|001'], 50000);
  assert.equal(s.apos['principal|002'], -50000);
  assert.equal(s.insuficientes.length, 1);
});

t('saldo vazio não é zero', () => {
  const s = saldosDasContas([{ id: 'c1', nome: 'X', fonte: '1500' }], {}, [emp(0)]);
  assert.equal(s.contas[0].restante, null);
  assert.equal(s.insuficientes.length, 0);
  assert.equal(s.semSaldo.length, 1);
});

t('empenho sem conta e com conta apagada são separados', () => {
  const s = saldosDasContas([{ id: 'c1', nome: 'X' }], { c1: 1 }, [emp(0, { contaId: '' }), emp(1, { contaId: 'c9' })]);
  assert.equal(s.semConta.length, 1);
  assert.equal(s.contaInexistente.length, 1);
});

t('fonte do empenho diferente da conta gera aviso', () => {
  assert.deepEqual(avisosDaConta(emp(0), { id: 'c1', fonte: '1540' }), []);
  assert.equal(avisosDaConta(emp(0), { id: 'c1', fonte: '1500' }).length, 1);
});

t('conta sugerida só quando a fonte é única', () => {
  const contas = [{ id: 'c1', fonte: '1540' }, { id: 'c2', fonte: '1500' }, { id: 'c3', fonte: '1500' }];
  assert.equal(contaParaFonte(contas, '1.540.000.0000').id, 'c1');
  assert.equal(contaParaFonte(contas, '1500'), null);
  assert.equal(novaContaId(contas), 'c4');
});

t('consignados somados por banco e fonte do empenho', () => {
  const lista = [
    emp(0, { bancos: { Caixa: 1000, Sicoob: 200, Bradesco: 0, Pensao: 50 } }),
    emp(1, { bancos: { Caixa: 500, Sicoob: 0, Bradesco: 0, Pensao: 0 } }),
    emp(2, { fonte: '1500', bancos: { Caixa: 300, Sicoob: 0, Bradesco: 0, Pensao: 0 } }),
    emp(3, { fonte: '', bancos: { Caixa: 0, Sicoob: 0, Bradesco: 70, Pensao: 0 } })
  ];
  const c = consignadosPorFonte(lista);
  const caixa540 = c.itens.find(g => g.destino === 'Caixa Econômica Federal' && g.fonteCompleta === '1.540.000.0000');
  assert.equal(caixa540.total, 1500);
  assert.equal(caixa540.empenhos.length, 2);
  assert.equal(c.itens.find(g => g.fonteCompleta === '1.500.000.0000').total, 300);
  assert.equal(c.pendentes.length, 1, 'sem fonte fica pendente');
  assert.equal(c.totais['Caixa Econômica Federal'], 1800);
  assert.equal(c.totais['Bradesco'], 70, 'o total por banco inclui o pendente');
  assert.equal(c.total, 1800 + 200 + 70 + 50);
  assert.deepEqual(c.itens.map(g => g.destino), ['Caixa Econômica Federal', 'Caixa Econômica Federal', 'Sicoob', 'Pensão alimentícia']);
});

t('confirmação só libera com tudo preenchido e saldo suficiente', () => {
  const base = { arquivos: { principal: { registros: [{}] } }, primeiro: 5000, contas: [{ id: 'c1', nome: 'A', fonte: '1540' }],
    saldos: { c1: 1000000 }, previsao: { empenhos: [emp(0)] }, maternidade: { avisos: [] }, conferiuFichas: true };
  assert.equal(etapasDaFolha(base).podeConfirmar, true);
  const saldoInsuficiente = etapasDaFolha({ ...base, saldos: { c1: 1 } });
  assert.equal(saldoInsuficiente.podeConfirmar, true, 'saldo insuficiente só gera aviso');
  assert.equal(saldoInsuficiente.situacao.insuficientes.length, 1);
  assert.equal(etapasDaFolha({ ...base, saldos: {} }).podeConfirmar, false, 'saldo não informado');
  assert.equal(etapasDaFolha({ ...base, conferiuFichas: false }).podeConfirmar, false);
  assert.equal(etapasDaFolha({ ...base, previsao: { empenhos: [emp(0, { contaId: '' })] } }).podeConfirmar, false);
  const semFicha = etapasDaFolha({ ...base, previsao: { empenhos: [emp(0, { ficha: '', problemas: ['Informar ficha e fonte de recursos'] })] } });
  assert.equal(semFicha.podeConfirmar, false);
  assert.ok(semFicha.etapas[3].pendencias[0].includes('sem ficha'));
  assert.equal(etapasDaFolha({ ...base, previsao: { empenhos: [emp(0, { problemas: ['Outra coisa'] })] } }).podeConfirmar, false);
  assert.equal(etapasDaFolha({ ...base, arquivos: {} }).podeConfirmar, false);
});

t('a assinatura muda quando um valor ou a conta muda', () => {
  const a = assinaturaDaFolha([emp(0)], [{ id: 'c1' }], { c1: 1 });
  assert.equal(a, assinaturaDaFolha([emp(0)], [{ id: 'c1' }], { c1: 1 }));
  assert.notEqual(a, assinaturaDaFolha([emp(0, { bruto: 1 })], [{ id: 'c1' }], { c1: 1 }));
  assert.notEqual(a, assinaturaDaFolha([emp(0, { contaId: 'c2' })], [{ id: 'c1' }], { c1: 1 }));
  assert.notEqual(a, assinaturaDaFolha([emp(0)], [{ id: 'c1' }], { c1: 2 }));
});

t('previsto da folha comparado com as minutas por banco e fonte', () => {
  const previsto = previstoParaConsignacoes({ empenhos: [emp(0, { bancos: { Caixa: 1000, Sicoob: 0, Bradesco: 0, Pensao: 0 } })], primeiro: 5000, ultimo: 5000 },
    { competencia: '2026-10' });
  assert.equal(previsto.totais['Caixa Econômica Federal'], 1000);
  const linhas = compararPrevistoComMinutas(previsto, [
    { destino: 'Caixa Econômica Federal', fonteCompleta: '1.540.000.0000', total: 900, guias: 2 },
    { destino: 'Sicoob', fonteCompleta: '1.500.000.0000', total: 40, guias: 1 }
  ]);
  assert.equal(linhas.length, 2);
  assert.equal(linhas[0].diferenca, -100);
  assert.equal(linhas[1].folha, 0);
  assert.equal(linhas[1].diferenca, 40);
});

t('folha lançada envia o previsto sem confirmação e só regrava quando os descontos mudam', () => {
  const previsao = v => ({ empenhos: [emp(0, { bancos: { Caixa: v, Sicoob: 500, Bradesco: 0, Pensao: 0 } })], primeiro: 5000, ultimo: 5000 });
  const lancada = previstoParaConsignacoes(previsao(1000), { competencia: '2026-10', situacao: 'lancada', confirmadaEm: null });
  assert.equal(lancada.situacao, 'lancada');
  assert.equal(lancada.confirmadaEm, null);
  assert.equal(lancada.totais['Caixa Econômica Federal'], 1000);
  assert.equal(lancada.totais.Sicoob, 500);
  const igual = { ...previstoParaConsignacoes(previsao(1000), { competencia: '2026-10', situacao: 'lancada' }), atualizadoEm: 'x' };
  assert.equal(previstoMudou(lancada, igual), false);
  assert.equal(previstoMudou(lancada, previstoParaConsignacoes(previsao(1100), { competencia: '2026-10', situacao: 'lancada' })), true);
  assert.equal(previstoMudou(lancada, previstoParaConsignacoes(previsao(1000), { competencia: '2026-10' })), true);
  assert.equal(previstoMudou(lancada, null), true);
});

t('conferência empenho a empenho: aponta o empenho com desconto de banco errado e ignora a fonte', () => {
  const B = (c = 0, s = 0, b = 0) => ({ Caixa: c, Sicoob: s, Bradesco: b, Pensao: 0 });
  const previsto = previstoParaConsignacoes({ empenhos: [
    emp(1, { bancos: B(10000, 0) }),
    emp(2, { bancos: B(0, 67317) }),
    emp(3, { bancos: B(5000, 2000) }),
    emp(4, { bancos: B(0, 0, 3000), fonte: '1.500.000.0000' }),
    emp(5, { bancos: B(700, 0) })
  ], primeiro: 5001, ultimo: 5005 }, { competencia: '2026-10', situacao: 'lancada' });
  const CX = 'Caixa Econômica Federal';
  const r = (numero, destino, fonteCompleta, centavos) => ({ tipo: 'Guia', numero, destino, fonteCompleta, centavos });
  const a = auditarLancamentosPorEmpenho(previsto, [
    r('2026/1-1', CX, '1.540.000.0000', 10000),
    r('2026/2-1', CX, '1.540.000.0000', 67317),        // Sicoob do empenho 5002 lançado como Caixa
    r('2026/3-1', CX, '1.540.000.0000', 5000),
    r('2026/3-1', 'Sicoob', '1.540.000.0000', 2000),   // mesma guia em dois bancos = um empenho
    r('2026/5-1', 'Bradesco', '1.621.000.0000', 3000)  // fonte ajustada pelo contador: não é erro
  ]);
  const troca = a.problemas.find(p => p.tipo === 'troca');
  assert.equal(troca.empenhos[0].empenho, 5002);
  assert.deepEqual(troca.correcao.map(c => c.destino + ':' + c.correto), [CX + ':0', 'Sicoob:67317']);
  assert.ok(!a.problemas.some(p => p.tipo === 'fonte'));
  assert.equal(a.problemas.find(p => p.tipo === 'nao-lancado').empenhos[0].empenho, 5005);
  assert.equal(a.conferidos, 3);
  assert.equal(a.totalFolha, 5);

  // Guia que junta Caixa e Sicoob do mesmo empenho num banco só.
  const junta = auditarLancamentosPorEmpenho(previsto, [r('2026/9-1', CX, '1.540.000.0000', 7000)]);
  const p = junta.problemas.find(x => x.tipo === 'troca');
  assert.equal(p.empenhos[0].empenho, 5003);
  assert.deepEqual(p.correcao.map(c => c.destino + ':' + c.correto), [CX + ':5000', 'Sicoob:2000']);

  // Valor errado num banco, com o outro banco certo: casa pelo banco igual.
  const v = auditarLancamentosPorEmpenho(previsto, [r('2026/3-1', CX, '1.500.000.0000', 5000), r('2026/3-1', 'Sicoob', '1.500.000.0000', 1500)]);
  const pv = v.problemas.find(x => x.tipo === 'valor');
  assert.equal(pv.empenhos[0].empenho, 5003);
  assert.deepEqual(pv.correcao, [{ destino: 'Sicoob', lancado: 1500, correto: 2000 }]);

  // Minuta em layout de empenho: o número desempata.
  const porNumero = auditarLancamentosPorEmpenho(previsto, [{ tipo: 'Empenho', numero: '2026/5001-0', destino: 'Sicoob', fonteCompleta: '1540', centavos: 10000 }]);
  assert.equal(porNumero.problemas[0].tipo, 'troca');
  assert.equal(porNumero.problemas[0].empenhos[0].empenho, 5001);
});

t('pensão fica fora da conferência empenho a empenho (não tem minuta)', () => {
  const previsto = previstoParaConsignacoes({ empenhos: [emp(1, { bancos: { Caixa: 1000, Sicoob: 0, Bradesco: 0, Pensao: 56735 } })], primeiro: 5001, ultimo: 5001 },
    { competencia: '2026-10', situacao: 'lancada' });
  const a = auditarLancamentosPorEmpenho(previsto, [{ tipo: 'Guia', numero: '2026/1-1', destino: 'Caixa Econômica Federal', fonteCompleta: '1.540.000.0000', centavos: 1000 }]);
  assert.equal(a.problemas.length, 0);
  assert.equal(a.totalFolha, 1);
});

t('guia com bancos trocados aponta o servidor e o empréstimo (caso real de outubro/2026)', () => {
  const CX = 'Caixa Econômica Federal', F = '1.604.000.0000', LOT = '002.005.247.00004';
  const rub = (codigo, descricao, valor) => ({ codigo, descricao, valor });
  const empenhos = [
    emp(1, { lotacao: LOT, fonte: F, bancos: { Caixa: 140655, Sicoob: 110155, Bradesco: 0, Pensao: 0 },
      rubricasDesconto: [rub('221', 'EMPRÉSTIMO CAIXA', 0), rub('222', 'EMPRÉSTIMO CAIXA 2', 0), rub('223', 'EMPRÉSTIMO CAIXA 3', 0),
        rub('292', 'EMPRESTIMO CAIXA 4', 0), rub('226', 'EMPRÉSTIMO SICOOB', 0), rub('228', 'EMPRÉSTIMO SICOOB 2', 0)] }),
    emp(2, { lotacao: '002.016.003', bancos: { Caixa: 52067, Sicoob: 0, Bradesco: 0, Pensao: 0 } })
  ];
  const cat = r => /CAIXA/.test(r.descricao) ? 'Caixa' : /SICOOB/.test(r.descricao) ? 'Sicoob' : 'Outros';
  const servidores = [
    { matricula: '000499', nome: 'FERNANDO', lotacao: LOT, rubricas: [rub('221', 'EMPRÉSTIMO CAIXA', 46170), rub('222', 'EMPRÉSTIMO CAIXA 2', 38799)] },
    { matricula: '000104', nome: 'JOSE ROBERTO', lotacao: LOT, rubricas: [rub('221', 'EMPRÉSTIMO CAIXA', 15188), rub('222', 'EMPRÉSTIMO CAIXA 2', 15263),
      rub('223', 'EMPRÉSTIMO CAIXA 3', 12638), rub('292', 'EMPRESTIMO CAIXA 4', 12597)] },
    { matricula: '000126', nome: 'SANDRA', lotacao: LOT, rubricas: [rub('226', 'EMPRÉSTIMO SICOOB', 79914), rub('228', 'EMPRÉSTIMO SICOOB 2', 30241)] }
  ];
  const previsto = previstoParaConsignacoes({ empenhos, primeiro: 5001, ultimo: 5002 },
    { competencia: '2026-10', situacao: 'lancada', servidores: consignadosPorServidor(servidores, empenhos, cat) });
  const g = (numero, destino, fonteCompleta, centavos) => ({ tipo: 'Guia', numero, destino, fonteCompleta, centavos });
  const a = auditarLancamentosPorEmpenho(previsto, [
    g('2026/4968-1', CX, F, 207972), g('2026/4968-1', 'Sicoob', F, 42838), g('2026/4943-1', CX, '1.540.000.0000', 52067)
  ]);
  assert.equal(a.problemas.length, 1);
  const p = a.problemas[0];
  assert.equal(p.tipo, 'troca');
  assert.equal(p.causas.length, 1);
  const movs = p.causas[0].map(m => m.nome + ':' + m.codigo + ':' + m.valor + ':' + m.para).sort();
  assert.deepEqual(movs, ['JOSE ROBERTO:292:12597:Sicoob', 'SANDRA:226:79914:' + CX]);
  assert.deepEqual(p.correcao.map(c => c.correto), [140655, 110155]);
  assert.match(p.texto, /Guia 2026\/4968-1/);
  // Um empréstimo só, num sentido: acha direto.
  const um = explicarTroca(servidores[2].rubricas.map(r => ({ ...r, destino: 'Sicoob', nome: 'SANDRA' })), { [CX]: 30241, Sicoob: -30241 });
  assert.equal(um[0].length, 1); assert.equal(um[0][0].valor, 30241);
});

// --- o consignado da rescisão não pode contar duas vezes ---
const brl = n => n.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
function resumo(tipo, codigo, fixa, descontos) {
  const l = ['RESUMO DE VERBAS', 'REFERENCIA: OUTUBRO/2026', 'TIPO CÁLCULO: ' + tipo, 'LOTAÇÃO...: ' + codigo,
    'PREF. MUNIC. DE FREI INOCENCIO', 'SECRETARIA MUNIC. DE EDUCACAO', 'PESSOAL CONTRATADO', 'CLASSIFICAÇÃO CONTÁBIL: 0 - FIXA'];
  const soma = a => a.reduce((s, [, , v]) => s + v, 0);
  for (const [c, d, v] of fixa) l.push(`${c} ${d} ${brl(v)}`);
  l.push('TOTAL DA CLASSIFICAÇÃO: ' + brl(soma(fixa)), 'CLASSIFICAÇÃO CONTÁBIL: 2 - OUTRAS');
  for (const [c, d, v] of descontos) l.push(`${c} ${d} ${brl(v)}`);
  const b = soma(fixa), d = soma(descontos);
  l.push('TOTAL DA CLASSIFICAÇÃO: ' + brl(d), 'TOTAL BRUTO DE PROVENTOS...........: ' + brl(b),
    'TOTAL BRUTO DE DESCONTOS...........: ' + brl(d), 'TOTAL LÍQUIDO......................: ' + brl(b - d),
    'VALOR BRUTO DO EMPENHO.............: ' + brl(b), 'VALOR DO DESCONTO NA LIQUIDAÇÃO....: ' + brl(d),
    'VALOR LIQUIDO DO EMPENHO...........: ' + brl(b - d));
  return l.map(texto => ({ texto, pagina: 1 }));
}
t('empréstimo quitado na rescisão sai do consignado da folha mensal', () => {
  const mensal = analisarResumoVerbas(resumo('01-FOLHA MENSAL', '002.004.217.00001',
    [['100', 'VENCIMENTO MENSAL', 10000]], [['201', 'I.N.S.S.', 800], ['410', 'EMPRESTIMO CAIXA', 900]]), { tipo: 'principal' });
  const resc = analisarResumoVerbas(resumo('06-RESCISÃO CONTRATUAL', '002.004.217.00001',
    [['100', 'VENCIMENTO MENSAL', 2000]], [['201', 'I.N.S.S.', 100], ['410', 'EMPRESTIMO CAIXA', 400]]), { tipo: 'rescisao' });
  assert.equal(mensal.registros[0].bancos.Caixa, 90000);
  const r = descontarFolhasProprias([mensal, resc]);
  const e = prepararEmpenhos(r.arquivos, 5000, {}, {});
  const principal = e.empenhos.find(x => x.tipo === 'principal'), rescisao = e.empenhos.find(x => x.tipo === 'rescisao');
  assert.equal(principal.bancos.Caixa, 50000, 'mensal fica só com o que é dele');
  assert.equal(rescisao.bancos.Caixa, 40000);
  assert.equal(principal.diferencaComposicao, 0, 'a composição continua fechando com o desconto');
  assert.ok(!principal.problemas.some(p => /Composição/.test(p)));
  const c = consignadosPorFonte(e.empenhos.map(x => ({ ...x, fonte: '1500' })));
  assert.equal(c.totais['Caixa Econômica Federal'], 90000, 'soma igual ao mensal original, sem dobrar');
});

// --- ordem da Contabilidade ---
import { ORDEM_FOLHA_MENSAL, ordemDasLotacoes } from '../assets/js/folha-ordem.js';
t('a folha mensal segue a ordem da planilha da Contabilidade, não a do RH', () => {
  const mk = (lot, pag, tipo = 'principal') => ({ lotacao: lot, paginaInicio: pag, valores: { bruto: 100, desconto: 0, liquido: 100 },
    composicao: {}, bancos: {}, classificacaoDescontosIdentificada: true, diferencaComposicao: 0, rubricas: [] });
  // No RH: Cultura (002.008) vem depois da Fazenda (002.003); na planilha, antes.
  const arq = [{ tipo: 'principal', registros: [mk('002.003.212.00004', 1), mk('002.008.297.00003', 2), mk('002.099.999.00001', 3)] },
    { tipo: 'rescisao', registros: [mk('002.016.001', 4), mk('002.002.205.00001', 5)] }];
  const e = prepararEmpenhos(arq, 4912, {}, {}, { ordem: ordemDasLotacoes({}) }).empenhos;
  assert.deepEqual(e.map(x => x.lotacao), ['002.008.297.00003', '002.003.212.00004', '002.099.999.00001', '002.016.001', '002.002.205.00001']);
  assert.deepEqual(e.map(x => x.empenho), [4912, 4913, 4914, 4915, 4916], 'numerado a partir do número digitado');
  assert.ok(e[2].avisos[0].includes('Lotação nova'), 'lotação fora da lista vai para o fim com aviso');
  assert.ok(!e[2].problemas.some(p => /ordem/i.test(p)), 'o aviso não bloqueia a confirmação');
  // A coluna Ordem do mapa manda sobre a padrão
  const m = prepararEmpenhos(arq, 1, { 'principal|002.099.999.00001': { ordem: 0 } }, {}, { ordem: ordemDasLotacoes({ 'principal|002.099.999.00001': { ordem: 0 } }) }).empenhos;
  assert.equal(m[0].lotacao, '002.099.999.00001');
  assert.equal(ORDEM_FOLHA_MENSAL.length, 92);
  assert.equal(new Set(ORDEM_FOLHA_MENSAL).size, 92);
});

import { contaTemFonte, avisosDaConta as avisosConta2, contaParaFonte as contaParaFonte2 } from '../assets/js/folha-fluxo.js';
t('conta com duas fontes (Custeio SUS: 1600 e 1604 dos agentes)', () => {
  const sus = { id: 's', fonte: '1.600.000.0000, 1.604.000.0000' };
  assert.ok(contaTemFonte(sus, '1604'));
  assert.ok(contaTemFonte(sus, '1.600.000.0000'));
  assert.ok(!contaTemFonte(sus, '1500'));
  assert.deepEqual(avisosConta2({ contaId: 's', fonte: '1604' }, sus), []);
  assert.equal(contaParaFonte2([sus, { id: 'r', fonte: '1500' }], '1604')?.id, 's');
});

if (falhas.length) { console.error(falhas.join('\n')); process.exit(1); }
console.log(`folha-fluxo: ${ok} ok, 0 falhas`);
