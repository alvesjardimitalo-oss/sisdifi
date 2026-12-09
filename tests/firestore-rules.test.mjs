import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  initializeTestEnvironment, assertFails, assertSucceeds
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, collection, getDocs, serverTimestamp, writeBatch, query, where, updateDoc
} from 'firebase/firestore';

const projectId = 'demo-sisdifi';
const env = await initializeTestEnvironment({
  projectId,
  firestore: { rules: readFileSync('firestore.rules', 'utf8') }
});

try {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const users = [
      ['admin', 'admin'], ['operador', 'operador'], ['consulta', 'consulta'],
      ['secretaria-a', 'secretaria'], ['secretaria-b', 'secretaria'],
      ['rh', 'rh'], ['fiscal', 'fiscal']
    ];
    for (const [uid, perfil] of users) {
      await setDoc(doc(db, 'usuarios', uid), {
        uid, perfil, ativo: true,
        ...(uid === 'secretaria-a' ? { secretaria_id: 'sec-a' } : {}),
        ...(uid === 'secretaria-b' ? { secretaria_id: 'sec-b' } : {})
      });
    }
    await setDoc(doc(db, 'servidores_privado', 'servidor-a'), {
      secretaria_id: 'sec-a', cpf: '12345678901', chave_pix: '12345678901'
    });
    await setDoc(doc(db, 'servidores_privado', 'servidor-b'), {
      secretaria_id: 'sec-b', cpf: '10987654321', chave_pix: '10987654321'
    });
    await setDoc(doc(db, 'servidores', 'servidor-legado'), {
      nome: 'Servidor legado', secretaria_id: 'sec-a', cpf: '12345678901'
    });
    await setDoc(doc(db, 'servidores', 'servidor-saneado'), {
      nome: 'Servidor saneado', secretaria_id: 'sec-a', cpf_mascara: '***.***.***-01',
      privacidade_migrada: true
    });
    await setDoc(doc(db, 'servidores', 'motorista-legado'), {
      nome: 'Motorista legado', secretaria_id: 'sec-b', motorista: true, cpf: '10987654321'
    });
    await setDoc(doc(db, 'servidores', 'motorista-saneado'), {
      nome: 'Motorista saneado', secretaria_id: 'sec-b', motorista: true, privacidade_migrada: true
    });
    await setDoc(doc(db, 'cpfs', '12345678901'), { servidor_id: 'servidor-a' });
    // Completar Pix (secretaria e Contabilidade): cadastro antigo e migrado sem área privada.
    await setDoc(doc(db, 'servidores', 'pix-legado'), {
      nome: 'Pix legado', secretaria_id: 'sec-a', grupo: 'DEMAIS_SERVIDORES', cargo_funcao: 'Enfermeira',
      motorista: false, cpf: '11144477735', chave_pix: '11144477735'
    });
    await setDoc(doc(db, 'servidores', 'pix-sem-privado'), {
      nome: 'Sem privado', secretaria_id: 'sec-a', grupo: 'DEMAIS_SERVIDORES', cargo_funcao: 'Técnico',
      motorista: false, privacidade_migrada: true, tem_pix: false
    });
    await setDoc(doc(db, 'cpfs', '10987654321'), { servidor_id: 'servidor-b' });
    await setDoc(doc(db, 'solicitacoes', 'antiga-com-dados'), {
      servidor_id: 'servidor-a', secretaria_id: 'sec-a', interna: false, visivel_secretaria: true, numero: '0001/2026',
      servidor: { nome: 'Servidor A', cpf: '12345678901', chave_pix: '12345678901' }
    });
    await setDoc(doc(db, 'solicitacoes', 'antiga-saneada'), {
      servidor_id: 'servidor-a', secretaria_id: 'sec-a', interna: false, visivel_secretaria: true,
      servidor: { nome: 'Servidor A', cpf_mascara: '***.***.***-01' }, privacidade_migrada: true
    });
    await setDoc(doc(db, 'solicitacoes', 'saneada-secretaria'), {
      servidor_id: 'servidor-a', secretaria_id: 'sec-a', interna: false, visivel_secretaria: true,
      servidor: { nome: 'Servidor A', cpf_mascara: '***.***.***-01' }
    });
    await setDoc(doc(db, 'solicitacoes', 'solicitacao-sem-snapshot'), {
      servidor_id: 'servidor-a', secretaria_id: 'sec-a', interna: false, visivel_secretaria: true,
      servidor: { nome: 'Servidor A' }, privacidade_migrada: true
    });
    await setDoc(doc(db, 'solicitacoes_privado', 'antiga-com-dados'), {
      solicitacao_id: 'antiga-com-dados', servidor_id: 'servidor-a', secretaria_id: 'sec-a',
      cpf: '12345678901', chave_pix: '12345678901'
    });
    await setDoc(doc(db, 'solicitacoes', 'oculta-secretaria'), {
      servidor_id: 'servidor-a', secretaria_id: 'sec-a', interna: true, visivel_secretaria: false,
      numero: '0002/2026', servidor: { nome: 'Servidor A' }, privacidade_migrada: true
    });
    await setDoc(doc(db, 'solicitacoes_privado', 'oculta-secretaria'), {
      solicitacao_id: 'oculta-secretaria', servidor_id: 'servidor-a', secretaria_id: 'sec-a',
      cpf: '12345678901'
    });
    await setDoc(doc(db, 'solicitacoes_privado', 'outra-secretaria'), {
      solicitacao_id: 'outra-secretaria', servidor_id: 'servidor-b', secretaria_id: 'sec-b',
      cpf: '10987654321', chave_pix: '10987654321'
    });
  });

  const db = uid => env.authenticatedContext(uid).firestore();

  // CPF/Pix não podem permanecer no documento consultável da solicitação.
  await assertFails(getDoc(doc(db('consulta'), 'solicitacoes', 'antiga-com-dados')));
  await assertFails(updateDoc(doc(db('operador'), 'solicitacoes', 'antiga-com-dados'), {
    privacidade_migrada: true
  }));
  await assertSucceeds(getDoc(doc(db('consulta'), 'solicitacoes', 'antiga-saneada')));
  await assertFails(getDocs(collection(db('consulta'), 'solicitacoes')));
  await assertSucceeds(getDocs(query(
    collection(db('consulta'), 'solicitacoes'),
    where('privacidade_migrada', '==', true)
  )));
  await assertFails(getDoc(doc(db('consulta'), 'solicitacoes_privado', 'antiga-com-dados')));
  await assertSucceeds(getDoc(doc(db('operador'), 'solicitacoes_privado', 'antiga-com-dados')));
  await assertSucceeds(getDoc(doc(db('secretaria-a'), 'solicitacoes_privado', 'antiga-com-dados')));
  await assertFails(getDoc(doc(db('secretaria-a'), 'solicitacoes_privado', 'outra-secretaria')));
  await assertFails(getDoc(doc(db('secretaria-a'), 'solicitacoes_privado', 'oculta-secretaria')));
  await assertSucceeds(getDoc(doc(db('secretaria-a'), 'solicitacoes_privado', 'solicitacao-sem-snapshot')));
  await assertFails(getDocs(collection(db('operador'), 'solicitacoes_privado')));
  await assertSucceeds(setDoc(doc(db('operador'), 'solicitacoes_privado', 'antiga-saneada'), {
    solicitacao_id: 'antiga-saneada', servidor_id: 'servidor-a', secretaria_id: 'sec-a',
    cpf: '12345678901'
  }));
  await assertSucceeds(setDoc(doc(db('secretaria-a'), 'solicitacoes_privado', 'saneada-secretaria'), {
    solicitacao_id: 'saneada-secretaria', servidor_id: 'servidor-a', secretaria_id: 'sec-a',
    chave_pix: '12345678901'
  }));
  await assertFails(setDoc(doc(db('secretaria-a'), 'solicitacoes_privado', 'oculta-secretaria'), {
    solicitacao_id: 'oculta-secretaria', servidor_id: 'servidor-a', secretaria_id: 'sec-a',
    cpf: '12345678901'
  }));

  // Cadastro público legado também fica oculto ao perfil consulta até a migração.
  await assertFails(getDoc(doc(db('consulta'), 'servidores', 'servidor-legado')));
  await assertSucceeds(getDoc(doc(db('consulta'), 'servidores', 'servidor-saneado')));
  await assertFails(getDocs(collection(db('consulta'), 'servidores')));
  await assertSucceeds(getDocs(query(
    collection(db('consulta'), 'servidores'),
    where('privacidade_migrada', '==', true)
  )));
  await assertSucceeds(getDoc(doc(db('operador'), 'servidores', 'servidor-legado')));
  await assertFails(updateDoc(doc(db('operador'), 'servidores', 'servidor-legado'), {
    privacidade_migrada: true
  }));

  // CPF e Pix integrais não ficam acessíveis ao perfil de consulta.
  await assertFails(getDoc(doc(db('consulta'), 'servidores_privado', 'servidor-a')));
  await assertSucceeds(getDoc(doc(db('secretaria-a'), 'servidores_privado', 'privado-inexistente')));
  await assertSucceeds(getDoc(doc(db('secretaria-a'), 'cpfs', '00000000000')));
  await assertFails(getDoc(doc(db('consulta'), 'cpfs', '12345678901')));

  // Contabilidade/RH mantêm acesso funcional; Secretaria só acessa a própria pasta.
  await assertSucceeds(getDoc(doc(db('operador'), 'servidores_privado', 'servidor-a')));
  await assertSucceeds(getDoc(doc(db('rh'), 'servidores_privado', 'servidor-a')));
  await assertSucceeds(getDoc(doc(db('secretaria-a'), 'servidores_privado', 'servidor-a')));
  await assertFails(getDoc(doc(db('secretaria-a'), 'servidores_privado', 'servidor-b')));
  await assertFails(getDoc(doc(db('secretaria-a'), 'servidores', 'motorista-legado')));
  await assertSucceeds(getDoc(doc(db('secretaria-a'), 'servidores', 'motorista-saneado')));
  await assertFails(getDocs(query(collection(db('secretaria-a'), 'servidores'), where('motorista', '==', true))));
  await assertSucceeds(getDocs(query(
    collection(db('secretaria-a'), 'servidores'),
    where('motorista', '==', true), where('privacidade_migrada', '==', true)
  )));
  await assertSucceeds(getDoc(doc(db('secretaria-a'), 'cpfs', '12345678901')));
  await assertFails(getDoc(doc(db('secretaria-a'), 'cpfs', '10987654321')));
  await assertFails(getDocs(collection(db('operador'), 'cpfs')));

  // O índice de CPF só aceita o vínculo mínimo com um servidor da própria secretaria.
  await assertFails(setDoc(doc(db('secretaria-a'), 'cpfs', '11111111111'), {
    servidor_id: 'servidor-b'
  }));
  const secretariaA = db('secretaria-a');
  const cadastro = writeBatch(secretariaA);
  cadastro.set(doc(secretariaA, 'servidores_privado', 'servidor-novo'), {
    secretaria_id: 'sec-a', cpf: '11111111111'
  });
  cadastro.set(doc(secretariaA, 'cpfs', '11111111111'), { servidor_id: 'servidor-novo' });
  await assertSucceeds(cadastro.commit());
  await assertFails(setDoc(doc(db('operador'), 'cpfs', '123'), {
    servidor_id: 'servidor-a'
  }));
  await assertFails(setDoc(doc(db('operador'), 'cpfs', '22222222222'), {
    servidor_id: 'servidor-inexistente'
  }));

  // Logs aceitam apenas o próprio UID, estrutura conhecida e timestamp do servidor.
  await assertSucceeds(setDoc(doc(db('operador'), 'logs', 'log-valido'), {
    uid: 'operador', nome: 'Operador', acao: 'solicitacao.criar',
    detalhe: { numero: '0001/2026' }, em: serverTimestamp()
  }));
  await assertFails(setDoc(doc(db('operador'), 'logs', 'uid-alheio'), {
    uid: 'admin', nome: 'Admin', acao: 'solicitacao.criar',
    detalhe: {}, em: serverTimestamp()
  }));
  await assertFails(setDoc(doc(db('operador'), 'logs', 'campo-extra'), {
    uid: 'operador', nome: 'Operador', acao: 'solicitacao.criar',
    detalhe: {}, em: serverTimestamp(), cpf: '12345678901'
  }));
  await assertFails(setDoc(doc(db('operador'), 'logs', 'sem-hora-servidor'), {
    uid: 'operador', nome: 'Operador', acao: 'solicitacao.criar',
    detalhe: {}, em: new Date()
  }));
  await assertFails(setDoc(doc(db('operador'), 'logs', 'fiscal-nao-admin'), {
    uid: 'operador', nome: 'Operador', acao: 'fiscal.aliquotas',
    detalhe: {}, em: serverTimestamp()
  }));
  await assertSucceeds(setDoc(doc(db('admin'), 'logs', 'fiscal-admin'), {
    uid: 'admin', nome: 'Administrador', acao: 'fiscal.aliquotas',
    detalhe: {}, em: serverTimestamp()
  }));

  // Cadastro antigo: a secretaria completa o Pix no próprio cadastro, sem migrar e sem mexer no CPF.
  await assertSucceeds(setDoc(doc(db('secretaria-a'), 'servidores', 'pix-legado'),
    { chave_pix: 'enf@saude.mg', tem_pix: true, pix_tipo: 'email' }, { merge: true }));
  await assertFails(setDoc(doc(db('secretaria-a'), 'servidores', 'pix-legado'), { cpf: '52998224725' }, { merge: true }));
  await assertFails(setDoc(doc(db('secretaria-b'), 'servidores', 'pix-legado'), { chave_pix: 'x@y.z' }, { merge: true }));
  // Contabilidade edita cadastro antigo (antes a regra lia um campo ausente e negava tudo).
  await assertSucceeds(setDoc(doc(db('operador'), 'servidores', 'pix-legado'),
    { chave_pix: 'contab@pref.mg', tem_pix: true }, { merge: true }));
  await assertFails(setDoc(doc(db('operador'), 'servidores', 'pix-legado'), { cpf: '52998224725' }, { merge: true }));
  // Cadastro migrado com chave no cadastro público continua barrado.
  await assertFails(setDoc(doc(db('secretaria-a'), 'servidores', 'servidor-saneado'), { chave_pix: 'x@y.z' }, { merge: true }));
  // Servidor sem área privada (sem CPF): a secretaria cria só a chave Pix, com a secretaria do servidor.
  await assertFails(setDoc(doc(db('secretaria-b'), 'servidores_privado', 'pix-sem-privado'), { chave_pix: 'x@y.z', secretaria_id: 'sec-a' }));
  await assertFails(setDoc(doc(db('secretaria-a'), 'servidores_privado', 'pix-sem-privado'), { chave_pix: 'x@y.z', secretaria_id: 'sec-b' }));
  await assertFails(setDoc(doc(db('secretaria-a'), 'servidores_privado', 'pix-sem-privado'), { chave_pix: 'x@y.z', secretaria_id: 'sec-a', nome: 'campo a mais' }));
  await assertSucceeds(setDoc(doc(db('secretaria-a'), 'servidores_privado', 'pix-sem-privado'), { chave_pix: 'x@y.z', secretaria_id: 'sec-a' }));

  console.log('Firestore Rules: todos os cenários de segurança passaram.');
} finally {
  await env.cleanup();
}
