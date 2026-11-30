import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { PROGRAM_NAME, TRAINER_NAME } from '@/lib/program';

/** Moldura das telas de entrada: marca no topo; "Meus dados" e "Sair" sempre à mão. */
export function ProgramScreen({ title, children }: { title: string; children: ReactNode }) {
  const navigate = useNavigate();
  const { signOut } = useAuth();

  return (
    <div className="min-h-screen bg-background px-4 py-8">
      <main className="max-w-md mx-auto space-y-5">
        <p className="text-xs text-muted-foreground">{PROGRAM_NAME} · {TRAINER_NAME}</p>
        <h1 className="text-2xl font-display font-bold text-foreground">{title}</h1>
        {children}
        <div className="flex items-center gap-4 pt-4 text-sm text-muted-foreground">
          <Link to="/meus-dados" className="underline hover:text-foreground">Meus dados</Link>
          <button
            type="button"
            className="underline hover:text-foreground"
            onClick={async () => {
              await signOut();
              navigate('/login', { replace: true });
            }}
          >
            Sair
          </button>
        </div>
      </main>
    </div>
  );
}
