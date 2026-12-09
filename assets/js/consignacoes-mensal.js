import { DESTINOS, centavos, identificarDestino } from './minuta-pdf.js';
export const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
export const competenciaValida = s => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export function rotuloCompetencia(s) { return competenciaValida(s) ? `${MESES[Number(s.slice(5))-1]} de ${s.slice(0,4)}` : ''; }
export function valorEsperado(s) {
  const t = String(s).trim();
  if (!t) return null;
  const n = centavos(/^\d+$/.test(t) ? t+',00' : t);
  if (n < 0) throw Error('O total esperado não pode ser negativo.');
  return n;
}
// A competência é declarada pelo usuário; a arrecadação pode ocorrer em outro mês/ano.
export function vincularFolha(resultado, competencia) {
  if (!competenciaValida(competencia)) throw Error('Selecione uma competência válida para a folha.');
  return { ...resultado, competenciaFolha: competencia };
}
// Atualiza documentos já importados antes da identificação por código.
// Mantém o PDF e os avisos históricos; a tela filtra avisos sanados.
export function reconhecerCodigoCaixaExistente(arquivo) {
  let alterados = 0;
  const registros = (arquivo.resultado?.registros || []).map(r => {
    if (r.destino) return r;
    const destino = identificarDestino(r.descricao || '');
    if (destino !== DESTINOS[0]) return r;
    alterados++;
    return { ...r, destinoOriginal: r.destinoOriginal ?? r.destino ?? '',
      destino, origemClassificacao: 'codigo_receita_21' };
  });
  return { arquivo: alterados ? { ...arquivo, resultado: { ...arquivo.resultado, registros } } : arquivo, alterados };
}

// Alguns PDFs de consignação trazem somente um código de receita (ex.: "21").
// O nome do banco não pode ser inferido desse código isoladamente: ele varia por ente/layout.
// O nome do arquivo serve só de sugestão, nunca de confirmação automática.
export function sugerirDestinoArquivo(nome, resultado) {
  const registros = resultado?.registros || [];
  if (!registros.length || !registros.some(r => !DESTINOS.includes(r.destino))) return '';
  const nomeNormalizado = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/\.PDF$/i, '').replace(/[_\-.]+/g, ' ');
  const opcoes = [
    [/\b(?:CAIXA|CEF)\b/, DESTINOS[0]],
    [/\bSICOOB\b/, DESTINOS[1]],
    [/\bBRADESCO\b/, DESTINOS[2]],
    [/\bPENSAO(?:\s+ALIMENTICIA)?\b/, DESTINOS[3]]
  ].filter(([re]) => re.test(nomeNormalizado)).map(([, destino]) => destino);
  if (opcoes.length !== 1) return '';
  return registros.some(r => r.destino && r.destino !== opcoes[0]) ? '' : opcoes[0];
}

export function classificarArquivo(arquivo, destino) {
  if (destino && !DESTINOS.includes(destino)) throw Error('Banco ou desconto inválido.');
  return {
    ...arquivo, destinoForcado: destino, origemClassificacao: destino ? 'confirmado_pelo_usuario' : '',
    resultado: {
      ...arquivo.resultado,
      registros: arquivo.resultado.registros.map(r => ({
        ...r,
        destinoOriginal: r.destinoOriginal ?? r.destino ?? '',
        destino: destino || (r.destinoOriginal ?? r.destino ?? '')
      }))
    }
  };
}

// Avisos originais ficam preservados no histórico; avisos de classificação já
// resolvidos não devem continuar aparecendo nem impedir a conferência mensal.
export function avisosPendentes(arquivo) {
  const classificados = new Set((arquivo.resultado?.registros || [])
    .filter(r => DESTINOS.includes(r.destino)).map(r => r.numero));
  return (arquivo.resultado?.avisos || []).filter(aviso => {
    const m = String(aviso).match(/^(.+?): receita não classificada; confira antes de usar o resultado\.$/);
    return !m || !classificados.has(m[1]);
  });
}

