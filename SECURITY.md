# Security Policy

## Scope

MOMENTS. 此刻 is a self-hosted personal archive designed to protect private photographs, metadata, geographic coordinates, and audio recordings. Security reports are especially appreciated for:

- Authentication, session revocation, or cookie boundary bypasses
- Unauthorized access to private media (`/media/originals/*`, `/media/derivatives/*`, `/media/audio/*`) or API endpoints
- Path traversal, symlink escape, or archive overwrite issues in import/backup/restore paths
- Cross-site scripting (XSS), CSRF bypasses, or unintended public/private build data leakage

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, use **GitHub Private Vulnerability Reporting** on this repository (`Security` tab → `Report a vulnerability`) once the repository is published on GitHub.

When submitting a report, please include:

- A clear description of the issue and affected component/route
- Minimal reproduction steps using synthetic/sample data (never attach real personal media or credentials)
- Expected vs. actual behavior and potential impact

## Security Best Practices for Self-Hosters

- Keep `MOMENTS_PRIVATE_DEPLOYMENT=true` and `MOMENTS_COOKIE_SECURE=true` whenever exposing MOMENTS over HTTPS.
- Never bind the raw HTTP API (`3001`) directly to `0.0.0.0` on a public interface without a TLS reverse proxy (Caddy/Nginx).
- Store `MOMENTS_DATA_DIR` outside the repository with restrictive host permissions (`0700` on Linux).
- Use a unique, high-entropy owner password (10+ characters) and rotate it immediately via `npm run set-password` or `./deploy/moments-set-password.sh` if compromised.
- Maintain verified off-machine backups using MOMENTS' Manifest v2 backup engine (`npm run backup:local` or Studio → Backups).
