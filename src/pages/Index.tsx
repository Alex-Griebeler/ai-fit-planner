import { Link } from 'react-router-dom';
import { Dumbbell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PROGRAM_NAME, SALES_PAGE, TRAINER_NAME } from '@/lib/program';

const steps = [
  { title: 'Você cria a sua conta', text: 'Use o mesmo e-mail da compra.' },
  { title: 'Você responde o questionário', text: 'Conta os seus dias, o tempo, o objetivo e o que te incomoda, e responde uma triagem de saúde.' },
  { title: 'Eu aprovo o seu plano', text: 'Em até 48 horas depois do questionário completo e da triagem de saúde aprovada, o seu treino aparece liberado no celular.' },
];

/** Entrada do app para quem já comprou. A venda fica na página de vendas. */
export default function Index() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="max-w-2xl mx-auto px-4 py-12 sm:py-20 space-y-10">
        <header className="space-y-4">
          <div className="w-14 h-14 rounded-2xl gradient-primary flex items-center justify-center">
            <Dumbbell className="w-7 h-7 text-primary-foreground" />
          </div>
          <h1 className="text-3xl sm:text-5xl font-display font-bold tracking-tight">{PROGRAM_NAME}</h1>
          <p className="text-lg text-muted-foreground">{TRAINER_NAME}, treinador há mais de 30 anos.</p>
        </header>

        <div className="flex flex-col sm:flex-row gap-3">
          <Button variant="gradient" size="lg" className="h-14 sm:min-w-[200px]" asChild>
            <Link to="/login?mode=signup">Criar minha conta</Link>
          </Button>
          <Button variant="outline" size="lg" className="h-14 sm:min-w-[200px]" asChild>
            <Link to="/login">Já tenho conta</Link>
          </Button>
        </div>

        <section className="space-y-3" aria-label="Como funciona">
          {steps.map((step, index) => (
            <div key={step.title} className="flex gap-4 rounded-xl border border-border bg-card p-4">
              <span className="text-lg font-bold text-primary">{index + 1}</span>
              <div>
                <h2 className="font-semibold">{step.title}</h2>
                <p className="text-sm text-muted-foreground mt-1">{step.text}</p>
              </div>
            </div>
          ))}
        </section>

        <p className="text-sm text-muted-foreground">
          Ainda não comprou? <a href={SALES_PAGE} className="text-primary underline">Ver o treino</a>
        </p>

        <footer className="flex gap-4 border-t border-border pt-6 text-sm text-muted-foreground">
          <Link to="/termos" className="hover:text-foreground">Termo do serviço</Link>
          <Link to="/privacidade" className="hover:text-foreground">Política de Privacidade</Link>
        </footer>
      </main>
    </div>
  );
}
