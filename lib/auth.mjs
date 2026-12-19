// Etsy OAuth 2.0 (Authorization Code + PKCE) login and token refresh.
import crypto from "node:crypto";
import http from "node:http";
import { exec } from "node:child_process";
import { API_BASE, AUTH_URL, saveTokens, loadTokens } from "./config.mjs";

const SCOPES = ["listings_r", "listings_w", "shops_r", "shops_w"];
const b64url = (buf) => buf.toString("base64url");

function openBrowser(url) {
  if (process.env.ETSY_NO_BROWSER) return;
  const cmd =
    process.platform === "win32" ? `start "" "${url}"` :
    process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function storeTokenResponse(data) {
  const tokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    // refresh a minute early
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
    // Etsy access tokens are "<user_id>.<token>"
    user_id: String(data.access_token).split(".")[0],
  };
  saveTokens(tokens);
  return tokens;
}

async function tokenRequest(params) {
  const res = await fetch(`${API_BASE}/v3/public/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Etsy token request failed (${res.status}): ${text}`);
  return JSON.parse(text);
}

// opts.onUrl(url) is called with the Etsy consent URL; opts.openBrowser=false skips opening it here.
export async function login(cfg, opts = {}) {
  const redirectUri = `http://localhost:${cfg.redirect_port}/callback`;
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const url = `${AUTH_URL}?` + new URLSearchParams({
    response_type: "code",
    client_id: cfg.keystring,
    redirect_uri: redirectUri,
    scope: SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, redirectUri);
      if (u.pathname !== "/callback") { res.writeHead(404).end(); return; }
      const finish = (msg, err, value) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
          `<html><body style="font-family:sans-serif;padding:40px"><h2>${msg}</h2>You can close this tab and go back to the uploader.</body></html>`
        );
        clearTimeout(timer);
        server.close();
        err ? reject(err) : resolve(value);
      };
      if (u.searchParams.get("error")) {
        return finish("Login cancelled", new Error(`Etsy returned: ${u.searchParams.get("error_description") || u.searchParams.get("error")}`));
      }
      if (u.searchParams.get("state") !== state) {
        return finish("Login failed", new Error("State mismatch – possible tampering. Try again."));
      }
      finish("Connected to Etsy ✔", null, u.searchParams.get("code"));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error("Login timed out after 5 minutes.")); }, 5 * 60 * 1000);
    server.on("error", reject);
    server.listen(cfg.redirect_port, () => {
      if (opts.onUrl) opts.onUrl(url);
      if (opts.openBrowser === false) return;
      console.log("Opening Etsy in your browser to approve access...");
      console.log("If it doesn't open, paste this URL into your browser:\n\n" + url + "\n");
      openBrowser(url);
    });
  });

  const data = await tokenRequest({
    grant_type: "authorization_code",
    client_id: cfg.keystring,
    redirect_uri: redirectUri,
    code,
    code_verifier: verifier,
  });
  return storeTokenResponse(data);
}

export async function refresh(cfg, tokens) {
  const data = await tokenRequest({
    grant_type: "refresh_token",
    client_id: cfg.keystring,
    refresh_token: tokens.refresh_token,
  });
  return storeTokenResponse(data);
}

export async function getValidTokens(cfg) {
  let tokens = loadTokens();
  if (!tokens) throw new Error("Not logged in. Run:  node etsy.mjs login");
  if (Date.now() >= tokens.expires_at) tokens = await refresh(cfg, tokens);
  return tokens;
}
