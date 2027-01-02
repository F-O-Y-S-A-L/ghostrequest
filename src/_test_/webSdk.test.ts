import { describe, expect, it, vi } from 'vitest';
import { GhostRequestWeb, sanitizeBrowserUrl } from '../../packages/sdk-web/src/index';

describe('@ghost-request/web browser RUM SDK', () => {
  it('sanitizes browser URLs by stripping credentials, fragments, and query secrets', () => {
    const cleaned = sanitizeBrowserUrl(
      'https://user:pass@app.example.com/checkout?token=secret123&api_key=xyz&step=2#billing',
    );
    expect(cleaned).not.toContain('user:pass');
    expect(cleaned).not.toContain('secret123');
    expect(cleaned).not.toContain('xyz');
    expect(cleaned).not.toContain('#billing');
    expect(cleaned).toContain('step=2');
    expect(cleaned).toContain('[REDACTED]');
  });

  it('propagates traceparent ONLY to allowlisted backend origins and tags source.type=browser', async () => {
    const seenHeaders: Array<Headers> = [];
    let collectorPayload: any;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.includes('collector.example.com')) {
        collectorPayload = JSON.parse(String(init?.body));
        return new Response('{}', { status: 202 });
      }
      seenHeaders.push(new Headers(init?.headers));
      return new Response('{"ok":true}', { status: 200 });
    }) as unknown as typeof fetch;

    const web = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'storefront-web',
      serviceNamespace: 'web',
      serviceVersion: '1.2.0',
      framework: 'react',
      propagateTraceHeaderOrigins: ['https://api.example.com'],
      fetchImpl: mockFetch,
    });

    await web.tracedFetch('https://api.example.com/v1/cart?auth=leak');
    await web.tracedFetch('https://third-party.example.org/analytics');
    const flushed = await web.flush();

    expect(flushed).toBe(true);
    expect(seenHeaders[0].get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(seenHeaders[1].get('traceparent')).toBeNull();

    const resourceAttrs = collectorPayload.resourceSpans[0].resource.attributes;
    expect(resourceAttrs).toEqual(
      expect.arrayContaining([
        { key: 'source.type', value: { stringValue: 'browser' } },
        { key: 'framework', value: { stringValue: 'react' } },
        { key: 'service.namespace', value: { stringValue: 'web' } },
      ]),
    );

    const spans = collectorPayload.resourceSpans[0].scopeSpans[0].spans;
    expect(spans).toHaveLength(2);
    expect(JSON.stringify(spans)).not.toContain('leak');
  });

  it('never crashes app code if collector export fails', async () => {
    const failingFetch = vi.fn(async () => {
      throw new Error('Collector offline');
    }) as unknown as typeof fetch;

    const web = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'vue-app',
      framework: 'vue',
      fetchImpl: failingFetch,
    });

    await expect(web.tracedFetch('https://api.example.com/health')).rejects.toThrow('Collector offline');
    await expect(web.flush()).resolves.toBe(false);
  });

  it('redacts hyphenated/underscored query keys and secret patterns without over-redacting or capturing headers/bodies', async () => {
    const cleaned = sanitizeBrowserUrl(
      'https://user:pass@app.example.com/key/sk-abcdefghijklmno?x-api-key=l1&x_api_key=l2&set-cookie=l3&set_cookie=l4&authorization=l5&cookie=l6&note=sk_test_abcdefghijklmno&b=Bearer%20eyJhbGciOiJIUzI1NiJ9.abc.def&label=risk-assessment-tool&task=task-123456789012#frag',
    );
    for (const leaked of ['user:pass', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'abcdefghijkl', 'eyJhbGciOiJIUzI1NiJ9', '#frag']) {
      expect(cleaned).not.toContain(leaked);
    }
    expect(cleaned).toContain('label=risk-assessment-tool');
    expect(cleaned).toContain('task=task-123456789012');
    expect(cleaned).toContain('[REDACTED]');

    let collectorPayload: any;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input.toString().includes('collector.example.com')) {
        collectorPayload = JSON.parse(String(init?.body));
        return new Response('{}', { status: 202 });
      }
      return new Response('{"body":"res-leak"}', { status: 200 });
    }) as unknown as typeof fetch;

    const web = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'parity-web',
      environment: 'production',
      fetchImpl: mockFetch,
    });
    await web.tracedFetch('https://api.example.com/v1/items?x-api-key=h1&x_api_key=h2', {
      method: 'POST',
      headers: { authorization: 'Bearer hdr-leak', cookie: 'sid=cookie-leak' },
      body: JSON.stringify({ password: 'req-body-leak' }),
    });
    expect(await web.flush()).toBe(true);

    const payloadJson = JSON.stringify(collectorPayload);
    for (const leaked of ['h1', 'h2', 'hdr-leak', 'cookie-leak', 'req-body-leak', 'res-leak']) {
      expect(payloadJson).not.toContain(leaked);
    }
    expect(collectorPayload.resourceSpans[0].resource.attributes).toEqual(
      expect.arrayContaining([
        { key: 'deployment.environment.name', value: { stringValue: 'production' } },
      ]),
    );
  });
});

