# Sampling

Every GhostRequest SDK supports probabilistic head sampling configured with a number from `0.0` (drop all telemetry) to `1.0` (capture 100% of telemetry).

## Configuration

| SDK | Field | Env Var | Default |
| --- | --- | --- | --- |
| Node.js (`@ghost-request/node`) | `sampleRate` | `GHOST_REQUEST_SAMPLE_RATE` | `1` |
| Web (`@ghost-request/web`) | `sampleRate` | — | `1` |
| Python (`ghost-request`) | `sample_rate` | `GHOST_REQUEST_SAMPLE_RATE` | `1.0` |
| Go (`sdk-go`) | `SampleRate` | `GHOST_REQUEST_SAMPLE_RATE` | `1.0` in `ConfigFromEnv()` (**`0.0` in bare `Config{}`!**) |
| Java (`sdk-java`) | `sampleRate` | `GHOST_REQUEST_SAMPLE_RATE` | `1.0` |
| PHP (`sdk-php`) | `sampleRate` | `GHOST_REQUEST_SAMPLE_RATE` | `1.0` |
| .NET (`sdk-dotnet`) | `SampleRate` | `GHOST_REQUEST_SAMPLE_RATE` | `1.0` |

## Practical Recommendations

- **Development / staging**: `1.0` (100%)
- **Early production / low traffic**: `1.0`
- **High-traffic production or approaching `429` limits**: `0.1`–`0.5`

> **Important**: Sampling reduces telemetry volume without affecting application behavior or error handling.
