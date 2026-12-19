import dotenv from "dotenv";

dotenv.config();

/**
 * Upstash Vector REST Configuration (Serverless Hybrid Vector DB)
 *
 * Supports BOTH Upstash Vector setups automatically via `/info`:
 * 1. Hosted Embedding / Hybrid Index (Recommended — e.g. BGE/Mixedbread + BM25):
 *    Uses `/upsert-data` and `/query-data` so Upstash generates dense + BM25 sparse
 *    vectors on their servers with ZERO extra Gemini embedding calls!
 * 2. Custom Vector Index (No hosted model):
 *    Uses `/upsert` and `/query` with Gemini embeddings + local sparse keyword vectors.
 *
 * Graceful fallback:
 * - If `UPSTASH_VECTOR_REST_URL` or `UPSTASH_VECTOR_REST_TOKEN` is missing/unreachable,
 *   `isVectorReady()` returns `false` and Arthur falls back to MongoDB search cleanly.
 */

const VECTOR_URL = process.env.UPSTASH_VECTOR_REST_URL?.trim().replace(/\/+$/, "");
const VECTOR_TOKEN = process.env.UPSTASH_VECTOR_REST_TOKEN?.replace(/["'\r\n]/g, "").trim();
export const VECTOR_NAMESPACE = process.env.UPSTASH_VECTOR_NAMESPACE?.trim() || "";

let vectorReady = false;
let vectorMeta = {
  indexType: "DENSE",
  dimension: 768,
  hasHostedModel: false,
  isHybrid: false,
};

/**
 * Returns true if Upstash Vector credentials are configured.
 */
export const isVectorConfigured = () => Boolean(VECTOR_URL && VECTOR_TOKEN);

/**
 * Returns true once Upstash Vector `/info` handshake succeeds.
 */
export const isVectorReady = () => Boolean(VECTOR_URL && VECTOR_TOKEN && vectorReady);

/**
 * Exposes detected index capabilities (`hasHostedModel`, `isHybrid`, `dimension`).
 */
export const getVectorCapabilities = () => vectorMeta;

/**
 * Builds namespace suffix for Upstash REST routes when `UPSTASH_VECTOR_NAMESPACE` is set.
 */
export const withNamespace = (endpoint) =>
  VECTOR_NAMESPACE ? `${endpoint}/${encodeURIComponent(VECTOR_NAMESPACE)}` : endpoint;

/**
 * Calls Upstash Vector REST API with Bearer token authentication.
 */
export const vectorRequest = async (path, { method = "GET", body, timeoutMs = 10000 } = {}) => {
  if (!VECTOR_URL || !VECTOR_TOKEN) {
    throw new Error("UPSTASH_VECTOR_REST_URL / UPSTASH_VECTOR_REST_TOKEN not configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${VECTOR_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${VECTOR_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
      throw new Error(data?.error || data?.message || `Upstash Vector HTTP ${res.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Verifies Upstash Vector connection on server boot and detects whether the index
 * uses a hosted embedding model (`BM25` + Dense) or custom vectors.
 */
export const ensureVectorReady = async () => {
  if (!VECTOR_URL || !VECTOR_TOKEN) {
    console.log(
      "ℹ️ UPSTASH_VECTOR_REST_URL not set in .env — AI memory running in MongoDB search fallback mode."
    );
    vectorReady = false;
    return false;
  }

  try {
    const infoRes = await vectorRequest("/info", { method: "GET" });
    const info = infoRes?.result || {};

    const hasHostedModel = Boolean(info.denseIndex?.embeddingModel || info.embeddingModel);
    const isHybrid = info.indexType === "HYBRID" || Boolean(info.sparseIndex);
    const dimension = info.denseIndex?.dimension || info.dimension || 768;

    vectorMeta = {
      indexType: info.indexType || (isHybrid ? "HYBRID" : "DENSE"),
      dimension,
      hasHostedModel,
      isHybrid,
    };
    vectorReady = true;

    console.log(
      `✅ Upstash Vector ready (${vectorMeta.indexType}, dim=${dimension}, hostedModel=${hasHostedModel})`
    );
    return true;
  } catch (err) {
    vectorReady = false;
    console.warn("⚠️ Upstash Vector connection warning (falling back to MongoDB search):", err.message);
    return false;
  }
};
