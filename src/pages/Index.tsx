import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import alexPhoto from '@/assets/alex-griebeler.webp';
import { PROGRAM_NAME, SALES_PAGE, TRAINER_NAME } from '@/lib/program';

const steps = [
  { title: 'Você cria a sua senha', text: 'Depois que a sua compra for liberada, toque em "Primeiro acesso" e use o e-mail da compra.' },
  { title: 'Você responde o questionário', text: 'Conta os seus dias, o tempo, o objetivo e o que te incomoda, e responde uma triagem de saúde.' },
  { title: 'Eu aprovo o seu plano', text: 'Em até 48 horas depois do questionário completo e da triagem de saúde aprovada, o seu treino aparece liberado no celular.' },
];

const science = [
  {
    title: 'Séries na medida certa',
    text: 'O número de séries na semana faz diferença para ganhar músculo. No seu plano, essa conta considera os principais grupos musculares.',
  },
  {
    title: 'Um treino que cabe na sua semana',
    text: 'Adaptar o treino a cada pessoa pode ajudar na constância. O seu considera o seu objetivo, os seus dias e o seu tempo.',
  },
  {
    title: 'Um treino que evolui com você',
    text: 'As semanas seguem uma progressão planejada. No fim da semana 4, você pede o ajuste pelo app, e eu reviso e ajusto as semanas seguintes.',
  },
];

/** Entrada do app para quem já comprou. A venda fica na página de vendas. */
export default function Index() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="max-w-5xl mx-auto px-4 pb-12 sm:pb-20 space-y-12 lg:pt-16">
        <header className="lg:grid lg:grid-cols-[1.1fr_1fr] lg:items-center lg:gap-14">
          <div className="relative -mx-4 lg:order-2 lg:mx-0">
            <img
              src={alexPhoto}
              alt="Alex Griebeler sentado na academia Fabrik"
              width={1000}
              height={1196}
              className="h-[46svh] min-h-[300px] w-full object-cover object-[50%_12%] lg:h-auto lg:rounded-2xl"
            />
            <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-background to-transparent lg:hidden" />
          </div>

          <div className="relative -mt-14 space-y-6 lg:order-1 lg:mt-0">
            <div className="space-y-3">
              <h1 className="text-3xl sm:text-5xl font-display font-bold tracking-tight text-balance">{PROGRAM_NAME}</h1>
              <p className="text-lg text-foreground/90">Baseado em ciência e em 28 anos de prática.</p>
              <p className="text-base text-muted-foreground">Com o treinador {TRAINER_NAME}.</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <Button variant="gradient" size="lg" className="h-14 sm:min-w-[200px]" asChild>
                <Link to="/login?mode=primeiro-acesso">Primeiro acesso</Link>
              </Button>
              <Button variant="outline" size="lg" className="h-14 sm:min-w-[200px]" asChild>
                <Link to="/login">Já tenho senha</Link>
              </Button>
            </div>
          </div>
        </header>

        <section className="space-y-5" aria-labelledby="ciencia">
          <h2 id="ciencia" className="text-2xl font-display font-bold">Ciência e prática no mesmo treino</h2>
          <p className="max-w-3xl text-base leading-relaxed text-foreground/80">
            O seu treino é baseado em ciência e na minha prática: são{' '}
            <strong className="font-semibold text-foreground">28 anos</strong> e{' '}
            <strong className="font-semibold text-foreground">mais de 60.000 horas</strong> de atendimento, trabalhando
            com clientes de alto nível de exigência.
          </p>
          <h3 className="pt-2 font-semibold">O que isso muda no seu treino</h3>
          <div className="grid gap-3 lg:grid-cols-3">
            {science.map((item) => (
              <div key={item.title} className="rounded-xl border border-border bg-card p-4">
                <h4 className="font-semibold">{item.title}</h4>
                <p className="text-sm text-muted-foreground mt-1">{item.text}</p>
              </div>
            ))}
          </div>
        </section>

        <div className="space-y-12 lg:grid lg:grid-cols-2 lg:items-start lg:gap-14 lg:space-y-0">
        <section className="space-y-4" aria-labelledby="quem-monta">
          <h2 id="quem-monta" className="text-2xl font-display font-bold">Quem monta o seu treino</h2>
          <div className="space-y-3 text-base leading-relaxed text-foreground/80">
            <p>
              Sou <strong className="font-semibold text-foreground">{TRAINER_NAME}</strong>, formado desde 2002 pela Universidade Gama Filho, no Rio de Janeiro, e pós-graduado em musculação e
              treinamento de força.
            </p>
            <p>
              Sou proprietário da <strong className="font-semibold text-foreground">Fabrik</strong>, academia boutique no
              Lago Sul, em Brasília, e criador do método{' '}
              <strong className="font-semibold text-foreground">Back to Basics</strong>.
            </p>
            <p>Eu uso a ciência e a minha experiência para montar e aprovar o seu plano, com apoio de IA.</p>
          </div>
        </section>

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
        </div>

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
