import { auth, http, idem, PNG_1X1, tomorrow } from './helpers/api';
import { resetDb, sql } from './helpers/db';
import { placeOrder, rejectPayment, submitPayment, submitPaymentOk, validatePayment } from './helpers/flow';
import { registerClient, seedWorld, World } from './helpers/seed';

describe('encomendas e pagamentos', () => {
  let w: World;
  let other: { id: number; token: string; addressId: number };
  const orderCount = async () => Number((await sql<{ n: number }>('SELECT COUNT(*) AS n FROM orders'))[0].n);

  beforeAll(async () => {
    await resetDb();
    w = await seedWorld();
    other = await registerClient('outro@test.local');
  });

  describe('criar encomenda', () => {
    it('o total é quantidade × preço de venda e fica fixo no momento da compra', async () => {
      const first = await placeOrder(w.client.token, w.clientAddressId, w.productId, 5);
      expect(Number(first.totalAmount)).toBe(7500);
      expect(first.orderStatus).toBe('PENDING_PAYMENT');

      await http().patch(`/api/products/${w.productId}/price`).set(auth(w.admin.token)).send({ sellPrice: 2000 });
      const detail = await http().get(`/api/orders/${first.id}`).set(auth(w.client.token));
      expect(Number(detail.body.data.totalAmount)).toBe(7500); // o preço novo não mexe numa encomenda já feita

      const second = await placeOrder(w.client.token, w.clientAddressId, w.productId, 5);
      expect(Number(second.totalAmount)).toBe(10000);
      await http().patch(`/api/products/${w.productId}/price`).set(auth(w.admin.token)).send({ sellPrice: 1500 });
    });

    it('a mesma chave de idempotência não cria duas encomendas (duplo clique, rede lenta)', async () => {
      const key = idem();
      const body = { deliveryAddressId: w.clientAddressId, requestedDeliveryDate: tomorrow(), items: [{ productId: w.productId, quantity: 2 }] };
      const before = await orderCount();

      const a = await http().post('/api/orders').set(auth(w.client.token)).set('X-Idempotency-Key', key).send(body);
      const b = await http().post('/api/orders').set(auth(w.client.token)).set('X-Idempotency-Key', key).send(body);

      expect(a.status).toBe(201);
      expect(b.body.data.id).toBe(a.body.data.id);
      expect(await orderCount()).toBe(before + 1);
    });

    it('sem chave de idempotência o pedido é recusado', async () => {
      const res = await http().post('/api/orders').set(auth(w.client.token)).send({ deliveryAddressId: w.clientAddressId, requestedDeliveryDate: tomorrow(), items: [{ productId: w.productId, quantity: 1 }] });
      expect(res.status).toBe(400);
    });

    it('o cliente não encomenda para a morada de outra pessoa', async () => {
      const before = await orderCount();
      const res = await http().post('/api/orders').set(auth(w.client.token)).set('X-Idempotency-Key', idem())
        .send({ deliveryAddressId: other.addressId, requestedDeliveryDate: tomorrow(), items: [{ productId: w.productId, quantity: 1 }] });
      expect(res.status).not.toBe(201);
      expect(await orderCount()).toBe(before);
    });

    it('produto indisponível e quantidade inválida são recusados', async () => {
      const make = (quantity: number) => http().post('/api/orders').set(auth(w.client.token)).set('X-Idempotency-Key', idem())
        .send({ deliveryAddressId: w.clientAddressId, requestedDeliveryDate: tomorrow(), items: [{ productId: w.productId, quantity }] });
      expect((await make(0)).status).toBe(400);
      expect((await make(-3)).status).toBe(400);

      await http().patch(`/api/products/${w.productId}/availability`).set(auth(w.admin.token)).send({ isAvailable: false });
      expect((await make(1)).status).toBeGreaterThanOrEqual(400);
      await http().patch(`/api/products/${w.productId}/availability`).set(auth(w.admin.token)).send({ isAvailable: true });
    });

    it('uma encomenda só é visível ao próprio cliente e à equipa', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      expect((await http().get(`/api/orders/${order.id}`).set(auth(other.token))).status).toBe(404);
      expect((await http().get(`/api/orders/${order.id}`).set(auth(w.client.token))).status).toBe(200);
      expect((await http().get(`/api/orders/${order.id}`).set(auth(w.admin.token))).status).toBe(200);
      const list = await http().get('/api/orders?page=1&pageSize=100').set(auth(other.token));
      expect(list.body.data).toHaveLength(0);
    });
  });

  describe('pagamento', () => {
    it('submeter só a referência põe a encomenda a aguardar aprovação e o pagamento por validar', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 5);
      const paymentId = await submitPaymentOk(w.client.token, order.id, 'REF-SO-REFERENCIA');

      const detail = await http().get(`/api/orders/${order.id}`).set(auth(w.client.token));
      expect(detail.body.data.orderStatus).toBe('AWAITING_APPROVAL');
      const [row] = await sql<{ status: string; amount: string; method: string }>('SELECT status, amount, method FROM payments WHERE id = ?', [paymentId]);
      expect(row.status).toBe('PENDING');
      expect(Number(row.amount)).toBe(Number(order.totalAmount)); // o valor vem da encomenda, não do cliente
    });

    it('não se submete um 2.º pagamento enquanto o 1.º está por validar', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      await submitPaymentOk(w.client.token, order.id, 'REF-DUPLO-A');
      expect((await submitPayment(w.client.token, order.id, 'REF-DUPLO-B')).status).toBe(409);
    });

    it('a mesma referência não serve para duas encomendas (pendente ou validada); depois de rejeitada, serve', async () => {
      const first = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      const paymentId = await submitPaymentOk(w.client.token, first.id, 'REF-REUTILIZADA');

      const second = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      expect((await submitPayment(w.client.token, second.id, 'REF-REUTILIZADA')).status).toBe(409); // pendente

      expect((await validatePayment(w.admin.token, paymentId)).status).toBe(200);
      expect((await submitPayment(w.client.token, second.id, 'REF-REUTILIZADA')).status).toBe(409); // validada

      const third = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      const rejectedId = await submitPaymentOk(w.client.token, third.id, 'REF-FOI-REJEITADA');
      expect((await rejectPayment(w.admin.token, rejectedId)).status).toBe(200);
      const fourth = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      expect((await submitPayment(w.client.token, fourth.id, 'REF-FOI-REJEITADA')).status).toBe(201); // rejeitada: pode voltar a usar-se
    });

    it('rejeitar devolve a encomenda a pendente de pagamento e o cliente pode voltar a submeter', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      const paymentId = await submitPaymentOk(w.client.token, order.id, 'REF-REJEITAR-1');
      expect((await rejectPayment(w.admin.token, paymentId, 'Valor não confere')).status).toBe(200);

      const detail = await http().get(`/api/orders/${order.id}`).set(auth(w.client.token));
      expect(detail.body.data.orderStatus).toBe('PENDING_PAYMENT');
      expect((await submitPayment(w.client.token, order.id, 'REF-REJEITAR-2')).status).toBe(201);
    });

    it('só o Admin valida e rejeita: o operador e o cliente levam 403', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      const paymentId = await submitPaymentOk(w.client.token, order.id, 'REF-PERMISSOES');
      for (const actor of [w.operator, w.client, w.supplier, w.carrier]) {
        expect((await validatePayment(actor.token, paymentId)).status).toBe(403);
        expect((await rejectPayment(actor.token, paymentId)).status).toBe(403);
      }
      const [row] = await sql<{ status: string }>('SELECT status FROM payments WHERE id = ?', [paymentId]);
      expect(row.status).toBe('PENDING'); // nada mudou
    });

    it('o cliente não submete pagamento numa encomenda que não é dele', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      expect((await submitPayment(other.token, order.id, 'REF-ALHEIA')).status).toBe(404);
    });
  });

  describe('comprovativo (ficheiro)', () => {
    it('um PNG válido é aceite e só o dono e a equipa o conseguem abrir', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      const res = await submitPayment(w.client.token, order.id, 'REF-COM-FICHEIRO', { buffer: PNG_1X1, filename: 'comprovativo.png', contentType: 'image/png' });
      expect(res.status).toBe(201);
      const proofUrl = res.body.data.proofUrl as string;
      expect(proofUrl).toMatch(/^\/api\/files\/payments\/.+\.png$/);

      expect((await http().get(proofUrl).set(auth(w.client.token))).status).toBe(200);
      expect((await http().get(proofUrl).set(auth(w.admin.token))).status).toBe(200);
      expect((await http().get(proofUrl).set(auth(other.token))).status).toBeGreaterThanOrEqual(403);
      expect((await http().get(proofUrl).set(auth(w.supplier.token))).status).toBeGreaterThanOrEqual(403);
      expect((await http().get(proofUrl)).status).toBe(401);
    });

    it('texto disfarçado de PNG é recusado (o servidor verifica o conteúdo, não a extensão)', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      const fake = await submitPayment(w.client.token, order.id, 'REF-FALSO-PNG', { buffer: Buffer.from('isto não é uma imagem, é texto'), filename: 'falso.png', contentType: 'image/png' });
      expect(fake.status).toBe(400);
      const [{ n }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM payments WHERE order_id = ?', [order.id]);
      expect(Number(n)).toBe(0); // e não ficou pagamento a meio
    });

    it('tipos de ficheiro não permitidos e ficheiros acima de 5 MB são recusados', async () => {
      const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
      const html = await submitPayment(w.client.token, order.id, 'REF-HTML', { buffer: Buffer.from('<script>alert(1)</script>'), filename: 'x.html', contentType: 'text/html' });
      expect(html.status).toBe(400);
      const big = Buffer.concat([PNG_1X1, Buffer.alloc(6 * 1024 * 1024)]);
      const huge = await submitPayment(w.client.token, order.id, 'REF-GRANDE', { buffer: big, filename: 'grande.png', contentType: 'image/png' });
      expect([400, 413]).toContain(huge.status);
    });
  });
});
