import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Every .ts/.tsx file under a folder. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}
/** Lines that import a module for its values (not `import type`), which puts it in the browser download. */
const valueImports = (source: string, module: RegExp) =>
  source.split('\n').filter((line) => /^\s*import\s+(?!type\b)/.test(line) && module.test(line));

describe('what the browser downloads', () => {
  it('no browser code loads the validation schemas (and with them all of zod) at run time', () => {
    const offenders = files('client/src').flatMap((f) => valueImports(readFileSync(f, 'utf8'), /from ['"](@shared\/schemas|zod)['"]/).map((l) => `${f}: ${l.trim()}`));
    expect(offenders).toEqual([]);
  });

  it('Clerk is imported in one module only, and that module is only ever loaded on demand', () => {
    const all = files('client/src');
    const clerk = all.flatMap((f) => valueImports(readFileSync(f, 'utf8'), /from ['"]@clerk\//).map(() => f));
    expect(clerk).toEqual(['client/src/lib/auth-clerk.tsx']);
    const staticUsers = all.flatMap((f) => valueImports(readFileSync(f, 'utf8'), /from ['"](\.\/|@\/lib\/)auth-clerk['"]/).map(() => f));
    expect(staticUsers).toEqual([]);
  });

  it('public pages do not import dashboard pages, so visitors never download the dashboard', () => {
    const offenders = files('client/src')
      .filter((f) => !f.endsWith('App.tsx'))
      .flatMap((f) => valueImports(readFileSync(f, 'utf8'), /from ['"]@\/pages\//).map((l) => `${f}: ${l.trim()}`));
    expect(offenders).toEqual([]);
  });
});
