import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { emailAlreadyExists, releaseStudent } from "./logic.ts";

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
  if (!url || !serviceKey) return json({ error: "Configuração do servidor incompleta" }, 500);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Faça login de novo" }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(authHeader.replace("Bearer ", ""));
  if (userError || !userData.user) return json({ error: "Faça login de novo" }, 401);

  const { data: isAdmin } = await admin.rpc("has_role", { _user_id: userData.user.id, _role: "admin" });

  let body: { email?: unknown; order_ref?: unknown } | null;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Pedido inválido" }, 400);
  }

  const result = await releaseStudent(
    { trainerId: userData.user.id, isTrainer: isAdmin === true, email: body?.email, orderRef: body?.order_ref },
    {
      findAccount: async (email, orderRef) => {
        const { data, error } = await admin.rpc("release_find_account", { p_email: email, p_order_ref: orderRef });
        return error ? { error } : { account: data };
      },
      // Sem senha: ninguém entra até a compradora criar a dela pelo link enviado ao e-mail.
      // app_metadata só o servidor grava; user_metadata a própria pessoa consegue mudar.
      createAccount: async (email) => {
        const { data, error } = await admin.auth.admin.createUser({
          email,
          email_confirm: true,
          app_metadata: { delivery_account_v1: true },
        });
        if (error) return emailAlreadyExists(error) ? { alreadyExists: true } : { error: error.message };
        return { userId: data.user?.id };
      },
      grantAccess: async (userId, email, orderRef, trainerId) => {
        const { data, error } = await admin.rpc("release_program_access", {
          p_user_id: userId, p_email: email, p_order_ref: orderRef, p_released_by: trainerId,
        });
        return error ? { error } : { access: data };
      },
    },
  );
  return json(result.body, result.status);
});
