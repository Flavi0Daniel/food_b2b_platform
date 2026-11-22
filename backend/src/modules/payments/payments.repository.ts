import { Db } from '../../config/database';
import { exec, query, queryOne } from '../../common/utils/db';

export interface PaymentRow {
  id: number;
  order_id: number;
  method: 'MULTICAIXA_EXPRESS' | 'TRANSFERENCIA';
  amount: number;
  proof_url: string | null;
  transaction_ref: string | null;
  /** CANCELLED = anulado: a encomenda foi cancelada antes de o pagamento ser validado. */
  status: 'PENDING' | 'VALIDATED' | 'REJECTED' | 'CANCELLED';
  validated_by: number | null;
  validated_at: string | null;
  created_at: string;
}

export interface PaymentListRow extends PaymentRow {
  order_number: string;
  order_total: number;
  client_name: string;
  client_company: string | null;
}

export const paymentsRepository = {
  async insert(
    db: Db,
    data: {
      orderId: number;
      method: string;
      amount: number;
      proofUrl: string | null;
      transactionRef: string | null;
    },
  ): Promise<number> {
    const result = await exec(
      `INSERT INTO payments (order_id, method, amount, proof_url, transaction_ref, status)
       VALUES (?, ?, ?, ?, ?, 'PENDING')`,
      [data.orderId, data.method, data.amount, data.proofUrl, data.transactionRef],
      db,
    );
    return result.insertId;
  },

  findById: (db: Db, id: number) => queryOne<PaymentRow>('SELECT * FROM payments WHERE id = ?', [id], db),

  findByIdForUpdate: (db: Db, id: number) =>
    queryOne<PaymentRow>('SELECT * FROM payments WHERE id = ? FOR UPDATE', [id], db),

  /** Pagamentos ainda por validar de uma encomenda (normalmente 0 ou 1). */
  findPendingByOrder: (db: Db, orderId: number) =>
    query<PaymentRow>("SELECT * FROM payments WHERE order_id = ? AND status = 'PENDING' ORDER BY id DESC", [orderId], db),

  /** A encomenda foi cancelada: o que estava por validar fica anulado (já não se valida nem se rejeita). */
  async cancelPendingForOrder(db: Db, orderId: number): Promise<void> {
    await exec("UPDATE payments SET status = 'CANCELLED' WHERE order_id = ? AND status = 'PENDING'", [orderId], db);
  },

  /** Uma referência de transação só pode servir para um pagamento em curso ou validado (anti-reutilização).
   *  Rejeitado ou anulado nunca foi aceite, por isso a referência volta a poder ser usada. */
  findActiveByReference: (db: Db, reference: string) =>
    queryOne<{ id: number }>(
      "SELECT id FROM payments WHERE transaction_ref = ? AND status NOT IN ('REJECTED', 'CANCELLED') LIMIT 1",
      [reference],
      db,
    ),

  async markValidated(db: Db, id: number, validatorId: number): Promise<void> {
    await exec(
      "UPDATE payments SET status = 'VALIDATED', validated_by = ?, validated_at = NOW() WHERE id = ?",
      [validatorId, id],
      db,
    );
  },

  async markRejected(db: Db, id: number, validatorId: number): Promise<void> {
    await exec(
      "UPDATE payments SET status = 'REJECTED', validated_by = ?, validated_at = NOW() WHERE id = ?",
      [validatorId, id],
      db,
    );
  },

  async list(
    filters: { status?: string; orderId?: number },
    limit: number,
    offset: number,
  ): Promise<{ rows: PaymentListRow[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.status) {
      conditions.push('p.status = ?');
      params.push(filters.status);
      // Só se valida/rejeita enquanto a encomenda aguarda aprovação: a fila nunca mostra itens impossíveis de tratar.
      if (filters.status === 'PENDING') conditions.push("o.order_status = 'AWAITING_APPROVAL'");
    }
    if (filters.orderId) {
      conditions.push('p.order_id = ?');
      params.push(filters.orderId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const rows = await query<PaymentListRow>(
      `SELECT p.*, o.order_number, o.total_amount AS order_total, u.name AS client_name,
              u.company_name AS client_company
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       JOIN users u ON u.id = o.client_id
       ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
    const count = await queryOne<{ total: number }>(`SELECT COUNT(*) AS total FROM payments p JOIN orders o ON o.id = p.order_id ${where}`, params);
    return { rows, total: count?.total ?? 0 };
  },
};
