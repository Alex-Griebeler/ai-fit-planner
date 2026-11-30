import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { programStatusKey, useServiceTerm } from '@/hooks/useProgramStatus';
import { programErrorMessage } from '@/lib/program';
import { ProgramScreen } from './ProgramScreen';
import { TermText } from './TermText';

/** Aceite do termo e autorização dos dados de saúde, antes de qualquer pergunta de saúde. */
export function TermAcceptance() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: term } = useServiceTerm();
  const [service, setService] = useState(false);
  const [health, setHealth] = useState(false);
  // o aceite vale para a versão que estava aberta quando as caixas foram marcadas
  const [readVersion, setReadVersion] = useState<string | null>(null);
  const versionChanged = !!readVersion && !!term && readVersion !== term.version;

  const mark = (set: (value: boolean) => void, value: boolean) => {
    if (versionChanged) {
      setService(false);
      setHealth(false);
    }
    setReadVersion(term?.version ?? null);
    set(value);
  };

  const accept = useMutation({
    retry: false,
    mutationFn: async () => {
      const { error } = await supabase.rpc('accept_service_terms', {
        p_version: readVersion!,
        p_accept_service: service,
        p_accept_health_data: health,
      });
      if (error) throw error;
      await queryClient.refetchQueries({ queryKey: programStatusKey(user?.id) });
    },
    onError: (error) => {
      toast.error(programErrorMessage(error));
      queryClient.invalidateQueries({ queryKey: ['service-term'] });
    },
  });

  return (
    <ProgramScreen title="Antes de começar">
      <p className="text-sm text-muted-foreground">Leia e aceite para responder o questionário.</p>

      <div className="rounded-xl border border-border bg-card p-4 max-h-[45vh] overflow-y-auto" tabIndex={0} aria-label="Termo do serviço">
        <h2 className="font-semibold mb-4">Termo do serviço{term ? ` (versão ${term.version})` : ''}</h2>
        <TermText kind="term" />
      </div>

      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <Checkbox
            id="accept-service"
            className="mt-0.5"
            checked={service && !versionChanged}
            disabled={!term}
            onCheckedChange={(checked) => mark(setService, checked === true)}
          />
          <label htmlFor="accept-service" className="text-sm leading-relaxed cursor-pointer">
            Li e aceito o termo do serviço{term ? ` (versão ${term.version})` : ''}.
          </label>
        </div>
        <div className="flex items-start gap-3">
          <Checkbox
            id="accept-health"
            className="mt-0.5"
            checked={health && !versionChanged}
            disabled={!term}
            onCheckedChange={(checked) => mark(setHealth, checked === true)}
          />
          <div className="text-sm leading-relaxed">
            <label htmlFor="accept-health" className="cursor-pointer">
              Autorizo o uso dos meus dados de saúde para montar e revisar o meu treino, inclusive com apoio de
              inteligência artificial, como explica a{' '}
            </label>
            <a href="/privacidade" target="_blank" rel="noreferrer" className="text-primary underline">
              política de privacidade
            </a>
            .
          </div>
        </div>
      </div>

      <Button
        variant="gradient"
        size="lg"
        className="w-full h-12"
        disabled={!service || !health || !readVersion || versionChanged || accept.isPending}
        onClick={() => accept.mutate()}
      >
        {accept.isPending && <Loader2 className="w-5 h-5 mr-2 animate-spin" />}
        Continuar
      </Button>
    </ProgramScreen>
  );
}
