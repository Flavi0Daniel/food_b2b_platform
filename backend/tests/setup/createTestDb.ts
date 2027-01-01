/**
 * Cria (ou recria do zero) a base de dados de TESTE a partir de tests/db/schema.sql.
 * Uso: npm run test:db
 * Usa as credenciais do teu .env (DB_HOST, DB_USER, DB_PASSWORD), mas SEMPRE outro nome de base de dados.
 */
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { applyTestEnv } from './testEnv';

async function main(): Promise<void> {
  applyTestEnv();
  const db = process.env.DB_NAME as string; // já termina em _test
  const schemaPath = path.join(__dirname, '..', 'db', 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8').replace(/\bfood_b2b_platform\b/g, db);

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    multipleStatements: true,
  });

  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${db}\``);
    await conn.query(schema);
    const [rows] = (await conn.query('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?', [db])) as unknown as [
      Array<{ n: number }>,
    ];
    // eslint-disable-next-line no-console
    console.log(`✅ Base de dados de teste "${db}" criada com ${rows[0].n} tabelas.`);
  } catch (err) {
    const e = err as { code?: string; message: string };
    // eslint-disable-next-line no-console
    console.error(`❌ Não foi possível criar "${db}": ${e.message}`);
    if (e.code === 'ER_DBACCESS_DENIED_ERROR' || e.code === 'ER_ACCESS_DENIED_ERROR' || e.code === 'ER_SPECIFIC_ACCESS_DENIED_ERROR') {
      // O GRANT tem de ser para a conta EXATA com que o MySQL te reconhece (utilizador@anfitrião); no MySQL 8
      // o GRANT já não cria contas, por isso um anfitrião errado dá erro.
      const [who] = (await conn.query('SELECT CURRENT_USER() AS account')) as unknown as [Array<{ account: string }>];
      const [user, host] = who[0].account.split('@');
      // eslint-disable-next-line no-console
      console.error(
        `\n   A conta "${who[0].account}" não tem permissão para criar a base de dados de teste.\n` +
          `   No MySQL Workbench (com uma conta administradora, ex: root) corre:\n\n` +
          `       CREATE DATABASE IF NOT EXISTS \`${db}\`;\n` +
          `       GRANT ALL ON \`${db}\`.* TO '${user}'@'${host}';\n\n` +
          `   e depois volta a correr: npm run test:db`,
      );
    }
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
}

void main();
