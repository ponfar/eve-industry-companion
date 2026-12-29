// EVE Single Sign-On using the OAuth2 PKCE flow, which needs no client secret and so is safe in a browser-only app.
const AUTH_URL = 'https://login.eveonline.com/v2/oauth/authorize/';
const TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token';

export const SCOPES = [
  'esi-skills.read_skills.v1',
  'esi-location.read_location.v1',
  'esi-universe.read_structures.v1',
  'esi-characters.read_blueprints.v1',
];

export interface Tokens {
  access: string;
  refresh: string;
  /** epoch ms */
  expires: number;
  characterId: number;
  characterName: string;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function redirectUri(): string {
  return window.location.origin + window.location.pathname;
}

export async function beginLogin(clientId: string): Promise<void> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  sessionStorage.setItem('eic.sso', JSON.stringify({ verifier, state, clientId }));
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    response_type: 'code',
    redirect_uri: redirectUri(),
    client_id: clientId,
    scope: SCOPES.join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  }).toString();
  window.location.assign(url);
}

function parseTokens(json: { access_token: string; refresh_token: string; expires_in: number }): Tokens {
  const payload = JSON.parse(decodeURIComponent(escape(atob(json.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))));
  // sub looks like "CHARACTER:EVE:123456789"
  const characterId = Number(String(payload.sub).split(':').pop());
  return {
    access: json.access_token,
    refresh: json.refresh_token,
    expires: Date.now() + json.expires_in * 1000,
    characterId,
    characterName: payload.name ?? `Character ${characterId}`,
  };
}

async function tokenRequest(params: Record<string, string>): Promise<Tokens> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.error_description ?? detail.error ?? `EVE login failed (${res.status})`);
  }
  return parseTokens(await res.json());
}

/** If the page was opened by the SSO redirect, finish the login. Returns null when there is nothing to do. */
export async function completeLogin(): Promise<Tokens | null> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  if (!code || !state) return null;
  const saved = JSON.parse(sessionStorage.getItem('eic.sso') ?? 'null') as { verifier: string; state: string; clientId: string } | null;
  window.history.replaceState({}, '', redirectUri() + window.location.hash);
  sessionStorage.removeItem('eic.sso');
  if (!saved || saved.state !== state) throw new Error('EVE login could not be verified (state mismatch). Please try again.');
  return tokenRequest({ grant_type: 'authorization_code', code, client_id: saved.clientId, code_verifier: saved.verifier });
}

export async function refreshTokens(clientId: string, tokens: Tokens): Promise<Tokens> {
  if (tokens.expires - Date.now() > 60_000) return tokens;
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh, client_id: clientId });
}
