import rateLimit from 'express-rate-limit';

const message = (text: string) => ({ success: false, message: text });

/**
 * Nos testes automatizados os limites estão desligados (senão 30 encomendas bloqueavam a suite).
 * Um teste pode voltá-los a ligar com ENABLE_RATE_LIMIT=true para provar que a proteção funciona.
 * Fora de NODE_ENV=test isto nunca tem efeito.
 */
const skipInTests = () => process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT !== 'true';

/** Limite global por IP (todas as rotas /api). */
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  skip: skipInTests,
  standardHeaders: true,
  legacyHeaders: false,
  message: message('Demasiados pedidos. Tente novamente dentro de alguns minutos.'),
});

/** Login: só conta tentativas falhadas (10 por 15 min por IP). */
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  skip: skipInTests,
  standardHeaders: true,
  legacyHeaders: false,
  message: message('Demasiadas tentativas de login. Tente novamente dentro de 15 minutos.'),
});

/** Registo público: 5 contas por hora por IP. */
export const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  skip: skipInTests,
  standardHeaders: true,
  legacyHeaders: false,
  message: message('Demasiados registos a partir deste IP. Tente novamente mais tarde.'),
});

/** Submissão de pagamentos / criação de encomendas: 30 por 15 min por IP. */
export const sensitiveWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skip: skipInTests,
  standardHeaders: true,
  legacyHeaders: false,
  message: message('Demasiados pedidos nesta operação. Aguarde um pouco.'),
});

/** Recuperação de senha: 5 pedidos por hora por IP (evita spam de emails e abuso). */
export const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  skip: skipInTests,
  standardHeaders: true,
  legacyHeaders: false,
  message: message('Demasiados pedidos de recuperação de senha. Tente novamente mais tarde.'),
});

/** Submissão do token de reset: 10 tentativas por 15 min por IP. */
export const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skip: skipInTests,
  standardHeaders: true,
  legacyHeaders: false,
  message: message('Demasiadas tentativas. Tente novamente dentro de 15 minutos.'),
});
