import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GhostRequestWeb, sanitizeBrowserUrl } from '../dist/index.js';

describe('@ghost-request/web (built ESM artifact)', () => {
  it('sanitizes browser URLs by stripping credentials, fragments, and query secrets', () => {
    const cleaned = sanitizeBrowserUrl(
      'https://user:pass@app.example.com/checkout?token=secret123&api_key=xyz&step=2#billing',
    );
    assert.ok(!cleaned.includes('user:pass'));
    assert.ok(!cleaned.includes('secret123'));
    assert.ok(!cleaned.includes('xyz'));
    assert.ok(!cleaned.includes('#billing'));
    assert.ok(cleaned.includes('step=2'));
    assert.ok(cleaned.includes('[REDACTED]'));
  });

  it('rejects missing collectorEndpoint and invalid sampleRate', () => {
    assert.throws(
      () => new GhostRequestWeb({ collectorEndpoint: '', serviceName: 'web-app' }),
      /collectorEndpoint/,
    );
    assert.throws(
      () =>
        new GhostRequestWeb({
          collectorEndpoint: 'https://otel.example.com/v1/traces',
          serviceName: 'web-app',
          sampleRate: 1.5,
        }),
      /sampleRate/,
    );
  });

  it('propagates traceparent ONLY to allowlisted origins and emits OTLP JSON tagged browser', async () => {
    const seenHeaders = [];
    let collectorPayload;

    const mockFetch = async (input, init) => {
      const url = input.toString();
      if (url.includes('collector.example.com')) {
        collectorPayload = JSON.parse(String(init?.body));
        return new Response('{}', { status: 202 });
      }
      seenHeaders.push(new Headers(init?.headers));
      return new Response('{"ok":true}', { status: 200 });
    };

    const web = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'storefront-web',
      serviceNamespace: 'web',
      serviceVersion: '1.2.0',
      framework: 'react',
      propagateTraceHeaderOrigins: ['https://api.example.com', /^https:\/\/internal\.example\.com$/],
      fetchImpl: mockFetch,
    });

    await web.tracedFetch('https://api.example.com/v1/cart?auth=leak');
    await web.tracedFetch('https://internal.example.com/v1/profile');
    await web.tracedFetch('https://third-party.example.org/analytics');
    const flushed = await web.flush();

    assert.equal(flushed, true);
    assert.match(seenHeaders[0].get('traceparent') ?? '', /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    assert.match(seenHeaders[1].get('traceparent') ?? '', /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    assert.equal(seenHeaders[2].get('traceparent'), null);

    const resourceAttrs = collectorPayload.resourceSpans[0].resource.attributes;
    assert.deepEqual(
      resourceAttrs.find((a) => a.key === 'source.type'),
      { key: 'source.type', value: { stringValue: 'browser' } },
    );
    assert.deepEqual(
      resourceAttrs.find((a) => a.key === 'framework'),
      { key: 'framework', value: { stringValue: 'react' } },
    );
    assert.deepEqual(
      resourceAttrs.find((a) => a.key === 'service.namespace'),
      { key: 'service.namespace', value: { stringValue: 'web' } },
    );

    const spans = collectorPayload.resourceSpans[0].scopeSpans[0].spans;
    assert.equal(spans.length, 3);
    assert.ok(!JSON.stringify(spans).includes('leak'));
  });

  it('drops spans when sampleRate is 0 and returns false instead of throwing on collector outage', async () => {
    let collectorCalls = 0;
    const mockFetch = async (input) => {
      if (input.toString().includes('collector.example.com')) {
        collectorCalls += 1;
        throw new Error('Collector offline');
      }
      return new Response('ok', { status: 200 });
    };

    const unsampled = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'unsampled-app',
      sampleRate: 0,
      fetchImpl: mockFetch,
    });
    await unsampled.tracedFetch('https://api.example.com/ping');
    assert.equal(await unsampled.flush(), true);
    assert.equal(collectorCalls, 0);

    const sampled = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'sampled-app',
      fetchImpl: mockFetch,
    });
    await sampled.tracedFetch('https://api.example.com/ping');
    assert.equal(await sampled.flush(), false);
    assert.equal(collectorCalls, 1);
  });

  it('bounds queued spans by maxQueueSize', async () => {
    let sentCount = 0;
    const mockFetch = async (input, init) => {
      if (input.toString().includes('collector.example.com')) {
        const body = JSON.parse(String(init?.body));
        sentCount = body.resourceSpans[0].scopeSpans[0].spans.length;
        return new Response('{}', { status: 202 });
      }
      return new Response('ok', { status: 200 });
    };

    const web = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'bounded-app',
      batchSize: 100,
      maxQueueSize: 3,
      fetchImpl: mockFetch,
    });

    for (let i = 0; i < 5; i += 1) {
      await web.tracedFetch(`https://api.example.com/item/${i}`);
    }

    assert.equal(await web.flush(), true);
    assert.equal(sentCount, 3);
  });

  it('redacts hyphenated/underscored keys and secret patterns in URLs without over-redacting or capturing headers/bodies', async () => {
    const cleaned = sanitizeBrowserUrl(
      'https://user:pass@app.example.com/key/sk-abcdefghijklmno?x-api-key=l1&x_api_key=l2&set-cookie=l3&set_cookie=l4&authorization=l5&cookie=l6&note=sk_live_abcdefghijklmno&gh=ghp_1234567890abcdefghij&g=AIzaSyD1234567890abcdefg&gr=gr_1234abcd_secret99&b=Bearer%20eyJhbGciOiJIUzI1NiJ9.abc.def&label=risk-assessment-tool&task=task-123456789012#secretfrag',
    );
    for (const leaked of [
      'user:pass',
      'l1',
      'l2',
      'l3',
      'l4',
      'l5',
      'l6',
      'abcdefghijkl',
      'secret99',
      'eyJhbGciOiJIUzI1NiJ9',
      '#secretfrag',
    ]) {
      assert.ok(!cleaned.includes(leaked));
    }
    assert.ok(cleaned.includes('label=risk-assessment-tool'));
    assert.ok(cleaned.includes('task=task-123456789012'));
    assert.ok(cleaned.includes('[REDACTED]'));

    let collectorPayload;
    const mockFetch = async (input, init) => {
      if (input.toString().includes('collector.example.com')) {
        collectorPayload = JSON.parse(String(init?.body));
        return new Response('{}', { status: 202 });
      }
      return new Response('{"secretBody":"body-leak-value"}', { status: 200 });
    };

    const web = new GhostRequestWeb({
      collectorEndpoint: 'https://collector.example.com/v1/traces',
      serviceName: 'parity-web',
      environment: 'production',
      fetchImpl: mockFetch,
    });
    await web.tracedFetch('https://api.example.com/v1/pay?x-api-key=q1&x_api_key=q2&set-cookie=q3&set_cookie=q4', {
      method: 'POST',
      headers: {
        authorization: 'Bearer header-leak-value',
        'x-api-key': 'header-key-leak',
      },
      body: JSON.stringify({ password: 'request-body-leak-value' }),
    });
    assert.equal(await web.flush(), true);

    const payloadJson = JSON.stringify(collectorPayload);
    for (const leaked of ['q1', 'q2', 'q3', 'q4', 'header-leak-value', 'header-key-leak', 'request-body-leak-value', 'body-leak-value']) {
      assert.ok(!payloadJson.includes(leaked));
    }
    const envAttr = collectorPayload.resourceSpans[0].resource.attributes.find(
      (a) => a.key === 'deployment.environment.name',
    );
    assert.deepEqual(envAttr, {
      key: 'deployment.environment.name',
      value: { stringValue: 'production' },
    });
  });
});

