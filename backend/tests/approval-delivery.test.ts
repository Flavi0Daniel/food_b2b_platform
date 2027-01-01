import { auth, http, PNG_1X1 } from './helpers/api';
import { resetDb, sql } from './helpers/db';
import { approvedOrder } from './helpers/pipeline';
import { seedWorld, World } from './helpers/seed';

describe('aprovação, fornecedor, transportadora e entrega', () => {
  let w: World;
  let flow: Awaited<ReturnType<typeof approvedOrder>>;
  const poStatus = (token: string, id: number, status: string) => http().patch(`/api/purchase-orders/${id}/status`).set(auth(token)).send({ status });
  const shipmentStatus = (token: string, id: number, status: string) => http().patch(`/api/shipments/${id}/status`).set(auth(token)).send({ status });
  const deliver = (token: string, id: number) => http().post(`/api/shipments/${id}/deliver`).set(auth(token)).attach('photo', PNG_1X1, { filename: 'prova.png', contentType: 'image/png' });

  beforeAll(async () => {
    await resetDb();
    w = await seedWorld();
    flow = await approvedOrder(w, 'REF-FLUXO-COMPLETO');
  });

  describe('aprovação', () => {
    it('aprovar gera 1 ordem de compra e 1 guia, e a encomenda passa a EM PROCESSAMENTO', async () => {
      const detail = await http().get(`/api/orders/${flow.order.id}`).set(auth(w.admin.token));
      expect(detail.body.data.orderStatus).toBe('PROCESSING');
      const [po] = await sql<{ status: string }>('SELECT status FROM purchase_orders WHERE id = ?', [flow.poId]);
      expect(po.status).toBe('PENDING');
      const [cost] = await sql<{ total: string }>('SELECT SUM(quantity * cost_price) AS total FROM purchase_order_items WHERE purchase_order_id = ?', [flow.poId]);
      expect(Number(cost.total)).toBe(4500); // 5 kg × 900 Kz de custo (o preço do fornecedor no momento da aprovação)
      const [sh] = await sql<{ shipment_status: string }>('SELECT shipment_status FROM shipments WHERE id = ?', [flow.shipmentId]);
      expect(sh.shipment_status).toBe('TO_PICKUP');
    });

    it('a mesma encomenda não se aprova duas vezes', async () => {
      const again = await http().post(`/api/orders/${flow.order.id}/approve`).set(auth(w.admin.token)).set('X-Idempotency-Key', `outra-chave-${Date.now()}`)
        .send({ assignments: [{ orderItemId: flow.orderItemId, supplierId: w.supplier.id }], carrierId: w.carrier.id });
      expect(again.status).toBe(409);
      const [{ n }] = await sql<{ n: number }>('SELECT COUNT(*) AS n FROM purchase_orders WHERE order_id = ?', [flow.order.id]);
      expect(Number(n)).toBe(1);
    });

    it('só o Admin e o Operador aprovam (cliente, fornecedor e transportadora não)', async () => {
      for (const actor of [w.client, w.supplier, w.carrier]) {
        const res = await http().post(`/api/orders/${flow.order.id}/approve`).set(auth(actor.token)).set('X-Idempotency-Key', `k-${actor.id}-${Date.now()}`)
          .send({ assignments: [{ orderItemId: flow.orderItemId, supplierId: w.supplier.id }], carrierId: w.carrier.id });
        expect(res.status).toBe(403);
      }
    });
  });

  describe('intermediação cega: cada um só vê o que lhe diz respeito (regra do modelo ATUAL)', () => {
    it('o FORNECEDOR vê a sua ordem de compra sem nada do cliente e sem preços de venda', async () => {
      const list = JSON.stringify((await http().get('/api/purchase-orders').set(auth(w.supplier.token))).body);
      const detail = JSON.stringify((await http().get(`/api/purchase-orders/${flow.poId}`).set(auth(w.supplier.token))).body);
      for (const body of [list, detail]) {
        expect(body).toContain('Carapau'); // vê o que tem de fornecer
        expect(body).not.toContain('Cliente Teste');
        expect(body).not.toContain('cliente@test.local');
        expect(body).not.toContain('Avenida do Cliente');
        expect(body).not.toMatch(/sellPrice|unitPrice|7500|1500/); // nem o que o cliente paga
      }
    });

    it('a TRANSPORTADORA vê recolha, entrega e carga, mas não o cliente, o fornecedor nem preços', async () => {
      const detail = JSON.stringify((await http().get(`/api/shipments/${flow.shipmentId}`).set(auth(w.carrier.token))).body);
      expect(detail).toContain('Rua do Porto 1'); // onde recolher
      expect(detail).toContain('Avenida do Cliente, 5'); // onde entregar
      expect(detail).toContain('Carapau'); // a carga
      expect(detail).not.toContain('Cliente Teste');
      expect(detail).not.toContain('cliente@test.local');
      expect(detail).not.toContain('Peixaria Sol');
      expect(detail).not.toContain('fornecedor@test.local');
      expect(detail).not.toMatch(/sellPrice|costPrice|unitPrice|7500|1500|4500|900/);
    });

    it('o CLIENTE vê a sua encomenda sem o fornecedor nem o custo', async () => {
      const detail = JSON.stringify((await http().get(`/api/orders/${flow.order.id}`).set(auth(w.client.token))).body);
      expect(detail).not.toContain('Peixaria Sol');
      expect(detail).not.toContain('fornecedor@test.local');
      expect(detail).not.toMatch(/costPrice|supplierId|totalCost|4500/);
    });

    it('outro fornecedor e outra transportadora não acedem às ordens e guias de terceiros', async () => {
      const mk = async (email: string, role: 'SUPPLIER' | 'CARRIER') => {
        await http().post('/api/users').set(auth(w.admin.token)).send({ name: email, email, password: 'Terceiro@123', role });
        return (await http().post('/api/auth/login').send({ email, password: 'Terceiro@123' })).body.data.accessToken as string;
      };
      const otherSupplier = await mk('fornecedor2@test.local', 'SUPPLIER');
      const otherCarrier = await mk('transportadora2@test.local', 'CARRIER');
      expect((await http().get(`/api/purchase-orders/${flow.poId}`).set(auth(otherSupplier))).status).toBe(404);
      expect((await http().get(`/api/shipments/${flow.shipmentId}`).set(auth(otherCarrier))).status).toBe(404);
      expect((await http().get('/api/purchase-orders').set(auth(otherSupplier))).body.data).toHaveLength(0);
      expect((await http().get('/api/shipments').set(auth(otherCarrier))).body.data).toHaveLength(0);
    });
  });

  describe('estados e entrega', () => {
    it('o fornecedor só avança um passo de cada vez (saltar é recusado)', async () => {
      expect((await poStatus(w.supplier.token, flow.poId, 'READY_FOR_PICKUP')).status).toBeGreaterThanOrEqual(400);
      expect((await poStatus(w.supplier.token, flow.poId, 'RECEIVED')).status).toBe(200);
      expect((await poStatus(w.supplier.token, flow.poId, 'READY_FOR_PICKUP')).status).toBeGreaterThanOrEqual(400);
    });

    it('a transportadora não recolhe antes de a mercadoria estar pronta', async () => {
      expect((await shipmentStatus(w.carrier.token, flow.shipmentId, 'COLLECTED')).status).toBeGreaterThanOrEqual(400);
      const [sh] = await sql<{ shipment_status: string }>('SELECT shipment_status FROM shipments WHERE id = ?', [flow.shipmentId]);
      expect(sh.shipment_status).toBe('TO_PICKUP');
    });

    it('nem o fornecedor mexe na guia, nem a transportadora na ordem de compra', async () => {
      expect((await shipmentStatus(w.supplier.token, flow.shipmentId, 'COLLECTED')).status).toBe(403);
      expect((await poStatus(w.carrier.token, flow.poId, 'IN_PREPARATION')).status).toBe(403);
    });

    it('entregar sem prova (foto ou assinatura) é recusado', async () => {
      await poStatus(w.supplier.token, flow.poId, 'IN_PREPARATION');
      await poStatus(w.supplier.token, flow.poId, 'READY_FOR_PICKUP');
      expect((await shipmentStatus(w.carrier.token, flow.shipmentId, 'COLLECTED')).status).toBe(200);
      const empty = await http().post(`/api/shipments/${flow.shipmentId}/deliver`).set(auth(w.carrier.token));
      expect(empty.status).toBe(400);
      const [o] = await sql<{ order_status: string }>('SELECT order_status FROM orders WHERE id = ?', [flow.order.id]);
      expect(o.order_status).not.toBe('DELIVERED');
    });

    it('entregar com prova conclui a encomenda e a receita e a margem aparecem no dashboard', async () => {
      const res = await deliver(w.carrier.token, flow.shipmentId);
      expect(res.status).toBe(200);
      const [o] = await sql<{ order_status: string }>('SELECT order_status FROM orders WHERE id = ?', [flow.order.id]);
      expect(o.order_status).toBe('DELIVERED');

      const dash = (await http().get('/api/dashboard').set(auth(w.admin.token))).body.data;
      expect(dash.revenue.total).toBe(7500);
      expect(dash.revenue.deliveredOrders).toBe(1);
      expect(dash.margin.gross).toBe(3000);
      expect(dash.margin.percent).toBe(40);
    });

    it('a prova de entrega só abre a quem tem a ver com a entrega', async () => {
      const proof = (await http().get(`/api/shipments/${flow.shipmentId}`).set(auth(w.carrier.token))).body.data.podPhotoUrl as string;
      expect(proof).toMatch(/^\/api\/files\/pod\//);
      expect((await http().get(proof).set(auth(w.carrier.token))).status).toBe(200);
      expect((await http().get(proof).set(auth(w.admin.token))).status).toBe(200);
      expect((await http().get(proof).set(auth(w.client.token))).status).toBe(200);
      expect((await http().get(proof).set(auth(w.supplier.token))).status).toBeGreaterThanOrEqual(403); // cego: o fornecedor não vê a entrega
      expect((await http().get(proof)).status).toBe(401);
    });
  });
});
