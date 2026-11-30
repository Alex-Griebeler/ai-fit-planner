// Regras de entrega do Treino de Hipertrofia em 8 Semanas usadas pelo gerador.

export const PROGRAM_RULES_VERSION = "regras-alex-v2";

const CONTACT = "Escreva para alex@fabrikbrasil.com.";

export const PROGRAM_MESSAGES: Record<string, string> = {
  COMPRA_NAO_LIBERADA: `Não encontramos uma compra liberada para este e-mail. Entre com o e-mail usado na compra. Se já for esse, ${CONTACT.charAt(0).toLowerCase()}${CONTACT.slice(1)}`,
  COMPRA_CANCELADA: `Esta compra foi cancelada. ${CONTACT}`,
  ACESSO_ENCERRADO: "Seu acesso de 60 dias terminou.",
  TERMO_PENDENTE: "Leia e aceite o termo antes de continuar.",
  TRIAGEM_PENDENTE: "Responda à triagem de saúde antes de continuar.",
  TRIAGEM_BLOQUEADA: "Seu treino aguarda a liberação médica.",
  TREINO_JA_ENTREGUE: `Seu treino já foi entregue. Para trocar um exercício, ${CONTACT.charAt(0).toLowerCase()}${CONTACT.slice(1)}`,
  LIMITE_RASCUNHOS: `Seu treino já está com o treinador. Para corrigir uma resposta, ${CONTACT.charAt(0).toLowerCase()}${CONTACT.slice(1)}`,
};

export function programMessage(code: string | null | undefined): string {
  return PROGRAM_MESSAGES[code ?? ""] ?? `Não foi possível montar o treino agora. ${CONTACT}`;
}

/** Respostas guardadas no registro do atendimento. O nome fica só no perfil. */
export function programInputRecord(data: Record<string, unknown>): Record<string, unknown> {
  const { name: _name, ...rest } = data;
  return rest;
}
