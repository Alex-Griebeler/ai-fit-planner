import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import type { ProgramStatus, TermSection } from '@/lib/program';

export const programStatusKey = (userId: string | undefined) => ['program-status', userId];

/** Compra, aceite, triagem e treino da conta, conferidos no servidor. */
export function useProgramStatus() {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: programStatusKey(user?.id),
    enabled: !!user?.id,
    staleTime: 1000 * 30,
    queryFn: async (): Promise<ProgramStatus> => {
      const { data, error } = await supabase.rpc('my_program_status');
      if (error) throw error;
      const status = data as unknown as ProgramStatus | null;
      if (!status || typeof status.uses_program !== 'boolean') throw new Error('Resposta inválida');
      return status;
    },
  });
  return {
    status: query.data ?? null,
    usesProgram: query.data?.uses_program === true,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    refetch: query.refetch,
  };
}

export interface ServiceTerm {
  version: string;
  effective_at: string;
  sections: TermSection[];
  privacy_sections: TermSection[];
}

/** Termo e política em vigor (texto guardado no banco, o mesmo que fica registrado no aceite). */
export function useServiceTerm() {
  return useQuery({
    queryKey: ['service-term'],
    staleTime: 0,
    queryFn: async (): Promise<ServiceTerm> => {
      const { data, error } = await supabase
        .from('service_terms')
        .select('version, effective_at, sections, privacy_sections')
        .eq('is_current', true)
        .single();
      if (error) throw error;
      return data as unknown as ServiceTerm;
    },
  });
}
