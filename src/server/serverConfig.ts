export interface ServerListenConfig {
  port: number;
  host: string;
}

function parsePortValue(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return null;
  return parsed;
}

function readCliArg(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === flag && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

/**
 * Resolves listen port & host cleanly across container environments and CLI invocations:
 * - Honors explicit `--port` / `--host` CLI arguments first.
 * - In development (`NODE_ENV !== 'production'`), ignores inherited `PORT=8080`
 *   (used by the container reverse proxy) so `npm run dev` / `tsx server.ts`
 *   consistently binds to port 3000 instead of failing with EADDRINUSE.
 * - In production, honors `process.env.PORT` (defaulting to 3000).
 */
export function resolveServerListenConfig(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env
): ServerListenConfig {
  const cliHost = readCliArg(argv, '--host')?.trim();
  const host = cliHost || env.HOST?.trim() || '0.0.0.0';

  const cliPort = parsePortValue(readCliArg(argv, '--port'));
  if (cliPort !== null) {
    return { port: cliPort, host };
  }

  const isProduction = env.NODE_ENV === 'production';
  const envPort = parsePortValue(env.PORT);

  if (!isProduction && envPort === 8080) {
    return { port: 3000, host };
  }

  return {
    port: envPort ?? 3000,
    host,
  };
}
