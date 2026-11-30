import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MyDataPanel } from '@/components/program/MyDataPanel';

/** Fica aberta mesmo sem compra, sem aceite ou depois do fim do acesso. */
export default function MyData() {
  return (
    <div className="min-h-screen bg-background">
      <main className="max-w-md mx-auto px-4 py-6 pb-24 space-y-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" asChild>
            <Link to="/dashboard" aria-label="Voltar"><ArrowLeft className="w-5 h-5" /></Link>
          </Button>
          <h1 className="text-xl font-bold">Meus dados</h1>
        </div>
        <MyDataPanel />
      </main>
    </div>
  );
}
