// Uso: deno test --no-lock supabase/functions/admin-release-student
import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { type Account, type DbError, emailAlreadyExists, releaseStudent } from "./logic.ts";

const ACESSO = { id: "a1", email: "maria@teste.com" };
const MARCADA: Account = { user_id: "u1", delivery: true, blocked: false };
const ok = { trainerId: "t1", isTrainer: true, email: " Maria@Teste.com ", orderRef: " KW1 " };
const recusa = (message: string): DbError => ({ code: "P0001", message });

function cenario(o: {
  contas?: (Account | null)[]; erroBusca?: DbError;
  criar?: { userId?: string; alreadyExists?: boolean; error?: string }; erroGravar?: DbError;
} = {}) {
  const calls: string[] = [];
  const contas = [...(o.contas ?? [null])];
  return {
    calls,
    ops: {
      findAccount: async (email: string, order: string) => {
        calls.push(`buscar:${email}:${order}`);
        return o.erroBusca ? { error: o.erroBusca } : { account: contas.shift() ?? null };
      },
      createAccount: async (email: string) => { calls.push(`criar:${email}`); return o.criar ?? { userId: "novo" }; },
      grantAccess: async (userId: string, email: string, order: string, trainer: string) => {
        calls.push(`gravar:${userId}:${email}:${order}:${trainer}`);
        return o.erroGravar ? { error: o.erroGravar } : { access: ACESSO };
      },
    },
  };
}
const BUSCAR = "buscar:maria@teste.com:KW1";

Deno.test("só o treinador libera", async () => {
  for (const x of [{ ...ok, isTrainer: false }, { ...ok, trainerId: "" }]) {
    const c = cenario();
    assertEquals((await releaseStudent(x, c.ops)).status, 403);
    assertEquals(c.calls, []);
  }
});

Deno.test("e-mail e pedido são obrigatórios e precisam ser texto", async () => {
  for (const x of [{ email: " " }, { orderRef: " \t" }, { email: 5 }, { orderRef: null }, { orderRef: undefined }]) {
    const c = cenario();
    assertEquals((await releaseStudent({ ...ok, ...x }, c.ops)).status, 400);
    assertEquals(c.calls, []);
  }
});

Deno.test("sem conta: cria a conta e grava a compra com o treinador conferido", async () => {
  const c = cenario();
  assertEquals(await releaseStudent(ok, c.ops), { status: 200, body: { ok: true, access: ACESSO } });
  assertEquals(c.calls, [BUSCAR, "criar:maria@teste.com", "gravar:novo:maria@teste.com:KW1:t1"]);
});

Deno.test("conta nascida de uma compra é reaproveitada", async () => {
  const c = cenario({ contas: [MARCADA] });
  assertEquals((await releaseStudent(ok, c.ops)).status, 200);
  assertEquals(c.calls, [BUSCAR, "gravar:u1:maria@teste.com:KW1:t1"]);
});

Deno.test("conta antiga, do treinador ou criada por fora: para sem mudar nada", async () => {
  for (const conta of [{ ...MARCADA, delivery: false }, { ...MARCADA, blocked: true }]) {
    const c = cenario({ contas: [conta] });
    const r = await releaseStudent(ok, c.ops);
    assertEquals(r.status, 409);
    assertEquals(r.body.error, "Este e-mail já tem uma conta que precisa de análise. Nada foi liberado.");
    assertEquals(c.calls, [BUSCAR]);
  }
});

Deno.test("pedido recusado pelo banco: não cria conta e mostra o motivo", async () => {
  const c = cenario({ erroBusca: recusa("Este pedido já foi usado em outra conta") });
  assertEquals(await releaseStudent(ok, c.ops), { status: 409, body: { error: "Este pedido já foi usado em outra conta" } });
  assertEquals(c.calls, [BUSCAR]);
});

Deno.test("dois cliques: se o e-mail já existe, relê e só continua com a marca", async () => {
  const c = cenario({ contas: [null, MARCADA], criar: { alreadyExists: true } });
  assertEquals((await releaseStudent(ok, c.ops)).status, 200);
  assertEquals(c.calls, [BUSCAR, "criar:maria@teste.com", BUSCAR, "gravar:u1:maria@teste.com:KW1:t1"]);

  for (const conta of [null, { ...MARCADA, delivery: false }]) {
    const d = cenario({ contas: [null, conta], criar: { alreadyExists: true } });
    assertEquals((await releaseStudent(ok, d.ops)).status, 409);
    assertEquals(d.calls, [BUSCAR, "criar:maria@teste.com", BUSCAR]);
  }
});

Deno.test("falha ao criar a conta: nada é gravado", async () => {
  for (const criar of [{ error: "boom" }, {}]) {
    const c = cenario({ criar });
    const r = await releaseStudent(ok, c.ops);
    assertEquals(r, { status: 502, body: { error: "Não foi possível criar a conta. Nada foi liberado. Tente de novo." } });
    assertEquals(c.calls, [BUSCAR, "criar:maria@teste.com"]);
  }
});

Deno.test("falha ao gravar depois de criar a conta: repetir termina a liberação", async () => {
  const c = cenario({ erroGravar: { code: "08006", message: "connection failure at 10.0.0.1" } });
  const r = await releaseStudent(ok, c.ops);
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "Não foi possível confirmar a liberação. Tente de novo com o mesmo e-mail e o mesmo pedido.");
  const d = cenario({ contas: [MARCADA] });
  assertEquals((await releaseStudent(ok, d.ops)).status, 200);
});

Deno.test("erro interno do banco não aparece para o treinador", async () => {
  const c = cenario({ erroBusca: { code: "42883", message: "function does not exist" } });
  const r = await releaseStudent(ok, c.ops);
  assertEquals(r.status, 502);
  assertEquals(r.body.error?.includes("function"), false);
  assertEquals(c.calls, [BUSCAR]);
});

Deno.test("reconhece a resposta de e-mail já cadastrado", () => {
  assertEquals(emailAlreadyExists({ code: "email_exists" }), true);
  assertEquals(emailAlreadyExists({ code: "user_already_exists" }), true);
  assertEquals(emailAlreadyExists({ status: 422, message: "A user with this email address has already been registered" }), true);
  assertEquals(emailAlreadyExists({ status: 422, code: "validation_failed", message: "Invalid email" }), false);
  assertEquals(emailAlreadyExists({ status: 500, message: "Database error" }), false);
});
