import type { FastifyInstance, FastifyPluginAsync } from 'fastify';

/**
 * 相当于 fastify-plugin：给插件打上 skip-override 标记，
 * 让插件里注册的钩子和装饰器作用于整个应用，而不是只在插件自己的作用域里。
 */
export default function fp<T extends FastifyPluginAsync>(plugin: T): T {
  (plugin as unknown as Record<symbol, boolean>)[Symbol.for('skip-override')] = true;
  return plugin;
}

export type App = FastifyInstance;
