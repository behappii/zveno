import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export function registerLocalizedPublicRoute(app: FastifyInstance, options: {
  method: 'GET' | 'POST'; path: string;
  locales: readonly string[]; defaultLocale: string;
  handler: (request: FastifyRequest, reply: FastifyReply, locale: string) => unknown | Promise<unknown>;
}): void {
  for (const locale of options.locales) {
    const prefix = locale === options.defaultLocale ? '' : `/${locale}`;
    app.route({ method: options.method, url: `${prefix}${options.path}`,
      handler: (request, reply) => options.handler(request, reply, locale) });
  }
}
