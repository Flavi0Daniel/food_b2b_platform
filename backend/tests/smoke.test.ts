import { http, auth } from './helpers/api';
import { assertTestDatabase, resetDb, sql } from './helpers/db';
import { seedWorld, World } from './helpers/seed';

describe('infraestrutura de testes', () => {
  let w: World;
  beforeAll(async () => {
    await resetDb();
    w = await seedWorld();
  });

  it('só corre numa base de dados de teste (terminada em _test)', async () => {
    expect(await assertTestDatabase()).toMatch(/_test$/);
  });

  it('a API responde e o mundo de teste foi montado', async () => {
    expect((await http().get('/health')).status).toBe(200);
    const me = await http().get('/api/auth/me').set(auth(w.client.token));
    expect(me.body.data.role).toBe('CLIENT');
    expect(await sql('SELECT role FROM users ORDER BY id')).toEqual([
      { role: 'ADMIN' }, { role: 'OPERATOR' }, { role: 'SUPPLIER' }, { role: 'CARRIER' }, { role: 'CLIENT' },
    ]);
  });
});
