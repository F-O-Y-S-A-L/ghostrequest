using System.Net;
using System.Net.Http;
using GhostRequest;
using Xunit;

public sealed class GhostRequestClientTests
{
    private sealed class CapturingHandler : HttpMessageHandler
    {
        public string LastBody { get; private set; } = "";

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            LastBody = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.Accepted);
        }
    }

    private sealed class SecretObject
    {
        public override string ToString() => "custom sk-abcdefghijklmno";
    }

    [Fact]
    public void ParsesValidTraceparentAndRejectsZeroIds()
    {
        var parsed = GhostRequestClient.ParseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
        Assert.NotNull(parsed);
        Assert.Equal("4bf92f3577b34da6a3ce929d0e0e4736", parsed!.TraceId);
        Assert.Equal("00f067aa0ba902b7", parsed.ParentSpanId);

        Assert.Null(GhostRequestClient.ParseTraceparent("ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"));
        Assert.Null(GhostRequestClient.ParseTraceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01"));
    }

    [Fact]
    public void SanitizesUrlQuerySecrets()
    {
        var cleaned = GhostRequestClient.SanitizeUrl(
            "https://user:pass@api.example.com/v1/orders?token=secret&x-api-key=l1&x_api_key=l2&set-cookie=l3&set_cookie=l4&note=sk-abcdefghijklmno&page=2#frag");
        foreach (var leaked in new[] { "user:pass", "secret", "l1", "l2", "l3", "l4", "abcdefghijkl", "#frag" })
        {
            Assert.DoesNotContain(leaked, cleaned);
        }
        Assert.Contains("page=2", cleaned);
        Assert.Contains("[REDACTED]", cleaned);
    }

    [Fact]
    public async Task EnforcesCrossSdkSecurityParity()
    {
        var samples = new[]
        {
            "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
            "gr_1234abcd_secret99",
            "sk_live_abcdefghijklmno",
            "sk_test_abcdefghijklmno",
            "sk-abcdefghijklmno",
            "ghp_1234567890abcdefghij",
            "AIzaSyD1234567890abcdefg",
        };
        foreach (var s in samples)
        {
            var cleaned = GhostRequestClient.RedactString("value=" + s);
            Assert.Contains("[REDACTED]", cleaned);
            Assert.DoesNotContain("abcdefghijkl", cleaned);
            Assert.DoesNotContain("secret99", cleaned);
        }

        const string benign = "risk-assessment-tool task-123456789012";
        Assert.Equal(benign, GhostRequestClient.RedactString(benign));

        var handler = new CapturingHandler();
        await using var client = new GhostRequestClient(
            new GhostRequestOptions
            {
                ApiKey = "gr_test_dotnet_key",
                Endpoint = "https://collector.example.com",
                ServiceName = "dotnet-parity",
                Environment = "production",
                SampleRate = 1.0,
                FlushInterval = TimeSpan.FromMinutes(1),
                MaxRetries = 0,
            },
            new HttpClient(handler));

        client.RecordSpan(
            "parity.op",
            1,
            DateTimeOffset.UtcNow,
            DateTimeOffset.UtcNow.AddMilliseconds(5),
            attributes: new Dictionary<string, object?>
            {
                ["x-api-key"] = "attr_secret_x1",
                ["x_api_key"] = "attr_secret_x2",
                ["set-cookie"] = "attr_secret_c1",
                ["set_cookie"] = "attr_secret_c2",
                ["environment"] = "production",
                ["label"] = "risk-assessment-tool",
                ["custom"] = new SecretObject(),
                ["nested"] = new Dictionary<string, object?>
                {
                    ["x-api-key"] = "nest_secret_x1",
                    ["set_cookie"] = "nest_secret_c1",
                    ["list"] = new List<object?>
                    {
                        "sk-abcdefghijklmno",
                        42,
                        true,
                        new Dictionary<string, object?> { ["token"] = "inner-leak" },
                    },
                },
            });

        Assert.True(await client.FlushAsync());
        foreach (var leaked in new[] { "attr_secret_x1", "attr_secret_x2", "attr_secret_c1", "attr_secret_c2", "nest_secret_x1", "nest_secret_c1", "abcdefghijkl", "inner-leak" })
        {
            Assert.DoesNotContain(leaked, handler.LastBody);
        }
        Assert.Contains("production", handler.LastBody);
        Assert.Contains("risk-assessment-tool", handler.LastBody);
    }
}

