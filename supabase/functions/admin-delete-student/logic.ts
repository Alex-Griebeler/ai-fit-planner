// Exclusão de conta a pedido da aluna, confirmada pelo treinador.
// 1) o banco apaga os dados do app (admin_delete_student, que confere o pedido e o e-mail);
// 2) a conta de login sai pela API de administração do Supabase.
// Se o passo 2 falhar, repetir é seguro: o banco reconhece que os dados já saíram.

export interface DeleteInput {
  isAdmin: boolean;
  userId: string;
  email: string;
}

export interface DeleteOps {
  /** devolve a mensagem de erro do banco, ou null */
  deleteAppData: (userId: string, email: string) => Promise<string | null>;
  /** devolve a mensagem de erro da API, ou null */
  deleteLogin: (userId: string) => Promise<string | null>;
}

export interface DeleteResult {
  status: number;
  body: { ok?: true; error?: string };
}

export async function deleteStudent(input: DeleteInput, ops: DeleteOps): Promise<DeleteResult> {
  if (!input.isAdmin) return { status: 403, body: { error: "Acesso restrito ao treinador" } };
  const userId = (input.userId ?? "").trim();
  const email = (input.email ?? "").trim();
  if (!userId || !email) return { status: 400, body: { error: "Informe a conta e o e-mail" } };

  const dataError = await ops.deleteAppData(userId, email);
  if (dataError) return { status: 400, body: { error: dataError } };

  const loginError = await ops.deleteLogin(userId);
  if (loginError) {
    console.error("[admin-delete-student] conta de login não apagada:", loginError);
    return { status: 502, body: { error: "Os dados do app foram apagados, mas a conta de login não. Tente excluir de novo." } };
  }
  return { status: 200, body: { ok: true } };
}
