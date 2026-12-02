import type { Explanation, Finding } from '../types';

/**
 * Explicações offline (sem IA): textos de referência por classe de vulnerabilidade, preenchidos com a função
 * e as linhas do achado. Usadas pelos motores `offline` e `demo` e como reserva quando a IA falha.
 */

function where(f: Finding): string {
  const fn = f.functionName ? `${f.functionName}()` : 'o contrato';
  const lines = f.lineStart === f.lineEnd ? `linha ${f.lineStart}` : `linhas ${f.lineStart}–${f.lineEnd}`;
  return `${fn} (${lines})`;
}

function fnName(f: Finding): string {
  return f.functionName ? `${f.functionName}()` : 'a função afetada';
}

const TEMPLATES: Record<string, (f: Finding) => Explanation> = {
  'SWC-107': (f) => ({
    summary: `${fnName(f)} envia ETH antes de atualizar o estado: um contrato atacante pode reentrar e sacar o mesmo saldo várias vezes.`,
    rootCause:
      `Em ${where(f)}, a chamada externa acontece antes da escrita de estado (violação de checks-effects-interactions). ` +
      'Durante a chamada, o destinatário executa código próprio (receive/fallback) e pode chamar a função de novo enquanto ' +
      'o saldo ainda não foi debitado — a checagem inicial passa outra vez.',
    attackScenario: [
      'O atacante implanta um contrato com um receive() malicioso e deposita uma pequena quantia.',
      `Chama ${fnName(f)}; o contrato envia o ETH e, com isso, executa o receive() do atacante.`,
      `Dentro do receive(), o atacante chama ${fnName(f)} de novo: o saldo ainda não foi debitado, então a checagem passa.`,
      'O ciclo se repete até esvaziar o contrato; só depois os débitos são aplicados.',
    ],
    fixStrategy:
      'Aplicar checks-effects-interactions — debitar o saldo antes da chamada externa — e adicionar uma trava de ' +
      'reentrância (nonReentrant) que verifique e marque o estado de execução.',
    references: ['SWC-107', 'The DAO (2016)', 'Padrão checks-effects-interactions'],
  }),
  'SWC-115': (f) => ({
    summary: `${fnName(f)} autoriza pelo tx.origin: qualquer contrato que o dono seja induzido a chamar pode agir em nome dele.`,
    rootCause:
      `Em ${where(f)}, a autorização compara tx.origin (quem assinou a transação) em vez de msg.sender (quem chamou o ` +
      'contrato). Numa cadeia de chamadas, tx.origin continua sendo o dono mesmo quando quem chama é um contrato malicioso.',
    attackScenario: [
      'O atacante publica um contrato-isca (ex.: "resgate de airdrop") que chama a função protegida da vítima.',
      'O dono é convencido por phishing a interagir com a isca e assina a transação.',
      'A isca chama a função protegida; como tx.origin é o dono, a checagem passa.',
      'A função executa a ação privilegiada (ex.: pagamento) em benefício do atacante.',
    ],
    fixStrategy: 'Autorizar por msg.sender (por exemplo, com um modificador onlyOwner) e nunca usar tx.origin para autenticação.',
    references: ['SWC-115', 'Documentação do Solidity: tx.origin'],
  }),
  'SWC-105/owner': (f) => ({
    summary: `${fnName(f)} troca o dono sem verificar quem chama: qualquer pessoa pode se tornar dona e usar as funções privilegiadas.`,
    rootCause:
      `Em ${where(f)}, a variável de dono é alterada por uma função pública sem controle de acesso. As demais proteções ` +
      '(como onlyOwner na retirada) passam a proteger quem o atacante quiser.',
    attackScenario: [
      `O atacante chama ${fnName(f)} passando o próprio endereço (ou o de um contrato seu).`,
      'Como não há checagem de quem chama, o contrato registra o atacante como novo dono.',
      'Na mesma transação, o atacante chama a função privilegiada (ex.: retirar toda a reserva).',
      'A proteção onlyOwner agora reconhece o atacante: os fundos saem do contrato.',
    ],
    fixStrategy: 'Restringir a troca de dono ao dono atual (modificador onlyOwner), validando também o novo endereço.',
    references: ['SWC-105', 'Controle de acesso (OWASP Smart Contract Top 10)'],
  }),
  'SWC-105': (f) => ({
    summary: `${fnName(f)} envia ETH para um destino arbitrário sem controle de acesso.`,
    rootCause: `Em ${where(f)}, qualquer pessoa pode acionar o envio de ETH do contrato para um endereço que ela escolhe.`,
    attackScenario: [
      `O atacante chama ${fnName(f)} indicando o próprio endereço como destino.`,
      'Como não há checagem de quem chama, o contrato envia o ETH.',
      'O atacante repete até esvaziar o contrato.',
    ],
    fixStrategy: 'Restringir a função a quem tem autorização (ex.: onlyOwner) ou limitar o valor ao saldo registrado de quem chama.',
    references: ['SWC-105'],
  }),
  'SWC-106': (f) => ({
    summary: `${fnName(f)} permite que qualquer pessoa execute selfdestruct.`,
    rootCause: `Em ${where(f)}, selfdestruct é alcançável sem controle de acesso: os fundos do contrato podem ser enviados a quem chamar.`,
    attackScenario: [
      `O atacante chama ${fnName(f)}.`,
      'selfdestruct envia todo o saldo do contrato para o destino indicado.',
    ],
    fixStrategy: 'Remover o selfdestruct ou restringi-lo a um papel autorizado (onlyOwner), de preferência com prazo de espera.',
    references: ['SWC-106'],
  }),
  'SWC-104': (f) => ({
    summary: `${fnName(f)} ignora o retorno de uma chamada de baixo nível.`,
    rootCause: `Em ${where(f)}, call/send devolve false em caso de falha em vez de reverter; o contrato segue como se tivesse dado certo.`,
    attackScenario: [
      'O destinatário faz a chamada falhar (ex.: reverte no receive()).',
      'O contrato não verifica o retorno e registra a operação como concluída, deixando o estado inconsistente.',
    ],
    fixStrategy: 'Capturar o booleano de retorno e exigir sucesso: (bool ok, ) = destino.call{...}(""); require(ok, "...").',
    references: ['SWC-104'],
  }),
  'SWC-116': (f) => ({
    summary: `${fnName(f)} toma decisões com base em block.timestamp.`,
    rootCause: `Em ${where(f)}, a condição depende do horário do bloco, que o produtor do bloco pode ajustar dentro de uma margem.`,
    attackScenario: ['O produtor do bloco ajusta o timestamp dentro da margem permitida para satisfazer (ou não) a condição.'],
    fixStrategy: 'Usar margens de tolerância compatíveis com a manipulação possível ou outra fonte de tempo/aleatoriedade.',
    references: ['SWC-116'],
  }),
};

export function explainOffline(finding: Finding): Explanation {
  const key = finding.swcId === 'SWC-105' && /dono|owner|posse/i.test(finding.title) ? 'SWC-105/owner' : finding.swcId;
  const template = TEMPLATES[key];
  if (template) return template(finding);
  return {
    summary: `${finding.title}.`,
    rootCause: `Trecho afetado: ${where(finding)}. Não há explicação de referência offline para ${finding.swcId}.`,
    attackScenario: [],
    fixStrategy: 'Revisar o trecho com um auditor ou usar o motor de IA para uma explicação detalhada.',
    references: [finding.swcId],
  };
}
