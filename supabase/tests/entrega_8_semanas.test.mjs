// Testa a migração da entrega num Postgres que roda dentro do Node (não toca no banco real).
// Uso: PGLITE=/caminho/node_modules/@electric-sql/pglite/dist/index.js node supabase/tests/entrega_8_semanas.test.mjs
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE ?? '@electric-sql/pglite');
const here = new URL('.', import.meta.url);
const mig = new URL('../migrations/', here);
const ADMIN = '52dc8c97-d467-4b6a-bb28-1872bea9436a';
const OLD = '00000000-0000-4000-8000-000000000001';
const progression = Object.fromEntries([1,2,3,4,5,6,7,8].map((n) => [`week${n}`, `Ciclo ${n < 5 ? 1 : 2}, semana ${n}: texto ${n}`]));
const PLAN = { planName: 'Hipertrofia', description: 'd', weeklyFrequency: 3, sessionDuration: '60min', periodization: 'p',
  workouts: [{ day: 'Segunda', name: 'A', exercises: [{ name: 'Leg Press', sets: 3 }] }], progressionPlan: progression, warnings: [] };
const no = { q1:false,q2:false,q3:false,q4:false,q5:false,q6:false,q7:false };

async function fresh({ migrate = true, clock, v3 = true } = {}) {
  const db = new PGlite();
  await db.exec(readFileSync(new URL('entrega_base.sql', here), 'utf8'));
  await db.exec(readFileSync(new URL('20261129200000_trainer_plan_approval_and_subscription_lock.sql', mig), 'utf8'));
  await db.query(`INSERT INTO workout_plans(user_id,plan_name,weekly_frequency,session_duration,plan_data,review_status) VALUES ($1,'antigo',3,'60min',$2,'approved')`, [OLD, PLAN]);
  if (migrate) await db.exec(clock ? newMigration(v3).replaceAll('clock_timestamp()', clock) : newMigration(v3));
  return db;
}
const V3 = /termo_e_politica_versao_3/;
const DIA = '2026-12-15'; // data de teste; a real entra na migração só na hora de publicar
const v3Arquivo = () => {
  const f = readdirSync(mig).filter((n) => V3.test(n));
  assert.equal(f.length, 1, 'falta a migração da versão 3');
  return readFileSync(new URL(f[0], mig), 'utf8');
};
const v3Sql = (dia = DIA) => v3Arquivo().replace(/v_vigencia date := [^;]+;/, `v_vigencia date := ${dia ? `DATE '${dia}'` : 'NULL'};`);
const LIMPEZA = /limpeza_12_meses/;
// o PGlite não tem pg_cron: no lugar da extensão, um cron.schedule de mentira que só guarda o agendamento
const CRON_STUB = `CREATE SCHEMA IF NOT EXISTS cron;
CREATE TABLE IF NOT EXISTS cron.job(jobname text PRIMARY KEY, schedule text, command text);
CREATE OR REPLACE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS
  $f$ INSERT INTO cron.job VALUES (n, s, c) ON CONFLICT (jobname) DO UPDATE SET schedule = excluded.schedule, command = excluded.command RETURNING 1::bigint $f$;`;
const limpezaSql = (f) => {
  const sql = readFileSync(new URL(f, mig), 'utf8');
  const ext = 'CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;';
  assert.ok(sql.includes(ext), 'a migração da limpeza mudou a linha da extensão');
  return sql.replace(ext, CRON_STUB);
};
function newMigration(v3 = true) {
  const files = readdirSync(mig).filter((n) => /entrega_8_semanas|conta_nasce_com_a_compra|limpeza_12_meses/.test(n) || (v3 && V3.test(n))).sort();
  assert.ok(files.length, 'falta a migração entrega_8_semanas');
  return files.map((f) => (V3.test(f) ? v3Sql() : LIMPEZA.test(f) ? limpezaSql(f) : readFileSync(new URL(f, mig), 'utf8'))).join('\n');
}
// roda como se fosse a pessoa pela API: papel do banco + identidade
async function as(db, uid, sql, params = [], role = 'authenticated') {
  await db.exec(`SELECT set_config('test.uid','${uid ?? ''}',false), set_config('test.role','${role}',false); SET ROLE ${role};`);
  try { return (await db.query(sql, params)).rows; }
  finally { await db.exec(`RESET ROLE; SELECT set_config('test.uid','',false), set_config('test.role','',false);`); }
}
const svc = (db, sql, p) => as(db, null, sql, p, 'service_role');
const rpc = async (db, uid, call, p) => Object.values((await as(db, uid, `SELECT public.${call} AS r`, p))[0])[0];
const fails = (promise, re) => assert.rejects(promise, (e) => { assert.match(String(e.message), re); return true; });
async function newUser(db, email, confirmed = true) {
  return (await db.query(`INSERT INTO auth.users(email,email_confirmed_at) VALUES ($1, CASE WHEN $2 THEN now() END) RETURNING id`, [email, confirmed])).rows[0].id;
}
// o que a função admin-release-student faz: acha a conta, cria se não existir e grava a compra
const MARK = { delivery_account_v1: true };
const find = async (db, email, order) => (await svc(db, `SELECT public.release_find_account($1,$2) AS r`, [email, order]))[0].r;
const grant = async (db, u, email, order, by = ADMIN) =>
  (await svc(db, `SELECT public.release_program_access($1,$2,$3,$4) AS r`, [u, email, order, by]))[0].r;
const markedUser = async (db, email) => (await db.query(
  `INSERT INTO auth.users(email,email_confirmed_at,raw_app_meta_data) VALUES (lower(btrim($1)),now(),$2) RETURNING id`, [email, MARK])).rows[0].id;
let orders = 0;
async function release(db, email, order = `pedido-${++orders}`) {
  const found = await find(db, email, order);
  const u = found ? found.user_id : await markedUser(db, email);
  await grant(db, u, email, order);
  return u;
}
const version = async (db) => (await db.query(`SELECT version FROM service_terms WHERE is_current`)).rows[0].version;
const accept = async (db, u) => rpc(db, u, 'accept_service_terms($1,true,true)', [await version(db)]);
const parq = (db, u, answers = no, any = false) => as(db, u, `INSERT INTO par_q_responses(user_id,version,answers,any_yes) VALUES ($1,1,$2,$3) RETURNING *`, [u, answers, any]);
const status = (db, u) => rpc(db, u, 'my_program_status()');
const check = async (db, u) => (await svc(db, `SELECT public.program_generation_check($1) AS r`, [u]))[0].r;
const save = async (db, u) => (await svc(db, `SELECT public.save_program_draft($1,$2,$3,'regras-v2','modelo-x') AS r`, [u, PLAN, { age: 40, goal: 'hypertrophy' }]))[0].r;
async function buyer(db, email = 'compradora@teste.local') {
  const u = await release(db, email);
  await accept(db, u); await parq(db, u);
  return u;
}
async function delivered(db, email) {
  const u = await buyer(db, email); const plan = await save(db, u);
  await rpc(db, ADMIN, 'admin_approve_plan($1,null,null)', [plan.id]);
  return { u, plan };
}
const later = (db, days) => db.exec(`
  ALTER TABLE plan_approvals DISABLE TRIGGER USER;
  UPDATE workout_plans SET reviewed_at = reviewed_at - interval '${days} days', block_started_at = block_started_at - interval '${days} days', block_valid_until = block_valid_until - interval '${days} days';
  UPDATE program_access SET delivered_at = delivered_at - interval '${days} days', expires_at = expires_at - interval '${days} days';
  ALTER TABLE plan_approvals ENABLE TRIGGER USER;`);
const session = (db, u, plan, extra = {}) => as(db, u, `INSERT INTO workout_sessions(user_id,workout_plan_id,workout_day,workout_name) VALUES ($1,$2,'Segunda','A') RETURNING id`, [u, plan]);

