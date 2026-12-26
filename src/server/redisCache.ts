/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Optional Server-Side Redis Cache Client (RESP2 over net/tls)
 *
 * Guarantees:
 * - Connects ONLY when REDIS_URL (`redis://` or `rediss://`) is explicitly configured.
 * - Reports truthful `NOT CONNECTED` status when unconfigured or unreachable — never fakes hits/misses.
 * - Strictly for temporary non-PII public/system caching (public calendar/SEO/rates/system probes).
 * - Never replaces Firestore and never caches passwords, tokens, or private user calculations.
 */

import net from 'node:net';
import tls from 'node:tls';

export type TruthfulStatus =
  | 'CONNECTED'
  | 'NOT CONNECTED'
  | 'HEALTHY'
  | 'WARNING'
  | 'ERROR'
  | 'PENDING'
  | 'DISABLED';

export interface RedisCacheStatusReport {
  status: 'CONNECTED' | 'NOT CONNECTED' | 'ERROR';
  configured: boolean;
  connectionSource: 'runtime_link' | 'env' | 'none';
  hostLabel: string | null;
  maskedUrl: string | null;
  tlsEnabled: boolean;
  pingLatencyMs: number | null;
  lastCheckedAt: number;
  lastError: string | null;
  stats: {
    hits: number;
    misses: number;
    sets: number;
    deletes: number;
    clears: number;
    hitRatePercent: number | null;
    trackedKeysEstimate: number;
    memoryUsedHuman: string | null;
  };
  config: {
    defaultTtlSeconds: number;
    maxTtlSeconds: number;
    namespacePrefix: string;
    allowPrivateUserData: false;
  };
}

const KEY_NAMESPACE = 'gaule:sys:';
const FORBIDDEN_PII_PATTERN = /(token|password|secret|authorization|cookie|private|uid=|email=|phone=|byaj|khata|doodh)/i;

class OptionalRedisCacheService {
  private defaultTtlSeconds = 300;
  private maxTtlSeconds = 3600;
  private hits = 0;
  private misses = 0;
  private sets = 0;
  private deletes = 0;
  private clears = 0;
  private trackedKeys = new Set<string>();
  private lastCheckedAt = 0;
  private lastPingMs: number | null = null;
  private lastError: string | null = null;
  private lastConnected = false;
  private runtimeUrlOverride: string | null | undefined = undefined;

  private getEffectiveRawUrl(): { raw: string; source: 'runtime_link' | 'env' | 'none' } {
    if (this.runtimeUrlOverride === null) {
      return { raw: '', source: 'none' };
    }
    if (typeof this.runtimeUrlOverride === 'string' && this.runtimeUrlOverride.trim()) {
      return { raw: this.runtimeUrlOverride.trim(), source: 'runtime_link' };
    }
    const envRaw = String(process.env.REDIS_URL || '').trim();
    return envRaw ? { raw: envRaw, source: 'env' } : { raw: '', source: 'none' };
  }

