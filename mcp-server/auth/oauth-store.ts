import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

export const SUPPORTED_SCOPES = ["portfolio:read", "portfolio:write"] as const;
export type PortfolioScope = (typeof SUPPORTED_SCOPES)[number];

export interface PendingAuthorization {
  requestId: string;
  client: OAuthClientInformationFull;
  params: AuthorizationParams;
  scopes: string[];
  createdAt: number;
  expiresAt: number;
}

export interface StoredAuthCode {
  code: string;
  clientId: string;
  params: AuthorizationParams;
  scopes: string[];
  expiresAt: number;
}

interface StoredRefreshToken {
  tokenHash: string;
  clientId: string;
  scopes: string[];
  resource?: string;
  expiresAt: number;
}

interface PersistedOAuthState {
  secret: string;
  clients: Record<string, OAuthClientInformationFull>;
  refreshTokens: Record<string, StoredRefreshToken>;
  revokedJtis: Record<string, number>;
}

interface JwtPayload {
  sub: string;
  client_id: string;
  scope: string;
  aud?: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface OAuthStoreOptions {
  stateFilePath: string;
  resourceServerUrl: URL;
  signingSecret?: string;
  adminPassword?: string;
  adminPasswordHash?: string;
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
  authCodeTtlSeconds?: number;
  pendingAuthTtlSeconds?: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hashPasswordWithScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64).toString("hex");
}

function parseScryptHash(encoded: string): { saltHex: string; hashHex: string } | null {
  const parts = encoded.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return null;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return null;
  return { saltHex, hashHex };
}

export class OAuthStateStore {
  private readonly stateFilePath: string;
  private readonly resourceServerUrl: URL;
  private readonly accessTokenTtlSeconds: number;
  private readonly refreshTokenTtlSeconds: number;
  private readonly authCodeTtlSeconds: number;
  private readonly pendingAuthTtlSeconds: number;

  private readonly passwordSaltHex: string;
  private readonly passwordHashHex: string;
  private readonly generatedPassword?: string;

  private state: PersistedOAuthState;
  private readonly pendingAuths = new Map<string, PendingAuthorization>();
  private readonly authCodes = new Map<string, StoredAuthCode>();

  constructor(options: OAuthStoreOptions) {
    this.stateFilePath = options.stateFilePath;
    this.resourceServerUrl = options.resourceServerUrl;
    this.accessTokenTtlSeconds = options.accessTokenTtlSeconds ?? 3600;
    this.refreshTokenTtlSeconds = options.refreshTokenTtlSeconds ?? 30 * 24 * 3600;
    this.authCodeTtlSeconds = options.authCodeTtlSeconds ?? 120;
    this.pendingAuthTtlSeconds = options.pendingAuthTtlSeconds ?? 300;

    if (options.adminPasswordHash) {
      const parsed = parseScryptHash(options.adminPasswordHash.trim());
      if (!parsed) {
        throw new Error("MCP_ADMIN_PASSWORD_HASH must have format 'scrypt:<saltHex>:<hashHex>'.");
      }
      this.passwordSaltHex = parsed.saltHex;
      this.passwordHashHex = parsed.hashHex;
    } else {
      const password = options.adminPassword?.trim() || crypto.randomBytes(15).toString("base64url");
      if (!options.adminPassword?.trim()) {
        this.generatedPassword = password;
      }
      this.passwordSaltHex = crypto.randomBytes(16).toString("hex");
      this.passwordHashHex = hashPasswordWithScrypt(password, this.passwordSaltHex);
    }

    this.state = this.loadState(options.signingSecret);
  }

  getGeneratedStartupPassword(): string | undefined {
    return this.generatedPassword;
  }

  verifyOwnerPassword(candidate: string): boolean {
    if (!candidate) return false;
    const candidateHex = hashPasswordWithScrypt(candidate, this.passwordSaltHex);
    const expectedBuf = Buffer.from(this.passwordHashHex, "hex");
    const candidateBuf = Buffer.from(candidateHex, "hex");
    if (expectedBuf.length !== candidateBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, candidateBuf);
  }