// Investigação por documento completo: um mesmo empenho pode ter várias fontes.
export function documentosParaConferencia(registros) {
  const mapa = new Map();
  for (const r of registros) {
    const chave = [r.arquivo || '', r.data || '', r.tipo || '', r.numero || ''].join('|');
    if (!mapa.has(chave)) mapa.set(chave, { ...r, centavos: 0, fontes: [], paginas: [] });
    const doc = mapa.get(chave);
    doc.centavos += r.centavos;
    if (r.fonteCompleta && !doc.fontes.includes(r.fonteCompleta)) doc.fontes.push(r.fonteCompleta);
    if (r.pagina && !doc.paginas.includes(r.pagina)) doc.paginas.push(r.pagina);
  }
  return [...mapa.values()].filter(r => r.centavos > 0);
}
// Somente hipóteses matematicamente compatíveis: até três documentos inteiros.
export function buscarDocumentosDaDiferenca(registros, diferenca, limite = 5) {
  if (!Number.isSafeInteger(diferenca) || diferenca <= 0) return [];
  const pool = documentosParaConferencia(registros)
    .filter(d => d.centavos <= diferenca)
    .sort((a, b) => Math.abs(diferenca - a.centavos) - Math.abs(diferenca - b.centavos))
    .slice(0, 240);
  const combinacoes = [], vistos = new Set();
  function adicionar(indices) {
    const chave = [...indices].sort((a, b) => a - b).join(',');
    if (vistos.has(chave)) return;
    vistos.add(chave);
    combinacoes.push(indices.map(i => pool[i]));
  }
  for (let i = 0; i < pool.length && combinacoes.length < limite; i++)
    if (pool[i].centavos === diferenca) adicionar([i]);
  for (let i = 0; i < pool.length && combinacoes.length < limite; i++)
    for (let j = i + 1; j < pool.length && combinacoes.length < limite; j++)
      if (pool[i].centavos + pool[j].centavos === diferenca) adicionar([i, j]);
  if (combinacoes.length < limite) {
    const indicesPorValor = new Map();
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i].centavos;
      if (!indicesPorValor.has(v)) indicesPorValor.set(v, []);
      indicesPorValor.get(v).push(i);
    }
    for (let i = 0; i < pool.length && combinacoes.length < limite; i++)
      for (let j = i + 1; j < pool.length && combinacoes.length < limite; j++) {
        const falta = diferenca - pool[i].centavos - pool[j].centavos;
        if (falta <= 0) continue;
        for (const k of indicesPorValor.get(falta) || []) {
          if (k <= j) continue;
          adicionar([i, j, k]);
          if (combinacoes.length >= limite) break;
        }
      }
  }
  return combinacoes;
}
/* A pensão alimentícia não tem minuta de arrecadação: é uma OP única com uma
   liquidação por beneficiária, conferida pela soma dos descontos da folha na
   tela da folha. Destinos em `semMinuta` entram pelo valor esperado (a folha)
   e ficam fora da comparação com as minutas. */
export const DESTINOS_SEM_MINUTA = [DESTINOS[3]];
export function conferenciaMensal(arquivos, esperados = {}, { semMinuta = DESTINOS_SEM_MINUTA } = {}) {
  const registros = arquivos.flatMap(a => a.resultado.registros.map(r => ({...r, arquivo:a.nome})));
  const blocos = DESTINOS.map(destino => {
    const esperado = Number.isSafeInteger(esperados[destino]) ? esperados[destino] : null;
    if (semMinuta.includes(destino))
      return { destino, semMinuta:true, registros:[], arquivos:0, total:esperado ?? 0, esperado, diferenca:esperado === null ? null : 0 };
    const rs = registros.filter(r=>r.destino===destino), total = rs.reduce((s,r)=>s+r.centavos,0);
    return { destino, registros:rs, arquivos:arquivos.filter(a=>a.resultado.registros.some(r=>r.destino===destino)).length, total, esperado, diferenca:esperado === null ? null : total-esperado };
  });
  const trocas = [], investigacoes = [];
  for (const falta of blocos.filter(b => b.diferenca < 0))
    for (const sobra of blocos.filter(b => b.diferenca > 0)) {
      const exata = falta.diferenca + sobra.diferenca === 0;
      const valor = Math.min(-falta.diferenca, sobra.diferenca);
      const combinacoes = buscarDocumentosDaDiferenca(sobra.registros, valor);
      const proximos = combinacoes.length ? [] : documentosParaConferencia(sobra.registros)
        .filter(r => r.centavos > 0)
        .sort((a, b) => Math.abs(a.centavos - valor) - Math.abs(b.centavos - valor))
        .slice(0, 3);
      if (exata) trocas.push({ falta:falta.destino, sobra:sobra.destino, valor,
        candidatos:combinacoes.filter(c => c.length === 1).map(c => c[0]), combinacoes });
      investigacoes.push({ falta:falta.destino, sobra:sobra.destino, valor, exata, combinacoes, proximos });
    }
  const conhecidos = blocos.reduce((s,b)=>s+b.total,0), completo = blocos.every(b=>b.semMinuta || b.esperado !== null);
  const naoClassificados = registros.filter(r=>!DESTINOS.includes(r.destino));
  return {blocos,trocas,investigacoes,naoClassificados,total:conhecidos, esperado:completo?blocos.reduce((s,b)=>s+(b.esperado??0),0):null,
    diferenca:completo?blocos.reduce((s,b)=>s+(b.diferenca??0),0):null,
    conferido:completo && blocos.every(b=>(b.semMinuta||b.arquivos>0) && b.diferenca===0) && !naoClassificados.length && !arquivos.some(a=>avisosPendentes(a).length)};
}
// Cada OP extraorçamentária corresponde a um destino (banco/desconto) e UMA fonte completa.
// A soma usa centavos dos registros da minuta, nunca totais repetidos no rodapé do PDF.
export function agruparOPsPorBancoFonte(arquivos) {
  const mapa = new Map(), pendentes = [];
  for (const arquivo of arquivos) {
    for (const r of arquivo.resultado?.registros || []) {
      const destino = r.destino || '';
      const fonteCompleta = String(r.fonteCompleta || '').trim();
      const fonte = String(r.fonte || fonteCompleta.replace(/\D/g, '').slice(0,4)).trim();
      if (!DESTINOS.includes(destino) || !fonteCompleta || !/^\d{4}$/.test(fonte)) {
        pendentes.push({ ...r, arquivo: arquivo.nome });
        continue;
      }
      // O nome de arquivo e a guia não fazem parte da chave: distintas guias
      // na mesma combinação banco + fonte pertencem à mesma memória de OP.
      const chave = JSON.stringify([destino, fonteCompleta]);
      if (!mapa.has(chave)) mapa.set(chave, {
        destino, fonte, fonteCompleta, fonteNome: r.fonteNome || '',
        total: 0, registros: [], guias: 0
      });
      const g = mapa.get(chave);
      g.total += r.centavos;
      g.registros.push({ ...r, arquivo: arquivo.nome });
    }
  }
  const itens = [...mapa.values()].sort((a,b) =>
    DESTINOS.indexOf(a.destino) - DESTINOS.indexOf(b.destino)
    || a.fonteCompleta.localeCompare(b.fonteCompleta,'pt-BR',{numeric:true}));
  for (const g of itens) {
    g.guias = new Set(g.registros.map(r => JSON.stringify([r.arquivo,r.tipo,r.numero]))).size;
  }
  return {
    itens,
    pendentes,
    total: itens.reduce((s,g)=>s+g.total,0),
    totalPendentes: pendentes.reduce((s,r)=>s+r.centavos,0)
  };
}

