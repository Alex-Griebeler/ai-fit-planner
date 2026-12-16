// Treino de Hipertrofia em 8 Semanas: textos, contato e situação da conta.

export const PROGRAM_NAME = 'Treino de Hipertrofia em 8 Semanas';
export const TRAINER_NAME = 'Alex Griebeler';
export const CONTACT_EMAIL = 'alex@fabrikbrasil.com';
export const SALES_PAGE = 'https://alex-griebeler.github.io/treino-hipertrofia-8-semanas/';

export interface ProgramStatus {
  /** false nas contas que já existiam antes da venda: seguem como antes */
  uses_program: boolean;
  /** null = liberada; senão, o que falta */
  code: string | null;
  term_version?: string | null;
  delivered_at?: string | null;
  expires_at?: string | null;
  plan_id?: string | null;
  plan_status?: string | null;
  block?: 1 | 2 | null;
  block_valid_until?: string | null;
  block2_requested_at?: string | null;
  can_request_block2?: boolean;
  deletion_requested_at?: string | null;
}

export interface TermSection {
  title: string;
  body: string[];
}

const MESSAGES: Record<string, string> = {
  COMPRA_NAO_LIBERADA: 'Não encontramos uma compra liberada para esta conta.',
  EMAIL_NAO_CONFIRMADO: 'Não encontramos uma compra liberada para esta conta.',
  COMPRA_CANCELADA: 'Esta compra foi cancelada.',
  ACESSO_ENCERRADO: 'O acesso de 60 dias terminou.',
  TERMO_PENDENTE: 'Falta aceitar o termo.',
  TRIAGEM_PENDENTE: 'Falta responder à triagem de saúde.',
  TRIAGEM_BLOQUEADA: 'O treino aguarda a liberação médica.',
  TREINO_JA_ENTREGUE: 'O treino já foi entregue.',
  LIMITE_RASCUNHOS: 'O treino já está com o treinador.',
};

/** Troca os códigos do servidor por texto. As frases que já vêm prontas passam direto. */
export function programErrorMessage(error: unknown): string {
  const raw = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
  return MESSAGES[raw] ?? (raw || 'Não foi possível concluir. Tente de novo.');
}

/** Frases do banco quando o treino vendido não pode começar. Outros erros: null. */
export function sessionBlockedMessage(message: string): string | null {
  if (MESSAGES[message]) return MESSAGES[message];
  return /semanas 5 a 8 abrem|prazo deste treino|acesso a este treino/i.test(message) ? message : null;
}

export function contactLink(subject: string): string {
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  return new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  return new Date(value).toLocaleString('pt-BR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
  });
}

/** Situação da triagem no painel (par_q_state do banco). */
export function parQStateLabel(state: string | null | undefined): string {
  switch (state) {
    case 'ok': return 'em dia';
    case 'missing': return 'falta responder';
    case 'blocked': return 'aguarda liberação médica';
    default: return 'não foi possível conferir';
  }
}

export interface LoadEntry {
  workout_day: string;
  exercise_name: string;
  load_value: string;
  load_date: string;
}

/** Junta as cargas por dia e exercício, sem tirar nenhuma e na ordem recebida. */
export function groupLoads(entries: LoadEntry[]): Array<{ day: string; exercise: string; entries: LoadEntry[] }> {
  const groups = new Map<string, { day: string; exercise: string; entries: LoadEntry[] }>();
  for (const entry of entries) {
    const key = JSON.stringify([entry.workout_day, entry.exercise_name]);
    const group = groups.get(key) ?? { day: entry.workout_day, exercise: entry.exercise_name, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()];
}
