// Uso: deno test --no-lock supabase/functions/admin-delete-student
import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { deleteStudent } from "./logic.ts";

const calls: string[] = [];
const ops = (o: { data?: string | null; auth?: string | null } = {}) => ({
  deleteAppData: async (userId: string, email: string) => { calls.push(`dados:${userId}:${email}`); return o.data ?? null; },
  deleteLogin: async (userId: string) => { calls.push(`login:${userId}`); return o.auth ?? null; },
});
const ok = { isAdmin: true, userId: "u1", email: " Maria@Teste.com " };

Deno.test("só o treinador apaga", async () => {
  calls.length = 0;
  assertEquals((await deleteStudent({ ...ok, isAdmin: false }, ops())).status, 403);
  assertEquals(calls, []);
});

Deno.test("pede a conta e o e-mail", async () => {
  calls.length = 0;
  assertEquals((await deleteStudent({ ...ok, userId: "" }, ops())).status, 400);
  assertEquals((await deleteStudent({ ...ok, email: "  " }, ops())).status, 400);
  assertEquals(calls, []);
});

Deno.test("se o banco recusa, a conta de login fica", async () => {
  calls.length = 0;
  const r = await deleteStudent(ok, ops({ data: "O e-mail digitado não confere com o da conta" }));
  assertEquals(r, { status: 400, body: { error: "O e-mail digitado não confere com o da conta" } });
  assertEquals(calls, ["dados:u1:Maria@Teste.com"]);
});

Deno.test("apaga os dados do app e depois a conta de login", async () => {
  calls.length = 0;
  assertEquals(await deleteStudent(ok, ops()), { status: 200, body: { ok: true } });
  assertEquals(calls, ["dados:u1:Maria@Teste.com", "login:u1"]);
});

Deno.test("se a conta de login não sai, avisa para tentar de novo", async () => {
  calls.length = 0;
  const r = await deleteStudent(ok, ops({ auth: "boom" }));
  assertEquals(r.status, 502);
  assertEquals(r.body.error, "Os dados do app foram apagados, mas a conta de login não. Tente excluir de novo.");
});
