import type { MiddlewareHandler } from 'hono';

export function securityHeadersMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  };
}

/**
 * Simple in-memory fixed/sliding window rate limiter for auth endpoints.
 */
export function createRateLimiter(options: { windowMs: number; maxAttempts: number }) {
  const hits = new Map<string, number[]>();

  const middleware: MiddlewareHandler = async (c, next) => {
    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      '127.0.0.1';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = (hits.get(ip) ?? []).filter((t) => t > cutoff);

    if (prev.length >= options.maxAttempts) {
      c.header('Cache-Control', 'no-store');
      c.header('Retry-After', String(Math.max(1, Math.ceil((prev[0] + options.windowMs - now) / 1000))));
      return c.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: '尝试次数过多，请稍后再试。',
          },
        },
        429,
      );
    }

    prev.push(now);
    hits.set(ip, prev);
    await next();
  };

  return {
    middleware,
    reset: () => hits.clear(),
  };
}

/**
 * CSRF protection for cookie-authenticated state-changing requests:
 * When an Origin header is present, verify it matches localhost/same-host expectations.
 */
export function csrfOriginGuard(): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return next();
    }

    const origin = c.req.header('origin');
    if (origin) {
      const host = c.req.header('host') ?? '';
      try {
        const originUrl = new URL(origin);
        const allowedHosts = new Set([
          host,
          '127.0.0.1:5173',
          'localhost:5173',
          '127.0.0.1:4173',
          'localhost:4173',
          '127.0.0.1:3001',
          'localhost:3001',
        ]);
        const isLocalDev =
          (originUrl.hostname === '127.0.0.1' || originUrl.hostname === 'localhost') &&
          (host.startsWith('127.0.0.1') || host.startsWith('localhost') || host === '');
        if (!allowedHosts.has(originUrl.host) && !isLocalDev) {
          return c.json(
            {
              error: {
                code: 'CSRF_ORIGIN_MISMATCH',
                message: '非法请求来源。',
              },
            },
            403,
          );
        }
      } catch {
        return c.json(
          {
            error: {
              code: 'CSRF_INVALID_ORIGIN',
              message: '非法请求来源。',
            },
          },
          403,
        );
      }
    }

    return next();
  };
}
