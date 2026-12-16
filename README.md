# PC Performance Governor & Stutter Detective

[![CI](https://github.com/leonyousif/pc-performance-governor/actions/workflows/ci.yml/badge.svg)](https://github.com/leonyousif/pc-performance-governor/actions/workflows/ci.yml)

An open-source, **anti-cheat-safe** Windows PC performance companion combining:

- **Zero-Injection ETW Telemetry & Click-Through Overlay** (Intel PresentMon + hardware sensors)
- **Automated Stutter Root-Cause Attribution** ("Session Autopsy")
- **Closed-Loop Target-FPS / Auto-TDP Hardware Governor**
- **Per-Game OS Automation & A/B Session Benchmark Diffing**

## Development

Requires [Bun](https://bun.sh/).

```bash
bun install
bun run verify
```
