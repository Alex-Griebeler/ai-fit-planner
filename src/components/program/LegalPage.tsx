import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useServiceTerm } from '@/hooks/useProgramStatus';
import { PROGRAM_NAME } from '@/lib/program';
import { TermText } from './TermText';

/** Termo ou política em vigor, o mesmo texto que fica registrado no aceite. */
export function LegalPage({ kind }: { kind: 'term' | 'privacy' }) {
  const { data } = useServiceTerm();
  return (
    <div className="min-h-screen bg-background">
      <main className="max-w-2xl mx-auto px-4 py-6 pb-24 space-y-6">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" asChild>
            <Link to="/" aria-label="Voltar"><ArrowLeft className="w-5 h-5" /></Link>
          </Button>
          <span className="text-sm text-muted-foreground">{PROGRAM_NAME}</span>
        </div>
        <div>
          <h1 className="text-2xl font-display font-bold">
            {kind === 'term' ? 'Termo do serviço' : 'Política de Privacidade'}
          </h1>
          {data && (
            <p className="text-sm text-muted-foreground mt-1">
              Versão {data.version} · {data.effective_at.split('-').reverse().join('/')}
            </p>
          )}
        </div>
        <TermText kind={kind} />
      </main>
    </div>
  );
}
