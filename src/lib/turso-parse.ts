/**
 * Pure parsing of Turso HTTP v2 pipeline responses. Kept dependency-free so it
 * can be unit tested against canned payloads.
 *
 * Response shape (POST https://{dbHost}/v2/pipeline):
 * {
 *   "results": [
 *     { "type": "ok", "response": { "result": {
 *         "cols": [{ "name": "id", "decltype": "INTEGER" }],
 *         "rows": [[{ "type": "integer", "value": 1 }, { "type": "text", "value": "x" }]]
 *     }}},
 *     { "type": "error", "error": { "message": "..." } }
 *   ]
 * }
 */

export interface PipelineResult {
  type: string;
  response?: unknown;
  error?: unknown;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse one pipeline body. Returns the results array (empty when absent). Throws on error results. */
export function parsePipelineBody(body: unknown): PipelineResult[] {
  if (!isRecord(body) || !Array.isArray(body.results)) {
    throw new Error("Turso pipeline response missing results array");
  }
  const results: PipelineResult[] = [];
  for (const raw of body.results) {
    if (!isRecord(raw)) {
      throw new Error("Turso pipeline response contains a non-object result");
    }
    if (raw.type === "error") {
      const error = isRecord(raw.error) ? raw.error : {};
      const message = typeof error.message === "string" ? error.message : JSON.stringify(raw.error);
      throw new Error(`Turso pipeline error: ${message}`);
    }
    results.push({ type: String(raw.type), response: raw.response, error: raw.error });
  }
  return results;
}

/** Convert a single Hrana value ({type, value}) to a plain JS value. */
export function parseTursoValue(raw: unknown): unknown {
  if (isRecord(raw) && typeof raw.type === "string") {
    if (raw.type === "null") return null;
    if ("value" in raw) {
      switch (raw.type) {
        case "integer":
        case "float":
          return typeof raw.value === "number" ? raw.value : Number(raw.value);
        case "text":
          return String(raw.value);
        case "blob":
          return raw.value;
        default:
          return raw.value;
      }
    }
  }
  // Tolerate servers that already emit plain JSON values.
  return raw;
}

/**
 * Convert one execute result into plain rows keyed by column name.
 * Accepts both the value-object row format and plain-JSON rows.
 */
export function rowsFromExecuteResult(response: unknown): Record<string, unknown>[] {
  if (!isRecord(response)) return [];
  const result = isRecord(response.result) ? response.result : null;
  if (result === null) return [];
  const cols = Array.isArray(result.cols) ? result.cols : [];
  const rows = Array.isArray(result.rows) ? result.rows : [];
  const names: string[] = cols.map((col) => {
    if (isRecord(col) && typeof col.name === "string") return col.name;
    return "column";
  });
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    if (Array.isArray(row)) {
      row.forEach((cell, index) => {
        out[names[index] ?? `column${index}`] = parseTursoValue(cell);
      });
    } else if (isRecord(row)) {
      // Some deployments return rows as objects already.
      for (const [key, value] of Object.entries(row)) {
        out[key] = parseTursoValue(value);
      }
    }
    return out;
  });
}
