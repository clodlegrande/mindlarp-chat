import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { it, assert } from 'vitest';
it('enforces both token windows and the Free coding cap in PostgreSQL', async () => {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
create schema chat;create schema mindlarp;
create table chat.usage_events(id bigserial primary key,user_id uuid,conversation_id uuid,provider text,model text,mode text,agent_mode boolean,skills text[],status text,created_at timestamptz default now(),total_tokens int default 0);
create table mindlarp.usage_events(user_id uuid,created_at timestamptz default now());`);
  const sql = readFileSync('supabase/migrations/20270102000000_quota_windows.sql', 'utf8');
  const uid = "'00000000-0000-0000-0000-000000000001'";
  const account = "'00000000-0000-0000-0000-000000000002'";
  const query = async (q: string) =>
    (
      await db.query<{ result: Record<string, number | string | boolean> }>(
        'select ' + q + ' as result',
      )
    ).rows[0].result;
  const windows = () => query('chat.quota_windows(' + uid + ',' + account + ')');
  const reserve = (mode = 'chat', cost = 20) =>
    query(
      `chat.reserve_usage_windows(${uid},${account},1000,100,300,null,'test','larp-1','${mode}','{}',${cost},80,1)`,
    );
  for (const time of ['2027-01-04 01:00:00+00', '2027-01-06 14:00:00+00']) {
    const clock = "timestamptz '" + time + "'";
    // Pin transaction time to test Monday rollover and a normal weekday.
    await db.exec(sql.replaceAll('now()', clock));
    await db.exec(`truncate chat.usage_events,mindlarp.usage_events;
 alter table chat.usage_events alter column created_at set default ${clock};
 insert into mindlarp.usage_events values (${account},${clock}-interval '30 minutes',15,200),(${account},${clock},500,503);
 insert into chat.usage_events(user_id,created_at,status,total_tokens,mode) values
 (${uid},${clock}-interval '2 hours','complete',10,'coding'),
 (${uid},${clock}-interval '5 hours','stopped',5,'chat'),
 (${uid},${clock},'error',500,'chat');`);
    const result = await windows();
    assert.equal(result.fiveHour, 25);
    assert.equal(result.week, time.includes('01-04') ? 15 : 30);
    assert.equal(result.coding, time.includes('01-04') ? 0 : 10);
    assert.equal(Date.parse(String(result.weekNext)), Date.parse('2027-01-11T00:00:00Z'));
    assert.equal((await reserve()).budget, 75);
    assert.equal((await reserve()).window, '5h');
    await db.exec("update chat.usage_events set status='error' where status='pending'");
    assert.equal((await windows()).fiveHour, 25);
    assert.equal((await reserve('chat', 101)).oversized, true);
  }
  await db.exec(
    `insert into chat.usage_events(user_id,created_at,status,total_tokens,mode) values(${uid},'2027-01-05','complete',300,'agent')`,
  );
  assert.equal((await reserve('coding')).cap, 'coding');
  assert.ok((await reserve()).id);
  await db.exec(
    `insert into chat.usage_events(user_id,created_at,status,total_tokens,mode) values(${uid},'2027-01-05','complete',800,'chat')`,
  );
  assert.equal((await reserve()).window, 'week');

  await db.close();
}, 30000);
