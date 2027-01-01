import { pool } from '../../src/config/database';

// Fecha a ligação à base de dados no fim de cada ficheiro de teste (senão o Jest fica pendurado).
afterAll(async () => {
  await pool.end();
});
