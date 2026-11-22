const money = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2 });

const METHOD_NAMES: Record<string, string> = {
  MULTICAIXA_EXPRESS: 'Multicaixa Express',
  TRANSFERENCIA: 'Transferência',
};

export interface CancelledPayment {
  method: string;
  amount: number;
  transaction_ref: string | null;
}

/**
 * Aviso à equipa quando o CLIENTE cancela. Se havia um pagamento por validar, a encomenda sai da fila de
 * pagamentos, por isso a mensagem tem de dizer isso: o cliente pode já ter pago e precisar de reembolso.
 */
export function buildClientCancelMessage(orderNumber: string, payment: CancelledPayment | null): string {
  const base = `O cliente cancelou a encomenda ${orderNumber}.`;
  if (!payment) return base;

  const method = METHOD_NAMES[payment.method] ?? payment.method;
  const ref = payment.transaction_ref ? `, ref. ${payment.transaction_ref}` : '';
  return `${base} Tinha um pagamento por validar (${method}, ${money.format(payment.amount)} Kz${ref}): foi anulado. Se o cliente chegou a pagar, trate o reembolso.`;
}
