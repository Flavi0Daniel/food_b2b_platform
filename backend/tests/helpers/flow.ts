import { auth, http, idem, tomorrow } from './api';

/** Cria uma encomenda como o cliente. Falha com a resposta real se o servidor não devolver 201. */
export async function placeOrder(token: string, addressId: number, productId: number, quantity = 5) {
  const res = await http()
    .post('/api/orders')
    .set(auth(token))
    .set('X-Idempotency-Key', idem())
    .send({ deliveryAddressId: addressId, requestedDeliveryDate: tomorrow(), items: [{ productId, quantity }] });
  if (res.status !== 201) throw new Error(`criar encomenda falhou (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data as { id: number; orderNumber: string; totalAmount: number; orderStatus: string };
}

/** Submete um pagamento (só a referência, ou com comprovativo). Devolve a resposta para quem chama verificar. */
export function submitPayment(
  token: string,
  orderId: number,
  ref: string,
  proof?: { buffer: Buffer; filename: string; contentType: string },
) {
  let req = http()
    .post('/api/payments')
    .set(auth(token))
    .set('X-Idempotency-Key', idem())
    .field('orderId', String(orderId))
    .field('method', 'MULTICAIXA_EXPRESS')
    .field('transactionRef', ref);
  if (proof) req = req.attach('proof', proof.buffer, { filename: proof.filename, contentType: proof.contentType });
  return req;
}

export async function submitPaymentOk(token: string, orderId: number, ref: string): Promise<number> {
  const res = await submitPayment(token, orderId, ref);
  if (res.status !== 201) throw new Error(`submeter pagamento falhou (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data.id as number;
}

export const cancelOrder = (token: string, orderId: number, reason = 'Cancelado no teste') =>
  http().post(`/api/orders/${orderId}/cancel`).set(auth(token)).send({ reason });

export const validatePayment = (token: string, paymentId: number) => http().post(`/api/payments/${paymentId}/validate`).set(auth(token));
export const rejectPayment = (token: string, paymentId: number, reason = 'Valor não confere') =>
  http().post(`/api/payments/${paymentId}/reject`).set(auth(token)).send({ reason });

/** Fila "Pagamentos por validar" do Admin: ids dos pagamentos. */
export async function pendingQueue(adminToken: string): Promise<number[]> {
  const res = await http().get('/api/payments?status=PENDING&page=1&pageSize=100').set(auth(adminToken));
  return (res.body.data as Array<{ id: number }>).map((p) => p.id).sort((a, b) => a - b);
}

export async function dashboardPending(adminToken: string): Promise<{ pendingPayments: number; awaitingApproval: number; pendingPickup: number }> {
  return (await http().get('/api/dashboard').set(auth(adminToken))).body.data.pending;
}
