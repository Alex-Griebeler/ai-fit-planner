import { useProgramWeek, type ProgramWeekBlock } from '@/hooks/useProgramWeek';
import { PROGRAM_WEEKS } from '@/lib/programWeek';

interface ProgramWeekBannerProps {
  planId: string | null | undefined;
  progressionPlan: unknown;
  /** treino vendido: a parte em uso; plano antigo não tem */
  part?: ProgramWeekBlock | null;
  /** versão curta, para o topo do treino */
  compact?: boolean;
}

/** "Semana 3 de 8" com a orientação da semana. Só aparece em planos que têm as 8 semanas. */
export function ProgramWeekBanner({ planId, progressionPlan, part, compact = false }: ProgramWeekBannerProps) {
  const { week, finished, started, fromDelivery, instruction, phase, isLoading } = useProgramWeek(planId, progressionPlan, part);

  if (isLoading || !instruction) return null;

  if (finished && part?.block === 1) {
    return (
      <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
        <p className="text-sm font-semibold text-foreground">Você terminou as semanas 1 a 4</p>
        <p className="text-xs text-muted-foreground mt-1">
          As semanas 5 a 8 abrem depois do ajuste do treinador, pedido no Início.
        </p>
      </div>
    );
  }

  if (finished) {
    return (
      <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
        <p className="text-sm font-semibold text-foreground">Você concluiu as 8 semanas</p>
        <p className="text-xs text-muted-foreground mt-1">
          Fale com o seu treinador para montar o próximo ciclo.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">
          Semana {week} de {PROGRAM_WEEKS}
          {phase ? <span className="font-normal text-muted-foreground"> · {phase}</span> : null}
        </p>
        {!started && <span className="text-xs text-muted-foreground">começa no primeiro treino</span>}
      </div>
      {fromDelivery && week === 1 && (
        <p className="text-xs font-medium text-foreground mt-1">Comece nesta semana: as semanas contam a partir da entrega.</p>
      )}
      <div
        className="mt-2 flex gap-1"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={PROGRAM_WEEKS}
        aria-valuenow={week}
        aria-label={`Semana ${week} de ${PROGRAM_WEEKS}`}
      >
        {Array.from({ length: PROGRAM_WEEKS }, (_, i) => (
          <span
            key={i}
            className={`h-1.5 flex-1 rounded-full ${i < week ? 'bg-primary' : 'bg-muted'}`}
          />
        ))}
      </div>
      <p className={`text-muted-foreground mt-2 ${compact ? 'text-xs' : 'text-sm'}`}>{instruction}</p>
    </div>
  );
}
