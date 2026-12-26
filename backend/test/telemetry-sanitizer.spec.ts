import { describe, expect, it } from "@jest/globals";
import {
  redactStringSecrets,
  sanitizeError,
  sanitizeMetadata,
  sanitizeRequest,
  sanitizeUrl,
} from "../src/modules/telemetry/telemetry-sanitizer.util.js";

describe("telemetry-sanitizer", () => {
  it("sanitizes URLs by redacting sensitive query params, userinfo, and hash fragments", () => {
    const clean = sanitizeUrl(
      "https://alice:hunter2@api.example.com/v1/auth?token=abc123&page=2&api_key=gr_deadbeef_secret#section",
    );
    expect(clean).not.toContain("alice");
    expect(clean).not.toContain("hunter2");
    expect(clean).not.toContain("abc123");
    expect(clean).not.toContain("gr_deadbeef_secret");
    expect(clean).not.toContain("#section");
    expect(clean).toContain("page=2");
    expect(clean).toContain("token=[REDACTED]");
  });

  it("blocks disallowed URL schemes", () => {
    expect(sanitizeUrl("javascript:alert(1)")).toBe("[DISALLOWED_SCHEME]");
    expect(sanitizeUrl("file:///etc/passwd")).toBe("[DISALLOWED_SCHEME]");
  });

  it("redacts sensitive metadata fields, strips MongoDB operators, and prevents prototype pollution", () => {
    const malicious: Record<string, unknown> = {
      region: "ap-southeast-1",
      authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.secret",
      cookie: "gr_refresh_token=xyz",
      password: "plaintext-password",
      apiKey: "gr_12345678_supersecretvalue",
      requestBody: { email: "user@example.com" },
      $where: "this.admin === true",
      "nested.operator": "bad",
      safeNested: {
        rowsAffected: 4,
        accessToken: "tok_live_123",
        $gt: 1,
      },
    };
    Object.defineProperty(malicious, "__proto__", {
      value: { polluted: true },
      enumerable: true,
    });

    const sanitized = sanitizeMetadata(malicious, 4096)!;

    expect(sanitized.region).toBe("ap-southeast-1");
    expect(sanitized.authorization).toBe("[REDACTED]");
    expect(sanitized.cookie).toBe("[REDACTED]");
    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.apiKey).toBe("[REDACTED]");
    expect(sanitized.requestBody).toBe("[REDACTED]");
    expect(sanitized.$where).toBeUndefined();
    expect(sanitized["nested.operator"]).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(sanitized, "__proto__")).toBe(
      false,
    );
    expect((sanitized.safeNested as Record<string, unknown>).rowsAffected).toBe(
      4,
    );
    expect((sanitized.safeNested as Record<string, unknown>).accessToken).toBe(
      "[REDACTED]",
    );
    expect(
      (sanitized.safeNested as Record<string, unknown>).$gt,
    ).toBeUndefined();
  });

  it("enforces metadata byte limits cleanly", () => {
    const huge: Record<string, unknown> = {};
    for (let i = 0; i < 40; i += 1) {
      huge[`field_${i}`] = "x".repeat(200);
    }
    const result = sanitizeMetadata(huge, 1024)!;
    expect(
      Buffer.byteLength(JSON.stringify(result), "utf8"),
    ).toBeLessThanOrEqual(1024);
    expect(result._truncated).toBe(true);
  });

  it("truncates stack traces and redacts embedded Bearer/API key secrets", () => {
    const err = sanitizeError(
      {
        name: "HttpError",
        message:
          "Failed with Bearer abc.def.ghi and gr_a1b2c3d4_abcdefghijklmnopqrst",
        stackTrace: `line\n`.repeat(300),
      },
      120,
    )!;
    expect(err.message).not.toContain("abc.def.ghi");
    expect(err.message).not.toContain("abcdefghijklmnopqrst");
    expect(err.message).toContain("Bearer [REDACTED]");
    expect(err.message).toContain("[REDACTED_API_KEY]");
    expect(err.stackTrace!.length).toBeLessThanOrEqual(140);
    expect(err.stackTrace).toContain("[truncated]");
  });

  it("sanitizes request objects without preserving headers or body", () => {
    const req = sanitizeRequest({
      method: "post",
      route: "/v1/orders",
      url: "/v1/orders?api_key=secret123",
    })!;
    expect(req.method).toBe("POST");
    expect(req.route).toBe("/v1/orders");
    expect(req.url).not.toContain("secret123");
    expect(redactStringSecrets("password=foo", 64)).toBe("password=[REDACTED]");
  });

  it("preserves environment metadata while redacting exact env keys and raw JWT/provider secrets", () => {
    const sanitized = sanitizeMetadata(
      {
        environment: "production",
        env: { DB_PASS: "secret" },
        dotenv: "KEY=VALUE",
        note: "token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
        provider: "sk_" + "live_" + "51AbCdEfGhIjKlMnOpQrStUvWx",
        gh: "ghp_1234567890abcdef1234567890",
      },
      4096,
    )!;

    expect(sanitized.environment).toBe("production");
    expect(sanitized.env).toBe("[REDACTED]");
    expect(sanitized.dotenv).toBe("[REDACTED]");
    expect(sanitized.note).toBe("token [REDACTED_JWT]");
    expect(sanitized.provider).toBe("[REDACTED_API_KEY]");
    expect(sanitized.gh).toBe("[REDACTED_API_KEY]");
  });
});
