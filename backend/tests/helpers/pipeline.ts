import { auth, http, idem } from './api';
import { placeOrder, submitPaymentOk, validatePayment } from './flow';
import { World } from './seed';

/** Encomenda → pagamento → validação → aprovação (gera ordem de compra e guia). Devolve os ids. */
export async function approvedOrder(w: World, ref: string, quantity = 5) {
  const order = await placeOrder(w.client.token, w.clientAddressId, w.productId, quantity);
  const paymentId = await submitPaymentOk(w.client.token, order.id, ref);
  const validated = await validatePayment(w.admin.token, paymentId);
  if (validated.status !== 200) throw new Error(`validar falhou (${validated.status}): ${JSON.stringify(validated.body)}`);

  const detail = await http().get(`/api/orders/${order.id}`).set(auth(w.admin.token));
  const orderItemId = detail.body.data.items[0].id as number;
  const approved = await http()
    .post(`/api/orders/${order.id}/approve`)
    .set(auth(w.admin.token))
    .set('X-Idempotency-Key', idem())
    .send({ assignments: [{ orderItemId, supplierId: w.supplier.id }], carrierId: w.carrier.id });
  if (approved.status !== 200) throw new Error(`aprovar falhou (${approved.status}): ${JSON.stringify(approved.body)}`);
  return {
    order,
    paymentId,
    orderItemId,
    poId: approved.body.data.purchaseOrders[0].id as number,
    shipmentId: approved.body.data.shipments[0].id as number,
  };
}
