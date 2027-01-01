import request from 'supertest';
import { createApp } from '../../src/app';

export const app = createApp();
export const http = () => request(app);
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
export const idem = () => `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
export const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/** PNG de 1x1 pixel válido (tem os "magic numbers" corretos que o servidor verifica). */
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export async function login(email: string, password: string): Promise<string> {
  const res = await http().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login falhou para ${email} (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data.accessToken as string;
}
