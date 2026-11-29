import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { getProgramWeek, getWeekInstruction, getWeekPhase } from '@/lib/programWeek';

/** Semana atual do programa de 8 semanas para um plano, contada do primeiro treino feito nele. */
export function useProgramWeek(planId: string | null | undefined, progressionPlan: unknown) {
  const { data: firstSessionAt = null, isLoading } = useQuery({
    queryKey: ['program-week-start', planId],
    enabled: !!planId,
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

  const programWeek = getProgramWeek(firstSessionAt);
  return {
    ...programWeek,
    isLoading,
    instruction: getWeekInstruction(progressionPlan, programWeek.week),
    phase: getWeekPhase(progressionPlan, programWeek.week),
  };
}
