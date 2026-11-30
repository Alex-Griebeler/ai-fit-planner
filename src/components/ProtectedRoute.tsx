import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { Loader2 } from 'lucide-react';
import { ProgramGate } from '@/components/program/ProgramGate';

interface ProtectedRouteProps {
  children: React.ReactNode;
  /** false só em "Meus dados", que abre mesmo com o acesso fechado */
  checkProgram?: boolean;
}

export function ProtectedRoute({ children, checkProgram = true }: ProtectedRouteProps) {
  const { session, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!session) {
    // Redirect to login, but save the intended destination
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return checkProgram ? <ProgramGate>{children}</ProgramGate> : <>{children}</>;
}
