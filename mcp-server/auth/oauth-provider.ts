import type { Request, Response } from "express";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { renderConsentPage } from "./consent-page.js";
import { OAuthStateStore, comparableResource } from "./oauth-store.js";

export class PortfolioOAuthProvider implements OAuthServerProvider {
  readonly clientsStore: OAuthRegisteredClientsStore;

  constructor(
    private readonly store: OAuthStateStore,
    private readonly resourceServerUrl: URL,
  ) {
    this.clientsStore = {
      getClient: async (clientId) => this.store.getClient(clientId),
      registerClient: async (client) => this.store.registerClient(client),
    };
  }

  async authorize(
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    res: Response,
  ): Promise<void> {
    if (params.resource && comparableResource(params.resource.href) !== comparableResource(this.resourceServerUrl.href)) {
      const errorUrl = new URL(params.redirectUri);
      errorUrl.searchParams.set("error", "invalid_target");
      errorUrl.searchParams.set("error_description", "Requested resource does not match this MCP server.");
      if (params.state) errorUrl.searchParams.set("state", params.state);
      res.redirect(errorUrl.toString());
      return;
    }

    const pending = this.store.createPendingAuthorization(client, params);
    res
      .status(200)
      .setHeader("Content-Type", "text/html; charset=utf-8")
      .setHeader("X-Frame-Options", "DENY")
      .setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
      .send(
        renderConsentPage({
          requestId: pending.requestId,
          clientName: client.client_name || client.client_id,
          clientId: client.client_id,
          redirectUri: params.redirectUri,
          scopes: pending.scopes,
        }),
      );
  }

  handleConsentDecision = async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const requestId = typeof body.request_id === "string" ? body.request_id : "";
    const decision = typeof body.decision === "string" ? body.decision : "";
    const password = typeof body.password === "string" ? body.password : "";

    const pending = this.store.getPendingAuthorization(requestId);
    if (!pending) {
      res
        .status(400)
        .setHeader("Content-Type", "text/html; charset=utf-8")
        .send("<h1>Authorization session expired</h1><p>Please restart the OAuth flow from your MCP client.</p>");
      return;
    }

    if (decision === "deny") {
      this.store.consumePendingAuthorization(requestId);
      const redirectUrl = new URL(pending.params.redirectUri);
      redirectUrl.searchParams.set("error", "access_denied");
      redirectUrl.searchParams.set("error_description", "The portfolio owner denied access.");
      if (pending.params.state) redirectUrl.searchParams.set("state", pending.params.state);
      res.redirect(redirectUrl.toString());
      return;
    }

    if (!this.store.verifyOwnerPassword(password)) {
      res
        .status(401)
        .setHeader("Content-Type", "text/html; charset=utf-8")
        .setHeader("X-Frame-Options", "DENY")
        .send(
          renderConsentPage({
            requestId: pending.requestId,
            clientName: pending.client.client_name || pending.client.client_id,
            clientId: pending.client.client_id,
            redirectUri: pending.params.redirectUri,
            scopes: pending.scopes,
            errorMessage: "Invalid owner passphrase. Please try again.",
          }),
        );
      return;
    }

    this.store.consumePendingAuthorization(requestId);
    const code = this.store.issueAuthorizationCode(pending);
    const redirectUrl = new URL(pending.params.redirectUri);
    redirectUrl.searchParams.set("code", code);
    if (pending.params.state) redirectUrl.searchParams.set("state", pending.params.state);
    res.redirect(redirectUrl.toString());
  };

  async challengeForAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
  ): Promise<string> {
    const record = this.store.peekAuthorizationCode(authorizationCode);
    if (!record || record.clientId !== client.client_id) {
      throw new InvalidGrantError("Invalid or expired authorization code");
    }
    return record.params.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    const record = this.store.consumeAuthorizationCode(authorizationCode);
    if (!record || record.clientId !== client.client_id) {
      throw new InvalidGrantError("Invalid or expired authorization code");
    }
    if (redirectUri && redirectUri !== record.params.redirectUri) {
      throw new InvalidGrantError("redirect_uri does not match the original authorization request");
    }

    const effectiveResource = resource ?? record.params.resource ?? this.resourceServerUrl;
    if (
      record.params.resource &&
      comparableResource(effectiveResource.href) !== comparableResource(record.params.resource.href)
    ) {
      throw new InvalidGrantError("resource does not match the original authorization request");
    }
    if (comparableResource(effectiveResource.href) !== comparableResource(this.resourceServerUrl.href)) {
      throw new InvalidGrantError("Invalid target resource");
    }

    return this.store.issueTokens(client.client_id, record.scopes, effectiveResource);
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    scopes?: string[],
    resource?: URL,
  ): Promise<OAuthTokens> {
    const rotated = this.store.rotateRefreshToken(client.client_id, refreshToken, scopes, resource);
    if (!rotated) {
      throw new InvalidGrantError("Invalid or expired refresh token");
    }
    return rotated;
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const info = this.store.verifyAccessToken(token);
    if (!info) {
      throw new InvalidTokenError("Invalid, expired, or revoked access token");
    }
    return info;
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    this.store.revokeToken(client.client_id, request.token);
  }
}
