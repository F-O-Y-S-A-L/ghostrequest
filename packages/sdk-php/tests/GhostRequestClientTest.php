<?php

declare(strict_types=1);

use GhostRequest\GhostRequestClient;
use PHPUnit\Framework\TestCase;

final class GhostRequestClientTest extends TestCase
{
    public function testParsesValidTraceparentAndRejectsInvalid(): void
    {
        $parsed = GhostRequestClient::parseTraceparent(
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        );
        $this->assertNotNull($parsed);
        $this->assertSame('4bf92f3577b34da6a3ce929d0e0e4736', $parsed['traceId']);
        $this->assertSame('00f067aa0ba902b7', $parsed['parentSpanId']);

        $this->assertNull(GhostRequestClient::parseTraceparent('ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'));
        $this->assertNull(GhostRequestClient::parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'));
    }

    public function testSanitizesUrlQuerySecrets(): void
    {
        $cleaned = GhostRequestClient::sanitizeUrl(
            'https://user:pass@api.example.com/v1/orders?api_key=secret&x-api-key=l1&x_api_key=l2&set-cookie=l3&set_cookie=l4&note=sk-abcdefghijklmno&page=2#frag'
        );
        foreach (['user:pass', 'secret', 'l1', 'l2', 'l3', 'l4', 'abcdefghijkl', '#frag'] as $leaked) {
            $this->assertStringNotContainsString($leaked, $cleaned);
        }
        $this->assertStringContainsString('page=2', $cleaned);
    }

    public function testEnforcesCrossSdkSecurityParity(): void
    {
        $samples = [
            'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
            'gr_1234abcd_secret99',
            'sk_live_abcdefghijklmno',
            'sk_test_abcdefghijklmno',
            'sk-abcdefghijklmno',
            'ghp_1234567890abcdefghij',
            'AIzaSyD1234567890abcdefg',
        ];
        foreach ($samples as $sample) {
            $cleaned = GhostRequestClient::redactString('value=' . $sample);
            $this->assertStringContainsString('[REDACTED]', $cleaned);
            $this->assertStringNotContainsString('abcdefghijkl', $cleaned);
            $this->assertStringNotContainsString('secret99', $cleaned);
        }

        $benign = 'risk-assessment-tool task-123456789012';
        $this->assertSame($benign, GhostRequestClient::redactString($benign));

        $stringable = new class {
            public function __toString(): string
            {
                return 'custom sk-abcdefghijklmno';
            }
        };

        $obj = new \stdClass();
        $obj->{'x-api-key'} = 'obj_leak';
        $obj->safe = 'ok';

        $ref = new \ReflectionMethod(GhostRequestClient::class, 'encodeAttrs');
        $encoded = (string) json_encode($ref->invoke(null, [
            'x-api-key' => 'a1',
            'x_api_key' => 'a2',
            'set-cookie' => 'a3',
            'set_cookie' => 'a4',
            'environment' => 'production',
            'label' => 'risk-assessment-tool',
            'nested' => [
                'x-api-key' => 'n1',
                'set_cookie' => 'n2',
                'list' => ['sk-abcdefghijklmno', 42, true, ['token' => 'inner-leak']],
            ],
            'custom' => $stringable,
            'obj' => $obj,
        ]));

        foreach (['a1', 'a2', 'a3', 'a4', 'n1', 'n2', 'obj_leak', 'abcdefghijkl', 'inner-leak'] as $leaked) {
            $this->assertStringNotContainsString($leaked, $encoded);
        }
        $this->assertStringContainsString('production', $encoded);
        $this->assertStringContainsString('risk-assessment-tool', $encoded);
    }
}

