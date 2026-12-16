import { useEffect, useState } from 'react';
// Login page component
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Eye, EyeOff, Loader2, Dumbbell } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { CONTACT_EMAIL, PROGRAM_NAME, TRAINER_NAME, contactLink } from '@/lib/program';
import { toast } from 'sonner';
import { useHapticFeedback } from '@/hooks/useHapticFeedback';

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, signInWithGoogle, resetPassword } = useAuth();
  const haptic = useHapticFeedback();
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // 'signup' é o endereço antigo de "Criar minha conta"
  const mode = new URLSearchParams(location.search).get('mode');
  const isFirstAccess = mode === 'primeiro-acesso' || mode === 'signup';
  const isForgotPassword = mode === 'recuperar';
  const [loading, setLoading] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  // trocar de tela (inclusive com o "voltar" do navegador) recomeça o pedido do link
  useEffect(() => setResetSent(false), [location.key]);

  // Get the redirect destination from location state
  const from = (location.state as { from?: { pathname: string } })?.from?.pathname || '/dashboard';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    haptic.impact();
    
    setLoading(true);

    try {
      const { error } = await signIn(email, password);

      if (error) {
        toast.error(error.message, { duration: 4000 });
      } else {
        navigate(from, { replace: true });
      }
    } catch (err) {
      toast.error('Erro ao processar autenticação', { duration: 4000 });
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const { error } = await resetPassword(email);
      if (error) {
        toast.error(error.message, { duration: 4000 });
      } else {
        setResetSent(true);
      }
    } catch (err) {
      toast.error('Não foi possível pedir o link. Tente de novo.', { duration: 4000 });
    } finally {
      setLoading(false);
    }
  };

  const backToLogin = () => {
    navigate('/login', { state: location.state });
  };

  const handleGoogleLogin = async () => {
    setLoading(true);
    const { error } = await signInWithGoogle();
    if (error) {
      toast.error(error.message, { duration: 4000 });
      setLoading(false);
    }
    // OAuth will redirect, so we don't need to handle success here
  };

  // Primeiro acesso e recuperação de senha: o mesmo link, com textos diferentes
  if (isFirstAccess || isForgotPassword) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <div className="absolute inset-0 gradient-glow opacity-50" />
        
        <div className="flex-1 flex flex-col items-center justify-center px-4 relative">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-sm"
          >
            <div className="text-center mb-10">
              <div className="w-16 h-16 rounded-2xl gradient-primary flex items-center justify-center mx-auto mb-4">
                <Dumbbell className="w-8 h-8 text-primary-foreground" />
              </div>
              <h1 className="text-xl font-bold">
                {resetSent ? 'Confira o seu e-mail' : isFirstAccess ? 'Primeiro acesso' : 'Recuperar senha'}
              </h1>
              {!resetSent && (
                <p className="text-muted-foreground mt-2">
                  {isFirstAccess
                    ? 'Digite o e-mail da compra. Você vai receber um link para criar a sua senha.'
                    : 'Digite o seu e-mail para receber um link e criar uma nova senha.'}
                </p>
              )}
            </div>

            {resetSent ? (
              <div className="text-center space-y-4">
                <p className="text-foreground/90 break-words">
                  {isFirstAccess
                    ? <>Se a sua compra já foi liberada, o link vai para <strong>{email}</strong>.</>
                    : <>Se este e-mail tiver uma conta, o link vai para <strong>{email}</strong>.</>}
                </p>
                <p className="text-sm text-muted-foreground break-words">
                  Olhe também no spam. Se não chegar em alguns minutos, confira o e-mail e peça outro link ou escreva para{' '}
                  <a href={contactLink('Não recebi o link de acesso')} className="text-primary underline">{CONTACT_EMAIL}</a>.
                </p>
                <Button variant="gradient" className="w-full" onClick={() => setResetSent(false)}>
                  Pedir outro link
                </Button>
                <Button 
                  variant="outline" 
                  className="w-full"
                  onClick={backToLogin}
                >
                  Voltar ao login
                </Button>
              </div>
            ) : (
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <Input
                  type="email"
                  placeholder="E-mail"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={loading}
                />

                <Button 
                  variant="gradient" 
                  size="lg" 
                  className="w-full" 
                  type="submit"
                  disabled={loading || !email}
                >
                  {loading ? (
                    <Loader2 className="w-5 h-5 animate-spin mr-2" />
                  ) : null}
                  Receber o link
                </Button>

                <Button 
                  variant="ghost" 
                  className="w-full"
                  type="button"
                  onClick={backToLogin}
                  disabled={loading}
                >
                  Voltar ao login
                </Button>
                <p className="text-center text-sm text-muted-foreground">
                  <Link to="/privacidade" className="underline">Política de Privacidade</Link>
                </p>
              </form>
            )}
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* Background gradient */}
      <div className="absolute inset-0 gradient-glow opacity-50" />
      
      <div className="flex-1 flex flex-col items-center justify-center px-4 relative">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-sm"
        >
          {/* Logo */}
          <div className="text-center mb-10">
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 200, delay: 0.1 }}
              className="w-16 h-16 rounded-2xl gradient-primary flex items-center justify-center mx-auto mb-4"
            >
              <Dumbbell className="w-8 h-8 text-primary-foreground" />
            </motion.div>
            <h1 className="text-2xl font-display font-bold">{PROGRAM_NAME}</h1>
            <p className="text-muted-foreground mt-2">
              {TRAINER_NAME}
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Input
                type="email"
                placeholder="E-mail"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            <div>
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Senha"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pr-12"
                  required
                  disabled={loading}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                  disabled={loading}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showPassword ? (
                    <EyeOff className="w-5 h-5" />
                  ) : (
                    <Eye className="w-5 h-5" />
                  )}
                </button>
              </div>
            </div>

            <Button 
              variant="gradient" 
              size="lg" 
              className="w-full press-scale" 
              type="submit"
              disabled={loading}
              aria-label="Entrar na conta"
            >
              {loading ? (
                <Loader2 className="w-5 h-5 animate-spin mr-2" />
              ) : null}
              Entrar
            </Button>
          </form>

          {/* Forgot password link */}
          <div className="text-center mt-4">
            <Link
              to="/login?mode=recuperar"
              state={location.state}
              className="text-sm text-muted-foreground hover:text-primary transition-colors"
            >
              Esqueceu sua senha?
            </Link>
          </div>

          {/* Google Login - temporarily hidden */}
          {/* TODO: Re-enable when Google OAuth is properly configured */}

          <p className="text-center mt-6 text-muted-foreground">
            Comprou e ainda não tem senha?{' '}
            <Link to="/login?mode=primeiro-acesso" state={location.state} className="inline-block text-primary font-semibold hover:underline">
              Primeiro acesso
            </Link>
          </p>
        </motion.div>
      </div>
    </div>
  );
}
