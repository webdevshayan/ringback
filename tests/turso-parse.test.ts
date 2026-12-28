import { describe, expect, it } from "vitest";
import { parsePipelineBody, parseTursoValue, rowsFromExecuteResult } from "@/lib/turso-parse";
import { pipelineUrlFor } from "@/lib/turso";

describe("parsePipelineBody", () => {
  it("parses a well-formed pipeline response", () => {
    const body = {
      results: [
        {
          type: "ok",
          response: {
            result: {
              cols: [{ name: "id", decltype: "TEXT" }, { name: "name", decltype: "TEXT" }],
              rows: [
                [{ type: "text", value: "b1" }, { type: "text", value: "Glow Clinic" }],
              ],
            },
          },
        },
        { type: "ok" },
      ],
    };
    const results = parsePipelineBody(body);
    expect(results).toHaveLength(2);
    expect(results[0]?.type).toBe("ok");
    expect(rowsFromExecuteResult(results[0]?.response)).toEqual([
      { id: "b1", name: "Glow Clinic" },
    ]);
  });

  it("throws a clear error on an error result", () => {
    const body = { results: [{ type: "error", error: { message: "no such table: businesses" } }] };
    expect(() => parsePipelineBody(body)).toThrow(/no such table: businesses/);
  });

  it("throws when the body is not a pipeline response", () => {
    expect(() => parsePipelineBody({})).toThrow(/missing results/);
    expect(() => parsePipelineBody(null)).toThrow(/missing results/);
    expect(() => parsePipelineBody("hello")).toThrow(/missing results/);
  });
});

describe("rowsFromExecuteResult", () => {
  it("decodes typed values", () => {
    const response = {
      result: {
        cols: [{ name: "n", decltype: "INTEGER" }, { name: "s", decltype: "TEXT" }, { name: "x" }],
        rows: [
          [{ type: "integer", value: 42 }, { type: "text", value: "hi" }, { type: "null" }],
          [{ type: "float", value: 1.5 }, { type: "text", value: "yo" }, { type: "null" }],
        ],
      },
    };
    expect(rowsFromExecuteResult(response)).toEqual([
      { n: 42, s: "hi", x: null },
      { n: 1.5, s: "yo", x: null },
    ]);
  });

  it("tolerates plain JSON rows and missing pieces", () => {
    expect(rowsFromExecuteResult({ result: { cols: [{ name: "a" }], rows: [["plain"]] } })).toEqual([
      { a: "plain" },
    ]);
    expect(rowsFromExecuteResult({})).toEqual([]);
    expect(rowsFromExecuteResult(undefined)).toEqual([]);
  });
});

describe("parseTursoValue", () => {
  it("maps Hrana types to JS values", () => {
    expect(parseTursoValue({ type: "integer", value: 7 })).toBe(7);
    expect(parseTursoValue({ type: "text", value: "abc" })).toBe("abc");
    expect(parseTursoValue({ type: "null" })).toBe(null);
    expect(parseTursoValue({ type: "float", value: "3.5" })).toBe(3.5);
    expect(parseTursoValue("already-plain")).toBe("already-plain");
  });
});

describe("pipelineUrlFor", () => {
  it("converts libsql:// URLs to the HTTP v2 pipeline endpoint", () => {
    expect(pipelineUrlFor("libsql://my-db.turso.io")).toBe("https://my-db.turso.io/v2/pipeline");
  });

  it("accepts plain https URLs", () => {
    expect(pipelineUrlFor("https://my-db.turso.io")).toBe("https://my-db.turso.io/v2/pipeline");
  });
});
