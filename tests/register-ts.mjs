import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

// Align Node's ESM resolver with Vite/TypeScript for local .ts imports:
// - extensionless specifiers (e.g. "./foo" -> "./foo.ts")
// - .js specifiers targeting .ts sources (e.g. "./foo.js" -> "./foo.ts")
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file://')
    ) {
      if (specifier.endsWith('.js')) {
        const jsUrl = new URL(specifier, context.parentURL);
        if (!existsSync(fileURLToPath(jsUrl))) {
          const tsUrl = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
          if (existsSync(fileURLToPath(tsUrl))) {
            return nextResolve(tsUrl.href, context);
          }
        }
      } else if (!/\.[a-z0-9]+$/i.test(specifier)) {
        const tsUrl = new URL(`${specifier}.ts`, context.parentURL);
        if (existsSync(fileURLToPath(tsUrl))) {
          return nextResolve(tsUrl.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
