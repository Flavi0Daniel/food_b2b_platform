import bcrypt from 'bcryptjs';
import { pool } from '../../src/config/database';

/** Recusa trabalhar se a base de dados ligada não for de teste. Última linha de defesa contra apagar dados reais. */
export async function assertTestDatabase(): Promise<string> {
  const [rows] = (await pool.query('SELECT DATABASE() AS db')) as unknown as [Array<{ db: string | null }>];
  const db = rows[0].db ?? '';
  if (!/_test$/.test(db)) {
    throw new Error(`RECUSADO: os testes só correm em bases de dados terminadas em "_test" (ligado a "${db}").`);
  }
  return db;
}

/** Esvazia todas as tabelas (mantém a estrutura). */
export async function resetDb(): Promise<void> {
  await assertTestDatabase();
  const conn = await pool.getConnection();
  try {
    const [tables] = (await conn.query(
      "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'",
    )) as unknown as [Array<{ t: string }>];
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { t } of tables) await conn.query(`TRUNCATE TABLE \`${t}\``);
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conn.release();
  }
}

/** Consulta direta à BD para verificar o estado real (não o que a API diz). */
export async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = (await pool.query(query, params)) as unknown as [T[]];
  return rows;
}

export async function insertAdmin(email: string, password: string): Promise<void> {
  const hash = await bcrypt.hash(password, 4);
  await pool.query("INSERT INTO users (name, email, password_hash, role, status) VALUES ('Administrador', ?, ?, 'ADMIN', 'ACTIVE')", [email, hash]);
}
