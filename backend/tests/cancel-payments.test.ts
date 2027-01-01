import { auth, http } from './helpers/api';
import { resetDb, sql } from './helpers/db';
import { cancelOrder, dashboardPending, pendingQueue, placeOrder, rejectPayment, submitPayment, submitPaymentOk, validatePayment } from './helpers/flow';
import { seedWorld, World } from './helpers/seed';

/**
 * Regressão de um defeito real: uma encomenda cancelada deixava o pagamento "por validar" preso para sempre
 * na fila do Admin (sem poder ser validado nem rejeitado) e inflacionava o contador do dashboard.
 */
describe('cancelar encomendas e os seus pagamentos', () => {
  let w: World;
  const paymentStatus = async (id: number) => (await sql<{ status: string }>('SELECT status FROM payments WHERE id = ?', [id]))[0].status;

  beforeAll(async () => {
    await resetDb();
    w = await seedWorld();
  });

  it('cancelar anula o pagamento por validar e a encomenda sai da fila do Admin', async () => {
    const legit = await placeOrder(w.client.token, w.clientAddressId, w.productId, 5);
    const legitPayment = await submitPaymentOk(w.client.token, legit.id, 'REF-LEGITIMA');
    const doomed = await placeOrder(w.client.token, w.clientAddressId, w.productId, 5);
    const doomedPayment = await submitPaymentOk(w.client.token, doomed.id, 'REF-A-CANCELAR');
    expect(await pendingQueue(w.admin.token)).toEqual([legitPayment, doomedPayment]);

    const res = await cancelOrder(w.client.token, doomed.id, 'Desisti da compra');
    expect(res.status).toBe(200);
    expect(res.body.data.orderStatus).toBe('CANCELLED');

    expect(await paymentStatus(doomedPayment)).toBe('CANCELLED'); // anulado, não "rejeitado" nem "pendente"
    expect(await pendingQueue(w.admin.token)).toEqual([legitPayment]); // só sobra o legítimo
    expect(await paymentStatus(legitPayment)).toBe('PENDING'); // o outro não foi tocado
  });

  it('o dashboard nunca conta mais pagamentos pendentes do que encomendas por aprovar', async () => {
    const queue = await pendingQueue(w.admin.token);
    const dash = await dashboardPending(w.admin.token);
    expect(dash.pendingPayments).toBe(queue.length); // o contador é a fila
    expect(dash.pendingPayments).toBeLessThanOrEqual(dash.awaitingApproval); // o defeito dava 2 pendentes para 1 encomenda

    const [{ zombies }] = await sql<{ zombies: number }>(
      "SELECT COUNT(*) AS zombies FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.status = 'PENDING' AND o.order_status <> 'AWAITING_APPROVAL'",
    );
    expect(Number(zombies)).toBe(0);
  });

  it('o Admin é avisado, com método, valor e referência, de que talvez haja um reembolso a fazer', async () => {
    const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 5);
    await submitPaymentOk(w.client.token, order.id, 'REF-REEMBOLSO');
    await cancelOrder(w.client.token, order.id);

    const [row] = await sql<{ message: string }>("SELECT message FROM notifications WHERE related_order_id = ? AND message LIKE 'O cliente cancelou%' LIMIT 1", [order.id]);
    expect(row.message).toContain(order.orderNumber);
    expect(row.message).toMatch(/Multicaixa Express, 7.?500 Kz, ref\. REF-REEMBOLSO/);
    expect(row.message).toContain('trate o reembolso');
  });

  it('sem pagamento a aviso é o simples, e cancelar corre bem', async () => {
    const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
    const res = await cancelOrder(w.client.token, order.id);
    expect(res.body.data.orderStatus).toBe('CANCELLED');
    const [row] = await sql<{ message: string }>("SELECT message FROM notifications WHERE related_order_id = ? AND message LIKE 'O cliente cancelou%' LIMIT 1", [order.id]);
    expect(row.message).not.toContain('pagamento');
  });

  it('o Admin também cancela, o pagamento fica anulado e o cliente é avisado', async () => {
    const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
    const paymentId = await submitPaymentOk(w.client.token, order.id, 'REF-ADMIN-CANCELA');
    const res = await cancelOrder(w.admin.token, order.id, 'Produto indisponível');
    expect(res.body.data.orderStatus).toBe('CANCELLED');
    expect(await paymentStatus(paymentId)).toBe('CANCELLED');
    const [{ n }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND related_order_id = ?', [w.client.id, order.id]);
    expect(Number(n)).toBeGreaterThanOrEqual(1);
  });

  it('o cliente NÃO cancela uma encomenda cujo pagamento já foi validado (o dinheiro entrou)', async () => {
    const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
    const paymentId = await submitPaymentOk(w.client.token, order.id, 'REF-JA-VALIDADA');
    await validatePayment(w.admin.token, paymentId);

    const res = await cancelOrder(w.client.token, order.id);
    expect(res.status).toBe(409);
    expect(await paymentStatus(paymentId)).toBe('VALIDATED');
    const detail = await http().get(`/api/orders/${order.id}`).set(auth(w.admin.token));
    expect(detail.body.data.orderStatus).toBe('AWAITING_APPROVAL');
  });

  it('um pagamento anulado já não se valida nem se rejeita (e a recusa é clara)', async () => {
    const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
    const paymentId = await submitPaymentOk(w.client.token, order.id, 'REF-ANULADA');
    await cancelOrder(w.client.token, order.id);

    expect((await validatePayment(w.admin.token, paymentId)).status).toBeGreaterThanOrEqual(400);
    expect((await rejectPayment(w.admin.token, paymentId)).status).toBeGreaterThanOrEqual(400);
    expect(await paymentStatus(paymentId)).toBe('CANCELLED');
  });

  it('a referência de um pagamento anulado pode voltar a ser usada numa nova encomenda', async () => {
    const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
    await submitPaymentOk(w.client.token, order.id, 'REF-VOLTA-A-SERVIR');
    await cancelOrder(w.client.token, order.id);

    const again = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
    expect((await submitPayment(w.client.token, again.id, 'REF-VOLTA-A-SERVIR')).status).toBe(201);
  });

  it('uma encomenda já cancelada não se cancela outra vez', async () => {
    const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, 1);
    await cancelOrder(w.client.token, order.id);
    expect((await cancelOrder(w.client.token, order.id)).status).toBe(409);
  });
});
