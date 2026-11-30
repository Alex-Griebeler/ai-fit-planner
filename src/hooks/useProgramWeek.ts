import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { getProgramWeek, getWeekInstruction, getWeekPhase, programWeekStart, type ProgramBlock } from '@/lib/programWeek';

/** Parte do treino vendido (1 = semanas 1 a 4, 2 = semanas 5 a 8) e quando ela foi liberada. */
export interface ProgramWeekBlock {
  block?: ProgramBlock;
  block_started_at?: string | null;
}

/**
 * Semana atual do programa de 8 semanas para um plano.
 * Treino vendido: conta da entrega de cada parte. Plano antigo: do primeiro treino feito nele.
 */
export function useProgramWeek(planId: string | null | undefined, progressionPlan: unknown, part?: ProgramWeekBlock | null) {
  const block = part?.block;
  const fromDelivery = !!(block && part?.block_started_at);
  const { data: firstSessionAt = null, isLoading } = useQuery({
    queryKey: ['program-week-start', planId],
    enabled: !!planId && !fromDelivery,
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('workout_sessions')
        .select('started_at')
        .eq('workout_plan_id', planId!)
        .eq('status', 'completed')
        .order('started_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data?.started_at ?? null;
    },
  });

  const programWeek = getProgramWeek(programWeekStart(part, firstSessionAt), new Date(), block);
  return {
    ...programWeek,
    fromDelivery,
    isLoading: fromDelivery ? false : isLoading,
    instruction: getWeekInstruction(progressionPlan, programWeek.week, block),
    phase: getWeekPhase(progressionPlan, programWeek.week, block),
  };
}
