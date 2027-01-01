import dotenv from 'dotenv';
import os from 'os';
import path from 'path';

dotenv.config();

/**
 * SEGURANÇA: os testes APAGAM dados. O nome da base de dados de teste tem sempre de terminar em "_test",
 * por isso nunca é a base de dados real (food_b2b_platform → food_b2b_platform_test).
 */
export function resolveTestDbName(): string {
  const base = process.env.DB_NAME || 'food_b2b_platform';
  const name = process.env.TEST_DB_NAME || (base.endsWith('_test') ? base : `${base}_test`);
  if (!/^[A-Za-z0-9_]+_test$/.test(name)) {
    throw new Error(`Nome de base de dados de teste inválido: "${name}" (tem de terminar em _test)`);
  }
  return name;
}

export function applyTestEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.DB_NAME = resolveTestDbName();
  process.env.DB_HOST ??= '127.0.0.1';
  process.env.DB_USER ??= 'root';
  process.env.DB_PASSWORD ??= '';
  process.env.JWT_ACCESS_SECRET ??= 'test_access_secret_1234567890';
  process.env.JWT_REFRESH_SECRET ??= 'test_refresh_secret_1234567890';
  process.env.UPLOAD_DIR = path.join(os.tmpdir(), 'b2b-test-uploads'); // nunca a pasta uploads/ real
}
