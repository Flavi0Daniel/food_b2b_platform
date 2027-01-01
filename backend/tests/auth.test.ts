import { auth, http } from './helpers/api';
import { resetDb } from './helpers/db';
import { PASSWORDS, seedWorld, World } from './helpers/seed';

describe('autenticação e permissões', () => {
  let w: World;
  beforeAll(async () => {
    await resetDb();
    w = await seedWorld();
  });

  describe('registo e login', () => {
    it('o registo cria um CLIENTE, devolve tokens e nunca devolve a senha', async () => {
      const res = await http().post('/api/auth/register').send({ name: 'Maria Silva', email: 'maria@test.local', password: 'Senha@12345' });
      expect(res.status).toBe(201);
      expect(res.body.data.user.role).toBe('CLIENT');
      expect(res.body.data.accessToken).toEqual(expect.any(String));
      expect(JSON.stringify(res.body)).not.toMatch(/password|senha@12345|hash/i);
    });

    it('não deixa registar o mesmo email duas vezes', async () => {
      const res = await http().post('/api/auth/register').send({ name: 'Outra Maria', email: 'MARIA@test.local', password: 'Senha@12345' });
      expect(res.status).toBe(409);
    });

    it('recusa uma senha fraca', async () => {
      const res = await http().post('/api/auth/register').send({ name: 'Fraco', email: 'fraco@test.local', password: '123' });
      expect(res.status).toBe(400);
    });

    it('ninguém se regista a si próprio como administrador (o perfil não se escolhe)', async () => {
      const res = await http().post('/api/auth/register').send({ name: 'Hacker', email: 'hacker@test.local', password: 'Senha@12345', role: 'ADMIN' });
      expect(res.status).toBe(400); // schema estrito: campo desconhecido é recusado
      const login = await http().post('/api/auth/login').send({ email: 'hacker@test.local', password: 'Senha@12345' });
      expect(login.status).not.toBe(200);
    });

    it('login com senha errada e com email inexistente dão a MESMA resposta (não revela que contas existem)', async () => {
      const wrongPassword = await http().post('/api/auth/login').send({ email: w.client.email, password: 'errada-errada' });
      const unknownEmail = await http().post('/api/auth/login').send({ email: 'ninguem@test.local', password: 'errada-errada' });
      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
    });
  });

  describe('sessão', () => {
    it('o refresh troca o par de tokens e o refresh token antigo deixa de servir (rotação)', async () => {
      const login = await http().post('/api/auth/login').send({ email: w.client.email, password: w.client.password });
      const first = login.body.data.refreshToken as string;

      // sem pausa: emitido e renovado no mesmo segundo (era aqui que os tokens saíam iguais)
      const refreshed = await http().post('/api/auth/refresh').send({ refreshToken: first });
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data.refreshToken).not.toBe(first);

      const reuse = await http().post('/api/auth/refresh').send({ refreshToken: first });
      expect(reuse.status).toBe(401);
    });

    it('o logout invalida o refresh token', async () => {
      const login = await http().post('/api/auth/login').send({ email: w.client.email, password: w.client.password });
      const { refreshToken, accessToken } = login.body.data as { refreshToken: string; accessToken: string };
      const out = await http().post('/api/auth/logout').set(auth(accessToken)).send({ refreshToken });
      expect(out.status).toBe(200);
      expect((await http().post('/api/auth/refresh').send({ refreshToken })).status).toBe(401);
    });

    it('sem token não há acesso; com um token inventado também não', async () => {
      expect((await http().get('/api/orders')).status).toBe(401);
      expect((await http().get('/api/orders').set(auth('token.inventado.xyz'))).status).toBe(401);
    });
  });

  describe('permissões por perfil (RBAC)', () => {
    it('o cliente não acede a nada da equipa', async () => {
      expect((await http().get('/api/users').set(auth(w.client.token))).status).toBe(403);
      expect((await http().post('/api/products').set(auth(w.client.token)).send({ categoryId: w.categoryId, name: 'X', baseUnit: 'KG' })).status).toBe(403);
      expect((await http().get('/api/dashboard').set(auth(w.client.token))).status).toBe(403);
      expect((await http().get('/api/supplier-products').set(auth(w.client.token))).status).toBe(403);
    });

    it('o fornecedor e a transportadora não veem o dashboard nem a lista de utilizadores', async () => {
      for (const actor of [w.supplier, w.carrier]) {
        expect((await http().get('/api/dashboard').set(auth(actor.token))).status).toBe(403);
        expect((await http().get('/api/users').set(auth(actor.token))).status).toBe(403);
      }
    });

    it('o operador vê a lista de utilizadores mas não cria contas nem altera o catálogo', async () => {
      expect((await http().get('/api/users').set(auth(w.operator.token))).status).toBe(200);
      const create = await http().post('/api/users').set(auth(w.operator.token)).send({ name: 'X', email: 'x@test.local', password: PASSWORDS.supplier, role: 'SUPPLIER' });
      expect(create.status).toBe(403);
      expect((await http().patch(`/api/products/${w.productId}/price`).set(auth(w.operator.token)).send({ sellPrice: 1 })).status).toBe(403);
    });

    it('nem o administrador cria outro administrador pela API (só pelo script create-admin)', async () => {
      const res = await http().post('/api/users').set(auth(w.admin.token)).send({ name: 'Outro Admin', email: 'admin2@test.local', password: 'Admin@12345', role: 'ADMIN' });
      expect(res.status).toBe(400);
    });

    it('uma conta bloqueada perde o acesso na hora, incluindo a sessão que já tinha aberta', async () => {
      const reg = await http().post('/api/auth/register').send({ name: 'A Bloquear', email: 'bloquear@test.local', password: 'Senha@12345' });
      const { accessToken, refreshToken } = reg.body.data as { accessToken: string; refreshToken: string };
      const userId = reg.body.data.user.id as number;
      expect((await http().get('/api/auth/me').set(auth(accessToken))).status).toBe(200);

      expect((await http().patch(`/api/users/${userId}/status`).set(auth(w.admin.token)).send({ status: 'BLOCKED' })).status).toBe(200);

      expect((await http().post('/api/auth/login').send({ email: 'bloquear@test.local', password: 'Senha@12345' })).status).not.toBe(200);
      expect((await http().get('/api/auth/me').set(auth(accessToken))).status).toBe(401); // o token ainda não expirou, mas a conta sim
      expect((await http().post('/api/auth/refresh').send({ refreshToken })).status).toBe(403);
    });

    it('ao desbloquear, a conta volta a funcionar', async () => {
      const login = await http().post('/api/auth/login').send({ email: 'maria@test.local', password: 'Senha@12345' });
      const { accessToken } = login.body.data as { accessToken: string };
      const userId = login.body.data.user.id as number;
      await http().patch(`/api/users/${userId}/status`).set(auth(w.admin.token)).send({ status: 'BLOCKED' });
      expect((await http().get('/api/auth/me').set(auth(accessToken))).status).toBe(401);
      await http().patch(`/api/users/${userId}/status`).set(auth(w.admin.token)).send({ status: 'ACTIVE' });
      expect((await http().get('/api/auth/me').set(auth(accessToken))).status).toBe(200);
    });
  });

  describe('proteção contra força bruta', () => {
    afterAll(() => {
      delete process.env.ENABLE_RATE_LIMIT;
    });

    it('o limitador de login bloqueia depois de demasiadas tentativas falhadas (429)', async () => {
      process.env.ENABLE_RATE_LIMIT = 'true'; // nos testes os limites estão desligados; aqui ligam-se de propósito
      const statuses: number[] = [];
      for (let i = 0; i < 15; i++) {
        statuses.push((await http().post('/api/auth/login').send({ email: w.client.email, password: `errada-${i}-xxxx` })).status);
      }
      expect(statuses).toContain(429);
      expect(statuses[statuses.length - 1]).toBe(429);
      expect(statuses.slice(0, 3)).toEqual([401, 401, 401]); // as primeiras tentativas passam (e falham por senha errada)
    });
  });
});
