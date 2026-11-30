import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { deleteStudent } from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !serviceKey || !anonKey) return json({ error: "Configuração do servidor incompleta" }, 500);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Faça login de novo" }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(authHeader.replace("Bearer ", ""));
  if (userError || !userData.user) return json({ error: "Faça login de novo" }, 401);

  const { data: isAdmin } = await admin.rpc("has_role", { _user_id: userData.user.id, _role: "admin" });

  let body: { user_id?: string; email?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Pedido inválido" }, 400);
  }

  // O banco roda como o treinador (confere o papel, o pedido e o e-mail digitado).
  const asTrainer = createClient(url, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });

  const result = await deleteStudent(
    { isAdmin: isAdmin === true, userId: body.user_id ?? "", email: body.email ?? "" },
    {
      deleteAppData: async (userId, email) => {
        const { error } = await asTrainer.rpc("admin_delete_student", { p_user_id: userId, p_email: email });
        return error ? error.message : null;
      },
      deleteLogin: async (userId) => {
        const { error } = await admin.auth.admin.deleteUser(userId);
        return error ? error.message : null;
      },
    },
  );
  return json(result.body, result.status);
});