const tests = {
  async 'contas antigas continuam iguais'() {
    const db = await fresh();
    assert.equal((await db.query(`SELECT count(*)::int n FROM legacy_accounts`)).rows[0].n, 15);
    assert.equal((await status(db, OLD)).uses_program, false);
    assert.deepEqual(await check(db, OLD), { allowed: true, uses_program: false });
    const old = (await as(db, OLD, `SELECT * FROM workout_plans`))[0];
    assert.equal(old.access_id, null); assert.equal(old.block, null); assert.ok(old.plan_data.progressionPlan.week8);
    await session(db, OLD, old.id);
    await as(db, OLD, `INSERT INTO exercise_loads(user_id,workout_plan_id,workout_day,exercise_name,load_value) VALUES ($1,$2,'Segunda','Leg Press','80')`, [OLD, old.id]);
    await as(db, OLD, `INSERT INTO user_onboarding_data(user_id,goal) VALUES ($1,'hypertrophy')`, [OLD]);
    assert.equal((await db.query(`SELECT count(*)::int n FROM exercise_load_history`)).rows[0].n, 0);
    const novo = await rpc(db, OLD, `replace_active_plan('novo',null,3,'60min',null,$1::jsonb,null)`, [PLAN]);
    assert.equal(novo.review_status, 'pending_review');
    await rpc(db, ADMIN, 'admin_approve_plan($1,null,null)', [novo.id]);
    const ap = (await as(db, OLD, `SELECT * FROM workout_plans WHERE id=$1`, [novo.id]))[0];
    assert.ok(ap.plan_data.progressionPlan.week8); assert.equal(ap.block, null);
    assert.equal((await db.query(`SELECT count(*)::int n FROM plan_approvals WHERE kind='legacy'`)).rows[0].n, 1);
    await as(db, OLD, `DELETE FROM workout_plans WHERE id=$1`, [novo.id]);
    assert.equal((await db.query(`SELECT count(*)::int n FROM plan_approvals`)).rows[0].n, 1);
  },
  async 'rodar a migração de novo não transforma conta nova em antiga'() {
    const db = await fresh(); const u = await newUser(db, 'nova@teste.local');
    await db.exec(newMigration());
    assert.equal((await status(db, u)).uses_program, true);
  },
  async 'Premium grátis desligado para conta nova e assinaturas antigas intactas'() {
    const db = await fresh({ migrate: false });
    const before = (await db.query(`SELECT * FROM subscriptions ORDER BY user_id`)).rows;
    await db.exec(newMigration());
    assert.deepEqual((await db.query(`SELECT * FROM subscriptions ORDER BY user_id`)).rows, before);
    const u = await newUser(db, 'nova@teste.local');
    assert.equal((await db.query(`SELECT plan_type FROM subscriptions WHERE user_id=$1`, [u])).rows[0].plan_type, 'free');
  },
  async 'conta nova sem compra não gera nem grava plano por nenhum caminho'() {
    const db = await fresh(); const u = await newUser(db, 'nova@teste.local');
    assert.equal((await check(db, u)).code, 'COMPRA_NAO_LIBERADA');
    await fails(save(db, u), /COMPRA_NAO_LIBERADA/);
    await fails(as(db, u, `INSERT INTO workout_plans(user_id,plan_name,weekly_frequency,session_duration,plan_data) VALUES ($1,'x',3,'60min',$2)`, [u, PLAN]), /servidor/i);
    await fails(rpc(db, u, `replace_active_plan('x',null,3,'60min',null,$1::jsonb,null)`, [PLAN]), /servidor/i);
    await fails(rpc(db, u, `save_program_draft($1,$2,'{}'::jsonb,'r','m')`, [u, PLAN]), /permission denied/);
    await fails(rpc(db, u, `program_generation_check($1)`, [u]), /permission denied/);
    await fails(rpc(db, u, `admin_release_access('nova@teste.local','1')`), /does not exist/);
    await fails(rpc(db, ADMIN, `admin_release_access('nova@teste.local','1')`), /does not exist/);
    for (const who of [u, ADMIN]) {
      await fails(rpc(db, who, `release_find_account('nova@teste.local','1')`), /permission denied/);
      await fails(rpc(db, who, `release_program_access($1,'nova@teste.local','1',$2)`, [u, ADMIN]), /permission denied/);
    }
    await fails(as(db, u, `INSERT INTO program_access(email) VALUES ('nova@teste.local')`), /row-level|permission/);
    assert.equal((await as(db, u, `SELECT * FROM program_access`)).length, 0);
  },
  async 'mesmo e-mail confirmado, sem vínculo pelo número da conta, não dá acesso a nada'() {
    const db = await fresh(); const dona = await release(db, 'vitima@teste.local');
    await db.query(`UPDATE auth.users SET email = 'mudou@teste.local' WHERE id=$1`, [dona]);
    const outra = await newUser(db, 'vitima@teste.local');
    assert.equal((await db.query(`SELECT count(*)::int n FROM current_program_access($1)`, [outra])).rows[0].n, 0);
    assert.equal((await check(db, outra)).code, 'COMPRA_NAO_LIBERADA');
    assert.equal((await status(db, outra)).code, 'COMPRA_NAO_LIBERADA');
    await fails(accept(db, outra), /COMPRA_NAO_LIBERADA/); await fails(save(db, outra), /COMPRA_NAO_LIBERADA/);
    await fails(parq(db, outra), /COMPRA_NAO_LIBERADA/);
    const [b] = await rpc(db, ADMIN, 'admin_program_buyers()'); assert.equal(b.user_id, dona);
    await rpc(db, outra, 'request_data_deletion()');
    await rpc(db, ADMIN, `admin_delete_student($1,'vitima@teste.local')`, [outra]); // não cancela a compra da dona
    assert.equal((await status(db, dona)).code, 'TERMO_PENDENTE');
  },
  async 'a compra nasce ligada à conta e registra o treinador conferido'() {
    const db = await fresh();
    assert.equal(await find(db, ' COMPRA@Teste.Local ', 'kw-1'), null);
    const u = await markedUser(db, 'compra@teste.local');
    assert.deepEqual(await find(db, ' COMPRA@Teste.Local ', 'kw-1'), { user_id: u, delivery: true, blocked: false });
    await grant(db, u, ' COMPRA@Teste.Local ', ' kw-1 ');
    const a = (await db.query(`SELECT * FROM program_access`)).rows[0];
    assert.equal(a.user_id, u); assert.equal(a.email, 'compra@teste.local'); assert.equal(a.order_ref, 'kw-1'); assert.equal(a.released_by, ADMIN);
    assert.equal((await status(db, u)).code, 'TERMO_PENDENTE');
    await fails(db.query(`INSERT INTO program_access(email,order_ref) VALUES ('x@teste.local','9')`), /user_id/);
    await fails(db.query(`INSERT INTO program_access(email,user_id) VALUES ('x@teste.local',$1)`, [u]), /order_ref/);
    for (const bad of ['', ' 9']) await fails(db.query(`INSERT INTO program_access(email,user_id,order_ref) VALUES ('x@teste.local',$1,$2)`, [u, bad]), /check constraint/);
  },
  async 'liberar confere treinador, e-mail, pedido e marca dentro do banco'() {
    const db = await fresh(); const u = await markedUser(db, 'c@teste.local');
    await fails(grant(db, u, 'c@teste.local', '1', u), /restrito/i);
    await fails(grant(db, u, 'c@teste.local', '1', null), /restrito/i);
    for (const vazio of ['', '  ', '\t\n', null]) {
      await fails(grant(db, u, 'c@teste.local', vazio), /pedido/i); await fails(find(db, 'c@teste.local', vazio), /pedido/i);
    }
    await fails(find(db, 'sem-arroba', '1'), /e-mail/i);
    await fails(grant(db, u, 'outro@teste.local', '1'), /análise/i);
    await fails(grant(db, '00000000-0000-4000-8000-00000000ffff', 'c@teste.local', '1'), /análise/i);
    await db.query(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id=$1`, [u]);
    await fails(grant(db, u, 'c@teste.local', '1'), /análise/i);
    assert.equal((await db.query(`SELECT count(*)::int n FROM program_access`)).rows[0].n, 0);
  },
  async 'conta antiga, do treinador, de teste ou com marca falsa para e não muda'() {
    const db = await fresh(); const x = await newUser(db, 'fora@teste.local');
    await db.query(`UPDATE auth.users SET raw_user_meta_data=$2 WHERE id=$1`, [x, MARK]); // a pessoa consegue gravar aqui; não vale
    assert.deepEqual(await find(db, 'fora@teste.local', '1'), { user_id: x, delivery: false, blocked: false });
    await fails(grant(db, x, 'fora@teste.local', '1'), /análise/i);
    for (const [id, email] of [[OLD, 'antiga1@teste.local'], [ADMIN, 'treinador@teste.local']]) {
      await db.query(`UPDATE auth.users SET raw_app_meta_data=$2 WHERE id=$1`, [id, MARK]);
      assert.equal((await find(db, email, '1')).blocked, true);
      await fails(grant(db, id, email, '1'), /análise/i);
    }
    assert.equal((await db.query(`SELECT count(*)::int n FROM program_access`)).rows[0].n, 0);
    assert.equal((await status(db, OLD)).uses_program, false);
  },
  async 'pedido repetido, outro pedido, compra vencida e e-mail errado'() {
    const db = await fresh(); const n = async () => (await db.query(`SELECT count(*)::int n FROM program_access`)).rows[0].n;
    const u = await markedUser(db, 'c@teste.local');
    const first = await grant(db, u, 'c@teste.local', 'A');
    assert.equal((await grant(db, u, 'c@teste.local', ' A ')).id, first.id); assert.equal(await n(), 1); // repetir não duplica
    await fails(grant(db, u, 'c@teste.local', 'B'), /já está liberad/i);
    const v = await markedUser(db, 'd@teste.local');
    await fails(grant(db, v, 'd@teste.local', 'A'), /outra conta/i);
    await fails(find(db, 'd@teste.local', 'A'), /outra conta/i);
    await fails(find(db, 'sem-conta@teste.local', 'A'), /outra conta/i); // para antes de criar uma conta à toa
    await db.exec(`UPDATE program_access SET delivered_at = now() - interval '61 days', expires_at = now() - interval '1 day'`);
    await fails(grant(db, u, 'c@teste.local', 'A'), /terminou/i);
    await grant(db, u, 'c@teste.local', 'B'); assert.equal(await n(), 2);
    // e-mail errado: cancela e libera o mesmo pedido no e-mail certo
    await rpc(db, ADMIN, `admin_revoke_access($1,'e-mail errado')`, [(await db.query(`SELECT id FROM program_access WHERE order_ref='B'`)).rows[0].id]);
    await release(db, 'certo@teste.local', 'B');
    assert.equal((await status(db, u)).code, 'COMPRA_CANCELADA'); assert.equal(await n(), 3);
    await fails(db.query(`INSERT INTO program_access(email,user_id,order_ref) VALUES ('d@teste.local',$1,'B')`, [v]), /unique/i);
  },
  async 'conta em exclusão não recebe compra, e compra aberta sem conta para tudo'() {
    const db = await fresh(); const u = await release(db, 'a@teste.local', '1');
    await rpc(db, u, 'request_data_deletion()');
    await fails(grant(db, u, 'a@teste.local', '1'), /exclusão/i);
    await rpc(db, ADMIN, `admin_delete_student($1,'a@teste.local')`, [u]); // dados apagados; login ainda existe
    await fails(grant(db, u, 'a@teste.local', '2'), /exclusão/i);
    const w = await release(db, 'b@teste.local', '3');
    await db.query(`DELETE FROM auth.users WHERE id=$1`, [w]); // apagada fora do fluxo
    await fails(find(db, 'b@teste.local', '3'), /análise/i); await fails(find(db, 'b@teste.local', '4'), /análise/i);
    const again = await markedUser(db, 'b@teste.local');
    await fails(grant(db, again, 'b@teste.local', '3'), /análise|outra conta/i); await fails(grant(db, again, 'b@teste.local', '4'), /análise/i);
    assert.equal((await status(db, again)).code, 'COMPRA_NAO_LIBERADA');
  },
  async 'a migração para se já houver compra e pode rodar duas vezes'() {
    const db = await fresh(); await release(db, 'c@teste.local'); await db.exec(newMigration());
    assert.equal((await db.query(`SELECT to_regprocedure('public.admin_release_access(text,text)') f`)).rows[0].f, null);
    const old = await fresh({ migrate: false });
    const file = (n) => readFileSync(new URL(readdirSync(mig).find((f) => f.includes(n)) ?? 'falta', mig), 'utf8');
    await old.exec(file('entrega_8_semanas'));
    await old.query(`INSERT INTO program_access(email,user_id,order_ref) VALUES ('x@teste.local',$1,'1')`, [OLD]);
    await fails(old.exec(file('conta_nasce_com_a_compra')), /já existe compra/i);
  },
  async 'aceite vem antes de qualquer dado de saúde e fica registrado'() {
    const db = await fresh(); const u = await release(db, 'c@teste.local');
    await fails(parq(db, u), /termo/i);
    await fails(as(db, u, `INSERT INTO user_onboarding_data(user_id,health_description) VALUES ($1,'dor')`, [u]), /termo/i);
    const v = await version(db);
    await fails(rpc(db, u, 'accept_service_terms($1,true,false)', [v]), /autoriza/i);
    await fails(rpc(db, u, `accept_service_terms('versao-velha',true,true)`), /vers/i);
    await accept(db, u);
    const c = (await db.query(`SELECT * FROM service_consents WHERE user_id=$1`, [u])).rows[0];
    assert.equal(c.term_version, v); assert.ok(c.created_at); assert.equal(c.content_hash.length, 64);
    await fails(db.exec(`UPDATE service_consents SET term_version='x'`), /não pode ser alterado/i);
    await fails(db.exec(`DELETE FROM service_consents`), /não pode ser alterado/i);
    await fails(db.exec(`UPDATE service_terms SET sections='[]'`), /não pode ser alterado/i);
    await parq(db, u);
    assert.equal((await check(db, u)).allowed, true);
    await rpc(db, u, 'withdraw_service_consent()');
    assert.equal((await check(db, u)).code, 'TERMO_PENDENTE');
  },
  async 'termo pode ser lido sem login'() {
    const db = await fresh();
    assert.equal((await as(db, null, `SELECT version FROM service_terms WHERE is_current`, [], 'anon')).length, 1);
  },
  async 'triagem é calculada no servidor e "sim" não se contorna respondendo de novo'() {
    const db = await fresh(); const u = await release(db, 'c@teste.local'); await accept(db, u);
    await fails(parq(db, u, { q1: false }), /sete perguntas/i);
    const [r] = await parq(db, u, { ...no, q2: true }, false);
    assert.equal(r.any_yes, true);
    assert.equal((await check(db, u)).code, 'TRIAGEM_BLOQUEADA');
    await fails(save(db, u), /TRIAGEM_BLOQUEADA/);
    await fails(parq(db, u), /libera/i);
    await fails(rpc(db, u, `admin_decide_clearance($1,'cleared',null)`, [r.id]), /restrito/i);
    await fails(db.exec(`UPDATE par_q_responses SET any_yes = false`), /não pode ser alterado/i);
    await fails(db.exec(`DELETE FROM par_q_responses`), /não pode ser alterado/i);
    const moveParq = (sql) => db.exec(`ALTER TABLE par_q_responses DISABLE TRIGGER USER; UPDATE par_q_responses SET submitted_at = ${sql}; ALTER TABLE par_q_responses ENABLE TRIGGER USER;`);
    await moveParq(`now() - interval '200 days'`);
    assert.equal((await check(db, u)).code, 'TRIAGEM_BLOQUEADA');
    await moveParq('now()');
    await rpc(db, ADMIN, `admin_decide_clearance($1,'denied','sem CRM')`, [r.id]);
    assert.equal((await check(db, u)).code, 'TRIAGEM_BLOQUEADA');
    await rpc(db, ADMIN, `admin_decide_clearance($1,'cleared','liberação recebida')`, [r.id]);
    assert.equal((await check(db, u)).allowed, true);
    assert.equal((await db.query(`SELECT count(*)::int n FROM health_clearances`)).rows[0].n, 2);
    await fails(db.exec(`UPDATE health_clearances SET decision='denied'`), /não pode ser alterado/i);
    const [r2] = await parq(db, u, { ...no, q7: true });
    assert.equal((await check(db, u)).code, 'TRIAGEM_BLOQUEADA');
    await fails(rpc(db, ADMIN, `admin_decide_clearance($1,'cleared',null)`, [r.id]), /mais recente/i);
    await rpc(db, ADMIN, `admin_decide_clearance($1,'cleared',null)`, [r2.id]);
    assert.equal((await check(db, u)).allowed, true);
  },
  async 'com o mesmo horário, vale o registro gravado por último'() {
    const db = await fresh({ clock: `date_trunc('hour', now())` }); const u = await release(db, 'c@teste.local', '1');
    for (let i = 0; i < 3; i++) {
      await accept(db, u); assert.equal((await status(db, u)).code === 'TERMO_PENDENTE', false);
      await rpc(db, u, 'withdraw_service_consent()'); assert.equal((await status(db, u)).code, 'TERMO_PENDENTE');
    }
    await accept(db, u);
    for (let i = 0; i < 8; i++) { // o id é sorteado: várias rodadas para não passar por sorte
      const [r] = await parq(db, u, { ...no, q2: true });
      assert.equal((await status(db, u)).code, 'TRIAGEM_BLOQUEADA');
      await rpc(db, ADMIN, `admin_decide_clearance($1,'cleared',null)`, [r.id]); assert.equal((await status(db, u)).code, null);
      await rpc(db, ADMIN, `admin_decide_clearance($1,'denied',null)`, [r.id]); assert.equal((await status(db, u)).code, 'TRIAGEM_BLOQUEADA');
      await rpc(db, ADMIN, `admin_decide_clearance($1,'cleared',null)`, [r.id]); assert.equal((await status(db, u)).code, null);
      const buyers = await rpc(db, ADMIN, 'admin_program_buyers()');
      assert.equal(buyers[0].parq_id, r.id); assert.equal(buyers[0].clearance.decision, 'cleared');
    }
    const plan = await save(db, u); await rpc(db, ADMIN, 'admin_approve_plan($1,null,null)', [plan.id]);
    const a = (await db.query(`SELECT par_q_id, clearance_id, consent_id FROM plan_approvals`)).rows[0];
    assert.equal(a.par_q_id, (await db.query(`SELECT id FROM par_q_responses ORDER BY ctid DESC LIMIT 1`)).rows[0].id);
    assert.equal(a.clearance_id, (await db.query(`SELECT id FROM health_clearances ORDER BY ctid DESC LIMIT 1`)).rows[0].id);
    assert.equal(a.consent_id, (await db.query(`SELECT id FROM service_consents ORDER BY ctid DESC LIMIT 1`)).rows[0].id);
    const loads = ['80', '90', '80', '70', '90'];
    for (const v of loads) await as(db, u, `INSERT INTO exercise_loads(user_id,workout_plan_id,workout_day,exercise_name,load_value) VALUES ($1,$2,'Segunda','Leg Press',$3) ON CONFLICT (user_id,workout_plan_id,workout_day,exercise_name) DO UPDATE SET load_value=excluded.load_value`, [u, plan.id, v]);
    assert.deepEqual((await rpc(db, ADMIN, 'admin_plan_loads($1)', [plan.id])).map((r) => r.load_value), loads);
    // duas compras canceladas no mesmo horário: aparece a última
    const buy = async () => (await db.query(`SELECT id FROM program_access ORDER BY ctid DESC LIMIT 1`)).rows[0].id;
    await db.exec(`UPDATE program_access SET revoked_at = now()`);
    await release(db, 'c@teste.local', '2');
    const last = (await db.query(`SELECT id FROM program_access WHERE order_ref='2'`)).rows[0].id;
    await db.query(`UPDATE program_access SET revoked_at = now() WHERE id=$1`, [last]);
    await db.exec(`UPDATE program_access SET order_ref = order_ref WHERE order_ref='1'`); // muda a posição física, não a ordem
    assert.notEqual(await buy(), last);
    assert.equal((await db.query(`SELECT id FROM public.current_program_access($1)`, [u])).rows[0].id, last);
  },
  async 'a ordem dos registros não pode ser escolhida pela aluna'() {
    const db = await fresh(); const u = await release(db, 'c@teste.local'); await accept(db, u);
    await fails(as(db, u, `INSERT INTO par_q_responses(user_id,version,answers,seq) VALUES ($1,1,$2,999999)`, [u, no]), /cannot insert a non-DEFAULT value into column "seq"/i);
  },
  async 'data e versão da triagem vêm do servidor'() {
    const db = await fresh(); const u = await release(db, 'c@teste.local'); await accept(db, u);
    const [r] = await as(db, u, `INSERT INTO par_q_responses(user_id,version,answers,submitted_at) VALUES ($1,99,$2,now()+interval '5 years') RETURNING *`, [u, no]);
    assert.ok(new Date(r.submitted_at) < new Date(Date.now() + 60000)); assert.equal(r.version, 1);
  },
  async 'rascunho fica só com o treinador e o plano aprovado sai sem as semanas 5 a 8'() {
    const db = await fresh(); const u = await buyer(db); const plan = await save(db, u);
    assert.equal(plan.review_status, 'pending_review');
    let mine = (await as(db, u, `SELECT * FROM workout_plans`))[0];
    assert.deepEqual(mine.plan_data.workouts, []);
    assert.equal((await as(db, u, `SELECT * FROM program_drafts`)).length, 0);
    await fails(session(db, u, plan.id), /revisão/i);
    const queue = await rpc(db, ADMIN, 'admin_plans_for_review(false)');
    const item = queue.find((x) => x.id === plan.id);
    assert.ok(item.plan_data.progressionPlan.week8); assert.equal(item.review_kind, 'block_1'); assert.equal(item.consent_ok, true); assert.equal(item.parq_state, 'ok');
    await rpc(db, ADMIN, 'admin_approve_plan($1,null,$2)', [plan.id, 'bom treino']);
    mine = (await as(db, u, `SELECT * FROM workout_plans`))[0];
    assert.ok(mine.plan_data.progressionPlan.week4); assert.equal(mine.plan_data.progressionPlan.week5, undefined);
    assert.equal(mine.block, 1); assert.equal(mine.approved_by_cref, '009091-G/DF'); assert.equal(mine.approved_by_name, 'Alex Fonseca Chaves Griebeler');
    const days = (a, b) => Math.round((new Date(a) - new Date(b)) / 864e5);
    assert.equal(days(mine.block_valid_until, mine.reviewed_at), 30);
    const acc = (await db.query(`SELECT * FROM program_access`)).rows[0];
    assert.equal(days(acc.expires_at, acc.delivered_at), 60); assert.equal(acc.user_id, u);
    const h = (await db.query(`SELECT * FROM plan_approvals`)).rows[0];
    assert.equal(h.kind, 'block_1'); assert.equal(h.rules_version, 'regras-v2'); assert.equal(h.model, 'modelo-x');
    assert.ok(h.anamnese.input && h.par_q && h.consent_id && h.modality && h.objective && h.plan_data.workouts.length);
    assert.equal(h.plan_data.progressionPlan.week5, undefined);
    await session(db, u, plan.id);
  },
  async 'treinador não aprova se a triagem bloqueou ou a compra foi cancelada'() {
    const db = await fresh(); const u = await buyer(db); const plan = await save(db, u);
    const [r] = await parq(db, u, { ...no, q1: true });
    await fails(rpc(db, ADMIN, 'admin_approve_plan($1,null,null)', [plan.id]), /TRIAGEM_BLOQUEADA/);
    await rpc(db, ADMIN, `admin_decide_clearance($1,'cleared',null)`, [r.id]);
    const acc = (await db.query(`SELECT id FROM program_access`)).rows[0].id;
    await rpc(db, ADMIN, `admin_revoke_access($1,'reembolso')`, [acc]);
    await fails(rpc(db, ADMIN, 'admin_approve_plan($1,null,null)', [plan.id]), /COMPRA_CANCELADA/);
  },
  async 'uma compra dá direito a um plano e até três rascunhos'() {
    const db = await fresh(); const u = await buyer(db);
    await save(db, u); await save(db, u); const p = await save(db, u);
    assert.equal((await check(db, u)).code, 'LIMITE_RASCUNHOS'); await fails(save(db, u), /LIMITE_RASCUNHOS/);
    assert.equal((await db.query(`SELECT count(*)::int n FROM workout_plans WHERE user_id=$1 AND is_active`, [u])).rows[0].n, 1);
    await rpc(db, ADMIN, 'admin_approve_plan($1,null,null)', [p.id]);
    assert.equal((await check(db, u)).code, 'TREINO_JA_ENTREGUE'); await fails(save(db, u), /TREINO_JA_ENTREGUE/);
  },
  async 'aluna não altera plano, prazo, bloco, nem apaga'() {
    const db = await fresh(); const { u, plan } = await delivered(db);
    await as(db, u, `UPDATE workout_plans SET is_active=false, block=2, block_valid_until=now()+interval '9 years', access_id=NULL, approved_by_name='x', plan_name='x', user_rating=5 WHERE id=$1`, [plan.id]);
    const p = (await db.query(`SELECT * FROM workout_plans WHERE id=$1`, [plan.id])).rows[0];
    assert.equal(p.is_active, true); assert.equal(p.block, 1); assert.ok(p.access_id); assert.notEqual(p.approved_by_name, 'x'); assert.equal(p.plan_name, 'Hipertrofia'); assert.equal(p.user_rating, 5);
    assert.ok(new Date(p.block_valid_until) < new Date(Date.now() + 32 * 864e5));
    await fails(as(db, u, `DELETE FROM workout_plans WHERE id=$1`, [plan.id]), /treinador/i);
    await fails(db.exec(`UPDATE plan_approvals SET trainer_note='x'`), /não pode ser alterado/i);
    await fails(db.exec(`DELETE FROM plan_approvals`), /não pode ser alterado/i);
    await fails(db.exec(`TRUNCATE plan_approvals`), /não pode ser alterado/i);
  },
  async 'conta antiga não falsifica os campos novos'() {
    const db = await fresh();
    await as(db, OLD, `UPDATE workout_plans SET block=2, approved_by_name='x', approved_by_cref='y' WHERE user_id=$1`, [OLD]);
    const p = (await db.query(`SELECT * FROM workout_plans WHERE user_id=$1`, [OLD])).rows[0];
    assert.equal(p.block, null); assert.equal(p.approved_by_name, null);
  },
  async 'troca de exercício mantém o prazo e entra no histórico'() {
    const db = await fresh(); const { plan } = await delivered(db); await later(db, 5);
    const before = (await db.query(`SELECT block_valid_until v FROM workout_plans WHERE id=$1`, [plan.id])).rows[0].v;
    const edited = { ...PLAN, workouts: [{ ...PLAN.workouts[0], exercises: [{ name: 'Hack', sets: 3 }] }] };
    await rpc(db, ADMIN, 'admin_approve_plan($1,$2,null)', [plan.id, edited]);
    const p = (await db.query(`SELECT * FROM workout_plans WHERE id=$1`, [plan.id])).rows[0];
    assert.deepEqual(p.block_valid_until, before); assert.equal(p.plan_data.workouts[0].exercises[0].name, 'Hack'); assert.equal(p.plan_data.progressionPlan.week5, undefined);
    const k = (await db.query(`SELECT kind, plan_data FROM plan_approvals ORDER BY approved_at`)).rows;
    assert.deepEqual(k.map((x) => x.kind), ['block_1', 'edit_block_1']); assert.equal(k[0].plan_data.workouts[0].exercises[0].name, 'Leg Press');
  },
  async 'semana 4: pedido, ajuste e liberação das semanas 5 a 8'() {
    const db = await fresh(); const { u, plan } = await delivered(db); const s1 = (await session(db, u, plan.id))[0].id;
    await fails(rpc(db, u, `request_block2_review($1,'x')`, [plan.id]), /semana 4/i);
    await fails(rpc(db, ADMIN, 'admin_approve_block2($1,null,null)', [plan.id]), /semana 4/i);
    await later(db, 25); // ainda dá tempo de fazer a semana 4 inteira
    assert.equal((await status(db, u)).can_request_block2, false);
    await fails(rpc(db, u, `request_block2_review($1,'x')`, [plan.id]), /semana 4/i);
    await fails(rpc(db, ADMIN, 'admin_approve_block2($1,null,null)', [plan.id]), /semana 4/i);
    await later(db, 1);
    const outra = await newUser(db, 'outra@teste.local');
    await fails(rpc(db, outra, `request_block2_review($1,'x')`, [plan.id]), /não encontrado/i);
    assert.equal((await status(db, u)).can_request_block2, true);
    await rpc(db, u, `request_block2_review($1,'10 repetições em tudo')`, [plan.id]);
    await rpc(db, u, `request_block2_review($1,'repetido')`, [plan.id]);
    const st = await status(db, u); assert.equal(st.can_request_block2, false); assert.ok(st.block2_requested_at);
    const item = (await rpc(db, ADMIN, 'admin_plans_for_review(false)')).find((x) => x.id === plan.id);
    assert.equal(item.review_kind, 'block_2'); assert.equal(item.block2_notes, '10 repetições em tudo'); assert.ok(item.plan_data.progressionPlan.week5);
    await later(db, 5); // prazo de 30 dias venceu: não treina até o ajuste
    await fails(session(db, u, plan.id), /ajuste/i);
    await as(db, u, `UPDATE workout_sessions SET status='completed' WHERE id=$1`, [s1]); // o que já tinha começado pode terminar
    await rpc(db, ADMIN, 'admin_approve_block2($1,null,$2)', [plan.id, 'suba a carga']);
    const p = (await as(db, u, `SELECT * FROM workout_plans WHERE id=$1`, [plan.id]))[0];
    assert.equal(p.block, 2); assert.ok(p.plan_data.progressionPlan.week8 && p.plan_data.progressionPlan.week1);
    await session(db, u, plan.id);
    await fails(rpc(db, ADMIN, 'admin_approve_block2($1,null,null)', [plan.id]), /semanas 1 a 4/i);
    assert.deepEqual((await db.query(`SELECT kind FROM plan_approvals ORDER BY approved_at`)).rows.map((x) => x.kind), ['block_1', 'block_2']);
    assert.equal((await rpc(db, ADMIN, 'admin_plans_for_review(false)')).length, 0);
    assert.ok((await rpc(db, ADMIN, 'admin_plans_for_review(true)')).length >= 1);
  },
  async 'depois da semana 4, treino novo só com o ajuste, mesmo antes dos 30 dias'() {
    const db = await fresh(); const { u, plan } = await delivered(db);
    await later(db, 27); // último dia da semana 4, contada da entrega; ela começou atrasada
    const s1 = (await session(db, u, plan.id))[0].id;
    await as(db, u, `UPDATE workout_sessions SET status='completed' WHERE id=$1`, [s1]);
    const s2 = (await session(db, u, plan.id))[0].id;
    await later(db, 1); // dia em que começa a semana 5, mesmo com um treino só feito
    await fails(session(db, u, plan.id), /semanas 5 a 8 abrem/i);
    await as(db, u, `UPDATE workout_sessions SET status='completed' WHERE id=$1`, [s2]); // o que já tinha começado pode terminar
    await fails(rpc(db, ADMIN, 'admin_approve_block2($1,null,null)', [plan.id]), /ainda não pediu o ajuste/i);
    await rpc(db, u, `request_block2_review($1,'tudo certo')`, [plan.id]);
    await rpc(db, ADMIN, 'admin_approve_block2($1,null,null)', [plan.id]);
    await session(db, u, plan.id);
  },
  async 'acesso termina em 60 dias ou no reembolso e esconde o plano'() {
    const db = await fresh(); const { u, plan } = await delivered(db); await later(db, 61);
    assert.equal((await status(db, u)).code, 'ACESSO_ENCERRADO');
    assert.equal((await as(db, u, `SELECT * FROM workout_plans`)).length, 0);
    await fails(session(db, u, plan.id), /acesso/i);
    await release(db, 'compradora@teste.local', 'nova compra');
    assert.equal((await check(db, u)).allowed, true);
    assert.ok((await save(db, u)).id);
    const db2 = await fresh(); const d = await delivered(db2);
    await rpc(db2, ADMIN, `admin_revoke_access($1,'reembolso')`, [(await db2.query(`SELECT id FROM program_access`)).rows[0].id]);
    assert.equal((await as(db2, d.u, `SELECT * FROM workout_plans`)).length, 0);
    assert.equal((await status(db2, d.u)).code, 'COMPRA_CANCELADA');
  },
  async 'conta antiga ligada à mão a uma compra segue as regras novas e volta ao normal no reembolso'() {
    const db = await fresh();
    await db.query(`INSERT INTO program_access(email,user_id,order_ref) VALUES ('antiga1@teste.local',$1,'1')`, [OLD]);
    assert.equal((await status(db, OLD)).uses_program, true);
    await rpc(db, ADMIN, `admin_revoke_access($1,'reembolso')`, [(await db.query(`SELECT id FROM program_access`)).rows[0].id]);
    assert.equal((await status(db, OLD)).uses_program, false);
    assert.equal((await as(db, OLD, `SELECT * FROM workout_plans`)).length, 1);
  },
  async 'todas as cargas ficam guardadas, inclusive as sobrescritas e as repetidas'() {
    const db = await fresh(); const { u, plan } = await delivered(db);
    const load = (v) => as(db, u, `INSERT INTO exercise_loads(user_id,workout_plan_id,workout_day,exercise_name,load_value) VALUES ($1,$2,'Segunda','Leg Press',$3) ON CONFLICT (user_id,workout_plan_id,workout_day,exercise_name) DO UPDATE SET load_value=excluded.load_value`, [u, plan.id, v]);
    await load('8'); await load('80');
    await db.exec(`UPDATE exercise_load_history SET load_date = load_date - 7`);
    await load('90');
    await db.exec(`UPDATE exercise_load_history SET load_date = load_date - 5`);
    const s = (await session(db, u, plan.id))[0].id; // mesma carga: ela não digita de novo
    await as(db, u, `UPDATE workout_sessions SET exercises_data=$2, status='completed' WHERE id=$1`, [s, [{ name: 'Leg Press', load: '90', completedSets: 3 }, { name: 'Remada', load: null, completedSets: 3 }, 'lixo']]);
    const s2 = (await session(db, u, plan.id))[0].id;
    await as(db, u, `UPDATE workout_sessions SET exercises_data='"texto"', status='completed' WHERE id=$1`, [s2]);
    await as(db, u, `DELETE FROM exercise_loads`);
    const rows = await rpc(db, ADMIN, 'admin_plan_loads($1)', [plan.id]);
    assert.deepEqual(rows.map((r) => r.load_value), ['8', '80', '90', '90']);
    await fails(rpc(db, u, 'admin_plan_loads($1)', [plan.id]), /restrito/i);
  },
  async 'painel lista compradoras sem expor a outras pessoas'() {
    const db = await fresh(); const { u } = await delivered(db);
    const s = await release(db, 'semtermo@teste.local', 'kw-1');
    const list = await rpc(db, ADMIN, 'admin_program_buyers()');
    assert.equal(list.length, 2);
    assert.equal(list.find((x) => x.email === 'semtermo@teste.local').user_id, s);
    const b = list.find((x) => x.user_id === u); assert.equal(b.consent_ok, true); assert.equal(b.parq_state, 'ok'); assert.equal(b.access_state, 'active');
    await fails(rpc(db, u, 'admin_program_buyers()'), /restrito/i);
    await fails(rpc(db, u, 'admin_plan_history($1)', [u]), /restrito/i);
    assert.equal((await rpc(db, ADMIN, 'admin_plan_history($1)', [u])).length, 1);
    for (const t of ['service_consents','plan_approvals','health_clearances','exercise_load_history','program_access','legacy_accounts','trainer_credentials','program_drafts','block2_requests','data_requests'])
      assert.equal((await as(db, OLD, `SELECT * FROM ${t}`)).length, 0, t);
  },
  async 'exclusão antes do aceite encerra a compra, e a conta recriada não a recebe'() {
    const db = await fresh(); const u = await release(db, 'a@teste.local', 'k1');
    await rpc(db, u, 'request_data_deletion()');
    await rpc(db, ADMIN, `admin_delete_student($1,'a@teste.local')`, [u]);
    await db.query(`DELETE FROM auth.users WHERE id=$1`, [u]); // a função apaga o login
    assert.ok((await db.query(`SELECT revoked_at FROM program_access`)).rows[0].revoked_at);
    const again = await markedUser(db, 'a@teste.local');
    assert.equal((await status(db, again)).code, 'COMPRA_NAO_LIBERADA');
    assert.notEqual((await check(db, again)).allowed, true);
  },
  async 'pedido novo durante uma exclusão incompleta aparece uma vez só'() {
    const db = await fresh(); const { u } = await delivered(db);
    await rpc(db, u, 'request_data_deletion()');
    await rpc(db, ADMIN, `admin_delete_student($1,'compradora@teste.local')`, [u]); // dados apagados; login ficou
    await rpc(db, u, 'request_data_deletion()');
    assert.deepEqual((await rpc(db, ADMIN, 'admin_data_requests()')).map((r) => r.user_id), [u]);
  },
  async 'tabelas novas seguem as regras do Lovable: sem ligação ao login e com acesso do servidor'() {
    const db = await fresh();
    const tables = ['legacy_accounts','trainer_credentials','service_terms','service_consents','program_access','health_clearances','program_drafts','block2_requests','plan_approvals','exercise_load_history','data_requests'];
    const fk = (await db.query(`SELECT conrelid::regclass::text t FROM pg_constraint WHERE contype='f' AND confrelid='auth.users'::regclass`)).rows.map((r) => r.t);
    for (const t of [...tables, 'par_q_responses']) assert.ok(!fk.includes(t) && !fk.includes(`public.${t}`), t);
    for (const t of tables) {
      assert.equal((await db.query(`SELECT has_table_privilege('service_role', $1, 'SELECT,INSERT,UPDATE,DELETE') ok`, [`public.${t}`])).rows[0].ok, true, t);
      assert.equal((await db.query(`SELECT has_table_privilege('authenticated', $1, 'INSERT') ok`, [`public.${t}`])).rows[0].ok, false, t);
    }
    assert.doesNotMatch(newMigration(), /DELETE\s+FROM\s+auth\.users/i);
  },
  async 'cópia dos dados traz só o que é dela'() {
    const db = await fresh(); const { u } = await delivered(db); await delivered(db, 'outra@teste.local');
    const e = await rpc(db, u, 'my_data_export()');
    assert.equal(e.consents.length, 1); assert.equal(e.approvals.length, 1); assert.equal(e.par_q.length, 1); assert.equal(e.account.email, 'compradora@teste.local');
    assert.ok(!JSON.stringify(e).includes('outra@teste.local')); assert.ok(!JSON.stringify(e).includes('"week5"'));
    await fails(as(db, null, `SELECT my_data_export()`, [], 'anon'), /permission denied/);
  },
  async 'exclusão: pedido da aluna, confirmação do treinador, registro do atendimento preservado'() {
    const db = await fresh(); const { u, plan } = await delivered(db); await session(db, u, plan.id);
    await fails(rpc(db, ADMIN, `admin_delete_student($1,'compradora@teste.local')`, [u]), /pedido/i);
    await rpc(db, u, 'request_data_deletion()'); await rpc(db, u, 'request_data_deletion()');
    assert.ok((await rpc(db, ADMIN, 'admin_program_buyers()')).find((x) => x.user_id === u).deletion_requested_at);
    await fails(rpc(db, u, `admin_delete_student($1,'compradora@teste.local')`, [u]), /restrito/i);
    await fails(rpc(db, ADMIN, `admin_delete_student($1,'errado@x.com')`, [u]), /não confere/i);
    await fails(rpc(db, ADMIN, `admin_delete_student($1,'antiga1@teste.local')`, [OLD]), /contas anteriores|pedido/i);
    await rpc(db, ADMIN, `admin_delete_student($1,'compradora@teste.local')`, [u]);
    // a conta de login sai pela função admin-delete-student (API de administração), não pelo banco
    assert.equal((await db.query(`SELECT count(*)::int n FROM auth.users WHERE id=$1`, [u])).rows[0].n, 1);
    assert.deepEqual((await rpc(db, ADMIN, 'admin_data_requests()')).map((r) => r.user_id), [u]); // segue na lista até a conta de login sair
    await rpc(db, ADMIN, `admin_delete_student($1,'compradora@teste.local')`, [u]); // se a API falhar, dá para repetir
    await fails(rpc(db, ADMIN, `admin_delete_student($1,'errado@x.com')`, [u]), /não confere/i);
    await db.query(`DELETE FROM auth.users WHERE id=$1`, [u]); // o que a API de administração faz
    assert.equal((await rpc(db, ADMIN, 'admin_data_requests()')).length, 0);
    for (const t of ['profiles','workout_plans','workout_sessions','exercise_loads','exercise_load_history','subscriptions','user_onboarding_data','block2_requests'])
      assert.equal((await db.query(`SELECT count(*)::int n FROM ${t} WHERE user_id=$1`, [u])).rows[0].n, 0, t);
    assert.equal((await db.query(`SELECT count(*)::int n FROM auth.users WHERE id=$1`, [u])).rows[0].n, 0);
    for (const t of ['plan_approvals','service_consents','par_q_responses'])
      assert.equal((await db.query(`SELECT count(*)::int n FROM ${t} WHERE user_id=$1`, [u])).rows[0].n, 1, t);
    assert.equal((await db.query(`SELECT count(*)::int n FROM data_requests WHERE resolved_at IS NOT NULL`)).rows[0].n, 1);
    // quem criar conta de novo com o mesmo e-mail não herda a compra nem os dados
    const again = await newUser(db, 'compradora@teste.local');
    assert.notEqual((await check(db, again)).allowed, true);
  },
  async 'painel não mostra saúde de conta com e-mail não confirmado'() {
    const db = await fresh(); const x = await newUser(db, 'alguem@teste.local', false);
    await db.exec(`ALTER TABLE par_q_responses DISABLE TRIGGER USER`);
    await db.query(`INSERT INTO par_q_responses(user_id,version,answers,any_yes) VALUES ($1,1,$2,true)`, [x, { ...no, q1: true }]);
    await db.exec(`ALTER TABLE par_q_responses ENABLE TRIGGER USER`);
    await fails(release(db, 'alguem@teste.local'), /análise/i);
    assert.deepEqual(await rpc(db, ADMIN, 'admin_program_buyers()'), []);
  },
  async 'registro do atendimento é apagado 12 meses depois da entrega, e só ele'() {
    const db = await fresh(); const { u, plan } = await delivered(db); const novo = await delivered(db, 'recente@teste.local');
    await db.exec(`ALTER TABLE par_q_responses DISABLE TRIGGER USER`);
    await db.query(`INSERT INTO par_q_responses(user_id,version,answers) VALUES ($1,1,$2)`, [OLD, no]);
    await db.exec(`ALTER TABLE par_q_responses ENABLE TRIGGER USER`);
    await fails(rpc(db, u, 'admin_purge_old_records()'), /restrito/i);
    assert.equal(await rpc(db, ADMIN, 'admin_purge_old_records()'), 0);
    await db.query(`UPDATE program_access SET delivered_at = now() - interval '13 months', expires_at = now() - interval '11 months' WHERE user_id = $1`, [u]);
    assert.equal(await rpc(db, ADMIN, 'admin_purge_old_records()'), 1);
    assert.equal(await rpc(db, ADMIN, 'admin_purge_old_records()'), 0);
    const n = async (t, id) => (await db.query(`SELECT count(*)::int n FROM ${t} WHERE user_id=$1`, [id])).rows[0].n;
    for (const t of ['plan_approvals','service_consents','par_q_responses','workout_plans']) {
      assert.equal(await n(t, u), 0, t); assert.equal(await n(t, novo.u), 1, t);
    }
    assert.equal((await db.query(`SELECT count(*)::int n FROM program_drafts WHERE plan_id=$1`, [plan.id])).rows[0].n, 0);
    assert.equal(await n('program_access', u), 1); // dados da compra ficam
    assert.equal(await n('par_q_responses', OLD), 1); assert.equal(await n('workout_plans', OLD), 1);
    await fails(db.exec(`DELETE FROM plan_approvals`), /não pode ser alterado/i); // a trava volta depois da limpeza
  },
  async 'limpeza roda sozinha todo dia, com a mesma regra, e o app não chama a função interna'() {
    const db = await fresh(); const { u } = await delivered(db); const novo = await delivered(db, 'recente@teste.local');
    const job = (await db.query(`SELECT schedule, command FROM cron.job WHERE jobname = 'limpeza-12-meses'`)).rows;
    assert.deepEqual(job, [{ schedule: '15 6 * * *', command: 'SELECT public.purge_old_records()' }]);
    await fails(rpc(db, u, 'purge_old_records()'), /permission denied|permissão negada/i);
    await fails(as(db, null, 'SELECT public.purge_old_records()', [], 'anon'), /permission denied|permissão negada/i);
    assert.equal((await db.query(`SELECT public.purge_old_records() n`)).rows[0].n, 0);
    await db.query(`UPDATE program_access SET delivered_at = now() - interval '13 months', expires_at = now() - interval '11 months' WHERE user_id = $1`, [u]);
    assert.equal((await db.query(job[0].command.replace('SELECT public.purge_old_records()', 'SELECT public.purge_old_records() n'))).rows[0].n, 1);
    const n = async (t, id) => (await db.query(`SELECT count(*)::int n FROM ${t} WHERE user_id=$1`, [id])).rows[0].n;
    for (const t of ['plan_approvals','service_consents','workout_plans']) { assert.equal(await n(t, u), 0, t); assert.equal(await n(t, novo.u), 1, t); }
    await fails(db.exec(`DELETE FROM plan_approvals`), /não pode ser alterado/i);
  },
  async 'quem comprou de novo não perde o registro da compra nova'() {
    const db = await fresh(); const { u } = await delivered(db);
    await db.query(`UPDATE program_access SET delivered_at = now() - interval '13 months', expires_at = now() - interval '11 months' WHERE user_id = $1`, [u]);
    await release(db, 'compradora@teste.local', '2');
    const p2 = await save(db, u); await rpc(db, ADMIN, 'admin_approve_plan($1,null,null)', [p2.id]);
    assert.equal(await rpc(db, ADMIN, 'admin_purge_old_records()'), 1);
    assert.deepEqual((await db.query(`SELECT plan_id FROM plan_approvals WHERE user_id=$1`, [u])).rows.map((r) => r.plan_id), [p2.id]);
    assert.equal((await status(db, u)).code, null); // aceite e triagem em uso continuam
  },
  async 'rascunho sem frequência semanal usa o número de treinos'() {
    const db = await fresh(); const u = await buyer(db);
    const { weeklyFrequency, ...semFreq } = PLAN;
    await svc(db, `SELECT public.save_program_draft($1,$2,'{}','r','m')`, [u, semFreq]);
    assert.equal((await as(db, u, `SELECT weekly_frequency f FROM workout_plans`))[0].f, 1);
  },
  async 'política de privacidade conta que o histórico de conta antiga vai para a IA'() {
    const db = await fresh();
    assert.match(JSON.stringify((await db.query(`SELECT privacy_sections p FROM service_terms WHERE is_current`)).rows[0].p), /resumo dos treinos já feitos/);
  },
  async 'versão 3 entra como atual e a versão 2 fica guardada sem mudança'() {
    const db = await fresh({ v3: false });
    const v2 = async () => (await db.query(`SELECT to_jsonb(t) - 'is_current' r FROM service_terms t WHERE version='2'`)).rows[0].r;
    const antes = await v2();
    await db.exec(v3Sql());
    assert.deepEqual(await v2(), antes);
    assert.deepEqual((await db.query(`SELECT version, is_current c FROM service_terms ORDER BY version`)).rows,
      [{ version: '2', c: false }, { version: '3', c: true }]);
    const r = (await db.query(`SELECT content_hash = encode(sha256(convert_to(sections::text || privacy_sections::text, 'UTF8')), 'hex') hash,
      effective_at::text = '${DIA}' dia, sections s, privacy_sections p FROM service_terms WHERE version='3'`)).rows[0];
    assert.equal(r.hash, true); assert.equal(r.dia, true);
    assert.match(JSON.stringify(r.s), /A compra é única, sem mensalidade/); assert.doesNotMatch(JSON.stringify(r.s), /O pagamento é único/);
    assert.match(JSON.stringify(r.p), /Eles podem incluir informações que identificam você/);
    const u = await release(db, 'v3@teste.local');
    await fails(rpc(db, u, `accept_service_terms('2',true,true)`), /versão mais nova/i);
    await accept(db, u);
    assert.equal((await db.query(`SELECT term_version v FROM service_consents WHERE user_id=$1`, [u])).rows[0].v, '3');
  },
  async 'versão 3 só entra com a data de publicação definida e não aceita outra data depois'() {
    const db = await fresh({ v3: false });
    await fails(db.exec(v3Sql(null)), /Defina a data/); await db.exec('ROLLBACK');
    assert.equal(await version(db), '2');
    await db.exec(v3Sql());
    await fails(db.exec(v3Sql('2026-12-16')), /texto ou data diferente/); await db.exec('ROLLBACK');
    assert.equal((await db.query(`SELECT effective_at::text d FROM service_terms WHERE version='3'`)).rows[0].d, DIA);
  },
  async 'versão 3 para se já houver compra ou aceite'() {
    const db = await fresh({ v3: false }); await release(db, 'c@teste.local');
    await fails(db.exec(v3Sql()), /Já existe compra ou aceite/); await db.exec('ROLLBACK');
    assert.equal(await version(db), '2');
    const db2 = await fresh({ v3: false });
    await db2.query(`INSERT INTO service_consents(user_id,kind,term_version,content_hash,accepted_service,accepted_health_data) VALUES ($1,'accept','2','h',true,true)`, [OLD]);
    await fails(db2.exec(v3Sql()), /Já existe compra ou aceite/); await db2.exec('ROLLBACK');
    assert.equal(await version(db2), '2');
  },
  async 'versão 3 só entra depois da conta nascer com a compra'() {
    const db = await fresh({ migrate: false });
    const f = readdirSync(mig).find((n) => /entrega_8_semanas/.test(n));
    await db.exec(readFileSync(new URL(f, mig), 'utf8'));
    await fails(db.exec(v3Sql()), /Aplique antes/); await db.exec('ROLLBACK');
    assert.equal(await version(db), '2');
  },
  async 'versão 3 rodada de novo não muda nada, mesmo com compra ou versão 4'() {
    const db = await fresh(); const u = await release(db, 'c@teste.local'); await accept(db, u);
    const tudo = async () => (await db.query(`SELECT to_jsonb(t) r FROM service_terms t ORDER BY version`)).rows;
    const antes = await tudo(); await db.exec(v3Sql()); assert.deepEqual(await tudo(), antes);
    assert.equal((await status(db, u)).code === 'TERMO_PENDENTE', false);
    await db.exec(`UPDATE service_terms SET is_current=false WHERE is_current;
      INSERT INTO service_terms SELECT '4', sections, privacy_sections, content_hash, effective_at, true FROM service_terms WHERE version='3'`);
    await db.exec(v3Sql()); assert.equal(await version(db), '4');
  },
  async 'versão 3 para se já existir outra versão 3 ou se a atual não for a 2'() {
    const db = await fresh({ v3: false });
    await db.exec(`INSERT INTO service_terms SELECT '3', '[]'::jsonb, '[]'::jsonb, 'x', effective_at, false FROM service_terms WHERE version='2'`);
    await fails(db.exec(v3Sql()), /texto ou data diferente/); await db.exec('ROLLBACK');
    assert.equal(await version(db), '2');
    const db2 = await fresh({ v3: false });
    await db2.exec(`UPDATE service_terms SET is_current=false`);
    await fails(db2.exec(v3Sql()), /versão atual não é a 2/); await db2.exec('ROLLBACK');
    assert.equal((await db2.query(`SELECT count(*)::int n FROM service_terms WHERE version='3'`)).rows[0].n, 0);
  },
  async 'conta antiga também pode pedir cópia dos dados'() {
    const db = await fresh(); assert.equal((await rpc(db, OLD, 'my_data_export()')).plans.length, 1);
  },
};

let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log('ok   ', name); }
  catch (e) { bad++; console.log('FALHA', name, '\n      ', String(e.message).split('\n').slice(0, 6).join(' | '), '\n      ', (e.stack ?? '').split('\n').find((l) => l.includes('.test.mjs:')) ?? ''); }
}
console.log(`${Object.keys(tests).length - bad}/${Object.keys(tests).length} passaram`);
process.exit(bad ? 1 : 0);