  private loadState(explicitSecret?: string): PersistedOAuthState {
    let loaded: Partial<PersistedOAuthState> = {};
    if (fs.existsSync(this.stateFilePath)) {
      try {
        loaded = JSON.parse(fs.readFileSync(this.stateFilePath, "utf8")) as Partial<PersistedOAuthState>;
      } catch {
        loaded = {};
      }
    }

    const secret =
      explicitSecret?.trim() ||
      (typeof loaded.secret === "string" && loaded.secret.length >= 32
        ? loaded.secret
        : crypto.randomBytes(32).toString("hex"));

    const state: PersistedOAuthState = {
      secret,
      clients: loaded.clients && typeof loaded.clients === "object" ? loaded.clients : {},
      refreshTokens: loaded.refreshTokens && typeof loaded.refreshTokens === "object" ? loaded.refreshTokens : {},
      revokedJtis: loaded.revokedJtis && typeof loaded.revokedJtis === "object" ? loaded.revokedJtis : {},
    };

    this.persistState(state);
    return state;
  }

  private persistState(state: PersistedOAuthState = this.state): void {
    const dir = path.dirname(this.stateFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const nowSec = Math.floor(Date.now() / 1000);

    for (const [jti, exp] of Object.entries(state.revokedJtis)) {
      if (exp <= nowSec) delete state.revokedJtis[jti];
    }
    for (const [hash, record] of Object.entries(state.refreshTokens)) {
      if (record.expiresAt <= nowSec) delete state.refreshTokens[hash];
    }

    const tempPath = `${this.stateFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tempPath, this.stateFilePath);
  }

  getClient(clientId: string): OAuthClientInformationFull | undefined {
    return this.state.clients[clientId];
  }

  registerClient(
    client: Omit<OAuthClientInformationFull, "client_id" | "client_id_issued_at"> &
      Partial<Pick<OAuthClientInformationFull, "client_id" | "client_id_issued_at">>,
  ): OAuthClientInformationFull {
    const fullClient: OAuthClientInformationFull = {
      ...client,
      client_id: client.client_id ?? crypto.randomUUID(),
      client_id_issued_at: client.client_id_issued_at ?? Math.floor(Date.now() / 1000),
    };
    this.state.clients[fullClient.client_id] = fullClient;
    this.persistState();
    return fullClient;
  }

  createPendingAuthorization(client: OAuthClientInformationFull, params: AuthorizationParams): PendingAuthorization {
    this.pruneEphemeral();
    const requestId = crypto.randomBytes(24).toString("base64url");
    const requestedScopes = params.scopes?.length ? params.scopes : [...SUPPORTED_SCOPES];
    const validScopes = requestedScopes.filter((s): s is PortfolioScope =>
      (SUPPORTED_SCOPES as readonly string[]).includes(s),
    );
    const scopes = validScopes.length ? validScopes : [...SUPPORTED_SCOPES];

    const now = Date.now();
    const record: PendingAuthorization = {
      requestId,
      client,
      params,
      scopes,
      createdAt: now,
      expiresAt: now + this.pendingAuthTtlSeconds * 1000,
    };
    this.pendingAuths.set(requestId, record);
    return record;
  }

  getPendingAuthorization(requestId: string): PendingAuthorization | undefined {
    this.pruneEphemeral();
    return this.pendingAuths.get(requestId);
  }

  consumePendingAuthorization(requestId: string): PendingAuthorization | undefined {
    this.pruneEphemeral();
    const record = this.pendingAuths.get(requestId);
    if (record) this.pendingAuths.delete(requestId);
    return record;
  }

  issueAuthorizationCode(pending: PendingAuthorization): string {
    this.pruneEphemeral();
    const code = crypto.randomBytes(32).toString("base64url");
    this.authCodes.set(code, {
      code,
      clientId: pending.client.client_id,
      params: pending.params,
      scopes: pending.scopes,
      expiresAt: Date.now() + this.authCodeTtlSeconds * 1000,
    });
    return code;
  }

  peekAuthorizationCode(code: string): StoredAuthCode | undefined {
    this.pruneEphemeral();
    return this.authCodes.get(code);
  }

  consumeAuthorizationCode(code: string): StoredAuthCode | undefined {
    this.pruneEphemeral();
    const record = this.authCodes.get(code);
    if (record) this.authCodes.delete(code);
    return record;
  }

  issueTokens(clientId: string, scopes: string[], resource?: URL): OAuthTokens {
    const nowSec = Math.floor(Date.now() / 1000);
    const audience = (resource ?? this.resourceServerUrl).href;
    const jti = crypto.randomUUID();
    const exp = nowSec + this.accessTokenTtlSeconds;

    const payload: JwtPayload = {
      sub: "portfolio-owner",
      client_id: clientId,
      scope: scopes.join(" "),
      aud: audience,
      iat: nowSec,
      exp,
      jti,
    };

    const accessToken = this.signJwt(payload);
    const refreshToken = crypto.randomBytes(36).toString("base64url");
    const refreshHash = sha256Hex(refreshToken);

    this.state.refreshTokens[refreshHash] = {
      tokenHash: refreshHash,
      clientId,
      scopes,
      resource: audience,
      expiresAt: nowSec + this.refreshTokenTtlSeconds,
    };
    this.persistState();

    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: this.accessTokenTtlSeconds,
      scope: scopes.join(" "),
      refresh_token: refreshToken,
    };
  }

  rotateRefreshToken(
    clientId: string,
    refreshToken: string,
    requestedScopes?: string[],
    requestedResource?: URL,
  ): OAuthTokens | null {
    const tokenHash = sha256Hex(refreshToken);
    const stored = this.state.refreshTokens[tokenHash];
    const nowSec = Math.floor(Date.now() / 1000);

    if (!stored || stored.clientId !== clientId || stored.expiresAt <= nowSec) {
      if (stored && stored.expiresAt <= nowSec) {
        delete this.state.refreshTokens[tokenHash];
        this.persistState();
      }
      return null;
    }

    const effectiveScopes = requestedScopes?.length
      ? requestedScopes.filter((s) => stored.scopes.includes(s))
      : stored.scopes;
    if (requestedScopes?.length && effectiveScopes.length !== requestedScopes.length) {
      return null;
    }

    const effectiveResource = requestedResource ?? (stored.resource ? new URL(stored.resource) : this.resourceServerUrl);
    if (stored.resource && comparableResource(effectiveResource.href) !== comparableResource(stored.resource)) {
      return null;
    }

    delete this.state.refreshTokens[tokenHash];
    return this.issueTokens(clientId, effectiveScopes, effectiveResource);
  }

  verifyAccessToken(token: string): AuthInfo | null {
    const payload = this.verifyJwt(token);
    if (!payload) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp <= nowSec) return null;
    if (this.state.revokedJtis[payload.jti]) return null;

    let resource: URL | undefined;
    if (payload.aud) {
      try {
        resource = new URL(payload.aud);
      } catch {
        return null;
      }
    }

    return {
      token,
      clientId: payload.client_id,
      scopes: payload.scope ? payload.scope.split(" ").filter(Boolean) : [],
      expiresAt: payload.exp,
      resource,
      extra: { sub: payload.sub, jti: payload.jti },
    };
  }

  revokeToken(clientId: string, token: string): void {
    const refreshHash = sha256Hex(token);
    const storedRefresh = this.state.refreshTokens[refreshHash];
    if (storedRefresh && storedRefresh.clientId === clientId) {
      delete this.state.refreshTokens[refreshHash];
      this.persistState();
      return;
    }

    const payload = this.verifyJwt(token);
    if (payload && payload.client_id === clientId) {
      this.state.revokedJtis[payload.jti] = payload.exp;
      this.persistState();
    }
  }

  private signJwt(payload: JwtPayload): string {
    const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const body = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${header}.${body}`;
    const sig = crypto.createHmac("sha256", this.state.secret).update(signingInput).digest("base64url");
    return `${signingInput}.${sig}`;
  }

  private verifyJwt(token: string): JwtPayload | null {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB64, bodyB64, sigB64] = parts;
    const signingInput = `${headerB64}.${bodyB64}`;
    const expectedSig = crypto.createHmac("sha256", this.state.secret).update(signingInput).digest();
    let actualSig: Buffer;
    try {
      actualSig = base64UrlDecode(sigB64);
    } catch {
      return null;
    }
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }

    try {
      const header = JSON.parse(base64UrlDecode(headerB64).toString("utf8")) as { alg?: string };
      if (header.alg !== "HS256") return null;
      const payload = JSON.parse(base64UrlDecode(bodyB64).toString("utf8")) as Partial<JwtPayload>;
      if (
        typeof payload.sub !== "string" ||
        typeof payload.client_id !== "string" ||
        typeof payload.scope !== "string" ||
        typeof payload.exp !== "number" ||
        typeof payload.jti !== "string"
      ) {
        return null;
      }
      return payload as JwtPayload;
    } catch {
      return null;
    }
  }

  private pruneEphemeral(): void {
    const now = Date.now();
    for (const [id, item] of this.pendingAuths.entries()) {
      if (item.expiresAt <= now) this.pendingAuths.delete(id);
    }
    for (const [code, item] of this.authCodes.entries()) {
      if (item.expiresAt <= now) this.authCodes.delete(code);
    }
  }
}

export function comparableResource(value: string): string {
  const hash = value.indexOf("#");
  return (hash === -1 ? value : value.slice(0, hash)).replace(/\/$/, "");
}
