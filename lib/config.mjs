// Loads config.json and stores/loads OAuth tokens (tokens.json).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_PATH = path.join(ROOT, "config.json");
const TOKENS_PATH = path.join(ROOT, "tokens.json");

// Allows pointing at a test server. Normal use: leave unset.
export const API_BASE = (process.env.ETSY_API_BASE || "https://api.etsy.com").replace(/\/$/, "");
export const AUTH_URL = process.env.ETSY_AUTH_URL || "https://www.etsy.com/oauth/connect";

export const CONFIG_FILE = CONFIG_PATH;
export const TOKENS_FILE = TOKENS_PATH;

export function readRawConfig() {
  return fs.existsSync(CONFIG_PATH) ? JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) : null;
}

export function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

export function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(
      `config.json not found. Copy config.example.json to config.json and fill in your Etsy app keys.`
    );
  }
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  if (!cfg.keystring || cfg.keystring.startsWith("YOUR_")) {
    throw new Error("config.json: set \"keystring\" to your Etsy app's keystring (API key).");
  }
  if (!cfg.shared_secret || cfg.shared_secret.startsWith("YOUR_")) {
    throw new Error("config.json: set \"shared_secret\" to your Etsy app's shared secret.");
  }
  cfg.redirect_port ??= 3003;
  cfg.defaults ??= {};
  return cfg;
}

// Etsy expects the x-api-key header as "keystring:shared_secret".
export function apiKeyHeader(cfg) {
  return `${cfg.keystring}:${cfg.shared_secret}`;
}

export function loadTokens() {
  if (!fs.existsSync(TOKENS_PATH)) return null;
  return JSON.parse(fs.readFileSync(TOKENS_PATH, "utf8"));
}

export function saveTokens(tokens) {
  fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2));
}
