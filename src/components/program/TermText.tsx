import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useServiceTerm } from '@/hooks/useProgramStatus';
import { CONTACT_EMAIL, contactLink } from '@/lib/program';

/** Texto do termo ou da política, direto da versão em vigor. */
export function TermText({ kind }: { kind: 'term' | 'privacy' }) {
  const { data, isLoading, refetch } = useServiceTerm();

  if (isLoading) return <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />;
  if (!data) {
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p>
          Não foi possível abrir o texto. Tente de novo ou escreva para{' '}
          <a className="text-primary underline" href={contactLink('Termo e privacidade')}>{CONTACT_EMAIL}</a>.
        </p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>Tentar de novo</Button>
      </div>
    );
  }

  const sections = kind === 'term' ? data.sections : data.privacy_sections;
  return (
    <div className="space-y-5">
      {sections.map((section) => (
        <section key={section.title} className="space-y-2">
          <h3 className="font-semibold text-foreground">{section.title}</h3>
          {section.body.map((text) => (
            <p key={text} className="text-sm text-muted-foreground leading-relaxed">{text}</p>
          ))}
        </section>
      ))}
    </div>
  );
}
