import { NextFunction, Request, Response } from 'express';
import { pool } from '../../config/database';
import { AppError } from '../errors/AppError';
import { JwtUserPayload, UserRole } from '../types';
import { queryOne } from '../utils/db';
import { verifyAccessToken } from '../utils/jwt';

/**
 * Exige um Access Token JWT válido no cabeçalho Authorization: Bearer <token>.
 * Em caso de sucesso, popula req.user = { id, role }.
 *
 * Além da assinatura, confirma na base de dados que a conta continua ATIVA: sem isto, uma conta bloqueada
 * mantinha a sessão aberta até o token expirar (15 min). O papel (role) vem também da BD, por isso uma
 * alteração de perfil vale logo. Custa uma consulta por chave primária por pedido.
 */
export async function authMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(AppError.unauthorized('Token de acesso não fornecido'));
  }

  const token = authHeader.split(' ')[1];

  let payload: JwtUserPayload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(AppError.unauthorized('Token de acesso inválido ou expirado'));
  }

  try {
    const account = await queryOne<{ id: number; role: UserRole; status: string }>(
      'SELECT id, role, status FROM users WHERE id = ? LIMIT 1',
      [payload.id],
      pool,
    );
    // 401 (e não 403): para o frontend significa "a sessão deixou de valer" e leva o utilizador ao login.
    if (!account || account.status !== 'ACTIVE') {
      return next(AppError.unauthorized('Conta inativa ou bloqueada'));
    }
    req.user = { id: account.id, role: account.role };
    next();
  } catch (err) {
    next(err);
  }
}
