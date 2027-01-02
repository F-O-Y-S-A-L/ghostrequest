import { describe, expect, it } from "@jest/globals";
import {
  buildRedactionRules,
  redactHeaders,
  redactText,
  sanitizeUrl,
} from "../src/utils/redaction.js";
import {
  safeSerializeMetadata,
  serializeBodyPreview,
} from "../src/utils/serialization.js";
import { extractErrorInfo } from "../src/tracer.js";

describe("Redaction & Safe Serialization", () => {
  const rules = buildRedactionRules({ additionalKeys: ["x-custom-secret"] });
  const apiKey = "gr_deadbeef_supersecretkey99999";

  it("redacts sensitive headers case-insensitively", () => {
    const out = redactHeaders(
      {
        Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
        Cookie: "sid=abc123",
        "X-API-Key": apiKey,
        "X-Custom-Secret": "top-secret",
        "Content-Type": "application/json",
      },
      rules,
    );

    expect(out["authorization"]).toBe("[REDACTED]");
    expect(out["cookie"]).toBe("[REDACTED]");
    expect(out["x-api-key"]).toBe("[REDACTED]");
    expect(out["x-custom-secret"]).toBe("[REDACTED]");
    expect(out["content-type"]).toBe("application/json");
  });

  it("strips query params by default and redacts sensitive params when opted in", () => {
    const url =
      "https://user:pass@api.example.com/v1/login?token=abc&page=2#frag";

    expect(sanitizeUrl(url, rules)).toBe("https://api.example.com/v1/login");

    const withQuery = sanitizeUrl(url, rules, { includeQueryParams: true });
    expect(withQuery).toContain("page=2");
    expect(withQuery).not.toContain("abc");
    expect(withQuery).not.toContain("user:pass");
    expect(withQuery).not.toContain("#frag");
    expect(withQuery).toContain("token=[REDACTED]");

    expect(sanitizeUrl("javascript:alert(1)", rules)).toBe(
      "[DISALLOWED_SCHEME]",
    );
    expect(sanitizeUrl("/orders/12?api_key=secret123", rules)).toBe(
      "/orders/12",
    );
  });

  it("handles circular references, BigInt, Date, Error, $operators, and __proto__", () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    const input: Record<string, unknown> = {
      circular,
      big: BigInt("9007199254740993"),
      at: new Date("2026-12-22T00:00:00.000Z"),
      err: new Error(`failed bearer secret.token.value ${apiKey}`),
      password: "plaintext-password",
      $where: "malicious",
      "nested.dot": "blocked",
      safe: "hello",
    };
    Object.defineProperty(input, "__proto__", {
      value: { polluted: true },
      enumerable: true,
    });

    const out = safeSerializeMetadata(input, rules, { apiKeyToScrub: apiKey })!;
    expect((out.circular as Record<string, unknown>).self).toBe("[Circular]");
    expect(out.big).toBe("9007199254740993");
    expect(out.at).toBe("2026-12-22T00:00:00.000Z");
    expect(out.password).toBe("[REDACTED]");
    expect(out.$where).toBeUndefined();
    expect(out["nested.dot"]).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(out, "__proto__")).toBe(false);
    expect((out.err as { message: string }).message).not.toContain(apiKey);
    expect((out.err as { message: string }).message).toContain("[REDACTED]");
  });

  it("truncates oversized metadata and stack traces safely", () => {
    const hugeMeta: Record<string, unknown> = {};
    for (let i = 0; i < 40; i += 1) {
      hugeMeta[`field_${i}`] = "x".repeat(200);
    }

    const out = safeSerializeMetadata(hugeMeta, rules, { maxBytes: 1024 })!;
    expect(Buffer.byteLength(JSON.stringify(out), "utf8")).toBeLessThanOrEqual(
      1024,
    );
    expect(out._truncated).toBe(true);

    const err = new Error("Boom");
    err.stack = "Error: Boom\n" + "    at fn (file.ts:1:1)\n".repeat(200);
    const info = extractErrorInfo(err, rules, 250, apiKey);
    expect(info.stackTrace!.length).toBeLessThanOrEqual(270);
    expect(info.stackTrace!).toContain("...[truncated]");
  });

  it("scrubs API key patterns in plain text and opt-in body previews", () => {
    expect(redactText(`Key=${apiKey}`, rules, 200, apiKey)).not.toContain(
      apiKey,
    );

    const bodyPreview = serializeBodyPreview(
      { email: "dev@example.com", password: "secret", apiKey },
      rules,
      512,
      apiKey,
    ) as Record<string, unknown>;

    expect(bodyPreview.email).toBe("dev@example.com");
    expect(bodyPreview.password).toBe("[REDACTED]");
    expect(bodyPreview.apiKey).toBe("[REDACTED]");
  });

  it("preserves environment metadata while redacting exact env keys and raw JWT/provider secrets", () => {
    const out = safeSerializeMetadata(
      {
        environment: "production",
        env: { DB_PASSWORD: "secret" },
        dotenv: "SECRET=1",
        note: "raw eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
        providerKey: "sk_" + "live_51AbCdEfGhIjKlMnOpQrStUvWx",
      },
      rules,
    )!;

    expect(out.environment).toBe("production");
    expect(out.env).toBe("[REDACTED]");
    expect(out.dotenv).toBe("[REDACTED]");
    expect(out.note).toBe("raw [REDACTED]");
    expect(out.providerKey).toBe("[REDACTED]");
  });

  it("uses literal [REDACTED] for all sensitive query params and handles trailing-hyphen secrets", () => {
    const customRules = buildRedactionRules({ additionalQueryParams: ["otp"] });
    const url =
      "https://api.example.com/callback?sig=abc&auth=xyz&code=123&otp=999&env=prod&environment=production&q=hello+world";

    const clean = sanitizeUrl(url, customRules, { includeQueryParams: true });
    expect(clean).toBe(
      "https://api.example.com/callback?sig=[REDACTED]&auth=[REDACTED]&code=[REDACTED]&otp=[REDACTED]&env=[REDACTED]&environment=production&q=hello+world",
    );
    expect(clean).not.toContain("%5BREDACTED%5D");

    const hyphenJwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8-";
    expect(redactText(`jwt ${hyphenJwt}`, rules, 200)).toBe("jwt [REDACTED]");
    expect(
      redactText("key sk_" + "live_51AbCdEfGhIjKlMnOpStUvW-", rules, 200),
    ).toBe("key [REDACTED]");
  });

  it("enforces cross-SDK parity for sk-, hyphen/underscore keys, nested values, and non-over-redaction", () => {
    const patterns = [
      "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      "gr_1234abcd_secret99",
      "sk_live_abcdefghijklmno",
      "sk_test_abcdefghijklmno",
      "sk-abcdefghijklmno",
      "ghp_1234567890abcdefghij",
      "AIzaSyD1234567890abcdefg",
    ];
    for (const secret of patterns) {
      const cleaned = redactText(`value=${secret}`, rules, 200);
      expect(cleaned).toContain("[REDACTED]");
      expect(cleaned).not.toContain("secret99");
      expect(cleaned).not.toContain("abcdefghijkl");
    }

    expect(
      redactText("risk-assessment-tool task-123456789012", rules, 200),
    ).toBe("risk-assessment-tool task-123456789012");

    const url =
      "https://user:pass@api.example.com/v1/items?x-api-key=l1&x_api_key=l2&set-cookie=l3&set_cookie=l4&note=sk-abcdefghijklmno&ok=yes#frag";
    const cleanUrl = sanitizeUrl(url, rules, { includeQueryParams: true });
    for (const leaked of [
      "user:pass",
      "l1",
      "l2",
      "l3",
      "l4",
      "abcdefghijkl",
      "#frag",
    ]) {
      expect(cleanUrl).not.toContain(leaked);
    }
    expect(cleanUrl).toContain("ok=yes");

    const headers = redactHeaders(
      {
        "x-api-key": "h1",
        x_api_key: "h2",
        "set-cookie": "h3",
        set_cookie: "h4",
      },
      rules,
    );
    expect(headers["x-api-key"]).toBe("[REDACTED]");
    expect(headers["x_api_key"]).toBe("[REDACTED]");
    expect(headers["set-cookie"]).toBe("[REDACTED]");
    expect(headers["set_cookie"]).toBe("[REDACTED]");

    const nonStringWithSecret = {
      toString: () => "custom sk-abcdefghijklmno",
    };
    const meta = safeSerializeMetadata(
      {
        environment: "production",
        label: "risk-assessment-tool",
        nested: {
          "x-api-key": "n1",
          x_api_key: "n2",
          "set-cookie": "n3",
          set_cookie: "n4",
          arr: ["sk-abcdefghijklmno", 42, true, { token: "inner-secret" }],
        },
        custom: nonStringWithSecret,
        count: 7,
      },
      rules,
    )!;
    const serialized = JSON.stringify(meta);
    expect(meta.environment).toBe("production");
    expect(meta.label).toBe("risk-assessment-tool");
    expect(meta.count).toBe(7);
    expect(serialized).not.toContain("abcdefghijkl");
    expect(serialized).not.toContain("inner-secret");
    expect((meta.nested as Record<string, unknown>)["x-api-key"]).toBe(
      "[REDACTED]",
    );
    expect((meta.nested as Record<string, unknown>)["x_api_key"]).toBe(
      "[REDACTED]",
    );
    expect((meta.nested as Record<string, unknown>)["set-cookie"]).toBe(
      "[REDACTED]",
    );
    expect((meta.nested as Record<string, unknown>)["set_cookie"]).toBe(
      "[REDACTED]",
    );
  });
});
