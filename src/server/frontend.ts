import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import staticFiles from '@fastify/static';
import middie from '@fastify/middie';

export function registerFrontend(app: FastifyInstance, development: boolean) {
  const root = fileURLToPath(new URL('../../web/', import.meta.url));
  void app.register(async (web) => {
    if (development) {
      const { createServer } = await import('vite');
      const vite = await createServer({
        configFile: `${root}/vite.config.ts`,
        server: { middlewareMode: true, hmr: { server: app.server } },
        appType: 'custom',
      });
      web.addHook('onClose', () => vite.close());
      await web.register(middie);
      web.use(
        (
          request: IncomingMessage,
          response: ServerResponse,
          next: () => void,
        ) => {
          if (/^\/(api|health)(\/|\?|$)/.test(request.url ?? '')) next();
          else vite.middlewares(request, response, next);
        },
      );
      web.get('/', async (_request, reply) => {
        const html = await readFile(`${root}/index.html`, 'utf8');
        return reply
          .type('text/html')
          .send(await vite.transformIndexHtml('/', html));
      });
      web.get('/*', (_request, reply) =>
        reply.code(404).send({ error: 'NOT_FOUND' }),
      );
    } else {
      await web.register(staticFiles, {
        root: `${root}/dist/assets`,
        prefix: '/assets/',
      });
      web.get('/', async (_request, reply) =>
        reply
          .type('text/html')
          .header('Cache-Control', 'no-cache')
          .send(await readFile(`${root}/dist/index.html`, 'utf8')),
      );
    }
  });
}