  private parseConfig(): {
    configured: boolean;
    source: 'runtime_link' | 'env' | 'none';
    protocol: 'redis:' | 'rediss:';
    host: string;
    port: number;
    password?: string;
    username?: string;
    db: number;
    maskedUrl: string;
  } | null {
    const { raw, source } = this.getEffectiveRawUrl();
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
        return null;
      }
      const dbSegment = parsed.pathname.replace(/^\/+/, '');
      const db = dbSegment ? Math.max(0, parseInt(dbSegment, 10) || 0) : 0;
      const port = parsed.port ? parseInt(parsed.port, 10) : 6379;
      const host = parsed.hostname || '127.0.0.1';
      const hasCreds = Boolean(parsed.username || parsed.password);
      const maskedUrl = `${parsed.protocol}//${hasCreds ? '***@' : ''}${host}:${port}${db > 0 ? `/${db}` : ''}`;
      return {
        configured: true,
        source,
        protocol: parsed.protocol,
        host,
        port,
        password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
        username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
        db,
        maskedUrl,
      };
    } catch {
      return null;
    }
  }

  public isConfigured(): boolean {
    return this.parseConfig() !== null;
  }

  public async connectWithUrl(rawUrl: string): Promise<{
    connected: boolean;
    status: 'CONNECTED' | 'NOT CONNECTED' | 'ERROR';
    latencyMs: number | null;
    hostLabel: string | null;
    maskedUrl: string | null;
    tlsEnabled: boolean;
    error: string | null;
  }> {
    const prevOverride = this.runtimeUrlOverride;
    const prevConnected = this.lastConnected;
    const prevPing = this.lastPingMs;
    const prevError = this.lastError;
    const trimmed = String(rawUrl || '').trim();
    this.runtimeUrlOverride = trimmed;
    const cfg = this.parseConfig();
    if (!cfg) {
      this.runtimeUrlOverride = prevOverride;
      return {
        connected: false,
        status: 'ERROR',
        latencyMs: null,
        hostLabel: null,
        maskedUrl: null,
        tlsEnabled: false,
        error: 'Invalid Redis URL. Expected redis:// or rediss://.',
      };
    }
    const pingRes = await this.ping();
    if (!pingRes.connected) {
      // Revert runtime override so failing probe does not persist broken URL silently
      this.runtimeUrlOverride = prevOverride;
      this.lastConnected = prevConnected;
      this.lastPingMs = prevPing;
      this.lastError = prevError;
      return {
        connected: false,
        status: 'ERROR',
        latencyMs: null,
        hostLabel: `${cfg.host}:${cfg.port}`,
        maskedUrl: cfg.maskedUrl,
        tlsEnabled: cfg.protocol === 'rediss:',
        error: pingRes.error || 'Redis PING failed',
      };
    }
    return {
      connected: true,
      status: 'CONNECTED',
      latencyMs: pingRes.latencyMs,
      hostLabel: `${cfg.host}:${cfg.port}`,
      maskedUrl: cfg.maskedUrl,
      tlsEnabled: cfg.protocol === 'rediss:',
      error: null,
    };
  }

  public disconnect(): void {
    this.runtimeUrlOverride = null;
    this.lastConnected = false;
    this.lastPingMs = null;
    this.lastError = null;
    this.lastCheckedAt = Date.now();
  }

  public resetToEnv(): void {
    this.runtimeUrlOverride = undefined;
    this.lastError = null;
    this.lastCheckedAt = 0;
  }

  private assertSafePublicKey(key: string): string {
    const clean = String(key || '').trim().replace(/[^a-zA-Z0-9:_-]/g, '_').slice(0, 120);
    if (!clean || FORBIDDEN_PII_PATTERN.test(clean)) {
      throw new Error('Redis cache key rejected: only non-PII public/system keys are permitted.');
    }
    return `${KEY_NAMESPACE}${clean}`;
  }

  private encodeRespCommand(args: string[]): string {
    let out = `*${args.length}\r\n`;
    for (const arg of args) {
      const buf = Buffer.from(arg, 'utf8');
      out += `$${buf.length}\r\n${arg}\r\n`;
    }
    return out;
  }

  private parseRespReply(buffer: Buffer): { done: boolean; value: any; isError?: boolean } {
    const text = buffer.toString('utf8');
    const crlf = text.indexOf('\r\n');
    if (crlf === -1) return { done: false, value: null };
    const prefix = text[0];
    const header = text.slice(1, crlf);

    if (prefix === '+') {
      return { done: true, value: header };
    }
    if (prefix === '-') {
      return { done: true, value: header, isError: true };
    }
    if (prefix === ':') {
      return { done: true, value: parseInt(header, 10) };
    }
    if (prefix === '$') {
      const len = parseInt(header, 10);
      if (len === -1) return { done: true, value: null };
      const bodyStartByte = Buffer.byteLength(text.slice(0, crlf + 2), 'utf8');
      const neededBytes = bodyStartByte + len + 2;
      if (buffer.length < neededBytes) {
        return { done: false, value: null };
      }
      const val = buffer.subarray(bodyStartByte, bodyStartByte + len).toString('utf8');
      return { done: true, value: val };
    }
    return { done: true, value: text };
  }

  private async executeCommand(args: string[], timeoutMs = 2500): Promise<any> {
    const cfg = this.parseConfig();
    if (!cfg) {
      throw new Error('Redis is not configured (REDIS_URL not set).');
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const chunks: Buffer[] = [];
      let socket: net.Socket | tls.TLSSocket;

      const finish = (err: Error | null, result?: any) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          socket?.destroy();
        } catch {
          // ignore
        }
        if (err) reject(err);
        else resolve(result);
      };

      const timer = setTimeout(() => {
        finish(new Error('Redis command timed out.'));
      }, timeoutMs);

      const onConnect = () => {
        const pipeline: string[] = [];
        let skipResponses = 0;
        if (cfg.password) {
          pipeline.push(
            this.encodeRespCommand(
              cfg.username ? ['AUTH', cfg.username, cfg.password] : ['AUTH', cfg.password]
            )
          );
          skipResponses += 1;
        }
        if (cfg.db > 0) {
          pipeline.push(this.encodeRespCommand(['SELECT', String(cfg.db)]));
          skipResponses += 1;
        }
        pipeline.push(this.encodeRespCommand(args));

        socket.write(pipeline.join(''));
        (socket as any).__skipResponses = skipResponses;
      };

      socket =
        cfg.protocol === 'rediss:'
          ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host }, onConnect)
          : net.connect({ host: cfg.host, port: cfg.port }, onConnect);

      socket.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        const combined = Buffer.concat(chunks);
        const skipCount = Number((socket as any).__skipResponses || 0);
        // For simplicity & safety, parse sequentially when pipelined auth/select exist
        if (skipCount > 0) {
          const lines = combined.toString('utf8').split('\r\n');
          if (lines.length - 1 <= skipCount) return;
          // Slice past skipped simple replies
          let byteOffset = 0;
          for (let i = 0; i < skipCount; i += 1) {
            const lineBytes = Buffer.byteLength(lines[i] + '\r\n', 'utf8');
            if (lines[i].startsWith('-')) {
              finish(new Error(lines[i].slice(1)));
              return;
            }
            byteOffset += lineBytes;
          }
          const remainder = combined.subarray(byteOffset);
          const parsed = this.parseRespReply(remainder);
          if (parsed.done) {
            if (parsed.isError) finish(new Error(String(parsed.value)));
            else finish(null, parsed.value);
          }
          return;
        }

        const parsed = this.parseRespReply(combined);
        if (parsed.done) {
          if (parsed.isError) finish(new Error(String(parsed.value)));
          else finish(null, parsed.value);
        }
      });

      socket.on('error', (err) => finish(err));
      socket.on('close', () => {
        if (!settled) finish(new Error('Redis connection closed before reply.'));
      });
    });
  }

  public async ping(): Promise<{ connected: boolean; latencyMs: number | null; error: string | null }> {
    const cfg = this.parseConfig();
    this.lastCheckedAt = Date.now();
    if (!cfg) {
      this.lastConnected = false;
      this.lastPingMs = null;
      this.lastError = null;
      return { connected: false, latencyMs: null, error: null };
    }
    const start = performance.now();
    try {
      const reply = await this.executeCommand(['PING']);
      const latencyMs = Math.round(performance.now() - start);
      const ok = String(reply).toUpperCase() === 'PONG';
      this.lastConnected = ok;
      this.lastPingMs = latencyMs;
      this.lastError = ok ? null : `Unexpected PING reply: ${String(reply)}`;
      return { connected: ok, latencyMs, error: this.lastError };
    } catch (err: any) {
      this.lastConnected = false;
      this.lastPingMs = null;
      this.lastError = err?.message || 'Redis connection failed';
      return { connected: false, latencyMs: null, error: this.lastError };
    }
  }

  public async getJson<T = unknown>(key: string): Promise<T | null> {
    if (!this.isConfigured()) return null;
    const namespaced = this.assertSafePublicKey(key);
    try {
      const raw = await this.executeCommand(['GET', namespaced]);
      if (raw === null || raw === undefined) {
        this.misses += 1;
        return null;
      }
      this.hits += 1;
      return JSON.parse(String(raw)) as T;
    } catch {
      return null;
    }
  }

  public async setJson(key: string, value: unknown, ttlSeconds?: number): Promise<boolean> {
    const namespaced = this.assertSafePublicKey(key);
    const serialized = JSON.stringify(value);
    if (FORBIDDEN_PII_PATTERN.test(serialized)) {
      throw new Error('Refusing to store potentially private/sensitive data in Redis cache.');
    }
    if (!this.isConfigured()) return false;
    const ttl = Math.max(
      15,
      Math.min(this.maxTtlSeconds, Math.round(ttlSeconds ?? this.defaultTtlSeconds))
    );
    try {
      await this.executeCommand(['SETEX', namespaced, String(ttl), serialized]);
      this.sets += 1;
      this.trackedKeys.add(namespaced);
      return true;
    } catch {
      return false;
    }
  }

  public async del(key: string): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const namespaced = this.assertSafePublicKey(key);
    try {
      await this.executeCommand(['DEL', namespaced]);
      this.deletes += 1;
      this.trackedKeys.delete(namespaced);
      return true;
    } catch {
      return false;
    }
  }

  public async clearTrackedNamespace(): Promise<{ cleared: number; connected: boolean; error?: string }> {
    if (!this.isConfigured()) {
      return { cleared: 0, connected: false, error: 'Redis is not configured (REDIS_URL not set).' };
    }
    const keys = Array.from(this.trackedKeys);
    let cleared = 0;
    try {
      if (keys.length > 0) {
        const res = await this.executeCommand(['DEL', ...keys]);
        cleared = Number(res) || 0;
      }
      this.trackedKeys.clear();
      this.clears += 1;
      return { cleared, connected: true };
    } catch (err: any) {
      return { cleared: 0, connected: false, error: err?.message || 'Failed to clear Redis cache.' };
    }
  }

  public updateTtlConfig(defaultTtlSeconds: number, maxTtlSeconds?: number): void {
    const clampedDefault = Math.max(15, Math.min(86400, Math.round(defaultTtlSeconds || 300)));
    const clampedMax = Math.max(
      clampedDefault,
      Math.min(86400, Math.round(maxTtlSeconds ?? this.maxTtlSeconds))
    );
    this.defaultTtlSeconds = clampedDefault;
    this.maxTtlSeconds = clampedMax;
  }

  public async getStatusReport(forcePing = true): Promise<RedisCacheStatusReport> {
    const cfg = this.parseConfig();
    if (!cfg) {
      return {
        status: 'NOT CONNECTED',
        configured: false,
        connectionSource: 'none',
        hostLabel: null,
        maskedUrl: null,
        tlsEnabled: false,
        pingLatencyMs: null,
        lastCheckedAt: Date.now(),
        lastError: null,
        stats: {
          hits: 0,
          misses: 0,
          sets: 0,
          deletes: 0,
          clears: 0,
          hitRatePercent: null,
          trackedKeysEstimate: 0,
          memoryUsedHuman: null,
        },
        config: {
          defaultTtlSeconds: this.defaultTtlSeconds,
          maxTtlSeconds: this.maxTtlSeconds,
          namespacePrefix: KEY_NAMESPACE,
          allowPrivateUserData: false,
        },
      };
    }

    if (forcePing || Date.now() - this.lastCheckedAt > 15_000) {
      await this.ping();
    }

    let memoryUsedHuman: string | null = null;
    if (this.lastConnected) {
      try {
        const info = await this.executeCommand(['INFO', 'memory']);
        const match = String(info || '').match(/used_memory_human:([^\r\n]+)/);
        if (match) memoryUsedHuman = match[1].trim();
      } catch {
        // Optional info
      }
    }

    const totalLookups = this.hits + this.misses;
    const hitRatePercent =
      totalLookups > 0 ? Math.round((this.hits / totalLookups) * 1000) / 10 : null;

    return {
      status: this.lastConnected ? 'CONNECTED' : this.lastError ? 'ERROR' : 'NOT CONNECTED',
      configured: true,
      connectionSource: cfg.source,
      hostLabel: `${cfg.host}:${cfg.port}`,
      maskedUrl: cfg.maskedUrl,
      tlsEnabled: cfg.protocol === 'rediss:',
      pingLatencyMs: this.lastPingMs,
      lastCheckedAt: this.lastCheckedAt || Date.now(),
      lastError: this.lastError,
      stats: {
        hits: this.hits,
        misses: this.misses,
        sets: this.sets,
        deletes: this.deletes,
        clears: this.clears,
        hitRatePercent,
        trackedKeysEstimate: this.trackedKeys.size,
        memoryUsedHuman,
      },
      config: {
        defaultTtlSeconds: this.defaultTtlSeconds,
        maxTtlSeconds: this.maxTtlSeconds,
        namespacePrefix: KEY_NAMESPACE,
        allowPrivateUserData: false,
      },
    };
  }
}

export const optionalRedisCache = new OptionalRedisCacheService();
