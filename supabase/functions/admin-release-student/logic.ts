// Libera a compra: a conta da compradora nasce aqui, e a compra já nasce ligada a ela.
// 1) o banco confere o pedido e procura a conta pelo e-mail (release_find_account);
// 2) sem conta, o servidor cria uma, com a marca que só ele grava;
// 3) o banco confere tudo de novo, com travas, e grava a compra (release_program_access).
// Se o passo 3 falhar, repetir é seguro: a conta é reconhecida pela marca e não abre o treino sem a compra.

export interface Account {
  user_id: string;
  /** conta criada por esta função (marca em app_metadata) e com e-mail confirmado */
  delivery: boolean;
  /** conta antiga ou do treinador */
  blocked: boolean;
}

export interface DbError {
  code?: string;
  message: string;
}

export interface ReleaseInput {
  trainerId: string;
  isTrainer: boolean;
  email: unknown;
  orderRef: unknown;
}

export interface Access {
  id: string;
  email: string;
}

export interface ReleaseOps {
  findAccount: (email: string, orderRef: string) => Promise<{ account?: Account | null; error?: DbError }>;
  createAccount: (email: string) => Promise<{ userId?: string; alreadyExists?: boolean; error?: string }>;
  grantAccess: (
    userId: string, email: string, orderRef: string, trainerId: string,
  ) => Promise<{ access?: Access; error?: DbError }>;
}

export interface ReleaseResult {
  status: number;
  body: { ok?: true; access?: Access; error?: string };
}

const NEEDS_REVIEW = "Este e-mail já tem uma conta que precisa de análise. Nada foi liberado.";
const RETRY = "Não foi possível confirmar a liberação. Tente de novo com o mesmo e-mail e o mesmo pedido.";

const fail = (status: number, error: string): ReleaseResult => ({ status, body: { error } });

/** P0001 = recusa escrita por nós no banco (RAISE EXCEPTION). O resto é erro interno e só vai para o log. */
function dbFail(step: string, error: DbError): ReleaseResult {
  if (error.code === "P0001") return fail(409, error.message);
  console.error(`[admin-release-student] ${step}:`, error.code, error.message);
  return fail(502, RETRY);
}

export function emailAlreadyExists(error: { code?: string; status?: number; message?: string }): boolean {
  return error.code === "email_exists" || error.code === "user_already_exists" ||
    (error.status === 422 && /already (been )?registered/i.test(error.message ?? ""));
}

export async function releaseStudent(input: ReleaseInput, ops: ReleaseOps): Promise<ReleaseResult> {
  if (!input.isTrainer || !input.trainerId) return fail(403, "Acesso restrito ao treinador");
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const orderRef = typeof input.orderRef === "string" ? input.orderRef.trim() : "";
  if (!email || !orderRef) return fail(400, "Informe o e-mail e o número do pedido da Kiwify");

  const found = await ops.findAccount(email, orderRef);
  if (found.error) return dbFail("busca da conta", found.error);

  let account = found.account ?? null;
  let userId = account?.user_id;
  if (!account) {
    const created = await ops.createAccount(email);
    if (created.alreadyExists) {
      // outra liberação criou a conta ao mesmo tempo: relê e só continua se tiver a marca
      const again = await ops.findAccount(email, orderRef);
      if (again.error) return dbFail("nova busca da conta", again.error);
      account = again.account ?? null;
      if (!account) return fail(409, NEEDS_REVIEW);
      userId = account.user_id;
    } else if (created.error || !created.userId) {
      console.error("[admin-release-student] conta não criada:", created.error ?? "sem número da conta");
      return fail(502, "Não foi possível criar a conta. Nada foi liberado. Tente de novo.");
    } else {
      userId = created.userId;
    }
  }
  if (!userId || (account && (!account.delivery || account.blocked))) return fail(409, NEEDS_REVIEW);

  const granted = await ops.grantAccess(userId, email, orderRef, input.trainerId);
  if (granted.error) return dbFail("gravação da compra", granted.error);
  if (!granted.access) return fail(502, RETRY);
  return { status: 200, body: { ok: true, access: granted.access } };
}
