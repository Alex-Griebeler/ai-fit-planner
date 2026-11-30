import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useProgramStatus } from '@/hooks/useProgramStatus';
import { CONTACT_EMAIL, SALES_PAGE, contactLink, formatDate } from '@/lib/program';
import { ProgramScreen } from './ProgramScreen';
import { TermAcceptance } from './TermAcceptance';

/** Compra → aceite → triagem → app. Contas antigas e treinador passam direto. */
export function ProgramGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { user } = useAuth();
  const { status, isLoading, isFetching, refetch } = useProgramStatus();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center" role="status" aria-label="Carregando">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const retry = (
    <Button variant="outline" className="w-full h-12" onClick={() => refetch()} disabled={isFetching}>
      {isFetching && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
      Conferir de novo
    </Button>
  );
  const writeUs = (subject: string) => (
    <Button variant="gradient" className="w-full h-12" asChild>
      <a href={contactLink(subject)}>Escrever para {CONTACT_EMAIL}</a>
    </Button>
  );
  const buy = (
    <Button variant="outline" className="w-full h-12" asChild>
      <a href={SALES_PAGE}>Ver o treino</a>
    </Button>
  );

  if (!status) {
    return (
      <ProgramScreen title="Não foi possível abrir a sua conta">
        <p className="text-muted-foreground">Confira a internet e tente de novo.</p>
        {retry}
      </ProgramScreen>
    );
  }
  if (!status.uses_program) return <>{children}</>;

  switch (status.code) {
    case 'EMAIL_NAO_CONFIRMADO':
      return (
        <ProgramScreen title="Confirme o seu e-mail">
          <p className="text-muted-foreground">Abra o link que enviamos para <strong className="text-foreground">{user?.email}</strong>.</p>
          {retry}
        </ProgramScreen>
      );
    case 'COMPRA_NAO_LIBERADA':
      return (
        <ProgramScreen title="Ainda não encontramos a sua compra">
          <p className="text-muted-foreground">
            Você entrou com <strong className="text-foreground">{user?.email}</strong>. Use o mesmo e-mail da compra. Se já é
            esse, escreva para a gente.
          </p>
          {writeUs('Minha compra não apareceu no app')}
          {retry}
          {buy}
        </ProgramScreen>
      );
    case 'COMPRA_CANCELADA':
      return (
        <ProgramScreen title="Esta compra foi cancelada">
          <p className="text-muted-foreground">Se foi um engano, escreva para a gente.</p>
          {writeUs('Compra cancelada')}
          {buy}
        </ProgramScreen>
      );
    case 'ACESSO_ENCERRADO':
      return (
        <ProgramScreen title="Seu acesso de 60 dias terminou">
          <p className="text-muted-foreground">O acesso foi até {formatDate(status.expires_at)}.</p>
          {buy}
        </ProgramScreen>
      );
    case 'TERMO_PENDENTE':
      return <TermAcceptance />;
  }

  // treino pedido ou entregue: o questionário não reabre (troca de exercício é por e-mail)
  if (status.plan_id && location.pathname === '/onboarding') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}