// Histórico local separado por usuário e competência. PDFs ficam no IndexedDB, nunca no repositório.
function abrir() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('sisdifi-consignacoes',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('meses',{keyPath:'id'});
    req.onerror=()=>reject(req.error); req.onblocked=()=>reject(Error('Feche outra aba antiga do SISDIFI e tente novamente.'));
    req.onsuccess=()=>resolve(req.result);
  });
}
function chave(uid,competencia) {
  if(!uid || !competenciaValida(competencia)) throw Error('Usuário ou competência inválida.');
  return JSON.stringify([uid,competencia]);
}
export async function carregarMes(uid,competencia) {
  const id=chave(uid,competencia), db=await abrir();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('meses','readonly'), req=tx.objectStore('meses').get(id);
    tx.oncomplete=()=>{db.close();resolve(req.result || {id,arquivos:[],esperados:{},revisao:0});};
    tx.onabort=()=>{db.close();reject(tx.error || Error('Não foi possível carregar o mês.'));};
  });
}
export async function salvarMes(uid,competencia,dados) {
  const id=chave(uid,competencia),db=await abrir();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('meses','readwrite'),store=tx.objectStore('meses'),req=store.get(id);let conflito=false;
    req.onsuccess=()=>{
      if((req.result?.revisao||0)!==(dados.revisao||0)){conflito=true;tx.abort();return;}
      store.put({...dados,id,revisao:(dados.revisao||0)+1,atualizadoEm:new Date().toISOString()});
    };
    tx.oncomplete=()=>{db.close();resolve((dados.revisao||0)+1);};
    tx.onabort=()=>{db.close();reject(Error(conflito?'Este mês mudou em outra aba. Reabra a tela antes de continuar.':'Não foi possível salvar neste navegador. Verifique o espaço disponível e tente novamente.'));};
  });
}

/* Em Frei Inocêncio a folha é paga no dia 30 do próprio mês e os consignados
   são repassados aos bancos no mês SEGUINTE: a minuta datada de novembro é da
   folha de outubro. Pela data que mais aparece nos lançamentos, devolve o mês
   do repasse e a competência da folha a que a minuta pertence. */
export function competenciaPelaMinuta(registros = []) {
  const contagem = new Map();
  for (const r of registros) {
    const m = String(r?.data || '').match(/^\d{2}\/(\d{2})\/(\d{4})$/);
    if (!m) continue;
    const k = m[2] + '-' + m[1];
    contagem.set(k, (contagem.get(k) || 0) + 1);
  }
  if (!contagem.size) return null;
  const repasse = [...contagem.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  if (!competenciaValida(repasse)) return null;
  return { repasse, folha: mesAnterior(repasse), datas: [...contagem.keys()].sort() };
}
export function mesAnterior(competencia) {
  let [a, m] = competencia.split('-').map(Number);
  if (--m < 1) { m = 12; a--; }
  return a + '-' + String(m).padStart(2, '0');
}
