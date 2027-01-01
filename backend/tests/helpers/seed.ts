import { auth, http, login } from './api';
import { insertAdmin } from './db';

export const PASSWORDS = { admin: 'Admin@12345', operator: 'Operador@123', supplier: 'Fornecedor@123', carrier: 'Carrier@123', client: 'Cliente@123' };

export interface Actor {
  id: number;
  email: string;
  password: string;
  token: string;
}

export interface World {
  admin: Actor;
  operator: Actor;
  supplier: Actor;
  carrier: Actor;
  client: Actor;
  categoryId: number;
  productId: number;
  supplierAddressId: number;
  clientAddressId: number;
  /** Preço de venda 1500 Kz / custo do fornecedor 900 Kz por kg. */
  prices: { sell: number; cost: number };
}

async function createInternalUser(adminToken: string, body: Record<string, unknown>): Promise<number> {
  const res = await http().post('/api/users').set(auth(adminToken)).send(body);
  if (res.status !== 201) throw new Error(`criar utilizador ${String(body.email)} falhou (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data.id as number;
}

/**
 * Monta o "mundo" mínimo de uma encomenda: 1 admin, 1 operador, 1 fornecedor (com morada e preço de custo),
 * 1 transportadora, 1 cliente (com morada) e 1 produto disponível. Assume a BD já esvaziada (resetDb).
 */
export async function seedWorld(): Promise<World> {
  await insertAdmin('admin@test.local', PASSWORDS.admin);
  const adminToken = await login('admin@test.local', PASSWORDS.admin);
  const adminId = (await http().get('/api/auth/me').set(auth(adminToken))).body.data.id as number;

  const category = await http().post('/api/categories').set(auth(adminToken)).send({ name: 'Peixes' });
  const categoryId = category.body.data.id as number;
  const product = await http().post('/api/products').set(auth(adminToken)).send({ categoryId, name: 'Carapau', baseUnit: 'KG', sellPrice: 1500 });
  const productId = product.body.data.id as number;
  await http().patch(`/api/products/${productId}/availability`).set(auth(adminToken)).send({ isAvailable: true });

  const operatorId = await createInternalUser(adminToken, { name: 'Operador', email: 'operador@test.local', password: PASSWORDS.operator, role: 'OPERATOR' });
  const supplierId = await createInternalUser(adminToken, { name: 'Fornecedor', email: 'fornecedor@test.local', password: PASSWORDS.supplier, role: 'SUPPLIER', companyName: 'Peixaria Sol' });
  const carrierId = await createInternalUser(adminToken, { name: 'Transportadora', email: 'transportadora@test.local', password: PASSWORDS.carrier, role: 'CARRIER' });

  const supplierAddress = await http().post('/api/addresses').set(auth(adminToken)).send({ userId: supplierId, street: 'Rua do Porto 1', city: 'Luanda', isDefault: true });
  await http().put(`/api/supplier-products/${supplierId}/${productId}`).set(auth(adminToken)).send({ costPrice: 900, isActive: true });

  const registered = await http().post('/api/auth/register').send({ name: 'Cliente Teste', email: 'cliente@test.local', password: PASSWORDS.client });
  const clientId = registered.body.data.user.id as number;
  const clientToken = registered.body.data.accessToken as string;
  const clientAddress = await http().post('/api/addresses').set(auth(clientToken)).send({ street: 'Avenida do Cliente, 5', city: 'Luanda' });

  return {
    admin: { id: adminId, email: 'admin@test.local', password: PASSWORDS.admin, token: adminToken },
    operator: { id: operatorId, email: 'operador@test.local', password: PASSWORDS.operator, token: await login('operador@test.local', PASSWORDS.operator) },
    supplier: { id: supplierId, email: 'fornecedor@test.local', password: PASSWORDS.supplier, token: await login('fornecedor@test.local', PASSWORDS.supplier) },
    carrier: { id: carrierId, email: 'transportadora@test.local', password: PASSWORDS.carrier, token: await login('transportadora@test.local', PASSWORDS.carrier) },
    client: { id: clientId, email: 'cliente@test.local', password: PASSWORDS.client, token: clientToken },
    categoryId,
    productId,
    supplierAddressId: supplierAddress.body.data.id as number,
    clientAddressId: clientAddress.body.data.id as number,
    prices: { sell: 1500, cost: 900 },
  };
}

/** Regista outro cliente (com uma morada), para os testes de "isto não é teu". */
export async function registerClient(email: string): Promise<{ id: number; token: string; addressId: number }> {
  const reg = await http().post('/api/auth/register').send({ name: 'Outro Cliente', email, password: PASSWORDS.client });
  const token = reg.body.data.accessToken as string;
  const address = await http().post('/api/addresses').set(auth(token)).send({ street: 'Rua do Outro, 2', city: 'Luanda' });
  return { id: reg.body.data.user.id as number, token, addressId: address.body.data.id as number };
}
