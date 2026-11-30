// Programa de 8 semanas: em que semana a aluna está e qual é a orientação dessa semana.
// A semana conta pelo calendário, a partir do primeiro treino feito neste plano.

export const PROGRAM_WEEKS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ProgramWeek {
  /** false enquanto ela ainda não fez o primeiro treino do plano */
  started: boolean;
  /** semana atual, de 1 a 8 */
  week: number;
  /** true depois do fim da semana 8 */
  finished: boolean;
}

/** Treino vendido: parte 1 = semanas 1 a 4; parte 2 = semanas 5 a 8. Sem parte: plano antigo, de 1 a 8. */
export type ProgramBlock = 1 | 2 | null | undefined;

const localDay = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
const brasiliaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const brasiliaDay = (d: Date) => {
  const [y, m, day] = brasiliaDate.format(d).split('-').map(Number);
  return Date.UTC(y, m - 1, day);
};

export function getProgramWeek(
  firstSessionAt: string | null | undefined,
  now: Date = new Date(),
  block?: ProgramBlock,
): ProgramWeek {
  const firstWeek = block === 2 ? 5 : 1;
  const lastWeek = block === 1 ? 4 : PROGRAM_WEEKS;
  const notStarted = { started: false, week: firstWeek, finished: false };
  if (!firstSessionAt) return notStarted;
  const start = new Date(firstSessionAt);
  if (Number.isNaN(start.getTime())) return notStarted;
  // conta por dia do calendário, para a semana virar no mesmo dia da semana em que começou.
  // Treino vendido: no horário de Brasília, como o servidor que trava a semana 5. Plano antigo: no fuso do aparelho, como antes.
  const calendarDay = block ? brasiliaDay : localDay;
  const days = Math.max(0, Math.round((calendarDay(now) - calendarDay(start)) / DAY_MS));
  const raw = Math.floor(days / 7) + firstWeek;
  return { started: true, week: Math.min(raw, lastWeek), finished: raw > lastWeek };
}

/**
 * De quando contar as semanas. Treino vendido: da entrega de cada parte (o acesso de 60 dias também conta dela).
 * Plano antigo: do primeiro treino feito nele, como antes.
 */
export function programWeekStart(
  part: { block?: ProgramBlock; block_started_at?: string | null } | null | undefined,
  firstSessionAt: string | null | undefined,
): string | null {
  if (part?.block && part.block_started_at) return part.block_started_at;
  return firstSessionAt ?? null;
}

/** Plano antigo precisa das 8 semanas; treino vendido recebe uma parte por vez. */
function weekText(progressionPlan: unknown, week: number, block: ProgramBlock): string | null {
  if (!progressionPlan || typeof progressionPlan !== 'object') return null;
  if (!block && !hasEightWeeks(progressionPlan)) return null;
  const text = (progressionPlan as Record<string, unknown>)[`week${week}`];
  return typeof text === 'string' && text.trim() ? text : null;
}

/** Texto da semana dentro do plano gerado (week1…week8). Planos antigos só têm texto corrido ou 4 semanas. */
/** Só planos com as 8 semanas escritas (week1…week8) usam a semana do programa. */
export function hasEightWeeks(progressionPlan: unknown): boolean {
  if (!progressionPlan || typeof progressionPlan !== 'object') return false;
  const plan = progressionPlan as Record<string, unknown>;
  return Array.from({ length: PROGRAM_WEEKS }, (_, i) => plan[`week${i + 1}`])
    .every((text) => typeof text === 'string' && text.trim().length > 0);
}

export function getWeekInstruction(progressionPlan: unknown, week: number, block?: ProgramBlock): string | null {
  const text = weekText(progressionPlan, week, block);
  if (!text) return null;
  // "Ciclo 1, semana 3 (intensificação): pare quando…" → só a orientação; o número da semana já está no título
  const body = text.replace(/^Ciclo\s*\d+,\s*semana\s*\d+\s*(\([^)]*\))?\s*:\s*/i, '').trim();
  return body.charAt(0).toUpperCase() + body.slice(1);
}

/** Nome curto da fase: "calibragem", "consolidação"… */
export function getWeekPhase(progressionPlan: unknown, week: number, block?: ProgramBlock): string | null {
  const text = weekText(progressionPlan, week, block);
  if (!text) return null;
  const match = text.match(/^Ciclo\s*\d+,\s*semana\s*\d+\s*\(([^)]*)\)/i);
  return match ? match[1].trim() : null;
}

const FREE_WEIGHT = /(barra|halter|anilha|kettlebell|peso livre)/i;
const MACHINE = /(m[aá]quina|cabo|polia|puxador|smith|placas|cross|cadeira|mesa|leg press|hack|crucifixo)/i;

/**
 * Reserva (repetições que ainda faria) da semana, pela regra do treinador:
 * semanas 1 e 5 → 2-3; 2 e 6 → 2; 3 e 7 → 1-2; 4 e 8 → 1 em máquina, cabo e isolado, 1-2 em peso livre multiarticular.
 * Iniciante: semanas de fase "base" (ciclo 1) ficam em 2-3; no ciclo 2 segue a escada. Plano sem as 8 semanas: null (mostra o que veio no plano).
 */
export function getWeekReserve(
  progressionPlan: unknown,
  week: number,
  exercise: { name?: string; equipment?: string; isCompound?: boolean },
  block?: ProgramBlock,
): string | null {
  if (!getWeekInstruction(progressionPlan, week, block)) return null;
  const phase = getWeekPhase(progressionPlan, week, block);
  if (phase && /base/i.test(phase)) return '2-3 RR'; // iniciante no ciclo 1
  const inCycle = ((week - 1) % 4) + 1;
  if (inCycle === 1) return '2-3 RR';
  if (inCycle === 2) return '2 RR';
  if (inCycle === 3) return '1-2 RR';
  const text = `${exercise.name ?? ''} ${exercise.equipment ?? ''}`;
  const freeCompound = exercise.isCompound !== false && FREE_WEIGHT.test(text) && !MACHINE.test(text);
  return freeCompound ? '1-2 RR' : '1 RR';
}
